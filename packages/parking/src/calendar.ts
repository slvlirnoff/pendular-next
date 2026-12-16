/**
 * Working days and local time from the company configuration (C1): which days are worked
 * (`workdays`), the public holidays of the site's canton (`holidayCalendar`), the company's own
 * closing days, and the UTC offset of the company's time zone. Pure TS, no I/O; the engine, the
 * API and mock mode all count days through here.
 */
import type { CompanyConfig, IsoDate, SiteId } from './types.js';
import type { Weekday } from '@pareto/engine/types';

// --- dates (UTC arithmetic on local dates) -------------------------------------------------------

const utc = (d: IsoDate) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
const fromUtc = (t: number): IsoDate => new Date(t).toISOString().slice(0, 10);
const plus = (d: IsoDate, n: number): IsoDate => fromUtc(utc(d) + n * 86_400_000);
const WEEKDAYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as Weekday[];
/** "mon", "tue"… of a local date. */
export const weekdayOf = (d: IsoDate): Weekday => WEEKDAYS[new Date(utc(d)).getUTCDay()]!;

/** Easter Sunday (Gregorian, anonymous algorithm). */
export function easter(year: number): IsoDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The n-th (1-based) given weekday (0 = Sunday) of a month. */
function nthWeekday(year: number, month: number, weekday: number, n: number): IsoDate {
  let d = `${year}-${String(month).padStart(2, '0')}-01`;
  while (new Date(utc(d)).getUTCDay() !== weekday) d = plus(d, 1);
  return plus(d, 7 * (n - 1));
}

type HolidayKey =
  | 'newYear' | 'berchtold' | 'epiphany' | 'neRepublic' | 'stJoseph' | 'goodFriday' | 'easterMonday' | 'labour'
  | 'ascension' | 'whitMonday' | 'corpusChristi' | 'stPeterPaul' | 'national' | 'assumption' | 'jeuneGenevois'
  | 'jeuneFederal' | 'allSaints' | 'immaculate' | 'christmas' | 'stStephen' | 'restoration';

function holidayDate(key: HolidayKey, year: number): IsoDate {
  const e = easter(year);
  switch (key) {
    case 'newYear': return `${year}-01-01`;
    case 'berchtold': return `${year}-01-02`;
    case 'epiphany': return `${year}-01-06`;
    case 'neRepublic': return `${year}-03-01`;
    case 'stJoseph': return `${year}-03-19`;
    case 'goodFriday': return plus(e, -2);
    case 'easterMonday': return plus(e, 1);
    case 'labour': return `${year}-05-01`;
    case 'ascension': return plus(e, 39);
    case 'whitMonday': return plus(e, 50);
    case 'corpusChristi': return plus(e, 60);
    case 'stPeterPaul': return `${year}-06-29`;
    case 'national': return `${year}-08-01`;
    case 'assumption': return `${year}-08-15`;
    // Thursday after the first Sunday of September.
    case 'jeuneGenevois': return plus(nthWeekday(year, 9, 0, 1), 4);
    // Monday after the third Sunday of September (Vaud, Neuchâtel).
    case 'jeuneFederal': return plus(nthWeekday(year, 9, 0, 3), 1);
    case 'allSaints': return `${year}-11-01`;
    case 'immaculate': return `${year}-12-08`;
    case 'christmas': return `${year}-12-25`;
    case 'stStephen': return `${year}-12-26`;
    case 'restoration': return `${year}-12-31`;
  }
}

const EASTER: HolidayKey[] = ['goodFriday', 'easterMonday', 'ascension', 'whitMonday'];

/**
 * The days off most employers give in each canton (official holidays and the days treated as
 * Sundays). A guess per canton to check at onboarding; the company adds its own closing days.
 */
export const CANTON_HOLIDAYS: Record<string, HolidayKey[]> = {
  VD: ['newYear', 'berchtold', ...EASTER, 'national', 'jeuneFederal', 'christmas'],
  GE: ['newYear', ...EASTER, 'national', 'jeuneGenevois', 'christmas', 'restoration'],
  NE: ['newYear', 'neRepublic', ...EASTER, 'national', 'jeuneFederal', 'christmas'],
  FR: ['newYear', ...EASTER, 'corpusChristi', 'national', 'assumption', 'allSaints', 'immaculate', 'christmas'],
  BE: ['newYear', 'berchtold', ...EASTER, 'national', 'christmas', 'stStephen'],
  ZH: ['newYear', 'berchtold', ...EASTER, 'labour', 'national', 'christmas', 'stStephen'],
  BS: ['newYear', ...EASTER, 'labour', 'national', 'christmas', 'stStephen'],
  TI: ['newYear', 'epiphany', 'stJoseph', 'easterMonday', 'labour', 'ascension', 'whitMonday', 'corpusChristi', 'stPeterPaul', 'national', 'assumption', 'allSaints', 'immaculate', 'christmas', 'stStephen'],
};

/** Federal days only (New Year, Ascension, 1 August, Christmas), for a canton not in the list. */
const FEDERAL: HolidayKey[] = ['newYear', 'ascension', 'national', 'christmas'];

