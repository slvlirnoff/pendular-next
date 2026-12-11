/**
 * Geocoder step one (Q6, 11 Dec): a local copy of the official building address directory of
 * swisstopo ("Amtliches Gebäudeadressverzeichnis", free open data, "© swisstopo"), loaded from a CSV
 * that `scripts/register-update.sh` downloads (daily, where the network allows: the WSL machine).
 *
 * A house the directory has is an exact match at its entrance point. Otherwise the next geocoder
 * answers and the directory adds why the match is doubtful: the house number is not in the street,
 * the street is not in that postcode (but in another of the town), or not in the town at all. Text
 * checks on every address: a PO box, an address abroad, and a home placed on a company site.
 *
 * The file is read on first use (the server warms it up a minute after start) and again when it
 * changes (checked at most once an hour). Without a file the text checks still run.
 */
import { createReadStream, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { LatLon } from '@pareto/parking';
import type { GeocodeResult, Geocoder } from './sources.js';

export interface RegisterEntry {
  /** "Rue du Lac 12a, 1530 Payerne" as the directory writes it. */
  label: string;
  location: LatLon;
  egid?: string;
}

export interface RegisterIndex {
  /** postcode|street|number -> entry */
  houses: Map<string, RegisterEntry>;
  /** postcode|street -> one entry of the street (its first house). */
  streets: Map<string, RegisterEntry>;
  /** town -> its postcodes */
  townZips: Map<string, Set<string>>;
  /** town|street -> the postcodes where the street is */
  townStreets: Map<string, Set<string>>;
  size: number;
  /** Rows left out, by why: planned or outdated, no street, no postcode, no coordinates. */
  skipped: Record<'status' | 'street' | 'postcode' | 'coordinates', number>;
  /** ADR_STATUS values left out and how many rows had each. */
  skippedStatus: Record<string, number>;
}

/** swisstopo's approximate LV95 -> WGS84 formula (about 1 m). */
export function lv95ToWgs84(e: number, n: number): LatLon {
  const y = (e - 2_600_000) / 1e6;
  const x = (n - 1_200_000) / 1e6;
  const lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y * y * y;
  const lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.014 * x * x * x;
  return { lat: Math.round(((lat * 100) / 36) * 1e6) / 1e6, lon: Math.round(((lon * 100) / 36) * 1e6) / 1e6 };
}

const ABBREV: [RegExp, string][] = [
  [/\bch\b/g, 'chemin'],
  [/\bav\b/g, 'avenue'],
  [/\brte\b/g, 'route'],
  [/\bbd\b/g, 'boulevard'],
  [/\bimp\b/g, 'impasse'],
  [/\bpl\b/g, 'place'],
  [/\bst\b/g, 'saint'],
  [/\bste\b/g, 'sainte'],
  [/str\b/g, 'strasse'],
];

/** Street name for matching: no accents, case, punctuation; common short forms written out. */
export function normStreet(s: string): string {
  let t = s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  for (const [re, by] of ABBREV) t = t.replace(re, by);
  return t.replace(/\s+/g, ' ');
}

export const normTown = (s: string): string => normStreet(s.replace(/\b(VD|FR|GE|VS|NE|JU|BE)\b\s*$/, ''));
const normNumber = (s: string): string => s.toLowerCase().replace(/\s+/g, '').replace(/bis$/, 'a');

/** "Rue du Lac 12 bis" -> street "Rue du Lac", number "12bis"; "12, rue du Lac" too. */
export function splitAddress(address: string): { street: string; number: string | null } {
  const a = address.trim().replace(/\s+/g, ' ');
  const end = /^(.*?\D)\s*,?\s*(\d+\s*[a-zA-Z]?(?:\s*bis|\s*ter)?)$/.exec(a);
  if (end) return { street: end[1]!.replace(/[,\s]+$/, ''), number: end[2]! };
  const start = /^(\d+\s*[a-zA-Z]?)\s*,?\s+(.*\D.*)$/.exec(a);
  if (start) return { street: start[2]!, number: start[1]! };
  return { street: a, number: null };
}

const key = (...p: string[]) => p.join('|');

export function emptyIndex(): RegisterIndex {
  return { houses: new Map(), streets: new Map(), townZips: new Map(), townStreets: new Map(), size: 0, skipped: { status: 0, street: 0, postcode: 0, coordinates: 0 }, skippedStatus: {} };
}

/** One directory row into the index. Columns by name (the CSV's header), so their order does not matter. */
export function addRow(ix: RegisterIndex, r: Record<string, string>): void {
  const status = (r.ADR_STATUS ?? '').toLowerCase();
  // Planned and outdated addresses are no one's home yet (or any more).
  if (status && status !== 'real' && status !== '1' && status !== 'existing') {
    ix.skipped.status++;
    ix.skippedStatus[status] = (ix.skippedStatus[status] ?? 0) + 1;
    return;
  }
  const street = r.STN_LABEL ?? '';
  const number = r.ADR_NUMBER ?? '';
  const zip = /^(\d{4})\s*(.*)$/.exec(r.ZIP_LABEL ?? '');
  const e = Number(r.ADR_EASTING);
  const n = Number(r.ADR_NORTHING);
  if (!street) return void ix.skipped.street++;
  if (!zip) return void ix.skipped.postcode++;
  if (!Number.isFinite(e) || !Number.isFinite(n) || !e || !n) return void ix.skipped.coordinates++;
  const [, postcode, town] = zip as unknown as [string, string, string];
  const s = normStreet(street);
  const t = normTown(town || r.COM_NAME || '');
  const entry: RegisterEntry = { label: `${street}${number ? ` ${number}` : ''}, ${postcode} ${town}`.trim(), location: lv95ToWgs84(e, n), ...(r.BDG_EGID ? { egid: r.BDG_EGID } : {}) };
  if (number) ix.houses.set(key(postcode, s, normNumber(number)), entry);
  if (!ix.streets.has(key(postcode, s))) ix.streets.set(key(postcode, s), entry);
  if (t) {
    const z = ix.townZips.get(t) ?? new Set<string>();
    z.add(postcode);
    ix.townZips.set(t, z);
    const ts = ix.townStreets.get(key(t, s)) ?? new Set<string>();
    ts.add(postcode);
    ix.townStreets.set(key(t, s), ts);
  }
  ix.size++;
}

function splitCsv(line: string, sep: string): string[] {
  if (!line.includes('"')) return line.split(sep);
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) {
      if (c === '"' && line[i + 1] === '"') (cur += '"'), i++;
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) out.push(cur), (cur = '');
    else cur += c;
  }
  out.push(cur);
  return out;
}

