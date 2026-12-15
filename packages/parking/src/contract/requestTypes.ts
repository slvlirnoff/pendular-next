/**
 * JM task 2 (Cyprien 15 Dec 2026): the new request types that are not day bookings: a new company
 * place (`placeRequest`), a taxi (`taxi`) and a generic request (`genericRequest`). What the employee
 * sends is checked here, and so are the desk's steps (approve a place, book a taxi, enter its cost),
 * so the API and the fixture API do the same. The work day (`workDay`) is a day booking: see the API's
 * `workDayFor` and `checkWorkDay` below. Pure: no I/O.
 */
import type { DeskAction, GenericDetails, IsoDateTime, Localized, Offer, ParkingRequest, PlaceAsk, TaxiDetails, WorkDayDetails } from '../types.js';
import type { Place } from '../fleet/types.js';
import type { CreateRequestBody, DecideBody } from './dto.js';
import { requestFieldsOf, taxiStateOf, type TaxiState } from './categories.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const L = (en: string, fr: string, de: string, it: string): Localized => ({ en, fr, de, it });

/** A trimmed text of at most `max` characters, or the problem. */
function text(v: unknown, max: number, what: string, need = true): { ok: string | undefined } | { bad: string } {
  if (v === undefined || v === null || v === '') return need ? { bad: `${what} is needed` } : { ok: undefined };
  if (typeof v !== 'string') return { bad: `${what} is text` };
  const t = v.trim();
  if (!t) return need ? { bad: `${what} is needed` } : { ok: undefined };
  if (t.length > max) return { bad: `${what} is at most ${max} characters` };
  return { ok: t };
}

/** O4: a work day needs a cost centre and a reason or a trip of the person's. */
export function checkWorkDay(w: unknown, ownTrip: (id: string) => boolean): { ok: WorkDayDetails } | { bad: string } {
  if (!w || typeof w !== 'object') return { bad: 'A work day needs work: { costCentre, reason or tripId }' };
  const b = w as Partial<WorkDayDetails>;
  const cc = text(b.costCentre, 40, 'The cost centre');
  if ('bad' in cc) return cc;
  const reason = text(b.reason, 200, 'The reason', false);
  if ('bad' in reason) return reason;
  if (b.tripId !== undefined && (typeof b.tripId !== 'string' || !ownTrip(b.tripId))) return { bad: `${String(b.tripId)} is not one of your business trips` };
  if (!reason.ok && !b.tripId) return { bad: 'A work day needs a reason or a business trip' };
  return { ok: { costCentre: cc.ok!, ...(reason.ok ? { reason: reason.ok } : {}), ...(b.tripId ? { tripId: b.tripId } : {}) } };
}

/** What a request of one of the three desk-handled types carries, checked; or the problem (400). */
export type TypeDetails = Pick<ParkingRequest, 'taxi' | 'placeAsk' | 'generic'> & { dueOn?: string };

