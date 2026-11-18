import fs from 'node:fs';
import path from 'node:path';
import { MENU_SEED, DEFAULT_LOW_STOCK } from './menu.js';

/** Brings a data file from an earlier version of the app up to date. */
function migrate(data) {
  for (const item of data.menu) {
    // Version 1 had an on/off "available" flag instead of stock.
    if (item.stock === undefined) item.stock = item.available === false ? 0 : 30;
    if (item.lowStockAt === undefined) item.lowStockAt = DEFAULT_LOW_STOCK;
    delete item.available;
  }
  for (const order of data.orders) {
    // Version 1 put orders in the queue only after payment.
    if (order.status === 'waiting') order.status = 'received';
    if (order.status === 'pending_payment') order.status = 'cancelled';
    order.payment.lastFailure ??= null;
  }
  return data;
}

/**
 * A tiny JSON-file store. Every write works on a copy of the data and is only
 * saved (atomically, via a temp file + rename) when the update function succeeds.
 * Good enough for a single-cafe MVP; swap for a real database when you go live.
 */
export function createStore(file) {
  let data = fs.existsSync(file)
    ? migrate(JSON.parse(fs.readFileSync(file, 'utf8')))
    : { menu: structuredClone(MENU_SEED), orders: [], queue: { day: null, last: 0 } };

  function persist(next) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, file);
  }

  return {
    /** Read-only view of the current data. Do not mutate the result. */
    get() {
      return data;
    },
    /** Run fn on a draft copy; commit it only if fn does not throw. */
    update(fn) {
      const draft = structuredClone(data);
      const result = fn(draft);
      persist(draft);
      data = draft;
      return result;
    },
  };
}
