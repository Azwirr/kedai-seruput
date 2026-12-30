// HTTP server: serves the pages and dispatches API calls to the customer, staff and owner routes.
// Staff and owner routes need a signed-in session (see auth.js); customer routes don't.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFileStore } from './store.js';
import { createAuth } from './auth.js';
import { createRateLimiter } from './rate-limit.js';
import { DomainError } from './errors.js';
import { createSimulatedProvider } from './payment.js';
import { createOrderService } from './order-service.js';
import { sessionRoutes } from './routes/session.js';
import { customerRoutes } from './routes/customer.js';
import { staffRoutes } from './routes/staff.js';
import { ownerRoutes } from './routes/owner.js';

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

// Page addresses. Customers only ever get links to the first three; /queue is the screen in the cafe.
const PAGES = {
  '/': 'index.html',
  '/cart': 'cart.html',
  '/order': 'order.html',
  '/queue': 'queue.html',
  '/staff': 'staff.html',
  '/staff/orders': 'staff.html',
  '/staff/new': 'staff.html',
  '/cashier': 'staff.html',
  '/cashier/orders': 'staff.html',
  '/cashier/new': 'staff.html',
  '/kitchen': 'staff.html',
  '/kitchen/orders': 'staff.html',
  '/owner': 'owner.html',
  '/owner/overview': 'owner.html',
  '/owner/orders': 'owner.html',
  '/owner/sales': 'owner.html',
  '/owner/inventory': 'owner.html',
  '/owner/tables': 'owner.html',
};
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};
// Pages only load scripts and styles from this server (plus the Google Fonts stylesheet and font files).
// Images may be data: URLs (QR codes). Inline style attributes are allowed; inline scripts are not.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
const SECURITY_HEADERS = {
  'content-security-policy': CONTENT_SECURITY_POLICY,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'cross-origin-opener-policy': 'same-origin',
};

// Abuse limits for the pages that need no login. Generous, because every phone on the cafe Wi-Fi
// shares one address.
const DEFAULT_LIMITS = {
  ordersPerAddress: { limit: 30, windowMs: 10 * 60 * 1000 },
  paymentStartsPerOrder: { limit: 10, windowMs: 10 * 60 * 1000 },
};

/**
 * Builds the HTTP server.
 * store: where data lives (MongoDB store, or by default a JSON file at dataFile). pins: { staff, owner } (must differ). sessionSecret: signs login cookies
 * (random if left out, so everyone signs in again after a restart). paymentProvider: simulated or Midtrans.
 * publicUrl: address printed in the table QR codes (defaults to the address the owner page was opened on).
 * trustProxy: set when a reverse proxy (hosting platform, nginx, tunnel) sits in front, so the customer's
 * address is read from X-Forwarded-For instead of the proxy's. Leave it off otherwise: the header is easy to fake.
 */
