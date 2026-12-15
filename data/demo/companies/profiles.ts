/**
 * The other demo companies (Cyprien 12 and 14 Dec 2026): each one a different feel. Places are
 * real towns, companies and people are invented. `make.ts` turns a profile into a fixtures folder
 * the world engine runs (apps/parking-world, --demo-dir).
 *
 *   D2 atelier-nord          precision workshop at Y-Parc, Yverdon: weak PT, 15 spaces, shifts
 *   D3 broye-services        intercommunal technical services, Payerne + Moudon depot: pool vehicles only
 *   D4 conseil-lavaux        consultancy in Cully: business travel and expense claims only
 *   D6 hopitaux-alpes-leman  hospital group on five sites (Rennaz, Vevey, Montreux, Aigle, Monthey), all modules
 *   D7 atelier-nord-day-one  D2 on the day of its first upload (data jobs under way)
 *   D5 new-company           empty: a desk user and nothing else
 */
import type { CompanyModules, DeskUser } from '../../../packages/parking/src/types.js';

export type Lang = 'fr' | 'de' | 'it' | 'en';
export type ShiftId = 'early' | 'late' | 'night';
export type PoolCategory = 'yearly' | 'occasional' | 'visitor' | 'carpool' | 'reserve' | 'fleet' | 'motorbike';

export interface SiteProfile {
  id: string;
  name: string;
  address: string;
  lat: number;
  lon: number;
  elev: number;
  /** Walk from the last stop to the door (minutes). */
  egressMin: number;
  /** Station the main line ends at. */
  station: string;
  /** BFS commune whose commuter flows give the homes (2020). */
  commune: string;
  /** Share of the staff. */
  share: number;
  /** Max home distance (km). */
  maxKm: number;
  shifts: ShiftId[];
  canton: string;
  openingHours: { from: string; to: string } | '24h';
  helpLine: { phone: string; hours: string };
}

export interface CarParkProfile {
  id: string;
  siteId: string;
  name: string;
  address: string;
  lat: number;
  lon: number;
  kind: 'owned' | 'rented';
  walkToSiteMin: number;
  pools: Partial<Record<PoolCategory, number>>;
  /** EV chargers in the yearly / occasional pools. */
  ev?: number;
  notes?: string;
}

export interface DeptProfile {
  name: string;
  weight: number;
  costCentre: string;
  /** Share of the department on shifts, and which shifts. */
  shift?: { share: number; ids: ShiftId[] };
}

export interface VehicleProfile {
  name: string;
  kind: 'ev' | 'car' | 'van' | 'ebike' | 'cargoBike';
  categoryId: string;
  energy?: 'electric' | 'hybrid' | 'petrol' | 'diesel';
  seats: number;
  rangeKm: number;
  perKmChf: number;
  siteId: string;
  /** Only these departments book it (vans, utility vehicles). */
  departments?: string[];
}

export interface PlaceProfile {
  name: string;
  kind: 'customer' | 'supplier' | 'event';
  address: string;
  town: string;
  lat: number;
  lon: number;
}

export interface CompanyProfile {
  id: string;
  name: string;
  legalEntities: string[];
  domain: string;
  /** One line on the company (fixtures notes, sign-in card). */
  about: string;
  staff: number;
  seed: number;
  modules: Required<Pick<CompanyModules, 'parking' | 'fleet' | 'travelExpense' | 'carpool' | 'survey'>>;
  /** Employee language mix; names come from `names` (first and last name pools). */
  languages: Partial<Record<Lang, number>>;
  names: { first: string[]; last: string[]; weight: number; lang?: Lang }[];
  contractPct: number[];
  sites: SiteProfile[];
  carParks: CarParkProfile[];
  depts: DeptProfile[];
  deskUsers: (Pick<DeskUser, 'id' | 'name' | 'role'> & { readOnly?: boolean; local?: string; siteIds?: string[]; carParkIds?: string[] })[];
  /** Offers kept from the Demo SA templates (parking companies). */
  offers: ('occasional' | 'visitor' | 'carpool' | 'release' | 'pt-subsidy' | 'bike-subsidy' | 'temporary-medical' | 'motorbike-day')[];
  /** JM task 2: business and operations request types kept from Demo SA (a work day needs day parking). */
  requestTypes?: ('work-day' | 'new-place' | 'taxi' | 'other-business')[];
  prices: { permitMonth: number; dayChf: number; carpoolMonth?: number; releaseCredit: number; ptSubsidy?: { pct: number; capChf: number }; bikeSubsidy?: { bike: number; ebike: number } };
  /** Tie-break inside a tier (company option): lottery (default) or seniority. */
  tieBreak?: 'lottery' | 'seniority';
  /** Share of staff with a car plate on file. */
  plates: number;
  plateCanton: string;
  vehicles: VehicleProfile[];
  places: PlaceProfile[];
  /** Pick a cast for the sign-in cards (parking companies). */
  cast?: boolean;
}

