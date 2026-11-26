// Owner page (/owner): monitor the store, watch the order queue, see sales, manage the menu and stock,
// print table QR codes.
import { api, rupiah, esc, imageSrc, PAYMENT_LABEL, STATUS_LABEL, showConnectionError, rememberScrollPosition } from '../common.js';
import { signIn, signOut, handleAuthError } from '../login.js';
import { boardHtml, doneText } from '../board.js';

const VIEWS = { overview: 'Overview', orders: 'Order dashboard', sales: 'Sales Report', inventory: 'Inventory', tables: 'Table QR codes' };
const OVERVIEW_POLL_MS = 10000;
const ORDERS_POLL_MS = 5000;
const $ = (s) => document.querySelector(s);
const view = $('#view');
const errorEl = $('#error');
const scrollMemory = rememberScrollPosition('owner');

let current = null;
let timer = null;
const state = { period: 'week', tableCount: 10, ordersJson: '' };

const viewFromPath = () => {
  const seg = location.pathname.split('/')[2];
  return Object.hasOwn(VIEWS, seg) ? seg : 'overview';
};

function fail(err) {
  if (handleAuthError(err)) return;
  showConnectionError(errorEl, err);
}

function go(name, push = true) {
  scrollMemory.save(current ? `/owner/${current}` : location.pathname);
  if (push && location.pathname !== `/owner/${name}`) history.pushState({}, '', `/owner/${name}`);
  current = name;
  clearInterval(timer);
  timer = null;
  errorEl.classList.add('hidden');
  document.title = `${VIEWS[name]} · Kedai Seruput`;
  document.querySelectorAll('.sidebar a.nav').forEach((a) => {
    if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  RENDER[name]().then(() => scrollMemory.restore()).catch(fail);
}

const time = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Jakarta' });

// ---------------- Overview ----------------

function hbars(rows, empty) {
  if (rows.length === 0) return `<p class="muted">${empty}</p>`;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return `<div class="hbars">${rows
    .map(
      (r) => `<div class="hbar">
        <div class="head"><span>${esc(r.label)}</span><strong>${esc(r.text)}</strong></div>
        <div class="track"><div class="fill" style="width:${Math.round((r.value / max) * 100)}%"></div></div>
      </div>`,
    )
    .join('')}</div>`;
}

async function loadOverview() {
  const o = await api('/api/owner/overview');
  if (current !== 'overview') return;
  errorEl.classList.add('hidden');
  const wait = o.live.longestWait;
  const statusText = { low: 'Low stock', out: 'Out of stock' };

  $('#overview-body').innerHTML = `
    <h2 class="section-title" style="margin-top:0">Today</h2>
    <div class="stats four">
      <div class="stat key"><div class="label">Sales today</div><div class="value">${rupiah(o.sales.total)}</div></div>
      <div class="stat"><div class="label">Paid orders</div><div class="value">${o.sales.orders}</div></div>
      <div class="stat"><div class="label">Average order</div><div class="value">${rupiah(o.sales.average)}</div></div>
      <div class="stat"><div class="label">Orders placed</div><div class="value">${o.ordersToday}</div>
        <div class="muted small">${o.cancelledToday ? `${o.cancelledToday} cancelled` : 'none cancelled'}</div></div>
    </div>

    <h2 class="section-title">Right now</h2>
    <div class="stats four">
      <div class="stat"><div class="label">Waiting (received)</div><div class="value orange">${o.live.received}</div></div>
      <div class="stat"><div class="label">Preparing</div><div class="value">${o.live.preparing}</div></div>
      <div class="stat"><div class="label">Ready to serve</div><div class="value">${o.live.ready}</div></div>
      <div class="stat"><div class="label">Longest wait</div>
        <div class="value${wait && wait.minutes >= 15 ? ' red' : ''}">${wait ? `${wait.minutes} min` : '—'}</div>
        <div class="muted small">${wait ? `order #${esc(wait.queueNumber)}` : 'no open orders'}</div></div>
    </div>
    ${o.live.unpaidOrders
      ? `<p class="notice">${o.live.unpaidOrders} open order${o.live.unpaidOrders > 1 ? 's are' : ' is'} not paid yet: ${rupiah(o.live.unpaidTotal)} to collect.</p>`
      : ''}

    <div class="sales-grid" style="margin-top:18px">
      <section class="chart-card">
        <h2>Payments today</h2>
        ${hbars(
          o.paymentMethods.map((m) => ({ label: `${PAYMENT_LABEL[m.method] || m.method}, ${m.orders} order${m.orders > 1 ? 's' : ''}`, value: m.total, text: rupiah(m.total) })),
          'No payments yet today.',
        )}
      </section>
      <section class="chart-card">
        <h2>Where orders came from today</h2>
        ${hbars(
          [
            { label: 'Table QR (customer)', value: o.sources.qr, text: String(o.sources.qr) },
            { label: 'Counter (staff)', value: o.sources.counter, text: String(o.sources.counter) },
          ],
          '',
        )}
      </section>
    </div>

    <div class="sales-grid" style="margin-top:18px">
      <section class="chart-card">
        <h2>Latest orders today</h2>
        ${
          o.recentOrders.length
            ? `<div class="table-wrap" style="border:0"><table class="inventory recent">
                <thead><tr><th>Order</th><th>Where</th><th>Total</th><th>Status</th><th>Payment</th></tr></thead>
                <tbody>${o.recentOrders
                  .map(
                    (r) => `<tr>
                      <td><strong>#${esc(r.queueNumber)}</strong> <span class="muted small">${time(r.createdAt)}</span></td>
                      <td>${r.orderType === 'dine_in' ? `Table ${esc(r.tableNumber)}` : 'Take away'} <span class="muted small">${r.source === 'counter' ? 'counter' : 'QR'}</span></td>
                      <td>${rupiah(r.total)}</td>
                      <td>${esc(STATUS_LABEL[r.status] || r.status)}</td>
                      <td class="${r.paymentStatus === 'paid' ? 'status-in' : 'status-out'}">${r.paymentStatus === 'paid' ? `Paid (${esc(PAYMENT_LABEL[r.paymentMethod] || 'cash')})` : 'Unpaid'}</td>
                    </tr>`,
                  )
                  .join('')}</tbody></table></div>`
            : '<p class="muted">No orders yet today.</p>'
        }
      </section>
      <section class="chart-card">
        <h2>Stock alerts</h2>
        ${
          o.stockAlerts.length
            ? `<ul class="lines">${o.stockAlerts
                .map((s) => `<li><span>${esc(s.name)}</span><span class="status-${s.status}">${statusText[s.status]}, ${s.stock} left</span></li>`)
                .join('')}</ul>
               <p style="margin:10px 0 0"><a href="/owner/inventory" data-view="inventory">Update stock</a></p>`
            : '<p class="muted">All items are well stocked.</p>'
        }
      </section>
    </div>`;
  $('#updated').textContent = `Updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
}

async function renderOverview() {
  view.innerHTML = `
    <div class="page-head"><h1>Store overview</h1><span class="muted small" id="updated"></span></div>
    <div id="overview-body"><p class="muted">Loading…</p></div>`;
  await loadOverview();
  timer = setInterval(() => loadOverview().catch(fail), OVERVIEW_POLL_MS);
}

// ---------------- Order dashboard (read-only copy of the staff queue) ----------------

async function loadOrders() {
  const { orders } = await api('/api/owner/orders');
  if (current !== 'orders') return;
  errorEl.classList.add('hidden');
  const json = JSON.stringify(orders);
  if (json === state.ordersJson) return;
  state.ordersJson = json;
  $('#kanban').innerHTML = boardHtml(orders);
  $('#done-today').textContent = doneText(orders);
}

async function renderOrders() {
  state.ordersJson = '';
  view.innerHTML = `
    <div class="page-head"><h1>Order dashboard</h1><span class="muted small" id="done-today"></span></div>
    <p class="muted" style="margin-top:-6px">The live order queue as staff see it. It updates by itself; staff move orders along on their own page.</p>
    <div class="kanban" id="kanban"><p class="muted">Loading…</p></div>`;
  await loadOrders();
  timer = setInterval(() => loadOrders().catch(fail), ORDERS_POLL_MS);
}

// ---------------- Sales Report ----------------

async function loadSales() {
  const r = await api(`/api/owner/sales?period=${state.period}`);
  if (current !== 'sales') return;
  const max = Math.max(...r.daily.map((d) => d.total), 0);
  const bestIndex = max > 0 ? r.daily.findIndex((d) => d.total === max) : -1;
  const showValues = r.daily.length <= 7;
  const bars = r.daily
    .map((d, i) => {
      const h = max > 0 ? Math.max(1, Math.round((d.total / max) * 100)) : 1;
      return `<div class="col" title="${esc(d.day)}: ${rupiah(d.total)}">
          ${showValues ? `<span class="val">${Math.round(d.total / 1000)}</span>` : ''}
          <div class="bar${i === bestIndex ? ' best' : ''}" style="height:${h}%"></div>
          <span class="lbl">${esc(d.label)}</span>
        </div>`;
    })
    .join('');
  const top = hbars(
    r.topProducts.map((p) => ({ label: p.name, value: p.qty, text: String(p.qty) })),
    'No items sold in this period yet.',
  );

  $('#sales-body').innerHTML = `
    <div class="stats">
      <div class="stat key"><div class="label">Total sales</div><div class="value">${rupiah(r.totalSales)}</div></div>
      <div class="stat"><div class="label">Orders</div><div class="value">${r.orders}</div></div>
      <div class="stat"><div class="label">Best seller</div><div class="value">${r.bestSeller ? esc(r.bestSeller.name) : '—'}</div></div>
    </div>
    <div class="sales-grid">
      <section class="chart-card">
        <h2>Daily sales (Rp thousand)</h2>
        <div class="columns-chart" role="img" aria-label="${esc(r.daily.map((d) => `${d.label} ${rupiah(d.total)}`).join(', '))}">${bars}</div>
      </section>
      <section class="chart-card">
        <h2>Top products (items sold)</h2>
        ${top}
      </section>
    </div>
    <p class="muted small">Counts paid orders from ${esc(r.from)} to ${esc(r.to)} (Jakarta time). Cancelled orders are left out.</p>`;
}

async function renderSales() {
  const periods = [
    ['today', 'Today'],
    ['week', 'This week'],
    ['month', 'This month'],
  ];
  view.innerHTML = `
    <div class="page-head"><h1>Sales Report</h1>
      <div class="pill-group" id="periods">${periods
        .map(([p, l]) => `<button type="button" class="pill${p === state.period ? '' : ' off'}" data-period="${p}" aria-pressed="${p === state.period}">${l}</button>`)
        .join('')}</div>
    </div>
    <div id="sales-body"><p class="muted">Loading…</p></div>`;
  await loadSales();
}

// ---------------- Inventory & Products ----------------

async function loadInventory() {
  const inv = await api('/api/owner/inventory');
  const catLabel = Object.fromEntries(inv.categories.map((c) => [c.id, c.label]));
  const statusText = { in: 'In stock', low: 'Low stock', out: 'Out of stock' };
  $('#inv-stats').innerHTML = `
    <div class="stat"><div class="label">Total items</div><div class="value">${inv.stats.total}</div></div>
    <div class="stat"><div class="label">Low stock</div><div class="value orange">${inv.stats.low}</div></div>
    <div class="stat"><div class="label">Out of stock</div><div class="value red">${inv.stats.out}</div></div>`;
  $('#inv-rows').innerHTML = inv.items
    .map(
      (i) => `<tr data-id="${esc(i.id)}">
        <td><strong>${esc(i.name)}</strong></td>
        <td>${esc(catLabel[i.category] || i.category)}</td>
        <td><input type="number" min="0" step="500" value="${i.price}" data-field="price" aria-label="Price of ${esc(i.name)}"></td>
        <td><input type="number" min="0" step="1" value="${i.stock}" data-field="stock" aria-label="Stock of ${esc(i.name)}"></td>
        <td class="status-${i.status}">${statusText[i.status]}</td>
        <td style="white-space:nowrap">
          <button type="button" class="btn small" data-act="save">Save</button>
          <button type="button" class="btn small danger" data-act="remove" data-name="${esc(i.name)}">Remove</button>
        </td>
      </tr>`,
    )
    .join('');
  $('#add-category').innerHTML = inv.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('');
}

async function renderInventory() {
  view.innerHTML = `
    <div class="page-head"><h1>Inventory &amp; Products</h1><button type="button" class="pill" id="show-add">+ Add item</button></div>
    <form class="add-form hidden" id="add-form" novalidate>
      <div class="fields">
        <div><label for="add-name">Item name</label><input id="add-name" name="name" type="text" maxlength="60" required></div>
        <div><label for="add-category">Category</label><select id="add-category" name="category"></select></div>
        <div><label for="add-price">Price (Rp)</label><input id="add-price" name="price" type="number" min="0" step="500" required></div>
        <div><label for="add-stock">Stock</label><input id="add-stock" name="stock" type="number" min="0" step="1" required></div>
      </div>
      <p class="error" id="add-error" role="alert"></p>
      <div style="display:flex;gap:8px;margin-top:12px">
        <button type="submit" class="btn small">Add item</button>
        <button type="button" class="btn small ghost" id="cancel-add">Cancel</button>
      </div>
    </form>
    <div class="stats" id="inv-stats"></div>
    <div class="table-wrap">
      <table class="inventory">
        <thead><tr><th>Item</th><th>Category</th><th>Price</th><th>Stock</th><th>Status</th><th><span class="hidden">Actions</span></th></tr></thead>
        <tbody id="inv-rows"></tbody>
      </table>
    </div>
    <p class="muted small">Stock goes down automatically when an order is paid. Items at 0 show as sold out on the menu.</p>`;
  await loadInventory();
}

// ---------------- Table QR codes ----------------

async function loadTables() {
  const r = await api(`/api/owner/tables?count=${state.tableCount}`);
  const local = /localhost|127\.0\.0\.1|\[::1\]/.test(r.baseUrl);
  const note = $('#qr-note');
  note.classList.toggle('hidden', !local);
  note.textContent = local
    ? `These codes open ${r.baseUrl}, which customers' phones cannot reach. Set PUBLIC_URL to the address customers use, then make them again.`
    : '';
  $('#qr-grid').innerHTML = r.tables
    .map(
      (t) => `<div class="qr-card">
        <img src="${imageSrc(t.qrImage)}" alt="QR code for table ${esc(t.table)}" width="160" height="160">
        <div class="t">Table ${t.table}</div>
        <div class="muted small">Scan to order at Kedai Seruput</div>
        <div class="u">${esc(t.url)}</div>
      </div>`,
    )
    .join('');
}

async function renderTables() {
  view.innerHTML = `
    <div class="page-head"><h1>Table QR codes</h1></div>
    <p class="muted" style="margin-top:-6px">Print these and put one on each table. Scanning a code opens only the customer menu, with that table number filled in.</p>
    <form class="qr-tools" id="qr-form">
      <div><label for="table-count">Number of tables</label><input id="table-count" type="number" min="1" max="50" value="${state.tableCount}"></div>
      <button class="btn" type="submit">Make QR codes</button>
      <button class="btn ghost" type="button" id="print">Print</button>
    </form>
    <p class="notice small hidden no-print" id="qr-note"></p>
    <div class="qr-grid" id="qr-grid"></div>`;
  await loadTables();
}

const RENDER = { overview: renderOverview, orders: renderOrders, sales: renderSales, inventory: renderInventory, tables: renderTables };

// ---------------- Events ----------------

$('#sign-out').addEventListener('click', signOut);

document.addEventListener('click', (e) => {
  const link = e.target.closest('a[data-view]');
  if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  go(link.dataset.view);
});

window.addEventListener('popstate', () => go(viewFromPath(), false));

view.addEventListener('click', async (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  try {
    if (t.id === 'show-add') {
      $('#add-form').classList.remove('hidden');
      $('#add-name').focus();
    } else if (t.id === 'cancel-add') {
      $('#add-form').classList.add('hidden');
    } else if (t.dataset.act === 'save') {
      const row = t.closest('tr');
      const price = Number(row.querySelector('[data-field="price"]').value);
      const stock = Number(row.querySelector('[data-field="stock"]').value);
      t.disabled = true;
      await api(`/api/owner/menu/${encodeURIComponent(row.dataset.id)}`, { method: 'PATCH', body: { price, stock } });
      await loadInventory();
    } else if (t.dataset.act === 'remove') {
      if (!window.confirm(`Remove ${t.dataset.name} from the menu?`)) return;
      await api(`/api/owner/menu/${encodeURIComponent(t.closest('tr').dataset.id)}`, { method: 'DELETE' });
      await loadInventory();
    } else if (t.dataset.period) {
      state.period = t.dataset.period;
      document.querySelectorAll('#periods .pill').forEach((p) => {
        p.classList.toggle('off', p.dataset.period !== state.period);
        p.setAttribute('aria-pressed', String(p.dataset.period === state.period));
      });
      await loadSales();
    } else if (t.id === 'print') {
      window.print();
    }
  } catch (err) {
    t.disabled = false;
    fail(err);
  }
});

view.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  try {
    if (form.id === 'add-form') {
      const data = new FormData(form);
      await api('/api/owner/menu', {
        method: 'POST',
        body: { name: data.get('name'), category: data.get('category'), price: Number(data.get('price')), stock: Number(data.get('stock')) },
      });
      form.reset();
      form.classList.add('hidden');
      $('#add-error').textContent = '';
      await loadInventory();
    } else if (form.id === 'qr-form') {
      state.tableCount = Number($('#table-count').value);
      await loadTables();
    }
  } catch (err) {
    if (form.id === 'add-form' && err.status === 400) $('#add-error').textContent = err.message;
    else fail(err);
  }
});

// ---------------- Start ----------------

await signIn('owner');
$('#app').classList.remove('hidden');
go(viewFromPath(), location.pathname === '/owner' || location.pathname === '/owner/');
