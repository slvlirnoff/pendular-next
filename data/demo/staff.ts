/**
 * Demo SA's staff list at real addresses: takes the staff of data/demo/employees.json as
 * data/demo/synth.ts made them (ids, invented names, sites, departments, HR and declared fields,
 * personas: everything the other demo files refer to stays) and moves each home to the nearest
 * real residential building address. Writes the file back with "source": "recorded".
 *
 *   pnpm tsx data/demo/staff.ts [--seed 7] [--no-motis]
 *   pnpm tsx data/demo/staff.ts --far 80       # then: record.ts commutes --only <the ids> --merge
 *
 * Addresses: swisstopo's official directory of building addresses (ADDRESSES_ZIP, default
 * data/raw/addresses-ch-2056.csv.zip from https://data.geo.admin.ch/ch.swisstopo.amtliches-
 * gebaeudeadressverzeichnis/), buildings with residents only, each used once. The synthetic
 * homes already sit where the people working in Lausanne and Renens live (BFS commuter flows),
 * so a home moves by tens of metres, rarely more than 300.
 *
 * Geocoding, as the desk would see it after an upload: the directory's own coordinate ("exact",
 * "swisstopo"). The people synth.ts gave a poor address keep a poor one, now typed from their
 * real address the way HR files are (no house number, a post box, a street that does not exist)
 * and looked up in the MOTIS geocoder (MOTIS_URL, default http://127.0.0.1:8080): whatever it
 * finds sets the quality ("street", "locality"), or "failed". They feed the desk's fix queue.
 * --no-motis marks them "failed" without asking. The six personas keep their mockup street when it
 * exists within 1 km. Same seed and same input, same file.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { lv95ToWgs84, wgs84ToLv95 } from '../../packages/reach/src/geo.js';
import type { EmployeesFile } from '../../packages/parking/src/fixtures.js';
import type { GeocodeQuality, HomeAddress } from '../../packages/parking/src/types.js';
import { serialize } from './synth.js';

const root = resolve(import.meta.dirname, '../..');
const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? undefined : (process.argv[i + 1] ?? '');
};
const SEED = Number(arg('seed') ?? 7);
const USE_MOTIS = !process.argv.includes('--no-motis');
const MOTIS = process.env.MOTIS_URL ?? 'http://127.0.0.1:8080';
const ZIP = process.env.ADDRESSES_ZIP ?? resolve(root, 'data/raw/addresses-ch-2056.csv.zip');
const PATH = process.env.EMPLOYEES_PATH ?? resolve(root, 'data/demo/employees.json');
const CELL = 100;
const MAX_RING = 10; // hectares around the synthetic home: 1 km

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
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
const round = (p: { lat: number; lon: number }) => ({ lat: Math.round(p.lat * 1e6) / 1e6, lon: Math.round(p.lon * 1e6) / 1e6 });

const input = JSON.parse(readFileSync(PATH, 'utf8')) as EmployeesFile;
const FAR = Number(arg('far') ?? 0);
if (FAR > 0) await moveFar(FAR);
if (input.source !== 'synthetic') console.warn(`note: ${PATH} is already "${input.source}"; its homes are moved again from where they are`);

// --- residential addresses around the synthetic homes ------------------------------------------
interface Addr { street: string; number: string; zip: string; town: string; e: number; n: number }
const key = (e: number, n: number): number => Math.floor(e / CELL) * 100_000 + Math.floor(n / CELL);
const wanted = new Set<number>();
for (const emp of input.employees) {
  const l = emp.home.location; if (!l) continue;
  const { e, n } = wgs84ToLv95(l.lat, l.lon);
  for (let dx = -MAX_RING; dx <= MAX_RING; dx++) for (let dy = -MAX_RING; dy <= MAX_RING; dy++) wanted.add(key(e + dx * CELL, n + dy * CELL));
}
const byCell = new Map<number, Addr[]>();
const csv = execFileSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);sys.stdout.buffer.write(z.read(z.namelist()[0]))', ZIP], { maxBuffer: 1 << 30 })
  .toString('utf8').replace(/^﻿/, '');
const lines = csv.split(/\r?\n/);
const head = lines[0]!.split(';');
const [cStr, cNum, cCat, cZip, cStat, cE, cN] = ['STN_LABEL', 'ADR_NUMBER', 'BDG_CATEGORY', 'ZIP_LABEL', 'ADR_STATUS', 'ADR_EASTING', 'ADR_NORTHING'].map((c) => head.indexOf(c));
const RESIDENTIAL = new Set(['residential', 'partly_residential', 'other_residential']);
for (let i = 1; i < lines.length; i++) {
  const f = lines[i]!.split(';');
  if (f.length < head.length || f[cStat!] !== 'real' || !RESIDENTIAL.has(f[cCat!]!) || !f[cNum!]) continue;
  const e = Number(f[cE!]), n = Number(f[cN!]);
  const k = key(e, n);
  if (!wanted.has(k)) continue;
  const z = f[cZip!]!;
  const a: Addr = { street: f[cStr!]!, number: f[cNum!]!, zip: z.slice(0, 4), town: z.slice(5), e, n };
  const list = byCell.get(k);
  if (list) list.push(a); else byCell.set(k, [a]);
}
console.log(`${[...byCell.values()].reduce((s, l) => s + l.length, 0)} residential addresses within 1 km of the synthetic homes`);

const used = new Set<Addr>();
/** The nearest unused residential address, among a few equally near ones at random. */
function nearest(e: number, n: number): Addr | null {
  const k0 = key(e, n);
  for (let ring = 0; ring <= MAX_RING; ring++) {
    const pool: Addr[] = [];
    for (let r = 0; r <= ring + 1 && r <= MAX_RING; r++) for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      for (const a of byCell.get(k0 + dx * 100_000 + dy) ?? []) if (!used.has(a)) pool.push(a);
    }
    if (pool.length) {
      pool.sort((a, b) => Math.hypot(a.e - e, a.n - n) - Math.hypot(b.e - e, b.n - n));
      const a = pick(pool.slice(0, 4));
      used.add(a);
      return a;
    }
  }
  return null;
}

