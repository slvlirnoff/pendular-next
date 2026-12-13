/**
 * F0: the demo fleet and places (data/demo/fleet.json, `FleetFile`). Demo SA has 8 cars, 2 vans
 * and 6 bikes over its two sites (review page, question 11), and about ten customer places in Vaud,
 * Fribourg and Valais. F1 adds the history: off-service blocks, three months of bookings, trips and
 * claims, persona passes and licences.
 *
 * F1 (10 Dec 2026): the history. Three months of pool vehicle bookings (9 Sep to 9 Dec) and the
 * coming week, business trips by mode to the places, claims for PT and own-car trips (paid with the
 * salary of their month; December's waiting or approved), off-service blocks and damage, PT passes
 * and driving licences. The F2 engine places every booking (availability, buffers), prices every
 * claim (refund reference) and applies the blocks, so the data obeys the rules the API applies.
 *
 * Stories: Ines Bovet (E-0001) takes the VW ID.3 to Atelier Nord, Yverdon on Thu 17 Dec with a
 * reason (demo kit); the Zoe's service on Wed 16 Dec moved a booking to another small EV; the Corolla
 * is off with a damaged rear bumper until Mon 21 Dec; Léa Favre's (E-0002) train claim to Sion
 * stopped (full fare, no half-fare on file); Nina Keller (E-0007, Sales Renens) rides the Renens
 * e-bike and claims her trains; the van, the Fiat 500e and the cargo bike sit idle most days.
 *
 * Called by synth.ts (`pnpm demo:synth`); deterministic, no clock.
 */
import type { FixtureHeader, FleetFile } from '../../packages/parking/src/fixtures.js';
import type { BusinessTrip, DamageReport, DrivingLicence, Employee, ExpenseClaim, FleetBooking, FleetVehicle, IsoDate, Place, PtPass, Rule, Site, TripMode, VehicleBlock } from '../../packages/parking/src/types.js';
import { TRAVEL_DEFAULTS } from '../../packages/parking/src/config.js';
import { tzOffset } from '../../packages/parking/src/calendar.js';
import { addDays, eachDate, isWeekend } from '../../packages/parking/src/engine/dates.js';
import { co2PerKm } from '../../packages/parking/src/fleet/policy.js';
import { applyBlock, checkClaim, freeVehicles, kmAllowance, policyOptions, refundReference, type FleetState, type WayInput } from '../../packages/parking/src/fleet/index.js';

const key = (where: { fr: string; en: string; de: string; it: string }) => where;

const HQ_BOX = key({ fr: "Boîte à clés à l'entrée du garage", en: 'Key box at the garage entrance', de: 'Schlüsselbox bei der Garageneinfahrt', it: "Cassetta delle chiavi all'ingresso del garage" });
const RENENS_DESK = key({ fr: 'Réception, rez-de-chaussée', en: 'Reception, ground floor', de: 'Empfang, Erdgeschoss', it: 'Reception, piano terra' });
const HQ_RACK = key({ fr: 'Local vélos du garage, niveau -1', en: 'Bike room of the garage, level -1', de: 'Veloraum der Garage, Ebene -1', it: 'Locale bici del garage, livello -1' });

/** A driving licence seen by the desk, for every car and van. */
const LICENCE_B: Rule = { field: 'drivingLicence', op: 'isTrue' };

