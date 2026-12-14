/**
 * Modal split three ways, side by side (spec, "Modal split, mode survey and CO2 report"):
 * allocated (what the company pays for), modelled (the best option per person from the commute
 * record), declared (the yearly survey), and observed when bookings and releases are given.
 *
 * Labels are stable keys for the screens to translate: allocated uses `Allocated`
 * (permit, carpoolPermit, ptSubsidy, bikeSubsidy, budget, none), modelled and declared use the
 * survey's `MainMode` (carAlone, carpool, pt, parkRail, bike, ebike, walk, motorbike, telework).
 */
import type { ModalSplitView, SplitPart } from '../contract/dto.js';
import type { DayPart, EmployeeId, Grant, IsoDate, MainMode, SurveyAnswer, SurveyLever, Weekday } from '../types.js';
import { pct, round } from './geo.js';
import { addDays } from '../engine/dates.js';
import { modelledMode, parkRailUseful, type Allocated, type Context, type Person } from './people.js';

export const ALLOCATED_ORDER: Allocated[] = ['permit', 'carpoolPermit', 'ptSubsidy', 'bikeSubsidy', 'budget', 'none'];
export const MODE_ORDER: MainMode[] = ['carAlone', 'carpool', 'motorbike', 'parkRail', 'pt', 'ebike', 'bike', 'walk', 'telework'];
const LEVERS: SurveyLever[] = ['ptSubsidy', 'ptSubsidy75', 'bikeSubsidy', 'carpoolPartner', 'guaranteedRideHome', 'bikeParking', 'shuttle', 'flexibleStart'];
const CAR: MainMode[] = ['carAlone', 'carpool', 'motorbike'];

export function parts<K extends string>(counts: Map<K, number>, order: K[], digits = 0): SplitPart[] {
  const total = [...counts.values()].reduce((a, x) => a + x, 0);
  return order.filter((k) => (counts.get(k) ?? 0) > 0).map((k) => ({ label: k, count: round(counts.get(k)!, digits), pct: pct(counts.get(k)!, total) }));
}

const add = <K>(m: Map<K, number>, k: K, n: number) => m.set(k, (m.get(k) ?? 0) + n);

/** Days a week the person commutes or teleworks, from the survey. */
const surveyDays = (p: Person) => Object.values(p.declaredDays).reduce((a, x) => a + (x ?? 0), 0);

/** Where a person's mode figure comes from, best first. */
export type ModeSource = 'surveyed' | 'benefit' | 'extrapolated' | 'modelled';

/** The way to work a benefit stands for; a mobility budget or nothing says none. */
const BENEFIT_MODE: Partial<Record<Allocated, MainMode>> = { permit: 'carAlone', carpoolPermit: 'carpool', ptSubsidy: 'pt', bikeSubsidy: 'bike' };

/**
 * The benefit each person holds that says how they come (permit, carpool permit, PT or bike
 * subsidy) and the day it started. A bike subsidy keeps "e-bike" when the survey said e-bike.
 */
export function benefitModes(people: Person[]): Map<EmployeeId, { mode: MainMode; from: IsoDate }> {
  const out = new Map<EmployeeId, { mode: MainMode; from: IsoDate }>();
  for (const p of people) {
    let mode = BENEFIT_MODE[p.allocated];
    if (!mode) continue;
    if (mode === 'bike' && (p.declaredDays.ebike ?? 0) > (p.declaredDays.bike ?? 0)) mode = 'ebike';
    const from = p.grants.map((g) => g.from).sort()[0];
    if (from) out.set(p.employee.id, { mode, from });
  }
  return out;
}

