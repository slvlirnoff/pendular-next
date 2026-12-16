export const STRIPE_CONSOLE_JS = `
window.renderState = (s, box) => {
  const money = (a, cur) => (cur || 'chf').toUpperCase() + ' ' + (a / 100).toFixed(2);
  const ss = s.sessions.map((x) => '<tr><td class="mono">' + esc(x.id.slice(0, 18)) + '…</td><td>' + st(x.status) + ' ' + st(x.payment_status) + '</td><td class="tab">' + money(x.amount_total, x.currency) + '</td><td>' + esc(x.client_reference_id || '') + '</td><td>' + (x.intent ? st(x.intent.status) : '') + '</td></tr>' +
    (x.attempts.length ? '<tr><td></td><td colspan="4" class="subtle">' + x.attempts.map((a) => hms(a.at) + ' ' + esc(a.card.slice(-4)) + ' ' + esc(a.outcome)).join(' · ') + '</td></tr>' : '')).join('');
  const dd = s.deliveries.map((d) => '<tr><td class="tab">' + (d.attempts[0] ? hms(d.attempts[0].at) : '…') + '</td><td class="mono">' + esc(d.type) + '</td><td>' + (d.status ? st(d.status) : '<span class="st mute">' + (d.attempts.length ? 'no answer' : 'waiting') + '</span>') + ' ×' + d.attempts.length + '</td><td><button class="btn" data-ev="' + esc(d.eventId) + '">Resend</button></td></tr>' +
    '<tr><td></td><td colspan="3"><details><summary class="subtle">Stripe-Signature</summary><pre>' + esc(d.signature) + '</pre></details></td></tr>').join('');
  const rr = s.refunds.map((r) => '<tr><td class="mono">' + esc(r.id) + '</td><td class="tab">' + money(r.amount, r.currency) + '</td><td>' + st(r.status) + '</td><td class="mono">' + esc(r.payment_intent) + '</td></tr>').join('');
  box.innerHTML = '<h2>Checkout sessions</h2>' + (ss ? '<table><tr><th>Session</th><th>Status</th><th>Amount</th><th>Basket</th><th>Payment</th></tr>' + ss + '</table>' : '<p class="subtle">None yet.</p>') +
    '<h2 style="margin-top:16px">Webhook deliveries</h2><p class="subtle">To ' + esc(s.webhookUrl) + '</p>' + (dd ? '<table><tr><th>Time</th><th>Event</th><th>Plaza replied</th><th></th></tr>' + dd + '</table>' : '<p class="subtle">None yet.</p>') +
    '<h2 style="margin-top:16px">Refunds</h2>' + (rr ? '<table><tr><th>Refund</th><th>Amount</th><th>Status</th><th>Payment</th></tr>' + rr + '</table>' : '<p class="subtle">None yet.</p>');
  box.querySelectorAll('[data-ev]').forEach((b) => b.onclick = () => post('/console/webhooks/' + b.dataset.ev + '/resend'));
};
`;
