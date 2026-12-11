/**
 * Dashboard (A1, Cyprien 10 Dec): every kind of work the signed-in desk user acts on, as rows of one
 * list. Requests that need a check, address changes, calls to return, messages, dates due, pool
 * vehicle work and trips or claims outside the policy. The dashboard's chips and the menu badges
 * both count these rows, so a number is the same wherever it shows.
 *
 * Which kinds a user gets follows the role: the inbox area brings the parking work, writing the
 * fleet brings the pool vehicles, writing travel (HR) brings trips and claims.
 */
import type { AddressChangeRequest, Contact, InboxGroup } from '@pareto/parking';
import type { AddressCheckItem, InboxSiteLine } from '@pareto/parking/contract';
import type { ClaimRowDesk, DamageRowDesk, DeskArea, DueItem, FleetCalendar, Inbox, InboxIncident, InboxItem, ThreadSummary, TravelInbox, TripRowDesk } from '@pareto/parking/contract';

/** The filter chips, in their order on screen. Request groups first, then the other kinds. */
export type TodoChip = InboxGroup | 'calls' | 'messages' | 'dates' | 'incidents' | 'fleet' | 'travel';
export const TODO_CHIPS: TodoChip[] = ['toDecide', 'proofs', 'spotCheck', 'appeals', 'carpoolPartner', 'quota', 'address', 'calls', 'messages', 'dates', 'incidents', 'fleet', 'travel'];

type FleetItem = NonNullable<FleetCalendar['tiles']['needsYou']['items']>[number];

export type TodoRow = { key: string; chips: TodoChip[]; due: string | null; siteId: string | null; personId: string | null } & (
  | { kind: 'request'; item: InboxItem }
  | { kind: 'addressChange'; change: AddressChangeRequest }
  | { kind: 'addressCheck'; check: AddressCheckItem }
  | { kind: 'call'; contact: Contact }
  | { kind: 'thread'; thread: ThreadSummary }
  | { kind: 'date'; due_: DueItem }
  | { kind: 'fleet'; fleet: FleetItem; damage?: DamageRowDesk }
  | { kind: 'trip'; trip: TripRowDesk }
  | { kind: 'claim'; claim: ClaimRowDesk; closesOn: string | null }
  | { kind: 'incident'; incident: InboxIncident }
  | { kind: 'round'; line: InboxSiteLine }
);

export interface TodoInput {
  /** GET /api/desk/inbox, when the role sees the inbox. */
  inbox?: Inbox | null;
  /** Pending address changes (GET /api/desk/address-changes?status=pending), with the inbox. */
  addressChanges?: AddressChangeRequest[] | null;
  /** GET /api/fleet/calendar, when the role changes the fleet. */
  fleet?: FleetCalendar | null;
  /** GET /api/travel/inbox, when the role decides trips and claims. */
  travel?: TravelInbox | null;
  /** Open damage reports (from the travel inbox, when the role reads it), for the fleet rows' detail. */
  damage?: DamageRowDesk[] | null;
  /** 11 Dec: addresses to check (GET /api/desk/address-checks): statements and doubtful homes a request depends on. */
  addressChecks?: AddressCheckItem[] | null;
  /** Site of an employee, for rows that do not carry one. */
  siteOf?: (employeeId: string) => string | null;
}

/** What the role brings to the list: parking work, pool vehicles, trips and claims. */
export function todoSources(access: { see: readonly DeskArea[]; write: readonly DeskArea[] } | null): { parking: boolean; fleet: boolean; travel: boolean } {
  if (!access) return { parking: false, fleet: false, travel: false };
  return { parking: access.see.includes('inbox'), fleet: access.write.includes('fleet'), travel: access.write.includes('travel') };
}

const isMessage = (i: InboxItem) => (i.unread ?? 0) > 0 || i.waitingOn === 'desk';

