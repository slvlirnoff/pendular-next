/**
 * The provider's portal on its Perron (mybuxi): the operator's day (vans, runs, seats, riders, passes), a search over
 * the bookings sold through marketplaces, and cancellations of one rider, a whole booking, a van run or a van's day.
 * Plain HTML forms, no script. Every current booking shows with its riders and can be cancelled, the public demo
 * included (Cyprien 18.12).
 */
import type { Ticket } from '@pareto/schemas';

export type PortalTicket = Ticket & { rev: number };

/** mybuxi's dispatch (GET /x-operations on the mock): vans and runs. */
export interface OpsVan { id: string; name: string; plate: string; seats: number; depot: string }
export interface OpsRider { passengerId: string; fulfillmentId?: string; ticketStatus?: string; pass?: string; card?: string; cardNumber?: string }
export interface OpsRide {
  id: string; kind: 'held' | 'booked' | 'background'; seats: number; from: string; to: string; pickup: string; dropoff: string; windowStart: string; windowEnd: string;
  bookingId?: string; bookingCode?: string; bookingStatus?: string; status?: string; riders?: OpsRider[];
}
export interface OpsRun { id: string; vehicleId: string; start: string; end: string; seats: number; rides: OpsRide[] }

/** One rider as the portal shows them (a ticket record, with what the operator's own systems add). */
export interface PortalRider {
  fulfillmentId: string;
  bookingId: string;
  bookingCode?: string;
  name: string;
  /** Child, youth or adult on the day, from the birth date (the operator checks fares, not birthdays). */
  age?: string;
  swisspass?: string;
  /** The mybuxi pass or card the rider showed. */
  pass?: string;
  kind?: Ticket['kind'];
  status: Ticket['status'];
  cancelledBy?: Ticket['cancelledBy'];
  cancelReason?: Ticket['cancelReason'];
  from?: string;
  to?: string;
  departure?: string;
  window?: { start: string; end: string };
  van?: string;
  price?: number;
  purchaser?: string;
}

/** A ride on a run: a booking (with its riders when the portal may name them), or seats booked elsewhere. */
export interface BoardRide {
  ride: OpsRide;
  riders: PortalRider[];
  /** The Perron holds the booking's tickets (else only the seats show). */
  shown: boolean;
}
export interface BoardRun { run: OpsRun; rides: BoardRide[]; past: boolean; cancellable: boolean }
export interface BoardVan { van: OpsVan; runs: BoardRun[] }

export interface PortalQuery { q: string; day: string; from: string; to: string; status: string }

export interface PortalView {
  name: string;
  basket: string;
  day: string;
  today: string;
  query: PortalQuery;
  /** Rider search results (null: no search asked). */
  results: PortalRider[] | null;
  board: BoardVan[];
  opsError?: string;
  stats: { runs: number; riders: number; seatsBooked: number; seatsOffered: number; cancelled: number; vansOut: number };
  passes: PortalRider[];
  /** The last tickets the portal may show (no dispatch data: a ride the vans no longer carry, a pass). */
  recent: PortalRider[];
  flash?: string;
  error?: string;
  done?: string;
  /** The booking page this form sits on (cancelling comes back to it). */
  booking?: string;
}

/** One place a booking's tickets reach: the marketplace that sold it, a traveller's space and the wallets reading it, a ticket link. */
export interface Connection {
  kind: 'marketplace' | 'space' | 'link';
  title: string;
  lines: string[];
}
export interface BookingPageView {
  name: string;
  basket: string;
  day: string;
  id: string;
  code?: string;
  /** Not in the Perron's records (booked at the operator directly, or before the Perron started). */
  unknown?: boolean;
  summary?: string;
  purchaser?: string;
  ride?: { van?: string; window?: { start: string; end: string }; status?: string; from: string; to: string };
  riders: PortalRider[];
  connections: Connection[];
  flash?: string;
  error?: string;
  done?: string;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour12: false, ...o });
const hm = (iso?: string) => (iso ? fmt({ hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '');
const dayLabel = (iso?: string) => (iso ? fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso)) : '');
const chf = (rappen?: number) => (rappen === undefined ? '' : `CHF ${(rappen / 100).toFixed(2)}`);

