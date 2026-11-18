import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stockStatus,
  publicMenuItem,
  inventoryView,
  addMenuItem,
  updateMenuItem,
  removeMenuItem,
  takeStock,
} from '../src/inventory.js';
import { MENU_SEED } from '../src/menu.js';

const freshDraft = () => ({ menu: structuredClone(MENU_SEED), orders: [], queue: { day: null, last: 0 } });

test('stock status matches the design: 0 is out, 10 or less is low, above is in stock', () => {
  assert.equal(stockStatus({ stock: 0, lowStockAt: 10 }), 'out');
  assert.equal(stockStatus({ stock: 8, lowStockAt: 10 }), 'low');
  assert.equal(stockStatus({ stock: 10, lowStockAt: 10 }), 'low');
  assert.equal(stockStatus({ stock: 15, lowStockAt: 10 }), 'in');
});

test('customers only see whether an item is available, not the stock count', () => {
  const view = publicMenuItem({ ...MENU_SEED[0], stock: 0 });
  assert.equal(view.available, false);
  assert.equal(view.stock, undefined);
  assert.equal(publicMenuItem(MENU_SEED[0]).available, true);
});

test('inventory view counts total, low and out-of-stock items', () => {
  const draft = freshDraft();
  draft.menu[0].stock = 8;
  draft.menu[1].stock = 0;
  const { stats, items } = inventoryView(draft.menu);
  assert.deepEqual(stats, { total: MENU_SEED.length, low: 1, out: 1 });
  assert.equal(items[0].status, 'low');
});

test('adding an item validates it and gives it a unique id', () => {
  const draft = freshDraft();
  const item = addMenuItem(draft, { name: 'Es Kopi Susu', category: 'coffee', price: 17000, stock: 25 });
  assert.equal(item.id, 'es-kopi-susu');
  assert.equal(item.lowStockAt, 10);
  assert.equal(addMenuItem(draft, { name: 'Es Kopi Susu', category: 'coffee', price: 17000, stock: 5 }).id, 'es-kopi-susu-2');

  assert.throws(() => addMenuItem(draft, { name: '', category: 'coffee', price: 1, stock: 1 }), /Name is required/);
  assert.throws(() => addMenuItem(draft, { name: 'X', category: 'drinks', price: 1, stock: 1 }), /Category must be/);
  assert.throws(() => addMenuItem(draft, { name: 'X', category: 'coffee', price: -5, stock: 1 }), /Price must be/);
  assert.throws(() => addMenuItem(draft, { name: 'X', category: 'coffee', price: 1, stock: 1.5 }), /Stock must be/);
});

test('editing changes only the given fields; removing deletes the item', () => {
  const draft = freshDraft();
  updateMenuItem(draft, 'americano', { stock: 8, price: 16000 });
  const americano = draft.menu.find((m) => m.id === 'americano');
  assert.equal(americano.stock, 8);
  assert.equal(americano.price, 16000);
  assert.equal(americano.name, 'Americano');
  assert.throws(() => updateMenuItem(draft, 'nope', { stock: 1 }), /not found/);

  removeMenuItem(draft, 'americano');
  assert.equal(draft.menu.some((m) => m.id === 'americano'), false);
});

test('a sale takes stock, never below zero, and skips removed items', () => {
  const draft = freshDraft();
  updateMenuItem(draft, 'roti-bakar', { stock: 1 });
  takeStock(draft, [
    { productId: 'americano', qty: 3 },
    { productId: 'roti-bakar', qty: 2 },
    { productId: 'gone', qty: 1 },
  ]);
  assert.equal(draft.menu.find((m) => m.id === 'americano').stock, 27);
  assert.equal(draft.menu.find((m) => m.id === 'roti-bakar').stock, 0);
});