const FR_JURA = {
  first: ['Sandrine', 'Pierre-Alain', 'Joël', 'Christelle', 'Yann', 'Murielle', 'Cédric', 'Florence', 'Gilles', 'Fabienne', 'Steve', 'Nadine', 'Jérôme', 'Sylvie', 'Loïc', 'Karine', 'Raphaël', 'Mélissa', 'Didier', 'Tania'],
  last: ['Jaccard', 'Cuche', 'Gindrat', 'Vuille', 'Matthey', 'Pellaton', 'Huguenin', 'Robert-Nicoud', 'Rossel', 'Junod', 'Tissot', 'Burgat', 'Perrinjaquet', 'Mojon', 'Sandoz', 'Duvoisin', 'Gaillard', 'Bovay', 'Develey', 'Margot'],
  weight: 0.6,
};
const PT_NAMES = { first: ['João', 'Ana', 'Rui', 'Sónia', 'Paulo', 'Carla', 'Nuno', 'Marta', 'Tiago', 'Inês', 'Bruno', 'Filipa'], last: ['Ferreira', 'Pereira', 'Rodrigues', 'Santos', 'Oliveira', 'Gonçalves', 'Almeida', 'Teixeira', 'Carvalho', 'Sousa', 'Lopes', 'Fernandes'], weight: 0.2, lang: 'fr' as Lang };
const IT_NAMES = { first: ['Giuseppe', 'Maria', 'Antonio', 'Lucia', 'Salvatore', 'Rosa', 'Vincenzo', 'Angela', 'Domenico', 'Teresa'], last: ['Russo', 'Esposito', 'Greco', 'Lombardi', 'De Luca', 'Ricci', 'Marino', 'Conti', 'Gallo', 'Fontana'], weight: 0.1, lang: 'it' as Lang };
const BALKAN = { first: ['Arben', 'Valon', 'Drita', 'Besa', 'Dragan', 'Milica', 'Edin', 'Amra', 'Luan', 'Vesna'], last: ['Krasniqi', 'Berisha', 'Gashi', 'Hoxha', 'Petrović', 'Jovanović', 'Hadžić', 'Kovač', 'Shala', 'Morina'], weight: 0.1, lang: 'fr' as Lang };
const FR_BROYE = {
  first: ['Christophe', 'Nicole', 'Jean-Marc', 'Josiane', 'Frédéric', 'Monique', 'Olivier', 'Chantal', 'Pascal', 'Marlyse', 'Daniel', 'Corinne', 'Philippe', 'Anne-Lise', 'Bernard'],
  last: ['Rapo', 'Bersier', 'Chuard', 'Pillonel', 'Cantin', 'Marmy', 'Rey', 'Losey', 'Bise', 'Corminboeuf', 'Volery', 'Ducotterd', 'Thierrin', 'Collaud', 'Jan'],
  weight: 0.6,
};
const DE_SEELAND = { first: ['Urs', 'Ruedi', 'Heidi', 'Beat', 'Regula', 'Hansjörg', 'Ursula', 'Peter', 'Erika', 'Thomas'], last: ['Bula', 'Schorro', 'Herren', 'Gutknecht', 'Etter', 'Hurni', 'Kilchör', 'Mäder', 'Zbinden', 'Aebischer'], weight: 0.25, lang: 'de' as Lang };
const INTL = { first: ['Alexandra', 'Julien', 'Charlotte', 'Maximilian', 'Eleonora', 'Antoine', 'Victoria', 'Benjamin', 'Clara', 'Nicolas', 'Isabel', 'Samuel', 'Olivia', 'Raphael', 'Hélène', 'Matthias'], last: ['de Montmollin', 'Hofstetter', 'Lambelet', 'Vischer', 'Chevalley', 'Rinaldi', 'Wenger', 'Mercier', 'Delacrétaz', 'Ammann', 'Bertholet', 'Ruchonnet', 'Sutter', 'Pasquier', 'Kunz', 'Dutoit'], weight: 0.7 };
const EN_NAMES = { first: ['James', 'Emily', 'Oliver', 'Charlotte', 'Henry', 'Amelia', 'Thomas', 'Grace'], last: ['Hughes', 'Bennett', 'Fletcher', 'Spencer', 'Hamilton', 'Gardner', 'Lawson', 'Pearce'], weight: 0.15, lang: 'en' as Lang };
const DE_ZH = { first: ['Lukas', 'Nadine', 'Simon', 'Corinne', 'Matthias', 'Barbara', 'Florian', 'Andrea'], last: ['Brunner', 'Frei', 'Keller', 'Huber', 'Widmer', 'Bachmann', 'Egli', 'Wyss'], weight: 0.15, lang: 'de' as Lang };
const FR_CHABLAIS = {
  first: ['Laetitia', 'Sébastien', 'Stéphanie', 'Grégoire', 'Aurélie', 'Mathieu', 'Vanessa', 'Romain', 'Jessica', 'David', 'Caroline', 'Alexandre', 'Sabrina', 'Nicolas', 'Audrey', 'Fabrice', 'Joëlle', 'Kevin', 'Pauline', 'Thierry'],
  last: ['Vannay', 'Donnet', 'Cottet', 'Berra', 'Rithner', 'Turin', 'Rouiller', 'Gex', 'Borgeaud', 'Défago', 'Mariétan', 'Fracheboud', 'Chablais', 'Pot', 'Monay', 'Ruchet', 'Cherix', 'Veillon', 'Pittier', 'Dubi'],
  weight: 0.45,
};

