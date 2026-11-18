// QR codes for the tables: "Customer scans QR code -> Opens digital menu" in the flowchart.
// Each code opens the menu with the table number filled in, e.g. https://your-domain/?table=5
import QRCode from 'qrcode';
import { DomainError } from './errors.js';

export const MAX_TABLES = 50;

export function tableUrl(baseUrl, table) {
  const url = new URL('/', baseUrl);
  url.searchParams.set('table', String(table));
  return url.toString();
}

export async function tableQrCodes(baseUrl, count) {
  const n = Number(count);
  if (!Number.isInteger(n) || n < 1 || n > MAX_TABLES) {
    throw new DomainError(`Number of tables must be between 1 and ${MAX_TABLES}.`, 400);
  }
  return Promise.all(
    Array.from({ length: n }, async (_, i) => {
      const url = tableUrl(baseUrl, i + 1);
      return {
        table: i + 1,
        url,
        qrImage: await QRCode.toDataURL(url, { margin: 1, width: 220, errorCorrectionLevel: 'M' }),
      };
    }),
  );
}