/** A persona keeps the street of the mockups when it exists near there: the same number, or the nearest on it. */
function sameStreet(typed: string, e: number, n: number): Addr | null {
  const m = /^(.*\S)\s+(\d+\w?)$/.exec(typed.trim());
  if (!m) return null;
  const k0 = key(e, n);
  const on: Addr[] = [];
  for (let dx = -MAX_RING; dx <= MAX_RING; dx++) for (let dy = -MAX_RING; dy <= MAX_RING; dy++)
    for (const a of byCell.get(k0 + dx * 100_000 + dy) ?? []) if (!used.has(a) && a.street === m[1]) on.push(a);
  const a = on.find((x) => x.number === m[2]) ?? on.sort((x, y) => Math.hypot(x.e - e, x.n - n) - Math.hypot(y.e - e, y.n - n))[0];
  if (a) used.add(a);
  return a ?? null;
}

// --- typed the way HR files are -----------------------------------------------------------------
async function motisGeocode(text: string): Promise<{ lat: number; lon: number; type: string; houseNumber?: string } | null> {
  if (!USE_MOTIS) return null;
  try {
    const r = await fetch(`${MOTIS}/api/v1/geocode?text=${encodeURIComponent(text)}&language=fr`);
    if (!r.ok) return null;
    return ((await r.json()) as { lat: number; lon: number; type: string; houseNumber?: string }[])[0] ?? null;
  } catch { return null; }
}

async function messy(a: Addr, was: GeocodeQuality): Promise<HomeAddress> {
  const typed =
    was === 'street' ? (rnd() < 0.7 ? a.street : `${a.street.replace(/^(Chemin|Route|Avenue|Rue) /, (m) => ({ 'Chemin ': 'Ch. ', 'Route ': 'Rte ', 'Avenue ': 'Av. ', 'Rue ': 'R. ' })[m]!)} ${a.number}`)
      : was === 'locality' ? `Case postale ${int(10, 999)}`
        : `${pick(['Ch. des Vignes', 'Rte de la Gare', 'Imp. du Verger', 'Rue du Centre', 'Ch. du Moulin'])} ${int(1, 40)}b`;
  const found = await motisGeocode(was === 'locality' ? `${a.zip} ${a.town}` : `${typed}, ${a.zip} ${a.town}`);
  let quality: GeocodeQuality = 'failed';
  if (found) {
    const p = wgs84ToLv95(found.lat, found.lon);
    const d = Math.hypot(p.e - a.e, p.n - a.n);
    if (was === 'locality') quality = d < 5000 ? 'locality' : 'failed';
    else if (d > 1500) quality = 'failed'; // found something elsewhere: no use
    else if (found.type === 'ADDRESS' && found.houseNumber && d < 150) quality = 'exact';
    else quality = 'street';
  }
  return quality === 'failed' || !found
    ? { address: typed, postcode: a.zip, town: a.town, quality: 'failed' }
    : { address: typed, postcode: a.zip, town: a.town, location: round(found), quality, geocoder: 'motis' };
}

// --- move every home ---------------------------------------------------------------------------
const moved: number[] = [];
let kept = 0;
for (const emp of input.employees) {
  const l = emp.home.location;
  if (!l) { kept++; continue; } // synth.ts' failed ones: nothing to start from, they stay as typed
  const { e, n } = wgs84ToLv95(l.lat, l.lon);
  const a = (emp.persona ? sameStreet(emp.home.address, e, n) : null) ?? nearest(e, n);
  if (!a) { console.warn(`${emp.id}: no residential address within 1 km of ${l.lat},${l.lon}; kept`); kept++; continue; }
  moved.push(Math.hypot(a.e - e, a.n - n));
  emp.home = emp.home.quality === 'exact'
    ? { address: `${a.street} ${a.number}`, postcode: a.zip, town: a.town, location: round(lv95ToWgs84(a.e, a.n)), quality: 'exact', geocoder: 'swisstopo' }
    : await messy(a, emp.home.quality);
}

