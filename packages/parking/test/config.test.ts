/**
 * C1: one company configuration. Changing a value of `CompanyConfig` changes the outcome; nothing
 * company-specific is read from code or from a second copy.
 */
import { describe, expect, it } from 'vitest';
import { cantonHolidays, easter, tzOffset, workCalendar } from '../src/calendar.js';
import { companyConfigOf, companyConfigProblems, configSources, exclusionZoneOf, hiddenRuleFields, offerOfType, offersWithConfig, TOOL_DEFAULTS } from '../src/config.js';
import { dailyRoundAt } from '../src/engine/common.js';
import { evaluate, fieldValue, ledgerForMonth, runDeskReview, runInstant, subjectFor } from '../src/process.js';
import { loadFixtures } from '../src/node/loadFixtures.js';
import { ratioUsable, setNoUsablePtRatio } from '../src/format.js';
import type { Booking, CompanyConfig, Grant } from '../src/types.js';
import { CONFIG, commute, context, employee, OFFERS, request } from './engine/build.js';

const VD: CompanyConfig = { ...CONFIG, holidayCalendar: { canton: 'VD' } };

describe('canton calendars', () => {
  it('computes Easter and the Vaud and Geneva holidays', () => {
    expect(easter(2026)).toBe('2026-04-05');
    expect(easter(2027)).toBe('2027-03-28');
    const vd = cantonHolidays('VD', 2026);
    expect(vd).toEqual(['2026-01-01', '2026-01-02', '2026-04-03', '2026-04-06', '2026-05-14', '2026-05-25', '2026-08-01', '2026-09-21', '2026-12-25']);
    const ge = cantonHolidays('GE', 2026);
    expect(ge).toContain('2026-09-10'); // Jeûne genevois: Thursday after the first Sunday of September
    expect(ge).toContain('2026-12-31'); // Restauration de la République
    expect(ge).not.toContain('2026-01-02');
  });

  it('counts working days with the canton and the company’s closing days', () => {
    const none = workCalendar(CONFIG);
    const vd = workCalendar(VD);
    expect(none.isWorkingDay('2026-12-25')).toBe(true);
    expect(vd.isWorkingDay('2026-12-25')).toBe(false);
    expect(vd.next('2026-12-24')).toBe('2026-12-28');
    expect(vd.count('2026-12-21', '2026-12-31')).toBe(8);
    const bridge = workCalendar({ ...VD, holidayCalendar: { canton: 'VD', closingDays: ['2026-12-28'] } });
    expect(bridge.next('2026-12-24')).toBe('2026-12-29');
  });

  it('follows the site’s canton when sites are in several cantons', () => {
    const cfg: CompanyConfig = { ...CONFIG, holidayCalendar: { canton: 'VD', bySite: { geneva: 'GE' } } };
    expect(workCalendar(cfg, 'geneva').isWorkingDay('2026-09-10')).toBe(false);
    expect(workCalendar(cfg, 'hq').isWorkingDay('2026-09-10')).toBe(true);
    expect(workCalendar(cfg, 'hq').isWorkingDay('2026-09-21')).toBe(false);
  });

  it('works the days the company works', () => {
    const sat = workCalendar({ ...CONFIG, workdays: ['tue', 'wed', 'thu', 'fri', 'sat'] });
    expect(sat.isWorkingDay('2026-12-12')).toBe(true);
    expect(sat.isWorkingDay('2026-12-14')).toBe(false);
  });
});

describe('no usable PT', () => {
  it('reads the company’s ratio threshold', () => {
    expect(ratioUsable(4.5)).toBe(true);
    setNoUsablePtRatio(4);
    expect(ratioUsable(4.5)).toBe(false);
    setNoUsablePtRatio(undefined);
    expect(ratioUsable(4.5)).toBe(true);
  });
});

describe('time zone', () => {
  it('gives the offset of the company’s zone on the day, summer time included', () => {
    expect(tzOffset('2026-12-09', '15:00', 'Europe/Zurich')).toBe('+01:00');
    expect(tzOffset('2026-07-01', '15:00', 'Europe/Zurich')).toBe('+02:00');
    expect(tzOffset('2026-07-01', '15:00', 'Europe/London')).toBe('+01:00');
    expect(dailyRoundAt('2026-07-02', { ...CONFIG, timezone: 'Europe/Zurich' })).toBe('2026-07-01T15:00:00+02:00');
    expect(dailyRoundAt('2026-12-14', { ...CONFIG, dailyRoundAt: '14:30' })).toBe('2026-12-11T14:30:00+01:00');
  });
});

