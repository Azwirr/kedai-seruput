// Order rules, following the system flowchart in docs/Kedai_Seruput_Web_Design.pptx:
//   customer submits order -> it appears on the staff dashboard with a queue number (Received)
//   -> staff prepare (Preparing) -> Ready to serve -> payment, cash or digital (Paid)
//   -> transaction recorded and stock updated -> order completed.
// Payment and kitchen progress are separate: an order can be paid at any point before it is completed.
// Every function that changes data takes a draft of the store data (see store.js).
import { randomBytes, randomUUID } from 'node:crypto';
import { jakartaDay } from './time.js';
import { PAYMENT_METHODS, BANKS } from './payment.js';
import { DomainError } from './errors.js';
import { takeStock } from './inventory.js';

export { DomainError };

export const STATUS = Object.freeze({
  RECEIVED: 'received',
  PREPARING: 'preparing',
  READY: 'ready',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
});

export const ACTIVE_STATUSES = [STATUS.RECEIVED, STATUS.PREPARING, STATUS.READY];

const TRANSITIONS = {
  [STATUS.RECEIVED]: [STATUS.PREPARING, STATUS.CANCELLED],
  [STATUS.PREPARING]: [STATUS.READY, STATUS.CANCELLED],
  [STATUS.READY]: [STATUS.COMPLETED, STATUS.CANCELLED],
  [STATUS.COMPLETED]: [],
  [STATUS.CANCELLED]: [],
};

/** Paying at the cashier. The digital methods are PAYMENT_METHODS in payment.js. */
export const CASH = 'cash';

export const MAX_QTY_PER_ITEM = 20;
export const MAX_ITEMS_PER_ORDER = 30;

function findOrder(draft, id) {
  const order = draft.orders.find((o) => o.id === id);
  if (!order) throw new DomainError('Order not found.', 404);
  return order;
}

export function newOrderCode() {
  return `SR-${randomBytes(3).toString('hex').toUpperCase()}`;
}

export function formatQueueNumber(n) {
  return `A${String(n).padStart(3, '0')}`;
}

function emptyPayment() {
  return {
    method: null,
    bank: null,
    provider: null,
    reference: null,
    references: [],
    display: null,
    status: 'unpaid',
    paidAt: null,
    lastFailure: null,
  };
}

/** Checks customer input and rebuilds every price from the menu (client prices are never trusted). */
export function validateOrderInput(input, menu) {
  const errors = [];

  const customerName = typeof input?.customerName === 'string' ? input.customerName.trim() : '';
  if (customerName.length > 40) errors.push('Name can be at most 40 characters.');

  const orderType = input?.orderType;
  if (orderType !== 'dine_in' && orderType !== 'take_away') errors.push('Choose dine in or take away.');

  let tableNumber = null;
  if (orderType === 'dine_in') {
    tableNumber = String(input.tableNumber ?? '').trim();
    if (!tableNumber || tableNumber.length > 10) errors.push('Table number is required for dine in (max 10 characters).');
  }

  const note = typeof input?.note === 'string' ? input.note.trim().slice(0, 140) : '';

  const items = Array.isArray(input?.items) ? input.items : [];
  if (items.length === 0) errors.push('Your cart is empty.');
  if (items.length > MAX_ITEMS_PER_ORDER) errors.push(`An order can have at most ${MAX_ITEMS_PER_ORDER} different items.`);

  const lines = [];
  const seen = new Set();
  for (const item of items.slice(0, MAX_ITEMS_PER_ORDER)) {
    const product = menu.find((p) => p.id === item?.productId);
    if (!product) {
      errors.push('One of the items is not on the menu anymore. Please refresh the menu.');
      continue;
    }
    if (product.stock <= 0) {
      errors.push(`${product.name} is sold out right now.`);
      continue;
    }
    const qty = Number(item.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY_PER_ITEM) {
      errors.push(`Quantity for ${product.name} must be between 1 and ${MAX_QTY_PER_ITEM}.`);
      continue;
    }
    if (qty > product.stock) {
      errors.push(`Only ${product.stock} ${product.name} left.`);
      continue;
    }
    if (seen.has(product.id)) {
      errors.push(`${product.name} is listed more than once.`);
      continue;
    }
    seen.add(product.id);
    lines.push({ productId: product.id, name: product.name, unitPrice: product.price, qty, lineTotal: product.price * qty });
  }

  if (errors.length > 0) return { ok: false, errors };
  const total = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  return { ok: true, value: { customerName, orderType, tableNumber, note, items: lines, total } };
}

/** Where an order came from: the customer scanning a table QR code, or staff entering it at the counter. */
export const SOURCES = ['qr', 'counter'];

/** Stores a new order with the next queue number of the day. It shows on the staff dashboard as Received. */
export function createOrder(draft, input, { now = new Date(), code = newOrderCode(), source = 'qr' } = {}) {
  if (!SOURCES.includes(source)) throw new Error(`Unknown order source: ${source}`);
  const result = validateOrderInput(input, draft.menu);
  if (!result.ok) throw new DomainError(result.errors.join(' '), 400);

  const day = jakartaDay(now);
  if (draft.queue.day !== day) draft.queue = { day, last: 0 };
  draft.queue.last += 1;

  const timestamp = now.toISOString();
  const order = {
    id: randomUUID(),
    code,
    queueNumber: formatQueueNumber(draft.queue.last),
    queueDay: day,
    source,
    ...result.value,
    status: STATUS.RECEIVED,
    payment: emptyPayment(),
    createdAt: timestamp,
    updatedAt: timestamp,
    history: [{ status: STATUS.RECEIVED, at: timestamp }],
  };
  draft.orders.push(order);
  return order;
}

