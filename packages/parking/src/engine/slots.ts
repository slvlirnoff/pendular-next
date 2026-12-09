/**
 * Slots and the time segments capacity is counted in (T6).
 *
 * A slot is a named time window of the company's one slot list (`CompanyConfig.slotTypes`). Each
 * car park's day is cut into segments at every edge of the slots it sells; a booking, release or
 * permit takes (or gives) one space in each segment its slot covers. A slot fits when each of its
 * segments has a free space. Because slots are intervals on one line, counting per segment is
 * enough to know real spaces exist: a night-shift booking (04:30 to 13:00) and an afternoon
 * booking (13:00 to 19:00) share one space. Permits hold the whole day.
 *
 * A slot whose `to` is not after its `from` ends the next day: it is booked on its start date and
 * its tail ("spill") counts in the next date's first segments.
 *
 * Pure TS, no I/O.
 */
import { DEFAULT_SLOT_TYPES } from '../config.js';
import type { CarPark, CarParkId, Chf, CompanyConfig, DayPart, Employee, IsoDate, Offer, Site, SlotType, SlotTypeId } from '../types.js';
import { addDays, toMin } from './dates.js';

/** A time segment of a day, "HH:MM-HH:MM" (end "24:00" for midnight). */
export type Seg = string;
/** A count per segment. */
export type Counts = Record<Seg, number>;

const DAY = 24 * 60;

/** A slot, a booking or a release: what is held, by slot id (T6) or by the older day part. */
export interface SlotRef {
  slotId?: SlotTypeId;
  part?: DayPart;
}

type SlotConfig = Pick<CompanyConfig, 'slotTypes'> & Partial<Pick<CompanyConfig, 'release' | 'shiftSlotsOpenToAll'>>;

/** The company's slot list; the tool default (full, morning, afternoon) when it names none. */
export function companySlots(config?: Partial<SlotConfig> | null): SlotType[] {
  return config?.slotTypes?.length ? config.slotTypes : DEFAULT_SLOT_TYPES;
}

/** Release rules (T6, Q2): both on unless the company says otherwise (the behaviour before T6). */
export function releaseRulesOf(config?: Partial<SlotConfig> | null): { partial: boolean; splitOnRebook: boolean } {
  return { partial: config?.release?.partial ?? true, splitOnRebook: config?.release?.splitOnRebook ?? true };
}

/** Minutes [from, to) from the start date's midnight; `to` past 1440 for a slot ending the next day. */
export function spanOf(slot: Pick<SlotType, 'from' | 'to'>): [number, number] {
  const f = toMin(slot.from);
  let t = toMin(slot.to);
  if (t <= f) t += DAY;
  return [f, t];
}

/** Whether a slot ends the next day (Q8). */
export function overnight(slot: Pick<SlotType, 'from' | 'to'>): boolean {
  return spanOf(slot)[1] > DAY;
}

/** Whether a car park's access hours cover a slot (P8). */
export function hoursCover(cp: Pick<CarPark, 'accessHours'>, slot: Pick<SlotType, 'from' | 'to'>): boolean {
  if (cp.accessHours === '24h') return true;
  const f = toMin(cp.accessHours.from);
  let t = toMin(cp.accessHours.to);
  if (t <= f) t += DAY;
  const [a, b] = spanOf(slot);
  return f <= a && b <= t;
}

/**
 * A car park's slots: the company list, minus slots limited to other car parks, minus slots
 * outside its access hours, minus shift slots of shifts its site does not have (when the site is
 * given). No car park: the whole company list.
 */
export function carParkSlots(config: Partial<SlotConfig> | null | undefined, carPark?: Pick<CarPark, 'id' | 'accessHours'> | null, site?: Pick<Site, 'shifts'> | null): SlotType[] {
  return companySlots(config).filter(
    (s) => (!carPark || ((!s.carParkIds || s.carParkIds.includes(carPark.id)) && hoursCover(carPark, s))) && (!s.shiftId || !site || site.shifts.some((x) => x.id === s.shiftId)),
  );
}

/** A shift slot is shown to that shift's workers only, unless the company opens them to all (Q5). */
export function visibleTo(slot: SlotType, config: Partial<SlotConfig> | null | undefined, employee?: Pick<Employee, 'workPattern'> | null): boolean {
  if (!slot.shiftId || config?.shiftSlotsOpenToAll) return true;
  return employee?.workPattern?.shiftId === slot.shiftId;
}