function vehicles(): FleetVehicle[] {
  const car = (v: Partial<FleetVehicle> & Pick<FleetVehicle, 'id' | 'name' | 'kind' | 'categoryId' | 'siteId' | 'carParkId'>): FleetVehicle => ({
    features: [],
    internalPrice: { perKmChf: 0.7 },
    status: 'active',
    odometerKm: 10000,
    keys: { kind: 'keyBox', where: HQ_BOX, box: '2' },
    ...v,
  });
  // Spaces F1-F6 (HQ garage) and R7-R10 (Renens lot): the `fleet` pools of synth.ts.
  const hq = { siteId: 'lausanne-hq', carParkId: 'lhq-garage', poolId: 'lhq-garage-fleet' };
  const rn = { siteId: 'renens', carParkId: 'renens-lot', poolId: 'renens-lot-fleet', keys: { kind: 'reception' as const, where: RENENS_DESK } };
  const bike = (id: string, name: string, kind: 'ebike' | 'cargoBike', space: string, odometerKm: number): FleetVehicle => ({
    id,
    name,
    kind,
    categoryId: kind === 'ebike' ? 'ebike' : 'cargo-bike',
    siteId: 'lausanne-hq',
    carParkId: 'lhq-garage',
    space,
    seats: 1,
    rangeKm: kind === 'ebike' ? 80 : 60,
    features: [],
    internalPrice: { perKmChf: 0, perHourChf: 0 },
    status: 'active',
    odometerKm,
    energyPct: 100,
    keys: { kind: 'keyBox', where: HQ_RACK, box: '3' },
  });
  return [
    car({ id: 'FV-01', name: 'VW ID.3', plate: 'VD 512 344', kind: 'ev', categoryId: 'small-ev', energy: 'electric', ...hq, space: 'F1', seats: 5, rangeKm: 310, features: ['winterTyres', 'chargingCable'], odometerKm: 18442, energyPct: 94, mfkDue: '2027-01-22', serviceDue: { atKm: 30000 }, tyres: 'winter', bookableBy: LICENCE_B }),
    car({ id: 'FV-02', name: 'Renault Zoe', plate: 'VD 377 201', kind: 'ev', categoryId: 'small-ev', energy: 'electric', ...hq, space: 'F2', seats: 5, rangeKm: 210, features: ['winterTyres', 'chargingCable'], odometerKm: 41210, energyPct: 64, mfkDue: '2027-06-30', serviceDue: { on: '2026-12-16' }, tyres: 'winter', bookableBy: LICENCE_B }),
    car({ id: 'FV-03', name: 'Skoda Enyaq', plate: 'VD 640 118', kind: 'ev', categoryId: 'large-ev', energy: 'electric', ...hq, space: 'F3', seats: 5, rangeKm: 400, features: ['towBar', 'winterTyres', 'fourByFour', 'chargingCable'], odometerKm: 27904, energyPct: 88, mfkDue: '2028-03-15', serviceDue: { atKm: 45000 }, tyres: 'winter', internalPrice: { perKmChf: 0.8 }, bookableBy: LICENCE_B }),
    car({ id: 'FV-04', name: 'Tesla Model Y', plate: 'VD 718 090', kind: 'ev', categoryId: 'large-ev', energy: 'electric', ...hq, space: 'F4', seats: 5, rangeKm: 450, features: ['towBar', 'winterTyres', 'automatic', 'chargingCable'], odometerKm: 12301, energyPct: 91, mfkDue: '2029-02-01', serviceDue: { atKm: 40000 }, tyres: 'winter', internalPrice: { perKmChf: 0.8 }, bookableBy: LICENCE_B }),
    car({ id: 'FV-05', name: 'Toyota Corolla TS', plate: 'VD 155 732', kind: 'car', categoryId: 'estate', energy: 'hybrid', ...hq, space: 'F5', seats: 5, rangeKm: 800, features: ['towBar', 'winterTyres', 'childSeat', 'automatic'], odometerKm: 63380, energyPct: 70, mfkDue: '2027-04-10', serviceDue: { atKm: 75000 }, tyres: 'winter', bookableBy: LICENCE_B }),
    car({ id: 'FV-06', name: 'VW ID. Buzz Cargo', plate: 'VD 288 905', kind: 'van', categoryId: 'van', energy: 'electric', ...hq, space: 'F6', seats: 3, rangeKm: 330, features: ['towBar', 'winterTyres', 'chargingCable'], odometerKm: 21544, energyPct: 80, mfkDue: '2028-09-01', serviceDue: { atKm: 40000 }, tyres: 'winter', internalPrice: { perKmChf: 0.9, perHourChf: 5 }, bookableBy: { all: [LICENCE_B, { field: 'department', op: 'in', value: ['Operations', 'Logistics'] }] }, note: 'Facility et Logistique d’abord ; les autres via le bureau.' }),
    car({ id: 'FV-07', name: 'Fiat 500e', plate: 'VD 902 416', kind: 'ev', categoryId: 'small-ev', energy: 'electric', ...rn, space: 'R7', seats: 4, rangeKm: 250, features: ['winterTyres', 'chargingCable'], odometerKm: 9120, energyPct: 77, mfkDue: '2030-05-01', serviceDue: { atKm: 30000 }, tyres: 'winter', bookableBy: LICENCE_B }),
    car({ id: 'FV-08', name: 'Dacia Jogger', plate: 'VD 433 617', kind: 'car', categoryId: 'estate', energy: 'petrol', ...rn, space: 'R8', seats: 7, rangeKm: 700, features: ['winterTyres', 'roofRack'], odometerKm: 38772, energyPct: 55, mfkDue: '2027-11-20', serviceDue: { atKm: 45000 }, tyres: 'winter', bookableBy: LICENCE_B }),
    car({ id: 'FV-10', name: 'VW ID.4', plate: 'VD 571 309', kind: 'ev', categoryId: 'large-ev', energy: 'electric', ...rn, space: 'R10', seats: 5, rangeKm: 420, features: ['towBar', 'winterTyres', 'chargingCable'], odometerKm: 15230, energyPct: 85, mfkDue: '2029-06-01', serviceDue: { atKm: 40000 }, tyres: 'winter', internalPrice: { perKmChf: 0.8 }, bookableBy: LICENCE_B }),
    car({ id: 'FV-09', name: 'Renault Kangoo E-Tech', plate: 'VD 260 884', kind: 'van', categoryId: 'van', energy: 'electric', ...rn, space: 'R9', seats: 2, rangeKm: 280, features: ['winterTyres', 'chargingCable'], odometerKm: 17650, energyPct: 92, mfkDue: '2028-02-14', serviceDue: { atKm: 30000 }, tyres: 'winter', internalPrice: { perKmChf: 0.9, perHourChf: 5 }, bookableBy: { all: [LICENCE_B, { field: 'department', op: 'in', value: ['Operations', 'Logistics'] }] } }),
    bike('FV-11', 'Flyer Upstreet #1', 'ebike', 'rack 1', 3120),
    bike('FV-12', 'Flyer Upstreet #2', 'ebike', 'rack 2', 2875),
    bike('FV-13', 'Flyer Upstreet #3', 'ebike', 'rack 3', 1990),
    bike('FV-14', 'Stromer ST3', 'ebike', 'rack 4', 4410),
    { ...bike('FV-15', 'Stromer ST3 #2', 'ebike', 'rack 5', 1204), siteId: 'renens', carParkId: 'renens-lot', keys: { kind: 'reception', where: RENENS_DESK } },
    bike('FV-16', 'Riese & Müller Load', 'cargoBike', 'rack 6', 860),
  ];
}

function places(): Place[] {
  const p = (id: string, name: string, kind: Place['kind'], address: string, town: string, lat: number, lon: number, costCentre?: string): Place => ({ id, name, kind, address, town, location: { lat, lon }, owner: 'company', ...(costCentre ? { costCentre } : {}) });
  return [
    p('PL-yverdon-atelier-nord', 'Atelier Nord SA', 'customer', 'Rue de Neuchâtel 25, 1400 Yverdon-les-Bains', 'Yverdon-les-Bains', 46.7793, 6.6402, 'CC-510'),
    p('PL-bulle-gruyere-composants', 'Gruyère Composants SA', 'customer', 'Route de Riaz 12, 1630 Bulle', 'Bulle', 46.6236, 7.0569, 'CC-510'),
    p('PL-fribourg-clinique-lac', 'Clinique du Lac SA', 'customer', 'Route de Bourguillon 8, 1700 Fribourg', 'Fribourg', 46.8026, 7.1693, 'CC-510'),
    p('PL-morges-leman-logistique', 'Léman Logistique SA', 'supplier', 'Chemin du Tresi 4, 1110 Morges', 'Morges', 46.5160, 6.4890, 'CC-710'),
    p('PL-nyon-precision', 'Nyon Précision Sàrl', 'customer', 'Route de Saint-Cergue 31, 1260 Nyon', 'Nyon', 46.3855, 6.2343, 'CC-510'),
    p('PL-sion-valais-energie', 'Valais Énergie Services SA', 'customer', 'Rue de l’Industrie 43, 1950 Sion', 'Sion', 46.2273, 7.3590, 'CC-510'),
    p('PL-payerne-broye-agro', 'Broye Agro SA', 'customer', 'Route de Corcelles 3, 1530 Payerne', 'Payerne', 46.8195, 6.9455, 'CC-510'),
    p('PL-vevey-riviera-medical', 'Riviera Médical SA', 'customer', 'Avenue Nestlé 17, 1800 Vevey', 'Vevey', 46.4630, 6.8460, 'CC-510'),
    p('PL-echallens-datacenter', 'Gros-de-Vaud Data Center', 'supplier', 'Route d’Yverdon 70, 1040 Echallens', 'Echallens', 46.6456, 6.6319, 'CC-210'),
    p('PL-geneve-palexpo', 'Palexpo', 'event', 'Route François-Peyrot 30, 1218 Le Grand-Saconnex', 'Geneva', 46.2350, 6.1180, 'CC-520'),
    p('PL-bern-expo', 'Bernexpo', 'event', 'Mingerstrasse 6, 3014 Bern', 'Bern', 46.9590, 7.4690, 'CC-520'),
    // The other site: trips between the two sites are trips for work too.
    p('PL-site-renens', 'Demo SA Renens', 'site', 'Rue du Simplon 5, 1020 Renens', 'Renens', 46.5372, 6.5803),
    p('PL-site-lausanne-hq', 'Demo SA Lausanne HQ', 'site', 'Avenue de la Gare 10, 1003 Lausanne', 'Lausanne', 46.5186, 6.6297),
  ];
}


