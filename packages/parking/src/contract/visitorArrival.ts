/**
 * Visitor arrival (Cyprien 14 Dec 2026): reception ticks a visitor in on the gate list. The host sees
 * "arrived 09:12" on the visitor day and gets a note when they arrive; when nobody has arrived 30 minutes
 * after the expected time, the host gets one note. Shared by the API and mock mode.
 */
import type { Booking, DeskUserId, IsoDate, IsoDateTime } from '../types.js';
import { tzOffset } from '../calendar.js';
import type { News } from './notify.js';

/** Minutes after the expected arrival before the host hears nobody came. */
export const VISITOR_LATE_MIN = 30;

const hm = (iso: string) => iso.slice(11, 16);

/** Why reception cannot tick this booking in (null when it can). */
export function arrivalProblem(b: Booking | undefined, today: IsoDate, undo: boolean): { status: number; code: string; message: string } | null {
  if (!b || !b.visitor) return { status: 404, code: 'notFound', message: 'No visitor booking with this id' };
  if (b.status !== 'granted') return { status: 409, code: 'notGranted', message: `This visitor booking is ${b.status}` };
  if (b.date !== today) return { status: 409, code: 'notToday', message: 'Only today’s visitors are ticked in' };
  if (!undo && b.arrivedAt) return { status: 409, code: 'arrived', message: `${b.visitor} arrived at ${hm(b.arrivedAt)}` };
  if (undo && !b.arrivedAt) return { status: 409, code: 'notArrived', message: `${b.visitor} is not ticked in` };
  return null;
}

/** The booking ticked in (or the tick taken back, a mistake at the gate). */
export function withArrival(b: Booking, by: DeskUserId, now: IsoDateTime, undo: boolean): Booking {
  if (undo) {
    const { arrivedAt: _a, arrivedBy: _b, ...rest } = b;
    return rest;
  }
  return { ...b, arrivedAt: now, arrivedBy: by };
}

/** The host's note when reception ticks their visitor in. */
export function visitorArrivedNews(b: Booking, now: IsoDateTime): News {
  const v = b.visitor!;
  const t = hm(now);
  return {
    employeeId: b.employeeId,
    kind: 'deskAction',
    title: { fr: `${v} est arrivé`, en: `${v} has arrived`, de: `${v} ist angekommen`, it: `${v} è arrivato` },
    body: {
      fr: `La réception a enregistré l’arrivée de votre visiteur à ${t}.`,
      en: `Reception ticked your visitor in at ${t}.`,
      de: `Der Empfang hat Ihren Besuch um ${t} eingetragen.`,
      it: `La reception ha registrato l’arrivo del suo visitatore alle ${t}.`,
    },
    from: 'desk',
  };
}

/** Today's visitor bookings with an expected arrival, nobody ticked in 30 minutes after it, no note yet. */
export function visitorsLateDue(bookings: readonly Booking[], today: IsoDate, now: IsoDateTime, tz: string): Booking[] {
  const t = Date.parse(now);
  return bookings.filter((b) => {
    if (!b.visitor || b.status !== 'granted' || b.date !== today || !b.arrival || b.arrivedAt || b.lateNoticeAt) return false;
    const due = Date.parse(`${b.date}T${b.arrival}:00${tzOffset(b.date, b.arrival, tz)}`) + VISITOR_LATE_MIN * 60_000;
    return t >= due;
  });
}

/** The host's note when their visitor is not there 30 minutes after the expected time. */
export function visitorLateNews(b: Booking): News {
  const v = b.visitor!;
  const a = b.arrival!;
  return {
    employeeId: b.employeeId,
    kind: 'reminder',
    from: 'pendular',
    title: { fr: `${v} n’est pas encore arrivé`, en: `${v} has not arrived yet`, de: `${v} ist noch nicht angekommen`, it: `${v} non è ancora arrivato` },
    body: {
      fr: `Arrivée prévue à ${a}, pas encore à la réception. Contactez votre visiteur, ou annulez le jour s’il ne vient pas (Prestations).`,
      en: `Expected at ${a}, not at reception yet. Contact your visitor, or cancel the day if they are not coming (Benefits).`,
      de: `Erwartet um ${a}, noch nicht am Empfang. Kontaktieren Sie Ihren Besuch, oder stornieren Sie den Tag, wenn er nicht kommt (Leistungen).`,
      it: `Atteso alle ${a}, non ancora alla reception. Contatti il suo visitatore, o annulli il giorno se non viene (Prestazioni).`,
    },
  };
}
