/**
 * W0: the world's facts, the ones the tool does not hold. Built once from the demo fixtures and a
 * seed, never changed by the tool: the truth about where people live, their household, their car and
 * habits, their days off, and the company's customers with their contacts and the staff who visit
 * them. The tool only learns what people tell it (through the API).
 */
import type { CommuteRecord, Fixtures } from '@pareto/parking/fixtures';
import type { CarpoolProfile, Employee, IsoDate, LatLon, Vehicle } from '@pareto/parking/types';
import type { Place } from '@pareto/parking/types';
import { addDays } from '@pareto/parking/dates';
import { stream } from './rng.js';
import { shape, useCompany } from './company.js';

export type Mode = 'car' | 'pt' | 'bike' | 'walk';
export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export interface Person {
  id: string;
  name: string;
  siteId: string;
  department: string;
  language: string;
  contractPct: number;
  weekdays: Weekday[];
  /** First and last working day at the company (joiners, leavers). */
  employment: { from?: IsoDate; to?: IsoDate };
  start: string;
  shift?: string;
  /** Where they really live. `hr` is what the HR file says (may lack the number, or be wrong). */
  home: { street: string; postcode: string; town: string; location?: LatLon; hr: string; hrQuality: string; truthDiffers: boolean };
  household: { dependants: number; partnerWorks: boolean; schoolRun: boolean };
  car: { plate?: string; seats: number } | null;
  /** What they drive and ride (the tool learns it when they declare it). */
  vehicles: Vehicle[];
  /** Open to carpooling (the demo's corridors), as they would fill the form. */
  carpool?: Omit<CarpoolProfile, 'updatedAt'>;
  /** Reduced mobility, with a card to show. */
  reducedMobility: boolean;
  email: string;
  /** Moved home on this day (the world's truth follows the move). */
  movedOn?: IsoDate;
  /** The way they come when nothing else decides it, and how strongly. */
  habit: { mode: Mode; strength: number; carDaysPerWeek: number };
  /** Chance to work from home on a given worked day. */
  homeOffice: number;
  commute: CommuteRecord | null;
  /** Days off already planned (holidays, the Christmas week), working days only. */
  daysOff: Set<IsoDate>;
  /** Customers this person visits for work (W3). */
  accounts: string[];
  phone: string;
}

export interface Customer {
  placeId: string;
  name: string;
  kind: Place['kind'];
  town: string;
  location: LatLon;
  contact: { name: string; phone: string; email: string };
  /** People from the customer who come to Demo SA, with their car. */
  visitors: { name: string; plate: string }[];
  /** Demo SA staff who go there. */
  hostIds: string[];
  /** Trips there a month (all hosts together). */
  visitsPerMonth: number;
  /** Visits of theirs to Demo SA a month. */
  comesPerMonth: number;
}

export interface World {
  seed: number;
  people: Map<string, Person>;
  customers: Map<string, Customer>;
}

/** Where the HR file is known to be wrong, and what the person really says (sim people list, 13 Dec). */
const TRUTH: Record<string, { street: string; postcode: string; town: string }> = {
  'E-0020': { street: 'Chemin du Blessoney 3', postcode: '1092', town: 'Belmont-sur-Lausanne' },
  'E-0044': { street: 'Avenue de Gratta-Paille 5', postcode: '1018', town: 'Lausanne' },
};

const FIRST = ['Anne', 'Marc', 'Sandra', 'Pierre', 'Nicole', 'Thomas', 'Isabelle', 'Laurent', 'Sophie', 'Patrick', 'Claudia', 'Stefan', 'Martina', 'Olivier', 'Valérie', 'Reto'];
const LAST = ['Pittet', 'Rossier', 'Favre', 'Bonvin', 'Schmid', 'Chevalley', 'Meier', 'Jaquier', 'Brodard', 'Gerber', 'Monney', 'Vuilleumier', 'Kälin', 'Roulin', 'Perrin', 'Zbinden'];
const CANTON: Record<string, string> = { '1': 'VD', '2': 'NE', '3': 'BE', '4': 'BS', '6': 'LU', '8': 'ZH', '9': 'SG' };

