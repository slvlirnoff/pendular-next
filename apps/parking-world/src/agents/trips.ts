/**
 * W3: customers. Staff go to customers and suppliers (business trips: search, choose, pool car
 * out and back, claims), customers come to Demo SA (a host books a visitor space with the plate),
 * and the travel desk answers what stopped for it. Everything through the tool's own routes.
 *
 * Steps: `plan` 09:00 (book trips and visitors a few days ahead), `go` 08:00 (pool cars out),
 * `back` 17:30 (cars back, odometer, now and then damage; tickets and km claimed, some late),
 * `travelDesk` 08:45 (approvals, claims that stopped).
 */
import type { Booking, IsoDate } from '@pareto/parking';
import type { BusinessTrip, FleetBooking, FleetVehicle, TripOption } from '@pareto/parking/types';
import { workCalendar } from '@pareto/parking';
import type { Tool } from '../api.js';
import type { Customer, Person, World } from '../model.js';
import { stream } from '../rng.js';
import { shape } from '../company.js';
import { parkOf, presence } from './commuters.js';

/** A tiny valid PDF: the receipt a person photographs. */
const RECEIPT = Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n').toString('base64');

interface Planned {
  tripId: string;
  who: string;
  date: IsoDate;
  mode: string;
  km: number;
  costChf: number;
  bookingId?: string;
  /** Claim sent on this day (late claims come days after). */
  claimOn?: IsoDate;
  claimed?: boolean;
}

const VISITS = { arriveBy: ['08:30', '09:00', '09:30', '10:00', '13:30', '14:00'], back: ['11:30', '12:00', '16:00', '16:30', '17:00'] };

export class Travel {
  private planned: Planned[] = [];
  /** Claims the desk asked about: the person answers the next working day. */
  private asked = new Map<string, { who: string; on: IsoDate }>();
  constructor(private readonly w: World, private readonly leave: Set<string> = new Set()) {}

  private worksOn(tool: Tool, p: Person, d: IsoDate): boolean {
    const cal = workCalendar(tool.service.config, p.siteId);
    return presence(this.w, p, d, cal.isWorkingDay, true) === 'work';
  }

