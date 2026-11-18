// Shared helpers. All user-provided text must go through esc() before it is put into HTML.

// A non-breaking space keeps "Rp" on the same line as the amount.
export const rupiah = (amount) => `Rp\u00A0${Number(amount || 0).toLocaleString('id-ID')}`;

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);
}

/** A QR code image from the server: only base64 image data is accepted, anything else gives ''. */
export function imageSrc(value) {
  return typeof value === 'string' && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : '';
}

/** A payment link: only the allowed schemes (https, or a payment app's own) are used, otherwise ''. */
export function safeHref(value, schemes = ['https:']) {
  try {
    return schemes.includes(new URL(value).protocol) ? esc(value) : '';
  } catch {
    return '';
  }
}

export async function api(url, { method = 'GET', body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || `Request failed (${res.status}).`);
    error.status = res.status;
    throw error;
  }
  return data;
}

export function showConnectionError(el, error) {
  el.textContent = error.status ? error.message : 'Cannot reach the server. Check your connection and try again.';
  el.classList.remove('hidden');
}

export const STATUS_LABEL = {
  received: 'Received',
  preparing: 'Preparing',
  ready: 'Ready to serve',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

// Keep in line with PAYMENT_METHODS and BANKS in src/payment.js.
export const PAYMENT_LABEL = {
  cash: 'Cash at cashier',
  qris: 'QRIS',
  dana: 'DANA',
  ewallet: 'GoPay',
  mbanking: 'Mobile banking',
};
export const BANK_LABEL = { bca: 'BCA', mandiri: 'Mandiri', bri: 'BRI', bni: 'BNI' };

// White line icons for the menu, one per category (drawn on the teal circle).
const ICON_PATHS = {
  coffee: '<path d="M4 9h12v4a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 3.5c0 1 1 1.5 1 2.5M12 3.5c0 1 1 1.5 1 2.5"/>',
  'non-coffee': '<path d="M6 7h12l-1.5 13h-9z"/><path d="M13.5 7l2-4.5"/><path d="M6.7 12h10.6"/>',
  food: '<path d="M3 11h18a9 9 0 0 1-18 0z"/><path d="M8 7.5c0-1 1-1.5 1-2.5M12 7.5c0-1 1-1.5 1-2.5M16 7.5c0-1 1-1.5 1-2.5"/>',
  snacks: '<circle cx="12" cy="12" r="8.5"/><circle cx="9" cy="10" r="0.9"/><circle cx="14" cy="8.8" r="0.9"/><circle cx="15" cy="14" r="0.9"/><circle cx="10.2" cy="15" r="0.9"/>',
};
export function categoryIcon(category) {
  const paths = ICON_PATHS[category] || ICON_PATHS.snacks;
  return `<svg viewBox="0 0 24 24" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

// ---- Things remembered on this phone (browser storage can be blocked, so every access is guarded) ----
function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}
function save(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is blocked (private mode): the value lasts only for this page view.
  }
}

const CART_KEY = 'ks-cart';
const TABLE_KEY = 'ks-table';

export function readCart() {
  const cart = load(CART_KEY, []);
  return Array.isArray(cart)
    ? cart.filter((l) => l && typeof l.productId === 'string' && Number.isInteger(l.qty) && l.qty > 0)
    : [];
}
export const writeCart = (cart) => save(CART_KEY, cart);

/** The table from the QR code (?table=5). It is remembered so the cart page knows it too. */
export function currentTable() {
  const fromUrl = new URLSearchParams(location.search).get('table');
  if (fromUrl && /^[\w-]{1,10}$/.test(fromUrl)) {
    save(TABLE_KEY, fromUrl);
    return fromUrl;
  }
  const stored = load(TABLE_KEY, null);
  return typeof stored === 'string' ? stored : null;
}
export const forgetTable = () => save(TABLE_KEY, null);