/** The directory's CSV (";" or "," separated, header row) into an index. */
export async function loadRegister(file: string): Promise<RegisterIndex> {
  const ix = emptyIndex();
  let head: string[] | null = null;
  let sep = ';';
  let rows = 0;
  const lines = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const raw of lines) {
    const line = raw.replace(/^﻿/, '');
    if (!line.trim()) continue;
    if (!head) {
      sep = line.split(';').length >= line.split(',').length ? ';' : ',';
      head = splitCsv(line, sep).map((h) => h.trim().toUpperCase());
      continue;
    }
    // Let the server answer between chunks: the file is about 400k rows for two cantons.
    if (++rows % 20_000 === 0) await new Promise((r) => setImmediate(r));
    const cells = splitCsv(line, sep);
    const r: Record<string, string> = {};
    head.forEach((h, i) => (r[h] = (cells[i] ?? '').trim()));
    addRow(ix, r);
  }
  return ix;
}

export type RegisterAnswer =
  | { kind: 'house'; entry: RegisterEntry }
  | { kind: 'noHouse' | 'noNumber'; street: RegisterEntry }
  | { kind: 'otherPostcode'; postcodes: string[] }
  | { kind: 'noStreet' }
  | { kind: 'unknownTown' };

/** What the directory says about an address. */
export function lookUp(ix: RegisterIndex, q: { address: string; postcode: string; town: string }): RegisterAnswer {
  const { street, number } = splitAddress(q.address);
  const s = normStreet(street);
  const pc = q.postcode.trim();
  const t = normTown(q.town);
  if (number) {
    const hit = ix.houses.get(key(pc, s, normNumber(number)));
    if (hit) return { kind: 'house', entry: hit };
  }
  const st = ix.streets.get(key(pc, s));
  if (st) return { kind: number ? 'noHouse' : 'noNumber', street: st };
  const elsewhere = ix.townStreets.get(key(t, s));
  if (elsewhere?.size) return { kind: 'otherPostcode', postcodes: [...elsewhere] };
  if (ix.townZips.has(t) || [...ix.townZips.values()].some((z) => z.has(pc))) return { kind: 'noStreet' };
  return { kind: 'unknownTown' };
}

const PO_BOX = /\b(case postale|cp|postfach|casella postale|c\.?p\.?|po box|p\.?o\.? box)\b\s*\d*/i;
const SWISS_POSTCODE = /^\d{4}$/;
const ABROAD = /\b(france|deutschland|germany|allemagne|italia|italy|italie|österreich|austria|autriche|liechtenstein)\b|^(F|D|I|A|FL)-?\d{4,5}$/i;
/** A home this close to a company site is likely the site's own address typed in. */
export const NEAR_SITE_M = 120;

