import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { OccupancyCell } from '@pareto/parking';
import { ApiCallError } from '@pareto/parking/contract';
import { withConsistentHours, type ParetoFile } from '@pareto/parking/fixtures';
import { T15 } from '../src/i18n/t15.js';
import { DICTS } from '../src/i18n.js';
import { errorText } from '../src/lib/errors.js';
import { NEEDED_COLUMNS, splitCsv, uploadLines } from '../src/lib/upload.js';
import { cellsForPart, spacesToPct, summarize, whatIfLines, whatIfPeople } from '../src/reports/model.js';
import { checkCarParkDraft } from '../src/screens/setupCheck.js';

const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('T15 words', () => {
  it('has the same keys and placeholders in the four languages', () => {
    const en = Object.keys(T15.en!).sort();
    for (const l of ['fr', 'de', 'it'] as const) {
      expect(Object.keys(T15[l]!).sort()).toEqual(en);
      for (const k of en) expect(params(T15[l]![k]!), `${l} ${k}`).toEqual(params(T15.en![k]!));
    }
  });
  it('has every d.wi, d.up, d.setup.err and d.emp key built from data', () => {
    for (const k of ['permits', 'fees', 'subsidies', 'net', 'co2']) expect(DICTS.en![`d.wi.${k}`], k).toBeTruthy();
    for (const k of ['fees', 'subsidies', 'net', 'co2']) for (const d of ['up', 'down']) expect(DICTS.fr![`d.wi.${k}.${d}`]).toBeTruthy();
    for (const c of ['losesPermit', 'gainsPermit', 'takesSubsidy']) expect(DICTS.de![`d.wi.change.${c}`]).toBeTruthy();
    for (const o of ['added', 'updated', 'addedWould', 'updatedWould']) expect(DICTS.it![`d.up.${o}`]).toBeTruthy();
    for (const a of ['open', 'upheld', 'rejected']) expect(DICTS.en![`d.emp.appeal.${a}`]).toBeTruthy();
    for (const e of ['name', 'total', 'spaces', 'over']) expect(DICTS.fr![`d.setup.err.${e}`]).toBeTruthy();
  });
  it('says the segment rule the data uses (PT under 1.6x the car, 50 min; bike 8 km)', () => {
    expect(DICTS.en!['d.segmentLong.goodPt']).toContain('1.6');
    expect(DICTS.en!['d.segmentLong.goodPt']).toContain('50 min');
    expect(DICTS.fr!['d.segmentLong.cycling']).toContain('8 km');
  });
  it('puts the read-only banner in the shell, so every screen has it', () => {
    const app = readFileSync(join(import.meta.dirname, '../src/App.tsx'), 'utf8');
    expect(app).toMatch(/<ReadOnlyBanner \/>\s*\{screen\(/);
  });
});

describe('A4 setup checks', () => {
  it('says in words when the pools hold more than the car park', () => {
    const p = checkCarParkDraft({ name: 'Garage', totalSpaces: 340, pools: [{ category: 'yearly', spaces: 300 }, { category: 'reserve', spaces: 61 }] });
    expect(p).toEqual([{ key: 'd.setup.err.over', params: { sum: 361, total: 340, over: 21 } }]);
  });
  it('flags a negative or empty pool against that pool, and a missing name', () => {
    const p = checkCarParkDraft({ name: ' ', totalSpaces: 10, pools: [{ category: 'reserve', spaces: -1 }, { category: 'ev', spaces: NaN }] });
    expect(p.map((x) => [x.key, x.pool])).toEqual([
      ['d.setup.err.name', undefined],
      ['d.setup.err.spaces', 'reserve'],
      ['d.setup.err.spaces', 'ev'],
    ]);
  });
  it('accepts a good car park', () => {
    expect(checkCarParkDraft({ name: 'Garage', totalSpaces: 10, pools: [{ category: 'yearly', spaces: 10 }] })).toEqual([]);
  });
  it('shows the API sentence without the route and code', () => {
    const e = new ApiCallError(400, { error: 'badRequest', message: 'The pools hold 361 spaces' }, 'PUT /api/carparks/:id');
    expect(errorText(e)).toBe('The pools hold 361 spaces');
    expect(errorText(new Error('PUT /api/carparks/:id: 400 badRequest: The pools hold 361 spaces'))).toBe('The pools hold 361 spaces');
  });
});

describe('A6 upload lines', () => {
  const csv = 'id;prénom;nom;site;adresse;npa;localité\nE-0001;Ines;Favre;Lausanne HQ;Rue 1;1000;Lausanne\nE-9003;Ana;Neu;Mars;Rue 2;1020;Renens\n"E-9004";"Bo";"Li";Renens;"Rue 3; bis";1020;Renens\n';
  const mapping = { id: 'id', prénom: 'firstName', nom: 'lastName', site: 'site', adresse: 'address', npa: 'postcode', localité: 'town' } as const;
  it('splits like the API, quotes and all', () => {
    expect(splitCsv(csv)[3]).toEqual(['E-9004', 'Bo', 'Li', 'Renens', 'Rue 3; bis', '1020', 'Renens']);
  });
  it('gives one result per line: error, update or add', () => {
    const lines = uploadLines(csv, mapping, [{ line: 3, message: 'Unknown site "Mars"' }], (id) => id === 'E-0001');
    expect(lines).toEqual([
      { line: 2, id: 'E-0001', name: 'Ines Favre', outcome: 'updated' },
      { line: 3, id: 'E-9003', name: 'Ana Neu', outcome: 'error', message: 'Unknown site "Mars"' },
      { line: 4, id: 'E-9004', name: 'Bo Li', outcome: 'added' },
    ]);
  });
  it('needs the town mapped, as the API does', () => {
    expect(NEEDED_COLUMNS).toContain('town');
  });
});

describe('A7 occupancy cells', () => {
  const cell = (part: OccupancyCell['part'], granted: number, booked: number, released: number): OccupancyCell => ({ carParkId: 'c', poolId: 'p', date: '2026-12-09', part, capacity: 10, granted, booked, released, free: 10 - granted - booked });
  it('shows the busier of am and pm as the full day when there is no full-day cell', () => {
    const full = cellsForPart([cell('am', 6, 2, 1), cell('pm', 5, 4, 0)], 'full');
    expect(full).toHaveLength(1);
    expect(full[0]).toMatchObject({ part: 'full', granted: 5, booked: 4, released: 0, free: 1 });
    expect(summarize(full).avgPct).toBe(90);
  });
  it('keeps full-day cells and shows them for a half day when there are no halves', () => {
    expect(cellsForPart([cell('full', 1, 1, 0), cell('am', 9, 0, 0)], 'full')[0]!.granted).toBe(1);
    expect(cellsForPart([cell('full', 1, 1, 0)], 'am')).toHaveLength(1);
    expect(cellsForPart([cell('am', 1, 0, 0), cell('pm', 2, 0, 0)], 'pm')[0]!.granted).toBe(2);
  });
});

describe('A8 what-if', () => {
  it('turns spaces into the API percent so the API counts back the same spaces', () => {
    for (const [n, base] of [[-20, 301], [15, 240], [-7, 33]] as const) expect(Math.round((base * Math.abs(spacesToPct(n, base))) / 100)).toBe(Math.abs(n));
  });
  it('reads money in, money out and net one way', () => {
    const l = whatIfLines({ permitsLost: 24, permitsGained: 0, revenueChangeChf: -22800, costChangeChf: -26066, co2ChangeT: -12.5 });
    expect(l.map((x) => [x.key, x.value, x.tone])).toEqual([
      ['permits', -24, 'none'],
      ['fees', -22800, 'bad'],
      ['subsidies', 26066, 'bad'],
      ['net', -48866, 'bad'],
      ['co2', -12.5, 'good'],
    ]);
  });
  it('lists each person once with all their changes', () => {
    expect(whatIfPeople([{ employeeId: 'E-1', change: 'losesPermit' }, { employeeId: 'E-1', change: 'takesSubsidy' }, { employeeId: 'E-2', change: 'gainsPermit' }])).toEqual([
      { employeeId: 'E-1', changes: ['losesPermit', 'takesSubsidy'] },
      { employeeId: 'E-2', changes: ['gainsPermit'] },
    ]);
  });
});

describe('Pareto hours a year (A1-08)', () => {
  it('counts hours from the minutes shown and the trips a year', () => {
    const f = JSON.parse(readFileSync(join(import.meta.dirname, '../../../data/demo/pareto/couldSwitch.json'), 'utf8')) as ParetoFile;
    const fixed = withConsistentHours(f);
    const trips = f.result.stamp.tripsPerYear;
    for (const o of fixed.result.options) expect(o.hoursPerYear).toBe(Math.round((o.durationMin * trips) / 60));
    const car = fixed.result.options.find((o) => o.kind === 'car')!;
    const pt = fixed.result.options.find((o) => o.kind === 'transit')!;
    // Car 29 min, PT 24 min: the car's hours are now the larger, in the same ratio.
    expect(car.hoursPerYear / pt.hoursPerYear).toBeCloseTo(car.durationMin / pt.durationMin, 1);
  });
});
