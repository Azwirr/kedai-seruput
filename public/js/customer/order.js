// Your order: the queue ticket with your number, the kitchen progress, and paying
// (cash at the cashier, or a digital method: QRIS, DANA, GoPay, mobile banking).
import { api, rupiah, esc, imageSrc, safeHref, STATUS_LABEL, PAYMENT_LABEL, BANK_LABEL, showConnectionError } from '../common.js';

const $ = (s) => document.querySelector(s);
const root = $('#order');
const errorEl = $('#order-error');
const id = new URLSearchParams(location.search).get('id');

const KITCHEN = ['received', 'preparing', 'ready'];
const DIGITAL = ['qris', 'dana', 'ewallet', 'mbanking'];
// The customer's choice survives re-renders while the page polls.
const choice = { kind: 'cash', method: 'qris', bank: 'bca', changing: false };
let order = null;
let lastJson = '';
let timer = null;
let wasPaid = null; // the PAID stamp only animates when payment arrives while the page is open

function queueUrl(orderId) {
  return `/queue?order=${encodeURIComponent(orderId)}`;
}

function tearText(o) {
  switch (o.status) {
    case 'received':
      return o.ordersAhead > 0 ? `${o.ordersAhead} order${o.ordersAhead > 1 ? 's' : ''} ahead of you` : "You're next in the kitchen";
    case 'preparing':
      return 'Being prepared now';
    case 'ready':
      return o.orderType === 'dine_in' ? "Ready. We're bringing it to your table" : 'Ready. Pick it up at the counter';
    case 'completed':
      return 'Enjoy, and thank you for coming';
    default:
      return 'This order was cancelled';
  }
}

function ticketHtml(o) {
  const where = o.orderType === 'dine_in' ? `Table ${esc(o.tableNumber)}, eating here` : 'Take away';
  const paid = o.payment.status === 'paid';
  const landing = paid && wasPaid === false;
  return `<div class="ticket-wrap"><section class="ticket" aria-label="Your order number ${esc(o.queueNumber)}">
      <div class="main">
        <div class="where">${where}${o.customerName ? ` for ${esc(o.customerName)}` : ''}</div>
        <div class="num">${esc(o.queueNumber)}</div>
      </div>
      <div class="tear">${tearText(o)}</div>
      ${paid ? `<div class="stamp${landing ? ' landing' : ''}" role="img" aria-label="Paid">PAID</div>` : ''}
    </section></div>`;
}

function trackHtml(o) {
  if (o.status === 'cancelled') {
    return `<p class="notice">This order was cancelled.${o.payment.status === 'paid' ? ' Ask the cashier about your refund.' : ''}</p>`;
  }
  const at = o.status === 'completed' ? KITCHEN.length : KITCHEN.indexOf(o.status);
  return `<ol class="track">${KITCHEN.map((s, i) => {
    const cls = i < at ? 'done' : i === at ? 'current' : 'todo';
    return `<li class="${cls}"><span class="dot"></span>${STATUS_LABEL[s]}</li>`;
  }).join('')}</ol>`;
}