/**
 * Mode shares per person-day for everyone, each person from the best source they have (Cyprien,
 * 10 Dec 2026): their survey week; a benefit held overrides it when the benefit started after
 * the answer (people change mode once they get a permit or a subsidy), keeping their own
 * telework days; without an answer, the benefit's mode on the days they are on site (telework
 * share of similar colleagues); else the shares of those who answered the survey in the same
 * site, segment and holding (permit or not), then site and holding, then site, with at least
 * `privacyThreshold` answers (a sample size here, not privacy); else their modelled mode.
 * Returns, per person, days a week by mode and where the figure comes from. With `year`, only
 * answers of that survey year count; older answers are treated as no answer.
 */
export function daysByMode(ctx: Context, people: Person[], year?: number): Map<EmployeeId, { days: Map<MainMode, number>; source: ModeSource; afterSurvey?: true }> {
  const benefits = benefitModes(people);
  const min = ctx.config.privacyThreshold;
  const strata = new Map<string, Map<MainMode, number>>();
  const keys = (p: Person) => {
    const s = p.employee.siteId;
    const h = p.holdsPermit ? 'permit' : 'other';
    return [`${s}|${p.commute?.segment ?? '-'}|${h}`, `${s}|${h}`, s];
  };
  const counts = (p: Person) => !!p.answer && (year === undefined || p.answer.year === year) && surveyDays(p) > 0;
  const answered = new Map<string, number>();
  for (const p of ctx.people) {
    if (!counts(p)) continue;
    for (const k of keys(p)) {
      const m = strata.get(k) ?? new Map<MainMode, number>();
      for (const [mode, n] of Object.entries(p.declaredDays) as [MainMode, number][]) add(m, mode, n);
      strata.set(k, m);
      answered.set(k, (answered.get(k) ?? 0) + 1);
    }
  }
  const out = new Map<EmployeeId, { days: Map<MainMode, number>; source: ModeSource; afterSurvey?: true }>();
  for (const p of people) {
    const b = benefits.get(p.employee.id);
    if (counts(p)) {
      if (b && b.from > (p.answer!.weekAt ?? p.answer!.submittedAt).slice(0, 10)) {
        // The benefit came after the answer: their days on site take its mode, telework stays theirs.
        const tele = p.declaredDays.telework ?? 0;
        const onSite = surveyDays(p) - tele;
        const days = new Map<MainMode, number>([[b.mode, onSite]]);
        if (tele > 0) days.set('telework', tele);
        out.set(p.employee.id, { days, source: 'benefit', afterSurvey: true });
      } else out.set(p.employee.id, { days: new Map(Object.entries(p.declaredDays) as [MainMode, number][]), source: 'surveyed' });
      continue;
    }
    const week = p.employee.workPattern.weekdays.length || 5;
    const total = (k: string) => [...(strata.get(k)?.values() ?? [])].reduce((a, x) => a + x, 0);
    const k = keys(p).find((x) => (answered.get(x) ?? 0) >= Math.max(1, min) && total(x) > 0);
    if (b) {
      // A benefit says how they come, not how often they telework: that share from similar colleagues.
      const tele = k ? (strata.get(k)!.get('telework') ?? 0) / total(k) : 0;
      const days = new Map<MainMode, number>([[b.mode, week * (1 - tele)]]);
      if (tele > 0) days.set('telework', week * tele);
      out.set(p.employee.id, { days, source: 'benefit' });
      continue;
    }
    if (k) {
      const m = strata.get(k)!;
      const t = total(k);
      out.set(p.employee.id, { days: new Map([...m.entries()].map(([mode, n]) => [mode, (n / t) * week])), source: 'extrapolated' });
      continue;
    }
    const mode = modelledMode(p, ctx.opts) ?? 'carAlone';
    out.set(p.employee.id, { days: new Map([[mode, week]]), source: 'modelled' });
  }
  return out;
}

