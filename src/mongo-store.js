// MongoDB store, for hosting where files do not last (Vercel). Same interface as the file store
// (see store.js). Collections:
//   menu    one document per item (_id = item id, pos = place on the menu)
//   orders  one document per order (_id = order id)
//   meta    one document { _id: 'state', version, queue, seeded }
//
// Every update runs in a transaction that first bumps meta.version. Two updates therefore never
// interleave: the second one waits for (or retries after) the first, so queue numbers stay unique
// and stock is never overwritten by a stale copy. MongoDB Atlas (also the free tier) supports this.
import { MongoClient } from 'mongodb';
import { MENU_SEED } from './menu.js';
import { scopeQuery, diffData } from './scope.js';
import { migrate } from './store.js';

const STATE = 'state';

const menuFromDoc = ({ _id, pos, ...item }) => item;
const orderFromDoc = ({ _id, ...order }) => order;

export function createMongoStore({ uri, dbName = 'kedai_seruput', client = null } = {}) {
  if (!client && !uri) throw new Error('MONGODB_URI is required for the MongoDB store.');
  // A small pool: on Vercel each instance keeps its own connection between requests.
  const mongo = client ?? new MongoClient(uri, { maxPoolSize: 5, serverSelectionTimeoutMS: 10_000 });
  let ready = null;

  function init() {
    ready ??= (async () => {
      await mongo.connect();
      const db = mongo.db(dbName);
      const c = { menu: db.collection('menu'), orders: db.collection('orders'), meta: db.collection('meta') };
      await c.orders.createIndexes([
        { key: { status: 1 } },
        { key: { createdAt: 1 } },
        { key: { queueDay: 1 } },
        { key: { 'payment.paidAt': 1 } },
        { key: { 'payment.reference': 1 } },
        { key: { 'payment.references': 1 } },
      ]);
      await c.menu.createIndex({ pos: 1 });
      const meta = await c.meta.findOneAndUpdate(
        { _id: STATE },
        { $setOnInsert: { version: 0, queue: { day: null, last: 0 }, seeded: false } },
        { upsert: true, returnDocument: 'after' },
      );
      // First run only: put the sample menu in. "seeded" stops it from coming back if the owner
      // later removes every item.
      if (!meta.seeded) {
        await c.menu.bulkWrite(
          MENU_SEED.map((item, pos) => ({
            updateOne: { filter: { _id: item.id }, update: { $setOnInsert: { ...item, pos } }, upsert: true },
          })),
        );
        await c.meta.updateOne({ _id: STATE }, { $set: { seeded: true } });
      }
      return c;
    })();
    // A failed connection is retried on the next request.
    ready.catch(() => {
      ready = null;
    });
    return ready;
  }

  async function load(c, scope, session) {
    const query = scopeQuery(scope);
    const reads = [
      () => c.menu.find({}, { session }).sort({ pos: 1, _id: 1 }).toArray(),
      () => c.meta.findOne({ _id: STATE }, { session }),
      () => (query ? c.orders.find(query, { session }).sort({ createdAt: 1, _id: 1 }).toArray() : []),
    ];
    // Inside a transaction MongoDB wants one operation at a time; plain reads can run side by side.
    const [menuDocs, meta, orderDocs] = session
      ? [await reads[0](), await reads[1](), await reads[2]()]
      : await Promise.all(reads.map((r) => r()));
    const data = migrate({
      menu: menuDocs.map(menuFromDoc),
      queue: meta?.queue ?? { day: null, last: 0 },
      orders: orderDocs.map(orderFromDoc),
    });
    const positions = new Map(menuDocs.map((d) => [d._id, d.pos ?? 0]));
    return { data, positions };
  }

  async function save(c, before, after, positions, session) {
    const change = diffData(before, after);
    let nextPos = Math.max(-1, ...positions.values()) + 1;
    const menuOps = [
      ...change.menuChanged.map((item) => {
        const pos = positions.has(item.id) ? positions.get(item.id) : nextPos++;
        return { replaceOne: { filter: { _id: item.id }, replacement: { _id: item.id, ...item, pos }, upsert: true } };
      }),
      ...change.menuRemoved.map((id) => ({ deleteOne: { filter: { _id: id } } })),
    ];
    const orderOps = [
      ...change.ordersAdded.map((o) => ({ insertOne: { document: { _id: o.id, ...o } } })),
      ...change.ordersChanged.map((o) => ({ replaceOne: { filter: { _id: o.id }, replacement: { _id: o.id, ...o } } })),
    ];
    if (menuOps.length) await c.menu.bulkWrite(menuOps, { session, ordered: true });
    if (orderOps.length) await c.orders.bulkWrite(orderOps, { session, ordered: true });
    if (change.queueChanged) await c.meta.updateOne({ _id: STATE }, { $set: { queue: after.queue } }, { session });
  }

  return {
    kind: 'mongodb',
    async read(scope) {
      const c = await init();
      return (await load(c, scope)).data;
    },
    async update(scope, fn) {
      const c = await init();
      const session = mongo.startSession();
      try {
        let result;
        await session.withTransaction(async () => {
          // Taking the lock: concurrent updates conflict here and are retried by the driver.
          await c.meta.updateOne({ _id: STATE }, { $inc: { version: 1 } }, { session });
          const { data: before, positions } = await load(c, scope, session);
          const draft = structuredClone(before);
          result = fn(draft); // a thrown error aborts the transaction and reaches the caller
          await save(c, before, draft, positions, session);
        });
        return result;
      } finally {
        await session.endSession();
      }
    },
    async close() {
      await mongo.close();
    },
  };
}