// ---------------------------------------------------------------------------------------------
// F1: history
// ---------------------------------------------------------------------------------------------

const TODAY = '2026-12-09';

/**
 * B8 (Y12): what people type is in their own language (a trip purpose, a reason); the desk writes
 * in French, the company's working language. Only words the tool makes itself are translated.
 */
type Words = { fr: string; en: string; de: string; it: string };
const said = (e: { language?: string }, w: Words): string => w[(e.language ?? 'fr') as keyof Words] ?? w.fr;
const FROM = '2026-09-09';
const UNTIL = '2026-12-18';
const TZ = 'Europe/Zurich';
const at = (d: IsoDate, hm: string) => `${d}T${hm}:00${tzOffset(d, hm, TZ)}`;
const pad = (n: number, w: number) => String(n).padStart(w, '0');
const hm = (min: number) => `${pad(Math.floor(min / 60), 2)}:${pad(min % 60, 2)}`;
/** The same local day, `n` minutes later or earlier (kept within the day). */
const shift = (iso: string, n: number) => {
  const m = Math.min(23 * 60 + 59, Math.max(0, Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16)) + n));
  return at(iso.slice(0, 10), hm(m));
};
const r2 = (x: number) => Math.round(x * 100) / 100;
const r1 = (x: number) => Math.round(x * 10) / 10;

/** Deterministic random numbers (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
    weighted: <T>(xs: readonly (readonly [T, number])[]): T => {
      const total = xs.reduce((a, x) => a + x[1], 0);
      let r = next() * total;
      for (const [x, w] of xs) if ((r -= w) < 0) return x;
      return xs[xs.length - 1]![0];
    },
  };
}

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
};

function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Road km, car and PT minutes, PT departures an hour, from a site to a place (synthetic, Paths-like). */
function legFacts(from: { lat: number; lon: number }, to: Place) {
  const crow = km(from, to.location);
  const road = Math.round(crow * 1.3);
  const carMin = Math.round(road * 0.85 + 8);
  const rail = ['Yverdon-les-Bains', 'Fribourg', 'Geneva', 'Sion', 'Morges', 'Nyon', 'Vevey', 'Bern', 'Renens', 'Lausanne', 'Payerne'].includes(to.town);
  const ptMin = Math.round(carMin * (rail ? 1.15 : 1.6) + (rail ? 12 : 20));
  const perHour = rail ? 4 : to.town === 'Bulle' ? 2 : 1;
  return { road, carMin, ptMin, perHour, bikeMin: Math.round((road / 20) * 60) };
}

/** Synthetic NOVA prices of one way: a city bus in zones 11-12 (Mobilis) and a train beyond. */
function wayLegs(site: Site, place: Place, road: number, label: 'out' | 'back', durationMin: number): WayInput {
  const city = site.id === 'lausanne-hq' ? 'Lausanne' : 'Renens VD';
  const train = Math.max(2.2, Math.round((3 + road * 0.3) * 5) / 10); // half-fare, rounded to 0.10
  const stop = `${city}, ${site.id === 'lausanne-hq' ? 'Riponne-M. Béjart' : 'Simplon'}`;
  const bus = { line: site.id === 'lausanne-hq' ? '2' : '17', zones: ['11', '12'], second: 1.9, first: 3.2, halfFare: true };
  const rail = { line: road > 60 ? 'IC' : 'RE', zones: ['11', '12', `${30 + Math.round(road / 15)}`], second: train, first: r2(train * 1.7), halfFare: true };
  // Out: city bus to the station, then the train; back: the train, then the bus to the site's stop.
  const legs = label === 'out' ? [{ from: stop, to: city, ...bus }, { from: city, to: place.town, ...rail }] : [{ from: place.town, to: city, ...rail }, { from: city, to: stop, ...bus }];
  return { label, durationMin, legs };
}

const TRAVELLER_DEPTS: [string, number][] = [['Sales', 5], ['R&D', 2], ['Operations', 2], ['Logistics', 1.5], ['IT', 1], ['Marketing', 1]];
const PLACE_WEIGHT: Record<string, number> = {
  'PL-yverdon-atelier-nord': 38,
  'PL-fribourg-clinique-lac': 31,
  'PL-geneve-palexpo': 27,
  'PL-bulle-gruyere-composants': 22,
  'PL-sion-valais-energie': 17,
  'PL-morges-leman-logistique': 15,
  'PL-nyon-precision': 10,
  'PL-payerne-broye-agro': 9,
  'PL-vevey-riviera-medical': 9,
  'PL-echallens-datacenter': 6,
  'PL-bern-expo': 4,
  'PL-site-renens': 8,
  'PL-site-lausanne-hq': 8,
};
/** Share of working hours each vehicle is booked (the report's story: the van, the Fiat and the cargo bike idle). */
const TARGET: Record<string, number> = { 'FV-01': 0.5, 'FV-02': 0.42, 'FV-03': 0.5, 'FV-04': 0.35, 'FV-05': 0.25, 'FV-06': 0.12, 'FV-07': 0.12, 'FV-08': 0.2, 'FV-09': 0.08, 'FV-10': 0.28, 'FV-11': 0.12, 'FV-12': 0.1, 'FV-13': 0.08, 'FV-14': 0.1, 'FV-15': 0.08, 'FV-16': 0.02 };
const REASONS = ['equipment', 'severalStops', 'noPtBack', 'equipment'] as const;

function licencesOf(emps: Employee[], personas: Set<string>): Record<string, DrivingLicence> {
  const out: Record<string, DrivingLicence> = {};
  for (const e of emps) {
    if (!personas.has(e.id) && hash(`lic:${e.id}`) > 0.7) continue;
    const y = 2025 + Math.floor(hash(`licy:${e.id}`) * 2);
    const l: DrivingLicence = { categories: ['B'], seenAt: at(`${y}-0${1 + Math.floor(hash(`licm:${e.id}`) * 9)}-1${Math.floor(hash(`licd:${e.id}`) * 9)}`, '10:00'), seenBy: 'desk-mobility' };
    // Y10: a few licences end (a foreign licence to exchange, a medical check): some passed, some soon, some next year.
    // Only people outside the travelling departments, so no pool car history runs on an expired licence.
    const x = hash(`lice:${e.id}`);
    if (!personas.has(e.id) && !TRAVELLER_DEPTS.some(([d]) => d === e.department) && x < 0.08) l.expiresOn = x < 0.02 ? `2026-1${Math.floor(x * 100)}-15` : x < 0.04 ? `2027-01-${10 + Math.floor(x * 400)}` : `2027-0${3 + Math.floor(x * 60)}-30`;
    out[e.id] = l;
  }
  return out;
}