export function checkRequestType(offer: Pick<Offer, 'type' | 'requestFields'>, b: CreateRequestBody, ctx: { now: IsoDateTime; fileOk: (id: string) => boolean }): { ok: TypeDetails } | { bad: string } {
  if (offer.type === 'placeRequest') {
    const p = (b.placeAsk ?? {}) as Partial<PlaceAsk>;
    const name = text(p.name, 100, 'The place name');
    if ('bad' in name) return name;
    if (!['customer', 'supplier', 'site', 'event', 'other'].includes(p.kind as string)) return { bad: 'kind is customer, supplier, site, event or other' };
    const address = text(p.address, 200, 'The address');
    if ('bad' in address) return address;
    const town = text(p.town, 80, 'The town');
    if ('bad' in town) return town;
    const cc = text(p.costCentre, 40, 'The cost centre');
    if ('bad' in cc) return cc;
    const loc = p.location && typeof p.location.lat === 'number' && typeof p.location.lon === 'number' ? { location: { lat: p.location.lat, lon: p.location.lon } } : {};
    const contact = p.contact && typeof p.contact === 'object' ? { contact: Object.fromEntries(Object.entries(p.contact).filter(([k, v]) => ['name', 'phone', 'email'].includes(k) && typeof v === 'string' && v.trim()).map(([k, v]) => [k, (v as string).trim().slice(0, 120)])) } : {};
    return { ok: { placeAsk: { name: name.ok!, kind: p.kind as PlaceAsk['kind'], address: address.ok!, town: town.ok!, costCentre: cc.ok!, ...loc, ...contact } } };
  }
  if (offer.type === 'taxi') {
    const t = (b.taxi ?? {}) as Partial<TaxiDetails>;
    const guest = text(t.guest, 80, 'The guest’s name');
    if ('bad' in guest) return guest;
    const from = text(t.pickUp?.label, 200, 'The pick-up place');
    if ('bad' in from) return from;
    const to = text(t.dropOff?.label, 200, 'The destination');
    if ('bad' in to) return to;
    if (typeof t.at !== 'string' || Number.isNaN(Date.parse(t.at))) return { bad: 'at is the pick-up time, e.g. 2026-12-15T17:30:00+01:00' };
    if (Date.parse(t.at) < Date.parse(ctx.now)) return { bad: 'The pick-up time has passed' };
    const cc = text(t.costCentre, 40, 'The cost centre');
    if ('bad' in cc) return cc;
    const note = text(t.note, 500, 'The note', false);
    if ('bad' in note) return note;
    if (t.passengers !== undefined && !(Number.isInteger(t.passengers) && t.passengers >= 1 && t.passengers <= 8)) return { bad: 'passengers is 1 to 8' };
    const stop = (s: TaxiDetails['pickUp'], label: string) => ({ label, ...(s.placeId ? { placeId: s.placeId } : {}), ...(s.siteId ? { siteId: s.siteId } : {}), ...(s.location ? { location: s.location } : {}) });
    return { ok: { taxi: { guest: guest.ok!, pickUp: stop(t.pickUp!, from.ok!), at: t.at, dropOff: stop(t.dropOff!, to.ok!), costCentre: cc.ok!, ...(t.passengers ? { passengers: t.passengers } : {}), ...(note.ok ? { note: note.ok } : {}) }, dueOn: t.at.slice(0, 10) } };
  }
  if (offer.type === 'genericRequest') {
    const g = (b.generic ?? {}) as Partial<GenericDetails>;
    const fields = requestFieldsOf(offer);
    const out: GenericDetails = {};
    for (const f of fields) {
      if (f === 'dates') {
        if (!Array.isArray(g.dates) || !g.dates.length || g.dates.some((d) => typeof d !== 'string' || !DATE.test(d))) return { bad: 'dates are YYYY-MM-DD, at least one' };
        out.dates = [...new Set(g.dates)].sort();
      } else if (f === 'place') {
        const p = text(g.place, 200, 'The place');
        if ('bad' in p) return p;
        out.place = p.ok!;
      } else if (f === 'estimatedCost') {
        if (typeof g.estimatedChf !== 'number' || !(g.estimatedChf >= 0) || g.estimatedChf > 100000) return { bad: 'estimatedChf is the estimated cost in CHF' };
        out.estimatedChf = Math.round(g.estimatedChf * 100) / 100;
      } else if (f === 'costCentre') {
        const cc = text(g.costCentre, 40, 'The cost centre');
        if ('bad' in cc) return cc;
        out.costCentre = cc.ok!;
      } else if (f === 'file') {
        const ids = Array.isArray(g.fileIds) ? g.fileIds : [];
        if (ids.some((id) => typeof id !== 'string' || !ctx.fileOk(id))) return { bad: 'fileIds must be files you uploaded' };
        if (ids.length) out.fileIds = ids;
      } else if (f === 'note') {
        const n = text(g.note, 1000, 'The note', false);
        if ('bad' in n) return n;
        if (n.ok) out.note = n.ok;
      }
    }
    return { ok: { generic: out, ...(out.dates ? { dueOn: out.dates[0] } : {}) } };
  }
  return { bad: `${offer.type} is not a request type` };
}

/** The request as the desk receives it: waiting for the desk (a taxi for reception or the desk to book). */
export function asDeskTask(r: ParkingRequest, offer: Pick<Offer, 'type'>, d: TypeDetails): ParkingRequest {
  const { dueOn, ...details } = d;
  return { ...r, ...details, status: 'needsCheck', inbox: [offer.type === 'taxi' ? 'taxiToBook' : 'manualProcess'], ...(dueOn ? { dueOn } : {}) };
}

/** Sentences the employee reads for each step. */
export const STEP_SENTENCES = {
  placeAdded: (name: string): Localized => L(`Added to the company places: ${name}.`, `Ajouté aux lieux de l’entreprise : ${name}.`, `Zu den Orten des Unternehmens hinzugefügt: ${name}.`, `Aggiunto ai luoghi dell’azienda: ${name}.`),
  approved: L('Approved by the mobility desk.', 'Accepté par le bureau de la mobilité.', 'Vom Mobilitätsbüro genehmigt.', 'Approvato dall’ufficio mobilità.'),
  taxiBooked: (company: string, ref?: string): Localized =>
    L(`Taxi booked with ${company}${ref ? `, reference ${ref}` : ''}.`, `Taxi réservé chez ${company}${ref ? `, référence ${ref}` : ''}.`, `Taxi bei ${company} gebucht${ref ? `, Referenz ${ref}` : ''}.`, `Taxi prenotato presso ${company}${ref ? `, riferimento ${ref}` : ''}.`),
};