/** The computed alternative is within the offer thresholds ("realistic potential"). */
export function realistic(p: Person, alt: MainMode, ctx: Context, crewMembers: Set<EmployeeId>): boolean {
  const r = p.commute;
  const t = ctx.opts.realistic;
  if (!r) return false;
  switch (alt) {
    case 'pt': return r.ptCarRatio <= t.ptCarRatio && (r.modes.pt?.minutes ?? Infinity) <= t.ptMin;
    case 'bike': return (r.modes.bike?.km ?? Infinity) <= t.bikeKm && r.bikeClimbM < t.climbM;
    case 'ebike': return (r.modes.ebike?.km ?? Infinity) <= t.ebikeKm && r.bikeClimbM < t.climbM;
    case 'parkRail': return parkRailUseful(p, ctx.opts);
    case 'carpool': return crewMembers.has(p.employee.id);
    case 'walk': return (r.modes.walk?.minutes ?? Infinity) <= ctx.opts.walkMaxMin;
    default: return false;
  }
}

/**
 * Car share of the observed days: people with a permit valid that day and not fully released,
 * or a granted booking, over staff due in. Each person counts once a day.
 */
function observed(ctx: Context, people: Person[]): ModalSplitView['observed'] {
  const { bookings, releases, grants } = ctx.input;
  if (!bookings?.length) return undefined;
  const ids = new Set(people.map((p) => p.employee.id));
  const dates = [...new Set(bookings.map((b) => b.date))].sort();
  const wd: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const weekday = (d: IsoDate) => wd[new Date(`${d}T12:00:00Z`).getUTCDay()]!;
  // Every permit, not only today's: a permit since returned still counted on its days.
  const permits = new Map<EmployeeId, Grant[]>();
  for (const g of grants) if ((g.kind === 'permit' || g.kind === 'carpoolPermit') && ids.has(g.employeeId)) permits.set(g.employeeId, [...(permits.get(g.employeeId) ?? []), g]);
  const releasedParts = new Map<string, Set<DayPart>>();
  for (const r of releases ?? []) {
    if (r.undoneAt || !ids.has(r.employeeId)) continue;
    const k = `${r.employeeId}|${r.date}`;
    releasedParts.set(k, (releasedParts.get(k) ?? new Set()).add(r.part));
  }
  // Released in full: the whole day, or every part the permit covers.
  const fullyReleased = (g: Grant, d: IsoDate) => {
    const rp = releasedParts.get(`${g.employeeId}|${d}`);
    if (!rp) return false;
    if (rp.has('full')) return true;
    const covers = g.part && g.part !== 'full' ? [g.part] : ['am', 'pm'];
    return covers.every((x) => rp.has(x as DayPart));
  };
  // Granted car days by date, built once (was a scan of every booking for each date: dates x bookings).
  const bookedOn = new Map<IsoDate, EmployeeId[]>();
  for (const b of bookings) {
    if (b.status !== 'granted' || b.visitor || !ids.has(b.employeeId)) continue;
    const xs = bookedOn.get(b.date);
    if (xs) xs.push(b.employeeId);
    else bookedOn.set(b.date, [b.employeeId]);
  }
  let cars = 0;
  let due = 0;
  for (const d of dates) {
    const day = weekday(d);
    const dueToday = people.filter((p) => p.employee.workPattern.weekdays.includes(day));
    due += dueToday.length;
    const inCar = new Set<EmployeeId>();
    for (const p of dueToday) {
      const valid = (permits.get(p.employee.id) ?? []).filter((g) => g.from <= d && d <= (g.endedOn ?? g.to));
      if (valid.some((g) => !fullyReleased(g, d))) inCar.add(p.employee.id);
    }
    for (const id of bookedOn.get(d) ?? []) inCar.add(id);
    cars += inCar.size;
  }
  if (!due) return undefined;
  return {
    carSharePct: pct(cars, due),
    basis: `Permits not released and bookings, ${dates[0]} to ${dates[dates.length - 1]} (${dates.length} days); an upper bound, as a holder may not come without releasing`,
  };
}

/** G2: labels of the observed split: the survey's modes the grants can tell, and days nobody can. */
export const OBSERVED_ORDER = ['carAlone', 'carpool', 'pt', 'bike', 'unknown'] as const;
export type ObservedLabel = (typeof OBSERVED_ORDER)[number];

