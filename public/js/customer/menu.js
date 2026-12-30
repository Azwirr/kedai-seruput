// Menu: the customer scans the table QR code (?table=5) and adds items from picture cards.
// All categories are on one page; the chips jump to a category and show where you are.
import { api, rupiah, esc, readCart, writeCart, currentTable, showConnectionError } from '../common.js';
import { artSvg, itemPicture, hangLights } from './art.js';

const MAX_QTY = 20; // same as MAX_QTY_PER_ITEM in src/orders.js

const state = { categories: [], items: [], cart: readCart() };
const $ = (s) => document.querySelector(s);
const chipsEl = $('#chips');
const menuEl = $('#menu');
const cartBar = $('#cart-bar');
const cartButton = $('#cart-button');
const lastPaymentLink = $('#last-payment-link');
const lastStatusLink = $('#last-status-link');
const errorEl = $('#menu-error');

const table = currentTable();
if (table) {
  const stub = $('#table-chip');
  stub.innerHTML = `<small>Table</small>${esc(table)}`;
  stub.setAttribute('aria-label', `Your table: ${table}`);
  stub.classList.remove('hidden');
}
$('#hero-art').innerHTML = `<div class="art art-coffee">${artSvg('coffee', 'Kopi Susu Gula Aren')}</div><div class="art art-food">${artSvg('food', 'Seblak')}</div>`;
$('#find-art').innerHTML = artSvg('coffee', 'Kopi Tubruk');
hangLights($('#lights'));

// A hello that fits the time of day on the customer's phone.
function greeting(hour) {
  if (hour >= 5 && hour < 11) return 'Good morning! Kopi first?';
  if (hour >= 11 && hour < 15) return 'Afternoon break? Ngopi dulu.';
  if (hour >= 15 && hour < 19) return 'Sore-sore, time for kopi.';
  if (hour >= 19) return 'Good evening! Kopi, seblak, good company.';
  return 'Late night? Nasi goreng is still hot.';
}
$('#greeting').textContent = greeting(new Date().getHours());

const qtyOf = (id) => state.cart.find((l) => l.productId === id)?.qty || 0;
const sectionId = (cat) => `cat-${cat}`;