/** What one desk step on a desk-handled request does: the request after it, and a company place to save (approved place request). */
export interface TypeStep {
  request: ParkingRequest;
  place?: Place;
  /** English line for the desk's answer. */
  done: string;
}

/**
 * The desk's step on a place, taxi or generic request (grant, taxiBooked, taxiDone); null for any other
 * request or action (the usual decision code runs). A problem is thrown as `{ bad }` by the caller.
 */
export function deskTypeStep(r: ParkingRequest, offer: Pick<Offer, 'type'>, action: DeskAction, body: Pick<DecideBody, 'reason' | 'taxi' | 'costChf' | 'location'>, ctx: { now: IsoDateTime; by: string; newPlaceId: () => string }): TypeStep | { bad: string } | null {
  const reason = body.reason?.trim();
  const ev = (status: ParkingRequest['status']) => ({ at: ctx.now, by: ctx.by, kind: 'decided' as const, action, status, ...(reason ? { text: reason } : {}) });
  if (offer.type === 'placeRequest' && action === 'grant') {
    const a = r.placeAsk;
    if (!a) return { bad: 'This request names no place' };
    // The point comes from the employee's address search, the desk (`location`) or the API's geocoder; never a made-up one.
    const at = a.location ?? body.location;
    if (!at || !Number.isFinite(at.lat) || !Number.isFinite(at.lon)) return { bad: 'This place has no location: set it on the map (location) or correct the address' };
    const place: Place = { id: ctx.newPlaceId(), name: a.name, kind: a.kind, address: a.address, town: a.town, location: { lat: at.lat, lon: at.lon }, owner: 'company', costCentre: a.costCentre, ...(a.contact ? { contact: a.contact } : {}), requestId: r.id };
    const sentence = STEP_SENTENCES.placeAdded(a.name);
    return { place, request: { ...r, placeAsk: { ...a, location: place.location, placeId: place.id }, status: 'granted', inbox: [], decision: { at: ctx.now, by: ctx.by, outcome: 'granted', ...(reason ? { reason } : {}), sentence }, history: [...r.history, ev('granted')] }, done: `Place added: ${place.id}` };
  }
  if (offer.type === 'genericRequest' && action === 'grant') {
    if (body.costChf !== undefined && !(typeof body.costChf === 'number' && body.costChf >= 0)) return { bad: 'costChf is the cost in CHF' };
    const generic = { ...(r.generic ?? {}), ...(body.costChf !== undefined ? { costChf: Math.round(body.costChf * 100) / 100 } : {}) };
    return { request: { ...r, generic, status: 'granted', inbox: [], decision: { at: ctx.now, by: ctx.by, outcome: 'granted', ...(reason ? { reason } : {}), sentence: STEP_SENTENCES.approved }, history: [...r.history, ev('granted')] }, done: 'Approved' };
  }
  if (offer.type !== 'taxi') return null;
  if (action === 'grant') return { bad: 'A taxi is marked booked (taxiBooked), not attributed' };
  if (action === 'taxiBooked') {
    const company = body.taxi?.company?.trim();
    if (!company) return { bad: 'taxiBooked needs taxi.company' };
    const ref = body.taxi?.reference?.trim() || undefined;
    const taxi = { ...r.taxi!, booking: { company: company.slice(0, 80), ...(ref ? { reference: ref.slice(0, 40) } : {}), at: ctx.now, by: ctx.by } };
    return { request: { ...r, taxi, status: 'granted', inbox: ['taxiCost'], decision: { at: ctx.now, by: ctx.by, outcome: 'granted', sentence: STEP_SENTENCES.taxiBooked(taxi.booking.company, taxi.booking.reference) }, history: [...r.history, ev('granted')] }, done: 'Taxi booked' };
  }
  if (action === 'taxiDone') {
    if (!(typeof body.costChf === 'number' && body.costChf >= 0 && body.costChf <= 10000)) return { bad: 'taxiDone needs costChf, the cost of the ride in CHF' };
    const taxi = { ...r.taxi!, costChf: Math.round(body.costChf * 100) / 100, doneAt: ctx.now };
    return { request: { ...r, taxi, inbox: [], history: [...r.history, { at: ctx.now, by: ctx.by, kind: 'note', action, status: r.status, text: `Ride done: CHF ${taxi.costChf}` }] }, done: 'Cost saved' };
  }
  return null;
}