export const REASON: Record<string, string> = {
  passenger_hotline_cancel: 'Rider cancelled by phone',
  service_disruption: 'Service disruption',
  vehicle_unavailable: 'No vehicle available',
  purchaser_request: 'Refunded by the purchaser',
};
const STATUS: Record<string, string> = { active: 'Active', cancelled: 'Cancelled', refunded: 'Refunded', used: 'Used' };
const CONFIRM: Record<'rider' | 'booking' | 'run' | 'van', string> = { rider: 'Cancel ticket', booking: 'Cancel all tickets', run: 'Cancel the run', van: 'Cancel its runs' };
const RIDE: Record<string, string> = { BOOKED: 'Booked', WINDOW_NARROWED: 'Window set', TIME_CONFIRMED: 'Time confirmed', VEHICLE_ON_ITS_WAY: 'Van on its way', PICKED_UP: 'On board', DROPPED_OFF: 'Dropped off', CANCELLED: 'Cancelled' };

function statusChip(r: PortalRider, operator: string): string {
  const label = r.status === 'cancelled' && r.cancelledBy === 'operator' ? `Cancelled by ${operator}` : (STATUS[r.status] ?? r.status);
  return `<span class="st st-${esc(r.status)}">${esc(label)}</span>`;
}

/** A small "Cancel…" disclosure with the reason and one button: rider, booking, run or van. */
function cancelForm(v: PortalView, scope: 'rider' | 'booking' | 'run' | 'van', id: string, label: string, def = 'passenger_hotline_cancel'): string {
  const back = new URLSearchParams(Object.entries({ ...v.query, day: v.day, booking: v.booking ?? '' }).filter(([, x]) => x)).toString();
  return `<details class="act"><summary>${esc(label)}</summary><form method="post" action="portal/cancel">
    <input type="hidden" name="scope" value="${scope}"><input type="hidden" name="id" value="${esc(id)}">
    <input type="hidden" name="basket" value="${esc(v.basket)}"><input type="hidden" name="back" value="${esc(back)}">
    <select name="reason" aria-label="Reason">${['passenger_hotline_cancel', 'service_disruption', 'vehicle_unavailable'].map((r) => `<option value="${r}"${r === def ? ' selected' : ''}>${REASON[r]}</option>`).join('')}</select>
    <button type="submit" class="danger">${esc(CONFIRM[scope])}</button>
  </form></details>`;
}

/** The booking's page (its riders and where its tickets go). */
const bookingHref = (v: { basket: string; day: string }, id: string, fid?: string) => `portal?${new URLSearchParams({ booking: id, ...(v.day ? { day: v.day } : {}), ...(v.basket ? { basket: v.basket } : {}) })}${fid ? `#${encodeURIComponent(fid)}` : ''}`;

function riderCells(v: PortalView, r: PortalRider, withRide: boolean): string {
  const ids = [r.swisspass ? `SwissPass ${esc(r.swisspass)}` : '', r.pass ? `Pass ${esc(r.pass)}` : ''].filter(Boolean).join(' · ');
  const ride = r.kind === 'pass' ? '<span class="muted">Pass</span>' : `${esc(r.from ?? '')} → ${esc(r.to ?? '')}<div class="muted">${esc(dayLabel(r.departure))}${r.window ? `, pick-up ${esc(hm(r.window.start))}–${esc(hm(r.window.end))}` : r.departure ? ` ${esc(hm(r.departure))}` : ''}${r.van ? ` · ${esc(r.van)}` : ''}</div>`;
  const act = r.status === 'active' && r.kind === 'ride' ? cancelForm(v, 'rider', r.fulfillmentId, 'Cancel rider') : r.cancelReason ? `<span class="muted">${esc(REASON[r.cancelReason] ?? r.cancelReason)}</span>` : '';
  return `<td id="${esc(r.fulfillmentId)}"><a href="${esc(bookingHref(v, r.bookingId, r.fulfillmentId))}"><b>${esc(r.name)}</b></a>${r.age ? ` <span class="muted">${esc(r.age)}</span>` : ''}${ids ? `<div class="muted tab">${ids}</div>` : ''}</td>
    ${withRide ? `<td>${ride}</td>
    <td class="tab"><a href="${esc(bookingHref(v, r.bookingId))}">${esc(r.bookingCode ?? r.bookingId)}</a>${r.purchaser && r.purchaser !== r.name ? `<div class="muted">by ${esc(r.purchaser)}</div>` : ''}</td>` : ''}
    <td class="tab">${esc(chf(r.price))}</td>
    <td>${statusChip(r, v.name)}</td>
    <td>${act}</td>`;
}

