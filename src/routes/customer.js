// Customer routes: what a phone that scanned a table QR code can use. No login.
// Nothing here lists or reveals other customers' orders: an order is only reachable by its long random id.
import * as orders from '../orders.js';
import { CASH } from '../orders.js';
import { DomainError } from '../errors.js';
import { CATEGORIES } from '../menu.js';
import { PAYMENT_METHODS, BANKS } from '../payment.js';
import { publicMenuItem } from '../inventory.js';
import { jakartaDay } from '../time.js';

export function customerRoutes({ store, service, paymentProvider, simulatedPayments, now, limiters, menuPhotos }) {
  return [
    {
      method: 'GET',
      pattern: /^\/api\/menu$/,
      handler: async () => {
        const [photos, { menu }] = await Promise.all([menuPhotos(), store.read()]);
        return {
          categories: CATEGORIES,
          items: menu.map((m) => ({ ...publicMenuItem(m), image: photos.get(m.id) ?? null })),
          paymentMethods: PAYMENT_METHODS,
          banks: BANKS,
        };
      },
    },
    {
      method: 'POST',
      pattern: /^\/api\/orders$/,
      status: 201,
      handler: async ({ body, address }) => {
        if (!limiters.ordersPerAddress.take(address)) {
          throw new DomainError('Too many orders from this connection. Please wait a few minutes, or order at the counter.', 429);
        }
        return service.view(await store.update(null, (d) => orders.createOrder(d, body, { now: now(), source: 'qr' })));
      },
    },
    {
      method: 'GET',
      pattern: /^\/api\/orders\/([\w-]+)$/,
      handler: async ({ params }) => service.view(await service.syncPayment(await service.findOrder(params[0]))),
    },
    {
      // Cash at the cashier, or a digital method (charged at the payment provider here).
      method: 'POST',
      pattern: /^\/api\/orders\/([\w-]+)\/payment$/,
      handler: async ({ params, body }) => {
        const order = await service.findOrder(params[0]);
        // Each digital choice creates a charge at Midtrans, so switching back and forth is capped.
        if (body?.method !== CASH && !limiters.paymentStartsPerOrder.take(order.id)) {
          throw new DomainError('Too many payment attempts for this order. Wait a few minutes, or pay at the cashier.', 429);
        }
        return service.view(await service.choosePayment(order, body));
      },
    },
    {
      // Demo only: the "simulate payment" button for a digital method.
      method: 'POST',
      pattern: /^\/api\/orders\/([\w-]+)\/pay$/,
      handler: async ({ params }) => {
        if (!simulatedPayments || !paymentProvider.isSimulated) {
          throw new DomainError('Online payment is confirmed by the payment provider, not from this page.', 403);
        }
        const order = await service.findOrder(params[0]);
        if (order.payment.status !== 'paid' && (!order.payment.method || order.payment.method === CASH)) {
          throw new DomainError('Choose a digital payment method first. Cash is confirmed by the cashier.', 409);
        }
        return service.view(await service.updateOrder(order.id, (d) => orders.markPaid(d, order.id, { now: now() })));
      },
    },
    {
      // Midtrans HTTP notification. Configure this URL in the Midtrans dashboard (needs a public address).
      method: 'POST',
      pattern: /^\/api\/payments\/midtrans\/notification$/,
      handler: async ({ body }) => {
        if (!paymentProvider.verifyNotification) throw new DomainError('Not found.', 404);
        if (!paymentProvider.verifyNotification(body)) throw new DomainError('Invalid signature.', 403);
        const ref = body?.order_id;
        if (typeof ref !== 'string') return { received: true, matched: false };
        const { orders: found } = await store.read({ reference: ref });
        const order = found[0];
        if (!order) return { received: true, matched: false };
        if (paymentProvider.mapStatus(body.transaction_status) === 'paid' && Number(body.gross_amount) !== order.total) {
          throw new DomainError('Amount does not match the order.', 400);
        }
        // The signature does not cover transaction_status, so the notification is only a nudge:
        // the outcome is read back from Midtrans itself. If that call fails, Midtrans retries later.
        const checked = await paymentProvider.checkStatus(ref);
        const status = checked.status;
        if (status === 'paid' && checked.grossAmount !== undefined && Number(checked.grossAmount) !== order.total) {
          throw new DomainError('Amount does not match the order.', 400);
        }
        // An earlier charge the customer moved away from only matters if it got paid.
        if (status === 'paid' || ref === order.payment.reference) await service.applyPaymentStatus(order.id, status);
        return { received: true, matched: true };
      },
    },
    {
      // Queue numbers only, for the screen in the cafe and the customer's own order page.
      method: 'GET',
      pattern: /^\/api\/queue$/,
      handler: async () => orders.queueBoard(await store.read({ queueDay: jakartaDay(now()) }), now()),
    },
  ];
}
