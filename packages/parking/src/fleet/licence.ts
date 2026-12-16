/**
 * Driving licences for pool cars and vans.
 *
 * F0: `Employee.licence` is the licence as the desk saw it (categories, end date, who and when); the
 * rule field `drivingLicence` reads `licenceValid`. No licence check service in the demo.
 *
 * Licence check at pick-up (Cyprien 14 Dec 2026): a licence no longer decides who may book. Anyone
 * may book a pool car; the desk sees the licence in person before the first pick-up, and again once
 * the last check is older than the company's `recheckMonths`. Until the desk has recorded it, the
 * booking says where to show it and by when (`licenceCheckDue`), the key box code stays hidden and
 * the app's check-out is closed. A booking whose licence was still not seen when the key window ends
 * closes as a no-show (`licenceNoShowsDue`), without charge. Handing a car to a driver without a
 * valid licence is an offence for whoever hands it over (Art. 95 para. 1 SVG), hence the hold.
 */
import { addDays, addYears } from '../engine/dates.js';
import { tzOffset, workCalendar } from '../calendar.js';
import { travelPolicyOf } from '../config.js';
import type { CompanyConfig, Employee, IsoDate, IsoDateTime, Localized } from '../types.js';
import type { FleetBooking, FleetVehicle, LicenceCheckPolicy } from './types.js';

export function licenceValid(e: Pick<Employee, 'licence'>, on?: IsoDate): boolean {
  const l = e.licence;
  if (!l || !l.categories.length) return false;
  return !on || !l.expiresOn || l.expiresOn >= on;
}

/** Why a licence does not count on `on`: none seen by the desk, or seen but ended before that day. Null = valid. */
export function licenceProblem(e: Pick<Employee, 'licence'>, on?: IsoDate): null | 'none' | 'expired' {
  if (licenceValid(e, on)) return null;
  return e.licence?.categories.length ? 'expired' : 'none';
}

// ---------------------------------------------------------------------------------------------
// Licence check at pick-up
// ---------------------------------------------------------------------------------------------

/** Minutes after pick-up the key box code stays valid (the key window); `fleetView.ts` uses the same. */
export const KEY_WINDOW_AFTER_MIN = 45;

const DRIVEN = new Set<FleetVehicle['kind']>(['car', 'ev', 'van']);

/** The category a driver of this vehicle needs: its own setting, else B for cars and vans; null for bikes. */
export function licenceNeededOf(v: Pick<FleetVehicle, 'kind' | 'licenceNeeded'>): string | null {
  if (v.licenceNeeded?.trim()) return v.licenceNeeded.trim().toUpperCase();
  return DRIVEN.has(v.kind) ? 'B' : null;
}

/** Swiss categories that are only issued to holders of B (a BE, C1 or D licence holder may drive a B car). */
const HOLDS_B = new Set(['B', 'BE', 'C', 'C1', 'CE', 'C1E', 'D', 'D1', 'DE', 'D1E']);

/** The categories on the card cover the one needed. */
export function coversCategory(held: readonly string[], need: string): boolean {
  const h = held.map((c) => c.trim().toUpperCase());
  return h.includes(need) || (need === 'B' && h.some((c) => HOLDS_B.has(c)));
}

/** n months before or after a date, on the same day of the month (or the month's last day). */
export function addMonths(d: IsoDate, n: number): IsoDate {
  const years = Math.trunc(n / 12);
  const rest = n - years * 12;
  let y = Number(d.slice(0, 4));
  let m = Number(d.slice(5, 7)) + rest;
  if (m < 1) (m += 12), y--;
  if (m > 12) (m -= 12), y++;
  const day = Math.min(Number(d.slice(8, 10)), new Date(Date.UTC(y, m, 0)).getUTCDate());
  return addYears(`${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`, years);
}

/** Why the licence on file does not count for a drive ending on `on`. */
export type LicenceCheckReason = 'none' | 'expired' | 'recheck' | 'category';

/**
 * What stops the licence on file from counting for a drive that ends on `on`: none recorded, its end
 * date before that day, seen longer ago than `recheckMonths` before that day, or not the category
 * needed. Null = checked.
 */
export function licenceCheckProblem(e: Pick<Employee, 'licence'> | undefined, need: string, on: IsoDate, recheckMonths: number): LicenceCheckReason | null {
  const l = e?.licence;
  if (!l || !l.categories.length) return 'none';
  if (l.expiresOn && l.expiresOn < on) return 'expired';
  if (l.seenAt.slice(0, 10) < addMonths(on, -recheckMonths)) return 'recheck';
  if (!coversCategory(l.categories, need)) return 'category';
  return null;
}

/** What the check needs from the company configuration. */
export type LicenceConfig = Pick<CompanyConfig, 'travel' | 'workdays' | 'holidayCalendar' | 'timezone'>;

export function licenceCheckPolicyOf(config: Pick<CompanyConfig, 'travel'>): LicenceCheckPolicy {
  return travelPolicyOf(config).fleet.licenceCheck ?? { recheckMonths: 12, deadline: { workingDaysBefore: 1, at: '17:00' } };
}

const ms = (t: IsoDateTime) => Date.parse(t);

