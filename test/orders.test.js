import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createOrder,
  validateOrderInput,
  validatePaymentChoice,
  choosePayment,
  markPaid,
  failPayment,
  applyPaymentStatus,
  setStatus,
  queueBoard,
  ordersAhead,
  STATUS,
  CASH,
  DomainError,
} from '../src/orders.js';
import { MENU_SEED } from '../src/menu.js';

// Jakarta is UTC+7: these are 10:00 WIB on consecutive days.
const DAY_1 = new Date('2026-11-04T03:00:00Z');
const DAY_2 = new Date('2026-11-05T03:00:00Z');

const freshDraft = () => ({ menu: structuredClone(MENU_SEED), orders: [], queue: { day: null, last: 0 } });
const cart = [
  { productId: 'americano', qty: 2 },
  { productId: 'nasi-goreng', qty: 1 },
];
const atTable5 = { orderType: 'dine_in', tableNumber: '5', note: 'less sugar', items: cart };
const stockOf = (draft, id) => draft.menu.find((m) => m.id === id).stock;
// A stand-in for what a payment provider returns from createCharge().
const qrCharge = { provider: 'simulated', reference: 'SIM-TEST', display: { type: 'qr', qrImage: 'data:image/png;base64,AA==' } };

test('total is computed from menu prices, client prices are ignored', () => {
  const input = { ...atTable5, items: [{ productId: 'americano', qty: 2, unitPrice: 1 }, { productId: 'nasi-goreng', qty: 1 }] };
  const result = validateOrderInput(input, MENU_SEED);
  assert.equal(result.ok, true);
  assert.equal(result.value.total, 2 * 15000 + 22000);
  assert.equal(result.value.items[0].unitPrice, 15000);
});

test('the name is optional; table, cart and quantities are checked', () => {
  assert.equal(validateOrderInput({ ...atTable5, customerName: '' }, MENU_SEED).ok, true);
  assert.equal(validateOrderInput({ ...atTable5, customerName: 'x'.repeat(41) }, MENU_SEED).ok, false);
  assert.equal(validateOrderInput({ ...atTable5, tableNumber: '' }, MENU_SEED).ok, false);
  assert.equal(validateOrderInput({ orderType: 'take_away', items: cart }, MENU_SEED).ok, true);
  assert.equal(validateOrderInput({ ...atTable5, orderType: 'delivery' }, MENU_SEED).ok, false);
  assert.equal(validateOrderInput({ ...atTable5, items: [] }, MENU_SEED).ok, false);
  assert.equal(validateOrderInput({ ...atTable5, items: [{ productId: 'nope', qty: 1 }] }, MENU_SEED).ok, false);
  assert.equal(validateOrderInput({ ...atTable5, items: [{ productId: 'teh-tarik', qty: 0 }] }, MENU_SEED).ok, false);
});

test('stock limits what can be ordered', () => {
  const menu = structuredClone(MENU_SEED);
  menu.find((m) => m.id === 'americano').stock = 0;
  menu.find((m) => m.id === 'roti-bakar').stock = 2;
  assert.match(validateOrderInput({ ...atTable5, items: [{ productId: 'americano', qty: 1 }] }, menu).errors[0], /sold out/);
  assert.match(validateOrderInput({ ...atTable5, items: [{ productId: 'roti-bakar', qty: 3 }] }, menu).errors[0], /Only 2 Roti Bakar left/);
  assert.equal(validateOrderInput({ ...atTable5, items: [{ productId: 'roti-bakar', qty: 2 }] }, menu).ok, true);
});

test('a new order gets its queue number straight away and starts as Received, unpaid', () => {
  const draft = freshDraft();
  const order = createOrder(draft, atTable5, { now: DAY_1 });
  assert.equal(order.queueNumber, 'A001');
  assert.equal(order.status, STATUS.RECEIVED);
  assert.equal(order.payment.status, 'unpaid');
  assert.equal(order.payment.method, null);
  assert.equal(createOrder(draft, atTable5, { now: DAY_1 }).queueNumber, 'A002');
});

test('queue numbers restart every day', () => {
  const draft = freshDraft();
  createOrder(draft, atTable5, { now: DAY_1 });
  createOrder(draft, atTable5, { now: DAY_1 });
  const next = createOrder(draft, atTable5, { now: DAY_2 });
  assert.equal(next.queueNumber, 'A001');
  assert.equal(next.queueDay, '2026-11-05');
});

test('payment choices: cash, digital methods, and mobile banking needs a bank', () => {
  assert.deepEqual(validatePaymentChoice({ method: 'cash' }), { method: CASH, bank: null });
  for (const method of ['qris', 'dana', 'ewallet']) assert.equal(validatePaymentChoice({ method }).method, method);
  assert.deepEqual(validatePaymentChoice({ method: 'mbanking', bank: 'bri' }), { method: 'mbanking', bank: 'bri' });
  assert.throws(() => validatePaymentChoice({ method: 'mbanking' }), /bank/);
  assert.throws(() => validatePaymentChoice({ method: 'bitcoin' }), /Choose cash/);
  assert.throws(() => validatePaymentChoice({}), DomainError);
});

