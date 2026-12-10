/**
 * F0: the demo fleet and places (data/demo/fleet.json, `FleetFile`). Demo SA has 8 cars, 2 vans
 * and 6 bikes over its two sites (review page, question 11), and about ten customer places in Vaud,
 * Fribourg and Valais. F1 adds the history: off-service blocks, three months of bookings, trips and
 * claims, persona passes and licences.
 *
 * Called by synth.ts (`pnpm demo:synth`); deterministic, no clock.
 */
import type { FixtureHeader, FleetFile } from '../../packages/parking/src/fixtures.js';
import type { FleetVehicle, Place, Rule } from '../../packages/parking/src/types.js';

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
  // Spaces F1-F6 (HQ garage) and R7-R9 (Renens lot). F1 adds the `fleet` pools that hold them and sets `poolId`.
  const hq = { siteId: 'lausanne-hq', carParkId: 'lhq-garage' };
  const rn = { siteId: 'renens', carParkId: 'renens-lot', keys: { kind: 'reception' as const, where: RENENS_DESK } };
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
    car({ id: 'FV-01', name: 'VW ID.3', plate: 'VD 512 344', kind: 'ev', categoryId: 'small-ev', ...hq, space: 'F1', seats: 5, rangeKm: 310, features: ['winterTyres', 'chargingCable'], odometerKm: 18442, energyPct: 94, mfkDue: '2027-01-22', serviceDue: { atKm: 30000 }, tyres: 'winter', bookableBy: LICENCE_B }),
    car({ id: 'FV-02', name: 'Renault Zoe', plate: 'VD 377 201', kind: 'ev', categoryId: 'small-ev', ...hq, space: 'F2', seats: 5, rangeKm: 210, features: ['winterTyres', 'chargingCable'], odometerKm: 41210, energyPct: 64, mfkDue: '2027-06-30', serviceDue: { on: '2026-12-16' }, tyres: 'winter', bookableBy: LICENCE_B }),
    car({ id: 'FV-03', name: 'Skoda Enyaq', plate: 'VD 640 118', kind: 'ev', categoryId: 'large-ev', ...hq, space: 'F3', seats: 5, rangeKm: 400, features: ['towBar', 'winterTyres', 'fourByFour', 'chargingCable'], odometerKm: 27904, energyPct: 88, mfkDue: '2028-03-15', serviceDue: { atKm: 45000 }, tyres: 'winter', internalPrice: { perKmChf: 0.8 }, bookableBy: LICENCE_B }),
    car({ id: 'FV-04', name: 'Tesla Model Y', plate: 'VD 718 090', kind: 'ev', categoryId: 'large-ev', ...hq, space: 'F4', seats: 5, rangeKm: 450, features: ['towBar', 'winterTyres', 'automatic', 'chargingCable'], odometerKm: 12301, energyPct: 91, mfkDue: '2029-02-01', serviceDue: { atKm: 40000 }, tyres: 'winter', internalPrice: { perKmChf: 0.8 }, bookableBy: LICENCE_B }),
    car({ id: 'FV-05', name: 'Toyota Corolla TS', plate: 'VD 155 732', kind: 'car', categoryId: 'estate', ...hq, space: 'F5', seats: 5, rangeKm: 800, features: ['towBar', 'winterTyres', 'childSeat', 'automatic'], odometerKm: 63380, energyPct: 70, mfkDue: '2027-04-10', serviceDue: { atKm: 75000 }, tyres: 'winter', bookableBy: LICENCE_B }),
    car({ id: 'FV-06', name: 'VW ID. Buzz Cargo', plate: 'VD 288 905', kind: 'van', categoryId: 'van', ...hq, space: 'F6', seats: 3, rangeKm: 330, features: ['towBar', 'winterTyres', 'chargingCable'], odometerKm: 21544, energyPct: 80, mfkDue: '2028-09-01', serviceDue: { atKm: 40000 }, tyres: 'winter', internalPrice: { perKmChf: 0.9, perHourChf: 5 }, bookableBy: { all: [LICENCE_B, { field: 'department', op: 'in', value: ['Operations', 'Logistics'] }] }, note: 'Facilities and Logistics first; others with the desk.' }),
    car({ id: 'FV-07', name: 'Fiat 500e', plate: 'VD 902 416', kind: 'ev', categoryId: 'small-ev', ...rn, space: 'R7', seats: 4, rangeKm: 250, features: ['winterTyres', 'chargingCable'], odometerKm: 9120, energyPct: 77, mfkDue: '2030-05-01', serviceDue: { atKm: 30000 }, tyres: 'winter', bookableBy: LICENCE_B }),
    car({ id: 'FV-08', name: 'Dacia Jogger', plate: 'VD 433 617', kind: 'car', categoryId: 'estate', ...rn, space: 'R8', seats: 7, rangeKm: 700, features: ['winterTyres', 'roofRack'], odometerKm: 38772, energyPct: 55, mfkDue: '2027-11-20', serviceDue: { atKm: 45000 }, tyres: 'winter', bookableBy: LICENCE_B }),
    car({ id: 'FV-09', name: 'Renault Kangoo E-Tech', plate: 'VD 260 884', kind: 'van', categoryId: 'van', ...rn, space: 'R9', seats: 2, rangeKm: 280, features: ['winterTyres', 'chargingCable'], odometerKm: 17650, energyPct: 92, mfkDue: '2028-02-14', serviceDue: { atKm: 30000 }, tyres: 'winter', internalPrice: { perKmChf: 0.9, perHourChf: 5 }, bookableBy: { all: [LICENCE_B, { field: 'department', op: 'in', value: ['Operations', 'Logistics'] }] } }),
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

/** The fleet file. F1 fills blocks, bookings, damage, trips, claims, passes and licences. */
export function makeFleet(header: (notes?: string) => FixtureHeader): FleetFile {
  return {
    ...header('Pool vehicles and places (F0, data/demo/fleet.ts). History (bookings, trips, claims) comes with F1.'),
    vehicles: vehicles(),
    places: places(),
    blocks: [],
    bookings: [],
    damage: [],
    trips: [],
    claims: [],
    passes: {},
    licences: {},
  };
}