function passesOf(emps: Employee[]): Record<string, PtPass> {
  const out: Record<string, PtPass> = {};
  const mobilis = (halfFare: boolean, zones = ['11', '12']): PtPass => ({ kind: 'zones', halfFare, zones: { network: 'Mobilis', zones }, source: 'ptSubsidyProof', checkedAt: at('2026-01-12', '09:30') });
  for (const e of emps) {
    const h = hash(`pass:${e.id}`);
    if (h > 0.4) continue;
    if (h < 0.03) out[e.id] = { kind: 'GA', halfFare: false, gaClass: '2', source: 'declared' };
    else if (h < 0.2) out[e.id] = mobilis(true);
    else if (h < 0.26) out[e.id] = mobilis(false);
    else out[e.id] = { kind: 'none', halfFare: true, source: 'declared' };
  }
  // Personas: Léa holds a Mobilis pass without half-fare (her full-fare claim stops); Nina and Ines a half-fare.
  out['E-0002'] = mobilis(false);
  out['E-0007'] = { kind: 'none', halfFare: true, source: 'declared' };
  out['E-0001'] = { kind: 'none', halfFare: true, source: 'declared' };
  return out;
}

interface History {
  vehicles: FleetVehicle[];
  blocks: VehicleBlock[];
  bookings: FleetBooking[];
  damage: DamageReport[];
  trips: BusinessTrip[];
  claims: ExpenseClaim[];
  passes: Record<string, PtPass>;
  licences: Record<string, DrivingLicence>;
}

