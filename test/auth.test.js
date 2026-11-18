import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuth, parseCookies, STORE_MAX_FAILURES } from '../src/auth.js';

const pins = { staff: '1234', owner: '9999' };

function clockAt(start = Date.parse('2026-11-18T03:00:00Z')) {
  let now = start;
  const clock = () => now;
  clock.advance = (ms) => {
    now += ms;
  };
  return clock;
}

test('the PIN decides the role and the session cookie carries it', () => {
  const auth = createAuth({ pins, secret: 'test' });
  const { role, cookie } = auth.login('9999', 'a');
  assert.equal(role, 'owner');
  const session = auth.sessionFrom({ headers: { cookie: cookie.split(';')[0] } });
  assert.equal(session.role, 'owner');
  assert.equal(auth.login('1234', 'a').role, 'staff');
  assert.throws(() => auth.login('0000', 'a'), /Wrong PIN/);
  assert.throws(() => auth.login(1234, 'a'), /Wrong PIN/);
});

test('owner may use staff pages, staff may not use owner pages, no session may use neither', () => {
  const auth = createAuth({ pins, secret: 'test' });
  assert.equal(auth.allows({ role: 'owner' }, 'staff'), true);
  assert.equal(auth.allows({ role: 'owner' }, 'owner'), true);
  assert.equal(auth.allows({ role: 'staff' }, 'staff'), true);
  assert.equal(auth.allows({ role: 'staff' }, 'owner'), false);
  assert.equal(auth.allows(null, 'staff'), false);
});

test('sessions expire after 12 hours and cannot be edited or signed with another secret', () => {
  const clock = clockAt();
  const auth = createAuth({ pins, secret: 'test', clock });
  const token = auth.issue('staff');
  assert.equal(auth.read(token).role, 'staff');
  assert.equal(createAuth({ pins, secret: 'other', clock }).read(token), null);
  assert.equal(auth.read(`${token}x`), null);
  assert.equal(auth.read('garbage'), null);
  clock.advance(12 * 60 * 60 * 1000 + 1);
  assert.equal(auth.read(token), null);
});

test('after 5 wrong PINs the address is locked for 5 minutes, then may try again', () => {
  const clock = clockAt();
  const auth = createAuth({ pins, secret: 'test', clock });
  for (let i = 0; i < 5; i += 1) assert.throws(() => auth.login('0000', 'x'), /Wrong PIN/);
  assert.throws(() => auth.login('1234', 'x'), /Too many wrong PINs/);
  assert.equal(auth.login('1234', 'another-address').role, 'staff');
  clock.advance(5 * 60 * 1000 + 1);
  assert.equal(auth.login('1234', 'x').role, 'staff');
});

test('cookies are parsed safely', () => {
  assert.deepEqual(parseCookies('a=1; ks_session=abc.def; empty='), { a: '1', ks_session: 'abc.def', empty: '' });
  assert.deepEqual(parseCookies(''), {});
  assert.deepEqual(parseCookies(undefined), {});
});

test('changing a PIN signs everyone out', () => {
  const before = createAuth({ pins, secret: 'test' });
  const token = before.issue('owner');
  assert.equal(before.read(token).role, 'owner');
  assert.equal(createAuth({ pins: { ...pins, owner: '555555' }, secret: 'test' }).read(token), null);
  assert.equal(createAuth({ pins: { ...pins, staff: '444444' }, secret: 'test' }).read(token), null);
});

test(`after ${STORE_MAX_FAILURES} wrong PINs from many addresses, all PIN sign-in pauses for a while`, () => {
  const clock = clockAt();
  const auth = createAuth({ pins, secret: 'test', clock });
  const warn = console.warn;
  console.warn = () => {};
  try {
    for (let i = 0; i < STORE_MAX_FAILURES; i += 1) assert.throws(() => auth.login('0000', `addr-${i}`), /Wrong PIN/);
  } finally {
    console.warn = warn;
  }
  assert.throws(() => auth.login('1234', 'a-new-address'), /Sign-in is paused/);
  assert.equal(auth.read(auth.issue('staff')).role, 'staff', 'people already signed in keep working');
  clock.advance(15 * 60 * 1000 + 1);
  assert.equal(auth.login('1234', 'a-new-address').role, 'staff');
});

test('very long PIN guesses are refused without hashing them', () => {
  const auth = createAuth({ pins, secret: 'test' });
  assert.throws(() => auth.login('1'.repeat(10_000), 'x'), /Wrong PIN/);
});