describe('engine outcomes follow the configuration', () => {
  it('desk review due date: deskReviewWorkingDays and holidays', () => {
    const r = request('A', 'yearly');
    expect(runDeskReview(r, context({ people: [{ id: 'A' }] })).request.dueOn).toBe('2026-12-16');
    const three = { ...context({ people: [{ id: 'A' }] }) };
    three.config = { ...three.config, deskReviewWorkingDays: 3 };
    expect(runDeskReview(r, three).request.dueOn).toBe('2026-12-14');
    // Before Christmas: Vaud's 25 December is not a working day.
    const xmas = context({ people: [{ id: 'A' }], now: '2026-12-22T10:00:00+01:00' });
    expect(runDeskReview(r, xmas).request.dueOn).toBe('2026-12-29');
    xmas.config = VD;
    expect(runDeskReview(r, xmas).request.dueOn).toBe('2026-12-30');
  });

  it('no release on a public holiday', () => {
    const permit: Grant = { id: 'G-A', requestId: 'R-A', employeeId: 'A', offerId: 'yearly', kind: 'permit', carParkId: 'g', poolId: 'g-yearly', from: '2026-01-01', to: '2026-12-31', priceChf: 110 };
    const free = runInstant(request('A', 'release', { dates: ['2026-12-25'] }), context({ people: [{ id: 'A' }], grants: [permit] }));
    expect(free.releases).toHaveLength(1);
    const ctx = context({ people: [{ id: 'A' }], grants: [permit] });
    ctx.config = VD;
    const vd = runInstant(request('A', 'release', { dates: ['2026-12-25'] }), ctx);
    expect(vd.releases).toHaveLength(0);
    expect(vd.request.status).toBe('refused');
  });

  it('the release credit sentence says the configured amount', () => {
    const permit: Grant = { id: 'G-A', requestId: 'R-A', employeeId: 'A', offerId: 'yearly', kind: 'permit', carParkId: 'g', poolId: 'g-yearly', from: '2026-01-01', to: '2026-12-31', priceChf: 110 };
    const ctx = context({ people: [{ id: 'A' }], grants: [permit] });
    ctx.config = { ...ctx.config, releaseCredit: { chf: 6, onlyWhenRebooked: false } };
    expect(runInstant(request('A', 'release', { dates: ['2026-12-14'] }), ctx).request.decision!.sentence.en).toBe('Released: 1 day. Credit CHF 6 a day.');
  });

  it('visitor days: host’s cost centre, free, or not tracked', () => {
    const visit: Booking = { id: 'V1', employeeId: 'H', visitor: 'Ms Visitor', carParkId: 'g', poolId: 'g-visitor', date: '2026-12-10', part: 'full', status: 'granted', createdAt: '2026-12-09T15:00:00+01:00' };
    const emps = [{ id: 'H', costCentre: 'CC-9' }].map(employee);
    const lines = (billing: CompanyConfig['visitor']['billing']) => {
      const ctx = context({ people: [{ id: 'H', costCentre: 'CC-9' }], bookings: [visit] });
      ctx.config = { ...ctx.config, visitor: { billing } };
      return ledgerForMonth('2026-12', ctx, emps).filter((l) => l.kind === 'visitorCharge');
    };
    expect(lines('hostCostCentre').map((l) => [l.costCentre, l.chf])).toEqual([['CC-9', 8]]);
    expect(lines('free').map((l) => [l.costCentre, l.chf])).toEqual([['CC-9', 0]]);
    expect(lines('notTracked')).toEqual([]);
  });

  it('the exclusion zone rule reads the configured zone', () => {
    const subject = (cfg: CompanyConfig) => subjectFor({ employee: employee({ id: 'A' }), commute: commute({ id: 'A', homeKm: 2, ptMin: 20, carMin: 10 }), grants: [], offers: OFFERS, config: cfg });
    expect(fieldValue('outsideExclusionZone', subject(CONFIG))).toBe(false);
    // 2 km straight line is a 31 min walk: inside the 40 min zone, outside a 30 min one.
    expect(fieldValue('outsideExclusionZone', subject({ ...CONFIG, exclusionZone: { maxWalkMin: 30 } }))).toBe(true);
    expect(fieldValue('outsideExclusionZone', subject({ ...CONFIG, exclusionZone: { maxWalkMin: 0 } }))).toBe(true);
    const out = evaluate({ field: 'outsideExclusionZone', op: 'isTrue' }, subject(CONFIG));
    expect(out.failing[0]!.en).toBe('Home outside the exclusion zone: yes (you: 31 min on foot; zone: up to 40 min on foot)');
    // No walk computed (over 45 min): outside.
    const far = subjectFor({ employee: employee({ id: 'A' }), commute: commute({ id: 'A', homeKm: 9 }), grants: [], offers: OFFERS, config: CONFIG });
    expect(fieldValue('outsideExclusionZone', far)).toBe(true);
  });

  it('reads a zone saved before the walk limit as minutes on foot', () => {
    expect(exclusionZoneOf({ maxKm: 2, maxPtMin: 0 })).toEqual({ maxWalkMin: 30 });
    expect(exclusionZoneOf({ maxKm: 0, maxPtMin: 25 })).toEqual({ maxWalkMin: 0 });
    expect(exclusionZoneOf({ maxWalkMin: 25 })).toEqual({ maxWalkMin: 25 });
    expect(companyConfigProblems({ ...CONFIG, exclusionZone: { maxWalkMin: -1 } })).toContain('exclusionZone needs maxWalkMin, 0 or more minutes');
  });

  it('the shift buffer and trusted declarations come from the configuration', () => {
    const shift = { id: 'S', shift: { start: '06:00', firstPt: '05:50' } };
    const s = (cfg: CompanyConfig) => subjectFor({ employee: employee(shift), commute: commute(shift), grants: [], offers: OFFERS, config: cfg });
    expect(fieldValue('shiftGapMin', s(CONFIG))).toBe(5);
    expect(fieldValue('shiftGapMin', s({ ...CONFIG, shiftArrivalBufferMin: 30 }))).toBe(20);
    const kids = { id: 'K', declared: { dependants: 2 } };
    const k = (cfg: CompanyConfig) => subjectFor({ employee: employee(kids), commute: commute(kids), grants: [], offers: OFFERS, config: cfg });
    expect(fieldValue('dependants', k(CONFIG))).toBe(2);
    expect(fieldValue('dependants', k({ ...CONFIG, trustedDeclarations: [] }))).toBe(0);
  });
});