/** Public holidays of a Swiss canton ("VD") in a year, any weekday, sorted. Unknown canton: federal days. */
export function cantonHolidays(canton: string, year: number): IsoDate[] {
  const keys = CANTON_HOLIDAYS[canton.toUpperCase()] ?? FEDERAL;
  return [...new Set(keys.map((k) => holidayDate(k, year)))].sort();
}

/** The canton whose holidays a site follows: `bySite`, else the company's; null = none. */
export function cantonOf(config: Pick<CompanyConfig, 'holidayCalendar'>, siteId?: SiteId | null): string | null {
  const h = config.holidayCalendar;
  return (siteId && h.bySite?.[siteId]) || h.canton || null;
}

// --- working days ---------------------------------------------------------------------------------

export interface WorkCalendar {
  /** A worked weekday that is not a holiday or a closing day. */
  isWorkingDay(d: IsoDate): boolean;
  /** A holiday or closing day on a worked weekday. */
  isHoliday(d: IsoDate): boolean;
  /** The next working day after d. */
  next(d: IsoDate): IsoDate;
  /** The working day before d. */
  previous(d: IsoDate): IsoDate;
  /** d moved by n working days (n > 0 forward, n < 0 back). */
  add(d: IsoDate, n: number): IsoDate;
  /** Working days of [from, to], both included. */
  count(from: IsoDate, to: IsoDate): number;
  /** Holidays and closing days between two years, on worked weekdays, sorted. */
  holidays(fromYear: number, toYear: number): IsoDate[];
}

const CACHE = new WeakMap<object, Map<string, WorkCalendar>>();

/**
 * The working-day calendar of a company, or of one site when its canton differs. Cached per
 * configuration object, so a new configuration gives new answers.
 */
export function workCalendar(config: Pick<CompanyConfig, 'workdays' | 'holidayCalendar'>, siteId?: SiteId | null): WorkCalendar {
  const key = siteId ?? '';
  let bySite = CACHE.get(config);
  if (!bySite) CACHE.set(config, (bySite = new Map()));
  const hit = bySite.get(key);
  if (hit) return hit;
  const worked = new Set<Weekday>(config.workdays?.length ? config.workdays : (['mon', 'tue', 'wed', 'thu', 'fri'] as Weekday[]));
  const canton = cantonOf(config, siteId);
  const closing = new Set(config.holidayCalendar.closingDays ?? []);
  const years = new Map<number, Set<IsoDate>>();
  const offOf = (y: number) => {
    let s = years.get(y);
    if (!s) years.set(y, (s = new Set(canton ? cantonHolidays(canton, y) : [])));
    return s;
  };
  const isHoliday = (d: IsoDate) => worked.has(weekdayOf(d)) && (closing.has(d) || offOf(Number(d.slice(0, 4))).has(d));
  const isWorkingDay = (d: IsoDate) => worked.has(weekdayOf(d)) && !isHoliday(d);
  const step = (d: IsoDate, dir: 1 | -1) => {
    let x = plus(d, dir);
    for (let i = 0; i < 400 && !isWorkingDay(x); i++) x = plus(x, dir);
    return x;
  };
  const cal: WorkCalendar = {
    isWorkingDay,
    isHoliday,
    next: (d) => step(d, 1),
    previous: (d) => step(d, -1),
    add: (d, n) => {
      let x = d;
      for (let i = 0; i < Math.abs(n); i++) x = step(x, n > 0 ? 1 : -1);
      return x;
    },
    count: (from, to) => {
      let n = 0;
      for (let d = from; d <= to; d = plus(d, 1)) if (isWorkingDay(d)) n++;
      return n;
    },
    holidays: (fromYear, toYear) => {
      const out: IsoDate[] = [];
      for (let y = fromYear; y <= toYear; y++) for (const d of offOf(y)) if (worked.has(weekdayOf(d))) out.push(d);
      for (const d of closing) if (Number(d.slice(0, 4)) >= fromYear && Number(d.slice(0, 4)) <= toYear && worked.has(weekdayOf(d))) out.push(d);
      return [...new Set(out)].sort();
    },
  };
  bySite.set(key, cal);
  return cal;
}

// --- time zone ------------------------------------------------------------------------------------

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function offsetMinutesAt(instant: number, tz: string): number {
  let f = FORMATTERS.get(tz);
  if (!f) FORMATTERS.set(tz, (f = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' })));
  const name = f.formatToParts(new Date(instant)).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

const OFFSETS = new Map<string, string>();

/** "+01:00" / "+02:00": the offset of a time zone at a local date and time ("15:00"). Kept: Intl is slow and the answer never changes. */
export function tzOffset(date: IsoDate, time: string, tz: string): string {
  const key = `${tz}|${date}|${time}`;
  let hit = OFFSETS.get(key);
  if (hit === undefined) {
    if (OFFSETS.size > 200_000) OFFSETS.clear();
    OFFSETS.set(key, (hit = computeOffset(date, time, tz)));
  }
  return hit;
}

function computeOffset(date: IsoDate, time: string, tz: string): string {
  const naive = Date.parse(`${date}T${time.length === 5 ? `${time}:00` : time}Z`);
  const first = offsetMinutesAt(naive, tz);
  const min = offsetMinutesAt(naive - first * 60_000, tz);
  const a = Math.abs(min);
  return `${min < 0 ? '-' : '+'}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}
