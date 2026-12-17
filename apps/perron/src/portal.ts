/** The provider's portal on its Perron (mybuxi): the tickets sold through marketplaces, and cancel one rider. */
import type { Ticket } from '@pareto/schemas';

export type PortalTicket = Ticket & { rev: number };

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const when = (iso?: string) =>
  iso ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)) : '';
const REASON: Record<string, string> = {
  passenger_hotline_cancel: 'Rider cancelled by phone',
  service_disruption: 'Service disruption',
  vehicle_unavailable: 'No vehicle available',
  purchaser_request: 'Refunded by the purchaser',
};
const STATUS: Record<string, string> = { active: 'Active', cancelled: 'Cancelled', refunded: 'Refunded', used: 'Used' };

export function portalPage(o: { name: string; tickets: PortalTicket[]; basket: string; needBasket: boolean; done: string; error?: string; passDone?: string }): string {
  const rows = o.tickets
    .map((t) => {
      const leg = t.legs?.[0];
      const who = `${t.passenger.firstName ?? ''} ${t.passenger.lastName ?? ''}`.trim() || t.passenger.ref || '';
      const status = t.status === 'cancelled' && t.cancelledBy === 'operator' ? `Cancelled by ${o.name}` : (STATUS[t.status] ?? t.status);
      const act =
        t.status === 'active' && t.kind === 'ride'
          ? `<form method="post" action="portal/tickets/${encodeURIComponent(t.fulfillmentId)}/cancel" class="cancel">
              <input type="hidden" name="basket" value="${esc(o.basket)}">
              <select name="reason" aria-label="Reason">
                <option value="passenger_hotline_cancel">${REASON.passenger_hotline_cancel}</option>
                <option value="service_disruption">${REASON.service_disruption}</option>
                <option value="vehicle_unavailable">${REASON.vehicle_unavailable}</option>
              </select>
              <button type="submit">Cancel this rider</button>
            </form>`
          : t.cancelReason
            ? `<span class="muted">${esc(REASON[t.cancelReason] ?? t.cancelReason)}</span>`
            : '';
      return `<tr${t.fulfillmentId === o.done ? ' class="done"' : ''}>
        <td>${esc(who)}</td>
        <td>${esc(leg ? `${leg.from} → ${leg.to}` : t.summary)}<div class="muted">${esc(when(leg?.departure ?? t.validFrom))}</div></td>
        <td class="tab">${esc(t.bookingCode ?? t.bookingId)}</td>
        <td><span class="st st-${esc(t.status)}">${esc(status)}</span></td>
        <td>${act}</td>
      </tr>`;
    })
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.name)} portal (Perron, demo)</title>
<style>
body{font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;margin:0;color:#14171a;background:#f6f7f8}
header{background:#0f766e;color:#fff;padding:14px 20px;display:flex;gap:12px;align-items:baseline;flex-wrap:wrap}
header b{font-size:18px}header span{opacity:.85;font-size:12px}
main{max-width:980px;margin:16px auto;padding:0 16px}
.card{background:#fff;border:1px solid #dfe3e6;border-radius:8px;padding:12px 16px;margin-bottom:12px}
table{width:100%;border-collapse:collapse}th,td{padding:8px 6px;border-top:1px solid #eef0f2;text-align:left;vertical-align:top}
th{font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#5b6670;border-top:0}
.muted{color:#5b6670;font-size:12px}.tab{font-variant-numeric:tabular-nums;white-space:nowrap}
.st{display:inline-block;border-radius:999px;padding:1px 8px;font-size:12px;background:#e6f4f2;color:#0f766e}
.st-cancelled,.st-refunded{background:#fdecea;color:#a12a1d}
.cancel{display:flex;gap:6px;flex-wrap:wrap}select,button{font:inherit;height:30px;border:1px solid #c7cdd2;border-radius:6px;background:#fff;padding:0 8px}
button{border-color:#a12a1d;color:#a12a1d}tr.done td{background:#fff8e6}
.err{color:#a12a1d}
</style></head><body>
<header><b>${esc(o.name)} portal</b><span>Perron, demo: the operator's view of tickets sold through marketplaces</span></header>
<main>
<div class="card muted">A cancellation goes through ${esc(o.name)}'s own system. The rider's ticket shows as cancelled wherever it is kept, and the marketplace that sold it owes the purchaser the fare.</div>
${o.error ? `<div class="card err">${esc(o.error)}</div>` : ''}
<div class="card">
${o.needBasket ? '<p class="muted">Open this page from the Plaza demo page to see the tickets of your basket.</p>' : rows ? `<table><tr><th>Rider</th><th>Ride</th><th>Booking</th><th>Status</th><th></th></tr>${rows}</table>` : '<p class="muted">No tickets yet.</p>'}
</div>
<div class="card">
<b>Passes</b>
<p class="muted">A pass ${esc(o.name)} withdraws stays on record as cancelled; the wallets it is linked to show that at once.</p>
${o.passDone ? `<p>Pass ${esc(o.passDone)} cancelled.</p>` : ''}
<form method="post" action="portal/passes/cancel" class="cancel">
  <input type="hidden" name="basket" value="${esc(o.basket)}">
  <input name="number" placeholder="Pass number" aria-label="Pass number" style="font:inherit;height:30px;border:1px solid #c7cdd2;border-radius:6px;padding:0 8px">
  <button type="submit">Cancel this pass</button>
</form>
</div>
</main></body></html>`;
}