function metres(a: LatLon, b: LatLon): number {
  const r = 6_371_000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

/** Text checks that need no directory: a PO box, an address abroad. */
export function textDoubts(q: { address: string; postcode: string; town: string }): ('poBox' | 'abroad')[] {
  const out: ('poBox' | 'abroad')[] = [];
  if (PO_BOX.test(q.address)) out.push('poBox');
  if ((q.postcode && !SWISS_POSTCODE.test(q.postcode.trim())) || ABROAD.test(q.town) || ABROAD.test(q.postcode)) out.push('abroad');
  return out;
}

function withDoubts(g: GeocodeResult, add: NonNullable<GeocodeResult['doubts']>): GeocodeResult {
  if (!add.length) return g;
  const doubts = [...new Set([...(g.doubts ?? []), ...add])];
  return { ...g, doubts };
}

export interface RegisterSource {
  /** The index now (null until a file is loaded); starts a load or a re-read when due. */
  index(): RegisterIndex | null;
  /** The index once the load under way (if any) is done. */
  ready?(): Promise<RegisterIndex | null>;
}

/** What the log says about a loaded directory, with the rows left out and why. */
export function registerSummary(ix: RegisterIndex, file: string, seconds: number): string {
  const k = ix.skipped;
  const left = k.status + k.street + k.postcode + k.coordinates;
  const statuses = Object.entries(ix.skippedStatus).map(([s, n]) => `${s} ${n}`).join(', ');
  const why = left ? `; ${left} left out (${[k.status ? `status ${k.status}${statuses ? `: ${statuses}` : ''}` : '', k.street ? `no street ${k.street}` : '', k.postcode ? `no postcode ${k.postcode}` : '', k.coordinates ? `no coordinates ${k.coordinates}` : ''].filter(Boolean).join('; ')})` : '';
  return `building address directory: ${ix.size} addresses from ${file} in ${seconds} s${why}`;
}

/**
 * A register read from a file on first use (not at start: about 10 s for two cantons), and read
 * again when the file changes (checked at most once an hour). The first geocode waits for it.
 */
export function fileRegister(file: string, log: (m: string) => void = () => {}): RegisterSource {
  let ix: RegisterIndex | null = null;
  let mtime = 0;
  let checked = 0;
  let loading: Promise<RegisterIndex | null> | null = null;
  const check = () => {
    const now = Date.now();
    if (loading || now - checked < 60 * 60 * 1000) return;
    checked = now;
    let m = 0;
    try {
      m = statSync(file).mtimeMs;
    } catch {
      return;
    }
    if (m === mtime) return;
    const t0 = Date.now();
    loading = loadRegister(file)
      .then((x) => {
        ix = x;
        mtime = m;
        log(registerSummary(x, file, Math.round((Date.now() - t0) / 100) / 10));
        return x;
      })
      .catch((err) => (log(`building address directory: ${file} not read (${String(err)})`), ix))
      .finally(() => (loading = null));
  };
  return {
    index() {
      check();
      return ix;
    },
    async ready() {
      check();
      return loading ? loading : ix;
    },
  };
}

/** One answer: the directory's house when it has it, else the next geocoder with the directory's doubts. */
export async function registerAnswer(reg: RegisterSource | null, next: Geocoder, q: { address: string; postcode: string; town: string }, sites: LatLon[], nextAnswer?: GeocodeResult): Promise<GeocodeResult> {
  const text = textDoubts(q);
  const ix = (reg?.ready ? await reg.ready() : reg?.index()) ?? null;
  const a = ix && q.address ? lookUp(ix, q) : null;
  let g: GeocodeResult;
  if (a?.kind === 'house') g = { location: a.entry.location, quality: 'exact', matched: a.entry.label, geocoder: 'swisstopo' };
  else {
    g = nextAnswer ?? (await next.geocode(q));
    const add: NonNullable<GeocodeResult['doubts']> = [];
    if (a?.kind === 'noHouse') add.push('houseNumber');
    if (a?.kind === 'noNumber') add.push('noNumber');
    if (a?.kind === 'otherPostcode') add.push('postcode');
    if (a?.kind === 'noStreet') add.push('street');
    // The next geocoder's own "exact" is not a house the directory knows.
    if (a && g.quality === 'exact') g = { ...g, quality: 'street' };
    g = withDoubts(g, add);
  }
  const near = g.location ? sites.some((s) => metres(s, g.location!) < NEAR_SITE_M) : false;
  return withDoubts(g, [...text, ...(near ? (['nearSite'] as const) : [])]);
}

/** The geocoder with the directory as step one (and the text checks). */
export function registerGeocoder(next: Geocoder, opts: { register: RegisterSource | null; sites: LatLon[] }): Geocoder {
  const geo: Geocoder = {
    kind: next.kind,
    geocode: (q) => registerAnswer(opts.register, next, q, opts.sites),
  };
  if (next.geocodeMany) {
    const many = next.geocodeMany.bind(next);
    geo.geocodeMany = async (qs, tick) => {
      const ix = (opts.register?.ready ? await opts.register.ready() : opts.register?.index()) ?? null;
      // Houses the directory has skip the next geocoder; the rest go to it in one batch.
      const hits = qs.map((q) => (ix && q.address ? lookUp(ix, q) : null));
      const rest = qs.filter((_, i) => hits[i]?.kind !== 'house');
      const answers = rest.length ? await many(rest, tick) : [];
      let k = 0;
      return Promise.all(qs.map((q, i) => registerAnswer(opts.register, next, q, opts.sites, hits[i]?.kind === 'house' ? undefined : answers[k++])));
    };
  }
  return geo;
}