function runBlock(v: PortalView, br: BoardRun, van: OpsVan): string {
  const seats = br.run.seats;
  const pct = Math.min(100, Math.round((seats / van.seats) * 100));
  const routes = [...new Set(br.run.rides.map((r) => `${r.from} → ${r.to}`))];
  const rides = br.rides
    .map((x) => {
      const r = x.ride;
      const head = `<div class="ride-h"><span class="tab">${esc(hm(r.windowStart))}–${esc(hm(r.windowEnd))}</span> ${esc(r.from)} → ${esc(r.to)} <span class="muted">${r.seats} seat${r.seats === 1 ? '' : 's'}</span>${r.status ? ` <span class="st st-ride">${esc(RIDE[r.status] ?? r.status)}</span>` : ''}`;
      if (r.kind === 'background') return `<li>${head} <span class="muted">· booked by phone</span></div></li>`;
      if (r.kind === 'held') return `<li>${head} <span class="muted">· being booked</span></div></li>`;
      if (!x.shown) return `<li>${head} <span class="muted">· booking ${esc(r.bookingCode ?? r.bookingId ?? '')}</span></div></li>`;
      const active = x.riders.filter((p) => p.status === 'active' && p.kind === 'ride').length;
      const list = x.riders.length
        ? `<table class="riders"><colgroup><col><col style="width:90px"><col style="width:150px"><col style="width:230px"></colgroup>${x.riders.map((p) => `<tr${p.fulfillmentId === v.done ? ' class="done"' : ''}>${riderCells(v, p, false)}</tr>`).join('')}</table>`
        : `<div class="muted">${r.riders?.length ?? r.seats} rider${(r.riders?.length ?? r.seats) === 1 ? '' : 's'}, booked at ${esc(v.name)} directly</div>`;
      const buyer = x.riders.find((p) => p.purchaser)?.purchaser;
      return `<li>${head} <span class="tab muted">· booking <a href="${esc(bookingHref(v, r.bookingId ?? ''))}">${esc(r.bookingCode ?? r.bookingId ?? '')}</a>${buyer ? ` by ${esc(buyer)}` : ''}</span>${active > 1 && r.bookingId ? cancelForm(v, 'booking', r.bookingId, `Cancel booking (${active})`) : ''}</div>${list}</li>`;
    })
    .join('');
  // One booking alone on the run: its own buttons do the same, so no run button.
  const alone = br.rides.length === 1 && br.rides[0]!.ride.kind === 'booked' && br.rides[0]!.shown;
  const runCancel = br.past || alone
    ? ''
    : br.cancellable
      ? cancelForm(v, 'run', br.run.id, 'Cancel run', 'vehicle_unavailable')
      : '';
  return `<div class="run${br.past ? ' past' : ''}">
    <div class="run-h"><b class="tab" title="First pick-up to last drop-off">${esc(hm(br.run.start))}–${esc(hm(br.run.end))}</b>
      <span>${esc(routes.join(', '))}</span>
      <span class="meter" title="${seats} of ${van.seats} seats"><i style="width:${pct}%"></i></span><span class="tab">${seats}/${van.seats}</span>
      ${runCancel}</div>
    <ul>${rides}</ul></div>`;
}

/** Perron favicon (docs/brand/favicons/perron.svg). */
const FAVICON_LINK = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='11' fill='%231d4ed8'/%3E%3Cg transform='translate(24 24) scale(.8) translate(-24 -24)' fill='none' stroke-width='3.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M11.8 24h10.2' stroke='%23a9c1f5'/%3E%3Ccircle cx='7.5' cy='24' r='3.8' stroke='%23a9c1f5'/%3E%3Crect x='22' y='13' width='8' height='22' rx='3' stroke='%23ffffff'/%3E%3Cpath d='M30 24h11M36.5 19.5l4.5 4.5-4.5 4.5' stroke='%23ffffff'/%3E%3C/g%3E%3C/svg%3E">`;