/**
 * G2: observed from grants (Cyprien, 10 Dec 2026), one label per person and working day of the
 * year up to today (else the booking dates): a permit not fully released or a granted day booking
 * = carAlone; a carpool permit or passenger grant not released = carpool; a PT subsidy = pt; a bike
 * subsidy = bike; anything else (a released permit day, a mobility budget, nothing) = unknown. A
 * subsidy says a pass or bike was paid for, not each trip: "from benefits held". Each person counts
 * once, split by the share of their days, like the declared row.
 */
export function observedFromGrants(ctx: Context, people: Person[]): { parts: SplitPart[]; from: IsoDate; to: IsoDate; days: number } | undefined {
  const { bookings, releases, grants, offers } = ctx.input;
  const today = ctx.input.today;
  let dates: IsoDate[];
  if (today) {
    dates = [];
    for (let d = `${today.slice(0, 4)}-01-01`; d <= today; d = addDays(d, 1)) {
      const w = new Date(`${d}T12:00:00Z`).getUTCDay();
      if (w !== 0 && w !== 6) dates.push(d);
    }
  } else dates = [...new Set((bookings ?? []).map((b) => b.date))].sort();
  if (!dates.length) return undefined;
  const ids = new Set(people.map((p) => p.employee.id));
  const offerType = new Map((offers ?? []).map((o) => [o.id, o.type]));
  type Kind = 'permit' | 'carpool' | 'pt' | 'bike' | null;
  const kindOf = (g: Grant): Kind => {
    if (g.kind === 'permit') return 'permit';
    if (g.kind === 'carpoolPermit') return 'carpool';
    if (g.kind !== 'subsidy') return null;
    const t = offerType.get(g.offerId);
    if (t === 'ptSubsidy' || (!t && /^pt[-_]|[-_]pt$|^pt$/i.test(g.offerId))) return 'pt';
    if (t === 'bikeSubsidy' || (!t && /bike/i.test(g.offerId))) return 'bike';
    return null;
  };
  const held = new Map<EmployeeId, { g: Grant; k: Exclude<Kind, null> }[]>();
  for (const g of grants) {
    if (!ids.has(g.employeeId)) continue;
    const k = kindOf(g);
    if (!k) continue;
    const end = g.endedOn ?? g.to;
    if (end < g.from || end < dates[0]! || g.from > dates[dates.length - 1]!) continue;
    held.set(g.employeeId, [...(held.get(g.employeeId) ?? []), { g, k }]);
  }
  const releasedParts = new Map<string, Set<DayPart>>();
  for (const r of releases ?? []) {
    if (r.undoneAt || !ids.has(r.employeeId)) continue;
    const k = `${r.employeeId}|${r.date}`;
    releasedParts.set(k, (releasedParts.get(k) ?? new Set()).add(r.part));
  }
  const fullyReleased = (g: Grant, d: IsoDate) => {
    const rp = releasedParts.get(`${g.employeeId}|${d}`);
    if (!rp) return false;
    if (rp.has('full')) return true;
    const covers = g.part && g.part !== 'full' ? [g.part] : ['am', 'pm'];
    return covers.every((x) => rp.has(x as DayPart));
  };
  // Granted car days per person, built once (perf: no string key per person and date).
  const booked = new Map<EmployeeId, Set<IsoDate>>();
  for (const b of bookings ?? []) {
    if (b.status !== 'granted' || b.visitor || !ids.has(b.employeeId)) continue;
    const xs = booked.get(b.employeeId);
    if (xs) xs.add(b.date);
    else booked.set(b.employeeId, new Set([b.date]));
  }
  const wd: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  // Each date's weekday, once (was a Date per person and date).
  const dayOf = dates.map((d) => wd[new Date(`${d}T12:00:00Z`).getUTCDay()]!);
  const out = new Map<ObservedLabel, number>();
  for (const p of people) {
    const id = p.employee.id;
    const emp = p.employee.employment;
    const mine = held.get(id) ?? [];
    const myBooked = booked.get(id);
    const days = new Set(p.employee.workPattern.weekdays);
    const per = new Map<ObservedLabel, number>();
    let n = 0;
    for (let i = 0; i < dates.length; i++) {
      const d = dates[i]!;
      if (!days.has(dayOf[i]!)) continue;
      if ((emp?.from && d < emp.from) || (emp?.to && d > emp.to)) continue;
      n++;
      const valid = mine.length ? mine.filter(({ g }) => g.from <= d && d <= (g.endedOn ?? g.to)) : mine;
      const on = (k: string) => valid.some((x) => x.k === k && !fullyReleased(x.g, d));
      const label: ObservedLabel = on('carpool') ? 'carpool' : on('permit') || !!myBooked?.has(d) ? 'carAlone' : valid.some((x) => x.k === 'pt') ? 'pt' : valid.some((x) => x.k === 'bike') ? 'bike' : 'unknown';
      add(per, label, 1);
    }
    if (!n) continue;
    for (const [k, v] of per) add(out, k, v / n);
  }
  return { parts: parts(out, [...OBSERVED_ORDER], 1), from: dates[0]!, to: dates[dates.length - 1]!, days: dates.length };
}

