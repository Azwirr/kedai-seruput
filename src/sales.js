// Sales report: built from paid orders ("transaction recorded" in the flowchart). Days are Jakarta days.
import { jakartaDay } from './time.js';
import { DomainError } from './errors.js';

export const PERIODS = ['today', 'week', 'month'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const toDate = (day) => new Date(`${day}T00:00:00Z`);
const toDay = (date) => date.toISOString().slice(0, 10);
const addDays = (day, n) => toDay(new Date(toDate(day).getTime() + n * 86_400_000));

/** The days in a period: today, this week (Monday to Sunday) or this month. */
export function periodDays(period, now = new Date()) {
  const today = jakartaDay(now);
  if (period === 'today') return [today];
  if (period === 'week') {
    const monday = addDays(today, -((toDate(today).getUTCDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  }
  if (period === 'month') {
    const [y, m] = today.split('-').map(Number);
    const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return Array.from({ length }, (_, i) => `${today.slice(0, 8)}${String(i + 1).padStart(2, '0')}`);
  }
  throw new DomainError(`Period must be one of: ${PERIODS.join(', ')}.`, 400);
}

function dayLabel(day, period) {
  if (period === 'week') return WEEKDAYS[toDate(day).getUTCDay()];
  if (period === 'month') return String(Number(day.slice(8)));
  return 'Today';
}

export function salesReport(data, { period = 'week', now = new Date() } = {}) {
  const days = periodDays(period, now);
  const inPeriod = new Set(days);
  const paid = data.orders.filter(
    (o) => o.payment.status === 'paid' && o.status !== 'cancelled' && inPeriod.has(jakartaDay(new Date(o.payment.paidAt))),
  );

  const perDay = new Map(days.map((d) => [d, 0]));
  const products = new Map();
  for (const order of paid) {
    const day = jakartaDay(new Date(order.payment.paidAt));
    perDay.set(day, perDay.get(day) + order.total);
    for (const line of order.items) {
      const entry = products.get(line.productId) ?? { productId: line.productId, name: line.name, qty: 0, revenue: 0 };
      entry.qty += line.qty;
      entry.revenue += line.lineTotal;
      products.set(line.productId, entry);
    }
  }

  const ranked = [...products.values()].sort(
    (a, b) => b.qty - a.qty || b.revenue - a.revenue || a.name.localeCompare(b.name),
  );
  return {
    period,
    from: days[0],
    to: days.at(-1),
    totalSales: paid.reduce((sum, o) => sum + o.total, 0),
    orders: paid.length,
    bestSeller: ranked[0] ?? null,
    topProducts: ranked.slice(0, 5),
    daily: days.map((day) => ({ day, label: dayLabel(day, period), total: perDay.get(day) })),
  };
}
