// Order operations shared by the customer, staff and owner routes: what an order looks like to the
// pages, starting payments, and keeping payment status in step with the payment provider.
import * as orders from './orders.js';
import { STATUS, ACTIVE_STATUSES, CASH } from './orders.js';
import { DomainError } from './errors.js';
import { jakartaDay, jakartaDayStart } from './time.js';

// Pages poll every few seconds; this stops many open pages from calling the provider for the same order.
const STATUS_CHECK_INTERVAL_MS = 3000;

export function createOrderService({ store, paymentProvider, simulatedPayments, now }) {
  const lastStatusCheck = new Map();

  /** What the customer and staff pages get. The provider reference is never exposed. */
  function viewOrder(data, order) {
    const open = order.payment.status === 'unpaid' && order.status !== STATUS.CANCELLED;
    return {
      id: order.id,
      code: order.code,
      queueNumber: order.queueNumber,
      source: order.source ?? 'qr',
      customerName: order.customerName,
      orderType: order.orderType,
      tableNumber: order.tableNumber,
      note: order.note,
      items: order.items,
      total: order.total,
      status: order.status,
      ordersAhead: orders.ordersAhead(data, order),
      simulatePayment: Boolean(simulatedPayments && paymentProvider.isSimulated),
      payment: {
        method: order.payment.method,
        bank: order.payment.bank,
        status: order.payment.status,
        paidAt: order.payment.paidAt,
        lastFailure: order.payment.lastFailure,
        display: open ? order.payment.display : null,
      },
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
    };
  }

  /** One order as the pages see it. Loads that day's queue to count the orders ahead of it. */
  async function view(order) {
    const data = await store.read([{ queueDay: order.queueDay }, { ids: [order.id] }]);
    return viewOrder(data, order);
  }

  async function findOrder(id) {
    const { orders: found } = await store.read({ ids: [String(id)] });
    if (!found[0]) throw new DomainError('Order not found.', 404);
    return found[0];
  }

  /** Active orders plus everything placed today, for the staff board. */
  async function boardOrders({ paidOnly = false } = {}) {
    const day = jakartaDay(now());
    const data = await store.read([{ active: true }, { createdSince: jakartaDayStart(day) }]);
    return data.orders
      .filter((o) => paidOnly
        ? ACTIVE_STATUSES.includes(o.status) && o.payment.status === 'paid'
        : ACTIVE_STATUSES.includes(o.status) || jakartaDay(new Date(o.createdAt)) === day)
      .map((o) => viewOrder(data, o));
  }

  /** Changes one order (and the menu stock, when it gets paid). */
  const updateOrder = (orderId, fn) => store.update({ ids: [orderId] }, fn);

  // Applies a provider outcome. A payment that arrives for a cancelled order is logged, not thrown,
  // so the provider stops retrying; the cashier must refund it.
  async function applyPaymentStatus(orderId, status) {
    try {
      return await updateOrder(orderId, (d) => orders.applyPaymentStatus(d, orderId, status, { now: now() }));
    } catch (err) {
      if (err instanceof DomainError && err.status === 409) {
        console.warn(`Payment reported as ${status} for order ${orderId}, but the order is closed: ${err.message}`);
        return findOrder(orderId);
      }
      throw err;
    }
  }

  // Asks the provider about the order's digital charges. A payment on any of them counts (the customer
  // may have switched method after scanning); only the current charge can fail the payment choice.
  // Errors are logged so the page still loads.
  async function syncPayment(order) {
    const p = order.payment;
    const refs = p.references?.length ? p.references : p.reference ? [p.reference] : [];
    if (paymentProvider.isSimulated || p.status !== 'unpaid' || order.status === STATUS.CANCELLED || refs.length === 0) {
      return order;
    }
    const nowMs = Date.now();
    if (nowMs - (lastStatusCheck.get(order.id) ?? -Infinity) < STATUS_CHECK_INTERVAL_MS) return order;
    lastStatusCheck.set(order.id, nowMs);
    try {
      for (const ref of [...refs].reverse()) {
        const { status, grossAmount } = await paymentProvider.checkStatus(ref);
        if (status === 'paid') {
          if (grossAmount !== undefined && Number(grossAmount) !== order.total) {
            console.warn(`Payment ${ref} for order ${order.queueNumber} is for ${grossAmount}, not ${order.total}. Not marked paid.`);
            continue;
          }
          return await applyPaymentStatus(order.id, 'paid');
        }
        if (ref === p.reference && p.display && p.method !== CASH && status !== 'pending') {
          return await applyPaymentStatus(order.id, status);
        }
      }
      return order;
    } catch (err) {
      console.warn(`Could not check payment for order ${order.queueNumber}: ${err.message}`);
      return order;
    }
  }

  /** Records cash or starts a digital payment (charged at the provider). Returns the updated order. */
  async function choosePayment(order, input) {
    const choice = orders.validatePaymentChoice(input);
    orders.assertCanPay(order);
    let charge = null;
    if (choice.method !== CASH) {
      try {
        charge = await paymentProvider.createCharge({
          orderId: `${order.code}-${Date.now().toString(36)}`,
          code: order.code,
          total: order.total,
          items: order.items,
          customerName: order.customerName || (order.tableNumber ? `Table ${order.tableNumber}` : 'Customer'),
          method: choice.method,
          bank: choice.bank,
        });
      } catch (err) {
        console.error('Payment could not be started:', err);
        throw new DomainError('Payment could not be started right now. Please try again or pay at the cashier.', 502);
      }
    }
    const updated = await updateOrder(order.id, (d) => orders.choosePayment(d, order.id, { ...choice, charge, now: now() }));
    lastStatusCheck.delete(order.id);
    return updated;
  }

  return { viewOrder, view, findOrder, boardOrders, updateOrder, applyPaymentStatus, syncPayment, choosePayment };
}
