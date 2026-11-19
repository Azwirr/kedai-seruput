import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { matchesScope, scopeQuery, diffData } from '../src/scope.js';
import { createFileStore } from '../src/store.js';
import { createMongoStore } from '../src/mongo-store.js';
import { createOrder, markPaid, STATUS } from '../src/orders.js';
import { addMenuItem, removeMenuItem } from '../src/inventory.js';

const order = (over = {}) => ({
  id: 'o1',
  status: STATUS.RECEIVED,
  queueDay: '2026-11-18',
  createdAt: '2026-11-18T03:00:00.000Z',
  payment: { reference: null, references: [], paidAt: null, status: 'unpaid' },
  ...over,
});

test('scopes pick the right orders', () => {
  const paid = order({ id: 'o2', status: STATUS.COMPLETED, payment: { reference: 'SR-A-2', references: ['SR-A-1', 'SR-A-2'], paidAt: '2026-11-18T05:00:00.000Z', status: 'paid' } });
  const old = order({ id: 'o3', status: STATUS.CANCELLED, queueDay: '2026-11-10', createdAt: '2026-11-10T03:00:00.000Z' });
  assert.equal(matchesScope(order(), { ids: ['o1'] }), true);
  assert.equal(matchesScope(paid, { reference: 'SR-A-1' }), true, 'an earlier charge still finds the order');
  assert.equal(matchesScope(order(), { active: true }), true);
  assert.equal(matchesScope(paid, { active: true }), false);
  assert.equal(matchesScope(old, { createdSince: '2026-11-17T17:00:00.000Z' }), false);
  assert.equal(matchesScope(paid, { paidSince: '2026-11-17T17:00:00.000Z' }), true);
  assert.equal(matchesScope(order(), { paidSince: '2026-11-17T17:00:00.000Z' }), false);
  assert.equal(matchesScope(old, [{ queueDay: '2026-11-18' }, { ids: ['o3'] }]), true, 'any filter in a list is enough');
  assert.equal(matchesScope(order(), null), false);
  assert.equal(matchesScope(order(), { none: true }), false);
});

test('MongoDB filters turn every value into a string, so a request cannot inject an operator', () => {
  assert.equal(scopeQuery(null), null);
  assert.deepEqual(scopeQuery({ ids: ['o1'] }), { $or: [{ _id: { $in: ['o1'] } }] });
  assert.deepEqual(scopeQuery({ reference: { $ne: null } }), {
    $or: [{ $or: [{ 'payment.reference': '[object Object]' }, { 'payment.references': '[object Object]' }] }],
  });
  assert.deepEqual(scopeQuery([{ active: true }, { createdSince: '2026-11-17T17:00:00.000Z' }]), {
    $or: [{ status: { $in: ['received', 'preparing', 'ready'] } }, { createdAt: { $gte: '2026-11-17T17:00:00.000Z' } }],
  });
});

test('changes are worked out item by item', () => {
  const before = { menu: [{ id: 'a', stock: 3 }, { id: 'b', stock: 1 }], queue: { day: 'd', last: 1 }, orders: [order()] };
  const after = structuredClone(before);
  after.menu[0].stock = 2;
  after.menu.splice(1, 1);
  after.menu.push({ id: 'c', stock: 9 });
  after.orders[0].status = STATUS.PREPARING;
  after.orders.push(order({ id: 'o9' }));
  after.queue.last = 2;
  const d = diffData(before, after);
  assert.deepEqual(d.menuChanged.map((m) => m.id), ['a', 'c']);
  assert.deepEqual(d.menuRemoved, ['b']);
  assert.deepEqual(d.ordersChanged.map((o) => o.id), ['o1']);
  assert.deepEqual(d.ordersAdded.map((o) => o.id), ['o9']);
  assert.equal(d.queueChanged, true);
  assert.deepEqual(diffData(before, structuredClone(before)), { menuChanged: [], menuRemoved: [], ordersAdded: [], ordersChanged: [], queueChanged: false });
});

// The same checks run on the file store, and on MongoDB when a test database is given.
async function storeContract(store, reopen) {
  const now = new Date('2026-11-18T10:00:00Z');
  const input = { orderType: 'take_away', items: [{ productId: 'americano', qty: 2 }] };

  const first = await store.update(null, (d) => createOrder(d, input, { now }));
  assert.equal(first.queueNumber, 'A001');
  // Several customers at once still get different numbers.
  const many = await Promise.all(Array.from({ length: 6 }, () => store.update(null, (d) => createOrder(d, input, { now }))));
  assert.deepEqual(many.map((o) => o.queueNumber).sort(), ['A002', 'A003', 'A004', 'A005', 'A006', 'A007']);

  // Reads only bring the orders asked for.
  assert.deepEqual((await store.read()).orders, []);
  assert.equal((await store.read({ ids: [first.id] })).orders.length, 1);
  assert.equal((await store.read({ queueDay: '2026-11-18' })).orders.length, 7);

  // Paying takes stock; a failed update changes nothing.
  const stockBefore = (await store.read()).menu.find((m) => m.id === 'americano').stock;
  await store.update({ ids: [first.id] }, (d) => markPaid(d, first.id, { now }));
  assert.equal((await store.read()).menu.find((m) => m.id === 'americano').stock, stockBefore - 2);
  await assert.rejects(
    store.update({ ids: [first.id] }, (d) => {
      d.menu[0].stock = 0;
      throw new Error('stop');
    }),
    /stop/,
  );
  assert.notEqual((await store.read()).menu[0].stock, 0);

  // The menu keeps its order when items are added and removed.
  await store.update(null, (d) => addMenuItem(d, { name: 'Es Kopi Pandan', category: 'coffee', price: 20000, stock: 5 }));
  await store.update(null, (d) => removeMenuItem(d, 'americano'));
  const menu = (await store.read()).menu.map((m) => m.id);
  assert.equal(menu.at(-1), 'es-kopi-pandan');
  assert.equal(menu.includes('americano'), false);
  assert.equal(menu[0], 'kopi-susu-gula-aren');

  // Everything survives a restart.
  const again = await reopen();
  assert.equal((await again.read({ ids: [first.id] })).orders[0].payment.status, 'paid');
  assert.equal((await again.read()).queue.last, 7);
  return again;
}

test('file store: scoped reads, safe updates, unique queue numbers, kept after restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-store-'));
  const file = path.join(dir, 'db.json');
  try {
    await storeContract(createFileStore(file), async () => createFileStore(file));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Runs only with MONGODB_TEST_URI set (e.g. a MongoDB Atlas connection string). It uses a throwaway
// database and deletes it afterwards, so the cafe's real data is never touched.
const testUri = process.env.MONGODB_TEST_URI;
test('MongoDB store: same behaviour against a real database', { skip: !testUri && 'set MONGODB_TEST_URI to run' }, async () => {
  const dbName = `kedai_seruput_test_${Date.now().toString(36)}`;
  const stores = [];
  const open = () => {
    const s = createMongoStore({ uri: testUri, dbName });
    stores.push(s);
    return s;
  };
  try {
    const store = open();
    await storeContract(store, async () => open());
  } finally {
    await Promise.all(stores.map((s) => s.close()));
    // Atlas's "read and write" users may drop collections but not databases. A database with no
    // collections left disappears by itself.
    const { MongoClient } = await import('mongodb');
    const client = new MongoClient(testUri);
    const db = client.db(dbName);
    for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) await db.collection(name).drop();
    await client.close();
  }
});