describe('the demo configuration', () => {
  const fx = loadFixtures();
  const cfg = companyConfigOf(fx.company.company);

  it('is stored once: no round time or release credit on the offers', () => {
    expect(fx.company.offers.find((o) => o.type === 'occasional')!.calendar.runsAt).toBeUndefined();
    expect(fx.company.offers.find((o) => o.type === 'release')!.subsidy).toBeUndefined();
    // The yearly and monthly permits name the zone, not its numbers.
    const json = JSON.stringify(fx.company.offers.filter((o) => o.type === 'yearlyPermit' || o.type === 'monthlyPermit').map((o) => o.eligibility));
    expect(json).toContain('outsideExclusionZone');
    expect(json).not.toContain('homeKm');
  });

  it('serves the configuration’s values on the offers', () => {
    const shown = offersWithConfig(fx.company.offers, { ...cfg, dailyRoundAt: '14:00', releaseCredit: { chf: 5, onlyWhenRebooked: false } });
    expect(offerOfType(shown, 'occasional')!.calendar.runsAt).toBe('14:00');
    expect(offerOfType(shown, 'release')!.subsidy?.fixedChf).toBe(5);
  });

  it('says where each value comes from', () => {
    const rows = configSources(fx.company.company);
    expect(rows.find((r) => r.path === 'releaseCredit.chf')).toEqual({ path: 'releaseCredit.chf', value: 4, source: 'company' });
    const partial = { ...fx.company.company, config: { ...cfg, shuttle: undefined } } as typeof fx.company.company;
    expect(configSources(partial).find((r) => r.path === 'shuttle.minPeople')).toEqual({ path: 'shuttle.minPeople', value: TOOL_DEFAULTS.shuttle.minPeople, source: 'toolDefault' });
  });

  it('hides rule fields the company has no HR data for', () => {
    expect(hiddenRuleFields(cfg).size).toBe(0);
    const noCar = { ...cfg, hrFields: { ...cfg.hrFields, companyCar: { source: 'none' as const } } };
    expect([...hiddenRuleFields(noCar)]).toEqual(['companyCar']);
    const { grade: _g, ...rest } = cfg.hrFields;
    expect([...hiddenRuleFields({ hrFields: rest })]).toEqual(['grade']);
    expect(hiddenRuleFields({ hrFields: {} }).size).toBe(0);
  });
});
