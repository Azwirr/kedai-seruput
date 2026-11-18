// Midtrans payment provider.
// - QRIS, GoPay and bank transfer use the Core API (POST /v2/charge).
// - DANA has no Core API charge in Midtrans' docs, so it uses Snap (POST /snap/v1/transactions)
//   and the customer is sent to the Snap payment page.
// - Payment status comes from the Get Status API (GET /v2/{order_id}/status), so the app also
//   works locally without a public webhook URL. The HTTP notification is verified with its signature.
import { createHash, timingSafeEqual } from 'node:crypto';
import { PAYMENT_METHODS } from './payment.js';

const TIMEOUT_MS = 15000;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

const isMidtransHost = (hostname) => hostname === 'midtrans.com' || hostname.endsWith('.midtrans.com');

/** Returns the link if it uses one of the allowed schemes (e.g. https:, gojek:), otherwise null. */
export function safeLink(url, schemes = ['https:']) {
  try {
    return schemes.includes(new URL(url).protocol) ? String(url) : null;
  } catch {
    return null;
  }
}

export function midtransHosts(env) {
  return env === 'production'
    ? { core: 'https://api.midtrans.com', snap: 'https://app.midtrans.com' }
    : { core: 'https://api.sandbox.midtrans.com', snap: 'https://app.sandbox.midtrans.com' };
}

/** Maps a Midtrans transaction_status onto the outcome the cafe needs. */
export function mapTransactionStatus(transactionStatus) {
  switch (transactionStatus) {
    case 'settlement':
    case 'capture':
      return 'paid';
    case 'expire':
      return 'expired';
    case 'deny':
      return 'denied';
    case 'cancel':
      return 'cancelled';
    default:
      // pending, not_found, refund and anything unknown: nothing to do yet.
      return 'pending';
  }
}

