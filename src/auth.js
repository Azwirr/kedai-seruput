// Logins for the staff and owner pages.
// - Each role has its own PIN. Signing in sets a signed, HttpOnly session cookie, so pages don't ask again
//   until it expires (12 hours by default) or the person signs out. The app can choose a longer
//   rolling lifetime for shared staff and owner pages.
// - Cashier, kitchen and owner have separate permissions.
// - Changing a PIN signs everyone out: the PINs are part of the key that signs the cookie.
// - After 5 wrong PINs from one address, logins from it are refused for 5 minutes (PINs are short).
//   After 30 wrong PINs from anywhere within 15 minutes, all PIN logins pause for 15 minutes, so guessing
//   from many addresses is slow too. People who are already signed in are not affected.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DomainError } from './errors.js';

export const ROLES = ['staff', 'cashier', 'kitchen', 'owner'];
const COOKIE = 'ks_session';
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FAILURES = 5;
const LOCKOUT_MS = 5 * 60 * 1000;
export const STORE_MAX_FAILURES = 30;
const STORE_WINDOW_MS = 15 * 60 * 1000;

// Compares fixed-length digests, so neither the PIN's length nor its content shows in the timing.
const digest = (value) => createHash('sha256').update(String(value)).digest();
const safeEqual = (a, b) => timingSafeEqual(digest(a), digest(b));

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/**
 * pins: { cashier, kitchen, owner } (or legacy { staff, owner }). secret signs the session cookie; a random one means everyone
 * signs in again after a restart. secureCookie: set when the site is served over HTTPS.
 */
export function createAuth({
  pins,
  secret = randomBytes(32).toString('hex'),
  secureCookie = false,
  clock = () => Date.now(),
  sessionTtlMs = SESSION_MS,
}) {
  const configured = pins?.cashier
    ? { cashier: pins.cashier, kitchen: pins.kitchen, owner: pins.owner }
    : { staff: pins?.staff, owner: pins?.owner };
  if (!configured.owner || (!configured.cashier && !configured.staff) || (configured.cashier && !configured.kitchen)) {
    throw new Error('Cashier, kitchen and owner PINs are required.');
  }
  const pinValues = Object.values(configured);
  if (new Set(pinValues).size !== pinValues.length) throw new Error('Cashier, kitchen and owner PINs must be different.');
  const failures = new Map(); // address -> { count, first, until }
  const store = { count: 0, first: 0, until: 0 }; // wrong PINs from every address together

  const key = createHmac('sha256', secret).update(`ks-session\0${pinValues.join('\0')}`).digest();
  const sign = (payload) => createHmac('sha256', key).update(payload).digest('base64url');

  function issue(role) {
    const payload = Buffer.from(JSON.stringify({ role, exp: clock() + sessionTtlMs })).toString('base64url');
    return `${payload}.${sign(payload)}`;
  }

  const sessionCookie = (role) => cookie(issue(role), Math.floor(sessionTtlMs / 1000));

  /** Returns { role, exp } for a valid, unexpired token, otherwise null. */
  function read(token) {
    if (typeof token !== 'string') return null;
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined || !safeEqual(signature, sign(payload))) return null;
    try {
      const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (!ROLES.includes(session.role) || typeof session.exp !== 'number' || session.exp <= clock()) return null;
      return session;
    } catch {
      return null;
    }
  }

  const cookie = (value, maxAgeSeconds) =>
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secureCookie ? '; Secure' : ''}`;

  function recordFailure(address) {
    const now = clock();
    const f = failures.get(address);
    const fresh = !f || now - f.first > LOCKOUT_MS;
    const count = fresh ? 1 : f.count + 1;
    failures.set(address, { count, first: fresh ? now : f.first, until: count >= MAX_FAILURES ? now + LOCKOUT_MS : 0 });
    if (failures.size > 1000) {
      for (const [k, value] of failures) if (now - value.first > LOCKOUT_MS && value.until < now) failures.delete(k);
    }

    if (now - store.first > STORE_WINDOW_MS) Object.assign(store, { count: 0, first: now });
    store.count += 1;
    if (store.count >= STORE_MAX_FAILURES && store.until <= now) {
      store.until = now + STORE_WINDOW_MS;
      console.warn(`${store.count} wrong PINs in 15 minutes: PIN sign-in is paused for 15 minutes. If this was not your staff, change both PINs.`);
    }
  }

  return {
    /** Checks a PIN. The PIN decides the role. Returns { role, cookie } or throws. */
    login(pin, address = 'unknown') {
      const now = clock();
      const f = failures.get(address);
      if (f && f.until > now) throw new DomainError('Too many wrong PINs. Try again in a few minutes.', 429);
      if (store.until > now) {
        throw new DomainError('Sign-in is paused for a few minutes after many wrong PINs. Anyone already signed in can keep working.', 429);
      }
      const role = typeof pin === 'string' && pin.length <= 64
        ? Object.keys(configured).find((r) => safeEqual(pin, configured[r]))
        : undefined;
      if (!role) {
        recordFailure(address);
        throw new DomainError('Wrong PIN.', 401);
      }
      failures.delete(address);
      return { role, cookie: sessionCookie(role) };
    },
    /** Refresh an active session near expiry, so normal use keeps the cookie alive. */
    refreshCookie(session) {
      const refreshWindowMs = Math.min(24 * 60 * 60 * 1000, sessionTtlMs / 3);
      if (!session || session.exp - clock() > refreshWindowMs) return null;
      return sessionCookie(session.role);
    },
    logoutCookie: () => cookie('', 0),
    sessionFrom: (req) => read(parseCookies(req.headers.cookie)[COOKIE]),
    /** May this session use an area ('staff' or 'owner')? Each role only its own. */
    allows: (session, area) => Boolean(session) && (session.role === area || (area === 'cashier' && session.role === 'staff')),
    issue,
    read,
  };
}