/**
 * The slots a person can book with an offer at a car park, in the order the app shows them: the
 * person's own shift slot first, then the list order. `offer.slotIds` narrows the car park's slots.
 */
export function bookableSlots(
  config: Partial<SlotConfig> | null | undefined,
  offer: Pick<Offer, 'slotIds'> | null | undefined,
  carPark: Pick<CarPark, 'id' | 'accessHours'> | null | undefined,
  site?: Pick<Site, 'shifts'> | null,
  employee?: Pick<Employee, 'workPattern'> | null,
): SlotType[] {
  const list = carParkSlots(config, carPark, site).filter((s) => (!offer?.slotIds || offer.slotIds.includes(s.id)) && visibleTo(s, config, employee));
  const own = employee?.workPattern?.shiftId;
  return [...list.filter((s) => own && s.shiftId === own), ...list.filter((s) => !(own && s.shiftId === own))];
}

const LEGACY: Record<DayPart, SlotTypeId> = { full: 'full', am: 'am', pm: 'pm', shift: 'full' };

/** The slot id of a booking or release: its `slotId`, else read from the older day part. */
export function slotIdOf(x: SlotRef): SlotTypeId {
  return x.slotId ?? LEGACY[x.part ?? 'full'];
}

/** The company's full-day slot: `full`, else the longest. */
export function fullSlot(config?: Partial<SlotConfig> | null): SlotType {
  const list = companySlots(config);
  return list.find((s) => s.id === 'full') ?? [...list].sort((a, b) => spanOf(b)[1] - spanOf(b)[0] - (spanOf(a)[1] - spanOf(a)[0]))[0]!;
}

const BY_ID = new WeakMap<SlotType[], Map<string, SlotType>>();
/** The slot something holds; an unknown id (a slot taken off the list) reads as the full day. */
export function slotFor(config: Partial<SlotConfig> | null | undefined, x: SlotRef): SlotType {
  const id = slotIdOf(x);
  const list = companySlots(config);
  let m = BY_ID.get(list);
  if (!m) BY_ID.set(list, (m = new Map(list.map((s) => [s.id, s]))));
  return m.get(id) ?? fullSlot(config);
}

/** What a slot counts against the quota and the release credit (full day 1, half day 0.5). */
export function weightOf(config: Partial<SlotConfig> | null | undefined, x: SlotRef): number {
  const w = slotFor(config, x).weight;
  return typeof w === 'number' && w > 0 ? w : 1;
}

/** The older day part of a slot, for exports and screens that still read it. */
export function partOfSlot(config: Partial<SlotConfig> | null | undefined, slot: SlotType): DayPart {
  if (slot.shiftId) return 'shift';
  if (slot.id === 'full' || slot.id === 'am' || slot.id === 'pm') return slot.id;
  const [a, b] = spanOf(slot);
  const [fa, fb] = spanOf(fullSlot(config));
  if (a <= fa && b >= fb) return 'full';
  if (a === fa) return 'am';
  if (b === fb) return 'pm';
  return 'shift';
}

/** `slotId` and the derived `part` for a new booking or release. */
export function slotFields(config: Partial<SlotConfig> | null | undefined, slotId: SlotTypeId): { slotId: SlotTypeId; part: DayPart } {
  const slot = slotFor(config, { slotId });
  return { slotId: slot.id, part: partOfSlot(config, slot) };
}

/**
 * What a slot costs with an offer at a car park (Q1): `price.bySlot[slot]`, else the day price
 * (or its car park's) times the slot's weight. Undefined when the offer has no price.
 */
export function priceOf(offer: Pick<Offer, 'price'> | null | undefined, carParkId: CarParkId | undefined, slot: Pick<SlotType, 'id' | 'weight'>): Chf | undefined {
  const p = offer?.price;
  if (!p) return undefined;
  const own = p.bySlot?.[slot.id];
  if (own !== undefined) return own;
  const day = (carParkId ? p.byCarPark?.[carParkId] : undefined) ?? p.chf;
  return p.unit === 'day' ? day * (slot.weight > 0 ? slot.weight : 1) : day;
}

// --- Segments ----------------------------------------------------------------------------------------

/** The segments of a day for a set of slots, in time order. */
export interface Grid {
  segs: Seg[];
  spans: [number, number][];
}

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const segKey = (a: number, b: number): Seg => `${hhmm(a)}-${hhmm(b)}`;