function plateFor(postcode: string, n: number): string {
  const p = postcode || '1000';
  const canton = p.startsWith('16') || p.startsWith('17') || p.startsWith('15') ? 'FR' : p.startsWith('19') || p.startsWith('39') ? 'VS' : p.startsWith('12') ? 'GE' : (CANTON[p[0]!] ?? 'VD');
  return `${canton} ${String(100000 + (n % 899999)).replace(/(\d{3})(\d{3})/, '$1 $2')}`;
}

/** Places near the sites (added by the desk in year mode): trips there a month. */
export const LOCAL_PLACES: Omit<Place, 'id' | 'owner'>[] = [
  { name: 'CHUV, service des achats', kind: 'customer', address: 'Rue du Bugnon 46, 1011 Lausanne', town: 'Lausanne', location: { lat: 46.5255, lon: 6.6418 } },
  { name: 'EPFL Innovation Park', kind: 'customer', address: 'Route J.-D. Colladon, 1015 Lausanne', town: 'Ecublens', location: { lat: 46.5173, lon: 6.5627 } },
  { name: 'Prilly Techno SA', kind: 'customer', address: 'Route de Cossonay 40, 1008 Prilly', town: 'Prilly', location: { lat: 46.5362, lon: 6.6043 } },
  { name: 'Imprimerie du Flon SA', kind: 'supplier', address: 'Rue de Genève 7, 1003 Lausanne', town: 'Lausanne', location: { lat: 46.521, lon: 6.628 } },
  { name: 'Fiduciaire d’Ouchy Sàrl', kind: 'supplier', address: 'Avenue d’Ouchy 60, 1006 Lausanne', town: 'Lausanne', location: { lat: 46.509, lon: 6.627 } },
];
const LOCAL_VISITS: Record<string, number> = { 'CHUV, service des achats': 12, 'EPFL Innovation Park': 15, 'Prilly Techno SA': 9, 'Imprimerie du Flon SA': 6, 'Fiduciaire d’Ouchy Sàrl': 4 };

const DAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
export const weekdayOf = (d: IsoDate): Weekday => DAYS[new Date(`${d}T12:00:00Z`).getUTCDay()]!;

const HOME_OFFICE: Record<string, number> = { IT: 0.3, Finance: 0.22, HR: 0.2, Marketing: 0.25, Legal: 0.2, 'R&D': 0.2, Sales: 0.12, Operations: 0.04, Logistics: 0.02 };

/** The habit from the commute: car when PT takes far longer, PT when it is close, bike or walk when short. */
function habitOf(e: Employee, c: CommuteRecord | null, hasCar: boolean, seed: number): Person['habit'] {
  const r = stream(seed, e.id, 'habit');
  if (!c) return { mode: hasCar ? 'car' : 'pt', strength: 0.8, carDaysPerWeek: hasCar ? 4 : 0 };
  const ratio = c.ptCarRatio ?? (c.modes.pt && c.modes.car ? c.modes.pt.minutes / c.modes.car.minutes : 9);
  if (c.modes.walk && c.modes.walk.minutes <= 20 && r.chance(0.7)) return { mode: 'walk', strength: 0.8, carDaysPerWeek: 0 };
  const bikeMin = Math.min(c.modes.bike?.minutes ?? 999, c.modes.ebike?.minutes ?? 999);
  if (e.persona === 'cyclist' || (bikeMin <= 30 && r.chance(0.3))) return { mode: 'bike', strength: 0.7, carDaysPerWeek: 0 };
  if (!hasCar) return { mode: 'pt', strength: 0.9, carDaysPerWeek: 0 };
  // Calibration (13 Dec, Cyprien: the car parks must see some pressure): about a third of staff
  // drive by habit, as in Swiss regional centres; the worse the train, the more.
  if (ratio >= 1.6 || !c.modes.pt) return { mode: 'car', strength: 0.9, carDaysPerWeek: 5 };
  if (ratio >= 1.2) return r.chance(0.65) ? { mode: 'car', strength: 0.7, carDaysPerWeek: r.int(3, 5) } : { mode: 'pt', strength: 0.6, carDaysPerWeek: r.int(0, 2) };
  return r.chance(0.25) ? { mode: 'car', strength: 0.6, carDaysPerWeek: r.int(2, 4) } : { mode: 'pt', strength: 0.8, carDaysPerWeek: r.chance(0.2) ? 1 : 0 };
}

