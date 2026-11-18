// Public queue board for a screen in the cafe: order numbers only, refreshed every few seconds.
import { api, esc, showConnectionError } from '../common.js';
import { hangLights } from '../customer/art.js';

const POLL_MS = 5000;
const SHOWN = 12;
const $ = (s) => document.querySelector(s);
hangLights($('#lights'));

function tiles(numbers, cls, empty) {
  if (numbers.length === 0) return `<p class="muted">${esc(empty)}</p>`;
  const shown = numbers.slice(0, SHOWN).map((n) => `<span class="tile ${cls}">${esc(n)}</span>`).join('');
  const more = numbers.length - SHOWN;
  return shown + (more > 0 ? `<span class="muted small" style="align-self:center">+${more} more</span>` : '');
}

async function refresh() {
  try {
    const board = await api('/api/queue');
    $('#queue-error').classList.add('hidden');
    $('#ready').innerHTML = tiles(board.ready, 'ready', 'Nothing ready yet.');
    $('#preparing').innerHTML = tiles(board.preparing, '', 'Nothing being prepared.');
    $('#received').innerHTML = tiles(board.received, '', 'No orders waiting.');
    $('#received-count').textContent = board.received.length ? `${board.received.length} waiting` : '';
    $('#updated').textContent = `Updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
  } catch (err) {
    showConnectionError($('#queue-error'), err);
  }
}

refresh();
setInterval(refresh, POLL_MS);
