/**
 * F5 fleet desk routes (A15 calendar, A16 vehicles, blocks, desk bookings, damage), shared by the
 * API (routes/fleet.ts) and the fixture API (mock mode): one set of rules over a small store, so
 * both answer the same. The rules are the engine's (`@pareto/parking/fleet`).
 */
import { travelPolicyOf } from '../config.js';
import { tzOffset } from '../calendar.js';
import { addDays } from '../engine/dates.js';
import { fmtDate } from '../format.js';
import { applyBlock, assignVehicle, blockImpact, bookedPct, clashingBookings, internalCharge, isElectric, isFree, kmDriven, ms, shapeOf, stopsBookings, usageOf, windowProblem, type FleetState } from '../fleet/index.js';
import { contactOf } from './dashboard.js';
import { KEY_WINDOW_AFTER_MIN, licenceCheckDue } from '../fleet/licence.js';
import { plateKey } from './reception.js';
import type {
  BlockReason,
  BusinessTrip,
  CarPark,
  CompanyConfig,
  DamageReport,
  DeskUserId,
  Employee,
  FleetBooking,
  FleetCategory,
  FleetVehicle,
  FleetVehicleKind,
  IsoDate,
  IsoDateTime,
  Lang,
  Localized,
  Site,
  TextRef,
  TravelPolicy,
  VehicleBlock,
} from '../types.js';
import type {
  BlockBody,
  BlockImpact,
  DamageBody,
  DamageCorrectBody,
  DamageDecideBody,
  DeskFleetBookingBody,
  DeskFleetBookingChange,
  ReturnCheckBody,
  FleetBar,
  FleetCalendar,
  FleetCalendarRow,
  FleetDriver,
  FleetNeed,
  FleetNow,
  FleetOverview,
  FleetVehicleBody,
  FleetVehicleRow,
  FleetWho,
  VehicleDetail,
} from './fleet.js';
import type { News } from './notify.js';

export interface FleetDeskStore {
  vehicles(): FleetVehicle[];
  putVehicle(v: FleetVehicle): void;
  /** B2 (Y16): delete a vehicle added by mistake. Absent: vehicles cannot be deleted. */
  removeVehicle?(id: string): void;
  bookings(): FleetBooking[];
  putBooking(b: FleetBooking): void;
  blocks(): VehicleBlock[];
  putBlock(b: VehicleBlock): void;
  damage(): DamageReport[];
  putDamage(d: DamageReport): void;
  /** R5 (N-06): where a stored file (a damage photo) is served; absent = photos not shown. */
  fileUrl?(fileId: string): string | undefined;
  trips(): BusinessTrip[];
  employee(id: string): Employee | undefined;
  sites(): Pick<Site, 'id' | 'name'>[];
  carParks(): Pick<CarPark, 'id' | 'name' | 'siteId'>[];
  config(): CompanyConfig;
  /** P5's notify(): the Home card and the e-mail, per the person's choice. */
  notify(n: News): void;
  newId(prefix: 'FV-' | 'FB-' | 'VB-' | 'DR-'): string;
  now(): IsoDateTime;
  today(): IsoDate;
  isWorkingDay(d: IsoDate): boolean;
  /** Marc (run 3): a desk user's name, to say who entered an off-service period or a damage report. Absent: the id is shown. */
  deskUserName?(id: DeskUserId): string | undefined;
}

/** An answer the route turns into an HTTP error. */
export class FleetDeskError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const BLOCK_REASONS: BlockReason[] = ['service', 'inspection', 'damage', 'tyres', 'other'];
const KINDS: FleetVehicleKind[] = ['car', 'ev', 'van', 'ebike', 'cargoBike'];
const DRIVEN: FleetVehicleKind[] = ['car', 'ev', 'van'];
const ref = (key: string, fallback: string, params?: TextRef['params']): TextRef => ({ key, fallback, ...(params ? { params } : {}) });
const L = (en: string, fr: string, de: string, it: string): Localized => ({ en, fr, de, it });

/** Local wall time with the company's offset ("2026-12-17T07:00:00+01:00"). */
export function localAt(date: IsoDate, time: string, tz: string): IsoDateTime {
  return `${date}T${time}:00${tzOffset(date, time, tz)}`;
}

/** Monday of the week of a date. */
export function mondayOf(d: IsoDate): IsoDate {
  const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
  return addDays(d, wd === 0 ? -6 : 1 - wd);
}

/** "I. Bovet" (the desk sees names; never shown to other employees). */
const shortName = (e: Pick<Employee, 'firstName' | 'lastName'> | undefined, id: string) => (e ? `${e.firstName.slice(0, 1)}. ${e.lastName}` : id);
const hm = (t: IsoDateTime) => t.slice(11, 16);