/** The pieces of a slot on its start date and on the next date (empty unless it ends the next day). */
function piecesOf(slot: Pick<SlotType, 'from' | 'to'>): { start: [number, number]; spill: [number, number] | null } {
  const [a, b] = spanOf(slot);
  return { start: [a, Math.min(b, DAY)], spill: b > DAY ? [0, b - DAY] : null };
}

const GRIDS = new Map<string, Grid>();

/** The day cut at every edge of these slots (a spill of the day before included); only segments some slot covers. */
export function gridOf(slots: Pick<SlotType, 'from' | 'to'>[]): Grid {
  const key = slots.map((s) => `${s.from}-${s.to}`).sort().join('|');
  const hit = GRIDS.get(key);
  if (hit) return hit;
  const pieces = slots.flatMap((s) => {
    const p = piecesOf(s);
    return p.spill ? [p.start, p.spill] : [p.start];
  });
  const edges = [...new Set(pieces.flat())].sort((a, b) => a - b);
  const spans: [number, number][] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const a = edges[i]!;
    const b = edges[i + 1]!;
    if (pieces.some(([x, y]) => x <= a && b <= y)) spans.push([a, b]);
  }
  if (!spans.length) spans.push([0, DAY]);
  const grid = { segs: spans.map(([a, b]) => segKey(a, b)), spans };
  if (GRIDS.size > 500) GRIDS.clear();
  GRIDS.set(key, grid);
  return grid;
}

/** The grid of some car parks: the segments of every slot any of them sells. */
const GRID_FOR = new WeakMap<object, Map<string, Grid>>();
export function gridFor(ctx: { config?: Partial<SlotConfig> | null; carParks?: Pick<CarPark, 'id' | 'accessHours'>[] }, carParkIds: CarParkId[]): Grid {
  const list = companySlots(ctx.config);
  const owner = (ctx.carParks ?? list) as object;
  let m = GRID_FOR.get(owner);
  if (!m) GRID_FOR.set(owner, (m = new Map()));
  const key = `${carParkIds.join(',')}|${list.map((x) => `${x.id}${x.from}${x.to}${x.carParkIds?.join('+') ?? ''}`).join(';')}`;
  const hit = m.get(key);
  if (hit) return hit;
  const g = gridUncached(ctx, carParkIds);
  m.set(key, g);
  return g;
}

function gridUncached(ctx: { config?: Partial<SlotConfig> | null; carParks?: Pick<CarPark, 'id' | 'accessHours'>[] }, carParkIds: CarParkId[]): Grid {
  const parks = (ctx.carParks ?? []).filter((c) => carParkIds.includes(c.id));
  const slots = parks.length ? [...new Set(parks.flatMap((cp) => carParkSlots(ctx.config, cp)))] : companySlots(ctx.config);
  return gridOf(slots.length ? slots : companySlots(ctx.config));
}

/** The segments of a grid a slot overlaps, on its start date or (`spill`) on the next date. */
export function segsOf(grid: Grid, slot: Pick<SlotType, 'from' | 'to'>, piece: 'start' | 'spill' = 'start'): Seg[] {
  const p = piecesOf(slot);
  const iv = piece === 'start' ? p.start : p.spill;
  if (!iv) return [];
  return grid.segs.filter((_, i) => grid.spans[i]![0] < iv[1] && iv[0] < grid.spans[i]![1]);
}

const PREV = new Map<IsoDate, IsoDate>();
/** The day before, memoised (hot loops over thousands of bookings). */
export function dayBefore(d: IsoDate): IsoDate {
  let p = PREV.get(d);
  if (p === undefined) {
    p = addDays(d, -1);
    if (PREV.size > 5000) PREV.clear();
    PREV.set(d, p);
  }
  return p;
}

/** Segments of a slot in a grid, memoised per grid. */
const SEGS = new WeakMap<Grid, Map<string, Seg[]>>();
function segsCached(grid: Grid, slot: SlotType, piece: 'start' | 'spill'): Seg[] {
  let m = SEGS.get(grid);
  if (!m) SEGS.set(grid, (m = new Map()));
  const k = `${piece}|${slot.from}|${slot.to}`;
  let v = m.get(k);
  if (!v) m.set(k, (v = segsOf(grid, slot, piece)));
  return v;
}

