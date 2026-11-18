// Where the cafe's data lives: the menu, the orders and the day's queue counter.
// Two stores share one interface (the app picks one in server.js):
//   - the JSON file store below: local use, tests, a PC in the cafe;
//   - the MongoDB store (mongo-store.js): hosting such as Vercel, where files do not last.
//
//   read(scope)        -> { menu, queue, orders }   orders limited to the scope (see scope.js)
//   update(scope, fn)  -> whatever fn returns. fn gets a draft { menu, queue, orders-in-scope } to
//                         change; the changes are saved only if fn does not throw.
import fs from 'node:fs';
import path from 'node:path';
import { MENU_SEED, DEFAULT_LOW_STOCK } from './menu.js';
import { matchesScope, diffData } from './scope.js';

/** Brings data from an earlier version of the app up to date. */
export function migrate(data) {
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

export const emptyData = () => ({ menu: structuredClone(MENU_SEED), orders: [], queue: { day: null, last: 0 } });

/** The part of the data a scope asks for, as a copy the caller may change. */
function slice(data, scope) {
  return structuredClone({
    menu: data.menu,
    queue: data.queue,
    orders: data.orders.filter((o) => matchesScope(o, scope)),
  });
}

/**
 * A JSON-file store. Every update works on a copy and is saved atomically (temp file + rename)
 * only when it succeeds. Good for one cafe on one machine.
 */
export function createFileStore(file) {
  let data = fs.existsSync(file) ? migrate(JSON.parse(fs.readFileSync(file, 'utf8'))) : emptyData();

  function persist(next) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, file);
  }

  return {
    kind: 'file',
    async read(scope) {
      return slice(data, scope);
    },
    async update(scope, fn) {
      const before = slice(data, scope);
      const draft = structuredClone(before);
      const result = fn(draft);
      const change = diffData(before, draft);

      const next = structuredClone(data);
      const removed = new Set(change.menuRemoved);
      const changedItems = new Map(change.menuChanged.map((m) => [m.id, m]));
      next.menu = next.menu.filter((m) => !removed.has(m.id)).map((m) => changedItems.get(m.id) ?? m);
      for (const item of change.menuChanged) if (!next.menu.some((m) => m.id === item.id)) next.menu.push(item);
      const changedOrders = new Map(change.ordersChanged.map((o) => [o.id, o]));
      next.orders = next.orders.map((o) => changedOrders.get(o.id) ?? o).concat(change.ordersAdded);
      if (change.queueChanged) next.queue = draft.queue;

      persist(next);
      data = next;
      return result;
    },
    async close() {},
  };
}

/** Kept for older callers: the file store. */
export const createStore = createFileStore;
