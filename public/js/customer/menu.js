// Menu: the customer scans the table QR code (?table=5), picks a category and adds items.
import { api, rupiah, esc, readCart, writeCart, currentTable, showConnectionError } from '../common.js';

const MAX_QTY = 20; // same as MAX_QTY_PER_ITEM in src/orders.js

const state = { categories: [], items: [], filter: null, cart: readCart() };
const $ = (s) => document.querySelector(s);
const tabsEl = $('#tabs');
const itemsEl = $('#items');
const cartBar = $('#cart-bar');
const cartButton = $('#cart-button');
const errorEl = $('#menu-error');

const table = currentTable();
if (table) {
  const stub = $('#table-chip');
  stub.innerHTML = `<small>Table</small>${esc(table)}`;
  stub.setAttribute('aria-label', `Your table: ${table}`);
  stub.classList.remove('hidden');
}

function qtyOf(id) {
  return state.cart.find((l) => l.productId === id)?.qty || 0;
}

function renderTabs() {
  tabsEl.innerHTML = state.categories
    .map((c) => `<button type="button" class="tab" data-cat="${esc(c.id)}" aria-pressed="${state.filter === c.id}">${esc(c.label)}</button>`)
    .join('');
}

function action(item) {
  if (!item.available) return '<span class="soldout-label">Sold out</span>';
  const qty = qtyOf(item.id);
  if (qty === 0) {
    return `<button type="button" class="round-add" data-change="${esc(item.id)}" data-delta="1" aria-label="Add ${esc(item.name)}">+</button>`;
  }
  return `<div class="stepper" role="group" aria-label="Quantity of ${esc(item.name)}">
      <button type="button" data-change="${esc(item.id)}" data-delta="-1" aria-label="Remove one ${esc(item.name)}">−</button>
      <output>${qty}</output>
      <button type="button" data-change="${esc(item.id)}" data-delta="1" aria-label="Add one ${esc(item.name)}">+</button>
    </div>`;
}

function renderItems() {
  const items = state.items.filter((i) => i.category === state.filter);
  itemsEl.innerHTML =
    items
      .map(
        (item) => `<article class="item${item.available ? '' : ' soldout'}">
          <div class="name">${esc(item.name)}</div>
          ${item.description ? `<div class="desc">${esc(item.description)}</div>` : ''}
          <div class="price">${rupiah(item.price)}</div>
          <div class="action">${action(item)}</div>
        </article>`,
      )
      .join('') || '<p class="empty">Nothing in this category yet.</p>';
}

function renderCartBar() {
  const byId = new Map(state.items.map((i) => [i.id, i]));
  const count = state.cart.reduce((s, l) => s + l.qty, 0);
  const total = state.cart.reduce((s, l) => s + (byId.get(l.productId)?.price || 0) * l.qty, 0);
  cartBar.classList.toggle('hidden', count === 0);
  cartButton.innerHTML = `<span class="count">${count}</span><span>View cart</span><span class="sum">${rupiah(total)}</span>`;
  cartButton.setAttribute('aria-label', `View cart, ${count} item${count === 1 ? '' : 's'}, ${rupiah(total)}`);
}

function change(id, delta) {
  const item = state.items.find((i) => i.id === id);
  if (!item || !item.available) return;
  const next = Math.min(MAX_QTY, qtyOf(id) + delta);
  state.cart = state.cart.filter((l) => l.productId !== id);
  if (next > 0) state.cart.push({ productId: id, qty: next });
  writeCart(state.cart);
  renderItems();
  renderCartBar();
}

tabsEl.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-cat]');
  if (!tab) return;
  state.filter = tab.dataset.cat;
  renderTabs();
  renderItems();
});

itemsEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-change]');
  if (btn) change(btn.dataset.change, Number(btn.dataset.delta));
});

async function load() {
  try {
    const data = await api('/api/menu');
    state.categories = data.categories;
    state.items = data.items;
    state.filter = state.filter || state.categories[0]?.id;
    const ids = new Set(state.items.map((i) => i.id));
    state.cart = state.cart.filter((l) => ids.has(l.productId));
    writeCart(state.cart);
    errorEl.classList.add('hidden');
    renderTabs();
    renderItems();
    renderCartBar();
  } catch (err) {
    showConnectionError(errorEl, err);
    itemsEl.innerHTML = '<p class="empty">The menu could not be loaded. Pull down to try again.</p>';
  }
}

load();
