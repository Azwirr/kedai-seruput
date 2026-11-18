// The owner's store overview: how today is going and what needs attention right now.
import { jakartaDay } from './time.js';
import { stockStatus } from './inventory.js';
import { ACTIVE_STATUSES, STATUS } from './orders.js';

const sum = (list) => list.reduce((s, o) => s + o.total, 0);

export function storeOverview(data, now = new Date()) {
  const today = jakartaDay(now);
  const isToday = (iso) => Boolean(iso) && jakartaDay(new Date(iso)) === today;

  const placedToday = data.orders.filter((o) => isToday(o.createdAt));
  const paidToday = data.orders.filter(
    (o) => o.payment.status === 'paid' && o.status !== STATUS.CANCELLED && isToday(o.payment.paidAt),
  );
  const active = data.orders.filter((o) => ACTIVE_STATUSES.includes(o.status));
  const unpaidActive = active.filter((o) => o.payment.status !== 'paid');
  const oldest = active.reduce((a, o) => (!a || o.createdAt < a.createdAt ? o : a), null);

  const methods = new Map();
  for (const o of paidToday) {
    const key = o.payment.method || 'cash';
    const entry = methods.get(key) ?? { method: key, orders: 0, total: 0 };
    entry.orders += 1;
    entry.total += o.total;
    methods.set(key, entry);
  }

  return {
    day: today,
    sales: {
      total: sum(paidToday),
      orders: paidToday.length,
      average: paidToday.length ? Math.round(sum(paidToday) / paidToday.length) : 0,
    },
    ordersToday: placedToday.length,
    cancelledToday: placedToday.filter((o) => o.status === STATUS.CANCELLED).length,
    live: {
      received: active.filter((o) => o.status === STATUS.RECEIVED).length,
      preparing: active.filter((o) => o.status === STATUS.PREPARING).length,
      ready: active.filter((o) => o.status === STATUS.READY).length,
      unpaidOrders: unpaidActive.length,
      unpaidTotal: sum(unpaidActive),
      longestWait: oldest
        ? { queueNumber: oldest.queueNumber, minutes: Math.max(0, Math.floor((now - new Date(oldest.createdAt)) / 60000)) }
        : null,
    },
    paymentMethods: [...methods.values()].sort((a, b) => b.total - a.total),
    sources: {
      qr: placedToday.filter((o) => (o.source ?? 'qr') === 'qr').length,
      counter: placedToday.filter((o) => o.source === 'counter').length,
    },
    stockAlerts: data.menu
      .map((i) => ({ id: i.id, name: i.name, stock: i.stock, status: stockStatus(i) }))
      .filter((i) => i.status !== 'in')
      .sort((a, b) => a.stock - b.stock),
    recentOrders: [...placedToday]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 8)
      .map((o) => ({
        queueNumber: o.queueNumber,
        source: o.source ?? 'qr',
        orderType: o.orderType,
        tableNumber: o.tableNumber,
        total: o.total,
        status: o.status,
        paymentStatus: o.payment.status,
        paymentMethod: o.payment.method,
        createdAt: o.createdAt,
      })),
  };
}
