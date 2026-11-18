// Which orders a request needs, and what an update changed. Shared by the file store and the
// MongoDB store, so both load exactly the same orders and tests on the file store catch a scope
// that is too narrow.
//
// A scope is one filter or a list of filters; an order is loaded when it matches any of them:
//   { ids: [id, ...] }          these orders
//   { reference: 'SR-..' }      the order with this payment reference (current or earlier charge)
//   { active: true }            received, preparing or ready
//   { createdSince: isoTime }   placed at or after this time
//   { paidSince: isoTime }      paid at or after this time
//   { queueDay: 'YYYY-MM-DD' }  in this day's queue
// No scope (or { none: true }) loads no orders: the menu and queue counter only.
import { ACTIVE_STATUSES } from './orders.js';

const filtersOf = (scope) => (!scope ? [] : Array.isArray(scope) ? scope : [scope]).filter((f) => f && !f.none);

export function matchesScope(order, scope) {
  return filtersOf(scope).some((f) => {
    if (f.ids) return f.ids.map(String).includes(order.id);
    if (f.reference !== undefined) {
      const ref = String(f.reference);
      return order.payment.reference === ref || Boolean(order.payment.references?.includes(ref));
    }
    if (f.active) return ACTIVE_STATUSES.includes(order.status);
    if (f.createdSince) return order.createdAt >= String(f.createdSince);
    if (f.paidSince) return Boolean(order.payment.paidAt) && order.payment.paidAt >= String(f.paidSince);
    if (f.queueDay) return order.queueDay === String(f.queueDay);
    return false;
  });
}

/** The same scope as a MongoDB filter, or null when no orders are needed. Every value is forced to a string. */
export function scopeQuery(scope) {
  const ors = filtersOf(scope)
    .map((f) => {
      if (f.ids) return { _id: { $in: f.ids.map(String) } };
      if (f.reference !== undefined) {
        const ref = String(f.reference);
        return { $or: [{ 'payment.reference': ref }, { 'payment.references': ref }] };
      }
      if (f.active) return { status: { $in: ACTIVE_STATUSES } };
      if (f.createdSince) return { createdAt: { $gte: String(f.createdSince) } };
      if (f.paidSince) return { 'payment.paidAt': { $gte: String(f.paidSince) } };
      if (f.queueDay) return { queueDay: String(f.queueDay) };
      return null;
    })
    .filter(Boolean);
  return ors.length ? { $or: ors } : null;
}

/**
 * What an update changed, comparing the data it was given with the draft it left behind.
 * Orders are never deleted; menu items can be.
 */
export function diffData(before, after) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const oldMenu = new Map(before.menu.map((m) => [m.id, m]));
  const newMenuIds = new Set(after.menu.map((m) => m.id));
  const oldOrders = new Map(before.orders.map((o) => [o.id, o]));
  return {
    menuChanged: after.menu.filter((m) => !oldMenu.has(m.id) || !same(oldMenu.get(m.id), m)),
    menuRemoved: before.menu.filter((m) => !newMenuIds.has(m.id)).map((m) => m.id),
    ordersAdded: after.orders.filter((o) => !oldOrders.has(o.id)),
    ordersChanged: after.orders.filter((o) => oldOrders.has(o.id) && !same(oldOrders.get(o.id), o)),
    queueChanged: !same(before.queue, after.queue),
  };
}
