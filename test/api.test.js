import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

const PINS = { staff: '4321', owner: '8765' };
let dir;
let server;
let base;
const cookies = { staff: null, owner: null };

async function start(options = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-test-'));
  const s = createApp({ dataFile: path.join(d, 'db.json'), pins: PINS, publicUrl: 'https://kedai.example', ...options });
  await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve));
  return { dir: d, server: s, base: `http://127.0.0.1:${s.address().port}` };
}

async function callAt(root, method, url, { body, cookie, headers: extra = {}, raw } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  Object.assign(headers, extra);
  const res = await fetch(root + url, {
    method,
    headers,
    redirect: 'manual',
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, headers: res.headers };
}

const call = (method, url, options) => callAt(base, method, url, options);
const sessionCookie = (res) => res.headers.get('set-cookie')?.split(';')[0];

before(async () => {
  ({ dir, server, base } = await start());
  cookies.staff = sessionCookie(await call('POST', '/api/auth/login', { body: { pin: PINS.staff } }));
  cookies.owner = sessionCookie(await call('POST', '/api/auth/login', { body: { pin: PINS.owner } }));
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

const staff = (method, url, body) => call(method, url, { body, cookie: cookies.staff });
const owner = (method, url, body) => call(method, url, { body, cookie: cookies.owner });
const order = (items, extra = {}) =>
  call('POST', '/api/orders', { body: { orderType: 'dine_in', tableNumber: '5', items, ...extra } });

// ---------------- Customer (table QR) ----------------

test('menu shows availability, not stock numbers, plus the digital payment options', async () => {
  const { status, json } = await call('GET', '/api/menu');
  assert.equal(status, 200);
  assert.ok(json.categories.length >= 4);
  const item = json.items.find((i) => i.id === 'seblak-palembang');
  assert.equal(item.available, true);
  assert.equal(item.stock, undefined);
  assert.deepEqual(Object.keys(json.paymentMethods), ['qris', 'dana', 'ewallet', 'mbanking']);
});

test('a QR order gets a queue number at once and shows on the staff queue as Received', async () => {
  const created = await order(
    [
      { productId: 'kopi-susu-gula-aren', qty: 2, unitPrice: 1 }, // client price must be ignored
      { productId: 'roti-bakar', qty: 1 },
    ],
    { note: 'less sugar' },
  );
  assert.equal(created.status, 201);
  assert.match(created.json.queueNumber, /^A\d{3}$/);
  assert.equal(created.json.status, 'received');
  assert.equal(created.json.source, 'qr');
  assert.equal(created.json.total, 2 * 18000 + 15000);
  assert.equal(created.json.payment.status, 'unpaid');

  const board = await staff('GET', '/api/staff/orders');
  assert.ok(board.json.orders.some((o) => o.id === created.json.id && o.status === 'received'));
  const queue = await call('GET', '/api/queue');
  assert.ok(queue.json.received.includes(created.json.queueNumber));
});

test('cash at the cashier: the customer chooses cash, staff confirm, stock goes down, order completes', async () => {
  const stockBefore = (await owner('GET', '/api/owner/inventory')).json.items.find((i) => i.id === 'americano').stock;
  const created = await order([{ productId: 'americano', qty: 2 }]);
  const id = created.json.id;

  const cash = await call('POST', `/api/orders/${id}/payment`, { body: { method: 'cash' } });
  assert.deepEqual(cash.json.payment.display, { type: 'cash' });
  assert.equal((await call('POST', `/api/orders/${id}/pay`)).status, 409); // demo button is digital-only

  for (const status of ['preparing', 'ready']) {
    assert.equal((await staff('POST', `/api/staff/orders/${id}/status`, { status })).status, 200);
  }
  const tooEarly = await staff('POST', `/api/staff/orders/${id}/status`, { status: 'completed' });
  assert.equal(tooEarly.status, 409);
  assert.match(tooEarly.json.error, /Confirm the payment/);

  const paid = await staff('POST', `/api/staff/orders/${id}/confirm-payment`);
  assert.equal(paid.json.payment.status, 'paid');
  assert.equal(paid.json.payment.method, 'cash');

  const stockAfter = (await owner('GET', '/api/owner/inventory')).json.items.find((i) => i.id === 'americano').stock;
  assert.equal(stockAfter, stockBefore - 2);
  assert.equal((await staff('POST', `/api/staff/orders/${id}/status`, { status: 'completed' })).json.status, 'completed');
});

test('digital payment in demo mode: QR shown, simulate button pays it, can switch method before paying', async () => {
  const id = (await order([{ productId: 'teh-tarik', qty: 1 }])).json.id;
  const bri = await call('POST', `/api/orders/${id}/payment`, { body: { method: 'mbanking', bank: 'bri' } });
  assert.equal(bri.json.payment.display.type, 'va');
  assert.match(bri.json.payment.display.number, /^002\d{10}$/);

  const qris = await call('POST', `/api/orders/${id}/payment`, { body: { method: 'qris' } });
  assert.match(qris.json.payment.display.qrImage, /^data:image\/png;base64,/);
  assert.equal(qris.json.simulatePayment, true);

  const paid = await call('POST', `/api/orders/${id}/pay`);
  assert.equal(paid.json.payment.status, 'paid');
  assert.equal(paid.json.payment.method, 'qris');
  assert.equal((await call('POST', `/api/orders/${id}/payment`, { body: { method: 'cash' } })).status, 409);
});

test('bad payment choices and bad orders are refused', async () => {
  const id = (await order([{ productId: 'teh-tarik', qty: 1 }])).json.id;
  assert.equal((await call('POST', `/api/orders/${id}/payment`, { body: { method: 'mbanking' } })).status, 400);
  assert.equal((await call('POST', `/api/orders/${id}/payment`, { body: { method: 'card' } })).status, 400);
  assert.equal((await call('POST', '/api/orders/nope/payment', { body: { method: 'cash' } })).status, 404);

  const empty = await order([]);
  assert.equal(empty.status, 400);
  assert.match(empty.json.error, /cart is empty/);
  assert.equal((await order([{ productId: 'americano', qty: 1 }], { tableNumber: '' })).status, 400);

  await owner('PATCH', '/api/owner/menu/cappuccino', { stock: 1 });
  const tooMany = await order([{ productId: 'cappuccino', qty: 2 }]);
  assert.match(tooMany.json.error, /Only 1 Cappuccino left/);
});

// ---------------- Who can see what ----------------

test('customers (no login) cannot use staff or owner APIs', async () => {
  for (const url of ['/api/staff/orders', '/api/owner/orders', '/api/owner/overview', '/api/owner/inventory', '/api/owner/sales', '/api/owner/tables']) {
    const res = await call('GET', url);
    assert.equal(res.status, 401, url);
  }
  assert.equal((await call('POST', '/api/staff/orders', { body: { orderType: 'take_away', items: [] } })).status, 401);
  assert.equal((await call('PATCH', '/api/owner/menu/americano', { body: { price: 1 } })).status, 401);
});

test('staff can use the order queue but not the owner pages; the owner only watches the queue', async () => {
  assert.equal((await staff('GET', '/api/staff/orders')).status, 200);
  for (const url of ['/api/owner/orders', '/api/owner/overview', '/api/owner/inventory', '/api/owner/sales', '/api/owner/tables?count=2']) {
    const res = await staff('GET', url);
    assert.equal(res.status, 403, url);
  }
  assert.equal((await staff('PATCH', '/api/owner/menu/americano', { price: 1 })).status, 403);
  assert.equal((await staff('GET', '/api/owner/orders')).json.error, 'This is for the owner only.');

  // The owner sees the same live queue read-only, but cannot use the staff APIs.
  const board = await owner('GET', '/api/owner/orders');
  assert.equal(board.status, 200);
  assert.deepEqual(board.json, (await staff('GET', '/api/staff/orders')).json);
  assert.equal((await owner('GET', '/api/owner/overview')).status, 200);
  const ownerOnStaff = await owner('GET', '/api/staff/orders');
  assert.equal(ownerOnStaff.status, 403);
  assert.equal(ownerOnStaff.json.error, 'This is for staff only.');
  assert.equal((await owner('POST', '/api/staff/orders', { orderType: 'take_away', items: [{ productId: 'americano', qty: 1 }] })).status, 403);
  assert.equal((await owner('POST', '/api/staff/orders/whatever/confirm-payment')).status, 403);
  assert.equal((await owner('POST', '/api/staff/orders/whatever/status', { status: 'ready' })).status, 403);
});

test('login: the PIN decides the role, cookies are HttpOnly and SameSite, forged or cleared cookies do not work', async () => {
  const asStaff = await call('POST', '/api/auth/login', { body: { pin: PINS.staff } });
  assert.equal(asStaff.json.role, 'staff');
  const setCookie = asStaff.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Secure/); // publicUrl is https

  assert.equal((await call('GET', '/api/auth/me', { cookie: cookies.owner })).json.role, 'owner');
  assert.equal((await call('GET', '/api/auth/me')).status, 401);

  // A staff cookie edited to say "owner" fails the signature check.
  const [payload, signature] = cookies.staff.split('=')[1].split('.');
  const forgedPayload = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url')), role: 'owner' })).toString('base64url');
  const forged = `ks_session=${forgedPayload}.${signature}`;
  assert.equal((await call('GET', '/api/owner/overview', { cookie: forged })).status, 401);

  const out = await call('POST', '/api/auth/logout', { cookie: cookies.staff });
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
});

test('five wrong PINs lock logins from that address for a while', async () => {
  const app = await start();
  try {
    for (let i = 0; i < 5; i += 1) {
      assert.equal((await callAt(app.base, 'POST', '/api/auth/login', { body: { pin: '0000' } })).status, 401);
    }
    const locked = await callAt(app.base, 'POST', '/api/auth/login', { body: { pin: PINS.owner } });
    assert.equal(locked.status, 429);
  } finally {
    await new Promise((resolve) => app.server.close(resolve));
    fs.rmSync(app.dir, { recursive: true, force: true });
  }
});

test('staff and owner must have different PINs', () => {
  assert.throws(() => createApp({ dataFile: path.join(dir, 'x.json'), pins: { staff: '1111', owner: '1111' } }), /must be different/);
});

// ---------------- Staff: orders at the counter ----------------

test('staff can add an order for a counter customer, paid in cash now', async () => {
  const stockBefore = (await owner('GET', '/api/owner/inventory')).json.items.find((i) => i.id === 'pisang-goreng').stock;
  const res = await staff('POST', '/api/staff/orders', {
    orderType: 'take_away',
    customerName: 'Walk-in',
    payment: 'cash',
    items: [{ productId: 'pisang-goreng', qty: 2 }],
  });
  assert.equal(res.status, 201);
  assert.equal(res.json.source, 'counter');
  assert.match(res.json.queueNumber, /^A\d{3}$/);
  assert.equal(res.json.payment.status, 'paid');
  assert.equal(res.json.payment.method, 'cash');
  const stockAfter = (await owner('GET', '/api/owner/inventory')).json.items.find((i) => i.id === 'pisang-goreng').stock;
  assert.equal(stockAfter, stockBefore - 2);
});

test('counter orders can also be paid later or by showing a QRIS code', async () => {
  const later = await staff('POST', '/api/staff/orders', {
    orderType: 'dine_in',
    tableNumber: '9',
    payment: 'later',
    items: [{ productId: 'mie-goreng', qty: 1 }],
  });
  assert.equal(later.json.payment.status, 'unpaid');
  assert.equal(later.json.payment.method, null);

  const qris = await staff('POST', '/api/staff/orders', {
    orderType: 'take_away',
    payment: 'qris',
    items: [{ productId: 'es-teh-manis', qty: 1 }],
  });
  assert.equal(qris.json.payment.display.type, 'qr');
  assert.equal(qris.json.paymentError, null);

  const queue = await call('GET', '/api/queue');
  assert.ok(queue.json.received.includes(later.json.queueNumber));
});

test('counter orders with a bad payment choice are refused before an order is made', async () => {
  const before = (await staff('GET', '/api/staff/orders')).json.orders.length;
  const bad = await staff('POST', '/api/staff/orders', { orderType: 'take_away', payment: 'bitcoin', items: [{ productId: 'americano', qty: 1 }] });
  assert.equal(bad.status, 400);
  const noBank = await staff('POST', '/api/staff/orders', { orderType: 'take_away', payment: 'mbanking', items: [{ productId: 'americano', qty: 1 }] });
  assert.equal(noBank.status, 400);
  assert.equal((await staff('GET', '/api/staff/orders')).json.orders.length, before);
});

// ---------------- Owner ----------------

test('owner overview shows today, the live queue, payments, sources and stock alerts', async () => {
  await owner('PATCH', '/api/owner/menu/cokelat-panas', { stock: 3 });
  const o = (await owner('GET', '/api/owner/overview')).json;
  assert.ok(o.sales.total > 0);
  assert.ok(o.sales.orders >= 2);
  assert.ok(o.ordersToday >= o.sales.orders);
  assert.ok(o.live.received >= 1);
  assert.ok(o.live.unpaidOrders >= 1);
  assert.ok(o.paymentMethods.some((m) => m.method === 'cash'));
  assert.ok(o.sources.qr >= 1 && o.sources.counter >= 1);
  assert.ok(o.stockAlerts.some((s) => s.id === 'cokelat-panas' && s.status === 'low'));
  assert.ok(o.recentOrders.length > 0 && o.recentOrders.length <= 8);
  assert.ok(o.live.longestWait.minutes >= 0);
});

test('inventory: add an item, edit its stock to zero (sold out), then remove it', async () => {
  const added = await owner('POST', '/api/owner/menu', { name: 'Es Kopi Pandan', category: 'coffee', price: 19000, stock: 12 });
  assert.equal(added.status, 201);
  const id = added.json.id;
  await owner('PATCH', `/api/owner/menu/${id}`, { stock: 0 });
  const inv = await owner('GET', '/api/owner/inventory');
  assert.equal(inv.json.items.find((i) => i.id === id).status, 'out');
  assert.equal((await call('GET', '/api/menu')).json.items.find((i) => i.id === id).available, false);
  assert.equal((await owner('PATCH', `/api/owner/menu/${id}`, { price: -1 })).status, 400);
  assert.equal((await owner('DELETE', `/api/owner/menu/${id}`)).status, 200);
  assert.equal((await call('GET', '/api/menu')).json.items.some((i) => i.id === id), false);
});

test('sales report and table QR codes', async () => {
  const report = await owner('GET', '/api/owner/sales?period=week');
  assert.ok(report.json.totalSales > 0);
  assert.equal(report.json.daily.length, 7);
  assert.equal((await owner('GET', '/api/owner/sales?period=year')).status, 400);

  const tables = await owner('GET', '/api/owner/tables?count=3');
  assert.equal(tables.json.tables[2].url, 'https://kedai.example/?table=3');
  assert.match(tables.json.tables[0].qrImage, /^data:image\/png;base64,/);
  assert.equal((await owner('GET', '/api/owner/tables?count=0')).status, 400);
});

// ---------------- Pages ----------------

test('pages are served; the old /admin address goes to /staff', async () => {
  for (const page of ['/', '/cart', '/order', '/queue', '/staff', '/staff/orders', '/staff/new', '/owner', '/owner/overview', '/owner/orders', '/owner/sales', '/owner/inventory', '/owner/tables']) {
    const res = await call('GET', page);
    assert.equal(res.status, 200, page);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
  }
  const old = await call('GET', '/admin/inventory');
  assert.equal(old.status, 302);
  assert.equal(old.headers.get('location'), '/staff');
  assert.equal((await call('GET', '/package.json')).status, 404);
  assert.equal((await call('GET', '/%E0%A4%A')).status, 400);
});

test('customer pages never link to the staff or owner pages', async () => {
  for (const file of ['/', '/cart', '/order', '/queue', '/js/customer/menu.js', '/js/customer/cart.js', '/js/customer/order.js', '/js/display/queue.js', '/js/common.js']) {
    const res = await call('GET', file);
    assert.equal(res.status, 200, file);
    assert.doesNotMatch(res.json, /\/(staff|owner|admin)\b/, `${file} mentions a staff or owner address`);
  }
});

test('unknown routes and bad methods return clean errors', async () => {
  assert.equal((await call('GET', '/api/nothing')).status, 404);
  assert.equal((await call('DELETE', '/api/menu')).status, 405);
  assert.equal((await call('GET', '/api/orders/does-not-exist')).status, 404);
});

// ---------------- Security ----------------

test('every response carries the security headers, including a strict script policy and HSTS over HTTPS', async () => {
  for (const url of ['/', '/staff', '/api/menu']) {
    const res = await call('GET', url);
    const csp = res.headers.get('content-security-policy');
    assert.match(csp, /script-src 'self'(;|$)/, url);
    assert.match(csp, /frame-ancestors 'none'/, url);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('strict-transport-security'), /max-age=\d+/);
  }
});

test('a page on another site cannot make changes, even with a staff cookie', async () => {
  const fromElsewhere = { origin: 'https://evil.example' };
  const login = await call('POST', '/api/auth/login', { body: { pin: PINS.owner }, headers: fromElsewhere });
  assert.equal(login.status, 403);
  const status = await call('POST', '/api/staff/orders', {
    body: { orderType: 'take_away', items: [{ productId: 'americano', qty: 1 }], payment: 'cash' },
    cookie: cookies.staff,
    headers: { origin: 'null' },
  });
  assert.equal(status.status, 403);
  // The site itself (by Host or by PUBLIC_URL) is fine.
  assert.equal((await call('POST', '/api/auth/login', { body: { pin: PINS.staff }, headers: { origin: base } })).status, 200);
  assert.equal((await call('POST', '/api/auth/login', { body: { pin: PINS.staff }, headers: { origin: 'https://kedai.example' } })).status, 200);
});

test('request bodies must be JSON', async () => {
  const res = await call('POST', '/api/orders', {
    raw: 'orderType=take_away',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
  assert.equal(res.status, 415);
});

test('orders and payment attempts are rate limited; behind a proxy each customer counts separately', async () => {
  const limited = await start({
    trustProxy: true,
    limits: { ordersPerAddress: { limit: 2, windowMs: 60_000 }, paymentStartsPerOrder: { limit: 2, windowMs: 60_000 } },
  });
  try {
    const body = { orderType: 'take_away', items: [{ productId: 'americano', qty: 1 }] };
    const from = (ip) => ({ body, headers: { 'x-forwarded-for': `203.0.113.9, ${ip}` } });
    assert.equal((await callAt(limited.base, 'POST', '/api/orders', from('198.51.100.1'))).status, 201);
    const second = await callAt(limited.base, 'POST', '/api/orders', from('198.51.100.1'));
    assert.equal(second.status, 201);
    const third = await callAt(limited.base, 'POST', '/api/orders', from('198.51.100.1'));
    assert.equal(third.status, 429);
    assert.match(third.json.error, /Too many orders/);
    assert.equal((await callAt(limited.base, 'POST', '/api/orders', from('198.51.100.2'))).status, 201);

    const id = second.json.id;
    const pay = (method) => callAt(limited.base, 'POST', `/api/orders/${id}/payment`, { body: { method } });
    assert.equal((await pay('qris')).status, 200);
    assert.equal((await pay('dana')).status, 200);
    assert.equal((await pay('qris')).status, 429);
    assert.equal((await pay('cash')).status, 200, 'cash makes no charge, so it is never limited');
  } finally {
    await new Promise((resolve) => limited.server.close(resolve));
    fs.rmSync(limited.dir, { recursive: true, force: true });
  }
});

test('a photo named after a menu item replaces its illustration', async () => {
  const photos = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-photos-'));
  fs.writeFileSync(path.join(photos, 'americano.jpg'), 'x');
  fs.writeFileSync(path.join(photos, 'notes.txt'), 'x');
  fs.writeFileSync(path.join(photos, 'bad name.png'), 'x');
  const withPhotos = await start({ photoDir: photos });
  try {
    const { json } = await callAt(withPhotos.base, 'GET', '/api/menu');
    assert.equal(json.items.find((i) => i.id === 'americano').image, '/img/menu/americano.jpg');
    assert.equal(json.items.find((i) => i.id === 'cappuccino').image, null);
    assert.ok(json.items.every((i) => i.image === null || /^\/img\/menu\/[\w-]+\.(jpe?g|png|webp)$/.test(i.image)));
  } finally {
    await new Promise((resolve) => withPhotos.server.close(resolve));
    fs.rmSync(withPhotos.dir, { recursive: true, force: true });
    fs.rmSync(photos, { recursive: true, force: true });
  }
});