/** The demo's fleet history. `employees`: the staff list; `sites`: the company's sites. */
export function makeHistory(employees: Employee[], sites: Site[], personas: Record<string, string>, permitHolders: readonly string[] = []): History {
  const R = rng(20261209);
  const policy = TRAVEL_DEFAULTS;
  const vs = vehicles();
  const pls = places();
  const siteOf = new Map(sites.map((x) => [x.id, x]));
  const empById = new Map(employees.map((e) => [e.id, e]));
  const personaIds = new Set(Object.values(personas));
  const licences = licencesOf(employees, personaIds);
  const passes = passesOf(employees);
  const travellers = (siteId: string) => employees.filter((e) => e.siteId === siteId && licences[e.id] && !e.employment?.to && TRAVELLER_DEPTS.some(([d]) => d === e.department) && !personaIds.has(e.id));
  const pool = { 'lausanne-hq': travellers('lausanne-hq'), renens: travellers('renens') } as Record<string, Employee[]>;
  const pickTraveller = (siteId: string) => {
    const dept = R.weighted(TRAVELLER_DEPTS);
    const xs = pool[siteId]!.filter((e) => e.department === dept);
    return R.pick(xs.length ? xs : pool[siteId]!);
  };
  const placeWeights = pls.map((p) => [p, PLACE_WEIGHT[p.id] ?? 1] as const);
  const pickPlace = (siteId: string) => {
    for (;;) {
      const p = R.weighted(placeWeights);
      if (!(p.kind === 'site' && p.id.endsWith(siteId))) return p;
    }
  };
  const days = eachDate(FROM, UNTIL).filter((d) => !isWeekend(d) && d !== '2026-09-21'); // Lundi du Jeûne (VD)
  const bookings: FleetBooking[] = [];
  const trips: BusinessTrip[] = [];
  const claims: ExpenseClaim[] = [];
  const damage: DamageReport[] = [];
  let nB = 0;
  let nT = 0;
  let nC = 0;
  const state = (): FleetState => ({ vehicles: vs, bookings, blocks: [], policy });

  // F10 (V7): made some days before, never after demo today (a coming-week booking was made by 9 Dec).
  const createdBefore = (d: IsoDate, days: number, time: string) => {
    const day = addDays(d, -days);
    return day < TODAY ? at(day, time) : at(addDays(TODAY, -1), time);
  };
  const tripOf = (e: Employee, place: Place, date: IsoDate, mode: TripMode, outMin: number, backAt: number | null, extra: Partial<BusinessTrip> = {}): BusinessTrip => {
    const site = siteOf.get(e.siteId)!;
    const f = legFacts(site.location, place);
    const arrive = outMin + (mode === 'pt' ? f.ptMin : f.carMin);
    const withOptions = date >= '2026-12-01';
    const id = `BT-${pad(++nT, 5)}`;
    const trip: BusinessTrip = {
      id,
      employeeId: e.id,
      createdAt: createdBefore(date, R.int(1, 6), hm(R.int(8 * 60, 17 * 60))),
      purpose: place.kind === 'customer' ? said(e, { fr: `Visite client ${place.name}`, en: `Customer visit ${place.name}`, de: `Kundenbesuch ${place.name}`, it: `Visita cliente ${place.name}` }) : place.kind === 'event' ? `${place.name}` : said(e, { fr: `Réunion chez ${place.name}`, en: `Meeting at ${place.name}`, de: `Sitzung bei ${place.name}`, it: `Riunione presso ${place.name}` }),
      from: { kind: 'site', siteId: site.id, label: site.name, location: site.location },
      to: { kind: 'place', placeId: place.id, label: `${place.name}, ${place.town}`, location: place.location },
      date,
      time: { arriveBy: hm(Math.ceil(arrive / 15) * 15) },
      returnAt: backAt === null ? null : hm(backAt),
      costCentre: place.costCentre ?? e.costCentre,
      ...(withOptions ? optionsOf(e, site, place, date, backAt !== null) : { options: [] }),
      status: date < TODAY || (date === TODAY && (backAt ?? 0) < 12 * 60) ? 'done' : 'planned',
      chosen: { mode, optionId: mode === 'fleetCar' || mode === 'fleetBike' ? `${mode}:` : mode, at: '' },
      approval: 'none',
      ...extra,
    };
    // F10 (V7): chosen right after the search, never before it (a story's own choice time moves the search earlier).
    if (!trip.chosen!.at) trip.chosen!.at = shift(trip.createdAt, 15);
    else if (trip.chosen!.at < trip.createdAt) trip.createdAt = shift(trip.chosen!.at, -20);
    trips.push(trip);
    return trip;
  };

  const optionsOf = (e: Employee, site: Site, place: Place, date: IsoDate, returns: boolean) => {
    const f = legFacts(site.location, place);
    const ways = [wayLegs(site, place, f.road, 'out', f.ptMin), ...(returns ? [wayLegs(site, place, f.road, 'back', f.ptMin)] : [])];
    const ref = refundReference({ ways, at: at(date, '07:00'), pass: passes[e.id] ?? null, policy });
    const w = { from: at(date, '08:00'), to: at(date, '17:00') };
    const s = state();
    const catFree = (cat: string) => freeVehicles(cat, w, s, { siteId: site.id }).filter((v) => v.siteId === site.id).length;
    const facts = {
      returns,
      pt: { durationMin: f.ptMin, departuresPerHour: f.perHour, km: f.road, refundChf: ref.refundableChf, reference: ref, ways },
      car: { durationMin: f.carMin, km: f.road },
      bike: { durationMin: f.bikeMin, km: f.road },
      fleetCars: ['small-ev', 'large-ev', 'estate'].map((c) => ({ categoryId: c, kind: (c === 'estate' ? 'car' : 'ev') as 'car' | 'ev', label: c, free: catFree(c), perKmChf: c === 'large-ev' ? 0.8 : 0.7 })),
      fleetBikes: [{ categoryId: 'ebike', kind: 'ebike' as const, label: 'ebike', free: catFree('ebike'), perKmChf: 0 }],
      bookedHours: 9,
      partners: policy.partners,
    };
    // Facts kept without the priced reference (the options hold it; F9 prices `ways` again).
    const { reference: _r, ...pt } = facts.pt;
    return { options: policyOptions(facts, policy), facts: { ...facts, pt } };
  };

  // 1. Pool vehicle bookings per vehicle and day, to each vehicle's target share of working hours.
  for (const d of days) {
    for (const v of vs) {
      const bike = v.kind === 'ebike' || v.kind === 'cargoBike';
      const avgH = bike ? 3 : 7.5;
      const p = Math.min(0.95, ((TARGET[v.id] ?? 0.2) * 12) / avgH);
      if (R.next() >= p) continue;
      // The coming week is the mockup's: fixed stories below fill it.
      if (d > TODAY && d >= '2026-12-14') continue;
      const e = bike ? pickTraveller(v.siteId) : pickTraveller(v.siteId);
      const place = bike ? R.pick(pls.filter((x) => km(siteOf.get(v.siteId)!.location, x.location) * 1.3 <= 15)) : pickPlace(v.siteId);
      const start = bike ? R.int(8 * 4, 14 * 4) * 15 : R.int(7 * 4, 10 * 4) * 15;
      const len = bike ? R.int(8, 16) * 15 : R.int(16, 40) * 15;
      const end = Math.min(start + len, 18 * 60 + 30);
      const w = { from: at(d, hm(start)), to: at(d, hm(end)) };
      if (!freeVehicles(v.categoryId, w, state(), { vehicleId: v.id }).some((x) => x.id === v.id)) continue;
      const mode: TripMode = bike ? 'fleetBike' : 'fleetCar';
      const f = legFacts(siteOf.get(v.siteId)!.location, place);
      const fast = f.ptMin - f.carMin >= policy.fleetCar.minSavedMin || f.perHour < policy.fleetCar.minPtDeparturesPerHour;
      const reason = !bike && !fast ? { kind: R.pick(REASONS) } : undefined;
      const trip = tripOf(e, place, d, mode, start + policy.fleet.handoverMin, end - policy.fleet.handoverMin - f.carMin);
      const b = bookingOf(v, e, w, d, trip.id, place, reason);
      // Booked when the pool car was chosen on the trip (sim T-003: a booking older than its trip).
      b.createdAt = trip.chosen!.at;
      trip.fleetBookingId = b.id;
      trip.chosen = { ...trip.chosen!, optionId: `${mode}:${v.categoryId}`, ...(reason ? { reason } : {}) };
    }
  }

  function bookingOf(v: FleetVehicle, e: Employee, w: { from: string; to: string }, d: IsoDate, tripId: string | undefined, place: Place | null, reason?: { kind: (typeof REASONS)[number]; note?: string }): FleetBooking {
    const site = siteOf.get(v.siteId)!;
    const kmBoth = place ? Math.round(legFacts(site.location, place).road * 2 * (0.95 + R.next() * 0.15)) : R.int(10, 40);
    const past = d < TODAY;
    const b: FleetBooking = {
      id: `FB-${pad(++nB, 5)}`,
      categoryId: v.categoryId,
      vehicleId: v.id,
      employeeId: e.id,
      ...(tripId ? { tripId } : {}),
      from: w.from,
      to: w.to,
      carParkId: v.carParkId,
      costCentre: place?.costCentre ?? e.costCentre,
      ...(place ? { purpose: place.kind === 'customer' ? said(e, { fr: `Visite client ${place.name}, ${place.town}`, en: `Customer visit ${place.name}, ${place.town}`, de: `Kundenbesuch ${place.name}, ${place.town}`, it: `Visita cliente ${place.name}, ${place.town}` }) : `${place.name}, ${place.town}` } : {}),
      ...(reason ? { reason } : {}),
      status: past ? (R.next() < 0.02 ? 'noShow' : 'returned') : 'confirmed',
      createdAt: createdBefore(d, R.int(1, 8), hm(R.int(8 * 60, 17 * 60))),
    };
    if (b.status === 'returned') {
      const odo = v.odometerKm;
      b.checkOut = { at: w.from, odometerKm: odo, ...(v.energyPct !== undefined ? { energyPct: R.int(80, 100) } : {}) };
      b.returned = { at: w.to, odometerKm: odo + kmBoth, ...(v.energyPct !== undefined ? { energyPct: R.int(20, 70) } : {}), keyReturned: true };
      v.odometerKm = odo + kmBoth;
      b.chargeChf = r2(kmBoth * v.internalPrice.perKmChf + ((Date.parse(w.to) - Date.parse(w.from)) / 3_600_000) * (v.internalPrice.perHourChf ?? 0));
    }
    bookings.push(b);
    return b;
  }

  // 2. The coming week (14-18 Dec), as on the fleet calendar mockup.
  const V = (id: string) => vs.find((v) => v.id === id)!;
  const P = (id: string) => pls.find((p) => p.id === id)!;
  const E = (id: string) => empById.get(id)!;
  const week: [string, string, IsoDate, string, string, string, (typeof REASONS)[number]?][] = [
    ['FV-01', 'sales1', '2026-12-14', '07:30', '13:30', 'PL-bulle-gruyere-composants'],
    ['FV-01', 'E-0001', '2026-12-17', '08:45', '16:45', 'PL-yverdon-atelier-nord', 'equipment'],
    ['FV-01', 'sales2', '2026-12-18', '08:00', '14:00', 'PL-nyon-precision'],
    ['FV-02', 'sales3', '2026-12-15', '08:30', '12:30', 'PL-morges-leman-logistique', 'severalStops'],
    ['FV-02', 'sales4', '2026-12-16', '09:00', '15:00', 'PL-vevey-riviera-medical', 'equipment'],
    ['FV-03', 'rd1', '2026-12-14', '07:00', '19:00', 'PL-bern-expo'],
    ['FV-03', 'sales5', '2026-12-18', '07:30', '16:00', 'PL-sion-valais-energie'],
    ['FV-06', 'ops1', '2026-12-15', '08:00', '12:00', 'PL-echallens-datacenter'],
    ['FV-06', 'ops2', '2026-12-17', '13:00', '17:00', 'PL-morges-leman-logistique'],
    ['FV-07', 'rn1', '2026-12-17', '09:00', '13:00', 'PL-payerne-broye-agro'],
    ['FV-11', 'bike1', '2026-12-15', '10:00', '12:00', 'PL-site-renens'],
    ['FV-15', 'E-0007', '2026-12-16', '13:30', '16:00', 'PL-site-lausanne-hq'],
  ];
  const named = new Map<string, Employee>();
  const whoFor = (key: string, siteId: string) => {
    if (key.startsWith('E-')) return E(key);
    if (!named.has(key)) named.set(key, pickTraveller(key.startsWith('rn') ? 'renens' : siteId));
    return named.get(key)!;
  };
  const weekIds: Record<string, string> = {};
  for (const [vid, who, d, a, z, pid, reason] of week) {
    const v = V(vid);
    const e = whoFor(who, v.siteId);
    const place = P(pid);
    const w = { from: at(d, a), to: at(d, z) };
    const bike = v.kind === 'ebike' || v.kind === 'cargoBike';
    const f = legFacts(siteOf.get(v.siteId)!.location, place);
    const toMin = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5));
    const trip = tripOf(e, place, d, bike ? 'fleetBike' : 'fleetCar', toMin(a) + 15, toMin(z) - 15 - f.carMin);
    const b = bookingOf(v, e, w, d, trip.id, place, reason ? { kind: reason, ...(e.id === 'E-0001' ? { note: 'Matériel de démo pour l’atelier client' } : {}) } : undefined);
    b.createdAt = trip.chosen!.at;
    trip.fleetBookingId = b.id;
    trip.chosen = { ...trip.chosen!, optionId: `${bike ? 'fleetBike' : 'fleetCar'}:${v.categoryId}`, ...(b.reason ? { reason: b.reason } : {}) };
    weekIds[`${vid}@${d}`] = b.id;
  }
  // A Zoe booking on Wed 16 Dec the service block moves (below), and a trade fair on the Enyaq.
  const zoeService = bookings.find((b) => b.id === weekIds['FV-02@2026-12-16'])!;

  // 3. Trips without a pool vehicle: PT (most), own car, video; with claims.
  const ptTrips = 600;
  for (let i = 0; i < ptTrips; i++) {
    const d = R.pick(days.filter((x) => x <= '2026-12-18'));
    const siteId = R.next() < 0.78 ? 'lausanne-hq' : 'renens';
    const e = pickTraveller(siteId);
    const place = pickPlace(siteId);
    const mode: TripMode = R.weighted([['pt', 86], ['ownCar', 9], ['video', 5]] as const);
    const start = R.int(7 * 4, 10 * 4) * 15;
    const trip = tripOf(e, place, d, mode, start, R.next() < 0.9 ? R.int(14 * 4, 17 * 4) * 15 : null);
    if (mode === 'ownCar') {
      // Own car without a free pool car is within policy; with one free, it asked the desk.
      trip.approval = R.next() < 0.7 ? 'none' : 'approved';
      if (trip.approval === 'approved') trip.approvalDecision = { by: 'desk-mobility', at: at(addDays(d, -1) < TODAY ? addDays(d, -1) : TODAY, '11:00') };
    }
    if (trip.status === 'done' && mode !== 'video') claimFor(trip, e, place);
  }

  function claimFor(trip: BusinessTrip, e: Employee, place: Place, force?: { claimedChf?: number; receiptClass?: '1' | '2'; late?: boolean }) {
    if (R.next() < 0.12 && !force) return; // not claimed (yet)
    const site = siteOf.get(e.siteId)!;
    const f = legFacts(site.location, place);
    const returns = trip.returnAt !== null;
    const dSent = addDays(trip.date, force?.late ? 40 : R.int(0, 6));
    const sentAt = at(dSent > TODAY ? TODAY : dSent, hm(R.int(8 * 60, 18 * 60)));
    const base = { id: `EC-${pad(++nC, 5)}`, employeeId: e.id, tripId: trip.id, date: trip.date, costCentre: trip.costCentre, sentAt };
    let claim: ExpenseClaim;
    if (trip.chosen?.mode === 'ownCar') {
      const kmBoth = f.road * (returns ? 2 : 1);
      const ref = kmAllowance(kmBoth, policy);
      const c = checkClaim({ kind: 'kmAllowance', claimedChf: ref, date: trip.date }, ref, policy, { today: sentAt.slice(0, 10), poolCarWasFree: trip.approval === 'approved' });
      claim = { ...base, kind: 'kmAllowance', description: `Own car ${site.name} → ${place.town}, ${kmBoth} km`, title: { kind: 'car', from: site.name, to: place.town, km: kmBoth }, claimedChf: ref, km: kmBoth, referenceChf: ref, status: 'sent', autoApproved: c.autoApproved, ...(c.stops.length ? { stops: c.stops } : {}) };
      if (trip.approval === 'approved') claim = { ...claim, autoApproved: true, stops: undefined };
    } else {
      const ways = [wayLegs(site, place, f.road, 'out', f.ptMin), ...(returns ? [wayLegs(site, place, f.road, 'back', f.ptMin)] : [])];
      const pass = passes[e.id] ?? null;
      const ref = refundReference({ ways, at: trip.createdAt, pass, policy });
      if (ref.refundableChf === 0) {
        claim = { ...base, kind: 'ptTicket', description: `Train ${site.name} → ${place.town}`, title: { kind: 'train', from: site.name, to: place.town }, claimedChf: 0, coveredByPass: true, reference: ref, referenceChf: 0, status: 'approved', autoApproved: true, approvedChf: 0 };
      } else {
        const saver = R.next() < 0.15;
        const claimed = force?.claimedChf ?? (saver ? r2(Math.round(ref.refundableChf * 0.7 * 10) / 10) : ref.refundableChf);
        const c = checkClaim({ kind: 'ptTicket', claimedChf: claimed, date: trip.date, receipt: 'sample', ...(force?.receiptClass ? { receiptClass: force.receiptClass } : {}) }, ref.refundableChf, policy, { today: sentAt.slice(0, 10), pass, reference: ref });
        claim = { ...base, kind: 'ptTicket', description: `Train ${site.name.replace(' HQ', '')} → ${place.town}${returns ? ' and back' : ''}`, title: { kind: 'train', from: site.name.replace(' HQ', ''), to: place.town, ...(returns ? { back: true } : {}) }, claimedChf: claimed, receipt: `sample-receipt-${base.id}`, reference: ref, referenceChf: ref.refundableChf, status: 'sent', autoApproved: c.autoApproved, ...(c.stops.length ? { stops: c.stops } : {}) };
      }
    }
    // Decided and paid: auto-approved ones at once; stopped ones before December were decided by the desk.
    const month = trip.date.slice(0, 7);
    if (claim.status === 'sent' && claim.autoApproved) claim = { ...claim, status: 'approved', approvedChf: claim.claimedChf };
    if (claim.status === 'sent' && month < '2026-12') claim = { ...claim, status: 'approved', approvedChf: claim.referenceChf ?? claim.claimedChf, decision: { by: 'desk-mobility', at: at(addDays(trip.date, 7), '10:00'), action: 'refundReference' } };
    if (claim.status === 'approved') {
      const pay = month < '2026-12' ? (month === '2026-11' && trip.date >= '2026-11-20' ? '2026-12' : addMonth(month)) : '2026-12';
      claim = { ...claim, payrollMonth: pay, ...(pay < '2026-12' ? { status: 'paid' } : {}) };
    }
    claims.push(claim);
    trip.claimIds = [...(trip.claimIds ?? []), claim.id];
  }

  // 4. Stories in December: Léa's full fare to Sion, a 1st class to Geneva, a trip outside policy waiting.
  const lea = E('E-0002');
  const leaTrip = tripOf(lea, P('PL-sion-valais-energie'), '2026-12-07', 'pt', 7 * 60 + 30, 16 * 60, { purpose: 'Salon RH, Sion' });
  const leaRef = refundReference({ ways: [wayLegs(siteOf.get('lausanne-hq')!, P('PL-sion-valais-energie'), legFacts(siteOf.get('lausanne-hq')!.location, P('PL-sion-valais-energie')).road, 'out', 95), wayLegs(siteOf.get('lausanne-hq')!, P('PL-sion-valais-energie'), legFacts(siteOf.get('lausanne-hq')!.location, P('PL-sion-valais-energie')).road, 'back', 95)], at: leaTrip.createdAt, pass: passes['E-0002'], policy });
  claimFor(leaTrip, lea, P('PL-sion-valais-energie'), { claimedChf: r2(leaRef.refundableChf * 2) });
  const first = pickTraveller('renens');
  const firstTrip = tripOf(first, P('PL-geneve-palexpo'), '2026-12-03', 'pt', 7 * 60, 17 * 60);
  claimFor(firstTrip, first, P('PL-geneve-palexpo'), { claimedChf: 46.2, receiptClass: '1' });
  const nina = E('E-0007');
  for (const [d, pid] of [['2026-11-12', 'PL-fribourg-clinique-lac'], ['2026-12-01', 'PL-fribourg-clinique-lac']] as const) {
    const t = tripOf(nina, P(pid), d, 'pt', 7 * 60 + 15, 16 * 60 + 30);
    claimFor(t, nina, P(pid), {});
  }
  // Outside policy, asking the desk: an own car with a pool car free. (Cyprien 10 Dec: the van-for-Operations
  // example is gone; no vehicle rule implements it yet.) The draw and the trip id stay, so later trips keep theirs.
  const vanAsk = pickTraveller('lausanne-hq');
  trips.splice(trips.indexOf(tripOf(vanAsk, P('PL-bulle-gruyere-composants'), '2026-12-21', 'fleetCar', 9 * 60, 15 * 60)), 1);
  const ownAsk = pickTraveller('lausanne-hq');
  const ownTrip = tripOf(ownAsk, P('PL-morges-leman-logistique'), '2026-12-16', 'ownCar', 13 * 60, 16 * 60 + 30, { approval: 'pending', chosen: { mode: 'ownCar', optionId: 'ownCar', reason: { kind: 'other', note: said(ownAsk, { fr: 'Je récupère mon enfant après la réunion', en: 'Child pick-up after the meeting', de: 'Ich hole nach der Sitzung mein Kind ab', it: 'Dopo la riunione vado a prendere mio figlio' }) }, at: at('2026-12-09', '08:40') } });
  ownTrip.status = 'planned';
  // F7: trips left to claim (Claims screen prompts): Ines's train to Fribourg on Tue 8 Dec, Nina's to Geneva on Mon 7 Dec.
  tripOf(E('E-0001'), P('PL-fribourg-clinique-lac'), '2026-12-08', 'pt', 7 * 60 + 30, 16 * 60, { purpose: 'Séance de projet, Clinique du Lac' });
  tripOf(nina, P('PL-geneve-palexpo'), '2026-12-07', 'pt', 7 * 60, 17 * 60, { purpose: 'Messe, Palexpo' });

  // 5. Blocks: the Corolla's damage (off until Mon 21 Dec) and the Zoe's service on Wed 16 Dec.
  const blocks: VehicleBlock[] = [];
  const corollaDamage: DamageReport = { id: 'DR-0001', vehicleId: 'FV-05', at: at('2026-12-08', '17:40'), description: 'Pare-chocs arrière enfoncé, feu arrière fêlé (pilier du parking).', photos: [], severity: 'blocks', status: 'open', blockId: 'VB-0001' };
  const lastCorolla = bookings.filter((b) => b.vehicleId === 'FV-05' && b.status === 'returned' && b.from < at('2026-12-09', '00:00')).sort((a, b) => b.from.localeCompare(a.from))[0];
  if (lastCorolla) {
    corollaDamage.bookingId = lastCorolla.id;
    corollaDamage.employeeId = lastCorolla.employeeId;
    lastCorolla.damageIds = [corollaDamage.id];
  }
  damage.push(corollaDamage);
  const zoeScratch: DamageReport = { id: 'DR-0002', vehicleId: 'FV-02', at: at('2026-12-09', '08:20'), description: 'Petite rayure sur l’aile avant gauche.', photos: [], severity: 'minor', status: 'open' };
  damage.push(zoeScratch);
  damage.push({ id: 'DR-0003', vehicleId: 'FV-12', at: at('2026-11-18', '12:05'), description: 'Pneu arrière crevé.', photos: [], severity: 'blocks', status: 'repaired', closedAt: at('2026-11-19', '15:00'), closedBy: 'desk-mobility', blockId: 'VB-0003' });
  blocks.push({ id: 'VB-0003', vehicleId: 'FV-12', from: at('2026-11-18', '12:30'), to: at('2026-11-19', '15:00'), reason: 'damage', damageId: 'DR-0003', status: 'ended', createdAt: at('2026-11-18', '12:30'), by: 'desk-mobility', appliedAt: at('2026-11-18', '12:30'), fixes: [] });
  const apply = (b: VehicleBlock) => {
    const done = applyBlock(b, undefined, { vehicles: vs, bookings, blocks, policy }, { now: b.createdAt, by: 'desk-mobility' });
    for (const x of done.bookings) bookings[bookings.findIndex((y) => y.id === x.id)] = x;
    blocks.push(done.block);
  };
  apply({ id: 'VB-0001', vehicleId: 'FV-05', from: at('2026-12-08', '18:00'), to: at('2026-12-21', '12:00'), reason: 'damage', note: 'Pare-chocs arrière, garage Emil Frey Crissier', damageId: 'DR-0001', status: 'draft', createdAt: at('2026-12-08', '18:10'), by: 'desk-mobility' });
  apply({ id: 'VB-0002', vehicleId: 'FV-02', from: at('2026-12-16', '07:00'), to: at('2026-12-16', '19:00'), reason: 'service', note: 'Service annuel, garage Renault Prilly', status: 'draft', createdAt: at('2026-12-07', '09:15'), by: 'desk-mobility' });
  void zoeService;

  // 6. Odometers and batteries as of the last return; MFK of the Zoe moves no data.
  for (const v of vs) {
    const last = bookings.filter((b) => b.vehicleId === v.id && b.returned).sort((a, b) => b.returned!.at.localeCompare(a.returned!.at))[0];
    if (last?.returned) {
      v.odometerKm = last.returned.odometerKm;
      if (last.returned.energyPct !== undefined) v.energyPct = Math.min(100, last.returned.energyPct + 35);
    }
  }
  // 7. F8: permit holders who drive to customers in their own car, often (the report's "pool car
  // case": with a pool car they could commute by PT). Made last, so the history above is unchanged.
  const holders = new Set(permitHolders);
  for (const siteId of ['lausanne-hq', 'renens']) {
    const xs = pool[siteId]!.filter((e) => holders.has(e.id) && !(personaIds.has(e.id)));
    for (const e of xs.slice(0, siteId === 'renens' ? 4 : 10)) {
      const n = R.int(4, 7);
      for (let i = 0; i < n; i++) {
        const d = R.pick(days.filter((x) => x < '2026-12-01'));
        const customers = placeWeights.filter(([x, w]) => x.kind === 'customer' && w > 0);
        if (!customers.length) break;
        const place = R.weighted(customers);
        const trip = tripOf(e, place, d, 'ownCar', R.int(7 * 4, 10 * 4) * 15, R.int(14 * 4, 17 * 4) * 15);
        claimFor(trip, e, place);
      }
    }
  }

  // 8. Cyprien 10 Dec: the desk asked Ines about a ticket above the Paths price; she answers in the app.
  {
    const ines = E('E-0001');
    const t = tripOf(ines, P('PL-morges-leman-logistique'), '2026-12-02', 'pt', 8 * 60, 15 * 60, { purpose: 'Visite fournisseur, Morges' });
    claimFor(t, ines, P('PL-morges-leman-logistique'), { claimedChf: 24.6 });
    const c = claims[claims.length - 1]!;
    if (c.status === 'sent') c.questions = [{ by: 'desk-mobility', at: at('2026-12-08', '09:20'), note: 'Le billet dépasse le prix Paths : était-ce une carte journalière, ou pour deux personnes ?' }];
  }

  trips.sort((a, b) => a.id.localeCompare(b.id));
  return { vehicles: vs, blocks, bookings, damage, trips, claims, passes, licences };
}