test('choosing cash shows the cashier instruction; choosing digital stores the provider display', () => {
  const draft = freshDraft();
  const order = createOrder(draft, atTable5, { now: DAY_1 });
  choosePayment(draft, order.id, { method: CASH, bank: null });
  assert.deepEqual(draft.orders[0].payment.display, { type: 'cash' });

  // The customer changes their mind before paying.
  choosePayment(draft, order.id, { method: 'qris', bank: null, charge: qrCharge });
  assert.equal(draft.orders[0].payment.method, 'qris');
  assert.equal(draft.orders[0].payment.reference, 'SIM-TEST');
  assert.equal(draft.orders[0].payment.display.type, 'qr');
});

test('paying records the transaction once and takes the items off the stock', () => {
  const draft = freshDraft();
  const order = createOrder(draft, atTable5, { now: DAY_1 });
  const before = stockOf(draft, 'americano');

  markPaid(draft, order.id, { now: DAY_1 });
  assert.equal(draft.orders[0].payment.status, 'paid');
  assert.equal(draft.orders[0].payment.method, CASH);
  assert.equal(stockOf(draft, 'americano'), before - 2);

  markPaid(draft, order.id, { now: DAY_1 });
  assert.equal(stockOf(draft, 'americano'), before - 2, 'paying twice must not take stock twice');
  assert.throws(() => choosePayment(draft, order.id, { method: CASH }), /already paid/);
});

test('a failed digital payment keeps the order and lets the customer choose again', () => {
  const draft = freshDraft();
  const order = createOrder(draft, atTable5, { now: DAY_1 });
  choosePayment(draft, order.id, { method: 'qris', bank: null, charge: qrCharge });
  failPayment(draft, order.id, { reason: 'expired' });
  const p = draft.orders[0].payment;
  assert.equal(draft.orders[0].status, STATUS.RECEIVED);
  assert.equal(p.status, 'unpaid');
  assert.equal(p.method, null);
  assert.equal(p.display, null);
  assert.equal(p.lastFailure, 'expired');
  // It still matches a late notification for that charge.
  assert.equal(p.reference, 'SIM-TEST');
});

test('provider outcomes: pending does nothing, paid pays, denied resets the choice', () => {
  const draft = freshDraft();
  const order = createOrder(draft, atTable5, { now: DAY_1 });
  choosePayment(draft, order.id, { method: 'qris', bank: null, charge: qrCharge });
  applyPaymentStatus(draft, order.id, 'pending', { now: DAY_1 });
  assert.equal(draft.orders[0].payment.status, 'unpaid');
  applyPaymentStatus(draft, order.id, 'denied', { now: DAY_1 });
  assert.equal(draft.orders[0].payment.lastFailure, 'denied');
  applyPaymentStatus(draft, order.id, 'paid', { now: DAY_1 });
  assert.equal(draft.orders[0].payment.status, 'paid');
});

test('the kitchen flow: Received, Preparing, Ready to serve, then Completed once paid', () => {
  const draft = freshDraft();
  const order = createOrder(draft, atTable5, { now: DAY_1 });
  assert.throws(() => setStatus(draft, order.id, STATUS.READY, { now: DAY_1 }), /cannot go from received to ready/);
  setStatus(draft, order.id, STATUS.PREPARING, { now: DAY_1 });
  setStatus(draft, order.id, STATUS.READY, { now: DAY_1 });
  assert.throws(() => setStatus(draft, order.id, STATUS.COMPLETED, { now: DAY_1 }), /Confirm the payment/);
  markPaid(draft, order.id, { now: DAY_1 });
  setStatus(draft, order.id, STATUS.COMPLETED, { now: DAY_1 });
  assert.equal(draft.orders[0].status, STATUS.COMPLETED);
});

test('a cancelled order cannot be paid', () => {
  const draft = freshDraft();
  const order = createOrder(draft, atTable5, { now: DAY_1 });
  setStatus(draft, order.id, STATUS.CANCELLED, { now: DAY_1 });
  assert.throws(() => markPaid(draft, order.id, { now: DAY_1 }), (err) => err instanceof DomainError && err.status === 409);
  assert.throws(() => choosePayment(draft, order.id, { method: CASH }), /cancelled/);
});

test('queue board and orders ahead follow the kitchen status', () => {
  const draft = freshDraft();
  const list = [1, 2, 3, 4].map(() => createOrder(draft, atTable5, { now: DAY_1 }));
  setStatus(draft, list[0].id, STATUS.PREPARING, { now: DAY_1 });
  setStatus(draft, list[0].id, STATUS.READY, { now: DAY_1 });
  setStatus(draft, list[1].id, STATUS.PREPARING, { now: DAY_1 });

  const board = queueBoard(draft, DAY_1);
  assert.deepEqual(board.ready, ['A001']);
  assert.deepEqual(board.preparing, ['A002']);
  assert.deepEqual(board.received, ['A003', 'A004']);
  assert.equal(ordersAhead(draft, draft.orders[3]), 1);
  assert.equal(ordersAhead(draft, draft.orders[0]), null);
  assert.deepEqual(queueBoard(draft, DAY_2).received, []);
});
