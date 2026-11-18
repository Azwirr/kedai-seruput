import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMidtransProvider, mapTransactionStatus, midtransHosts, safeLink } from '../src/midtrans.js';
import { createApp } from '../src/app.js';

// Everything here runs against a stubbed fetch. No request reaches Midtrans.
const SERVER_KEY = 'SB-Mid-server-TEST-ONLY';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const ITEMS = [
  { productId: 'americano', name: 'Americano', unitPrice: 15000, qty: 2, lineTotal: 30000 },
  { productId: 'nasi-goreng', name: 'Nasi Goreng Spesial', unitPrice: 22000, qty: 1, lineTotal: 22000 },
];
const TOTAL = 52000;

function fakeFetch(respond) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const call = {
      url: String(url),
      method: init.method || 'GET',
      headers: init.headers || {},
      body: init.body ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const { status = 200, json, bytes } = respond(call);
    if (bytes) return new Response(bytes, { status, headers: { 'content-type': 'image/png' } });
    return new Response(JSON.stringify(json ?? {}), { status, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, calls };
}

function charge(provider, overrides = {}) {
  return provider.createCharge({
    orderId: 'SR-TEST01-abc',
    code: 'SR-TEST01',
    total: TOTAL,
    items: ITEMS,
    customerName: 'Rina Nur Azizah Pratiwi Sanjaya',
    method: 'qris',
    bank: null,
    ...overrides,
  });
}

function sign(body) {
  const signature_key = createHash('sha512')
    .update(`${body.order_id}${body.status_code}${body.gross_amount}${SERVER_KEY}`)
    .digest('hex');
  return { ...body, signature_key };
}

test('QRIS uses the Core API charge and shows the QR image Midtrans returns', async () => {
  const { fetchImpl, calls } = fakeFetch((call) => {
    if (call.url.endsWith('/v2/charge')) {
      return {
        json: {
          status_code: '201',
          transaction_status: 'pending',
          actions: [{ name: 'generate-qr-code', method: 'GET', url: 'https://api.midtrans.com/v2/qris/abc/qr-code' }],
        },
      };
    }
    return { bytes: PNG };
  });
  const provider = createMidtransProvider({ serverKey: SERVER_KEY, env: 'sandbox', fetchImpl });
  const result = await charge(provider);

  const [chargeCall, imageCall] = calls;
  assert.equal(chargeCall.method, 'POST');
  assert.equal(chargeCall.url, 'https://api.sandbox.midtrans.com/v2/charge');
  assert.equal(chargeCall.headers.Authorization, `Basic ${Buffer.from(`${SERVER_KEY}:`).toString('base64')}`);
  assert.equal(chargeCall.body.payment_type, 'qris');
  assert.equal(chargeCall.body.qris.acquirer, 'gopay');
  assert.equal(chargeCall.body.transaction_details.gross_amount, TOTAL);
  assert.equal(chargeCall.body.transaction_details.order_id, 'SR-TEST01-abc');
  assert.equal(chargeCall.body.customer_details.first_name.length, 20);

  assert.equal(imageCall.url, 'https://api.midtrans.com/v2/qris/abc/qr-code');
  assert.equal(imageCall.headers.Authorization, `Basic ${Buffer.from(`${SERVER_KEY}:`).toString('base64')}`);

  assert.equal(result.provider, 'midtrans');
  assert.equal(result.reference, 'SR-TEST01-abc');
  assert.equal(result.display.type, 'qr');
  assert.match(result.display.qrImage, /^data:image\/png;base64,/);
});

test('item lines add up to the gross amount Midtrans is given', async () => {
  const { fetchImpl, calls } = fakeFetch((call) =>
    call.url.endsWith('/v2/charge')
      ? { json: { transaction_status: 'pending', actions: [{ name: 'generate-qr-code', url: 'https://api.midtrans.com/q' }] } }
      : { bytes: PNG },
  );
  const provider = createMidtransProvider({ serverKey: SERVER_KEY, fetchImpl });
  await charge(provider);
  const body = calls[0].body;
  const sum = body.item_details.reduce((s, i) => s + i.price * i.quantity, 0);
  assert.equal(sum, body.transaction_details.gross_amount);
});

test('GoPay returns a deeplink for phones and a QR image for desktops', async () => {
  const { fetchImpl, calls } = fakeFetch((call) => {
    if (call.url.endsWith('/v2/charge')) {
      return {
        json: {
          transaction_status: 'pending',
          actions: [
            { name: 'generate-qr-code', method: 'GET', url: 'https://api.midtrans.com/v2/gopay/q/qr-code' },
            { name: 'deeplink-redirect', method: 'GET', url: 'gojek://gopay/pay' },
            { name: 'cancel', method: 'POST', url: 'https://api.midtrans.com/v2/x/cancel' },
          ],
        },
      };
    }
    return { bytes: PNG };
  });
  const provider = createMidtransProvider({ serverKey: SERVER_KEY, fetchImpl });
  const result = await charge(provider, { method: 'ewallet' });
  assert.equal(calls[0].body.payment_type, 'gopay');
  assert.equal(result.display.type, 'qr');
  assert.equal(result.display.deeplink, 'gojek://gopay/pay');
  assert.match(result.display.qrImage, /^data:image\/png;base64,/);
});

test('DANA goes through Snap, limited to DANA, and sends the customer to the payment page', async () => {
  const { fetchImpl, calls } = fakeFetch(() => ({
    json: { token: 'snap-token', redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/abc' },
  }));
  const provider = createMidtransProvider({ serverKey: SERVER_KEY, env: 'sandbox', fetchImpl });
  const result = await charge(provider, { method: 'dana' });
  assert.equal(calls[0].url, 'https://app.sandbox.midtrans.com/snap/v1/transactions');
  assert.deepEqual(calls[0].body.enabled_payments, ['dana']);
  assert.equal(result.display.type, 'redirect');
  assert.equal(result.display.url, 'https://app.sandbox.midtrans.com/snap/v4/redirection/abc');
});

test('BCA, BRI and BNI show the virtual account number from va_numbers', async () => {
  for (const bank of ['bca', 'bri', 'bni']) {
    const { fetchImpl, calls } = fakeFetch(() => ({
      json: { transaction_status: 'pending', va_numbers: [{ bank, va_number: '8127850000001' }] },
    }));
    const provider = createMidtransProvider({ serverKey: SERVER_KEY, fetchImpl });
    const result = await charge(provider, { method: 'mbanking', bank });
    assert.equal(calls[0].body.payment_type, 'bank_transfer');
    assert.equal(calls[0].body.bank_transfer.bank, bank);
    assert.deepEqual(result.display, { type: 'va', bank, number: '8127850000001', hint: result.display.hint });
  }
});

test('Mandiri uses Mandiri Bill Payment (echannel) and shows the company code and bill key', async () => {
  const { fetchImpl, calls } = fakeFetch(() => ({
    json: { transaction_status: 'pending', bill_key: '778347787706', biller_code: '70012' },
  }));
  const provider = createMidtransProvider({ serverKey: SERVER_KEY, fetchImpl });
  const result = await charge(provider, { method: 'mbanking', bank: 'mandiri' });
  assert.equal(calls[0].body.payment_type, 'echannel');
  assert.ok(calls[0].body.echannel.bill_info1.length <= 10);
  assert.ok(calls[0].body.echannel.bill_info2.length <= 30);
  assert.equal(result.display.type, 'bill');
  assert.equal(result.display.companyCode, '70012');
  assert.equal(result.display.billKey, '778347787706');
});

test('a Midtrans error stops the charge with a clear message', async () => {
  const { fetchImpl } = fakeFetch(() => ({ status: 400, json: { status_code: '400', error_messages: ['bad request'] } }));
  const provider = createMidtransProvider({ serverKey: SERVER_KEY, fetchImpl });
  await assert.rejects(charge(provider), /QRIS charge failed \(HTTP 400\)/);
});

test('status checks map Midtrans statuses onto the order outcome', async () => {
  let transactionStatus = 'settlement';
  const { fetchImpl, calls } = fakeFetch(() => ({ json: { transaction_status: transactionStatus } }));
  const provider = createMidtransProvider({ serverKey: SERVER_KEY, env: 'production', fetchImpl });

  assert.equal((await provider.checkStatus('SR-TEST01-abc')).status, 'paid');
  assert.equal(calls[0].url, 'https://api.midtrans.com/v2/SR-TEST01-abc/status');

  transactionStatus = 'expire';
  assert.equal((await provider.checkStatus('SR-TEST01-abc')).status, 'expired');
  transactionStatus = 'pending';
  assert.equal((await provider.checkStatus('SR-TEST01-abc')).status, 'pending');

  const missing = fakeFetch(() => ({ status: 404, json: { status_code: '404' } }));
  const notYet = createMidtransProvider({ serverKey: SERVER_KEY, fetchImpl: missing.fetchImpl });
  assert.equal((await notYet.checkStatus('SR-NEW')).status, 'pending');
});

test('notifications are accepted only with a valid SHA512 signature', () => {
  const provider = createMidtransProvider({ serverKey: SERVER_KEY, fetchImpl: fakeFetch(() => ({})).fetchImpl });
  const body = { order_id: 'SR-TEST01-abc', status_code: '200', gross_amount: '52000.00', transaction_status: 'settlement' };

  assert.equal(provider.verifyNotification(sign(body)), true);
  assert.equal(provider.verifyNotification({ ...sign(body), gross_amount: '1.00' }), false);
  assert.equal(provider.verifyNotification({ ...sign(body), order_id: 'SR-OTHER' }), false);
  assert.equal(provider.verifyNotification(body), false);
  assert.equal(provider.verifyNotification(null), false);
});

test('transaction statuses map as documented', () => {
  assert.equal(mapTransactionStatus('settlement'), 'paid');
  assert.equal(mapTransactionStatus('capture'), 'paid');
  assert.equal(mapTransactionStatus('expire'), 'expired');
  assert.equal(mapTransactionStatus('deny'), 'denied');
  assert.equal(mapTransactionStatus('cancel'), 'cancelled');
  assert.equal(mapTransactionStatus('pending'), 'pending');
  assert.equal(mapTransactionStatus('refund'), 'pending');
});

test('hosts follow the environment and a server key is required', () => {
  assert.equal(midtransHosts('sandbox').core, 'https://api.sandbox.midtrans.com');
  assert.equal(midtransHosts('production').core, 'https://api.midtrans.com');
  assert.equal(midtransHosts('production').snap, 'https://app.midtrans.com');
  assert.throws(() => createMidtransProvider({ serverKey: '' }), /MIDTRANS_SERVER_KEY is required/);
});

// ---- End to end through the HTTP API, with the stubbed Midtrans behind it ----

let dir;
let server;
let base;
let state;
let fake;

before(async () => {
  state = { chargeFails: false, transactionStatus: 'pending' };
  fake = fakeFetch((call) => {
    if (call.url.endsWith('/v2/charge')) {
      if (state.chargeFails) return { status: 400, json: { error_messages: ['down'] } };
      if (call.body.payment_type === 'bank_transfer') {
        return { json: { transaction_status: 'pending', va_numbers: [{ bank: 'bca', va_number: '8127850000001' }] } };
      }
      return {
        json: {
          transaction_status: 'pending',
          actions: [{ name: 'generate-qr-code', url: 'https://api.midtrans.com/v2/qris/x/qr-code' }],
        },
      };
    }
    if (call.url.endsWith('/qr-code')) return { bytes: PNG };
    if (call.url.endsWith('/status')) {
      if (state.statusMissing) return { status: 404, json: { status_code: '404' } };
      const ref = decodeURIComponent(call.url.split('/v2/')[1].replace(/\/status$/, ''));
      return {
        json: { transaction_status: state.statusByRef?.[ref] ?? state.transactionStatus, gross_amount: state.grossAmount ?? '12000.00' },
      };
    }
    return { status: 500, json: {} };
  });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-midtrans-'));
  const provider = createMidtransProvider({ serverKey: SERVER_KEY, env: 'sandbox', fetchImpl: fake.fetchImpl });
  server = createApp({ dataFile: path.join(dir, 'db.json'), pins: { staff: '4321', owner: '8765' }, paymentProvider: provider });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
});

async function api(method, url, body, headers = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const tehTarik = { orderType: 'dine_in', tableNumber: '3', items: [{ productId: 'teh-tarik', qty: 1 }] };

// Places an order, then picks BCA mobile banking, which charges Midtrans.
async function orderWithBca() {
  const created = await api('POST', '/api/orders', tehTarik);
  const chosen = await api('POST', `/api/orders/${created.json.id}/payment`, { method: 'mbanking', bank: 'bca' });
  return { id: created.json.id, chosen };
}

const lastChargeOrderId = () =>
  fake.calls.filter((c) => c.url.endsWith('/v2/charge')).at(-1).body.transaction_details.order_id;

test('choosing mobile banking charges Midtrans and shows the virtual account', async () => {
  state.chargeFails = false;
  const { chosen } = await orderWithBca();
  assert.equal(chosen.status, 200);
  assert.equal(chosen.json.status, 'received');
  assert.equal(chosen.json.simulatePayment, false);
  assert.deepEqual(
    { type: chosen.json.payment.display.type, number: chosen.json.payment.display.number },
    { type: 'va', number: '8127850000001' },
  );
  assert.equal(fake.calls.filter((c) => c.url.endsWith('/v2/charge')).at(-1).body.transaction_details.gross_amount, 12000);
});

test('choosing cash does not call Midtrans', async () => {
  const created = await api('POST', '/api/orders', tehTarik);
  const charges = fake.calls.filter((c) => c.url.endsWith('/v2/charge')).length;
  const cash = await api('POST', `/api/orders/${created.json.id}/payment`, { method: 'cash' });
  assert.deepEqual(cash.json.payment.display, { type: 'cash' });
  assert.equal(fake.calls.filter((c) => c.url.endsWith('/v2/charge')).length, charges);
});

test('the order page checks Midtrans and records a settled payment', async () => {
  state.chargeFails = false;
  const { id } = await orderWithBca();
  state.transactionStatus = 'settlement';
  const seen = await api('GET', `/api/orders/${id}`);
  assert.equal(seen.json.payment.status, 'paid');
  assert.equal(seen.json.status, 'received', 'payment does not move the order on the kitchen board');
  assert.equal(seen.json.payment.display, null);
  state.transactionStatus = 'pending';
});

test('a signed webhook confirms the payment; an unsigned one is refused', async () => {
  state.chargeFails = false;
  const { id } = await orderWithBca();
  const created = { json: { id } };
  const orderId = lastChargeOrderId();

  const forged = await api('POST', '/api/payments/midtrans/notification', {
    order_id: orderId,
    status_code: '200',
    gross_amount: '12000.00',
    transaction_status: 'settlement',
    signature_key: 'nope',
  });
  assert.equal(forged.status, 403);

  const wrongAmount = await api('POST', '/api/payments/midtrans/notification', sign({
    order_id: orderId,
    status_code: '200',
    gross_amount: '1.00',
    transaction_status: 'settlement',
  }));
  assert.equal(wrongAmount.status, 400);

  state.statusByRef = { [orderId]: 'settlement' };
  const ok = await api('POST', '/api/payments/midtrans/notification', sign({
    order_id: orderId,
    status_code: '200',
    gross_amount: '12000.00',
    transaction_status: 'settlement',
  }));
  assert.equal(ok.status, 200);
  state.statusByRef = undefined;
  const seen = await api('GET', `/api/orders/${created.json.id}`);
  assert.equal(seen.json.payment.status, 'paid');
});

test('a signed notification is not trusted on its own: Midtrans is asked for the real status', async () => {
  state.chargeFails = false;
  const { id } = await orderWithBca();
  // Signed, but the signature does not cover transaction_status. Midtrans itself still says pending.
  const res = await api('POST', '/api/payments/midtrans/notification', sign({
    order_id: lastChargeOrderId(),
    status_code: '201',
    gross_amount: '12000.00',
    transaction_status: 'settlement',
  }));
  assert.equal(res.status, 200);
  const seen = await api('GET', `/api/orders/${id}`);
  assert.equal(seen.json.payment.status, 'unpaid');
});

test('a settled payment for a different amount is not counted', async () => {
  state.chargeFails = false;
  const { id } = await orderWithBca();
  const ref = lastChargeOrderId();
  state.statusByRef = { [ref]: 'settlement' };
  state.grossAmount = '1000.00';
  const res = await api('POST', '/api/payments/midtrans/notification', sign({
    order_id: ref,
    status_code: '200',
    gross_amount: '12000.00',
    transaction_status: 'settlement',
  }));
  assert.equal(res.status, 400);
  const seen = await api('GET', `/api/orders/${id}`);
  state.statusByRef = undefined;
  state.grossAmount = undefined;
  assert.equal(seen.json.payment.status, 'unpaid');
});

test('an expired payment keeps the order and lets the customer choose again', async () => {
  state.chargeFails = false;
  const { id } = await orderWithBca();
  state.statusByRef = { [lastChargeOrderId()]: 'expire' };
  const res = await api('POST', '/api/payments/midtrans/notification', sign({
    order_id: lastChargeOrderId(),
    status_code: '202',
    gross_amount: '12000.00',
    transaction_status: 'expire',
  }));
  state.statusByRef = undefined;
  assert.equal(res.status, 200);
  const seen = await api('GET', `/api/orders/${id}`);
  assert.equal(seen.json.status, 'received');
  assert.equal(seen.json.payment.status, 'unpaid');
  assert.equal(seen.json.payment.method, null);
  assert.equal(seen.json.payment.lastFailure, 'expired');
});

test('if Midtrans refuses the charge, the order stays unpaid and the customer gets a clear error', async () => {
  const created = await api('POST', '/api/orders', tehTarik);
  state.chargeFails = true;
  const res = await api('POST', `/api/orders/${created.json.id}/payment`, { method: 'qris' });
  state.chargeFails = false;
  assert.equal(res.status, 502);
  assert.match(res.json.error, /Payment could not be started/);
  const seen = await api('GET', `/api/orders/${created.json.id}`);
  assert.equal(seen.json.payment.method, null);
  assert.equal(seen.json.status, 'received');
});

test('the simulate-payment shortcut is refused when Midtrans is the provider', async () => {
  state.chargeFails = false;
  const { id } = await orderWithBca();
  const res = await api('POST', `/api/orders/${id}/pay`);
  assert.equal(res.status, 403);
});

test('a payment on an earlier charge still counts after the customer switched method (webhook)', async () => {
  state.chargeFails = false;
  const { id } = await orderWithBca();
  const firstCharge = lastChargeOrderId();
  await api('POST', `/api/orders/${id}/payment`, { method: 'qris' });
  const secondCharge = lastChargeOrderId();
  assert.notEqual(firstCharge, secondCharge);

  // The abandoned BCA charge expiring must not wipe out the QRIS choice the customer is looking at.
  state.statusByRef = { [firstCharge]: 'expire' };
  await api('POST', '/api/payments/midtrans/notification', sign({
    order_id: firstCharge,
    status_code: '202',
    gross_amount: '12000.00',
    transaction_status: 'expire',
  }));
  let seen = await api('GET', `/api/orders/${id}`);
  assert.equal(seen.json.payment.method, 'qris');
  assert.equal(seen.json.payment.display.type, 'qr');

  // But money arriving on it is matched to the order.
  state.statusByRef = { [firstCharge]: 'settlement' };
  const paid = await api('POST', '/api/payments/midtrans/notification', sign({
    order_id: firstCharge,
    status_code: '200',
    gross_amount: '12000.00',
    transaction_status: 'settlement',
  }));
  state.statusByRef = undefined;
  assert.equal(paid.json.matched, true);
  seen = await api('GET', `/api/orders/${id}`);
  assert.equal(seen.json.payment.status, 'paid');
});

test('the order page also finds a payment made on an earlier charge (status check)', async () => {
  state.chargeFails = false;
  const { id } = await orderWithBca();
  const firstCharge = lastChargeOrderId();
  await api('POST', `/api/orders/${id}/payment`, { method: 'qris' });
  state.statusByRef = { [firstCharge]: 'settlement' };
  const seen = await api('GET', `/api/orders/${id}`);
  state.statusByRef = undefined;
  assert.equal(seen.json.payment.status, 'paid');
});

test('the server key goes only to Midtrans hosts, and the QR must really be an image', async () => {
  const qrAt = (url, respond) => {
    const fake = fakeFetch((call) =>
      call.url.endsWith('/v2/charge') ? { json: { actions: [{ name: 'generate-qr-code', url }] } } : respond(call),
    );
    return { fake, provider: createMidtransProvider({ serverKey: SERVER_KEY, fetchImpl: fake.fetchImpl }) };
  };

  const lookalike = qrAt('https://evilmidtrans.com/qr.png', () => ({ bytes: PNG }));
  await charge(lookalike.provider);
  assert.equal(lookalike.fake.calls[1].headers.Authorization, undefined);

  const notImage = qrAt('https://api.midtrans.com/v2/qris/x/qr-code', () => ({ json: { not: 'an image' } }));
  await assert.rejects(charge(notImage.provider), /unexpected type/);

  const plainHttp = qrAt('http://api.midtrans.com/v2/qris/x/qr-code', () => ({ bytes: PNG }));
  await assert.rejects(charge(plainHttp.provider), /not HTTPS/);
});

test('payment links must be https (or the GoPay app); anything else is dropped', async () => {
  assert.equal(safeLink('https://app.midtrans.com/snap/x'), 'https://app.midtrans.com/snap/x');
  assert.equal(safeLink('javascript:alert(1)'), null);
  assert.equal(safeLink('gojek://gopay/pay'), null);
  assert.equal(safeLink('gojek://gopay/pay', ['https:', 'gojek:']), 'gojek://gopay/pay');
  assert.equal(safeLink('not a url'), null);

  const { fetchImpl } = fakeFetch(() => ({ json: { redirect_url: 'javascript:alert(1)' } }));
  const provider = createMidtransProvider({ serverKey: SERVER_KEY, fetchImpl });
  await assert.rejects(charge(provider, { method: 'dana' }), /no HTTPS redirect_url/);
});
