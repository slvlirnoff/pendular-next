/** The mybuxi console: zone map with vans and rides, each van's day, searches with proposed times, ride steps. */
export const ONDEMAND_CONSOLE_JS = `
const MAP_STYLE = document.createElement('style');
MAP_STYLE.textContent = '.map{width:100%;height:auto;background:#f7f7f5;border:1px solid var(--border);border-radius:8px}.lane{display:grid;grid-template-columns:70px minmax(0,1fr);gap:8px;align-items:center;margin:4px 0}.bar{position:relative;height:22px;background:var(--bg-alt);border-radius:4px}.bar span{position:absolute;top:2px;height:18px;border-radius:3px;background:#7ca3d6;font:600 10px/18px var(--font-sans);color:#fff;overflow:hidden;white-space:nowrap;padding:0 3px}.bar span.booked{background:var(--od)}.bar span.held{background:#e6f4f2;color:var(--od);border:1px dashed var(--od)}';
document.head.append(MAP_STYLE);
function mapSvg(s, focus) {
  // mybuxi's fare zones (summer zones paler); the old feed outline only if the state has none.
  const rings = s.fareZones && s.fareZones.length ? s.fareZones : [{ polygon: s.zone.polygon }];
  const pts = rings.flatMap((z) => z.polygon);
  const lons = pts.map((p) => p[0]), lats = pts.map((p) => p[1]);
  const x0 = Math.min(...lons), x1 = Math.max(...lons), y0 = Math.min(...lats), y1 = Math.max(...lats);
  const W = 560, H = Math.round(W * ((y1 - y0) * 111) / ((x1 - x0) * 76));
  const X = (lon) => ((lon - x0) / (x1 - x0) * (W - 20) + 10).toFixed(1), Y = (lat) => ((y1 - lat) / (y1 - y0) * (H - 20) + 10).toFixed(1);
  let g = rings.map((z) => '<polygon points="' + z.polygon.map((p) => X(p[0]) + ',' + Y(p[1])).join(' ') + '" fill="' + (z.summer ? '#f3faf8' : '#e6f4f2') + '" stroke="#0f766e" stroke-width="1.2"' + (z.summer ? ' stroke-dasharray="3 2"' : '') + '><title>' + esc(z.name || '') + '</title></polygon>').join('');
  for (const r of s.rides.filter((r) => Date.parse(r.dropoff) > Date.now())) {
    const mine = focus && r.bookingId === focus;
    g += '<line x1="' + X(r.fromPt[1]) + '" y1="' + Y(r.fromPt[0]) + '" x2="' + X(r.toPt[1]) + '" y2="' + Y(r.toPt[0]) + '" stroke="' + (mine ? '#1d4ed8' : r.kind === 'background' ? '#9da5a9' : '#0f766e') + '" stroke-width="' + (mine ? 3 : 1.5) + '" stroke-dasharray="' + (r.kind === 'held' ? '4 3' : '') + '"/>';
  }
  for (const st of s.stops) g += '<circle cx="' + X(st.lon) + '" cy="' + Y(st.lat) + '" r="4" fill="#71869a"/><text x="' + (Number(X(st.lon)) + 6) + '" y="' + (Number(Y(st.lat)) + 4) + '" font-size="11" fill="#38434d" font-family="Inter,sans-serif">' + esc(st.name.replace(', Bahnhof', '')) + '</text>';
  for (const v of s.vehicles) g += '<g><rect x="' + (Number(X(v.lon)) - 9) + '" y="' + (Number(Y(v.lat)) - 18) + '" width="18" height="12" rx="3" fill="#0f766e"/><text x="' + X(v.lon) + '" y="' + (Number(Y(v.lat)) - 9) + '" font-size="8" fill="#fff" text-anchor="middle" font-family="Inter,sans-serif">' + esc(v.name.replace('Bus ', 'B')) + '</text></g>';
  return '<svg class="map" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Map of the mybuxi Gotthard zone with vans and rides">' + g + '</svg>';
}
function lanes(s) {
  const day0 = new Date(); day0.setMinutes(0, 0, 0);
  const span = 24 * 3600e3, t0 = day0.getTime();
  const pct = (iso) => Math.max(0, Math.min(100, (Date.parse(iso) - t0) / span * 100));
  return s.vehicles.map((v) => '<div class="lane"><span class="subtle">' + esc(v.name) + '</span><div class="bar">' +
    s.rides.filter((r) => r.vehicleId === v.id && Date.parse(r.dropoff) > t0 && Date.parse(r.pickup) < t0 + span).map((r) => '<span class="' + esc(r.kind) + '" style="left:' + pct(r.pickup) + '%;width:' + Math.max(1.2, pct(r.dropoff) - pct(r.pickup)) + '%" title="' + esc(hm(r.pickup) + ' ' + r.from + ' → ' + r.to + ', ' + r.seats + ' seat(s)') + '">' + r.seats + '</span>').join('') +
    '</div></div>').join('') + '<div class="subtle">Next 24 hours from ' + hm(day0.toISOString()) + ' · teal = Plaza booking, dashed = held, blue-grey = other riders</div>';
}
window.renderState = (s, box) => {
  const focus = s.bookings[0] && s.bookings[0].id;
  const bk = s.bookings.map((b) => '<div class="card" style="margin-top:8px"><div class="row" style="justify-content:space-between"><b>' + esc(b.label) + '</b>' + st(b.status) + '</div>' +
    '<div class="subtle">' + esc(b.code) + ' · ' + chf(b.price) + ' · ' + b.passengers.map((p) => esc(p.name) + ' ' + chf(p.price)).join(', ') + (b.basketId ? ' · basket ' + esc(b.basketId) : '') + '</div>' +
    '<div style="margin:6px 0">' + ['BOOKED','WINDOW_NARROWED','TIME_CONFIRMED','VEHICLE_ON_ITS_WAY','PICKED_UP','DROPPED_OFF'].map((k) => '<span class="st ' + (b.ride.status === k ? 'warn' : b.steps.some((x) => x.status === k) ? '' : 'mute') + '">' + k.replace(/_/g, ' ') + '</span>').join(' ') + '</div>' +
    '<div class="subtle">' + b.steps.map((x) => hm(x.at) + ' ' + esc(x.note)).join('<br>') + '</div>' +
    (b.status === 'FULFILLED' && b.ride.status !== 'DROPPED_OFF' ? '<div class="row" style="margin-top:8px"><button class="btn primary" data-play="' + esc(b.id) + '">Play the ride</button><button class="btn" data-step="' + esc(b.id) + '">Next step</button></div>' : '') +
    (b.tickets.length ? '<div style="margin-top:6px">' + b.tickets.map((t) => '<div class="row" style="gap:8px;margin:2px 0"><span>' + esc(t.passenger || '') + '</span>' + st(t.status) + ' <a href="' + esc(t.pdf) + '" target="_blank">Ticket PDF</a>' +
      (t.cancellation ? ' <span class="subtle">cancelled by mybuxi: ' + esc((t.cancellation.reason || 'withdrawn').replace(/_/g, ' ')) + '</span>' : '') +
      (t.status === 'FULFILLED' ? ' <button class="btn" data-cancel="' + esc(b.id) + '/' + esc(t.id) + '" title="As the hotline would: this rider does not travel, the others still ride">Cancel for this rider</button>' : '') + '</div>').join('') + '</div>' : '') + '</div>').join('');
  const se = s.searches.slice(0, 12).map((x) => '<tr><td class="tab">' + hms(x.at) + '</td><td>' + esc(x.from) + ' → ' + esc(x.to) + '</td><td class="tab">' + hm(x.asked) + '</td><td class="tab">' + (x.proposed.map(hm).join(', ') || '–') + '</td><td>' + esc(x.note) + '</td></tr>').join('');
  box.innerHTML = '<h2>mybuxi Gotthard · dispatcher</h2><p class="subtle">' + s.vehicles.length + ' vans, 7 seats each · pickup window ±' + s.windowMinutes + ' min · ' + s.zone.hours.map((h) => h.days + ' ' + h.from + '–' + h.to).join(', ') + '</p>' + mapSvg(s, focus) +
    '<h2 style="margin-top:16px">Vans today</h2>' + lanes(s) +
    '<h2 style="margin-top:16px">Rides booked through Plaza</h2>' + (bk || '<p class="subtle">None yet.</p>') +
    '<h2 style="margin-top:16px">Searches and proposed times</h2>' + (se ? '<table><tr><th>Time</th><th>Ride</th><th>Asked</th><th>Proposed</th><th></th></tr>' + se + '</table>' : '<p class="subtle">None yet.</p>') +
    '<p class="subtle">Webhooks go to ' + esc(s.webhookUrl) + '</p>';
  box.querySelectorAll('[data-play]').forEach((b) => b.onclick = () => post('/console/rides/' + b.dataset.play + '/play'));
  box.querySelectorAll('[data-step]').forEach((b) => b.onclick = () => post('/console/rides/' + b.dataset.step + '/advance'));
  box.querySelectorAll('[data-cancel]').forEach((b) => b.onclick = () => { const [bk, ff] = b.dataset.cancel.split('/'); post('/console/bookings/' + bk + '/fulfillments/' + ff + '/cancel', { reason: 'passenger_hotline_cancel' }); });
};
`;
