// Public queue board for a screen in the cafe: order numbers only, refreshed every few seconds.
import { api, esc, showConnectionError, STATUS_LABEL } from '../common.js';
import { hangLights } from '../customer/art.js';

const POLL_MS = 5000;
const SHOWN = 12;
const $ = (s) => document.querySelector(s);
const trackedOrderId = new URLSearchParams(location.search).get('order');
hangLights($('#lights'));

function trackerHtml(order) {
  const stages = ['received', 'preparing', 'ready'];
  const at = order.status === 'completed' ? stages.length : stages.indexOf(order.status);
  const status = STATUS_LABEL[order.status] || order.status;
  return {
    number: order.queueNumber,
    status: order.status === 'cancelled' ? 'This order was cancelled.' : `Order status: ${status}`,
    track: order.status === 'cancelled' ? '' : stages.map((stage, i) => {
      const cls = i < at ? 'done' : i === at ? 'current' : 'todo';
      return `<li class="${cls}"><span class="dot"></span>${STATUS_LABEL[stage]}</li>`;
    }).join(''),
  };
}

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
    if (trackedOrderId) {
      const tracked = await api(`/api/orders/${encodeURIComponent(trackedOrderId)}`);
      const view = trackerHtml(tracked);
      $('#customer-tracker').classList.remove('hidden');
      $('#customer-order-number').textContent = `#${esc(view.number)}`;
      $('#customer-order-status').textContent = view.status;
      $('#customer-order-track').innerHTML = view.track;
    }
  } catch (err) {
    showConnectionError($('#queue-error'), err);
  }
}

refresh();
setInterval(refresh, POLL_MS);
