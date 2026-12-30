// Cashier and kitchen routes: cashier handles payments/counter orders, kitchen handles paid orders,
// and orders entered by hand for customers at the counter.
import * as orders from '../orders.js';
import { STATUS, CASH } from '../orders.js';
import { DomainError } from '../errors.js';
import { PAYMENT_METHODS } from '../payment.js';

// How a counter order is paid: cash taken now, pay later at the cashier, or a digital method shown on the staff screen.
const COUNTER_PAYMENTS = ['cash', 'later'];

export function staffRoutes({ store, service, now }) {
  return [
    {
      method: 'GET',
      pattern: /^\/api\/staff\/orders$/,
      area: 'cashier',
      handler: async () => ({ orders: await service.boardOrders() }),
    },
    {
      // Order entered by staff for a customer at the counter. It joins the same queue as QR orders.
      method: 'POST',
      pattern: /^\/api\/staff\/orders$/,
      area: 'cashier',
      status: 201,
      handler: async ({ body }) => {
        const payment = body?.payment ?? 'later';
        if (!COUNTER_PAYMENTS.includes(payment) && !Object.hasOwn(PAYMENT_METHODS, payment)) {
          throw new DomainError('Choose how the customer pays: cash now, pay later, or a digital method.', 400);
        }
        if (!COUNTER_PAYMENTS.includes(payment)) orders.validatePaymentChoice({ method: payment, bank: body.bank });

        let order = await store.update(null, (d) => orders.createOrder(d, body, { now: now(), source: 'counter' }));
        let paymentError = null;
        if (payment === 'cash') {
          order = await service.updateOrder(order.id, (d) => {
            orders.choosePayment(d, order.id, { method: CASH, bank: null, now: now() });
            return orders.markPaid(d, order.id, { now: now(), method: CASH });
          });
        } else if (payment !== 'later') {
          try {
            order = await service.choosePayment(order, { method: payment, bank: body.bank });
          } catch (err) {
            if (!(err instanceof DomainError)) throw err;
            // The order is kept; staff can take cash instead or try again.
            paymentError = err.message;
          }
        }
        return { ...(await service.view(order)), paymentError };
      },
    },
    {
      // Cashier received the money (cash, or a digital payment checked by hand).
      method: 'POST',
      pattern: /^\/api\/staff\/orders\/([\w-]+)\/confirm-payment$/,
      area: 'cashier',
      handler: async ({ params }) =>
        service.view(await service.updateOrder(params[0], (d) => orders.markPaid(d, params[0], { now: now(), method: CASH }))),
    },
    {
      method: 'GET',
      pattern: /^\/api\/kitchen\/orders$/,
      area: 'kitchen',
      handler: async () => ({ orders: await service.boardOrders({ paidOnly: true }) }),
    },
    {
      method: 'POST',
      pattern: /^\/api\/kitchen\/orders\/([\w-]+)\/status$/,
      area: 'kitchen',
      handler: async ({ params, body }) => {
        const status = body?.status;
        if (!Object.values(STATUS).includes(status)) throw new DomainError('Unknown status.', 400);
        return service.view(await service.updateOrder(params[0], (d) => orders.setStatus(d, params[0], status, { now: now() })));
      },
    },
    {
      // Legacy test/installation endpoint: only the old legacy `staff` session can use it.
      // Production cashier sessions use the cashier API and cannot change kitchen status.
      method: 'POST',
      pattern: /^\/api\/staff\/orders\/([\w-]+)\/status$/,
      area: 'staff',
      handler: async ({ params, body }) => {
        const status = body?.status;
        if (!Object.values(STATUS).includes(status)) throw new DomainError('Unknown status.', 400);
        return service.view(await service.updateOrder(params[0], (d) => orders.setStatus(d, params[0], status, { now: now() })));
      },
    },
  ];
}