/**
 * The segments of `date` that a booking or release dated `x.date` holds: its slot's segments on
 * its own date, the tail of a slot ending the next day on the day after, else none.
 */
export function coverOn(config: Partial<SlotConfig> | null | undefined, grid: Grid, x: SlotRef & { date: IsoDate }, date: IsoDate): Seg[] {
  if (x.date === date) return segsCached(grid, slotFor(config, x), 'start');
  if (x.date < date && x.date === dayBefore(date)) {
    const s = slotFor(config, x);
    if (overnight(s)) return segsCached(grid, s, 'spill');
  }
  return [];
}

/** Whether something dated `d` can touch `date` (its own date, or the day before for a slot ending the next day). */
export function mayTouch(d: IsoDate, date: IsoDate): boolean {
  return d === date || d === dayBefore(date);
}

/** n in every segment of the grid. */
export function uniform(grid: Grid, n: number): Counts {
  const c: Counts = {};
  for (const s of grid.segs) c[s] = n;
  return c;
}

/** Adds n to each of the segments. */
export function bump(c: Counts, segs: Seg[], n = 1): Counts {
  for (const s of segs) c[s] = (c[s] ?? 0) + n;
  return c;
}

/** Whether every segment has at least one left. */
export function fitsIn(c: Counts, segs: Seg[]): boolean {
  return segs.every((s) => (c[s] ?? 0) > 0);
}

/** The fewest left over these segments (0 for none). */
export function leastOf(c: Counts, segs: Seg[]): number {
  return segs.length ? Math.min(...segs.map((s) => c[s] ?? 0)) : 0;
}

/** The most over these segments (0 for none). */
export function mostOf(c: Counts, segs: Seg[]): number {
  return segs.length ? Math.max(...segs.map((s) => c[s] ?? 0)) : 0;
}

/** Every value at least 0. */
export function floorAt0(c: Counts): Counts {
  for (const s of Object.keys(c)) c[s] = Math.max(0, c[s]!);
  return c;
}

/** The sum over segments (0 means nothing anywhere). */
export function total(c: Counts): number {
  return Object.values(c).reduce((a, b) => a + b, 0);
}

/** The clock times of a segment. */
export function segTimes(seg: Seg): { from: string; to: string } {
  const [from, to] = seg.split('-') as [string, string];
  return { from, to };
}

/** Problems with a slot list (config validation, T6). */
export function slotListProblems(slots: SlotType[] | undefined, carParks: Pick<CarPark, 'id' | 'accessHours'>[] = []): string[] {
  const out: string[] = [];
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!Array.isArray(slots) || slots.length === 0) return ['slotTypes must name at least one slot'];
  if (!slots.some((s) => s.id === 'full')) out.push('slotTypes needs a full slot (id "full")');
  const ids = new Set<string>();
  for (const s of slots) {
    if (!s?.id) {
      out.push('every slot needs an id');
      continue;
    }
    if (ids.has(s.id)) out.push(`slot ${s.id} is listed twice`);
    ids.add(s.id);
    if (!time.test(s.from ?? '') || !time.test(s.to ?? '')) out.push(`slot ${s.id}: from and to must be HH:MM`);
    else if (s.from === s.to) out.push(`slot ${s.id}: from and to must differ`);
    if (!(typeof s.weight === 'number' && s.weight > 0)) out.push(`slot ${s.id}: weight must be more than 0`);
    if (carParks.length && time.test(s.from ?? '') && time.test(s.to ?? '')) {
      const parks = carParks.filter((c) => !s.carParkIds || s.carParkIds.includes(c.id));
      if (!parks.some((c) => hoursCover(c, s))) out.push(`slot ${s.id} (${s.from}-${s.to}) is outside every car park's access hours`);
    }
  }
  return out;
}

/** Whether slot `a` lies inside slot `b` (same day). */
export function slotWithin(config: Partial<SlotConfig> | null | undefined, a: SlotRef, b: SlotRef): boolean {
  const [x, y] = spanOf(slotFor(config, a));
  const [u, v] = spanOf(slotFor(config, b));
  return u <= x && y <= v;
}

/** Whether two slots of the same day overlap. */
export function slotsOverlap(config: Partial<SlotConfig> | null | undefined, a: SlotRef, b: SlotRef): boolean {
  const [x, y] = spanOf(slotFor(config, a));
  const [u, v] = spanOf(slotFor(config, b));
  return x < v && u < y;
}