export function createMidtransProvider({ serverKey, env = 'sandbox', fetchImpl = globalThis.fetch }) {
  if (!serverKey) throw new Error('MIDTRANS_SERVER_KEY is required when PAYMENT_PROVIDER=midtrans.');
  const { core, snap } = midtransHosts(env);
  const auth = `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;

  async function call(url, { method = 'GET', body } = {}) {
    const res = await fetchImpl(url, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: auth,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, json };
  }

  function ensureOk(res, what) {
    if (!res.ok) throw new Error(`Midtrans ${what} failed (HTTP ${res.status}): ${JSON.stringify(res.json)}`);
    return res.json;
  }

  function findAction(json, name) {
    return json.actions?.find((a) => a.name === name);
  }

  // The QR image is fetched on the server, so the browser never needs Midtrans credentials.
  // The server key is only ever sent to Midtrans' own hosts.
  async function fetchQrImage(url) {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:') throw new Error('Midtrans QR image URL is not HTTPS.');
    const headers = isMidtransHost(hostname) ? { Authorization: auth } : {};
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`Midtrans QR image failed (HTTP ${res.status}).`);
    const type = (res.headers.get('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
    if (!IMAGE_TYPES.includes(type)) throw new Error(`Midtrans QR image has an unexpected type (${type}).`);
    const bytes = Buffer.from(await res.arrayBuffer());
    return `data:${type};base64,${bytes.toString('base64')}`;
  }

  function baseBody({ orderId, total, items, customerName }) {
    return {
      transaction_details: { order_id: orderId, gross_amount: total },
      item_details: items.map((i) => ({
        id: i.productId,
        price: i.unitPrice,
        quantity: i.qty,
        name: i.name.slice(0, 50),
      })),
      customer_details: { first_name: customerName.slice(0, 20) },
    };
  }

  async function chargeQris(orderId, body) {
    const json = ensureOk(
      await call(`${core}/v2/charge`, { method: 'POST', body: { payment_type: 'qris', ...body, qris: { acquirer: 'gopay' } } }),
      'QRIS charge',
    );
    const qr = findAction(json, 'generate-qr-code');
    if (!qr) throw new Error('Midtrans QRIS response has no QR code action.');
    return { reference: orderId, display: { type: 'qr', qrImage: await fetchQrImage(qr.url), hint: PAYMENT_METHODS.qris.hint } };
  }

  async function chargeGopay(orderId, body) {
    const json = ensureOk(await call(`${core}/v2/charge`, { method: 'POST', body: { payment_type: 'gopay', ...body } }), 'GoPay charge');
    const qr = findAction(json, 'generate-qr-code');
    const deeplink = findAction(json, 'deeplink-redirect');
    if (!qr && !deeplink) throw new Error('Midtrans GoPay response has no QR or deeplink action.');
    return {
      reference: orderId,
      display: {
        type: 'qr',
        qrImage: qr ? await fetchQrImage(qr.url) : null,
        deeplink: deeplink ? safeLink(deeplink.url, ['https:', 'gojek:']) : null,
        hint: PAYMENT_METHODS.ewallet.hint,
      },
    };
  }

  async function chargeDana(orderId, body) {
    const json = ensureOk(
      await call(`${snap}/snap/v1/transactions`, { method: 'POST', body: { ...body, enabled_payments: ['dana'] } }),
      'DANA (Snap) transaction',
    );
    const url = safeLink(json.redirect_url);
    if (!url) throw new Error('Midtrans Snap response has no HTTPS redirect_url.');
    return {
      reference: orderId,
      display: { type: 'redirect', url, label: 'Pay with DANA', hint: PAYMENT_METHODS.dana.hint },
    };
  }

  async function chargeBankTransfer(orderId, body, bank) {
    const json = ensureOk(
      await call(`${core}/v2/charge`, { method: 'POST', body: { payment_type: 'bank_transfer', ...body, bank_transfer: { bank } } }),
      'bank transfer charge',
    );
    const va = json.va_numbers?.[0];
    if (!va) throw new Error('Midtrans bank transfer response has no virtual account number.');
    return { reference: orderId, display: { type: 'va', bank, number: va.va_number, hint: PAYMENT_METHODS.mbanking.hint } };
  }

  async function chargeMandiri(orderId, body) {
    const json = ensureOk(
      await call(`${core}/v2/charge`, {
        method: 'POST',
        body: { payment_type: 'echannel', ...body, echannel: { bill_info1: 'Payment:', bill_info2: 'Kedai Seruput' } },
      }),
      'Mandiri Bill Payment charge',
    );
    return {
      reference: orderId,
      display: {
        type: 'bill',
        bank: 'mandiri',
        companyCode: json.biller_code,
        billKey: json.bill_key,
        hint: PAYMENT_METHODS.mbanking.hint,
      },
    };
  }

  return {
    name: 'midtrans',
    isSimulated: false,

    async createCharge(charge) {
      const body = baseBody(charge);
      let result;
      switch (charge.method) {
        case 'qris':
          result = await chargeQris(charge.orderId, body);
          break;
        case 'ewallet':
          result = await chargeGopay(charge.orderId, body);
          break;
        case 'dana':
          result = await chargeDana(charge.orderId, body);
          break;
        case 'mbanking':
          result = charge.bank === 'mandiri' ? await chargeMandiri(charge.orderId, body) : await chargeBankTransfer(charge.orderId, body, charge.bank);
          break;
        default:
          throw new Error(`Unsupported payment method: ${charge.method}`);
      }
      return { provider: 'midtrans', ...result };
    },

    async checkStatus(orderId) {
      const res = await call(`${core}/v2/${encodeURIComponent(orderId)}/status`);
      if (res.status === 404) return { status: 'pending' }; // Midtrans has no transaction yet
      const json = ensureOk(res, 'status check');
      return {
        status: mapTransactionStatus(json.transaction_status),
        transactionStatus: json.transaction_status,
        grossAmount: json.gross_amount,
      };
    },

    mapStatus: mapTransactionStatus,

    // Midtrans signs each notification with SHA512(order_id + status_code + gross_amount + server key).
    verifyNotification(body) {
      if (!body || typeof body.signature_key !== 'string') return false;
      const expected = createHash('sha512')
        .update(`${body.order_id}${body.status_code}${body.gross_amount}${serverKey}`)
        .digest('hex');
      const a = Buffer.from(expected);
      const b = Buffer.from(body.signature_key);
      return a.length === b.length && timingSafeEqual(a, b);
    },
  };
}