  /** 09:00: trips and visitors a few working days ahead. */
  async plan(tool: Tool, today: IsoDate): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    const bump = (k: string) => (out[k] = (out[k] ?? 0) + 1);
    const cal = workCalendar(tool.service.config);
    for (const c of this.w.customers.values()) {
      const r = stream(this.w.seed, c.placeId, today, 'plan');
      // Trips there: visitsPerMonth over ~21 working days.
      // Business trips need the travel or the fleet module (a parking-only company has none).
      if (r.chance(c.visitsPerMonth / 21) && (shape.travel || shape.fleet)) {
        const date = cal.add(today, r.int(1, 4));
        const host = this.hostFor(tool, c, date, r);
        if (host) bump(await this.trip(tool, host, c, date, r));
        else bump('noHost');
      }
      // Their visits to Demo SA: a host books the visitor's space.
      if (shape.parking && c.visitors.length && r.chance(c.comesPerMonth / 21)) {
        const date = cal.add(today, r.int(1, 5));
        const host = this.hostFor(tool, c, date, r);
        if (!host) continue;
        const v = r.pick(c.visitors);
        const res = await tool.call('POST', '/api/me/bookings', host.id, { carParkId: parkOf(host), dates: [date], visitor: v.name, plate: v.plate, arrival: r.pick(VISITS.arriveBy) });
        bump(res.status === 200 ? 'visitor' : 'visitorRefused');
      }
    }
    return out;
  }

  private hostFor(tool: Tool, c: Customer, d: IsoDate, r: ReturnType<typeof stream>): Person | undefined {
    const ok = c.hostIds.map((id) => this.w.people.get(id)).filter((p): p is Person => !!p && !this.leave.has(p.id) && this.worksOn(tool, p, d));
    return ok.length ? r.pick(ok) : undefined;
  }

  private async trip(tool: Tool, p: Person, c: Customer, date: IsoDate, r: ReturnType<typeof stream>): Promise<string> {
    const arriveBy = r.pick(VISITS.arriveBy);
    const later = VISITS.back.filter((b) => b > arriveBy && Number(b.slice(0, 2)) - Number(arriveBy.slice(0, 2)) >= 2);
    const search = await tool.call<{ trip: BusinessTrip; options: TripOption[] }>('POST', '/api/me/trips/search', p.id, {
      to: { placeId: c.placeId },
      date,
      arriveBy,
      returnAt: later.length ? r.pick(later) : '17:30',
    });
    if (search.status !== 200) return 'searchFailed';
    // Licence check at pick-up (Cyprien 14 Dec): the tool offers the pool car to everyone; staff with no licence on file do not drive.
    const drives = !!(tool.db.get('employees', p.id) as { licence?: unknown } | undefined)?.licence;
    const opts = search.body.options.filter((o) => o.mode !== 'video' && o.verdict.level !== 'notOffered' && (drives || o.mode !== 'fleetCar'));
    if (!opts.length) return 'noOption';
    // Most take the policy pick; some want the car anyway (equipment, a second visit), with a reason.
    const pick = opts.find((o) => o.verdict.level === 'pick') ?? opts[0]!;
    const car = opts.find((o) => o.mode === 'fleetCar' && (o.verdict.level === 'allowed' || o.verdict.level === 'reason'));
    const own = opts.find((o) => o.mode === 'ownCar' && o.verdict.level !== 'approval');
    const bike = opts.find((o) => o.mode === 'fleetBike' && (o.verdict.level === 'allowed' || o.verdict.level === 'pick'));
    let choice = pick;
    // Short trips (the other site, town): the pool e-bike for many when it is dry.
    const wet = stream(this.w.seed, 'weather', date).chance(['11', '12', '01', '02'].includes(date.slice(5, 7)) ? 0.45 : 0.25);
    if (bike && pick.mode !== 'fleetBike' && r.chance(wet ? 0.15 : (bike.km ?? 99) <= 8 ? 0.55 : 0.35)) choice = bike;
    else if (car && pick.mode !== 'fleetCar' && r.chance(0.45)) choice = car;
    else if (own && p.car && pick.mode === 'pt' && r.chance(0.1)) choice = own;
    const body: Record<string, unknown> = { optionId: choice.id };
    if (choice.verdict.level === 'reason') body.reason = { kind: r.pick(['equipment', 'severalStops', 'noPtBack'] as const) };
    const res = await tool.call<{ booking?: FleetBooking }>('POST', `/api/me/trips/${search.body.trip.id}/choose`, p.id, body);
    if (res.status !== 200) return `chooseFailed`;
    this.planned.push({ tripId: search.body.trip.id, who: p.id, date, mode: choice.mode, km: choice.km ?? 0, costChf: choice.costChf, ...(res.body.booking ? { bookingId: res.body.booking.id } : {}) });
    return `trip:${choice.mode}`;
  }

  /** 08:00: pool cars out (key box), with the odometer the car shows. */
  async go(tool: Tool, today: IsoDate): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const t of this.planned.filter((x) => x.date === today && x.bookingId)) {
      const b = tool.db.get('fleetBookings', t.bookingId!) as FleetBooking | undefined;
      if (b && b.status === 'confirmed' && Date.parse(b.from) - Date.parse(tool.now) > 3_600_000) continue;
      if (!b || b.status !== 'confirmed') {
        out[`notOut:${b?.status ?? 'gone'}`] = (out[`notOut:${b?.status ?? 'gone'}`] ?? 0) + 1;
        continue;
      }
      const v = tool.db.get('fleetVehicles', b.vehicleId) as FleetVehicle | undefined;
      const res = await tool.call('POST', `/api/me/fleet-bookings/${t.bookingId}/checkout`, t.who, { odometerKm: v?.odometerKm ?? 0, ...(v && 'energyPct' in v ? { energyPct: (v as { energyPct?: number }).energyPct ?? 80 } : {}) });
      out[res.status === 200 ? 'out' : 'outFailed'] = (out[res.status === 200 ? 'out' : 'outFailed'] ?? 0) + 1;
    }
    return out;
  }

  /** 17:30: cars back; claims for tickets and km (most the same evening, some days later). */
  async back(tool: Tool, today: IsoDate): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    const bump = (k: string) => (out[k] = (out[k] ?? 0) + 1);
    const cal = workCalendar(tool.service.config);
    for (const t of this.planned.filter((x) => x.date === today)) {
      const r = stream(this.w.seed, t.tripId, 'back');
      if (t.bookingId) {
        const b = tool.db.get('fleetBookings', t.bookingId) as FleetBooking | undefined;
        if (b?.status === 'out') {
          const start = b.checkOut?.odometerKm ?? 0;
          const driven = Math.max(1, Math.round(2 * t.km * (0.95 + r.next() * 0.2)));
          const res = await tool.call('POST', `/api/me/fleet-bookings/${t.bookingId}/return`, t.who, { odometerKm: start + driven, keyReturned: r.chance(0.98), ...(b.checkOut?.energyPct !== undefined ? { energyPct: Math.max(5, b.checkOut.energyPct - Math.round(driven / 4)) } : {}) });
          bump(res.status === 200 ? 'back' : 'backFailed');
          if (r.chance(0.015)) {
            const d = await tool.call('POST', `/api/me/fleet-bookings/${t.bookingId}/damage`, t.who, { description: r.pick(['Scratch on the rear bumper', 'Stone chip in the windscreen', 'Right mirror cover cracked']), severity: r.chance(0.2) ? 'blocks' : 'minor' });
            bump(d.status === 200 ? 'damage' : 'damageFailed');
          }
        }
      }
      // Claims: PT ticket at about the reference; own car km.
      if (t.mode === 'pt' || t.mode === 'ownCar') t.claimOn = r.chance(0.8) ? today : cal.add(today, r.int(1, 8));
    }
    for (const t of this.planned.filter((x) => shape.travel && x.claimOn === today && !x.claimed)) {
      const r = stream(this.w.seed, t.tripId, 'claim');
      t.claimed = true;
      if (t.mode === 'pt' && (t.costChf <= 0 || r.chance(0.15))) {
        bump('coveredByPass');
        continue;
      }
      const file = await tool.call<{ fileId: string }>('POST', '/api/files', t.who, { fileName: `ticket-${t.date}.pdf`, mimeType: 'application/pdf', dataBase64: RECEIPT });
      const body =
        t.mode === 'pt'
          ? { tripId: t.tripId, kind: 'ptTicket', claimedChf: Math.round(t.costChf * (r.chance(0.85) ? 1 : 1.1 + r.next() * 0.5) * 20) / 20, receiptClass: r.chance(0.05) ? '1' : '2', ...(file.status === 200 ? { receipt: file.body.fileId } : {}) }
          : { tripId: t.tripId, kind: 'kmAllowance', km: Math.round(2 * t.km), claimedChf: Math.round(t.costChf * 20) / 20 };
      const res = await tool.call('POST', '/api/me/claims', t.who, body);
      bump(res.status === 200 ? `claim:${t.mode}` : 'claimFailed');
    }
    return out;
  }

  /** 08:45: the travel desk (HR): trips waiting for approval, claims that stopped. */
  async desk(tool: Tool, today: IsoDate): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    const bump = (k: string) => (out[k] = (out[k] ?? 0) + 1);
    for (const t of tool.db.all('businessTrips') as BusinessTrip[]) {
      if (t.approval !== 'pending' || this.leave.has(t.employeeId)) continue;
      const r = stream(this.w.seed, t.id, 'approve');
      const res = await tool.call('POST', `/api/travel/trips/${t.id}/decide`, 'desk-hr', r.chance(0.85) ? { action: 'approve' } : { action: 'refuse', note: 'Take the train: a direct connection fits the meeting' });
      bump(res.status === 200 ? 'tripDecided' : 'tripDecideFailed');
    }
    const list = await tool.call<{ claims: { id: string; employeeId: string; status: string; stops?: string[]; sentAt?: string }[] }>('GET', '/api/travel/claims?status=sent', 'desk-hr');
    for (const c of list.body?.claims ?? []) {
      if (this.leave.has(c.employeeId) || this.asked.has(c.id)) continue;
      // A claim waits a day or two.
      if ((c.sentAt ?? '') > `${today}T00:00` && stream(this.w.seed, c.id, today).chance(0.7)) continue;
      const r = stream(this.w.seed, c.id, 'decide');
      const stops = new Set(c.stops ?? []);
      const body = stops.has('firstClass') || stops.has('overReference') ? { action: 'refundReference' } : stops.has('noReceipt') ? { action: 'ask', note: 'Please add the ticket' } : r.chance(0.95) ? { action: 'refundClaimed' } : { action: 'refundReference' };
      const res = await tool.call('POST', `/api/travel/claims/${c.id}/decide`, 'desk-hr', body);
      bump(res.status === 200 ? `claim:${body.action}` : 'claimDecideFailed');
      if (res.status === 200 && body.action === 'ask') this.asked.set(c.id, { who: c.employeeId, on: today });
    }
    // Answers to yesterday's questions, with the ticket.
    for (const [id, a] of this.asked) {
      if (a.on >= today) continue;
      const file = await tool.call<{ fileId: string }>('POST', '/api/files', a.who, { fileName: 'ticket.pdf', mimeType: 'application/pdf', dataBase64: RECEIPT });
      const res = await tool.call('POST', `/api/me/claims/${id}/answer`, a.who, { text: 'Here is the ticket.', ...(file.status === 200 ? { receipt: file.body.fileId } : {}) });
      bump(res.status === 200 ? 'claimAnswered' : 'claimAnswerFailed');
      this.asked.delete(id);
    }
    return out;
  }

  /** Visitor days booked by the world (for the report). */
  static visitorsOn(tool: Tool, d: IsoDate): number {
    return (tool.db.all('bookings') as Booking[]).filter((b) => b.date === d && !!b.visitor && b.status !== 'cancelled').length;
  }
}