/** The time to show the licence by: the given working days before pick-up, at the given time; never after pick-up. */
export function licenceDeadline(from: IsoDateTime, config: LicenceConfig, siteId?: string): IsoDateTime {
  const { deadline } = licenceCheckPolicyOf(config);
  const cal = workCalendar(config, siteId ?? null);
  let d = from.slice(0, 10);
  for (let n = deadline.workingDaysBefore; n > 0; ) {
    d = addDays(d, -1);
    if (cal.isWorkingDay(d)) n--;
  }
  // The company's zone on the deadline's own day (a deadline before a change of hour keeps its local time);
  // without a zone, the pick-up time's offset.
  const off = config.timezone ? tzOffset(d, deadline.at, config.timezone) : /[+-]\d{2}:\d{2}$/.exec(from)?.[0] ?? '+01:00';
  const at = `${d}T${deadline.at}:00${off}`;
  return ms(at) < ms(from) ? at : from;
}

/** A pool booking whose driver must still show their licence. */
export interface LicenceCheckDue {
  reason: LicenceCheckReason;
  /** Category needed ("B"). */
  need: string;
  /** The company's deadline for this booking. */
  deadline: IsoDateTime;
  /** What to tell the driver: the deadline, or pick-up once the deadline has passed. */
  dueBy: IsoDateTime;
  /** The deadline has passed: "before pick-up". */
  late: boolean;
}

/** The licence check a booking still waits for, or null (bikes, or a licence checked recently enough). */
export function licenceCheckDue(
  e: Pick<Employee, 'licence'> | undefined,
  v: Pick<FleetVehicle, 'kind' | 'licenceNeeded' | 'siteId'>,
  b: Pick<FleetBooking, 'from' | 'to'>,
  config: LicenceConfig,
  now: IsoDateTime,
): LicenceCheckDue | null {
  const need = licenceNeededOf(v);
  if (!need) return null;
  const reason = licenceCheckProblem(e, need, b.to.slice(0, 10), licenceCheckPolicyOf(config).recheckMonths);
  if (!reason) return null;
  const deadline = licenceDeadline(b.from, config, v.siteId);
  const late = ms(now) > ms(deadline);
  return { reason, need, deadline, dueBy: late ? b.from : deadline, late };
}

/**
 * Confirmed bookings whose key window has ended while the licence check is still due: they close as
 * no-shows (`noShowReason: 'licenceNotChecked'`), with no charge. Runs when the clock moves, before
 * the plain no-shows.
 */
export function licenceNoShowsDue(
  bookings: readonly FleetBooking[],
  lookup: { vehicle(id: string): FleetVehicle | undefined; employee(id: string): Pick<Employee, 'licence'> | undefined },
  config: LicenceConfig,
  now: IsoDateTime,
): FleetBooking[] {
  const t = ms(now);
  return bookings.filter((b) => {
    if (b.status !== 'confirmed' || t <= ms(b.from) + KEY_WINDOW_AFTER_MIN * 60_000) return false;
    const v = lookup.vehicle(b.vehicleId);
    return !!v && !!licenceCheckDue(lookup.employee(b.employeeId), v, b, config, now);
  });
}

const hm = (t: IsoDateTime) => t.slice(11, 16);
const day = (t: IsoDateTime) => `${t.slice(8, 10)}.${t.slice(5, 7)}.${t.slice(0, 4)}`;

/** The news to the driver when their booking closed for want of a licence check. */
export function licenceNoShowNews(b: FleetBooking, v: Pick<FleetVehicle, 'name'>): { employeeId: string; kind: 'fleet'; title: Localized; body: Localized; fleetBookingId: string; from: 'desk' } {
  const when = `${day(b.from)}, ${hm(b.from)}`;
  return {
    employeeId: b.employeeId,
    kind: 'fleet',
    fleetBookingId: b.id,
    from: 'desk',
    title: { en: 'Fleet car booking closed', fr: 'Réservation de véhicule de la flotte clôturée', de: 'Flottenfahrzeug-Buchung geschlossen', it: 'Prenotazione del veicolo della flotta chiusa' },
    body: {
      en: `${v.name}, ${when}: the mobility desk had not seen your driving licence, so the key was not handed over. Nothing is charged. Show your licence to the mobility desk before your next booking.`,
      fr: `${v.name}, ${when} : le bureau de la mobilité n’avait pas vu votre permis de conduire, la clé n’a donc pas été remise. Rien n’est facturé. Montrez votre permis au bureau de la mobilité avant votre prochaine réservation.`,
      de: `${v.name}, ${when}: Das Mobilitätsbüro hatte Ihren Führerausweis nicht gesehen, daher wurde der Schlüssel nicht übergeben. Es wird nichts verrechnet. Zeigen Sie Ihren Ausweis vor der nächsten Buchung dem Mobilitätsbüro.`,
      it: `${v.name}, ${when}: l’ufficio mobilità non aveva visto la sua licenza di condurre, quindi la chiave non è stata consegnata. Non viene addebitato nulla. Mostri la licenza all’ufficio mobilità prima della prossima prenotazione.`,
    },
  };
}