moved.sort((x, y) => x - y);
const q = input.employees.reduce<Record<string, number>>((m, e) => ((m[e.home.quality] = (m[e.home.quality] ?? 0) + 1), m), {});
const out: EmployeesFile = {
  ...input,
  source: 'recorded',
  generatedAt: new Date().toISOString(),
  generator: `data/demo/staff.ts seed ${SEED}, from ${input.generator}`,
  notes: 'Invented names (synth.ts); homes at real residential building addresses (swisstopo official directory of building addresses), the nearest to homes drawn with the BFS commuter flows 2020 to Lausanne and Renens; poor addresses geocoded with the MOTIS geocoder.',
};
const text = serialize('employees.json', out);
writeFileSync(PATH, text);
console.log(`${input.employees.length} employees, ${moved.length} moved (median ${Math.round(moved[moved.length >> 1] ?? 0)} m, 95% under ${Math.round(moved[Math.floor(moved.length * 0.95)] ?? 0)} m), ${kept} kept; geocoding ${JSON.stringify(q)} -> ${PATH}`);

/**
 * --far N: N staff who live in Lausanne or Renens move out to the Broye valley and the
 * Gros-de-Vaud, where PT to the sites is thin: real residential addresses there, drawn with the
 * number of addresses of each municipality. Personas, carpool partners and the fix queue stay.
 * Three in four of them work at the HQ. The ids moved are printed, to record them again.
 */
async function moveFar(count: number): Promise<never> {
  const FAR_COMMUNES = new Set(['Moudon', 'Lucens', 'Payerne', 'Avenches', 'Valbroye', 'Corcelles-près-Payerne', 'Henniez', 'Echallens', 'Bercher', 'Montilliez', 'Bottens', 'Oulens-sous-Echallens', 'Penthéréaz', 'Fey', 'Montanaire', 'Jorat-Mézières', 'Hermenches', 'Chavannes-sur-Moudon', 'Syens', 'Rossenges', 'Bioley-Magnoux', 'Ogens', 'Boulens', 'Villars-le-Terroir', 'Poliez-Pittet', 'Assens', 'Bretigny-sur-Morrens', 'Corcelles-le-Jorat', 'Ropraz', 'Vucherens']);
  const csv = execFileSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);sys.stdout.buffer.write(z.read(z.namelist()[0]))', ZIP], { maxBuffer: 1 << 30 }).toString('utf8').replace(/^\uFEFF/, '');
  const lines = csv.split(/\r?\n/);
  const h = lines[0]!.split(';');
  const [cStr, cNum, cCat, cZip, cCom, cStat, cE, cN] = ['STN_LABEL', 'ADR_NUMBER', 'BDG_CATEGORY', 'ZIP_LABEL', 'COM_NAME', 'ADR_STATUS', 'ADR_EASTING', 'ADR_NORTHING'].map((c) => h.indexOf(c));
  const pool: Addr[] = [];
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i]!.split(';');
    if (f.length < h.length || f[cStat!] !== 'real' || !['residential', 'partly_residential'].includes(f[cCat!]!) || !f[cNum!] || !FAR_COMMUNES.has(f[cCom!]!)) continue;
    const z = f[cZip!]!;
    pool.push({ street: f[cStr!]!, number: f[cNum!]!, zip: z.slice(0, 4), town: z.slice(5), e: Number(f[cE!]), n: Number(f[cN!]) });
  }
  const keep = new Set<string>(Object.values(input.personas));
  for (const e of input.employees) for (const p of e.declared.carpoolPartnerIds ?? []) { keep.add(e.id); keep.add(p); }
  const city = /^(Lausanne|Renens VD|Prilly|Pully)$/;
  const movable = input.employees.filter((e) => !keep.has(e.id) && e.home.quality === 'exact' && city.test(e.home.town));
  const hq = movable.filter((e) => e.siteId === 'lausanne-hq'), renens = movable.filter((e) => e.siteId === 'renens');
  const pickN = <T>(xs: T[], k: number): T[] => { const c = [...xs]; const out: T[] = []; while (out.length < k && c.length) out.push(c.splice(Math.floor(rnd() * c.length), 1)[0]!); return out; };
  const moved = [...pickN(hq, Math.round(count * 0.75)), ...pickN(renens, count - Math.round(count * 0.75))];
  for (const emp of moved) {
    const a = pool.splice(Math.floor(rnd() * pool.length), 1)[0]!;
    emp.home = { address: `${a.street} ${a.number}`, postcode: a.zip, town: a.town, location: round(lv95ToWgs84(a.e, a.n)), quality: 'exact', geocoder: 'swisstopo' };
  }
  moved.sort((a, b) => a.id.localeCompare(b.id));
  const out: EmployeesFile = { ...input, notes: `${input.notes ?? ''} ${moved.length} staff moved from the city to the Broye and the Gros-de-Vaud by staff.ts --far.`.trim() };
  writeFileSync(PATH, serialize('employees.json', out));
  const towns = moved.reduce<Record<string, number>>((m, e) => ((m[e.home.town] = (m[e.home.town] ?? 0) + 1), m), {});
  console.log(`${moved.length} moved: ${JSON.stringify(towns)}`);
  console.log(moved.map((e) => e.id).join(','));
  process.exit(0);
}
