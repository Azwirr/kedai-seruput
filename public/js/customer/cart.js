// Cart: check the items, say where you eat, and place the order. It goes straight to the staff queue.
import { api, rupiah, esc, readCart, writeCart, currentTable, showConnectionError } from '../common.js';
import { itemPicture } from './art.js';

const MAX_QTY = 20;
const $ = (s) => document.querySelector(s);
const linesEl = $('#lines');
const form = $('#checkout');
const totalEl = $('#total');
const formError = $('#form-error');
const placeBtn = $('#place');
const tableField = $('#table-field');
const tableInput = $('#tableNumber');

let items = new Map();
let cart = readCart();
const table = currentTable();

if (table) {
  const stub = $('#table-chip');
  stub.innerHTML = `<small>Table</small>${esc(table)}`;
  stub.setAttribute('aria-label', `Your table: ${table}`);
  stub.classList.remove('hidden');
  tableInput.value = table;
}
form.querySelector(`input[name="orderType"][value="${table ? 'dine_in' : 'take_away'}"]`).checked = true;
tableField.classList.toggle('hidden', !table);

function render() {
  cart = cart.filter((l) => items.has(l.productId));
  if (cart.length === 0) {
    linesEl.innerHTML = '<p class="empty">Your cart is empty. <a href="/">Choose something from the menu</a>.</p>';
    form.classList.add('hidden');
    return;
  }
  linesEl.innerHTML = cart
    .map((l) => {
      const item = items.get(l.productId);
      return `<article class="line${item.available ? '' : ' soldout'}">
          <div class="art art-${esc(item.category)}">${itemPicture(item)}</div>
          <div>
            <div class="name">${esc(item.name)}</div>
            <div class="desc">${rupiah(item.price)} each</div>
            ${item.available ? `<div class="price">${rupiah(item.price * l.qty)}</div>` : '<div class="soldout-label">Sold out, please remove it</div>'}
          </div>
          <div class="stepper" role="group" aria-label="Quantity of ${esc(item.name)}">
            <button type="button" data-change="${esc(l.productId)}" data-delta="-1" aria-label="Remove one ${esc(item.name)}">−</button>
            <output>${l.qty}</output>
            <button type="button" data-change="${esc(l.productId)}" data-delta="1" aria-label="Add one ${esc(item.name)}">+</button>
          </div>
        </article>`;
    })
    .join('');
  const total = cart.reduce((s, l) => s + items.get(l.productId).price * l.qty, 0);
  totalEl.textContent = rupiah(total);
  form.classList.remove('hidden');
}

linesEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-change]');
  if (!btn) return;
  const id = btn.dataset.change;
  const line = cart.find((l) => l.productId === id);
  const next = Math.min(MAX_QTY, (line?.qty || 0) + Number(btn.dataset.delta));
  cart = cart.filter((l) => l.productId !== id);
  if (next > 0) cart.push({ productId: id, qty: next });
  writeCart(cart);
  render();
});

form.addEventListener('change', (e) => {
  if (e.target.name === 'orderType') tableField.classList.toggle('hidden', e.target.value !== 'dine_in');
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  formError.textContent = '';
  const data = new FormData(form);
  placeBtn.disabled = true;
  placeBtn.textContent = 'Placing your order…';
  try {
    const order = await api('/api/orders', {
      method: 'POST',
      body: {
        orderType: data.get('orderType'),
        tableNumber: data.get('tableNumber'),
        customerName: data.get('customerName'),
        note: data.get('note'),
        items: cart.map((l) => ({ productId: l.productId, qty: l.qty })),
      },
    });
    writeCart([]);
    localStorage.setItem('ks_last_order_id', order.id);
    location.href = `/order?id=${encodeURIComponent(order.id)}`;
  } catch (err) {
    formError.textContent = err.status ? err.message : 'Cannot reach the cafe right now. Check your connection and try again.';
    placeBtn.disabled = false;
    placeBtn.textContent = 'Place order';
  }
});

async function load() {
  try {
    const data = await api('/api/menu');
    items = new Map(data.items.map((i) => [i.id, i]));
    render();
  } catch (err) {
    showConnectionError($('#cart-error'), err);
    linesEl.innerHTML = '';
  }
}

load();