/** Days off for the run's span: the Christmas week for most, a week or two elsewhere, by contract. */
function daysOffOf(e: Employee, seed: number, from: IsoDate, to: IsoDate): Set<IsoDate> {
  const r = stream(seed, e.id, 'daysOff');
  const out = new Set<IsoDate>();
  const add = (a: IsoDate, n: number) => {
    for (let i = 0, d = a; i < n; i++, d = addDays(d, 1)) out.add(d);
  };
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    // Christmas: three in five take the week between, some the week before too.
    if (r.chance(0.6)) add(`${y}-12-28`, 4);
    if (r.chance(0.35)) add(`${y}-12-21`, 5);
    // Summer: two weeks in July or August.
    add(addDays(`${y}-07-01`, 7 * r.int(0, 7)), 14);
    // Spring and autumn: a week each, for most.
    if (r.chance(0.7)) add(addDays(`${y}-02-09`, 7 * r.int(0, 10)), 7);
    if (r.chance(0.7)) add(addDays(`${y}-09-21`, 7 * r.int(0, 6)), 7);
  }
  return out;
}

/**
 * The days a person really works. Shift rotas come from the HR file; otherwise the world draws them
 * from the contract: a 60 % contract works three days, and the days off fall on Mondays and Fridays
 * more than mid-week (the synthetic HR file spreads them unevenly, and the tool does not need them).
 */
const OFF_WEIGHT: Record<string, number> = { mon: 0.3, tue: 0.1, wed: 0.2, thu: 0.1, fri: 0.3 };
function weekdaysOf(e: Employee, seed: number): Weekday[] {
  const week: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri'];
  if (e.workPattern?.shiftId) return e.workPattern.weekdays as Weekday[];
  const days = Math.min(5, Math.max(1, Math.round((e.contractPct ?? 100) / 20)));
  const r = stream(seed, e.id, 'weekdays');
  const on = [...week];
  while (on.length > days) {
    const total = on.reduce((a, d) => a + OFF_WEIGHT[d]!, 0);
    let x = r.next() * total;
    const i = on.findIndex((d) => (x -= OFF_WEIGHT[d]!) <= 0);
    on.splice(i < 0 ? on.length - 1 : i, 1);
  }
  return on;
}

