export const SMAPI_CONSOLE_JS = `
window.renderState = (s, box) => {
  const bk = s.bookings.map((b) => '<tr><td class="mono">' + esc(b.id) + '</td><td>' + esc(b.label) + '</td><td>' + st(b.status) + '</td><td class="tab">' + chf(b.price) + '</td><td>' + esc(b.basketId || '') + '</td></tr>' +
    '<tr><td></td><td colspan="4"><div class="subtle">' + (b.purchaser ? 'Booked by ' + esc(b.purchaser) + ' · ' : '') + b.passengers.map((p) => esc(p.name) + (p.dateOfBirth ? ' ' + esc(p.dateOfBirth.slice(0, 4)) : '') + (p.cards.length ? ' (' + esc(p.cards.join(', ')) + ')' : '') + ' ' + chf(p.price)).join(', ') + (b.status === 'PREBOOKED' ? ' · held until ' + hm(b.holdUntil) : '') + '</div>' +
    (b.tickets.length ? '<div>' + b.tickets.map((t) => '<a href="' + esc(t.pdf) + '" target="_blank">Ticket PDF</a> · <a href="' + esc(t.png) + '" target="_blank">QR code</a> ' + st(t.status)).join('<br>') + '</div>' : '') +
    '<div class="subtle">' + b.history.map((h) => hm(h.at) + ' ' + esc(h.note)).join(' → ') + '</div></td></tr>').join('');
  const of = s.offers.map((o) => '<tr><td class="tab">' + day(o.dep) + '</td><td>' + esc(o.summary) + '</td><td class="tab">' + chf(o.price) + '</td><td>' + (o.usedBy ? st('BOOKED') : '<span class="st mute">open</span>') + '</td></tr>').join('');
  box.innerHTML = '<h2>Bookings</h2><p class="subtle">PREBOOKED → FULFILLED (confirmed, tickets issued) → REFUNDED; a hold runs 15 minutes.</p>' + (bk ? '<table><tr><th>Booking</th><th>Trip</th><th>Status</th><th>Price</th><th>Basket</th></tr>' + bk + '</table>' : '<p class="subtle">None yet.</p>') +
    '<h2 style="margin-top:16px">Offers returned</h2>' + (of ? '<table><tr><th>Departure</th><th>Offer</th><th>Price</th><th></th></tr>' + of + '</table>' : '<p class="subtle">None yet.</p>');
};
`;