/** Checks a payment choice: cash, or a digital method (mobile banking also needs a bank). */
export function validatePaymentChoice(input) {
  const method = input?.method;
  if (method !== CASH && !Object.hasOwn(PAYMENT_METHODS, method)) {
    throw new DomainError('Choose cash at the cashier, or a digital payment: QRIS, DANA, GoPay or mobile banking.', 400);
  }
  if (method === 'mbanking') {
    if (!Object.hasOwn(BANKS, input.bank)) throw new DomainError('Choose a bank for mobile banking.', 400);
    return { method, bank: input.bank };
  }
  return { method, bank: null };
}

/** Throws unless the order can still be paid. */
export function assertCanPay(order) {
  if (order.payment.status === 'paid') throw new DomainError('This order is already paid.', 409);
  if (order.status === STATUS.CANCELLED) throw new DomainError('This order was cancelled, so it cannot be paid.', 409);
}

/**
 * Records how the customer will pay. For a digital method, `charge` is what the payment provider
 * returned ({ provider, reference, display }). The customer can change their choice until it is paid.
 */
export function choosePayment(draft, orderId, { method, bank, charge = null, now = new Date() }) {
  const order = findOrder(draft, orderId);
  assertCanPay(order);
  // Every charge made for this order is kept: if the customer switches method after scanning,
  // a payment on the earlier charge must still be matched to the order.
  const earlier = order.payment.references ?? (order.payment.reference ? [order.payment.reference] : []);
  order.payment = {
    ...order.payment,
    method,
    bank: method === 'mbanking' ? bank : null,
    provider: charge?.provider ?? null,
    reference: charge?.reference ?? null,
    references: charge?.reference ? [...earlier, charge.reference] : earlier,
    display: method === CASH ? { type: 'cash' } : charge.display,
    lastFailure: null,
  };
  order.updatedAt = now.toISOString();
  return order;
}

/**
 * Marks the order paid: the transaction is recorded (it counts in the sales report from now on)
 * and the items are taken off the stock. Safe to call twice.
 */
export function markPaid(draft, orderId, { now = new Date(), method } = {}) {
  const order = findOrder(draft, orderId);
  if (order.payment.status === 'paid') return order;
  if (order.status === STATUS.CANCELLED) {
    throw new DomainError('This order was cancelled, so it cannot be paid.', 409);
  }
  const at = now.toISOString();
  order.payment.status = 'paid';
  order.payment.paidAt = at;
  order.payment.display = null;
  order.payment.lastFailure = null;
  if (!order.payment.method) order.payment.method = method ?? CASH;
  takeStock(draft, order.items);
  order.updatedAt = at;
  order.history.push({ event: 'paid', at });
  return order;
}

/** A digital payment expired or was refused. The order stays; the customer can choose how to pay again. */
export function failPayment(draft, orderId, { reason = 'cancelled', now = new Date() } = {}) {
  const order = findOrder(draft, orderId);
  if (order.payment.status === 'paid') return order;
  order.payment = { ...order.payment, method: null, bank: null, display: null, lastFailure: reason };
  order.updatedAt = now.toISOString();
  return order;
}

/** Applies the outcome a payment provider reported: 'paid', 'pending', 'expired', 'denied' or 'cancelled'. */
export function applyPaymentStatus(draft, orderId, status, { now = new Date() } = {}) {
  if (status === 'paid') return markPaid(draft, orderId, { now });
  if (status === 'pending') return findOrder(draft, orderId);
  return failPayment(draft, orderId, { reason: status, now });
}

/** Staff moves the order along the board. An order can only be completed once it is paid. */
export function setStatus(draft, orderId, nextStatus, { now = new Date() } = {}) {
  const order = findOrder(draft, orderId);
  const allowed = TRANSITIONS[order.status] || [];
  if (!allowed.includes(nextStatus)) {
    throw new DomainError(`An order cannot go from ${order.status} to ${nextStatus}.`, 409);
  }
  if (nextStatus === STATUS.COMPLETED && order.payment.status !== 'paid') {
    throw new DomainError('Confirm the payment before completing the order.', 409);
  }
  const at = now.toISOString();
  order.status = nextStatus;
  order.updatedAt = at;
  order.history.push({ status: nextStatus, at });
  if (nextStatus === STATUS.CANCELLED) order.payment.display = null;
  return order;
}

/** Today's queue for the public board: numbers only, no names. */
export function queueBoard(data, now = new Date()) {
  const day = jakartaDay(now);
  const todays = data.orders.filter((o) => o.queueDay === day);
  const numbersWith = (status) =>
    todays
      .filter((o) => o.status === status)
      .map((o) => o.queueNumber)
      .sort();
  return {
    day,
    received: numbersWith(STATUS.RECEIVED),
    preparing: numbersWith(STATUS.PREPARING),
    ready: numbersWith(STATUS.READY),
  };
}

/** How many received orders are ahead of this one, waiting for the kitchen. */
export function ordersAhead(data, order) {
  if (order.status !== STATUS.RECEIVED) return null;
  return data.orders.filter(
    (o) => o.status === STATUS.RECEIVED && o.queueDay === order.queueDay && o.queueNumber < order.queueNumber,
  ).length;
}
