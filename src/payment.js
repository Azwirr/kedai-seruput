import { randomInt } from 'node:crypto';
import QRCode from 'qrcode';

// Payment methods offered at checkout. The labels are shown to the customer.
// Midtrans is documented for QRIS, GoPay, bank transfer (BCA, BRI, BNI), Mandiri Bill Payment and DANA (via Snap).
export const PAYMENT_METHODS = Object.freeze({
  qris: { label: 'QRIS', kind: 'qr', hint: 'Scan with any QRIS-enabled app.' },
  dana: { label: 'DANA', kind: 'qr', hint: 'Pay with the DANA app.' },
  ewallet: { label: 'GoPay', kind: 'qr', hint: 'Scan with the GoPay app, or open it on your phone.' },
  mbanking: { label: 'Mobile banking', kind: 'bank', hint: 'Pay from your bank app or at an ATM.' },
});

// Banks for mobile banking. `code` is only used to build the demo virtual account number.
export const BANKS = Object.freeze({
  bca: { label: 'BCA', code: '014' },
  mandiri: { label: 'Mandiri', code: '008' },
  bri: { label: 'BRI', code: '002' },
  bni: { label: 'BNI', code: '009' },
});

const QR_OPTIONS = { margin: 1, width: 240, errorCorrectionLevel: 'M' };

function digits(n) {
  return String(randomInt(0, 10 ** n)).padStart(n, '0');
}

/**
 * Payment provider contract (every provider has these):
 *   name, isSimulated
 *   createCharge({ orderId, code, total, items, customerName, method, bank })
 *     -> { provider, reference, display }   reference is stored and used to look the payment up later
 *   checkStatus(reference) -> { status }    'pending' | 'paid' | 'expired' | 'denied' | 'cancelled'
 *   verifyNotification(body) -> boolean     webhook signature check (optional)
 *   mapStatus(transactionStatus) -> status  (optional, used by the webhook)
 *
 * `display` tells the order page what to show:
 *   { type: 'qr', qrImage, hint, deeplink? }      scan a QR code
 *   { type: 'va', bank, number }                   transfer to a virtual account
 *   { type: 'bill', bank, companyCode, billKey }   Mandiri Bill Payment
 *   { type: 'redirect', url, label, hint }         open a hosted payment page
 */
export function createSimulatedProvider() {
  return {
    name: 'simulated',
    isSimulated: true,
    async createCharge({ code, total, method, bank }) {
      // The order page shows its own "demo mode" notice, so the hints stay the same as with Midtrans.
      const reference = `SIM-${code}`;
      if (method === 'mbanking') {
        const display =
          bank === 'mandiri'
            ? { type: 'bill', bank, companyCode: 'DEMO', billKey: digits(12) }
            : { type: 'va', bank, number: `${BANKS[bank].code}${digits(10)}` };
        return { provider: 'simulated', reference, display: { ...display, hint: PAYMENT_METHODS.mbanking.hint } };
      }
      const payload = `KEDAI-SERUPUT|SIMULATED-${method.toUpperCase()}|${code}|IDR${total}`;
      return {
        provider: 'simulated',
        reference,
        display: {
          type: 'qr',
          qrImage: await QRCode.toDataURL(payload, QR_OPTIONS),
          hint: PAYMENT_METHODS[method].hint,
        },
      };
    },
    // Simulated payments are confirmed by the "simulate payment" button or the cashier, never by polling.
    async checkStatus() {
      return { status: 'pending' };
    },
  };
}