function chosenHtml(o) {
  const d = o.payment.display;
  const label = PAYMENT_LABEL[o.payment.method] || 'Payment';
  const bank = BANK_LABEL[d.bank] || '';
  let body = '';
  if (d.type === 'cash') {
    body = `<p style="margin:0">Pay <strong>${rupiah(o.total)}</strong> at the cashier and show this ticket. This page updates once the cashier confirms.</p>`;
  } else if (d.type === 'qr') {
    body = `<div class="pay-visual">
        ${imageSrc(d.qrImage) ? `<img src="${imageSrc(d.qrImage)}" alt="${esc(label)} payment code" width="220" height="220">` : ''}
        <p class="muted small" style="margin:0">${esc(d.hint)} This page updates by itself once you've paid.</p>
        ${safeHref(d.deeplink, ['https:', 'gojek:']) ? `<a class="btn small" href="${safeHref(d.deeplink, ['https:', 'gojek:'])}">Open the ${esc(label)} app</a>` : ''}
      </div>`;
  } else if (d.type === 'va') {
    body = `<div class="pay-visual">
        <div class="va"><span class="muted small">${esc(bank)} virtual account</span><strong>${esc(d.number)}</strong></div>
        <p class="muted small" style="margin:0">Transfer exactly ${rupiah(o.total)} from your ${esc(bank)} app or an ATM.</p>
      </div>`;
  } else if (d.type === 'bill') {
    body = `<div class="pay-visual">
        <div class="va"><span class="muted small">Mandiri company code</span><strong>${esc(d.companyCode)}</strong>
          <span class="muted small" style="margin-top:6px">Bill key</span><strong>${esc(d.billKey)}</strong></div>
        <p class="muted small" style="margin:0">In your Mandiri app or at an ATM, choose Bill Payment, enter both numbers and pay exactly ${rupiah(o.total)}.</p>
      </div>`;
  } else if (d.type === 'redirect') {
    body = `<div class="pay-visual">
        <p class="muted small" style="margin:0">${esc(d.hint)} You pay on a secure Midtrans page.</p>
        ${safeHref(d.url) ? `<a class="btn" href="${safeHref(d.url)}" target="_blank" rel="noopener">${esc(d.label)}</a>` : ''}
      </div>`;
  }
  const demo =
    o.simulatePayment && o.payment.method !== 'cash'
      ? `<p class="notice small">Demo mode: no money is charged.</p>
         <button class="btn leaf block" type="button" id="simulate-pay" style="margin-top:10px">Simulate payment (demo)</button>`
      : '';
    const statusLink = d.type === 'qr'
      ? `<p style="margin:12px 0 0;text-align:center"><a class="link-btn" href="#status-panel">Cek status pesanan</a></p>`
      : '';
    return `<section class="panel" id="payment-panel">
      <h2>Pay ${rupiah(o.total)} with ${esc(label)}</h2>
      ${body}
      ${demo}
      ${statusLink}
      <p style="margin:8px 0 0;text-align:center"><button type="button" class="link-btn" id="change-method">Pay another way</button></p>
    </section>`;
}

function payLabel(o) {
  if (choice.kind === 'cash') return 'I’ll pay at the cashier';
  return `Pay ${rupiah(o.total)} with ${PAYMENT_LABEL[choice.method]}`;
}

function chooserHtml(o) {
  const failure = o.payment.lastFailure
    ? `<p class="notice small">Your last payment ${o.payment.lastFailure === 'expired' ? 'ran out of time' : 'did not go through'}. Choose how to pay again.</p>`
    : '';
  const digital = DIGITAL.map(
    (m) => `<label class="option"><input type="radio" name="method" value="${m}"${choice.method === m ? ' checked' : ''}><span class="dot"></span>${esc(PAYMENT_LABEL[m])}</label>`,
  ).join('');
  const banks = Object.entries(BANK_LABEL)
    .map(([v, l]) => `<option value="${v}"${choice.bank === v ? ' selected' : ''}>${esc(l)}</option>`)
    .join('');
    return `<section class="section" id="payment-panel">
      <h2>How do you want to pay?</h2>
      ${failure}
      <div class="option-list">
        <label class="option"><input type="radio" name="kind" value="cash"${choice.kind === 'cash' ? ' checked' : ''}><span class="dot"></span>Cash at the cashier</label>
        <label class="option"><input type="radio" name="kind" value="digital"${choice.kind === 'digital' ? ' checked' : ''}><span class="dot"></span>Digital payment (QR, e-wallet, bank)</label>
      </div>
      <div id="digital" class="${choice.kind === 'digital' ? '' : 'hidden'}" style="margin-top:10px">
        <div class="choice-row">${digital}</div>
        <div id="bank-field" class="${choice.method === 'mbanking' ? '' : 'hidden'}">
          <label for="bank">Your bank</label>
          <select id="bank">${banks}</select>
        </div>
      </div>
      <p id="pay-error" class="error" role="alert"></p>
      <button class="btn block" type="button" id="pay" style="margin-top:16px">${esc(payLabel(o))}</button>
      ${o.payment.display ? '<p style="text-align:center;margin:8px 0 0"><button type="button" class="link-btn" id="keep-method">Keep my current choice</button></p>' : ''}
    </section>`;
}

function paymentHtml(o) {
  const p = o.payment;
  if (p.status === 'paid') {
    return `<section class="section" id="payment-panel"><h2>Payment</h2><p class="paid-line" style="margin:0">Paid with ${esc(PAYMENT_LABEL[p.method] || 'cash')}</p></section>`;
  }
  if (o.status === 'cancelled') return '';
  if (p.display && !choice.changing) return chosenHtml(o);
  return chooserHtml(o);
}

