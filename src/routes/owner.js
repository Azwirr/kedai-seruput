// Owner routes (owner login only): store overview, a read-only view of the order queue, sales,
// menu & stock, and table QR codes.
import { CATEGORIES } from '../menu.js';
import { inventoryView, addMenuItem, updateMenuItem, removeMenuItem } from '../inventory.js';
import { salesReport } from '../sales.js';
import { tableQrCodes } from '../tables.js';
import { storeOverview } from '../overview.js';
import { periodDays } from '../sales.js';
import { jakartaDay, jakartaDayStart } from '../time.js';

export function ownerRoutes({ store, service, now }) {
  return [
    {
      // The same live queue staff work from, for the owner to watch. Changing orders stays with staff.
      method: 'GET',
      pattern: /^\/api\/owner\/orders$/,
      area: 'owner',
      handler: async () => ({ orders: await service.boardOrders() }),
    },
    {
      method: 'GET',
      pattern: /^\/api\/owner\/overview$/,
      area: 'owner',
      handler: async () => {
        // Today's orders, anything still open, and anything paid today (it may have been placed yesterday).
        const start = jakartaDayStart(jakartaDay(now()));
        return storeOverview(await store.read([{ active: true }, { createdSince: start }, { paidSince: start }]), now());
      },
    },
    {
      method: 'GET',
      pattern: /^\/api\/owner\/sales$/,
      area: 'owner',
      handler: async ({ query }) => {
        const period = query.get('period') || 'week';
        const [firstDay] = periodDays(period, now()); // also rejects an unknown period
        return salesReport(await store.read({ paidSince: jakartaDayStart(firstDay) }), { period, now: now() });
      },
    },
    {
      method: 'GET',
      pattern: /^\/api\/owner\/inventory$/,
      area: 'owner',
      handler: async () => ({ categories: CATEGORIES, ...inventoryView((await store.read()).menu) }),
    },
    {
      method: 'POST',
      pattern: /^\/api\/owner\/menu$/,
      area: 'owner',
      status: 201,
      handler: ({ body }) => store.update(null, (d) => addMenuItem(d, body)),
    },
    {
      method: 'PATCH',
      pattern: /^\/api\/owner\/menu\/([\w-]+)$/,
      area: 'owner',
      handler: ({ params, body }) => store.update(null, (d) => updateMenuItem(d, params[0], body)),
    },
    {
      method: 'DELETE',
      pattern: /^\/api\/owner\/menu\/([\w-]+)$/,
      area: 'owner',
      handler: ({ params }) => store.update(null, (d) => removeMenuItem(d, params[0])),
    },
    {
      method: 'GET',
      pattern: /^\/api\/owner\/tables$/,
      area: 'owner',
      handler: async ({ query, origin }) => ({
        baseUrl: origin,
        tables: await tableQrCodes(origin, query.get('count') || 10),
      }),
    },
  ];
}