/** The page's head and styles (board and booking pages). */
function shell(title: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
${FAVICON_LINK}
<style>
body{font:13px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;margin:0;color:#14171a;background:#f6f7f8}
header{background:#0f766e;color:#fff;padding:12px 20px;display:flex;gap:12px;align-items:baseline;flex-wrap:wrap}
header b{font-size:18px}header span{opacity:.85;font-size:12px}
main{max-width:1100px;margin:16px auto;padding:0 16px}
h2{font-size:15px;margin:0 0 8px}
.card{background:#fff;border:1px solid #dfe3e6;border-radius:8px;padding:12px 16px;margin-bottom:12px}
.tiles{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}.tile{background:#fff;border:1px solid #dfe3e6;border-radius:8px;padding:8px 12px;min-width:120px}
.tile b{display:block;font-size:20px}.tile span{color:#5b6670;font-size:12px}
table{width:100%;border-collapse:collapse}th,td{padding:6px;border-top:1px solid #eef0f2;text-align:left;vertical-align:top}
th{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#5b6670;border-top:0}
.muted{color:#5b6670;font-size:12px}.tab{font-variant-numeric:tabular-nums;white-space:nowrap}
.st{display:inline-block;border-radius:999px;padding:1px 8px;font-size:12px;background:#e6f4f2;color:#0f766e;white-space:nowrap}
.st-cancelled,.st-refunded{background:#fdecea;color:#a12a1d}.st-used{background:#eef0f2;color:#5b6670}.st-ride{background:#eef2fb;color:#2b4a8a}
form.search{display:flex;gap:8px;flex-wrap:wrap;align-items:end}form.search label{display:flex;flex-direction:column;gap:2px;font-size:11px;color:#5b6670}
input,select,button{font:inherit;height:30px;border:1px solid #c7cdd2;border-radius:6px;background:#fff;padding:0 8px;box-sizing:border-box}
input[name=q]{min-width:280px}button{cursor:pointer}button.primary{background:#0f766e;border-color:#0f766e;color:#fff}button.danger{border-color:#a12a1d;background:#a12a1d;color:#fff}button.danger-o{border-color:#a12a1d;color:#a12a1d}
details.act{display:inline-block}details.act summary{cursor:pointer;list-style:none;white-space:nowrap;display:inline-flex;align-items:center;height:26px;padding:0 10px;border:1px solid #c7cdd2;border-radius:6px;background:#fff;color:#14171a;font-size:12px}
details.act summary:hover{border-color:#0f766e;color:#0f766e}details.act[open] summary{background:#eef0f2}
details.act summary::-webkit-details-marker{display:none}details.act[open] summary{margin-bottom:4px}details.act form{display:flex;gap:6px;flex-wrap:wrap}
.pill{display:inline-block;padding:3px 10px;border:1px solid #c7cdd2;border-radius:999px;color:#14171a;text-decoration:none;font-size:12px}.pill.on{background:#0f766e;border-color:#0f766e;color:#fff}
.van{border-top:1px solid #eef0f2;padding:10px 0}.van:first-of-type{border-top:0}.van-h{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;margin-bottom:6px}.grow{flex:1}
.run{border:1px solid #eef0f2;border-radius:6px;padding:8px 10px;margin:6px 0}.run.past{opacity:.55}
.run-h{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.run ul{margin:6px 0 0;padding:0 0 0 14px}.run li{margin:4px 0}
.ride-h{display:flex;gap:6px;align-items:baseline;flex-wrap:wrap}
.meter{display:inline-block;width:70px;height:6px;border-radius:3px;background:#eef0f2;overflow:hidden}.meter i{display:block;height:100%;background:#0f766e}
table.riders{table-layout:fixed;max-width:760px}table.riders td{border-top:0;padding:2px 6px}tr.done td{background:#fff8e6}
.err{color:#a12a1d}.ok{color:#0f766e}
a{color:#0f766e}.conn{border-top:1px solid #eef0f2;padding:8px 0}.conn:first-of-type{border-top:0}.conn ul{margin:4px 0 0;padding-left:18px}.kind{display:inline-block;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#5b6670;min-width:110px}
</style></head><body>`;
}

export function portalPage(v: PortalView): string {
  const tile = (n: string | number, label: string) => `<div class="tile"><b class="tab">${esc(n)}</b><span>${esc(label)}</span></div>`;
  const q = v.query;
  const searching = v.results !== null;
  const nav = (day: string, label: string) => `<a class="pill${v.day === day ? ' on' : ''}" href="portal?${esc(new URLSearchParams({ ...(v.basket ? { basket: v.basket } : {}), day }).toString())}">${esc(label)}</a>`;
  const tomorrow = new Date(Date.parse(`${v.today}T12:00:00Z`) + 86400_000).toISOString().slice(0, 10);
  const board = v.board
    .map((b) => {
      const live = b.runs.filter((r) => !r.past);
      const vanCancel = live.length && live.every((r) => r.cancellable) ? cancelForm(v, 'van', b.van.id, `Out of service (${live.length} run${live.length > 1 ? 's' : ''})`, 'vehicle_unavailable') : '';
      return `<section class="van"><div class="van-h"><b>${esc(b.van.name)}</b><span class="muted tab">${esc(b.van.plate)} · ${b.van.seats} seats · depot ${esc(b.van.depot)}</span><span class="grow"></span>${vanCancel}</div>
        ${b.runs.length ? b.runs.map((r) => runBlock(v, r, b.van)).join('') : '<p class="muted">No runs.</p>'}</section>`;
    })
    .join('');
  const results = searching
    ? v.results!.length
      ? `<table><tr><th>Rider</th><th>Ride</th><th>Booking</th><th>Fare</th><th>Status</th><th></th></tr>${v.results!.map((r) => `<tr${r.fulfillmentId === v.done ? ' class="done"' : ''}>${riderCells(v, r, true)}</tr>`).join('')}</table>`
      : '<p class="muted">No booking matches.</p>'
    : '';
  const passes = v.passes.length
    ? `<table><tr><th>Holder</th><th>Pass</th><th>Booking</th><th>Price</th><th>Status</th></tr>${v.passes.map((p) => `<tr><td>${esc(p.name)}</td><td class="tab">${esc(p.pass ?? '')}</td><td class="tab">${esc(p.bookingCode ?? p.bookingId)}</td><td class="tab">${esc(chf(p.price))}</td><td>${statusChip(p, v.name)}</td></tr>`).join('')}</table>`
    : '<p class="muted">No passes sold through marketplaces yet.</p>';
  const recent = v.recent.length
    ? `<div class="card"><h2>Other days and cancelled</h2><table><tr><th>Rider</th><th>Ride</th><th>Booking</th><th>Fare</th><th>Status</th><th></th></tr>${v.recent.map((r) => `<tr${r.fulfillmentId === v.done ? ' class="done"' : ''}>${riderCells(v, r, true)}</tr>`).join('')}</table></div>`
    : '';
  return `${shell(`${v.name} portal (Perron, demo)`)}
<header><b>${esc(v.name)} portal</b><span>Perron, demo: the operator's view of its vans and of the tickets sold through marketplaces</span></header>
<main>
${v.error ? `<div class="card err">${esc(v.error)}</div>` : ''}
${v.flash ? `<div class="card ok">${esc(v.flash)}</div>` : ''}
<div class="tiles">
  ${tile(v.stats.runs, `Runs ${v.day === v.today ? 'today' : dayLabel(`${v.day}T12:00:00Z`)}`)}
  ${tile(v.stats.riders, 'Riders on board or booked')}
  ${tile(`${v.stats.seatsBooked}/${v.stats.seatsOffered}`, 'Seats booked / offered on runs')}
  ${tile(v.stats.cancelled, 'Tickets cancelled')}
  ${tile(v.board.length - v.stats.vansOut, `Vans with runs (of ${v.board.length})`)}
</div>
<div class="card">
<h2>Search bookings</h2>
<form class="search" method="get" action="portal">
  ${v.basket ? `<input type="hidden" name="basket" value="${esc(v.basket)}">` : ''}
  <label>Name, SwissPass, booking, pass or place<input name="q" value="${esc(q.q)}" placeholder="e.g. Muster, 508-000-000, Realp"></label>
  <label>Day<input type="date" name="day" value="${esc(v.day)}"></label>
  <label>From<input type="time" name="from" value="${esc(q.from)}"></label>
  <label>To<input type="time" name="to" value="${esc(q.to)}"></label>
  <label>Status<select name="status">${[['', 'Any'], ['active', 'Active'], ['cancelled', 'Cancelled or refunded']].map(([k, l]) => `<option value="${k}"${q.status === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
  <button class="primary" type="submit">Search</button>
  ${searching ? `<a class="muted" href="portal?${esc(new URLSearchParams({ ...(v.basket ? { basket: v.basket } : {}), day: v.day }).toString())}">Clear</a>` : ''}
</form>
${searching ? `<div style="margin-top:8px">${results}</div>` : `<p class="muted">Searches every ticket sold through marketplaces. Words search every day; a time limits it to the pick-ups of the day shown.</p>`}
</div>
<div class="card">
<div class="van-h"><h2>Vans</h2>${nav(v.today, 'Today')}${nav(tomorrow, 'Tomorrow')}<span class="grow"></span><span class="muted">${esc(dayLabel(`${v.day}T12:00:00Z`))}</span></div>
${v.opsError ? `<p class="err">${esc(v.opsError)}</p>` : board}
<p class="muted">A cancellation goes through ${esc(v.name)}'s own system: each rider's ticket shows as cancelled wherever it is kept, and the marketplace that sold it owes the purchaser the fare.</p>
</div>
${recent}
<div class="card">
<h2>Passes</h2>
${passes}
<p class="muted">A pass ${esc(v.name)} withdraws stays on record as cancelled; the wallets it is linked to show that at once.</p>
<form method="post" action="portal/passes/cancel" class="search">
  <input type="hidden" name="basket" value="${esc(v.basket)}">
  <input name="number" placeholder="Pass number" aria-label="Pass number">
  <button type="submit" class="danger-o">Cancel this pass</button>
</form>
</div>
</main></body></html>`;
}

/** One booking: its riders (with the cancel actions) and every place its tickets reach. */
export function bookingPage(b: BookingPageView): string {
  const v: PortalView = { name: b.name, basket: b.basket, day: b.day, today: b.day, query: { q: '', day: '', from: '', to: '', status: '' }, results: null, board: [], stats: { runs: 0, riders: 0, seatsBooked: 0, seatsOffered: 0, cancelled: 0, vansOut: 0 }, passes: [], recent: [], booking: b.id, ...(b.done ? { done: b.done } : {}) };
  const active = b.riders.filter((r) => r.status === 'active' && r.kind === 'ride').length;
  const ride = b.ride
    ? `<p>${esc(b.ride.from)} → ${esc(b.ride.to)}${b.ride.window ? ` · pick-up <span class="tab">${esc(dayLabel(b.ride.window.start))} ${esc(hm(b.ride.window.start))}–${esc(hm(b.ride.window.end))}</span>` : ''}${b.ride.van ? ` · ${esc(b.ride.van)}` : ''}${b.ride.status ? ` <span class="st st-ride">${esc(RIDE[b.ride.status] ?? b.ride.status)}</span>` : ''}</p>`
    : b.summary ? `<p>${esc(b.summary)}</p>` : '';
  const riders = b.riders.length
    ? `<table><tr><th>Rider</th><th>Fare</th><th>Status</th><th></th></tr>${b.riders.map((r) => `<tr${r.fulfillmentId === b.done ? ' class="done"' : ''}>${riderCells(v, r, false)}</tr>`).join('')}</table>`
    : '<p class="muted">No tickets on record.</p>';
  const conns = b.connections.length
    ? b.connections.map((c) => `<div class="conn"><span class="kind">${esc({ marketplace: 'Marketplace', space: 'Traveller space', link: 'Ticket link' }[c.kind])}</span> <b>${esc(c.title)}</b>${c.lines.length ? `<ul>${c.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}</div>`).join('')
    : '<p class="muted">Nothing outside the operator: no marketplace, wallet or link knows of this booking.</p>';
  const back = `portal?${new URLSearchParams({ ...(b.day ? { day: b.day } : {}), ...(b.basket ? { basket: b.basket } : {}) })}`;
  return `${shell(`Booking ${b.code ?? b.id} · ${b.name} portal`)}
<header><b>${esc(b.name)} portal</b><span>Perron, demo: the operator's view of its vans and of the tickets sold through marketplaces</span></header>
<main>
<p><a href="${esc(back)}">← Vans and bookings</a></p>
${b.error ? `<div class="card err">${esc(b.error)}</div>` : ''}
${b.flash ? `<div class="card ok">${esc(b.flash)}</div>` : ''}
<div class="card">
<div class="van-h"><h2>Booking <span class="tab">${esc(b.code ?? b.id)}</span></h2>${b.purchaser ? `<span class="muted">by ${esc(b.purchaser)}</span>` : ''}<span class="grow"></span>${active > 1 ? cancelForm(v, 'booking', b.id, `Cancel booking (${active})`) : ''}</div>
${ride}
${b.unknown ? `<p class="muted">The Perron holds no tickets for this booking: it was booked at ${esc(b.name)} directly, or before the Perron last started.</p>` : riders}
</div>
<div class="card">
<h2>Connected spaces</h2>
${conns}
<p class="muted">A change ${esc(b.name)} makes (a cancellation, the pick-up time) is kept here first; the marketplace hears it by its webhook and reads the tickets again, each wallet connected to a traveller's space is nudged and reads that space.</p>
</div>
</main></body></html>`;
}
