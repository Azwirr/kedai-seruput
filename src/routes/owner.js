// Owner routes (owner login only): store overview, sales, menu & stock, and table QR codes.
import { CATEGORIES } from '../menu.js';
import { inventoryView, addMenuItem, updateMenuItem, removeMenuItem } from '../inventory.js';
import { salesReport } from '../sales.js';
import { tableQrCodes } from '../tables.js';
import { storeOverview } from '../overview.js';

export function ownerRoutes({ store, now }) {
  return [
    {
      method: 'GET',
      pattern: /^\/api\/owner\/overview$/,
      area: 'owner',
      handler: () => storeOverview(store.get(), now()),
    },
    {
      method: 'GET',
      pattern: /^\/api\/owner\/sales$/,
      area: 'owner',
      handler: ({ query }) => salesReport(store.get(), { period: query.get('period') || 'week', now: now() }),
    },
    {
      method: 'GET',
      pattern: /^\/api\/owner\/inventory$/,
      area: 'owner',
      handler: () => ({ categories: CATEGORIES, ...inventoryView(store.get().menu) }),
    },
    {
      method: 'POST',
      pattern: /^\/api\/owner\/menu$/,
      area: 'owner',
      status: 201,
      handler: ({ body }) => store.update((d) => addMenuItem(d, body)),
    },
    {
      method: 'PATCH',
      pattern: /^\/api\/owner\/menu\/([\w-]+)$/,
      area: 'owner',
      handler: ({ params, body }) => store.update((d) => updateMenuItem(d, params[0], body)),
    },
    {
      method: 'DELETE',
      pattern: /^\/api\/owner\/menu\/([\w-]+)$/,
      area: 'owner',
      handler: ({ params }) => store.update((d) => removeMenuItem(d, params[0])),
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