const SLOT_SHIFT_HOURS: Record<ShiftId, [string, string]> = { early: ['06:00', '14:30'], late: ['14:00', '22:30'], night: ['04:30', '13:00'] };
export { SLOT_SHIFT_HOURS };

export const PROFILES: CompanyProfile[] = [
  {
    id: 'atelier-nord',
    name: 'Atelier Nord SA',
    legalEntities: ['Atelier Nord SA'],
    domain: 'atelier-nord.ch',
    about: 'Precision workshop at Y-Parc, Yverdon-les-Bains. Weak public transport, 15 spaces for 50 people, two shifts in the workshop.',
    staff: 50,
    seed: 20261402,
    modules: { parking: true, fleet: false, travelExpense: false, carpool: true, survey: true },
    languages: { fr: 0.9, de: 0.05, it: 0.05 },
    names: [FR_JURA, PT_NAMES, IT_NAMES, BALKAN],
    contractPct: [100, 100, 100, 100, 100, 100, 100, 80, 80, 60],
    sites: [
      { id: 'y-parc', name: 'Y-Parc', address: 'Rue Galilée 15, 1400 Yverdon-les-Bains', lat: 46.7655, lon: 6.6435, elev: 435, egressMin: 12, station: 'Yverdon-les-Bains', commune: 'Yverdon-les-Bains', share: 1, maxKm: 35, shifts: ['early', 'late'], canton: 'VD', openingHours: { from: '05:30', to: '23:00' }, helpLine: { phone: '024 555 20 10', hours: '07:30–17:00' } },
    ],
    carParks: [{ id: 'atelier-lot', siteId: 'y-parc', name: 'Atelier car park', address: 'Rue Galilée 15, Yverdon-les-Bains', lat: 46.7652, lon: 6.6431, kind: 'owned', walkToSiteMin: 1, pools: { yearly: 9, occasional: 2, carpool: 2, visitor: 2 }, ev: 2, notes: 'In front of the workshop. The two carpool spaces are by the door.' }],
    depts: [
      { name: 'Production', weight: 0.48, costCentre: 'CC-100', shift: { share: 0.85, ids: ['early', 'late'] } },
      { name: 'Assembly', weight: 0.14, costCentre: 'CC-110', shift: { share: 0.5, ids: ['early'] } },
      { name: 'Engineering', weight: 0.12, costCentre: 'CC-200' },
      { name: 'Quality', weight: 0.08, costCentre: 'CC-210' },
      { name: 'Logistics', weight: 0.08, costCentre: 'CC-300', shift: { share: 0.5, ids: ['early'] } },
      { name: 'Sales', weight: 0.05, costCentre: 'CC-400' },
      { name: 'Administration', weight: 0.05, costCentre: 'CC-500' },
    ],
    deskUsers: [
      { id: 'desk-mobility', name: 'Sandrine Jaccard', role: 'mobilityManager', local: 'sandrine.jaccard' },
      { id: 'desk-hr', name: 'Pierre-Alain Cuche', role: 'hr', local: 'pa.cuche' },
      { id: 'desk-finance', name: 'Murielle Vuille', role: 'finance', readOnly: true, local: 'murielle.vuille' },
    ],
    offers: ['occasional', 'visitor', 'carpool', 'release', 'pt-subsidy', 'bike-subsidy'],
    requestTypes: ['work-day', 'new-place', 'taxi'],
    prices: { permitMonth: 60, dayChf: 5, carpoolMonth: 30, releaseCredit: 3, ptSubsidy: { pct: 30, capChf: 450 }, bikeSubsidy: { bike: 300, ebike: 800 } },
    tieBreak: 'seniority',
    plates: 0.86,
    plateCanton: 'VD',
    vehicles: [],
    places: [
      { name: 'Micro-Mécanique Jura SA', kind: 'customer', address: 'Rue de l’Industrie 8, 2800 Delémont', town: 'Delémont', lat: 47.3594, lon: 7.3437 },
      { name: 'Horlogerie du Vallon Sàrl', kind: 'customer', address: 'Grand-Rue 12, 2610 Saint-Imier', town: 'Saint-Imier', lat: 47.1529, lon: 6.9972 },
      { name: 'Aciers Romands SA', kind: 'supplier', address: 'Route de Lausanne 40, 1400 Yverdon-les-Bains', town: 'Yverdon-les-Bains', lat: 46.7745, lon: 6.6298 },
    ],
    cast: true,
  },
  {
    id: 'broye-services',
    name: 'Services techniques Broye',
    legalEntities: ['Association intercommunale des services techniques de la Broye'],
    domain: 'broye-services.ch',
    about: 'Intercommunal technical services: roads, water, parks and buildings for the Broye communes. Fleet vehicles booked by the field teams, no parking management.',
    staff: 140,
    seed: 20261403,
    modules: { parking: false, fleet: true, travelExpense: false, carpool: false, survey: false },
    languages: { fr: 0.75, de: 0.25 },
    names: [FR_BROYE, DE_SEELAND, PT_NAMES, BALKAN],
    contractPct: [100, 100, 100, 100, 100, 100, 80, 80, 50],
    sites: [
      { id: 'payerne', name: 'Payerne', address: 'Rue de l’Industrie 12, 1530 Payerne', lat: 46.8217, lon: 6.938, elev: 450, egressMin: 8, station: 'Payerne', commune: 'Payerne', share: 0.7, maxKm: 30, shifts: ['early'], canton: 'VD', openingHours: { from: '06:00', to: '19:00' }, helpLine: { phone: '026 555 30 00', hours: '07:00–17:00' } },
      { id: 'moudon', name: 'Moudon depot', address: 'Route de Lucens 20, 1510 Moudon', lat: 46.668, lon: 6.7975, elev: 515, egressMin: 9, station: 'Moudon', commune: 'Moudon', share: 0.3, maxKm: 30, shifts: ['early'], canton: 'VD', openingHours: { from: '06:00', to: '18:00' }, helpLine: { phone: '021 555 90 40', hours: '07:00–16:30' } },
    ],
    carParks: [
      { id: 'payerne-yard', siteId: 'payerne', name: 'Payerne yard', address: 'Rue de l’Industrie 12, Payerne', lat: 46.8214, lon: 6.9384, kind: 'owned', walkToSiteMin: 1, pools: { fleet: 14 } },
      { id: 'moudon-yard', siteId: 'moudon', name: 'Moudon depot yard', address: 'Route de Lucens 20, Moudon', lat: 46.6683, lon: 6.7979, kind: 'owned', walkToSiteMin: 1, pools: { fleet: 7 } },
    ],
    depts: [
      { name: 'Roads', weight: 0.28, costCentre: 'CC-610', shift: { share: 0.6, ids: ['early'] } },
      { name: 'Water and sewage', weight: 0.2, costCentre: 'CC-620', shift: { share: 0.3, ids: ['early'] } },
      { name: 'Parks', weight: 0.16, costCentre: 'CC-630', shift: { share: 0.5, ids: ['early'] } },
      { name: 'Buildings', weight: 0.16, costCentre: 'CC-640' },
      { name: 'Electricity', weight: 0.1, costCentre: 'CC-650' },
      { name: 'Administration', weight: 0.1, costCentre: 'CC-690' },
    ],
    deskUsers: [
      { id: 'desk-mobility', name: 'Christophe Rapo', role: 'mobilityManager', local: 'christophe.rapo' },
      { id: 'desk-fleet', name: 'Josiane Chuard', role: 'fleetManager', local: 'josiane.chuard' },
      { id: 'desk-hr', name: 'Frédéric Pillonel', role: 'hr', local: 'frederic.pillonel' },
    ],
    offers: [],
    requestTypes: ['new-place', 'other-business'],
    prices: { permitMonth: 0, dayChf: 0, releaseCredit: 0 },
    plates: 0.9,
    plateCanton: 'VD',
    vehicles: [
      { name: 'Renault Master E-Tech #1', kind: 'van', categoryId: 'van', energy: 'electric', seats: 3, rangeKm: 180, perKmChf: 0.9, siteId: 'payerne', departments: ['Roads', 'Water and sewage', 'Parks', 'Buildings', 'Electricity'] },
      { name: 'Renault Master E-Tech #2', kind: 'van', categoryId: 'van', energy: 'electric', seats: 3, rangeKm: 180, perKmChf: 0.9, siteId: 'payerne', departments: ['Roads', 'Water and sewage', 'Parks', 'Buildings', 'Electricity'] },
      { name: 'Iveco Daily benne', kind: 'van', categoryId: 'van', energy: 'diesel', seats: 3, rangeKm: 600, perKmChf: 1.1, siteId: 'payerne', departments: ['Roads', 'Parks'] },
      { name: 'Iveco Daily plateau', kind: 'van', categoryId: 'van', energy: 'diesel', seats: 3, rangeKm: 600, perKmChf: 1.1, siteId: 'payerne', departments: ['Roads', 'Water and sewage'] },
      { name: 'Ford Transit Custom #1', kind: 'van', categoryId: 'van', energy: 'diesel', seats: 6, rangeKm: 700, perKmChf: 0.9, siteId: 'payerne', departments: ['Roads', 'Water and sewage', 'Parks', 'Buildings', 'Electricity'] },
      { name: 'Ford Transit Custom #2', kind: 'van', categoryId: 'van', energy: 'diesel', seats: 6, rangeKm: 700, perKmChf: 0.9, siteId: 'payerne', departments: ['Roads', 'Water and sewage', 'Parks', 'Buildings', 'Electricity'] },
      { name: 'VW Caddy', kind: 'van', categoryId: 'van', energy: 'petrol', seats: 2, rangeKm: 650, perKmChf: 0.8, siteId: 'payerne', departments: ['Buildings', 'Electricity'] },
      { name: 'Dacia Duster 4x4', kind: 'car', categoryId: 'estate', energy: 'petrol', seats: 5, rangeKm: 750, perKmChf: 0.7, siteId: 'payerne' },
      { name: 'Skoda Octavia Combi', kind: 'car', categoryId: 'estate', energy: 'hybrid', seats: 5, rangeKm: 800, perKmChf: 0.7, siteId: 'payerne' },
      { name: 'Renault Zoe', kind: 'ev', categoryId: 'small-ev', energy: 'electric', seats: 5, rangeKm: 300, perKmChf: 0.6, siteId: 'payerne' },
      { name: 'Peugeot e-208', kind: 'ev', categoryId: 'small-ev', energy: 'electric', seats: 5, rangeKm: 340, perKmChf: 0.6, siteId: 'payerne' },
      { name: 'Stromer ST2 #1', kind: 'ebike', categoryId: 'ebike', seats: 1, rangeKm: 80, perKmChf: 0, siteId: 'payerne' },
      { name: 'Stromer ST2 #2', kind: 'ebike', categoryId: 'ebike', seats: 1, rangeKm: 80, perKmChf: 0, siteId: 'payerne' },
      { name: 'Renault Kangoo E-Tech', kind: 'van', categoryId: 'van', energy: 'electric', seats: 2, rangeKm: 280, perKmChf: 0.8, siteId: 'moudon', departments: ['Roads', 'Water and sewage', 'Parks', 'Buildings', 'Electricity'] },
      { name: 'Iveco Daily benne Moudon', kind: 'van', categoryId: 'van', energy: 'diesel', seats: 3, rangeKm: 600, perKmChf: 1.1, siteId: 'moudon', departments: ['Roads', 'Parks'] },
      { name: 'Ford Ranger', kind: 'car', categoryId: 'estate', energy: 'diesel', seats: 5, rangeKm: 800, perKmChf: 0.9, siteId: 'moudon', departments: ['Roads', 'Water and sewage', 'Parks'] },
      { name: 'Toyota Yaris Hybrid', kind: 'car', categoryId: 'estate', energy: 'hybrid', seats: 5, rangeKm: 800, perKmChf: 0.6, siteId: 'moudon' },
      { name: 'Riese & Müller Load', kind: 'cargoBike', categoryId: 'cargo-bike', seats: 1, rangeKm: 60, perKmChf: 0, siteId: 'moudon' },
    ],
    places: [
      { name: 'Commune de Lucens, voirie', kind: 'customer', address: 'Rue de la Gare 3, 1522 Lucens', town: 'Lucens', lat: 46.7088, lon: 6.8389 },
      { name: 'Commune d’Avenches, bâtiments', kind: 'customer', address: 'Rue Centrale 33, 1580 Avenches', town: 'Avenches', lat: 46.8803, lon: 7.0408 },
      { name: 'STEP de la Broye', kind: 'customer', address: 'Route de la STEP 1, 1530 Payerne', town: 'Payerne', lat: 46.8291, lon: 6.9512 },
      { name: 'Réservoir des Granges', kind: 'customer', address: 'Chemin du Réservoir, 1523 Granges-près-Marnand', town: 'Valbroye', lat: 46.7604, lon: 6.8916 },
      { name: 'Commune d’Estavayer, espaces verts', kind: 'customer', address: 'Place de l’Église 2, 1470 Estavayer-le-Lac', town: 'Estavayer', lat: 46.8492, lon: 6.8466 },
      { name: 'Déchetterie de Moudon', kind: 'customer', address: 'Route de la Douane, 1510 Moudon', town: 'Moudon', lat: 46.6741, lon: 6.8055 },
      { name: 'Matériaux Broye SA', kind: 'supplier', address: 'Route de Grandcour 50, 1530 Payerne', town: 'Payerne', lat: 46.8338, lon: 6.9282 },
      { name: 'Garage du Pont Sàrl', kind: 'supplier', address: 'Avenue de la Gare 18, 1510 Moudon', town: 'Moudon', lat: 46.6705, lon: 6.7965 },
    ],
  },
  {
    id: 'conseil-lavaux',
    name: 'Conseil Lavaux SA',
    legalEntities: ['Conseil Lavaux SA'],
    domain: 'conseil-lavaux.ch',
    about: 'Management consultancy in Cully, clients across Switzerland: business trips by train and own car, expense claims. No car park, no fleet cars.',
    staff: 80,
    seed: 20261404,
    modules: { parking: false, fleet: false, travelExpense: true, carpool: false, survey: false },
    languages: { fr: 0.6, de: 0.25, en: 0.15 },
    names: [INTL, DE_ZH, EN_NAMES],
    contractPct: [100, 100, 100, 100, 100, 90, 80, 80, 80, 60],
    sites: [
      { id: 'cully', name: 'Cully', address: 'Place de la Gare 2, 1096 Cully', lat: 46.4886, lon: 6.729, elev: 380, egressMin: 3, station: 'Cully', commune: 'Bourg-en-Lavaux', share: 1, maxKm: 45, shifts: [], canton: 'VD', openingHours: { from: '07:00', to: '20:00' }, helpLine: { phone: '021 555 77 00', hours: '08:00–18:00' } },
    ],
    carParks: [],
    depts: [
      { name: 'Strategy', weight: 0.35, costCentre: 'CC-710' },
      { name: 'Operations consulting', weight: 0.25, costCentre: 'CC-720' },
      { name: 'Audit', weight: 0.15, costCentre: 'CC-730' },
      { name: 'Tax', weight: 0.1, costCentre: 'CC-740' },
      { name: 'IT', weight: 0.05, costCentre: 'CC-780' },
      { name: 'Administration', weight: 0.1, costCentre: 'CC-790' },
    ],
    deskUsers: [
      { id: 'desk-mobility', name: 'Alexandra Lambelet', role: 'mobilityManager', local: 'alexandra.lambelet' },
      { id: 'desk-hr', name: 'Matthias Vischer', role: 'hr', local: 'matthias.vischer' },
      { id: 'desk-finance', name: 'Hélène Bertholet', role: 'finance', readOnly: true, local: 'helene.bertholet' },
    ],
    offers: [],
    requestTypes: ['new-place', 'other-business', 'taxi'],
    prices: { permitMonth: 0, dayChf: 0, releaseCredit: 0 },
    plates: 0.55,
    plateCanton: 'VD',
    vehicles: [],
    places: [
      { name: 'Banque cantonale, siège de Berne', kind: 'customer', address: 'Bundesplatz 8, 3011 Bern', town: 'Bern', lat: 46.9466, lon: 7.4441 },
      { name: 'Zürcher Versicherung AG', kind: 'customer', address: 'Mythenquai 40, 8002 Zürich', town: 'Zürich', lat: 47.3594, lon: 8.5366 },
      { name: 'Genève Commerce SA', kind: 'customer', address: 'Rue du Rhône 50, 1204 Genève', town: 'Genève', lat: 46.2026, lon: 6.1489 },
      { name: 'Basler Pharma Logistik AG', kind: 'customer', address: 'Hochbergerstrasse 60, 4057 Basel', town: 'Basel', lat: 47.5735, lon: 7.5931 },
      { name: 'Fribourg Agroalimentaire SA', kind: 'customer', address: 'Route des Arsenaux 41, 1700 Fribourg', town: 'Fribourg', lat: 46.7983, lon: 7.1496 },
      { name: 'Énergies du Valais SA', kind: 'customer', address: 'Rue de l’Industrie 43, 1950 Sion', town: 'Sion', lat: 46.2286, lon: 7.3592 },
      { name: 'Neuchâtel Microtech SA', kind: 'customer', address: 'Rue Jaquet-Droz 1, 2000 Neuchâtel', town: 'Neuchâtel', lat: 46.9935, lon: 6.9387 },
      { name: 'Ticino Servizi SA', kind: 'customer', address: 'Via Pretorio 7, 6900 Lugano', town: 'Lugano', lat: 46.0047, lon: 8.9506 },
      { name: 'Lausanne Hôtellerie SA', kind: 'customer', address: 'Avenue de Rhodanie 2, 1007 Lausanne', town: 'Lausanne', lat: 46.5079, lon: 6.6262 },
      { name: 'Swiss Digital Forum', kind: 'event', address: 'Messeplatz 10, 4058 Basel', town: 'Basel', lat: 47.5634, lon: 7.6006 },
    ],
  },
  {
    id: 'hopitaux-alpes-leman',
    name: 'Groupe hospitalier Alpes-Léman',
    legalEntities: ['Groupe hospitalier Alpes-Léman', 'Alpes-Léman Services SA'],
    domain: 'gh-alpes-leman.ch',
    about: 'Hospital group on five sites between Vevey and Monthey (Vaud and Valais), about 4,000 staff, 24-hour shifts, patients and visitors on every car park.',
    staff: 4000,
    seed: 20261406,
    modules: { parking: true, fleet: true, travelExpense: true, carpool: true, survey: true },
    languages: { fr: 0.88, de: 0.04, it: 0.05, en: 0.03 },
    names: [FR_CHABLAIS, { ...PT_NAMES, weight: 0.2 }, { ...IT_NAMES, weight: 0.1 }, { ...BALKAN, weight: 0.15 }, { ...DE_SEELAND, weight: 0.05 }, { ...EN_NAMES, weight: 0.05 }],
    contractPct: [100, 100, 100, 100, 90, 80, 80, 80, 70, 60, 60, 50],
    sites: [
      { id: 'rennaz', name: 'Rennaz', address: 'Chemin des Roseaux 8, 1847 Rennaz', lat: 46.3895, lon: 6.9178, elev: 380, egressMin: 7, station: 'Villeneuve', commune: 'Rennaz', share: 0.52, maxKm: 45, shifts: ['early', 'late', 'night'], canton: 'VD', openingHours: '24h', helpLine: { phone: '021 555 50 00', hours: '24 h' } },
      { id: 'vevey', name: 'Vevey', address: 'Boulevard Paderewski 12, 1800 Vevey', lat: 46.4627, lon: 6.8418, elev: 395, egressMin: 6, station: 'Vevey', commune: 'Vevey', share: 0.13, maxKm: 40, shifts: ['early', 'late'], canton: 'VD', openingHours: { from: '05:30', to: '23:00' }, helpLine: { phone: '021 555 51 00', hours: '07:00–19:00' } },
      { id: 'montreux', name: 'Montreux', address: 'Avenue de Belmont 25, 1820 Montreux', lat: 46.433, lon: 6.911, elev: 410, egressMin: 9, station: 'Montreux', commune: 'Montreux', share: 0.11, maxKm: 40, shifts: ['early', 'late'], canton: 'VD', openingHours: { from: '05:30', to: '23:00' }, helpLine: { phone: '021 555 52 00', hours: '07:00–19:00' } },
      { id: 'aigle', name: 'Aigle', address: 'Chemin du Grand-Chêne 10, 1860 Aigle', lat: 46.318, lon: 6.97, elev: 420, egressMin: 8, station: 'Aigle', commune: 'Aigle', share: 0.09, maxKm: 40, shifts: ['early', 'late'], canton: 'VD', openingHours: { from: '05:30', to: '23:00' }, helpLine: { phone: '024 555 53 00', hours: '07:00–19:00' } },
      { id: 'monthey', name: 'Monthey', address: 'Route de Morgins 40, 1870 Monthey', lat: 46.253, lon: 6.954, elev: 430, egressMin: 10, station: 'Monthey', commune: 'Monthey', share: 0.15, maxKm: 40, shifts: ['early', 'late', 'night'], canton: 'VS', openingHours: '24h', helpLine: { phone: '024 555 54 00', hours: '24 h' } },
    ],
    carParks: [
      { id: 'rennaz-staff', siteId: 'rennaz', name: 'Rennaz staff car park', address: 'Chemin des Roseaux 8, Rennaz, levels -1 to -3', lat: 46.3891, lon: 6.9171, kind: 'owned', walkToSiteMin: 3, pools: { yearly: 620, occasional: 120, carpool: 40, reserve: 12, motorbike: 30, fleet: 8 }, ev: 30, notes: 'Staff levels -1 to -3. Night staff may park from 21:00.' },
      { id: 'rennaz-visitors', siteId: 'rennaz', name: 'Rennaz patients and visitors', address: 'Chemin des Roseaux 8, Rennaz, ground level', lat: 46.3899, lon: 6.9186, kind: 'owned', walkToSiteMin: 2, pools: { visitor: 280 }, ev: 10, notes: 'Run by the parking operator for patients; the desk books visitor spaces for guests of the group.' },
      { id: 'vevey-garage', siteId: 'vevey', name: 'Vevey garage', address: 'Boulevard Paderewski 12, Vevey', lat: 46.4624, lon: 6.8414, kind: 'owned', walkToSiteMin: 1, pools: { yearly: 120, occasional: 25, visitor: 40, carpool: 8, reserve: 4, fleet: 3 }, ev: 6 },
      { id: 'montreux-lot', siteId: 'montreux', name: 'Montreux car park', address: 'Avenue de Belmont 25, Montreux', lat: 46.4333, lon: 6.9116, kind: 'owned', walkToSiteMin: 2, pools: { yearly: 95, occasional: 20, visitor: 35, carpool: 6, reserve: 3, fleet: 2 }, ev: 4 },
      { id: 'aigle-lot', siteId: 'aigle', name: 'Aigle car park', address: 'Chemin du Grand-Chêne 10, Aigle', lat: 46.3184, lon: 6.9705, kind: 'owned', walkToSiteMin: 1, pools: { yearly: 110, occasional: 20, visitor: 30, carpool: 6, reserve: 3, fleet: 2 }, ev: 4 },
      { id: 'monthey-lot', siteId: 'monthey', name: 'Monthey car park', address: 'Route de Morgins 40, Monthey', lat: 46.2534, lon: 6.9545, kind: 'owned', walkToSiteMin: 2, pools: { yearly: 210, occasional: 40, visitor: 60, carpool: 10, reserve: 5, fleet: 3 }, ev: 8 },
    ],
    depts: [
      { name: 'Nursing', weight: 0.44, costCentre: 'CC-1100', shift: { share: 0.9, ids: ['early', 'late', 'night'] } },
      { name: 'Medicine', weight: 0.15, costCentre: 'CC-1200', shift: { share: 0.45, ids: ['early', 'late', 'night'] } },
      { name: 'Medico-technical', weight: 0.12, costCentre: 'CC-1300', shift: { share: 0.4, ids: ['early', 'late'] } },
      { name: 'Hospitality', weight: 0.1, costCentre: 'CC-1400', shift: { share: 0.7, ids: ['early', 'late'] } },
      { name: 'Logistics', weight: 0.07, costCentre: 'CC-1500', shift: { share: 0.6, ids: ['early', 'night'] } },
      { name: 'Administration', weight: 0.08, costCentre: 'CC-1600' },
      { name: 'IT', weight: 0.04, costCentre: 'CC-1700' },
    ],
    deskUsers: [
      { id: 'desk-mobility', name: 'Laetitia Vannay', role: 'mobilityManager', local: 'laetitia.vannay' },
      { id: 'desk-hr', name: 'Grégoire Donnet', role: 'hr', local: 'gregoire.donnet' },
      { id: 'desk-finance', name: 'Aurélie Berra', role: 'finance', readOnly: true, local: 'aurelie.berra' },
      { id: 'desk-fleet', name: 'Romain Rithner', role: 'fleetManager', local: 'romain.rithner' },
      { id: 'desk-reception', name: 'Accueil Rennaz', role: 'reception', local: 'accueil.rennaz', siteIds: ['rennaz'], carParkIds: ['rennaz-staff', 'rennaz-visitors'] },
      { id: 'desk-audit', name: 'Caroline Turin', role: 'auditor', readOnly: true, local: 'caroline.turin' },
    ],
    offers: ['occasional', 'visitor', 'carpool', 'release', 'pt-subsidy', 'bike-subsidy', 'temporary-medical', 'motorbike-day'],
    requestTypes: ['work-day', 'new-place', 'taxi', 'other-business'],
    prices: { permitMonth: 75, dayChf: 7, carpoolMonth: 35, releaseCredit: 3, ptSubsidy: { pct: 40, capChf: 800 }, bikeSubsidy: { bike: 300, ebike: 600 } },
    plates: 0.78,
    plateCanton: 'VD',
    vehicles: [
      { name: 'VW ID.3 Rennaz #1', kind: 'ev', categoryId: 'small-ev', energy: 'electric', seats: 5, rangeKm: 400, perKmChf: 0.6, siteId: 'rennaz' },
      { name: 'VW ID.3 Rennaz #2', kind: 'ev', categoryId: 'small-ev', energy: 'electric', seats: 5, rangeKm: 400, perKmChf: 0.6, siteId: 'rennaz' },
      { name: 'Skoda Enyaq', kind: 'ev', categoryId: 'large-ev', energy: 'electric', seats: 5, rangeKm: 450, perKmChf: 0.7, siteId: 'rennaz' },
      { name: 'Toyota Corolla TS', kind: 'car', categoryId: 'estate', energy: 'hybrid', seats: 5, rangeKm: 800, perKmChf: 0.7, siteId: 'rennaz' },
      { name: 'Mercedes eVito (pharmacie)', kind: 'van', categoryId: 'van', energy: 'electric', seats: 3, rangeKm: 260, perKmChf: 0.9, siteId: 'rennaz', departments: ['Logistics'] },
      { name: 'Renault Kangoo E-Tech (laboratoire)', kind: 'van', categoryId: 'van', energy: 'electric', seats: 2, rangeKm: 280, perKmChf: 0.8, siteId: 'rennaz', departments: ['Logistics', 'Medico-technical'] },
      { name: 'Renault Zoe Vevey', kind: 'ev', categoryId: 'small-ev', energy: 'electric', seats: 5, rangeKm: 300, perKmChf: 0.6, siteId: 'vevey' },
      { name: 'Fiat 500e Montreux', kind: 'ev', categoryId: 'small-ev', energy: 'electric', seats: 4, rangeKm: 250, perKmChf: 0.6, siteId: 'montreux' },
      { name: 'Peugeot e-208 Aigle', kind: 'ev', categoryId: 'small-ev', energy: 'electric', seats: 5, rangeKm: 340, perKmChf: 0.6, siteId: 'aigle' },
      { name: 'Skoda Octavia Combi Monthey', kind: 'car', categoryId: 'estate', energy: 'hybrid', seats: 5, rangeKm: 800, perKmChf: 0.7, siteId: 'monthey' },
      { name: 'Renault Kangoo E-Tech Monthey', kind: 'van', categoryId: 'van', energy: 'electric', seats: 2, rangeKm: 280, perKmChf: 0.8, siteId: 'monthey', departments: ['Logistics'] },
      { name: 'Stromer ST3 Rennaz', kind: 'ebike', categoryId: 'ebike', seats: 1, rangeKm: 80, perKmChf: 0, siteId: 'rennaz' },
    ],
    places: [
      { name: 'CHUV, direction des soins', kind: 'customer', address: 'Rue du Bugnon 46, 1011 Lausanne', town: 'Lausanne', lat: 46.5255, lon: 6.6418 },
      { name: 'Hôpital du Valais, Sion', kind: 'customer', address: 'Avenue du Grand-Champsec 80, 1951 Sion', town: 'Sion', lat: 46.2238, lon: 7.3769 },
      { name: 'Laboratoire Romand d’Analyses SA', kind: 'supplier', address: 'Route de Genève 70, 1004 Lausanne', town: 'Lausanne', lat: 46.5236, lon: 6.6156 },
      { name: 'Pharma Chablais Distribution SA', kind: 'supplier', address: 'Zone industrielle 5, 1844 Villeneuve', town: 'Villeneuve', lat: 46.3956, lon: 6.9268 },
      { name: 'EMS Les Tilleuls', kind: 'customer', address: 'Chemin des Tilleuls 4, 1815 Clarens', town: 'Montreux', lat: 46.4433, lon: 6.8955 },
      { name: 'Centre de formation santé, Lausanne', kind: 'event', address: 'Avenue de Beaumont 21, 1011 Lausanne', town: 'Lausanne', lat: 46.5222, lon: 6.6428 },
    ],
    cast: true,
  },
];

export const profileOf = (id: string): CompanyProfile => {
  const p = PROFILES.find((x) => x.id === id);
  if (!p) throw new Error(`no demo company ${id} (have ${PROFILES.map((x) => x.id).join(', ')})`);
  return p;
};
