/**
 * Demo SA's staff list: 1,200 invented people living at real building addresses, where the
 * people who work in Lausanne and Renens actually live. Writes data/demo/employees.json
 * (EmployeesFile, packages/parking/src/fixtures.ts), "source": "recorded".
 *
 *   pnpm tsx data/demo/staff.ts [--seed 7] [--hq 950] [--renens 250] [--no-motis]
 *
 * Homes: the BFS commuter flows of packages/reach (employed persons by commune of residence and
 * of work, 2020, spread on the hectares like the residents aged 20 to 64) give, for each site's
 * municipality, how many of its workers live on every hectare. A hectare is drawn with that
 * weight, then one residential building address in it from swisstopo's official directory of
 * building addresses (ADDRESSES_ZIP, default data/raw/addresses-ch-2056.csv.zip from
 * https://data.geo.admin.ch/ch.swisstopo.amtliches-gebaeudeadressverzeichnis/). A hectare with
 * none takes the nearest residential address within 300 m, or is drawn again.
 *
 * Geocoding, as the desk would see it after an upload: the directory's own coordinate
 * ("exact", "swisstopo"). About 2% of the list is typed the way real HR files are: no house
 * number, a typo, a post-box town only. Those go through the MOTIS geocoder (MOTIS_URL, default
 * http://127.0.0.1:8080) and keep what it finds ("street" or "locality"), or none ("failed"):
 * they feed the desk's fix queue. --no-motis marks them without asking.
 *
 * Names are drawn from lists of common first and last names, independently, so they belong to
 * nobody in particular. Same seed, same file.
 *
 * The six personas are picked here by where they live; data/demo/record.ts checks them against
 * the recorded commutes and may move them.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadCommuting, loadGrid, lv95ToWgs84, wgs84ToLv95 } from '../../packages/reach/src/index.js';
import type { EmployeesFile } from '../../packages/parking/src/fixtures.js';
import type { Employee, GeocodeQuality, HomeAddress, Lang, PersonaId } from '../../packages/parking/src/types.js';

const root = resolve(import.meta.dirname, '../..');
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : (process.argv[i + 1] ?? '');
};
const SEED = Number(arg('seed') ?? 7);
const COUNTS = { 'lausanne-hq': Number(arg('hq') ?? 950), renens: Number(arg('renens') ?? 250) };
const USE_MOTIS = !process.argv.includes('--no-motis');
const MOTIS = process.env.MOTIS_URL ?? 'http://127.0.0.1:8080';
const ZIP = process.env.ADDRESSES_ZIP ?? resolve(root, 'data/raw/addresses-ch-2056.csv.zip');
const OUT = process.env.EMPLOYEES_PATH ?? resolve(root, 'data/demo/employees.json');

// --- random ------------------------------------------------------------------------------------
function mulberry32(a: number): () => number {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(SEED);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const pickW = <T>(xs: readonly (readonly [T, number])[]): T => {
  let r = rnd() * xs.reduce((s, [, w]) => s + w, 0);
  for (const [x, w] of xs) if ((r -= w) < 0) return x;
  return xs[xs.length - 1]![0];
};
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

// --- sites -------------------------------------------------------------------------------------
const SITES = {
  'lausanne-hq': { lat: 46.5171, lon: 6.6356 }, // Avenue de la Gare 10, Lausanne
  renens: { lat: 46.5372, lon: 6.5884 }, // Rue du Simplon 5, Renens
} as const;
type SiteKey = keyof typeof SITES;

// --- where the workers of each site live -------------------------------------------------------
const grid = loadGrid();
const commuting = loadCommuting(grid);
if (!commuting) throw new Error('packages/reach/data/commuters.json is missing');
const cellAt = (e: number, n: number): number => {
  let best = -1, bd = Infinity;
  for (let c = 0; c < grid.count; c++) {
    const d = (grid.e[c]! - e) ** 2 + (grid.n[c]! - n) ** 2;
    if (d < bd) { bd = d; best = c; }
  }
  return best;
};
const hectareKey = (e: number, n: number): number => Math.floor((e - grid.e0) / grid.cellM) * 100_000 + Math.floor((n - grid.n0) / grid.cellM);
const homeCells: Record<SiteKey, [number, number][]> = { 'lausanne-hq': [], renens: [] };
for (const site of Object.keys(SITES) as SiteKey[]) {
  const { e, n } = wgs84ToLv95(SITES[site].lat, SITES[site].lon);
  const w = commuting.to(cellAt(e, n));
  if (!w) throw new Error(`no commuters for ${site}`);
  for (let c = 0; c < grid.count; c++) if (w.perCell[c]! > 0) homeCells[site].push([c, w.perCell[c]!]);
  console.log(`${site}: ${w.name}, ${w.placed} of ${w.total} workers placed on ${homeCells[site].length} hectares`);
}

// --- residential addresses on those hectares ---------------------------------------------------
interface Addr { street: string; number: string; zip: string; town: string; commune: string; e: number; n: number }
const wanted = new Set<number>();
for (const site of Object.keys(SITES) as SiteKey[]) for (const [c] of homeCells[site]) {
  const k = hectareKey(grid.e[c]!, grid.n[c]!);
  for (let dx = -3; dx <= 3; dx++) for (let dy = -3; dy <= 3; dy++) wanted.add(k + dx * 100_000 + dy);
}
const byHectare = new Map<number, Addr[]>();
const csv = execFileSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);sys.stdout.buffer.write(z.read(z.namelist()[0]))', ZIP], { maxBuffer: 1 << 30 }).toString('utf8').replace(/^﻿/, '');
const lines = csv.split(/\r?\n/);
const h = lines[0]!.split(';');
const col = (name: string): number => h.indexOf(name);
const [cStr, cNum, cCat, cZip, cCom, cStat, cE, cN] = ['STN_LABEL', 'ADR_NUMBER', 'BDG_CATEGORY', 'ZIP_LABEL', 'COM_NAME', 'ADR_STATUS', 'ADR_EASTING', 'ADR_NORTHING'].map(col);
const RESIDENTIAL = new Set(['residential', 'partly_residential', 'other_residential']);
for (let i = 1; i < lines.length; i++) {
  const f = lines[i]!.split(';');
  if (f.length < h.length || f[cStat!] !== 'real' || !RESIDENTIAL.has(f[cCat!]!) || !f[cNum!]) continue;
  const e = Number(f[cE!]), n = Number(f[cN!]);
  const k = hectareKey(e, n);
  if (!wanted.has(k)) continue;
  const zipLabel = f[cZip!]!;
  const a: Addr = { street: f[cStr!]!, number: f[cNum!]!, zip: zipLabel.slice(0, 4), town: zipLabel.slice(5), commune: f[cCom!]!, e, n };
  const list = byHectare.get(k);
  if (list) list.push(a); else byHectare.set(k, [a]);
}
console.log(`${[...byHectare.values()].reduce((s, l) => s + l.length, 0)} residential addresses on ${byHectare.size} hectares`);

const used = new Set<string>();
function addressNear(c: number): Addr | null {
  const k = hectareKey(grid.e[c]!, grid.n[c]!);
  for (let ring = 0; ring <= 3; ring++) {
    const pool: Addr[] = [];
    for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
      for (const a of byHectare.get(k + dx * 100_000 + dy) ?? []) if (!used.has(`${a.e},${a.n}`)) pool.push(a);
    }
    if (pool.length) { const a = pick(pool); used.add(`${a.e},${a.n}`); return a; }
  }
  return null;
}

// --- people ------------------------------------------------------------------------------------
const FIRST = {
  fr: ['Ines', 'Léa', 'Chloé', 'Camille', 'Manon', 'Julie', 'Sarah', 'Laura', 'Emma', 'Zoé', 'Alice', 'Céline', 'Nathalie', 'Sophie', 'Valérie', 'Anne', 'Isabelle', 'Mélanie', 'Aurélie', 'Elodie',
    'Lucas', 'Hugo', 'Nathan', 'Thomas', 'Julien', 'Nicolas', 'Mathieu', 'Olivier', 'Pierre', 'David', 'Alexandre', 'Sébastien', 'Christophe', 'Laurent', 'Yann', 'Florian', 'Bastien', 'Loïc', 'Raphaël', 'Antoine'],
  de: ['Anna', 'Lara', 'Lena', 'Nina', 'Sandra', 'Andrea', 'Claudia', 'Barbara', 'Simone', 'Corinne', 'Daniel', 'Martin', 'Thomas', 'Reto', 'Urs', 'Stefan', 'Marco', 'Patrick', 'Lukas', 'Jonas'],
  it: ['Giulia', 'Chiara', 'Francesca', 'Elena', 'Sara', 'Luca', 'Marco', 'Matteo', 'Andrea', 'Davide'],
  en: ['Emily', 'Hannah', 'Olivia', 'James', 'Daniel', 'Michael', 'Ryan', 'Priya', 'Arjun', 'Mei'],
} as const;
const LAST = {
  fr: ['Bovet', 'Rochat', 'Favre', 'Chevalley', 'Pittet', 'Cuendet', 'Monnier', 'Jaquier', 'Bujard', 'Golay', 'Rossier', 'Mercier', 'Perrin', 'Dubois', 'Martin', 'Girard', 'Chappuis', 'Reymond', 'Pasche', 'Vuilleumier',
    'Bonvin', 'Gilliéron', 'Desarzens', 'Cornaz', 'Pidoux', 'Jaccard', 'Duc', 'Blanc', 'Mottier', 'Bettex', 'Nicod', 'Rapin', 'Ferreira', 'Da Silva', 'Pereira', 'Rodrigues', 'Gashi', 'Krasniqi', 'Nguyen', 'Haddad'],
  de: ['Müller', 'Meier', 'Schmid', 'Keller', 'Weber', 'Huber', 'Steiner', 'Brunner', 'Baumann', 'Frei', 'Zimmermann', 'Moser', 'Graf', 'Wyss', 'Fischer'],
  it: ['Rossi', 'Bianchi', 'Ferrari', 'Colombo', 'Bernasconi', 'Fontana', 'Galli', 'Conti'],
  en: ['Smith', 'Taylor', 'Brown', 'Wilson', 'Patel', 'Shah', 'Chen', 'Kumar'],
} as const;
const strip = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');

const DEPTS: Record<SiteKey, readonly (readonly [string, number])[]> = {
  'lausanne-hq': [['Finance', 10], ['HR', 6], ['IT', 14], ['R&D', 22], ['Sales', 16], ['Marketing', 8], ['Legal', 4], ['Operations', 14], ['Logistics', 6]],
  renens: [['Logistics', 50], ['Operations', 25], ['R&D', 15], ['IT', 10]],
};
const COST_CENTRE: Record<string, string> = { Finance: 'CC-110', HR: 'CC-120', IT: 'CC-300', 'R&D': 'CC-410', Sales: 'CC-510', Marketing: 'CC-520', Legal: 'CC-130', Operations: 'CC-600', Logistics: 'CC-700' };
const SHIFTS = { early: ['06:00', '14:30'], late: ['14:00', '22:30'], night: ['04:30', '13:00'] } as const;

// Typed the way HR files are: a few addresses the desk has to fix.
type Mess = 'none' | 'noNumber' | 'typo' | 'townOnly' | 'unknown';
const MESS: (readonly [Mess, number])[] = [['none', 980], ['noNumber', 7], ['typo', 6], ['townOnly', 4], ['unknown', 3]];

async function motisGeocode(text: string): Promise<{ lat: number; lon: number; type: string; houseNumber?: string } | null> {
  if (!USE_MOTIS) return null;
  try {
    const r = await fetch(`${MOTIS}/api/v1/geocode?text=${encodeURIComponent(text)}&language=fr`);
    if (!r.ok) return null;
    const list = (await r.json()) as { lat: number; lon: number; type: string; houseNumber?: string }[];
    return list[0] ?? null;
  } catch { return null; }
}

function typo(s: string): string {
  const i = 2 + Math.floor(rnd() * Math.max(1, s.length - 4));
  return s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2);
}

async function home(a: Addr): Promise<HomeAddress> {
  const exact: HomeAddress = { address: `${a.street} ${a.number}`, postcode: a.zip, town: a.town, location: round(lv95ToWgs84(a.e, a.n)), quality: 'exact', geocoder: 'swisstopo' };
  const mess = pickW(MESS);
  if (mess === 'none') return exact;
  const typed: Record<Exclude<Mess, 'none'>, string> = {
    noNumber: a.street,
    typo: `${typo(a.street)} ${a.number}`,
    townOnly: `Case postale ${int(10, 999)}`,
    unknown: `${pick(['Ch. des Vignes', 'Rte de la Gare', 'Imp. du Verger', 'Rue du Centre'])} ${int(1, 40)}b`,
  };
  const address = typed[mess];
  const found = await motisGeocode(mess === 'townOnly' ? `${a.zip} ${a.town}` : `${address}, ${a.zip} ${a.town}`);
  let quality: GeocodeQuality = 'failed';
  if (found) {
    const d = Math.hypot(...Object.values(wgs84ToLv95(found.lat, found.lon)).map((v, i) => v - [a.e, a.n][i]!));
    if (mess !== 'townOnly' && d > 3000) quality = 'failed'; // found something elsewhere: no use
    else if (mess === 'townOnly') quality = 'locality';
    else if (found.type === 'ADDRESS' && found.houseNumber && d < 150) quality = 'exact';
    else quality = 'street';
    if (mess === 'unknown' && d > 1000) quality = 'failed';
  }
  return quality === 'failed' || !found
    ? { address, postcode: a.zip, town: a.town, quality: 'failed' }
    : { address, postcode: a.zip, town: a.town, location: round(found), quality, geocoder: 'motis' };
}
const round = (p: { lat: number; lon: number }) => ({ lat: Math.round(p.lat * 1e6) / 1e6, lon: Math.round(p.lon * 1e6) / 1e6 });

function language(a: Addr): Lang {
  const zip = Number(a.zip);
  if (zip >= 6500 && zip < 7000) return 'it';
  if (zip < 3000) return pickW([['fr', 88], ['en', 6], ['de', 4], ['it', 2]]); // Romandy
  return pickW([['de', 85], ['fr', 10], ['en', 5]]);
}

const employees: Employee[] = [];
const emails = new Set<string>();
const today = new Date('2026-12-09');
let n = 0;
for (const site of Object.keys(SITES) as SiteKey[]) {
  for (let k = 0; k < COUNTS[site]; k++) {
    let a: Addr | null = null;
    for (let tries = 0; !a && tries < 20; tries++) a = addressNear(pickW(homeCells[site]));
    if (!a) throw new Error('no address found after 20 draws');
    const lang = language(a);
    const firstName = pick(FIRST[lang]);
    const lastName = pick(rnd() < 0.8 ? LAST[lang] : LAST.fr);
    let email = `${strip(firstName)}.${strip(lastName)}@demo-sa.ch`;
    for (let i = 2; emails.has(email); i++) email = `${strip(firstName)}.${strip(lastName)}${i}@demo-sa.ch`;
    emails.add(email);
    const department = pickW(DEPTS[site]);
    const shiftWork = department === 'Logistics' ? rnd() < 0.7 : department === 'Operations' ? rnd() < 0.2 : false;
    const shiftId = shiftWork ? pickW([['early', 5], ['late', 4], ['night', 1]] as const) : undefined;
    const start = shiftId ? SHIFTS[shiftId][0] : pick(['07:30', '08:00', '08:00', '08:30', '09:00']);
    const end = shiftId ? SHIFTS[shiftId][1] : `${String(Number(start.slice(0, 2)) + 9).padStart(2, '0')}:${start.slice(3)}`;
    const contractPct = pickW([[100, 70], [90, 6], [80, 14], [60, 7], [50, 3]] as const);
    const days = (['mon', 'tue', 'wed', 'thu', 'fri'] as const).slice(0, Math.max(1, Math.round(contractPct / 20)));
    const seniorityYears = Math.min(35, Math.floor(-Math.log(1 - rnd()) * 7));
    const hired = new Date(today); hired.setFullYear(today.getFullYear() - seniorityYears); hired.setMonth(int(0, 11), 1);
    const grade = `G${Math.min(12, Math.max(3, 4 + Math.round(seniorityYears / 5) + int(-1, 2)))}`;
    const hasCar = rnd() < 0.72;
    n++;
    employees.push({
      id: `E-${String(n).padStart(4, '0')}`,
      firstName, lastName, email, language: lang, siteId: site, department, costCentre: COST_CENTRE[department]!, contractPct,
      workPattern: { weekdays: [...days], start, end, ...(shiftId ? { shiftId } : {}) },
      home: await home(a),
      hr: { grade, seniorityYears, hiredOn: hired.toISOString().slice(0, 10), onCall: department === 'IT' && rnd() < 0.15, shiftWork, companyCar: department === 'Sales' && rnd() < 0.3 },
      declared: {
        ...(rnd() < 0.45 ? { dependants: int(1, 3) } : {}),
        ...(hasCar ? { plates: [`${pickW([['VD', 85], ['FR', 8], ['VS', 3], ['GE', 2], ['NE', 2]] as const)} ${int(1000, 699999)}`] } : {}),
        ...(rnd() < 0.015 ? { reducedMobility: true } : {}),
      },
    });
  }
}

// --- personas, by where they live (checked against the recorded commutes later) ---------------
const km = (e: Employee): number => {
  const l = e.home.location; if (!l) return Infinity;
  const s = SITES[e.siteId as SiteKey];
  return Math.hypot((l.lat - s.lat) * 111.2, (l.lon - s.lon) * 76.5);
};
const ok = (e: Employee): boolean => e.home.quality === 'exact' && !e.persona;
const staffIn = employees.reduce<Map<string, number>>((m, e) => m.set(e.home.town, (m.get(e.home.town) ?? 0) + 1), new Map());
const office = (e: Employee): boolean => !e.workPattern.shiftId && e.workPattern.weekdays.length === 5;
const choose = (id: PersonaId, f: (e: Employee) => boolean, by: (e: Employee) => number): string => {
  const c = employees.filter((e) => ok(e) && f(e)).sort((a, b) => by(a) - by(b))[0];
  if (!c) throw new Error(`no candidate for persona ${id}`);
  c.persona = id;
  return c.id;
};
const personas: Record<PersonaId, string> = {
  // A village with almost nobody else from the company, full time at HQ: the PT trip is long.
  badPt: choose('badPt', (e) => e.siteId === 'lausanne-hq' && office(e) && (staffIn.get(e.home.town) ?? 0) <= 2 && km(e) > 15 && km(e) < 30 && !!e.declared.plates, (e) => -km(e) + rnd()),
  // Near a main line, drives today: could switch.
  couldSwitch: choose('couldSwitch', (e) => e.siteId === 'lausanne-hq' && office(e) && !!e.declared.plates && /^(Morges|Vevey|Yverdon-les-Bains|Montreux|Nyon)$/.test(e.home.town), (e) => rnd()),
  reducedMobility: choose('reducedMobility', (e) => e.siteId === 'lausanne-hq' && office(e) && km(e) > 6 && km(e) < 20, (e) => rnd()),
  earlyShift: choose('earlyShift', (e) => e.siteId === 'renens' && e.workPattern.shiftId === 'early' && km(e) > 10 && km(e) < 25, (e) => rnd()),
  carpool: choose('carpool', (e) => e.siteId === 'renens' && (office(e) || e.workPattern.shiftId === 'early') && !!e.declared.plates && km(e) > 12 && km(e) < 30, (e) => rnd()),
  cyclist: choose('cyclist', (e) => e.siteId === 'lausanne-hq' && office(e) && km(e) > 3 && km(e) < 7, (e) => rnd()),
};
const rm = employees.find((e) => e.id === personas.reducedMobility)!;
rm.declared = { ...rm.declared, reducedMobility: true, plates: rm.declared.plates ?? [`VD ${int(1000, 699999)}`] };
const cp = employees.find((e) => e.id === personas.carpool)!;
const partner = employees.filter((e) => e.id !== cp.id && e.siteId === 'renens' && e.home.location && !e.persona)
  .sort((a, b) => Math.hypot(a.home.location!.lat - cp.home.location!.lat, a.home.location!.lon - cp.home.location!.lon) - Math.hypot(b.home.location!.lat - cp.home.location!.lat, b.home.location!.lon - cp.home.location!.lon))[0]!;
partner.workPattern = { ...cp.workPattern };
cp.declared = { ...cp.declared, carpoolPartnerIds: [partner.id] };
partner.declared = { ...partner.declared, carpoolPartnerIds: [cp.id] };
const cy = employees.find((e) => e.id === personas.cyclist)!;
delete cy.declared.plates;

const file: EmployeesFile = {
  source: 'recorded',
  generatedAt: new Date().toISOString(),
  generator: `data/demo/staff.ts seed ${SEED}`,
  notes: 'Invented names; homes at real residential building addresses (swisstopo official directory of building addresses), drawn with the BFS commuter flows 2020 to Lausanne and Renens. Messy addresses geocoded with MOTIS.',
  companyId: 'demo-sa',
  personas,
  employees,
};
writeFileSync(OUT, JSON.stringify(file, null, 1) + '\n');
const q = employees.reduce<Record<string, number>>((m, e) => ((m[e.home.quality] = (m[e.home.quality] ?? 0) + 1), m), {});
console.log(`${employees.length} employees -> ${OUT}; geocoding ${JSON.stringify(q)}; personas ${JSON.stringify(personas)}`);