/** The cost a decided request puts on its cost centre, and when (the ledger's `requestCost` lines). */
export function requestCostOf(r: ParkingRequest): { chf: number; at: IsoDateTime; costCentre: string } | null {
  if (r.taxi?.doneAt && typeof r.taxi.costChf === 'number') return { chf: r.taxi.costChf, at: r.taxi.doneAt, costCentre: r.taxi.costCentre };
  if (r.status === 'granted' && r.generic && typeof r.generic.costChf === 'number' && r.decision) return { chf: r.generic.costChf, at: r.decision.at, costCentre: r.generic.costCentre ?? '' };
  return null;
}

// ---------------------------------------------------------------------------------------------
// Reception's taxi list (O8: reception books taxis; the mobility desk can too, from its to-do list)
// ---------------------------------------------------------------------------------------------

/** One taxi on reception's list: the ride and its host (name, department, phone), nothing else of the person. */
export interface TaxiRow {
  requestId: string;
  state: TaxiState;
  guest: string;
  passengers?: number;
  at: IsoDateTime;
  pickUp: string;
  dropOff: string;
  costCentre: string;
  note?: string;
  host: { id: string; name: string; department?: string; phone?: string };
  booking?: TaxiDetails['booking'];
  costChf?: number;
}

/** POST /api/reception/taxis/:id: booked (company, reference) or done (the fare). */
export interface TaxiStepBody {
  action: 'taxiBooked' | 'taxiDone';
  taxi?: { company: string; reference?: string };
  costChf?: number;
}

/** Open = asked or booked and not done; all = the last 60 days and what is ahead. Soonest first. */
export function taxiRows(requests: ParkingRequest[], employees: { id: string; firstName: string; lastName: string; department?: string; internalPhone?: string }[], q: { state?: 'open' | 'all'; now: IsoDateTime }): TaxiRow[] {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const since = new Date(Date.parse(q.now) - 60 * 86_400_000).toISOString();
  return requests
    .filter((r) => r.taxi)
    .map((r) => ({ r, state: taxiStateOf(r) }))
    .filter(({ r, state }) => (q.state === 'all' ? r.taxi!.at >= since || state !== 'done' : state === 'asked' || state === 'booked'))
    .sort((a, b) => Date.parse(a.r.taxi!.at) - Date.parse(b.r.taxi!.at))
    .map(({ r, state }) => {
      const t = r.taxi!;
      const e = byId.get(r.employeeId);
      return {
        requestId: r.id,
        state,
        guest: t.guest,
        ...(t.passengers ? { passengers: t.passengers } : {}),
        at: t.at,
        pickUp: t.pickUp.label,
        dropOff: t.dropOff.label,
        costCentre: t.costCentre,
        ...(t.note ? { note: t.note } : {}),
        host: { id: r.employeeId, name: e ? `${e.firstName} ${e.lastName}` : r.employeeId, ...(e?.department ? { department: e.department } : {}), ...(e?.internalPhone ? { phone: e.internalPhone } : {}) },
        ...(t.booking ? { booking: t.booking } : {}),
        ...(typeof t.costChf === 'number' ? { costChf: t.costChf } : {}),
      };
    });
}

/** The reception step on a taxi request, through the same rule as the desk's decide (`deskTypeStep`). */
export function receptionTaxiStep(r: ParkingRequest | undefined, body: TaxiStepBody, ctx: { now: IsoDateTime; by: string }): { request: ParkingRequest } | { status: 400 | 404 | 409; bad: string } {
  if (!r || !r.taxi) return { status: 404, bad: 'No such taxi request' };
  if (body?.action !== 'taxiBooked' && body?.action !== 'taxiDone') return { status: 400, bad: 'action is taxiBooked or taxiDone' };
  const state = taxiStateOf(r);
  if (state === 'cancelled') return { status: 409, bad: 'This taxi was cancelled' };
  if (body.action === 'taxiDone' && state === 'asked') return { status: 409, bad: 'Book the taxi first' };
  if (state === 'done') return { status: 409, bad: 'The fare is already saved' };
  const step = deskTypeStep(r, { type: 'taxi' }, body.action, { taxi: body.taxi, costChf: body.costChf } as Pick<DecideBody, 'taxi' | 'costChf'>, { ...ctx, newPlaceId: () => '' });
  if (!step) return { status: 400, bad: 'Not a taxi step' };
  if ('bad' in step) return { status: 400, bad: step.bad };
  return { request: step.request };
}