export function createApp({
  dataFile,
  store: givenStore = null,
  pins,
  sessionSecret,
  sessionTtlMs = 30 * 24 * 60 * 60 * 1000,
  simulatedPayments = true,
  paymentProvider = createSimulatedProvider(),
  publicUrl = null,
  trustProxy = false,
  limits = {},
  photoDir = path.join(PUBLIC_DIR, 'img', 'menu'),
  clock = () => new Date(),
}) {
  const store = givenStore ?? createFileStore(dataFile);
  const now = () => clock();
  const https = Boolean(publicUrl?.startsWith('https:'));
  const publicHost = publicUrl ? new URL(publicUrl).host : null;
  const auth = createAuth({ pins, secret: sessionSecret, secureCookie: https, sessionTtlMs });
  const service = createOrderService({ store, paymentProvider, simulatedPayments, now });
  const limiters = Object.fromEntries(
    Object.entries({ ...DEFAULT_LIMITS, ...limits }).map(([name, opts]) => [name, createRateLimiter(opts)]),
  );
  const deps = { store, service, auth, paymentProvider, simulatedPayments, now, limiters, menuPhotos: () => menuPhotos(photoDir) };
  const headers = https ? { ...SECURITY_HEADERS, 'strict-transport-security': 'max-age=15552000' } : SECURITY_HEADERS;
  const routes = [...sessionRoutes(deps), ...customerRoutes(deps), ...staffRoutes(deps), ...ownerRoutes(deps)];

  return http.createServer(async (req, res) => {
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    try {
      const url = new URL(req.url, 'http://localhost');
      const { pathname } = url;
      if (!pathname.startsWith('/api/')) {
        return await serveStatic(req, res, pathname);
      }

      const matching = routes.filter((r) => r.pattern.test(pathname));
      if (matching.length === 0) return sendJson(res, 404, { error: 'Not found.' });
      const route = matching.find((r) => r.method === req.method);
      if (!route) return sendJson(res, 405, { error: 'Method not allowed.' });

      // A page on another site must not be able to make a signed-in browser change anything here.
      if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req, publicHost)) {
        return sendJson(res, 403, { error: 'Requests from other sites are not allowed.' });
      }

      const session = auth.sessionFrom(req);
      if (route.area) {
        if (!session) return sendJson(res, 401, { error: 'Please sign in.' });
        if (!auth.allows(session, route.area)) {
          return sendJson(res, 403, { error: route.area === 'owner' ? 'This is for the owner only.' : 'This is for staff only.' });
        }
        const refreshedCookie = auth.refreshCookie(session);
        if (refreshedCookie) res.setHeader('set-cookie', refreshedCookie);
      }

      const params = pathname.match(route.pattern).slice(1);
      const body = req.method === 'POST' || req.method === 'PATCH' ? await readJson(req) : undefined;
      const origin = publicUrl || `http://${req.headers.host || 'localhost'}`;
      const result = await route.handler({
        params,
        body,
        query: url.searchParams,
        origin,
        session,
        res,
        address: clientAddress(req, trustProxy),
      });
      return sendJson(res, route.status || 200, result);
    } catch (err) {
      const status = err instanceof DomainError ? err.status : 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) {
        sendJson(res, status, { error: status === 500 ? 'Something went wrong. Please try again.' : err.message });
      }
    }
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

/**
 * Menu photos the owner dropped into public/img/menu, named after the item id (americano.jpg).
 * Returns Map(item id -> URL). A missing folder simply means no photos.
 */
async function menuPhotos(dir) {
  let files = [];
  try {
    files = await fs.readdir(dir);
  } catch {
    return new Map();
  }
  const photos = new Map();
  for (const file of files.sort()) {
    const m = file.match(/^([\w-]+)\.(jpe?g|png|webp)$/i);
    if (m && !photos.has(m[1])) photos.set(m[1], `/img/menu/${file}`);
  }
  return photos;
}

/** True when the request has no Origin header (server-to-server calls such as Midtrans) or comes from this site. */
function sameOrigin(req, publicHost) {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  let host;
  try {
    host = new URL(origin).host;
  } catch {
    return false; // "null" and other opaque origins
  }
  return host === req.headers.host || host === publicHost;
}

function clientAddress(req, trustProxy) {
  if (trustProxy) {
    // The proxy appends the address it saw as the last entry; earlier entries can be written by anyone.
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (forwarded.length) return forwarded.at(-1);
  }
  return req.socket.remoteAddress || 'unknown';
}

function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const hasBody = Number(req.headers['content-length'] || 0) > 0 || req.headers['transfer-encoding'] !== undefined;
    if (hasBody && !/^application\/json\b/i.test(req.headers['content-type'] || '')) {
      reject(new DomainError('Send the request body as JSON.', 415));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new DomainError('Request is too large.', 413));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > limit) return;
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new DomainError('Invalid JSON.', 400));
      }
    });
    req.on('error', reject);
  });
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  const clean = decoded.replace(/\/+$/, '') || '/';
  // The old combined staff page now lives at /staff (orders) and /owner (everything else).
  if (clean === '/admin' || clean.startsWith('/admin/')) {
    res.writeHead(302, { location: '/staff' }).end();
    return;
  }
  const relative = PAGES[clean] || decoded.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(404).end('Not found');
    return;
  }
  try {
    const file = await fs.readFile(filePath);
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : file);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
  }
}
