// Staff page (/staff): the live order queue, and orders entered by hand for customers at the counter.
import { api, rupiah, esc, imageSrc, PAYMENT_LABEL, showConnectionError } from '../common.js';
import { artSvg } from '../customer/art.js';
import { signIn, signOut, handleAuthError } from '../login.js';

const VIEWS = { orders: 'Order queue', new: 'New order' };
const POLL_MS = 5000;
const $ = (s) => document.querySelector(s);
const view = $('#view');
const errorEl = $('#error');

let current = null;
let timer = null;
const state = {
  ordersJson: '',
  menu: null, // { categories, items }
  category: null,
  ticket: [], // [{ productId, qty }]
  resultTimer: null,
};

const viewFromPath = () => (location.pathname.split('/')[2] === 'new' ? 'new' : 'orders');

function fail(err) {
  if (handleAuthError(err)) return;
  showConnectionError(errorEl, err);
}

function stopTimers() {
  clearInterval(timer);
  clearInterval(state.resultTimer);
  timer = null;
  state.resultTimer = null;
}

function go(name, push = true) {
  if (push && location.pathname !== `/staff/${name}`) history.pushState({}, '', `/staff/${name}`);
  current = name;
  stopTimers();
  state.ordersJson = '';
  errorEl.classList.add('hidden');
  document.title = `${VIEWS[name]} · Kedai Seruput`;
  document.querySelectorAll('.sidebar a.nav').forEach((a) => {
    if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  (name === 'new' ? renderNewOrder : renderOrders)().catch(fail);
}

// ---------------- Order queue ----------------

function paymentNote(o) {
  if (o.payment.status === 'paid') return `Paid by ${PAYMENT_LABEL[o.payment.method] || 'cash'}`;
  if (o.payment.method === 'cash') return 'Will pay at the cashier';
  if (o.payment.method) return `${PAYMENT_LABEL[o.payment.method]} pending`;
  return 'Payment not chosen yet';
}

function ticket(o) {
  const paid = o.payment.status === 'paid';
  const time = new Date(o.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });
  const items = o.items.map((i) => `${i.qty}× ${esc(i.name)}`).join(', ');
  const btn = (label, act, cls, extra = '') =>
    `<button type="button" class="btn small ${cls}" data-act="${act}" data-id="${esc(o.id)}" ${extra}>${label}</button>`;
  const actions = [];
  if (o.status === 'received') actions.push(btn('Start preparing', 'status', '', 'data-status="preparing"'));
  if (o.status === 'preparing') actions.push(btn('Ready to serve', 'status', '', 'data-status="ready"'));
  if (!paid) actions.push(btn('Confirm payment', 'pay', 'leaf'));
  if (o.status === 'ready' && paid) actions.push(btn('Mark served', 'status', 'teal', 'data-status="completed"'));
  actions.push(btn('Cancel', 'status', 'danger', `data-status="cancelled" data-paid="${paid}"`));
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
      <div class="actions">${actions.join('')}</div>
    </article>`;
}

async function refreshOrders() {
  try {
    const { orders } = await api('/api/staff/orders');
    if (current !== 'orders') return;
    errorEl.classList.add('hidden');
    const json = JSON.stringify(orders);
    if (json === state.ordersJson) return; // nothing changed: keep the buttons under the cursor
    state.ordersJson = json;
    const columns = [
      ['received', 'new', 'New'],
      ['preparing', 'preparing', 'Preparing'],
      ['ready', 'ready', 'Ready to serve'],
    ];
    $('#kanban').innerHTML = columns
      .map(([status, cls, label]) => {
        const list = orders.filter((o) => o.status === status).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        return `<section class="column ${cls}">
            <h2><span class="dot"></span>${label}<span class="count" aria-label="${list.length} orders">${list.length}</span></h2>
            <div class="cards">${list.map(ticket).join('') || '<p class="empty">No orders</p>'}</div>
          </section>`;
      })
      .join('');
    const done = orders.filter((o) => o.status === 'completed').length;
    $('#done-today').textContent = done ? `${done} completed today` : '';
  } catch (err) {
    fail(err);
  }
}

async function renderOrders() {
  view.innerHTML = `
    <div class="page-head">
      <h1>Order queue</h1><span class="muted small" id="done-today"></span>
      <a class="pill" href="/staff/new" data-view="new">+ New order</a>
    </div>
    <div class="kanban" id="kanban"><p class="muted">Loading…</p></div>`;
  await refreshOrders();
  timer = setInterval(refreshOrders, POLL_MS);
}

// ---------------- New order (customer at the counter) ----------------

const itemById = (id) => state.menu.items.find((i) => i.id === id);

function renderTiles() {
  $('#cat-tabs').innerHTML = state.menu.categories
    .map((c) => `<button type="button" class="tab" data-cat="${esc(c.id)}" aria-pressed="${state.category === c.id}">${esc(c.label)}</button>`)
    .join('');
  $('#tiles').innerHTML = state.menu.items
    .filter((i) => i.category === state.category)
    .map(
      (i) => `<button type="button" class="tile-item" data-add="${esc(i.id)}" ${i.available ? '' : 'disabled'}>
          <span class="icon art-${esc(i.category)}">${artSvg(i.category, i.name)}</span>
          <span class="name">${esc(i.name)}</span>
          <span class="price">${i.available ? rupiah(i.price) : 'Sold out'}</span>
        </button>`,
    )
    .join('');
}

function renderTicket() {
  const lines = state.ticket.filter((l) => itemById(l.productId));
  $('#ticket-lines').innerHTML = lines.length
    ? lines
        .map((l) => {
          const item = itemById(l.productId);
          return `<div class="cart-line">
              <div class="info"><div style="font-weight:700;color:var(--green)">${esc(item.name)}</div><div class="muted small">${rupiah(item.price * l.qty)}</div></div>
              <div class="stepper" role="group" aria-label="Quantity of ${esc(item.name)}">
                <button type="button" data-change="${esc(l.productId)}" data-delta="-1" aria-label="Remove one ${esc(item.name)}">−</button>
                <output>${l.qty}</output>
                <button type="button" data-change="${esc(l.productId)}" data-delta="1" aria-label="Add one ${esc(item.name)}">+</button>
              </div>
            </div>`;
        })
        .join('')
    : '<p class="empty" style="padding:16px 6px">Tap items on the left to add them.</p>';
  const total = lines.reduce((s, l) => s + itemById(l.productId).price * l.qty, 0);
  $('#ticket-total').textContent = rupiah(total);
  $('#create').disabled = lines.length === 0;
  $('#create').textContent = lines.length ? 'Create order' : 'Add items first';
}

function changeQty(id, delta) {
  const line = state.ticket.find((l) => l.productId === id);
  const next = Math.min(20, (line?.qty || 0) + delta);
  state.ticket = state.ticket.filter((l) => l.productId !== id);
  if (next > 0) state.ticket.push({ productId: id, qty: next });
  renderTicket();
}

function resultPaymentHtml(o) {
  if (o.payment.status === 'paid') return `<p class="paid-line">Paid with ${esc(PAYMENT_LABEL[o.payment.method] || 'cash')}</p>`;
  const d = o.payment.display;
  if (d?.type === 'qr') {
    return `<div class="pay-visual">
        ${imageSrc(d.qrImage) ? `<img src="${imageSrc(d.qrImage)}" alt="QRIS code for order ${esc(o.queueNumber)}" width="220" height="220">` : ''}
        <p class="muted small" style="margin:0">Ask the customer to scan this with any e-wallet or banking app. This updates by itself once paid.</p>
        ${o.simulatePayment ? '<button type="button" class="btn small leaf" data-act="simulate">Simulate payment (demo)</button>' : ''}
      </div>`;
  }
  const failed = o.paymentError ? `<p class="notice small">${esc(o.paymentError)}</p>` : '';
  return `${failed}<p style="margin:14px 0 0">Not paid yet. Collect <strong>${rupiah(o.total)}</strong>, or confirm it later in the order queue.</p>
    <button type="button" class="btn small leaf" data-act="take-cash" style="margin-top:10px">Cash received now</button>`;
}

// The counter result is the same yellow ticket the customer sees on their phone: turn the screen to show them.
function resultTicketHtml(o, landing = false) {
  const where = o.orderType === 'dine_in' ? `Table ${esc(o.tableNumber)}, eating here` : 'Take away';
  const paid = o.payment.status === 'paid';
  return `<section class="ticket" aria-label="Order number ${esc(o.queueNumber)}">
      <div class="main">
        <div class="where">${where}${o.customerName ? ` for ${esc(o.customerName)}` : ''}</div>
        <div class="num">${esc(o.queueNumber)}</div>
      </div>
      <div class="tear">Tell the customer this number</div>
      ${paid ? `<div class="stamp${landing ? ' landing' : ''}" role="img" aria-label="Paid">PAID</div>` : ''}
    </section>`;
}

function updateResult(o, landing) {
  $('#result-ticket').innerHTML = resultTicketHtml(o, landing);
  $('#result-payment').innerHTML = resultPaymentHtml(o);
}

function showResult(o) {
  $('#counter').classList.add('hidden');
  const box = $('#counter-result');
  box.classList.remove('hidden');
  box.innerHTML = `
    <div class="result">
      <div id="result-ticket">${resultTicketHtml(o)}</div>
      <div id="result-payment">${resultPaymentHtml(o)}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:18px">
        <button type="button" class="btn" data-act="next">Next customer</button>
        <a class="btn ghost" href="/staff/orders" data-view="orders">Go to the queue</a>
      </div>
    </div>`;
  box.dataset.id = o.id;
  clearInterval(state.resultTimer);
  if (o.payment.status !== 'paid' && o.payment.display?.type === 'qr') {
    state.resultTimer = setInterval(async () => {
      try {
        const latest = await api(`/api/orders/${encodeURIComponent(o.id)}`);
        if (latest.payment.status === 'paid') {
          clearInterval(state.resultTimer);
          updateResult(latest, true);
        }
      } catch (err) {
        fail(err);
      }
    }, 3000);
  }
}

function resetCounter() {
  clearInterval(state.resultTimer);
  state.ticket = [];
  $('#counter-form').reset();
  $('#counter-table').classList.add('hidden');
  $('#counter-error').textContent = '';
  $('#counter-result').classList.add('hidden');
  $('#counter').classList.remove('hidden');
  renderTicket();
}

async function renderNewOrder() {
  view.innerHTML = `
    <div class="page-head"><h1>New order</h1><span class="muted small">For customers ordering at the counter</span></div>
    <div class="counter" id="counter">
      <section>
        <nav class="tabs" id="cat-tabs" aria-label="Menu categories" style="padding-top:0"></nav>
        <div class="tile-grid" id="tiles"><p class="muted">Loading menu…</p></div>
      </section>
      <aside class="card">
        <h2 class="section-title" style="margin-top:0">Order</h2>
        <div class="item-list" id="ticket-lines" style="margin-top:0"></div>
        <p class="total-row"><span>Total</span><span id="ticket-total">Rp 0</span></p>
        <form id="counter-form" novalidate>
          <div class="choice-row">
            <label class="option"><input type="radio" name="orderType" value="take_away" checked><span class="dot"></span>Take away</label>
            <label class="option"><input type="radio" name="orderType" value="dine_in"><span class="dot"></span>Dine in</label>
          </div>
          <div id="counter-table" class="hidden">
            <label for="c-table">Table number</label>
            <input id="c-table" name="tableNumber" type="text" inputmode="numeric" maxlength="10">
          </div>
          <label for="c-name">Name <span class="muted" style="font-weight:400">(optional)</span></label>
          <input id="c-name" name="customerName" type="text" maxlength="40">
          <label for="c-note">Notes</label>
          <input id="c-note" name="note" type="text" maxlength="140" placeholder="e.g. less sugar">
          <fieldset style="border:0;padding:0;margin:0">
            <legend class="legend">Payment</legend>
            <div class="option-list">
              <label class="option"><input type="radio" name="payment" value="cash" checked><span class="dot"></span>Cash, paid now</label>
              <label class="option"><input type="radio" name="payment" value="later"><span class="dot"></span>Pay later at the cashier</label>
              <label class="option"><input type="radio" name="payment" value="qris"><span class="dot"></span>QRIS, show QR to the customer</label>
            </div>
          </fieldset>
          <p id="counter-error" class="error" role="alert"></p>
          <button class="btn block" type="submit" id="create" style="margin-top:14px" disabled>Add items first</button>
        </form>
      </aside>
    </div>
    <section id="counter-result" class="hidden"></section>`;

  state.menu = await api('/api/menu');
  state.category = state.category || state.menu.categories[0]?.id;
  const ids = new Set(state.menu.items.map((i) => i.id));
  state.ticket = state.ticket.filter((l) => ids.has(l.productId));
  renderTiles();
  renderTicket();
}

// ---------------- Events ----------------

$('#sign-out').addEventListener('click', signOut);

document.addEventListener('click', (e) => {
  const link = e.target.closest('a[data-view]');
  if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  go(link.dataset.view);
});

window.addEventListener('popstate', () => go(viewFromPath(), false));

view.addEventListener('change', (e) => {
  if (e.target.name === 'orderType') $('#counter-table').classList.toggle('hidden', e.target.value !== 'dine_in');
});

view.addEventListener('click', async (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  try {
    if (t.dataset.cat) {
      state.category = t.dataset.cat;
      renderTiles();
    } else if (t.dataset.add) {
      changeQty(t.dataset.add, 1);
    } else if (t.dataset.change) {
      changeQty(t.dataset.change, Number(t.dataset.delta));
    } else if (t.dataset.act === 'next') {
      resetCounter();
    } else if (t.dataset.act === 'take-cash' || t.dataset.act === 'simulate') {
      const id = $('#counter-result').dataset.id;
      t.disabled = true;
      const o =
        t.dataset.act === 'simulate'
          ? await api(`/api/orders/${encodeURIComponent(id)}/pay`, { method: 'POST' })
          : await api(`/api/staff/orders/${encodeURIComponent(id)}/confirm-payment`, { method: 'POST' });
      clearInterval(state.resultTimer);
      updateResult(o, true);
    } else if (t.dataset.act === 'status' || t.dataset.act === 'pay') {
      if (t.dataset.status === 'cancelled') {
        const refund = t.dataset.paid === 'true' ? '\n\nIt is already paid, so refund the customer.' : '';
        if (!window.confirm(`Cancel this order?${refund}`)) return;
      }
      t.disabled = true;
      const id = encodeURIComponent(t.dataset.id);
      if (t.dataset.act === 'pay') await api(`/api/staff/orders/${id}/confirm-payment`, { method: 'POST' });
      else await api(`/api/staff/orders/${id}/status`, { method: 'POST', body: { status: t.dataset.status } });
      state.ordersJson = '';
      await refreshOrders();
    }
  } catch (err) {
    t.disabled = false;
    fail(err);
  }
});

view.addEventListener('submit', async (e) => {
  if (e.target.id !== 'counter-form') return;
  e.preventDefault();
  const data = new FormData(e.target);
  const button = $('#create');
  $('#counter-error').textContent = '';
  button.disabled = true;
  button.textContent = 'Creating…';
  try {
    const order = await api('/api/staff/orders', {
      method: 'POST',
      body: {
        orderType: data.get('orderType'),
        tableNumber: data.get('tableNumber'),
        customerName: data.get('customerName'),
        note: data.get('note'),
        payment: data.get('payment'),
        items: state.ticket.map((l) => ({ productId: l.productId, qty: l.qty })),
      },
    });
    showResult(order);
  } catch (err) {
    if (handleAuthError(err)) return;
    $('#counter-error').textContent = err.status ? err.message : 'Cannot reach the server. Please try again.';
    renderTicket();
  }
});

// ---------------- Start ----------------

const role = await signIn('staff');
if (role === 'owner') $('#owner-link').classList.remove('hidden');
$('#app').classList.remove('hidden');
go(viewFromPath(), location.pathname === '/staff' || location.pathname === '/staff/');