function statusPanelHtml(o) {
  if (o.payment.status === 'paid') {
    return `<section class="section" id="status-panel">
      <h2>Order status</h2>
      <p class="paid-line small" style="margin-top:0">Payment confirmed. Your order is now in the kitchen queue.</p>
      ${trackHtml(o)}
    </section>`;
  }
  return `<section class="section status-locked" id="status-panel">
    <h2>Order status</h2>
    <p class="muted" style="margin:0">Status pesanan akan tampil setelah pembayaran QR dikonfirmasi.</p>
  </section>`;
}

/** When the order was placed, e.g. "18 Nov, 19:42", in the phone's own time. */
function placedAt(o) {
  const d = new Date(o.createdAt);
  if (Number.isNaN(d.getTime())) return '';
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${day}, ${time}`;
}

function render(o) {
  order = o;
  const lines = o.items
    .map((i) => `<li><span>${i.qty}× ${esc(i.name)}</span><span>${rupiah(i.lineTotal)}</span></li>`)
    .join('');
  root.innerHTML = `
    ${ticketHtml(o)}
    ${statusPanelHtml(o)}
    ${paymentHtml(o)}
    <div class="receipt-wrap"><section class="receipt" aria-labelledby="receipt-title">
      <div class="r-head">
        <strong id="receipt-title">Kedai Seruput</strong>
        <span>Bukit Lama, Palembang</span>
        <span>Order ${esc(o.queueNumber)}, ${esc(placedAt(o))}</span>
      </div>
      <ul class="lines">${lines}<li><strong>Total</strong><span class="sum">${rupiah(o.total)}</span></li></ul>
      ${o.note ? `<p class="muted small" style="margin:8px 0 0">Notes: ${esc(o.note)}</p>` : ''}
      <p class="r-foot">Terima kasih, see you again!</p>
    </section></div>`;
  wasPaid = o.payment.status === 'paid';
}

async function load() {
  try {
    const o = await api(`/api/orders/${encodeURIComponent(id)}`);
    if (lastJson === '' && o.payment.status === 'paid') {
      location.replace(queueUrl(o.id));
      return;
    }
    errorEl.classList.add('hidden');
    const json = JSON.stringify(o);
    if (json !== lastJson) {
      lastJson = json;
      if (o.payment.status === 'paid') choice.changing = false;
      render(o);
    }
    if (o.status === 'completed' || o.status === 'cancelled') clearInterval(timer);
  } catch (err) {
    if (err.status === 404) {
      clearInterval(timer);
      root.innerHTML = '<p class="empty">We could not find this order. <a href="/">Back to the menu</a></p>';
    } else {
      showConnectionError(errorEl, err);
    }
  }
}

function show(o) {
  lastJson = JSON.stringify(o);
  render(o);
}

root.addEventListener('change', (e) => {
  const t = e.target;
  if (t.name === 'kind') {
    choice.kind = t.value;
    $('#digital').classList.toggle('hidden', choice.kind !== 'digital');
  } else if (t.name === 'method') {
    choice.method = t.value;
    $('#bank-field').classList.toggle('hidden', choice.method !== 'mbanking');
  } else if (t.id === 'bank') {
    choice.bank = t.value;
  }
  const pay = $('#pay');
  if (pay) pay.textContent = payLabel(order);
});

root.addEventListener('click', async (e) => {
  const t = e.target;
  if (t.id === 'change-method') {
    choice.changing = true;
    render(order);
  } else if (t.id === 'keep-method') {
    choice.changing = false;
    render(order);
  } else if (t.id === 'pay') {
    const method = choice.kind === 'cash' ? 'cash' : choice.method;
    t.disabled = true;
    t.textContent = method === 'cash' ? 'Saving…' : 'Preparing your payment…';
    try {
      const o = await api(`/api/orders/${encodeURIComponent(id)}/payment`, {
        method: 'POST',
        body: { method, bank: method === 'mbanking' ? choice.bank : undefined },
      });
      choice.changing = false;
      show(o);
    } catch (err) {
      $('#pay-error').textContent = err.status ? err.message : 'Cannot reach the cafe right now. Check your connection and try again.';
      t.disabled = false;
      t.textContent = payLabel(order);
    }
  } else if (t.id === 'simulate-pay') {
    t.disabled = true;
    t.textContent = 'Confirming…';
    try {
      show(await api(`/api/orders/${encodeURIComponent(id)}/pay`, { method: 'POST' }));
    } catch (err) {
      showConnectionError(errorEl, err);
      t.disabled = false;
      t.textContent = 'Simulate payment (demo)';
    }
  }
});

if (!id) {
  root.innerHTML = '<p class="empty">No order selected. <a href="/">Go to the menu</a> to place one.</p>';
} else {
  load();
  timer = setInterval(load, 4000);
}