/** Every row to act on now (requests waiting on the employee stay out: they are in Waiting on employee). */
export function todoRows(x: TodoInput): TodoRow[] {
  const site = (id: string | null | undefined) => (id && x.siteOf ? x.siteOf(id) : null);
  const out: TodoRow[] = [];
  const inbox = x.inbox;
  // A request held only by its address is the person's address check, not a second row.
  const checked = new Set((x.addressChecks ?? []).map((c) => c.employeeId));
  if (inbox) {
    for (const i of inbox.items) {
      if (i.waitingOn === 'employee') continue;
      if (checked.has(i.employee.id) && i.reasons.length > 0 && i.reasons.every((r) => r === 'addressFailed') && !isMessage(i)) continue;
      const chips: TodoChip[] = [...i.groups];
      if (isMessage(i)) chips.push('messages');
      out.push({ key: `r:${i.requestId}`, kind: 'request', item: i, chips, due: i.dueOn ?? null, siteId: i.employee.siteId, personId: i.employee.id });
    }
    for (const c of inbox.followUps ?? []) out.push({ key: `c:${c.id}`, kind: 'call', contact: c, chips: ['calls'], due: c.followUp?.on ?? null, siteId: site(c.employeeId), personId: c.employeeId });
    for (const t of inbox.threads ?? []) out.push({ key: `t:${t.employee.id}`, kind: 'thread', thread: t, chips: ['messages'], due: t.lastAt.slice(0, 10), siteId: t.employee.siteId ?? null, personId: t.employee.id });
    // Follow-ups are rows of their own (calls); the other dates due this week come here.
    for (const d of inbox.due ?? []) {
      if (d.kind === 'followUp') continue;
      out.push({ key: `d:${d.kind}:${d.grantId ?? d.requestId ?? d.employee.id}:${d.on}`, kind: 'date', due_: d, chips: ['dates'], due: d.on, siteId: d.employee.siteId ?? null, personId: d.employee.id });
    }
    // B5 (QW1): open incidents (a taken space, a full area, reception's reports).
    // W2 (run 5 O-04): a yearly round run and not published is work for the desk, not "Nothing to do".
    for (const line of inbox.sites ?? []) if (line.yearly?.status === 'simulated') out.push({ key: `y:${line.yearly.roundId}`, kind: 'round', line, chips: ['dates'], due: null, siteId: line.siteId, personId: null });
    for (const i of inbox.incidents ?? []) out.push({ key: `i:${i.incident.id}`, kind: 'incident', incident: i, chips: ['incidents'], due: i.incident.at.slice(0, 10), siteId: i.employee?.siteId ?? null, personId: i.employee?.id ?? null });
  }
  // Corrections waiting for the desk come as address checks (one row a person); moves stay here.
  for (const a of x.addressChanges ?? []) {
    if (a.status !== 'pending' || (x.addressChecks && a.kind === 'correction')) continue;
    out.push({ key: `a:${a.id}`, kind: 'addressChange', change: a, chips: ['address'], due: a.effectiveOn, siteId: site(a.employeeId), personId: a.employeeId });
  }
  for (const c of x.addressChecks ?? []) out.push({ key: `ak:${c.employeeId}`, kind: 'addressCheck', check: c, chips: ['address'], due: c.dueOn ?? null, siteId: c.siteId, personId: c.employeeId });
  const damage = new Map((x.damage ?? []).map((d) => [d.vehicle.id, d]));
  const damageById = new Map((x.damage ?? []).map((d) => [d.damage.id, d]));
  for (const f of x.fleet?.tiles.needsYou.items ?? []) {
    const d = f.kind === 'damage' ? (f.damageId ? damageById.get(f.damageId) : undefined) ?? damage.get(f.vehicleId) : undefined;
    out.push({ key: `f:${f.vehicleId}:${f.kind}${f.damageId ? `:${f.damageId}` : ''}`, kind: 'fleet', fleet: f, ...(d ? { damage: d } : {}), chips: ['fleet'], due: null, siteId: f.employeeId ? site(f.employeeId) : null, personId: f.employeeId ?? null });
  }
  if (x.travel) {
    for (const r of x.travel.tripsOutside) {
      // J1: a reason given is inside the policy, nothing to decide.
      if (r.state !== 'asksDesk') continue;
      out.push({ key: `bt:${r.trip.id}`, kind: 'trip', trip: r, chips: ['travel'], due: r.trip.date, siteId: site(r.who.id), personId: r.who.id });
    }
    for (const c of x.travel.claimsOff) out.push({ key: `ec:${c.claim.id}`, kind: 'claim', claim: c, closesOn: x.travel.payrollClosesOn ?? null, chips: ['travel'], due: x.travel.payrollClosesOn ?? null, siteId: site(c.who.id), personId: c.who.id });
  }
  // Soonest first; rows with no date (pool vehicle work) after the dated ones of today.
  return out.sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9') || a.key.localeCompare(b.key));
}

/** Rows of a site (rows with no known site stay in every site). */
export function ofSite(rows: TodoRow[], siteId: string | null): TodoRow[] {
  return siteId ? rows.filter((r) => !r.siteId || r.siteId === siteId) : rows;
}

/** Rows per chip, for the chips on screen; chips with no row are left out. */
export function chipCounts(rows: TodoRow[]): Partial<Record<TodoChip, number>> {
  const out: Partial<Record<TodoChip, number>> = {};
  for (const r of rows) for (const c of new Set(r.chips)) out[c] = (out[c] ?? 0) + 1;
  return out;
}

/** The menu's numbers: the dashboard total, and the two business travel items (Cyprien 10 Dec). */
export function menuCounts(rows: TodoRow[]): { dashboard: number; fleet: number; travel: number } {
  return { dashboard: rows.length, fleet: rows.filter((r) => r.kind === 'fleet').length, travel: rows.filter((r) => r.kind === 'trip' || r.kind === 'claim').length };
}
