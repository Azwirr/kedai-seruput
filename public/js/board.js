// The live order board (New, Preparing, Ready to serve), shared by the staff order queue and the
// owner's read-only order dashboard. With actions off, the cards show the same details without buttons.
import { rupiah, esc, PAYMENT_LABEL } from './common.js';

function paymentNote(o) {
  if (o.payment.status === 'paid') return `Paid by ${PAYMENT_LABEL[o.payment.method] || 'cash'}`;
  if (o.payment.method === 'cash') return 'Will pay at the cashier';
  if (o.payment.method) return `${PAYMENT_LABEL[o.payment.method]} pending`;
  return 'Payment not chosen yet';
}

function ticket(o, withActions, actionMode) {
  const paid = o.payment.status === 'paid';
  const time = new Date(o.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
  const items = o.items.map((i) => `${i.qty}× ${esc(i.name)}`).join(', ');
  const btn = (label, act, cls, extra = '') =>
    `<button type="button" class="btn small ${cls}" data-act="${act}" data-id="${esc(o.id)}" ${extra}>${label}</button>`;
  const actions = [];
  if (withActions && actionMode === 'kitchen') {
    if (o.status === 'received') actions.push(btn('Start preparing', 'status', '', 'data-status="preparing"'));
    if (o.status === 'preparing') actions.push(btn('Ready to serve', 'status', '', 'data-status="ready"'));
    if (o.status === 'ready' && paid) actions.push(btn('Already served', 'status', 'teal', 'data-status="completed"'));
  } else if (withActions) {
    if (!paid) actions.push(btn('Confirm payment', 'pay', 'leaf'));
  }
  const where = o.orderType === 'dine_in' ? `Table ${esc(o.tableNumber)}` : 'Take away';

  return `<article class="order-card">
      <div class="top">
        <span class="num-stub">${esc(o.queueNumber)}</span>
        <span class="where">${where}</span>
        <span class="time">${time}</span>
      </div>
      <div class="row">
        <span class="badge soft">${o.source === 'counter' ? 'Counter' : 'Table QR'}</span>
        ${o.customerName ? `<span class="meta">${esc(o.customerName)}</span>` : ''}
      </div>
      <div class="items">${items}</div>
      ${o.note ? `<div class="meta">Notes: ${esc(o.note)}</div>` : ''}
      <div class="row">
        <span class="badge ${paid ? 'paid' : 'unpaid'}">${paid ? 'Paid' : 'Unpaid'}</span>
        <span class="meta">${esc(paymentNote(o))}</span>
        <strong class="total" style="margin-left:auto">${rupiah(o.total)}</strong>
      </div>
      ${actions.length ? `<div class="actions">${actions.join('')}</div>` : ''}
    </article>`;
}

const COLUMNS = [
  ['received', 'new', 'New'],
  ['preparing', 'preparing', 'Preparing'],
  ['ready', 'ready', 'Ready to serve'],
];

/** HTML for the three board columns. actions: show the staff buttons on each card. */
export function boardHtml(orders, { actions = false, actionMode = 'cashier' } = {}) {
  return COLUMNS.map(([status, cls, label]) => {
    const list = orders.filter((o) => o.status === status).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return `<section class="column ${cls}">
        <h2><span class="dot"></span>${label}<span class="count" aria-label="${list.length} orders">${list.length}</span></h2>
        <div class="cards">${list.map((o) => ticket(o, actions, actionMode)).join('') || '<p class="empty">No orders</p>'}</div>
      </section>`;
  }).join('');
}

/** "3 completed today", or empty. */
export function doneText(orders) {
  const done = orders.filter((o) => o.status === 'completed').length;
  return done ? `${done} completed today` : '';
}
