// Menu items and stock: what the Inventory page edits, and what a paid order takes from.
// Every function that changes data takes a draft of the store data (see store.js).
import { CATEGORIES, DEFAULT_LOW_STOCK } from './menu.js';
import { DomainError } from './errors.js';

const MAX_PRICE = 10_000_000;
const MAX_STOCK = 100_000;

/** 'in', 'low' or 'out', as on the design's Inventory table. */
export function stockStatus(item) {
  if (item.stock <= 0) return 'out';
  if (item.stock <= (item.lowStockAt ?? DEFAULT_LOW_STOCK)) return 'low';
  return 'in';
}

/** What customers see: no stock numbers, only whether the item can be ordered. */
export function publicMenuItem(item) {
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    price: item.price,
    description: item.description,
    available: item.stock > 0,
  };
}

/** Items with their stock status, plus the three counts shown above the Inventory table. */
export function inventoryView(menu) {
  const items = menu.map((i) => ({ ...i, status: stockStatus(i) }));
  return {
    items,
    stats: {
      total: items.length,
      low: items.filter((i) => i.status === 'low').length,
      out: items.filter((i) => i.status === 'out').length,
    },
  };
}

function wholeNumber(value, field, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > max) {
    throw new DomainError(`${field} must be a whole number between 0 and ${max.toLocaleString('id-ID')}.`, 400);
  }
  return n;
}

/** Checks the fields of a menu item. With partial = true only the fields present are checked. */
function cleanFields(input, { partial }) {
  const out = {};
  const has = (key) => input?.[key] !== undefined;

  if (!partial || has('name')) {
    const name = typeof input?.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 60) throw new DomainError('Name is required (max 60 characters).', 400);
    out.name = name;
  }
  if (!partial || has('category')) {
    if (!CATEGORIES.some((c) => c.id === input?.category)) {
      throw new DomainError(`Category must be one of: ${CATEGORIES.map((c) => c.label).join(', ')}.`, 400);
    }
    out.category = input.category;
  }
  if (!partial || has('price')) out.price = wholeNumber(input?.price, 'Price', MAX_PRICE);
  if (!partial || has('stock')) out.stock = wholeNumber(input?.stock, 'Stock', MAX_STOCK);
  if (has('lowStockAt')) out.lowStockAt = wholeNumber(input.lowStockAt, 'Low stock level', MAX_STOCK);
  if (has('description')) {
    if (typeof input.description !== 'string') throw new DomainError('Description must be text.', 400);
    out.description = input.description.trim().slice(0, 140);
  }
  return out;
}

function slugify(name) {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'item'
  );
}

function findItem(draft, id) {
  const item = draft.menu.find((m) => m.id === id);
  if (!item) throw new DomainError('Menu item not found.', 404);
  return item;
}

export function addMenuItem(draft, input) {
  const fields = cleanFields(input, { partial: false });
  const base = slugify(fields.name);
  let id = base;
  for (let n = 2; draft.menu.some((m) => m.id === id); n += 1) id = `${base}-${n}`;
  const item = { id, description: '', lowStockAt: DEFAULT_LOW_STOCK, ...fields };
  draft.menu.push(item);
  return item;
}

export function updateMenuItem(draft, id, patch) {
  const item = findItem(draft, id);
  Object.assign(item, cleanFields(patch, { partial: true }));
  return item;
}

export function removeMenuItem(draft, id) {
  findItem(draft, id);
  draft.menu = draft.menu.filter((m) => m.id !== id);
  return { removed: id };
}

/** Takes the sold quantities off the stock. Items removed from the menu since the order are skipped. */
export function takeStock(draft, lines) {
  for (const line of lines) {
    const item = draft.menu.find((m) => m.id === line.productId);
    if (item) item.stock = Math.max(0, item.stock - line.qty);
  }
}