export function modalSplitView(ctx: Context, filter: { siteId?: string; department?: string }, crewMembers: Set<EmployeeId>): ModalSplitView & { declaredExtrapolated: SplitPart[]; coverage: { surveyedPct: number; benefitPct: number; extrapolatedPct: number; modelledPct: number } } {
  const site = filter.siteId && filter.siteId !== 'all' ? filter.siteId : undefined;
  const dept = filter.department && filter.department !== 'all' ? filter.department : undefined;
  const people = ctx.people.filter((p) => (!site || p.employee.siteId === site) && (!dept || p.employee.department === dept));

  const allocated = new Map<Allocated, number>();
  for (const p of people) add(allocated, p.allocated, 1);

  const modelled = new Map<MainMode, number>();
  for (const p of people) {
    const m = modelledMode(p, ctx.opts);
    if (m) add(modelled, m, 1);
  }

  // Declared: the latest survey year. Each person counts once, split over the modes by the share
  // of their days, so the counts are people and add up to the staff (Cyprien, 10 Dec: counts of
  // person-days read as 3 to 5 thousand people for 1,200 staff).
  const year = Math.max(0, ...ctx.input.survey.map((a) => a.year));
  const respondents = people.filter((p) => p.answer && p.answer.year === year);
  const addPerson = (to: Map<MainMode, number>, days: Iterable<[MainMode, number]>) => {
    const list = [...days].filter(([, n]) => n > 0);
    const week = list.reduce((a, [, n]) => a + n, 0);
    for (const [m, n] of list) add(to, m, n / week);
  };
  const declared = new Map<MainMode, number>();
  for (const p of respondents) addPerson(declared, Object.entries(p.declaredDays) as [MainMode, number][]);

  const ext = daysByMode(ctx, people, year);
  const declaredExtrapolated = new Map<MainMode, number>();
  const src = { surveyed: 0, benefit: 0, extrapolated: 0, modelled: 0 };
  for (const x of ext.values()) {
    addPerson(declaredExtrapolated, x.days);
    src[x.source]++;
  }

  // The gap counts this year's answers only.
  const gapPeople = respondents.filter((p) => {
    if (!p.commute || p.commute.ptCarRatio > ctx.opts.couldSwitchRatio) return false;
    const worked = surveyDays(p) - (p.declaredDays.telework ?? 0);
    return worked > 0 && (p.declaredDays.carAlone ?? 0) * 2 >= worked;
  });
  const n = gapPeople.length;
  const r = String(ctx.opts.couldSwitchRatio);

  const bySite = [...new Set(ctx.people.map((p) => p.employee.siteId))].sort().map((s) => ({
    siteId: s,
    staff: ctx.people.filter((p) => p.employee.siteId === s && (!dept || p.employee.department === dept)).length,
    responded: ctx.people.filter((p) => p.employee.siteId === s && (!dept || p.employee.department === dept) && p.answer?.year === year).length,
  }));

  const willingness = LEVERS.map((lever) => {
    let yes = 0;
    let maybe = 0;
    let real = 0;
    for (const p of respondents) {
      const ws = p.answer!.willingness.filter((w) => w.lever === lever);
      if (ws.some((w) => w.answer === 'yes')) yes++;
      else if (ws.some((w) => w.answer === 'maybe')) maybe++;
      if (ws.some((w) => w.answer !== 'no' && realistic(p, w.alternative, ctx, crewMembers))) real++;
    }
    return { lever, yes, maybe, realistic: real };
  });

  // Trend: car share of declared days per survey year, after any history given.
  const ids = new Set(people.map((p) => p.employee.id));
  // One answer per person and year: the latest submitted.
  const latest = new Map<string, SurveyAnswer>();
  for (const a of ctx.input.survey) {
    if (!ids.has(a.employeeId)) continue;
    const k = `${a.employeeId}|${a.year}`;
    const cur = latest.get(k);
    if (!cur || a.submittedAt > cur.submittedAt) latest.set(k, a);
  }
  // Per person, as the declared row: each person's share of car days, so the latest year matches it.
  const years = new Map<number, { car: number; all: number }>();
  for (const a of latest.values()) {
    const days = Object.values(a.week).filter((d) => d && d.main !== 'off');
    if (!days.length) continue;
    const y = years.get(a.year) ?? { car: 0, all: 0 };
    y.all++;
    y.car += days.filter((d) => CAR.includes(d!.main)).length / days.length;
    years.set(a.year, y);
  }
  const trend = [
    ...(ctx.input.history ?? []).filter((h) => !years.has(h.year)),
    ...[...years.entries()].filter(([, y]) => y.all > 0).map(([year, y]) => ({ year, carSharePct: pct(y.car, y.all) })),
  ].sort((a, b) => a.year - b.year);

  const total = people.length || 1;
  const obs = observed(ctx, people);
  const obsSplit = observedFromGrants(ctx, people);
  return {
    siteId: site ?? 'all',
    department: dept ?? 'all',
    departments: [...new Set(ctx.people.map((p) => p.employee.department))].sort(),
    allocated: parts(allocated, ALLOCATED_ORDER),
    modelled: parts(modelled, MODE_ORDER),
    declared: parts(declared, MODE_ORDER, 1),
    ...(obs ? { observed: obs } : {}),
    ...(obsSplit ? { observedSplit: obsSplit.parts, observedDays: { from: obsSplit.from, to: obsSplit.to, days: obsSplit.days } } : {}),
    gap: {
      count: n,
      employeeIds: ctx.ids && n >= ctx.minGroup ? gapPeople.map((p) => p.employee.id) : [],
      sentence: {
        en: `${n} people could take PT in under ${r}× their car time but declare driving`,
        fr: `${n} personnes pourraient prendre les TP en moins de ${r.replace('.', ',')} fois leur temps en voiture mais déclarent rouler`,
        de: `${n} Personen könnten den ÖV in weniger als dem ${r}-Fachen ihrer Autozeit nehmen, geben aber an, mit dem Auto zu fahren`,
        it: `${n} persone potrebbero prendere i TP in meno di ${r.replace('.', ',')} volte il tempo in auto ma dichiarano di guidare`,
      },
    },
    survey: { responded: respondents.length, staff: people.length, bySite },
    willingness,
    trend,
    declaredExtrapolated: parts(declaredExtrapolated, MODE_ORDER, 1),
    coverage: { surveyedPct: pct(src.surveyed, total), benefitPct: pct(src.benefit, total), extrapolatedPct: pct(src.extrapolated, total), modelledPct: pct(src.modelled, total) },
    provisional: false,
  };
}
