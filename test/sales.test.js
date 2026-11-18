import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodDays, salesReport } from '../src/sales.js';

// Wednesday 4 November 2026, 10:00 in Jakarta.
const NOW = new Date('2026-11-04T03:00:00Z');

function paidOrder(paidAt, items, status = 'completed') {
  const lines = items.map(([productId, name, unitPrice, qty]) => ({ productId, name, unitPrice, qty, lineTotal: unitPrice * qty }));
  return {
    status,
    total: lines.reduce((s, l) => s + l.lineTotal, 0),
    items: lines,
    payment: { status: 'paid', paidAt },
  };
}

test('periods: today, Monday-to-Sunday week, whole month', () => {
  assert.deepEqual(periodDays('today', NOW), ['2026-11-04']);
  const week = periodDays('week', NOW);
  assert.equal(week.length, 7);
  assert.equal(week[0], '2026-11-02');
  assert.equal(week[6], '2026-11-08');
  const month = periodDays('month', NOW);
  assert.equal(month.length, 30);
  assert.equal(month[0], '2026-11-01');
  assert.throws(() => periodDays('year', NOW), /Period must be/);
});

test('a late-evening Jakarta sale counts on the Jakarta day, not the UTC day', () => {
  // 23:30 WIB on Sunday 1 November is 16:30 UTC; that Sunday is outside this week (Mon 2 to Sun 8).
  const data = { orders: [paidOrder('2026-11-01T16:30:00Z', [['americano', 'Americano', 15000, 1]])] };
  assert.equal(salesReport(data, { period: 'week', now: NOW }).totalSales, 0);
  assert.equal(salesReport(data, { period: 'month', now: NOW }).totalSales, 15000);
});

test('totals, order count, best seller, top products and daily bars', () => {
  const data = {
    orders: [
      paidOrder('2026-11-02T05:00:00Z', [['kopi', 'Kopi Susu', 18000, 2], ['roti', 'Roti Bakar', 15000, 1]]),
      paidOrder('2026-11-04T02:00:00Z', [['kopi', 'Kopi Susu', 18000, 1], ['americano', 'Americano', 15000, 1]]),
      paidOrder('2026-11-04T04:00:00Z', [['americano', 'Americano', 15000, 1]], 'cancelled'),
      { status: 'received', total: 99000, items: [], payment: { status: 'unpaid', paidAt: null } },
    ],
  };
  const report = salesReport(data, { period: 'week', now: NOW });
  assert.equal(report.totalSales, 51000 + 33000);
  assert.equal(report.orders, 2);
  assert.equal(report.bestSeller.name, 'Kopi Susu');
  assert.equal(report.bestSeller.qty, 3);
  assert.deepEqual(report.topProducts.map((p) => p.name), ['Kopi Susu', 'Americano', 'Roti Bakar']);
  assert.deepEqual(report.daily.map((d) => d.label), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.equal(report.daily[0].total, 51000);
  assert.equal(report.daily[2].total, 33000);
});

test('an empty period reports zeros and no best seller', () => {
  const report = salesReport({ orders: [] }, { period: 'today', now: NOW });
  assert.equal(report.totalSales, 0);
  assert.equal(report.bestSeller, null);
  assert.deepEqual(report.daily, [{ day: '2026-11-04', label: 'Today', total: 0 }]);
});