function renderChips() {
  chipsEl.innerHTML = state.categories
    .filter((c) => state.items.some((i) => i.category === c.id))
    .map(
      (c) => `<a class="chip" href="#${esc(sectionId(c.id))}" data-cat="${esc(c.id)}">
          <span class="ico art-${esc(c.id)}">${artSvg(c.id)}</span>${esc(c.label)}</a>`,
    )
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

function cardHtml(item) {
  const qty = qtyOf(item.id);
  return `<article class="card${item.available ? '' : ' soldout'}" data-id="${esc(item.id)}">
      <div class="art art-${esc(item.category)}">
        ${itemPicture(item)}
        ${qty > 0 ? `<span class="qty-badge" aria-hidden="true">${qty}</span>` : ''}
        ${item.available ? '' : '<span class="ribbon">Sold out</span>'}
      </div>
      <div class="body">
        <h3 class="name">${esc(item.name)}</h3>
        ${item.description ? `<p class="desc">${esc(item.description)}</p>` : ''}
        <div class="foot"><span class="price">${rupiah(item.price)}</span>${action(item)}</div>
      </div>
    </article>`;
}

function renderMenu() {
  const sections = state.categories
    .map((c) => {
      const items = state.items.filter((i) => i.category === c.id);
      if (items.length === 0) return '';
      return `<section class="cat" id="${esc(sectionId(c.id))}" data-cat="${esc(c.id)}" aria-labelledby="h-${esc(c.id)}">
          <h2 id="h-${esc(c.id)}"><span class="title">${esc(c.label)}</span> <span class="count">${items.length} item${items.length === 1 ? '' : 's'}</span></h2>
          <div class="grid">${items.map(cardHtml).join('')}</div>
        </section>`;
    })
    .join('');
  menuEl.innerHTML = sections || '<p class="empty">The menu is empty right now.</p>';
  watchSections();
}

function renderCartBar() {
  const byId = new Map(state.items.map((i) => [i.id, i]));
  const count = state.cart.reduce((s, l) => s + l.qty, 0);
  const total = state.cart.reduce((s, l) => s + (byId.get(l.productId)?.price || 0) * l.qty, 0);
  let lastOrderId = '';
  try {
    lastOrderId = localStorage.getItem('ks_last_order_id') || '';
  } catch {
    // Local storage is optional; the current order page still works without it.
  }
  const hasOrder = /^[\w-]+$/.test(lastOrderId);
  cartBar.classList.toggle('hidden', count === 0 && !hasOrder);
  lastPaymentLink.classList.toggle('hidden', !hasOrder);
  lastStatusLink.classList.toggle('hidden', !hasOrder);
  lastPaymentLink.href = hasOrder ? `/order?id=${encodeURIComponent(lastOrderId)}#payment-panel` : '#';
  lastStatusLink.href = hasOrder ? `/order?id=${encodeURIComponent(lastOrderId)}#status-panel` : '#';
  cartButton.classList.toggle('hidden', count === 0);
  cartButton.innerHTML = `<span class="count">${count}</span><span>View cart</span><span class="sum">${rupiah(total)}</span>`;
  cartButton.setAttribute('aria-label', `View cart, ${count} item${count === 1 ? '' : 's'}, ${rupiah(total)}`);
}

// Only the changed card is redrawn, and focus goes back to the matching button, so keyboard
// and screen reader users don't lose their place.
function change(id, delta, fromButton) {
  const item = state.items.find((i) => i.id === id);
  if (!item || !item.available) return;
  const next = Math.min(MAX_QTY, qtyOf(id) + delta);
  state.cart = state.cart.filter((l) => l.productId !== id);
  if (next > 0) state.cart.push({ productId: id, qty: next });
  writeCart(state.cart);

  const old = menuEl.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
  const hadFocus = fromButton && document.activeElement === fromButton;
  if (old) {
    old.outerHTML = cardHtml(item);
    if (hadFocus) {
      const card = menuEl.querySelector(`.card[data-id="${CSS.escape(id)}"]`);
      const same = card.querySelector(`[data-delta="${delta}"]`) || card.querySelector('[data-change]');
      same?.focus();
    }
  }
  renderCartBar();
}

// Highlights the chip of the category on screen.
let observer = null;
function watchSections() {
  observer?.disconnect();
  if (!('IntersectionObserver' in window)) return;
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        for (const chip of chipsEl.querySelectorAll('.chip')) {
          const on = chip.dataset.cat === entry.target.dataset.cat;
          chip.setAttribute('aria-current', String(on));
          // Keep the active chip visible in the chip row without scrolling the page.
          const outside = chip.offsetLeft < chipsEl.scrollLeft || chip.offsetLeft + chip.offsetWidth > chipsEl.scrollLeft + chipsEl.clientWidth;
          if (on && outside) chipsEl.scrollTo({ left: chip.offsetLeft - 8 });
        }
      }
    },
    { rootMargin: '-30% 0px -60% 0px' },
  );
  menuEl.querySelectorAll('.cat').forEach((s) => observer.observe(s));
}

menuEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-change]');
  if (btn) change(btn.dataset.change, Number(btn.dataset.delta), btn);
});

async function load() {
  try {
    const data = await api('/api/menu');
    state.categories = data.categories;
    state.items = data.items;
    const ids = new Set(state.items.map((i) => i.id));
    state.cart = state.cart.filter((l) => ids.has(l.productId));
    writeCart(state.cart);
    errorEl.classList.add('hidden');
    renderChips();
    renderMenu();
    renderCartBar();
  } catch (err) {
    showConnectionError(errorEl, err);
    menuEl.innerHTML = '<p class="empty">The menu could not be loaded. Pull down to try again.</p>';
  }
}

load();
