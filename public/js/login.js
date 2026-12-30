// Sign-in screen shared by the staff and owner pages. The server keeps the session in an HttpOnly
// cookie, so this page never stores the PIN. The PIN decides the role: staff or owner.
import { api } from './common.js';

const TEXT = {
  staff: { title: 'Cashier sign in', hint: 'Enter the cashier PIN to handle payments and counter orders.' },
  cashier: { title: 'Cashier sign in', hint: 'Enter the cashier PIN to handle payments and counter orders.' },
  kitchen: { title: 'Kitchen sign in', hint: 'Enter the kitchen PIN to see confirmed orders.' },
  owner: { title: 'Owner sign in', hint: 'Enter the owner PIN to open the store overview.' },
};

/** Resolves with the role once someone allowed into `area` ('staff' or 'owner') is signed in. */
export async function signIn(area) {
  const allowed = (role) => role === area; // each role has its own page
  try {
    const me = await api('/api/auth/me');
    if (allowed(me.role)) return me.role;
  } catch {
    // Not signed in yet.
  }

  const gate = document.querySelector('#gate');
  const form = gate.querySelector('form');
  const pin = gate.querySelector('#pin');
  const error = gate.querySelector('#gate-error');
  gate.querySelector('h1').textContent = TEXT[area].title;
  gate.querySelector('.hint').textContent = TEXT[area].hint;
  gate.classList.remove('hidden');
  pin.focus();

  return new Promise((resolve) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      error.textContent = '';
      try {
        const { role } = await api('/api/auth/login', { method: 'POST', body: { pin: pin.value.trim() } });
        if (!allowed(role)) {
          error.textContent = area === 'owner'
            ? 'That PIN belongs to another role. This page needs the owner PIN.'
            : area === 'kitchen'
              ? 'That PIN belongs to another role. This page needs the kitchen PIN.'
              : 'That PIN belongs to another role. This page needs the cashier PIN.';
          pin.value = '';
          return;
        }
        pin.value = '';
        gate.classList.add('hidden');
        resolve(role);
      } catch (err) {
        error.textContent = err.status ? err.message : 'Cannot reach the server. Check that it is running.';
        pin.select();
      }
    });
  });
}

export async function signOut() {
  try {
    await api('/api/auth/logout', { method: 'POST' });
  } finally {
    location.reload();
  }
}

/** 401 means the session ended (expired, signed out elsewhere, server restarted): show the sign-in screen again. */
export function handleAuthError(err) {
  if (err?.status === 401) {
    location.reload();
    return true;
  }
  return false;
}
