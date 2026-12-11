/**
 * Address checks (Cyprien 11 Dec 2026, review "Address quality"): the address on record decides
 * permits and subsidies, so only the mobility desk (or HR) sets it. An employee states an address
 * ("Fix my address", or "my address is wrong" in an appeal); the desk geocodes it, compares it with
 * the HR record and the register, asks HR or the employee if needed, and sets it.
 *
 * The desk's work goes first to addresses a decision depends on: a doubtful home becomes a task
 * ("Address to check") only when its owner has an open request whose offer reads the commute.
 * Every other doubtful home stays on Employees > Addresses to check.
 *
 * Pure helpers shared by the parking API and the fixture API.
 */
import type { AddressAsk, AddressChangeRequest, Condition, Employee, EmployeeId, HomeAddress, IsoDate, Offer, ParkingRequest, Round, RoundPolicy } from '../types.js';
import { RULE_FIELDS } from '../types.js';
import { homeLine, homeToCheck, isCorrection, openAsk, openHrAsk, pinLevel, type PinLevel } from './addressCorrection.js';

/** A condition that reads a commute field (walk time, PT ratio, first arrival, segment…). */
export function conditionReadsCommute(c: Condition | null | undefined): boolean {
  if (!c) return false;
  if ('all' in c) return c.all.some(conditionReadsCommute);
  if ('any' in c) return c.any.some(conditionReadsCommute);
  if ('not' in c) return conditionReadsCommute(c.not);
  return RULE_FIELDS[c.field] === 'access';
}

/** A round policy whose tiers pick or rank people on a commute field. */
export function policyReadsCommute(p: Pick<RoundPolicy, 'tiers' | 'waitlistRankedBy'>): boolean {
  const ranks = (keys: { field: string }[]) => keys.some((k) => k.field in RULE_FIELDS && RULE_FIELDS[k.field as keyof typeof RULE_FIELDS] === 'access');
  return p.tiers.some((t) => conditionReadsCommute(t.who) || ranks(t.rankedBy) || (t.score?.parts ?? []).some((x) => RULE_FIELDS[x.field] === 'access')) || ranks(p.waitlistRankedBy);
}

/**
 * Whether an offer's decision depends on the home: its rules read the commute, or (a round) its
 * tiers do. A round offer whose policy is not given counts (tiers rank by alternatives and PT).
 */
export function readsCommute(offer: Pick<Offer, 'eligibility' | 'process'>, policy?: Pick<RoundPolicy, 'tiers' | 'waitlistRankedBy'> | null): boolean {
  if (conditionReadsCommute(offer.eligibility)) return true;
  if (offer.process !== 'tieredRound') return false;
  return policy ? policyReadsCommute(policy) : true;
}

/** Where a person's address check comes from (the desk's "Source" column). */
export type AddressCheckSource = 'employee' | 'appeal' | 'ask' | 'hr' | 'record';

/** A request waiting on the address, and the day it is decided. */
export interface AddressCheckWaiting {
  requestId: string;
  offerId: string;
  offerName: Offer['name'];
  /** round: a round not yet run; desk: the desk decides it; waitlist: a waitlist the person is on. */
  how: 'round' | 'desk' | 'waitlist';
  /** The day it is decided: the round's run day, the desk's due date. Absent: not dated (waitlist). */
  dueOn?: IsoDate;
}

/** One "Address to check" task (GET /api/desk/address-checks). */
export interface AddressCheckItem {
  employeeId: EmployeeId;
  name: string;
  siteId: string;
  /** The address on record, on one line, and how sure its pin is. */
  onRecord: string;
  level: PinLevel;
  home: Pick<HomeAddress, 'quality' | 'doubts' | 'farFromTownKm' | 'geocoder' | 'confirmed'>;
  source: AddressCheckSource;
  /** The address the person stated (a pending correction), when there is one. */
  stated?: { changeId: string; address: string; note?: string; createdAt: string; appealOf?: string };
  waiting: AddressCheckWaiting[];
  /** The earliest date among the waiting requests, else the desk's due date for the statement. */
  dueOn?: IsoDate;
  /** The open (or last answered) question to HR about this person's address. */
  hrAsk?: Pick<AddressAsk, 'id' | 'status' | 'text' | 'answerText' | 'answeredAt' | 'createdAt'>;
  /** The open question to the employee. */
  ask?: Pick<AddressAsk, 'id' | 'dueOn' | 'text' | 'createdAt'>;
}

const OPEN = new Set<ParkingRequest['status']>(['submitted', 'needsCheck', 'waitlisted']);

export interface AddressCheckInput {
  employees: readonly Employee[];
  requests: readonly ParkingRequest[];
  offerOf: (r: ParkingRequest) => Offer | undefined;
  rounds: readonly Round[];
  /** The policy of an offer when the request has no round yet. */
  policyOf?: (offer: Offer, siteId: string) => RoundPolicy | undefined;
  changes: readonly AddressChangeRequest[];
  asks: readonly AddressAsk[];
  nameOf: (e: Employee) => string;
  /** The desk's due date for a statement made on `createdAt` (review working days later). */
  deskDue: (createdAt: string, e: Employee) => IsoDate;
}