function addMonth(m: string): string {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  return mo === 12 ? `${y + 1}-01` : `${y}-${pad(mo + 1, 2)}`;
}

/** The fleet file with its history. */
export function makeFleet(header: (notes?: string) => FixtureHeader, employees: Employee[] = [], sites: Site[] = [], personas: Record<string, string> = {}, permitHolders: readonly string[] = [], withHr: Employee[] = []): FleetFile {
  const base = { vehicles: vehicles(), places: places() };
  if (!employees.length || !sites.length) {
    return { ...header('Pool vehicles and places (data/demo/fleet.ts).'), ...base, blocks: [], bookings: [], damage: [], trips: [], claims: [], passes: {}, licences: {} };
  }
  const h = beforeFirstDay(makeHistory(employees, sites, personas, permitHolders), withHr);
  // makeHistory moved the odometers on its own copy of the vehicles: read them back.
  return {
    ...header('Pool vehicles, places and three months of fleet and trip history (F1, data/demo/fleet.ts).'),
    vehicles: h.vehicles,
    places: base.places,
    blocks: h.blocks,
    bookings: h.bookings,
    damage: h.damage,
    trips: h.trips,
    claims: h.claims,
    passes: h.passes,
    licences: h.licences,
  };
}

/**
 * U10 (run 3, H-05): a joiner has no trip, pool car or claim before their first working day.
 * Dropped after the draw, so the rest of the history (ids, other people) stays the same.
 */
function beforeFirstDay(h: History, withHr: Employee[]): History {
  const first = new Map(withHr.filter((e) => e.employment?.from).map((e) => [e.id, e.employment!.from!]));
  if (!first.size) return h;
  const early = (employeeId: string | undefined, date: string | undefined) => !!employeeId && !!date && first.has(employeeId) && date < first.get(employeeId)!;
  const trips = new Set(h.trips.filter((t) => early(t.employeeId, t.date)).map((t) => t.id));
  const bookings = new Set(h.bookings.filter((b) => (b.tripId && trips.has(b.tripId)) || early(b.employeeId, b.from.slice(0, 10))).map((b) => b.id));
  return {
    ...h,
    trips: h.trips.filter((t) => !trips.has(t.id)),
    bookings: h.bookings.filter((b) => !bookings.has(b.id)),
    blocks: h.blocks.filter((b) => !('bookingId' in b && b.bookingId && bookings.has(b.bookingId as string))),
    claims: h.claims.filter((c) => !(c.tripId && trips.has(c.tripId)) && !early(c.employeeId, c.date)),
    damage: h.damage.filter((d) => !(d.bookingId && bookings.has(d.bookingId))),
  };
}