export function fleetDeskOps(s: FleetDeskStore) {
  /** A new id no record uses yet (the store's counter may start below the demo file's ids). */
  const fresh = (prefix: 'FV-' | 'FB-' | 'VB-' | 'DR-'): string => {
    const taken = (id: string) =>
      prefix === 'FV-' ? s.vehicles().some((x) => x.id === id) : prefix === 'FB-' ? s.bookings().some((x) => x.id === id) : prefix === 'VB-' ? s.blocks().some((x) => x.id === id) : s.damage().some((x) => x.id === id);
    for (let i = 0; i < 100_000; i++) {
      const id = s.newId(prefix);
      if (!taken(id)) return id;
    }
    throw new Error(`No free ${prefix} id`);
  };
  const policy = (): TravelPolicy => travelPolicyOf(s.config());
  const tz = () => s.config().timezone;
  const state = (): FleetState => ({ vehicles: s.vehicles().filter((v) => v.status === 'active'), bookings: s.bookings(), blocks: s.blocks(), policy: policy(), damage: s.damage() });
  const category = (id: string): FleetCategory => policy().categories.find((c) => c.id === id) ?? { id, label: L(id, id, id, id), kind: 'car' };
  const siteName = (id: string) => s.sites().find((x) => x.id === id)?.name ?? id;
  const carParkName = (id: string) => s.carParks().find((x) => x.id === id)?.name ?? id;
  const vehicle = (id: string): FleetVehicle => {
    const v = s.vehicles().find((x) => x.id === id);
    if (!v) throw new FleetDeskError(404, 'notFound', `No vehicle ${id}`);
    return v;
  };
  const booking = (id: string): FleetBooking => {
    const b = s.bookings().find((x) => x.id === id);
    if (!b) throw new FleetDeskError(404, 'notFound', `No fleet booking ${id}`);
    return b;
  };
  const who = (id: string): FleetWho => {
    const e = s.employee(id);
    return { id, name: e ? `${e.firstName} ${e.lastName}` : id, department: e?.department ?? '', ...(e ? { siteName: siteName(e.siteId) } : {}) };
  };
  const deskName = (id: DeskUserId) => s.deskUserName?.(id) ?? id;
  const tripTo = (b: Pick<FleetBooking, 'tripId' | 'purpose'>): string | undefined => {
    const t = b.tripId ? s.trips().find((x) => x.id === b.tripId) : undefined;
    return t ? t.to.label.split(',').pop()!.trim() : b.purpose;
  };
  const nowMs = () => ms(s.now());
  /**
   * PR 200 review: a return can be checked only until the vehicle goes out again (a later booking picked it up):
   * after that the bay, the key and the odometer say nothing about this return any more.
   */
  const outAgain = (bk: FleetBooking, all: readonly FleetBooking[]) => {
    const end = bk.returned?.at ?? bk.to;
    return all.some((x) => x.id !== bk.id && x.vehicleId === bk.vehicleId && !!x.checkOut && ms(x.checkOut.at) > ms(end));
  };
  const blockNow = (vehicleId: string) => s.blocks().find((b) => b.vehicleId === vehicleId && b.status === 'applied' && ms(b.from) <= nowMs() && (b.to === null || ms(b.to) > nowMs()));
  const isLate = (b: FleetBooking) => b.status === 'out' && ms(b.to) < nowMs();
  const due = (v: FleetVehicle): FleetVehicleRow['due'] => {
    const out: FleetVehicleRow['due'] = [];
    if (v.mfkDue) out.push({ kind: 'mfk', on: v.mfkDue });
    if (v.serviceDue) out.push({ kind: 'service', ...(v.serviceDue.on ? { on: v.serviceDue.on } : {}), ...(v.serviceDue.atKm !== undefined ? { inKm: v.serviceDue.atKm - v.odometerKm } : {}) });
    return out;
  };
  /**
   * What is due within 30 days or 1,000 km and not yet planned. Planned = an applied block of the
   * matching reason (MFK: inspection, service: service) that has not ended and starts by the due
   * date. `by` says which limit made it due, so the to-do line names the right one.
   */
  const dueNow = (v: FleetVehicle): (FleetVehicleRow['due'][number] & { by: 'date' | 'km' })[] => {
    const soon = addDays(s.today(), 30);
    return due(v).flatMap((d) => {
      const by = d.on && d.on <= soon ? ('date' as const) : d.inKm !== undefined && d.inKm <= 1000 ? ('km' as const) : null;
      if (!by || d.kind === 'tyres') return [];
      const reason = d.kind === 'mfk' ? 'inspection' : 'service';
      const planned = s.blocks().some((b) => b.vehicleId === v.id && b.status === 'applied' && b.reason === reason && (b.to === null || ms(b.to) > nowMs()) && (by !== 'date' || b.from.slice(0, 10) <= d.on!));
      return planned ? [] : [{ ...d, by }];
    });
  };
  const dueSoon = (v: FleetVehicle) => dueNow(v).length > 0;

  const say = (b: FleetBooking, title: Localized, body: Localized) =>
    // R5 (N-07): every change here is the desk's: its news is signed by the desk.
    s.notify({ employeeId: b.employeeId, kind: 'fleet', title, body, fleetBookingId: b.id, from: 'desk' });
  /** "Tue 15 Dec, 08:00–12:00" in the person's language (the booking's local day). */
  const when = (b: Pick<FleetBooking, 'from' | 'to'>, lang: Lang = 'en') => `${fmtDate(b.from.slice(0, 10), lang, { weekday: 'short', today: s.today() })}, ${hm(b.from)}–${hm(b.to)}`;
  const tellMoved = (b: FleetBooking, to: FleetVehicle) => {
    const where = `${carParkName(to.carParkId)}${to.space ? `, ${to.space}` : ''}`;
    say(
      b,
      L('Your fleet vehicle changed', 'Votre véhicule de la flotte a changé', 'Ihr Flottenfahrzeug wurde geändert', 'Il vostro veicolo della flotta è cambiato'),
      L(
        `${when(b)}: you now take the ${to.name}, at ${where}.`,
        `${when(b, 'fr')} : vous prenez maintenant la ${to.name}, à ${where}.`,
        `${when(b, 'de')}: Sie nehmen jetzt den ${to.name}, ${where}.`,
        `${when(b, 'it')}: ora prendete la ${to.name}, a ${where}.`,
      ),
    );
  };
  const tellCancelled = (b: FleetBooking) =>
    say(
      b,
      L('Your fleet vehicle booking is cancelled', 'Votre réservation de véhicule est annulée', 'Ihre Fahrzeugbuchung ist storniert', 'La vostra prenotazione del veicolo è annullata'),
      L(
        `${when(b)}: the vehicle is off service and no other one of the same kind is free. Search the trip again or ask the mobility desk.`,
        `${when(b, 'fr')} : le véhicule est hors service et aucun autre du même type n’est libre. Relancez la recherche ou demandez au bureau mobilité.`,
        `${when(b, 'de')}: Das Fahrzeug ist ausser Betrieb und kein gleichartiges ist frei. Suchen Sie die Reise neu oder fragen Sie das Mobilitätsbüro.`,
        `${when(b, 'it')}: il veicolo è fuori servizio e nessun altro dello stesso tipo è libero. Rifate la ricerca o chiedete all’ufficio mobilità.`,
      ),
    );

  // ------------------------------------------------------------------ A15 calendar

  const calendar = (q: { siteId?: string; kind?: string; from?: IsoDate; to?: IsoDate }): FleetCalendar => {
    const p = policy();
    const day = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
    if ((q.from && !day.test(q.from)) || (q.to && !day.test(q.to))) throw new FleetDeskError(400, 'badRequest', 'from and to are dates (YYYY-MM-DD)');
    const from = q.from ?? mondayOf(s.today());
    const to = q.to ?? addDays(from, 4);
    if (addDays(from, 62) < to) throw new FleetDeskError(400, 'badRequest', 'Show at most 2 months');
    if (to < from) throw new FleetDeskError(400, 'badRequest', 'to must not be before from');
    const start = ms(localAt(from, '00:00', tz()));
    const end = ms(localAt(addDays(to, 1), '00:00', tz()));
    const vs = s
      .vehicles()
      .filter((v) => v.status === 'active' && (!q.siteId || v.siteId === q.siteId) && (!q.kind || v.kind === q.kind || category(v.categoryId).kind === q.kind))
      .sort(byShape);
    const ids = new Set(vs.map((v) => v.id));
    const inRange = (f: IsoDateTime, t: IsoDateTime | null) => ms(f) < end && (t === null || ms(t) > start);
    const bookings = s.bookings().filter((b) => ids.has(b.vehicleId) && b.status !== 'cancelled' && inRange(b.from, b.to));
    const blocks = s.blocks().filter((b) => ids.has(b.vehicleId) && b.status === 'applied' && inRange(b.from, b.to));
    const recent = nowMs() - 24 * 3600_000;
    const rows: FleetCalendarRow[] = vs.map((v) => {
      const bars: FleetBar[] = [
        ...bookings
          .filter((b) => b.vehicleId === v.id)
          .map((b): FleetBar => {
            const look: FleetBar['look'] = isLate(b) ? 'late' : b.status === 'out' ? 'out' : b.moved?.length ? 'moved' : ms(b.createdAt) >= recent && ms(b.createdAt) <= nowMs() ? 'new' : 'booking';
            const to = tripTo(b);
            const e = s.employee(b.employeeId);
            const phone = e?.mobilePhone ?? e?.internalPhone;
            return {
              kind: 'booking',
              id: b.id,
              from: b.from,
              to: b.to,
              label: `${shortName(e, b.employeeId)}${to ? ` · ${to}` : ''}`,
              look,
              employeeId: b.employeeId,
              status: b.status,
              ...(e ? { lastName: e.lastName, department: e.department } : {}),
              ...(phone ? { phone } : {}),
              ...(b.purpose ? { purpose: b.purpose } : {}),
              ...(b.checkOut ? { pickedUpAt: b.checkOut.at } : {}),
              ...(b.returned ? { returnedAt: b.returned.at } : {}),
              booked: b.madeBy ? { at: b.madeBy.at, by: 'desk', deskName: deskName(b.madeBy.deskUserId) } : { at: b.createdAt, by: 'self', fromTrip: !!b.tripId },
            };
          }),
        ...blocks
          .filter((b) => b.vehicleId === v.id)
          .map((b): FleetBar => ({ kind: 'block', id: b.id, from: b.from, to: b.to ?? localAt(addDays(to, 1), '00:00', tz()), label: b.note ?? b.reason, look: 'offService', reason: b.reason })),
      ].sort((a, b) => a.from.localeCompare(b.from));
      return { vehicle: v, category: category(v.categoryId), siteName: siteName(v.siteId), bars, bookedPct: bookedPct(v.id, s.bookings(), from, to, p, s.isWorkingDay), shape: shapeOf(v.kind), electric: isElectric(v), now: nowOf(v) };
    });
    const st = state();
    const nowIso = s.now();
    const inAMinute = new Date(nowMs() + 60_000).toISOString();
    const freeNow = vs.filter((v) => isFree(v, { from: nowIso, to: inAMinute }, st)).length;
    const off = vs.filter((v) => blockNow(v.id));
    const damageOpen = s.damage().filter((d) => d.status === 'open' && ids.has(d.vehicleId));
    const dueVs = vs.filter(dueSoon);
    const lateBs = s.bookings().filter((b) => ids.has(b.vehicleId) && isLate(b));
    const openDamage = damageOpen.length;
    const inspection = dueVs.length;
    const late = lateBs.length;
    const vName = (id: string) => vs.find((v) => v.id === id)?.name ?? id;
    // What to do, said per vehicle, so the tile tells the desk what is needed (Cyprien, 10 Dec).
    const items: FleetCalendar['tiles']['needsYou']['items'] = [
      ...damageOpen.map((d) => ({ vehicleId: d.vehicleId, vehicleName: vName(d.vehicleId), kind: 'damage' as const, text: ref('fleet.todo.damage', `Damage to decide: ${d.description}`, { what: d.description }), damageId: d.id, ...(d.employeeId ? { employeeId: d.employeeId } : {}) })),
      ...lateBs.map((b) => {
        const name = shortName(s.employee(b.employeeId), b.employeeId);
        const day = b.to.slice(0, 10);
        return {
          vehicleId: b.vehicleId,
          vehicleName: vName(b.vehicleId),
          kind: 'late' as const,
          employeeId: b.employeeId,
          text: day === s.today() ? ref('fleet.todo.late', `Not back since ${hm(b.to)}: call ${name}`, { time: hm(b.to), name }) : ref('fleet.todo.lateDay', `Not back since ${day} ${hm(b.to)}: call ${name}`, { date: day, time: hm(b.to), name }),
        };
      }),
      ...dueVs.flatMap((v) =>
        dueNow(v).map((d) => {
          const what = d.kind === 'mfk' ? 'MFK inspection' : 'Service';
          const text =
            d.by === 'date'
              ? ref(`fleet.todo.${d.kind}On`, `${what} due ${d.on}: plan it (take off service)`, { date: d.on! })
              : d.inKm! > 0
                ? ref(`fleet.todo.${d.kind}Km`, `${what} due in ${d.inKm} km: plan it (take off service)`, { km: d.inKm! })
                : ref(`fleet.todo.${d.kind}KmOver`, `${what} overdue by ${-d.inKm!} km: plan it (take off service)`, { km: -d.inKm! });
          return { vehicleId: v.id, vehicleName: v.name, kind: 'due' as const, text };
        }),
      ),
    ];
    const pct = rows.length ? Math.round(rows.reduce((a, r) => a + r.bookedPct, 0) / rows.length) : 0;
    // Where pool cars park: spaces per car park, from the vehicles.
    const spaces = new Map<string, string[]>();
    for (const v of vs) if (v.space && v.poolId) spaces.set(v.carParkId, [...(spaces.get(v.carParkId) ?? []), v.space]);
    const list = [...spaces].map(([cp, xs]) => `${xs.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).join(', ')} (${carParkName(cp)})`).join('; ');
    return {
      from,
      to,
      dayFrom: p.fleet.dayFrom,
      dayTo: p.fleet.dayTo,
      rows,
      tiles: {
        freeNow: { free: freeNow, of: vs.length },
        offService: { count: off.length, ...(off.length ? { text: off.map((v) => `${v.name} (${blockNow(v.id)!.reason})`).join(', ') } : {}) },
        bookings: { count: bookings.filter((b) => b.status !== 'noShow').length, movedByDesk: bookings.filter((b) => b.moved?.length).length, ahead: s.bookings().filter((b) => (b.status === 'confirmed' || b.status === 'out') && ms(b.to) >= nowMs()).length },
        needsYou: { count: openDamage + inspection + late, damage: openDamage, inspectionDue: inspection, lateReturns: late, items },
        bookedPct: pct,
      },
      ...(list ? { spacesText: ref('fleet.spacesText', `Fleet cars use spaces ${list}.`, { list }) } : {}),
    };
  };

  // ------------------------------------------------------------------ A16 vehicles

  /** Fleet screens: a person the desk may call, with their phone and e-mail. */
  const driver = (id: string): FleetDriver => {
    const e = s.employee(id);
    const c = e ? contactOf(e) : undefined;
    return { ...who(id), ...(c && Object.keys(c).length ? { contact: c } : {}) };
  };
  /** Q9: open blocking damage, no block applied yet. */
  const heldByDamage = (vehicleId: string) => s.damage().some((d) => d.vehicleId === vehicleId && ms(d.at) <= nowMs() && stopsBookings(d, s.blocks()));
  const live = (b: FleetBooking) => b.status === 'confirmed' || b.status === 'out';
  /** The next booking that has not started yet. */
  const nextOf = (vehicleId: string): FleetBooking | undefined =>
    s
      .bookings()
      .filter((b) => b.vehicleId === vehicleId && b.status === 'confirmed' && ms(b.from) > nowMs())
      .sort((a, b) => a.from.localeCompare(b.from))[0];
  const nowOf = (v: FleetVehicle): FleetNow => {
    const bl = blockNow(v.id);
    if (bl) return { state: 'offService', text: ref(`fleet.now.offService.${bl.reason}`, `Off service: ${bl.reason}`, { until: bl.to?.slice(0, 10) ?? '' }), until: bl.to, reason: bl.reason };
    const out = s.bookings().find((b) => b.vehicleId === v.id && b.status === 'out');
    if (out) {
      const late = isLate(out);
      return { state: 'out', text: ref(late ? 'fleet.now.late' : 'fleet.now.out', `Out with ${shortName(s.employee(out.employeeId), out.employeeId)} until ${hm(out.to)}`, { name: shortName(s.employee(out.employeeId), out.employeeId), until: hm(out.to) }), ...(late ? { late } : {}), driver: driver(out.employeeId), until: out.to };
    }
    if (heldByDamage(v.id)) {
      return { state: 'offService', text: ref('fleet.now.offService.damage', 'Off service: damage', { until: '' }), until: null, reason: 'damage' };
    }
    const booked = s.bookings().find((b) => b.vehicleId === v.id && b.status === 'confirmed' && ms(b.from) <= nowMs() && ms(b.to) > nowMs());
    if (booked) return { state: 'booked', text: ref('fleet.now.booked', `Booked until ${hm(booked.to)}`, { until: hm(booked.to) }), driver: driver(booked.employeeId), until: booked.to };
    const next = nextOf(v.id);
    return { state: 'free', text: ref('fleet.now.free', 'Free now'), ...(next ? { until: next.from } : {}) };
  };
  const rowOf = (v: FleetVehicle): FleetVehicleRow => {
    const next = nextOf(v.id);
    const p = policy();
    return {
      vehicle: v,
      category: category(v.categoryId),
      siteName: siteName(v.siteId),
      carParkName: carParkName(v.carParkId),
      now: nowOf(v),
      bookedPct90: bookedPct(v.id, s.bookings(), addDays(s.today(), -90), s.today(), p, s.isWorkingDay),
      due: due(v),
      openDamage: s.damage().filter((d) => d.vehicleId === v.id && d.status === 'open').length,
      shape: shapeOf(v.kind),
      electric: isElectric(v),
      ...(next ? { next: { bookingId: next.id, from: next.from, to: next.to, who: who(next.employeeId) } } : {}),
      use90: usageOf(v, s.bookings(), addDays(s.today(), -90), s.today(), p, s.isWorkingDay),
    };
  };
  const SHAPES = ['car', 'van', 'ebike', 'cargoBike'] as const;
  /** Fleet screens: type, then site, then name, so same-type vehicles of a site sit together. */
  const byShape = (a: FleetVehicle, b: FleetVehicle) => SHAPES.indexOf(shapeOf(a.kind)) - SHAPES.indexOf(shapeOf(b.kind)) || siteName(a.siteId).localeCompare(siteName(b.siteId)) || a.name.localeCompare(b.name, 'en', { numeric: true });

  // ------------------------------------------------------------------ Fleet screens: header

  const overview = (q: { siteId?: string }): FleetOverview => {
    const vs = s.vehicles().filter((v) => v.status === 'active' && (!q.siteId || v.siteId === q.siteId));
    const ids = new Set(vs.map((v) => v.id));
    const st = state();
    const nowIso = s.now();
    const inAMinute = new Date(nowMs() + 60_000).toISOString();
    // Out = taken out, or booked now and not yet checked out (the car is with someone either way).
    const outs = s.bookings().filter((b) => ids.has(b.vehicleId) && (b.status === 'out' || (b.status === 'confirmed' && ms(b.from) <= nowMs() && ms(b.to) > nowMs())) && !blockNow(b.vehicleId));
    const backBy = outs.map((b) => b.to).sort().pop();
    const free = vs.filter((v) => isFree(v, { from: nowIso, to: inAMinute }, st));
    const today = s.today();
    const noBookingToday = free.filter((v) => !s.bookings().some((b) => b.vehicleId === v.id && live(b) && b.from.slice(0, 10) <= today && b.to.slice(0, 10) >= today && ms(b.to) > nowMs())).length;
    const off = vs.flatMap((v) => {
      const bl = blockNow(v.id);
      if (bl) return [{ vehicleId: v.id, name: v.name, until: bl.to, reason: bl.reason }];
      // Q9: blocking damage not yet turned into a block holds the vehicle too.
      return heldByDamage(v.id) && !outs.some((b) => b.vehicleId === v.id) ? [{ vehicleId: v.id, name: v.name, until: null, reason: 'damage' as const }] : [];
    });
    const base = (v: FleetVehicle) => ({ vehicleId: v.id, vehicleName: v.name, shape: shapeOf(v.kind), electric: isElectric(v), siteName: siteName(v.siteId), ...(v.space ? { space: v.space } : {}) });
    const vOf = (id: string) => vs.find((v) => v.id === id)!;
    const late: FleetNeed[] = outs.filter(isLate).map((b) => ({ ...base(vOf(b.vehicleId)), id: `late-${b.id}`, kind: 'late', bookingId: b.id, driver: driver(b.employeeId), since: b.to }));
    // Cyprien 14 Dec: returns past their time, the last 14 days, that the fleet manager has not checked.
    const since = nowMs() - 14 * 86_400_000;
    // PR 200 review: and not after the vehicle went out again (at most one row per vehicle, the last return).
    const allBookings = s.bookings();
    const toCheck: FleetNeed[] = allBookings
      .filter((b) => ids.has(b.vehicleId) && b.status === 'returned' && !b.check && ms(b.to) <= nowMs() && ms(b.to) >= since && !outAgain(b, allBookings))
      .sort((a, b) => a.to.localeCompare(b.to))
      .map((b) => ({ ...base(vOf(b.vehicleId)), id: `check-${b.id}`, kind: 'returnCheck', bookingId: b.id, driver: driver(b.employeeId), due: b.to, ...(b.returned ? { returnedAt: b.returned.at, declared: { odometerKm: b.returned.odometerKm, keyReturned: b.returned.keyReturned } } : {}) }));
    // Licence check at pick-up (Cyprien 14 Dec): bookings of the next 7 days whose driver must still show their licence.
    const week = nowMs() + 7 * 86_400_000;
    const licence: FleetNeed[] = allBookings
      .filter((b) => ids.has(b.vehicleId) && b.status === 'confirmed' && ms(b.from) <= week && ms(b.from) + KEY_WINDOW_AFTER_MIN * 60_000 > nowMs())
      .flatMap((b) => {
        const c = licenceCheckDue(s.employee(b.employeeId), vOf(b.vehicleId), b, s.config(), s.now());
        return c ? [{ ...base(vOf(b.vehicleId)), id: `licence-${b.id}`, kind: 'licence' as const, bookingId: b.id, driver: driver(b.employeeId), from: b.from, dueBy: c.dueBy, late: c.late, reason: c.reason, need: c.need }] : [];
      })
      .sort((a, b) => (a as { dueBy: string }).dueBy.localeCompare((b as { dueBy: string }).dueBy));
    const damage: FleetNeed[] = s
      .damage()
      .filter((d) => d.status === 'open' && ids.has(d.vehicleId))
      .sort((a, b) => b.at.localeCompare(a.at))
      .map((d) => {
        const v = vOf(d.vehicleId);
        const ended = s
          .bookings()
          .filter((b) => b.vehicleId === d.vehicleId && b.status === 'returned' && ms(b.returned?.at ?? b.to) <= ms(d.at))
          .sort((a, b) => (b.returned?.at ?? b.to).localeCompare(a.returned?.at ?? a.to))[0];
        const own = d.bookingId ? s.bookings().find((b) => b.id === d.bookingId) : undefined;
        const last = own ?? ended;
        const km = last ? kmDriven(last) : null;
        const bl = d.blockId ? s.blocks().find((b) => b.id === d.blockId) : undefined;
        const out = s.bookings().find((b) => b.vehicleId === d.vehicleId && (b.status === 'out' || (b.status === 'confirmed' && ms(b.from) <= nowMs() && ms(b.to) > nowMs())));
        return {
          ...base(v),
          id: `damage-${d.id}`,
          kind: 'damage',
          damageId: d.id,
          severity: d.severity,
          description: d.description,
          at: d.at,
          ...(d.employeeId ? { reportedBy: driver(d.employeeId) } : {}),
          ...(last ? { lastTrip: { bookingId: last.id, from: last.checkOut?.at ?? last.from, to: last.returned?.at ?? last.to, driver: driver(last.employeeId), ...(km !== null ? { km } : {}) } } : {}),
          photoUrls: d.photos.map((f) => s.fileUrl?.(f)).filter((u): u is string => !!u),
          ...(bl ? { block: { id: bl.id, from: bl.from, to: bl.to, status: bl.status } } : {}),
          stopsBookings: stopsBookings(d, s.blocks()),
          ...(out ? { inUse: { driver: driver(out.employeeId), until: out.to } } : {}),
        };
      });
    const dueNeeds: FleetNeed[] = vs.flatMap((v) => dueNow(v).flatMap((d) => (d.kind === 'tyres' ? [] : [{ ...base(v), id: `due-${v.id}-${d.kind}`, kind: 'due' as const, due: d.kind, ...(d.on ? { on: d.on } : {}), ...(d.inKm !== undefined ? { inKm: d.inKm } : {}), by: d.by }])));
    const drafts: FleetNeed[] = s
      .blocks()
      .filter((b) => b.status === 'draft' && ids.has(b.vehicleId) && (b.to === null || ms(b.to) > nowMs()))
      .map((b) => ({ ...base(vOf(b.vehicleId)), id: `draft-${b.id}`, kind: 'draftBlock', blockId: b.id, from: b.from, to: b.to, reason: b.reason, clashes: clashingBookings(b, st).length }));
    const urgent = (n: FleetNeed) => (n.kind === 'damage' && n.severity === 'blocks' ? 0 : 1);
    const counts: Partial<Record<(typeof SHAPES)[number], number>> = {};
    for (const v of vs) counts[shapeOf(v.kind)] = (counts[shapeOf(v.kind)] ?? 0) + 1;
    return {
      vehicles: vs.length,
      byShape: counts,
      out: { count: outs.length, late: late.length, ...(backBy ? { backBy } : {}) },
      free: { count: free.length, noBookingToday },
      offService: { count: off.length, vehicles: off },
      needsYou: [...late, ...[...damage].sort((a, b) => urgent(a) - urgent(b)).filter((n) => urgent(n) === 0), ...licence, ...toCheck, ...dueNeeds, ...drafts, ...damage.filter((n) => urgent(n) === 1)],
    };
  };
  const vehicleRows = (q: { siteId?: string }): FleetVehicleRow[] =>
    s
      .vehicles()
      .filter((v) => !q.siteId || v.siteId === q.siteId)
      .sort((a, b) => (a.status === b.status ? 0 : a.status === 'retired' ? 1 : -1) || byShape(a, b))
      .map(rowOf);

  const vehicleDetail = (id: string): VehicleDetail => {
    const v = vehicle(id);
    const mine = s.bookings().filter((b) => b.vehicleId === id);
    const today = s.today();
    const last90 = mine.filter((b) => b.from.slice(0, 10) >= addDays(today, -90) && b.from.slice(0, 10) <= today);
    const damage = s.damage().filter((d) => d.vehicleId === id).sort((a, b) => b.at.localeCompare(a.at));
    return {
      vehicle: v,
      category: category(v.categoryId),
      siteName: siteName(v.siteId),
      carParkName: carParkName(v.carParkId),
      ...(v.status === 'active' ? { now: nowOf(v) } : {}),
      shape: shapeOf(v.kind),
      electric: isElectric(v),
      use90: usageOf(v, s.bookings(), addDays(today, -90), today, policy(), s.isWorkingDay),
      upcoming: mine
        .filter((b) => (b.status === 'confirmed' || b.status === 'out') && ms(b.to) >= nowMs())
        .sort((a, b) => a.from.localeCompare(b.from))
        .map((b) => ({ ...b, who: who(b.employeeId) })),
      blocks: s.blocks().filter((b) => b.vehicleId === id && b.status !== 'cancelled').sort((a, b) => b.from.localeCompare(a.from)),
      lastTrips: mine
        .filter((b) => b.status === 'returned')
        .sort((a, b) => b.from.localeCompare(a.from))
        .slice(0, 10)
        .map((b) => {
          const km = kmDriven(b);
          const d = damage.find((x) => x.bookingId === b.id);
          const to = tripTo(b);
          // Marc (run 3): damage seen on the car (on no booking) after this trip and before the next one taken out.
          const end = ms(b.returned?.at ?? b.to);
          const nextStart = mine
            .filter((x) => x.id !== b.id && (x.status === 'out' || x.status === 'returned') && ms(x.checkOut?.at ?? x.from) >= end)
            .map((x) => ms(x.checkOut?.at ?? x.from))
            .sort((x, y) => x - y)[0];
          const after = damage
            .filter((x) => !x.bookingId && ms(x.at) >= end && (nextStart === undefined || ms(x.at) < nextStart))
            .map((x) => ({ id: x.id, description: x.description, at: x.at }));
          return {
            bookingId: b.id,
            day: b.from.slice(0, 10),
            from: b.checkOut?.at ?? b.from,
            to: b.returned?.at ?? b.to,
            who: who(b.employeeId),
            ...(to ? { toLabel: to } : {}),
            ...(km !== null ? { km } : {}),
            ...(d ? { damage: d.description } : {}),
            ...(after.length ? { damageAfter: after } : {}),
          };
        }),
      damage,
      // R5 (N-06): who reported each damage, on which booking, and its photos.
      damageFacts: Object.fromEntries(
        damage.map((d) => {
          const b = d.bookingId ? s.bookings().find((x) => x.id === d.bookingId) : undefined;
          const photoUrls = d.photos.map((f) => s.fileUrl?.(f)).filter((u): u is string => !!u);
          return [
            d.id,
            {
              ...(d.employeeId ? { who: who(d.employeeId) } : {}),
              ...(b ? { booking: { id: b.id, from: b.from, to: b.to, vehicleId: b.vehicleId } } : {}),
              photoUrls,
              ...(d.enteredBy ? { enteredBy: deskName(d.enteredBy) } : {}),
              ...(d.closedBy ? { closedBy: deskName(d.closedBy) } : {}),
              ...(d.corrections?.length ? { corrections: d.corrections.map((c) => ({ at: c.at, byName: deskName(c.by), description: c.description })) } : {}),
            },
          ];
        }),
      ),
      // Marc (run 3): who entered each off-service period, and when.
      blockFacts: Object.fromEntries(s.blocks().filter((b) => b.vehicleId === id && b.by).map((b) => [b.id, { byName: deskName(b.by), at: b.createdAt }])),
      due: due(v),
      bookableByText:
        v.bookableByText ??
        (v.bookableBy
          ? ref('fleet.bookable.rule', 'Staff the vehicle rule allows; the desk sees the driving licence before pick-up')
          : DRIVEN.includes(v.kind)
            ? ref('fleet.bookable.licence', 'All staff; the desk sees the driving licence before pick-up')
            : ref('fleet.bookable.all', 'All staff')),
      last90: {
        bookedPct: bookedPct(id, s.bookings(), addDays(today, -90), today, policy(), s.isWorkingDay),
        km: last90.reduce((a, b) => a + (kmDriven(b) ?? 0), 0),
        costPerKmChf: v.internalPrice.perKmChf,
        noShows: last90.filter((b) => b.status === 'noShow').length,
      },
    };
  };

  const vehicleProblem = (b: FleetVehicleBody | undefined): string | null => {
    if (!b || typeof b !== 'object') return 'A vehicle is required';
    if (!b.name?.trim()) return 'The vehicle needs a name';
    if (!KINDS.includes(b.kind)) return `kind is one of ${KINDS.join(', ')}`;
    if (b.energy != null && !['electric', 'hybrid', 'petrol', 'diesel'].includes(b.energy)) return 'energy is electric, hybrid, petrol or diesel';
    if (!policy().categories.some((c) => c.id === b.categoryId)) return `No vehicle category ${b.categoryId} in the travel policy`;
    if (!s.sites().some((x) => x.id === b.siteId)) return `No site ${b.siteId}`;
    if (!s.carParks().some((x) => x.id === b.carParkId)) return `No car park ${b.carParkId}`;
    const price = b.internalPrice?.perKmChf;
    if (typeof price !== 'number' || !Number.isFinite(price) || price < 0) return 'internalPrice.perKmChf must be a number, 0 or more';
    if (!b.keys?.kind) return 'keys.kind is reception, keyBox or digital';
    return null;
  };
  /** B2 (Y16, R9): the same plate or the same space of a car park twice (a form sent twice made FV-0001 and FV-0004). */
  const duplicateProblem = (b: Pick<FleetVehicle, 'plate' | 'space' | 'carParkId' | 'status'>, id?: string): string | null => {
    const others = s.vehicles().filter((v) => v.id !== id && v.status === 'active');
    const plate = b.plate ? plateKey(b.plate) : '';
    const samePlate = plate ? others.find((v) => v.plate && plateKey(v.plate) === plate) : undefined;
    if (samePlate) return `Plate ${b.plate} is already on ${samePlate.name} (${samePlate.id})`;
    const space = b.space?.trim().toLowerCase();
    const sameSpace = space ? others.find((v) => v.carParkId === b.carParkId && v.space?.trim().toLowerCase() === space) : undefined;
    if (sameSpace && b.status !== 'retired') return `Space ${b.space} is already ${sameSpace.name}'s (${sameSpace.id})`;
    return null;
  };
  /** A field sent as null is cleared (JSON drops undefined, so the desk sends null to remove a plate or a date). */
  const withoutNulls = <T extends object>(x: T): { [K in keyof T]: Exclude<T[K], null> } => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null)) as { [K in keyof T]: Exclude<T[K], null> };
  const createVehicle = (body: FleetVehicleBody): FleetVehicle => {
    const b = withoutNulls(body);
    const p = vehicleProblem(b);
    if (p) throw new FleetDeskError(400, 'badRequest', p);
    const { odometerKm, ...rest } = b;
    const v: FleetVehicle = { ...rest, id: fresh('FV-'), odometerKm: odometerKm ?? 0, features: b.features ?? [], status: b.status ?? 'active' };
    const dup = duplicateProblem(v);
    if (dup) throw new FleetDeskError(409, 'duplicate', dup);
    s.putVehicle(v);
    return v;
  };
  const updateVehicle = (id: string, b: FleetVehicleBody): FleetVehicle => {
    const old = vehicle(id);
    const v: FleetVehicle = withoutNulls({ ...old, ...b, id, odometerKm: b.odometerKm ?? old.odometerKm });
    const p = vehicleProblem(v);
    if (p) throw new FleetDeskError(400, 'badRequest', p);
    const dup = v.status === 'active' ? duplicateProblem(v, id) : null;
    if (dup) throw new FleetDeskError(409, 'duplicate', dup);
    if (v.categoryId !== old.categoryId && s.bookings().some((x) => x.vehicleId === id && x.status === 'confirmed' && x.categoryId === old.categoryId))
      throw new FleetDeskError(409, 'hasBookings', `${old.name} has bookings for its category: move them first`);
    if (v.status !== 'active' && old.status === 'active' && s.bookings().some((x) => x.vehicleId === id && (x.status === 'confirmed' || x.status === 'out')))
      throw new FleetDeskError(409, 'hasBookings', `${old.name} has bookings: take it off service until further notice first, which moves them`);
    s.putVehicle(v);
    return v;
  };

  // ------------------------------------------------------------------ damage

  const damageProblem = (b: DamageBody | undefined) => (!b?.description?.trim() ? 'Say what is damaged' : !['minor', 'blocks'].includes(b.severity) ? 'severity is minor or blocks' : null);
  const deskDamage = (vehicleId: string, b: DamageBody, by?: DeskUserId): DamageReport => {
    vehicle(vehicleId);
    const p = damageProblem(b);
    if (p) throw new FleetDeskError(400, 'badRequest', p);
    const d: DamageReport = { id: fresh('DR-'), vehicleId, at: s.now(), description: b.description.trim(), photos: b.photos ?? [], severity: b.severity, status: 'open', ...(by ? { enteredBy: by } : {}) };
    s.putDamage(d);
    return d;
  };
  /**
   * Cyprien 14 Dec: the fleet manager's return check, once the return time passed: is the car in its bay,
   * the key in the box, the odometer, the state. A car still "out" in the app but found in its bay is
   * returned by the check; damage found opens a report on the booking.
   */
  const checkReturn = (id: string, b: ReturnCheckBody | undefined, by: DeskUserId): FleetBooking => {
    const bk = booking(id);
    if (bk.check) throw new FleetDeskError(409, 'checked', `This return was checked on ${fmtDate(bk.check.at.slice(0, 10), 'en')}`);
    if (bk.status !== 'out' && bk.status !== 'returned') throw new FleetDeskError(409, 'notOut', `This booking is ${bk.status}`);
    if (bk.status === 'out' && ms(bk.to) > nowMs()) throw new FleetDeskError(409, 'notYet', 'The return time has not passed yet');
    if (bk.status === 'returned' && outAgain(bk, s.bookings())) throw new FleetDeskError(409, 'outAgain', 'The vehicle went out again since this return: there is nothing left to check');
    if (!b || typeof b.carThere !== 'boolean' || typeof b.keyInBox !== 'boolean') throw new FleetDeskError(400, 'badRequest', 'Say whether the car is there and the key in the box');
    if (!['ok', 'dirty', 'damage'].includes(b.condition)) throw new FleetDeskError(400, 'badRequest', 'condition is ok, dirty or damage');
    const v = vehicle(bk.vehicleId);
    const start = bk.checkOut?.odometerKm ?? 0;
    if (!b.carThere) {
      // Not in its bay: nothing to check yet. The driver is asked to bring it back; the row stays in Needs you.
      say(
        bk,
        { fr: `${v.name}: pas à sa place`, en: `${v.name}: not in its bay`, de: `${v.name}: nicht auf seinem Platz`, it: `${v.name}: non al suo posto` },
        {
          fr: `Le véhicule n’est pas à sa place (retour prévu ${when(bk, 'fr')}). Ramenez-le et rendez la clé, ou appelez le service flotte.`,
          en: `The vehicle is not in its bay (due back ${when(bk, 'en')}). Bring it back and return the key, or call the fleet desk.`,
          de: `Das Fahrzeug ist nicht auf seinem Platz (Rückgabe ${when(bk, 'de')}). Bringen Sie es zurück und geben Sie den Schlüssel ab, oder rufen Sie die Flotte an.`,
          it: `Il veicolo non è al suo posto (rientro previsto ${when(bk, 'it')}). Riportalo e restituisci la chiave, o chiama il servizio flotta.`,
        },
      );
      return bk;
    }
    {
      if (typeof b.odometerKm !== 'number' || !(b.odometerKm >= 0)) throw new FleetDeskError(400, 'badRequest', 'Read the odometer: the car is there');
      if (b.odometerKm < start) throw new FleetDeskError(400, 'badRequest', `The odometer read ${start} km at check-out: check the number`);
    }
    if (b.energyPct !== undefined && !(b.energyPct >= 0 && b.energyPct <= 100)) throw new FleetDeskError(400, 'badRequest', 'energyPct is 0 to 100');
    if (b.condition === 'damage' && !b.damage) throw new FleetDeskError(400, 'badRequest', 'Say what is damaged');
    const dmg = b.condition === 'damage' ? deskDamage(bk.vehicleId, { description: b.damage!.description, severity: b.damage!.severity }, by) : undefined;
    if (dmg) s.putDamage({ ...dmg, bookingId: bk.id });
    const km = b.carThere ? Math.round(b.odometerKm!) : undefined;
    const energy = b.energyPct !== undefined ? Math.round(b.energyPct) : undefined;
    let next: FleetBooking = { ...bk, ...(dmg ? { damageIds: [...(bk.damageIds ?? []), dmg.id] } : {}) };
    let returnedByCheck = false;
    if (bk.status === 'out' && b.carThere) {
      // The driver did not return it in the app: the check records the return as found.
      next = { ...next, status: 'returned', returned: { at: s.now(), odometerKm: km!, ...(energy !== undefined ? { energyPct: energy } : {}), keyReturned: b.keyInBox, note: 'Return recorded by the fleet check' } };
      next.chargeChf = internalCharge(next, v);
      returnedByCheck = true;
    }
    const gap = km !== undefined && bk.returned ? km - bk.returned.odometerKm : 0;
    next.check = {
      at: s.now(),
      by,
      carThere: b.carThere,
      keyInBox: b.keyInBox,
      ...(km !== undefined ? { odometerKm: km } : {}),
      ...(energy !== undefined ? { energyPct: energy } : {}),
      condition: b.condition,
      ...(b.note?.trim() ? { note: b.note.trim() } : {}),
      ...(dmg ? { damageId: dmg.id } : {}),
      ...(gap ? { odometerGapKm: gap } : {}),
      ...(returnedByCheck ? { returnedByCheck: true } : {}),
    };
    s.putBooking(next);
    // The fleet manager's reading is the vehicle's odometer from now on (it may correct the driver's).
    if (km !== undefined && km >= v.odometerKm - (gap < 0 ? -gap : 0)) s.putVehicle({ ...v, odometerKm: km, ...(energy !== undefined ? { energyPct: energy } : {}) });
    return next;
  };

  /** Marc (run 2): an open report's text or severity is corrected; what it said before stays on the record. */
  const correctDamage = (id: string, b: DamageCorrectBody, by: DeskUserId): DamageReport => {
    const d = s.damage().find((x) => x.id === id);
    if (!d) throw new FleetDeskError(404, 'notFound', `No damage report ${id}`);
    if (d.status !== 'open') throw new FleetDeskError(409, 'damageClosed', `Damage report ${id} is ${d.status}: only an open report is corrected`);
    const description = b?.description === undefined ? d.description : b.description.trim();
    const severity = b?.severity ?? d.severity;
    const p = damageProblem({ description, severity });
    if (p) throw new FleetDeskError(400, 'badRequest', p);
    if (description === d.description && severity === d.severity) return d;
    const next: DamageReport = { ...d, description, severity, corrections: [...(d.corrections ?? []), { at: s.now(), by, description: d.description, severity: d.severity }] };
    s.putDamage(next);
    return next;
  };

  // ------------------------------------------------------------------ blocks

  const blockProblem = (b: BlockBody | undefined): string | null => {
    if (!b || typeof b !== 'object') return 'A block is required';
    if (!s.vehicles().some((v) => v.id === b.vehicleId)) return `No vehicle ${b.vehicleId}`;
    if (!b.from || Number.isNaN(ms(b.from))) return 'from is a date and time';
    if (b.to !== null && (b.to === undefined || Number.isNaN(ms(b.to)) || ms(b.to) <= ms(b.from))) return 'to is after from, or null (until further notice)';
    if (!BLOCK_REASONS.includes(b.reason)) return `reason is one of ${BLOCK_REASONS.join(', ')}`;
    return null;
  };
  const checkBlock = (b: BlockBody | undefined): BlockBody => {
    const p = blockProblem(b);
    if (p) throw new FleetDeskError(400, 'badRequest', p);
    return b!;
  };
  const blockById = (id: string): VehicleBlock => {
    const b = s.blocks().find((x) => x.id === id);
    if (!b) throw new FleetDeskError(404, 'notFound', `No block ${id}`);
    return b;
  };
  const impact = (body: BlockBody, id?: string): BlockImpact => {
    const b = checkBlock(body);
    if (id) blockById(id);
    const v = vehicle(b.vehicleId);
    const clashes = blockImpact({ vehicleId: b.vehicleId, from: b.from, to: b.to }, state(), id);
    return {
      vehicleId: b.vehicleId,
      clashes: clashes.map((c) => {
        const to = tripTo(c.booking);
        return {
          booking: c.booking,
          who: who(c.booking.employeeId),
          ...(to ? { toLabel: to } : {}),
          moveTo: c.moveTo.map((x) => ({ vehicleId: x.id, name: x.name, siteName: siteName(x.siteId), sameSite: x.siteId === v.siteId })),
          proposed: c.proposed,
          ...(() => {
            const to = c.proposed.toVehicleId ? s.vehicles().find((x) => x.id === c.proposed.toVehicleId) : undefined;
            return to && to.siteId !== v.siteId ? { proposedOtherSite: siteName(to.siteId) } : {};
          })(),
        };
      }),
      text: clashes.length
        ? ref('fleet.block.clashes', `${clashes.length} bookings clash. Proposed: a free vehicle of the same kind.`, { n: clashes.length })
        : ref('fleet.block.noClash', 'No booking clashes.'),
    };
  };
  /** Applies a block: moves or cancels the clashing bookings, tells each person. */
  const apply = (block: VehicleBlock, fixes: BlockBody['fixes'], by: DeskUserId): VehicleBlock => {
    const res = applyBlock(block, fixes, state(), { now: s.now(), by });
    for (const b of res.bookings) {
      s.putBooking(b);
      if (b.status === 'cancelled') tellCancelled(b);
      else tellMoved(b, vehicle(b.vehicleId));
    }
    s.putBlock(res.block);
    return res.block;
  };
  const linkDamage = (block: VehicleBlock) => {
    if (!block.damageId) return;
    const d = s.damage().find((x) => x.id === block.damageId);
    if (d && d.blockId !== block.id) s.putDamage({ ...d, blockId: block.id });
  };
  const createBlock = (body: BlockBody, by: DeskUserId): VehicleBlock => {
    const b = checkBlock(body);
    if (b.damageId && !s.damage().some((d) => d.id === b.damageId)) throw new FleetDeskError(400, 'badRequest', `No damage report ${b.damageId}`);
    const block: VehicleBlock = {
      id: fresh('VB-'),
      vehicleId: b.vehicleId,
      from: b.from,
      to: b.to,
      reason: b.reason,
      ...(b.note?.trim() ? { note: b.note.trim() } : {}),
      ...(b.damageId ? { damageId: b.damageId } : {}),
      status: 'draft',
      createdAt: s.now(),
      by,
    };
    const out = b.apply ? apply(block, b.fixes, by) : (s.putBlock(block), block);
    linkDamage(out);
    return out;
  };
  /**
   * A draft changes freely (and may be applied). An applied block changes its end and note: a later
   * end moves or cancels the bookings it now hits; an earlier end frees the vehicle (moved bookings stay moved).
   */
  const updateBlock = (id: string, body: BlockBody, by: DeskUserId): VehicleBlock => {
    const old = blockById(id);
    const b = checkBlock({ ...body, vehicleId: body?.vehicleId ?? old.vehicleId });
    if (old.status === 'cancelled' || old.status === 'ended') throw new FleetDeskError(409, 'blockClosed', `Block ${id} is ${old.status}`);
    if (old.status === 'applied') {
      if (b.vehicleId !== old.vehicleId || b.from !== old.from) throw new FleetDeskError(409, 'blockApplied', 'An applied block keeps its vehicle and start: change its end, or cancel it and make another');
      const next: VehicleBlock = { ...old, to: b.to, reason: b.reason, ...(b.note !== undefined ? { note: b.note } : {}) };
      const done = apply(next, b.fixes, by);
      // Keep the record of how the first clashes were fixed, and when the block was first applied.
      const kept: VehicleBlock = { ...done, fixes: [...(old.fixes ?? []), ...(done.fixes ?? []).filter((f) => !(old.fixes ?? []).some((o) => o.bookingId === f.bookingId))], ...(old.appliedAt ? { appliedAt: old.appliedAt } : {}) };
      s.putBlock(kept);
      return kept;
    }
    const next: VehicleBlock = { ...old, vehicleId: b.vehicleId, from: b.from, to: b.to, reason: b.reason, ...(b.note !== undefined ? { note: b.note } : {}), ...(b.damageId ? { damageId: b.damageId } : {}) };
    const out = b.apply ? apply(next, b.fixes, by) : (s.putBlock(next), next);
    linkDamage(out);
    return out;
  };
  /** A draft or a block not started is cancelled; a started one ends now. Moved bookings stay where they went. */
  const cancelBlock = (id: string): VehicleBlock => {
    const old = blockById(id);
    if (old.status === 'cancelled' || old.status === 'ended') return old;
    const started = old.status === 'applied' && ms(old.from) <= nowMs();
    const next: VehicleBlock = started ? { ...old, status: 'ended', to: s.now() } : { ...old, status: 'cancelled' };
    s.putBlock(next);
    return next;
  };
  const listBlocks = (q: { vehicleId?: string }): VehicleBlock[] => s.blocks().filter((b) => !q.vehicleId || b.vehicleId === q.vehicleId).sort((a, b) => b.from.localeCompare(a.from));

  // ------------------------------------------------------------------ desk bookings

  const book = (body: DeskFleetBookingBody, by: DeskUserId): FleetBooking => {
    if (!body || typeof body !== 'object') throw new FleetDeskError(400, 'badRequest', 'A booking is required');
    const e = s.employee(body.employeeId);
    if (!e) throw new FleetDeskError(400, 'badRequest', `No employee ${body.employeeId}`);
    const cat = policy().categories.find((c) => c.id === body.categoryId);
    if (!cat) throw new FleetDeskError(400, 'badRequest', `No vehicle category ${body.categoryId}`);
    if (!body.from || !body.to || Number.isNaN(ms(body.from)) || Number.isNaN(ms(body.to)) || ms(body.to) <= ms(body.from)) throw new FleetDeskError(400, 'badRequest', 'from and to are dates and times, to after from');
    const w = { from: body.from, to: body.to };
    const p = windowProblem(w, cat.kind, policy());
    if (p) throw new FleetDeskError(400, 'badRequest', p);
    // Licence check at pick-up (Cyprien 14 Dec): no refusal here; the booking shows the check still due and holds the key.
    const st = state();
    let v: FleetVehicle | null;
    if (body.vehicleId) {
      v = vehicle(body.vehicleId);
      if (v.categoryId !== cat.id) throw new FleetDeskError(400, 'badRequest', `${v.name} is not a ${cat.id}`);
      if (!isFree(v, w, st)) throw new FleetDeskError(409, 'notFree', `${v.name} is not free then`);
    } else v = assignVehicle(cat.id, w, st, { siteId: e.siteId });
    if (!v) throw new FleetDeskError(409, 'noneFree', `No ${cat.id} free then`);
    // Y10 (run 4 F-03): a vehicle at another site is booked only once the desk said yes.
    if (v.siteId !== e.siteId && !body.otherSiteOk) throw new FleetDeskError(409, 'vehicleOtherSite', `${v.name}, ${carParkName(v.carParkId)}${v.space ? `, ${v.space}` : ''}`);
    const b: FleetBooking = {
      id: fresh('FB-'),
      categoryId: cat.id,
      vehicleId: v.id,
      employeeId: e.id,
      from: body.from,
      to: body.to,
      carParkId: v.carParkId,
      costCentre: body.costCentre?.trim() || e.costCentre,
      ...(body.purpose?.trim() ? { purpose: body.purpose.trim() } : {}),
      status: 'confirmed',
      createdAt: s.now(),
      madeBy: { deskUserId: by, at: s.now(), ...(body.channel ? { channel: body.channel } : {}) },
    };
    s.putBooking(b);
    const where = `${carParkName(v.carParkId)}${v.space ? `, ${v.space}` : ''}`;
    say(
      b,
      L('The mobility desk booked a fleet vehicle for you', 'Le bureau mobilité vous a réservé un véhicule', 'Das Mobilitätsbüro hat ein Fahrzeug für Sie gebucht', 'L’ufficio mobilità vi ha prenotato un veicolo'),
      L(`${when(b)}: ${v.name}, at ${where}.`, `${when(b, 'fr')} : ${v.name}, à ${where}.`, `${when(b, 'de')}: ${v.name}, ${where}.`, `${when(b, 'it')}: ${v.name}, a ${where}.`),
    );
    return b;
  };

  /** The desk moves a booking: another vehicle of the category (drag in the calendar) or other times. */
  const change = (id: string, body: DeskFleetBookingChange, by: DeskUserId): FleetBooking => {
    const old = booking(id);
    if (old.status !== 'confirmed' && !(old.status === 'out' && body?.to && !body.vehicleId && !body.from)) throw new FleetDeskError(409, 'notChangeable', `Booking ${id} is ${old.status}`);
    const v = body?.vehicleId ? vehicle(body.vehicleId) : vehicle(old.vehicleId);
    if (v.categoryId !== old.categoryId) throw new FleetDeskError(400, 'badRequest', `${v.name} is another kind of vehicle (${v.categoryId}); a booking moves within its category`);
    const w = { from: body?.from ?? old.from, to: body?.to ?? old.to };
    if (Number.isNaN(ms(w.from)) || Number.isNaN(ms(w.to)) || ms(w.to) <= ms(w.from)) throw new FleetDeskError(400, 'badRequest', 'to must be after from');
    const p = windowProblem(w, v.kind, policy());
    if (p) throw new FleetDeskError(400, 'badRequest', p);
    if (!isFree(v, w, state(), { bookingId: id })) throw new FleetDeskError(409, 'notFree', `${v.name} is not free then`);
    const moved = v.id !== old.vehicleId;
    const next: FleetBooking = {
      ...old,
      ...w,
      vehicleId: v.id,
      carParkId: v.carParkId,
      ...(moved ? { moved: [...(old.moved ?? []), { fromVehicleId: old.vehicleId, at: s.now(), by }] } : {}),
    };
    // R5 (N-07): a damage report stays with the vehicle it was about, not the booking's new vehicle.
    if (moved && old.damageIds?.length) {
      const kept = old.damageIds.filter((d) => s.damage().find((x) => x.id === d)?.vehicleId === v.id);
      if (kept.length) next.damageIds = kept;
      else delete next.damageIds;
    }
    s.putBooking(next);
    const changed = moved || w.from !== old.from || w.to !== old.to;
    if (changed && body?.notify !== false) {
      if (moved) tellMoved(next, v);
      else
        say(
          next,
          L('Your fleet vehicle booking changed', 'Votre réservation de véhicule a changé', 'Ihre Fahrzeugbuchung wurde geändert', 'La vostra prenotazione del veicolo è cambiata'),
          L(`${v.name}: now ${when(next)}.`, `${v.name} : maintenant ${when(next, 'fr')}.`, `${v.name}: neu ${when(next, 'de')}.`, `${v.name}: ora ${when(next, 'it')}.`),
        );
    }
    return next;
  };

  const cancel = (id: string, by: DeskUserId): FleetBooking => {
    const old = booking(id);
    if (old.status === 'cancelled') return old;
    if (old.status !== 'confirmed') throw new FleetDeskError(409, 'notChangeable', `Booking ${id} is ${old.status}`);
    const next: FleetBooking = { ...old, status: 'cancelled', cancelledAt: s.now(), cancelledBy: by };
    s.putBooking(next);
    say(
      next,
      L('Your fleet vehicle booking is cancelled', 'Votre réservation de véhicule est annulée', 'Ihre Fahrzeugbuchung ist storniert', 'La vostra prenotazione del veicolo è annullata'),
      L(`${when(next)}: the mobility desk cancelled it.`, `${when(next, 'fr')} : le bureau mobilité l’a annulée.`, `${when(next, 'de')}: Das Mobilitätsbüro hat sie storniert.`, `${when(next, 'it')}: l’ufficio mobilità l’ha annullata.`),
    );
    return next;
  };

  // ------------------------------------------------------------------ damage decision

  const decideDamage = (id: string, body: DamageDecideBody, by: DeskUserId): DamageReport => {
    const d = s.damage().find((x) => x.id === id);
    if (!d) throw new FleetDeskError(404, 'notFound', `No damage report ${id}`);
    if (!body || !['noted', 'repaired', 'block', 'reopen'].includes(body.action)) throw new FleetDeskError(400, 'badRequest', 'action is noted, repaired, block or reopen');
    if (body.action === 'reopen') {
      if (d.status === 'open') throw new FleetDeskError(409, 'alreadyOpen', 'This damage report is open');
      const { closedAt: _a, closedBy: _b, ...rest } = d;
      void _a;
      const next: DamageReport = { ...rest, status: 'open', reopenings: [...(d.reopenings ?? []), { at: s.now(), by, was: d.status, ...(d.closedBy ? { closedBy: d.closedBy } : {}) }] };
      s.putDamage(next);
      return next;
    }
    if (body.action === 'block') {
      if (!body.block) throw new FleetDeskError(400, 'badRequest', 'A block needs from, to and reason');
      const block = createBlock({ ...body.block, vehicleId: d.vehicleId, damageId: d.id }, by);
      const next = { ...s.damage().find((x) => x.id === id)!, blockId: block.id };
      s.putDamage(next);
      return next;
    }
    if (body.action === 'repaired' && d.blockId) {
      const bl = s.blocks().find((x) => x.id === d.blockId);
      if (bl && (bl.status === 'applied' || bl.status === 'draft') && (bl.to === null || ms(bl.to) > nowMs())) cancelBlock(bl.id);
    }
    const next: DamageReport = { ...d, status: body.action, closedAt: s.now(), closedBy: by };
    s.putDamage(next);
    return next;
  };

  /** B2 (Y16, R9): a vehicle added by mistake goes, until it has a booking, a block or a damage report (then: take it off service). */
  const deleteVehicle = (id: string): { ok: true } => {
    const v = vehicle(id);
    if (!s.removeVehicle) throw new FleetDeskError(409, 'cannotDelete', 'Vehicles cannot be deleted here');
    const bookings = s.bookings().filter((x) => x.vehicleId === id).length;
    const blocks = s.blocks().filter((x) => x.vehicleId === id).length;
    const damage = s.damage().filter((x) => x.vehicleId === id).length;
    if (bookings || blocks || damage) throw new FleetDeskError(409, 'vehicleUsed', `${v.name} has ${bookings} bookings, ${blocks} off-service periods and ${damage} damage reports: take it off service instead`);
    s.removeVehicle(id);
    return { ok: true };
  };
  return { calendar, overview, vehicleRows, vehicleDetail, createVehicle, updateVehicle, deleteVehicle, deskDamage, correctDamage, checkReturn, listBlocks, impact, createBlock, updateBlock, cancelBlock, book, change, cancel, decideDamage };
}