export function buildWorld(fx: Fixtures, seed: number, span: { from: IsoDate; to: IsoDate }): World {
  useCompany(fx);
  const commutes = new Map(fx.commutes.records.map((c) => [`${c.employeeId}|${c.siteId}`, c]));
  const people = new Map<string, Person>();
  fx.employees.employees.forEach((e, i) => {
    const r = stream(seed, e.id, 'person');
    const c = commutes.get(`${e.id}|${e.siteId}`) ?? null;
    const plate = e.vehicles?.find((v) => v.kind === 'car')?.plate ?? e.declared?.plates?.[0];
    const hasCar = !!plate || r.chance(0.55);
    const hr = `${e.home.address ?? ''}, ${e.home.postcode ?? ''} ${e.home.town ?? ''}`.trim();
    const fixed = shape.demoSa ? TRUTH[e.id] : undefined;
    // The HR file sometimes lacks the house number: the person knows it.
    const street = fixed?.street ?? (/\d/.test(e.home.address ?? '') ? e.home.address! : `${e.home.address || 'Route principale'} ${r.int(1, 48)}`);
    const dependants = e.declared?.dependants ?? (r.chance(0.35) ? r.int(1, 3) : 0);
    people.set(e.id, {
      id: e.id,
      name: `${e.firstName} ${e.lastName}`,
      siteId: e.siteId,
      department: e.department,
      language: e.language,
      contractPct: e.contractPct,
      weekdays: weekdaysOf(e, seed),
      // First day: HR's employment dates, else the hire date when it falls in the run (115 people join during 2026).
      employment: (() => {
        const from = e.employment?.from ?? (e.hr?.hiredOn && e.hr.hiredOn > span.from ? e.hr.hiredOn : undefined);
        return { ...(from ? { from } : {}), ...(e.employment?.to ? { to: e.employment.to } : {}) };
      })(),
      start: e.workPattern?.start ?? '08:00',
      ...(e.workPattern?.shiftId ? { shift: e.workPattern.shiftId } : {}),
      home: {
        street,
        postcode: fixed?.postcode ?? e.home.postcode ?? '',
        town: fixed?.town ?? e.home.town ?? '',
        ...(e.home.location ? { location: e.home.location } : {}),
        hr,
        hrQuality: e.home.quality ?? 'exact',
        truthDiffers: !!fixed || street !== e.home.address,
      },
      household: { dependants, partnerWorks: r.chance(0.7), schoolRun: dependants > 0 && r.chance(0.4) },
      car: hasCar ? { ...(plate ? { plate } : { plate: plateFor(e.home.postcode ?? '', i * 7919 + 13) }), seats: r.chance(0.1) ? 7 : 5 } : null,
      vehicles: e.vehicles?.length ? e.vehicles.map(({ checkedAt: _c, ...v }) => v) : hasCar ? [{ plate: plate ?? plateFor(e.home.postcode ?? '', i * 7919 + 13), kind: 'car' }] : [],
      ...(e.carpool?.optedIn ? { carpool: (({ updatedAt: _u, ...x }) => x)(e.carpool) } : {}),
      reducedMobility: !!e.declared?.reducedMobility || e.persona === 'reducedMobility',
      email: e.email,
      habit: habitOf(e, c, hasCar, seed),
      homeOffice: (HOME_OFFICE[e.department] ?? 0.1) * (e.workPattern?.shiftId ? 0 : 1),
      commute: c,
      daysOff: daysOffOf(e, seed, span.from, span.to),
      accounts: [],
      phone: `+41 ${r.pick(['21', '24', '26', '79', '78', '76'])} ${r.int(100, 999)} ${r.int(10, 99)} ${r.int(10, 99)}`,
    });
  });

  // Customers, suppliers and the other site: the company's places, with a contact, visitors and a team that goes there.
  const customers = new Map<string, Customer>();
  const trips = fx.fleet?.trips ?? [];
  const all = [...people.values()];
  const load = new Map<string, number>();
  const placeList = (fx.fleet?.places ?? []).filter((x) => x.owner === 'company' && (x.kind === 'customer' || x.kind === 'supplier' || x.kind === 'site'));
  // Other demo companies have no trip history: trips a month from the staff, spread over their places.
  const perPlace = Math.min(15, Math.max(2, Math.round((all.length * 0.6) / Math.max(1, placeList.filter((x) => x.kind !== 'site').length))));
  for (const p of placeList) {
    const r = stream(seed, p.id, 'customer');
    const name = () => `${r.pick(FIRST)} ${r.pick(LAST)}`;
    const site = p.kind === 'site';
    // The other site: staff of this site go there for meetings (HQ <-> Renens, often by pool e-bike).
    const siteId = site ? siteOfPlace(fx, p) : undefined;
    const contactName = p.contact?.name ?? name();
    const domain = p.name.toLowerCase().replace(/\b(sa|sàrl|ag|gmbh)\b/g, '').normalize('NFD').replace(/[^a-z]/g, '') || 'client';
    const past = trips.filter((t) => t.to.placeId === p.id);
    // Hosts (world run 13 Dec: one person made 170 trips): up to three who went before, then a team
    // of the departments that deal with them, the least busy first, so the trips spread.
    const depts = site ? ['IT', 'Finance', 'HR', 'Operations', 'R&D', 'Marketing', 'Sales', 'Logistics'] : p.kind === 'supplier' ? ['Operations', 'Logistics', 'Finance'] : ['Sales', 'Operations', 'R&D'];
    const usual = all.filter((x) => depts.includes(x.department) && (!siteId || x.siteId !== siteId) && !x.shift);
    // Other demo companies have their own departments: then anyone on day hours (from the other sites for a site).
    const pool = usual.length >= 4 ? usual : all.filter((x) => (!siteId || x.siteId !== siteId) && !x.shift);
    const want = site ? 16 : r.int(4, 7);
    const hostIds = [...new Set(past.map((t) => t.employeeId))].slice(0, 3);
    for (let guard = 0; hostIds.length < want && pool.length && guard < 400; guard++) {
      const a = r.pick(pool);
      const b = r.pick(pool);
      const x = (load.get(a.id) ?? 0) <= (load.get(b.id) ?? 0) ? a : b;
      if (!hostIds.includes(x.id)) hostIds.push(x.id);
    }
    for (const h of hostIds) load.set(h, (load.get(h) ?? 0) + 1);
    const months = Math.max(1, new Set(past.map((t) => t.date.slice(0, 7))).size);
    // Business travel (13 Dec, Cyprien: the pool was far too big for the trips): customers about twice
    // what the old trips showed, local places a few times a month, the other site most working days.
    const perMonth = site ? (shape.demoSa ? (siteId === 'renens' ? 60 : 35) : 20) : !shape.demoSa ? perPlace : LOCAL_VISITS[p.name] ?? Math.max(2, Math.round((2 * past.length) / months));
    customers.set(p.id, {
      placeId: p.id,
      name: p.name,
      kind: p.kind,
      town: p.town,
      location: p.location,
      contact: { name: contactName, phone: p.contact?.phone ?? `+41 ${r.int(21, 91)} ${r.int(100, 999)} ${r.int(10, 99)} ${r.int(10, 99)}`, email: p.contact?.email ?? `${contactName.split(' ')[0]!.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')}@${domain}.ch` },
      visitors: site ? [] : Array.from({ length: r.int(1, 3) }, (_, k) => ({ name: name(), plate: plateFor(p.address.match(/\b\d{4}\b/)?.[0] ?? '1000', hash(`${p.id}${k}`)) })),
      hostIds,
      visitsPerMonth: perMonth,
      comesPerMonth: site ? 0 : p.kind === 'customer' ? r.int(3, 6) : r.int(1, 3),
    });
    for (const h of hostIds) people.get(h)?.accounts.push(p.id);
  }
  return { seed, people, customers };
}

/** The company site a 'site' place stands for: by name, else the nearest. */
function siteOfPlace(fx: Fixtures, p: Place): string {
  const sites = fx.company.sites;
  const named = sites.find((s) => p.name.toLowerCase().includes(s.name.toLowerCase()) || s.name.toLowerCase().includes(p.name.toLowerCase()));
  if (named) return named.id;
  if (shape.demoSa) return /renens/i.test(p.name) ? 'renens' : 'lausanne-hq';
  const d = (s: (typeof sites)[number]) => (s.location ? Math.hypot(s.location.lat - p.location.lat, s.location.lon - p.location.lon) : 9);
  return [...sites].sort((a, b) => d(a) - d(b))[0]?.id ?? '';
}

function hash(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** The address a person gives when asked (the truth, in full). */
export const fullAddress = (p: Person) => `${p.home.street}, ${p.home.postcode} ${p.home.town}`;