/** The requests of one person that wait on their address, each with its decision day. */
export function waitingOnAddress(e: Employee, x: Pick<AddressCheckInput, 'requests' | 'offerOf' | 'rounds' | 'policyOf'>): AddressCheckWaiting[] {
  const roundById = new Map(x.rounds.map((r) => [r.id, r]));
  const out: AddressCheckWaiting[] = [];
  for (const r of x.requests) {
    if (r.employeeId !== e.id || !OPEN.has(r.status)) continue;
    const offer = x.offerOf(r);
    if (!offer) continue;
    const round = r.roundId ? roundById.get(r.roundId) : undefined;
    const policy = round?.policy ?? x.policyOf?.(offer, e.siteId) ?? null;
    if (!readsCommute(offer, policy)) continue;
    const base = { requestId: r.id, offerId: offer.id, offerName: offer.name };
    if (r.status === 'needsCheck') out.push({ ...base, how: 'desk', ...(r.dueOn ? { dueOn: r.dueOn } : {}) });
    else if (round && round.status !== 'published') out.push({ ...base, how: 'round', dueOn: round.runsAt.slice(0, 10) });
    else if (r.status === 'waitlisted') out.push({ ...base, how: 'waitlist' });
  }
  return out;
}

const minDate = (ds: (IsoDate | undefined)[]): IsoDate | undefined => ds.filter((d): d is IsoDate => !!d).sort()[0];

/**
 * Every "Address to check" task: each statement waiting for the desk (Fix my address, an appeal's
 * address, an HR correction that changes a result), and each doubtful home (HR file) of someone
 * with a request that reads the commute. Sorted by due date, undated last.
 */
export function addressChecks(x: AddressCheckInput): AddressCheckItem[] {
  const pending = new Map<string, AddressChangeRequest>();
  for (const c of x.changes) if (c.status === 'pending' && isCorrection(c)) pending.set(c.employeeId, c);
  // One pass over the requests: thousands of people times thousands of requests otherwise.
  const byEmp = new Map<string, ParkingRequest[]>();
  for (const r of x.requests) if (OPEN.has(r.status)) (byEmp.get(r.employeeId) ?? byEmp.set(r.employeeId, []).get(r.employeeId)!).push(r);
  const out: AddressCheckItem[] = [];
  for (const e of x.employees) {
    const stated = pending.get(e.id);
    const mine = byEmp.get(e.id);
    if (!stated && (!mine || !homeToCheck(e.home))) continue;
    const waiting = mine ? waitingOnAddress(e, { ...x, requests: mine }) : [];
    if (!stated && !(waiting.length && homeToCheck(e.home))) continue;
    const hrAll = x.asks.filter((a) => a.employeeId === e.id && a.to === 'hr' && a.status !== 'cancelled').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const hr = openHrAsk(x.asks, e.id) ?? hrAll.at(-1);
    const ask = openAsk(x.asks, e.id);
    const source: AddressCheckSource = stated ? (stated.origin === 'appeal' ? 'appeal' : stated.origin === 'ask' ? 'ask' : stated.origin === 'hr' ? 'hr' : 'employee') : 'record';
    const statedDue = stated ? x.deskDue(stated.createdAt, e) : undefined;
    out.push({
      employeeId: e.id,
      name: x.nameOf(e),
      siteId: e.siteId,
      onRecord: homeLine(e.home),
      level: pinLevel(e.home),
      home: { quality: e.home.quality, ...(e.home.doubts?.length ? { doubts: e.home.doubts } : {}), ...(e.home.farFromTownKm ? { farFromTownKm: e.home.farFromTownKm } : {}), ...(e.home.geocoder ? { geocoder: e.home.geocoder } : {}), ...(e.home.confirmed ? { confirmed: e.home.confirmed } : {}) },
      source,
      ...(stated ? { stated: { changeId: stated.id, address: homeLine(stated.requested), createdAt: stated.createdAt, ...(stated.note ? { note: stated.note } : {}), ...(stated.appealOf ? { appealOf: stated.appealOf } : {}) } } : {}),
      waiting,
      ...(() => {
        const d = minDate([...waiting.map((w) => w.dueOn), statedDue]);
        return d ? { dueOn: d } : {};
      })(),
      ...(hr ? { hrAsk: { id: hr.id, status: hr.status, createdAt: hr.createdAt, ...(hr.text ? { text: hr.text } : {}), ...(hr.answerText ? { answerText: hr.answerText } : {}), ...(hr.answeredAt ? { answeredAt: hr.answeredAt } : {}) } } : {}),
      ...(ask ? { ask: { id: ask.id, dueOn: ask.dueOn, createdAt: ask.createdAt, ...(ask.text ? { text: ask.text } : {}) } } : {}),
    });
  }
  return out.sort((a, b) => (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999') || a.name.localeCompare(b.name));
}
