/**
 * The person page's Commute card (A13): Pareto's yearly comparison, the PT zones and the P+Rail
 * options, the same from the API and the mock. Older recordings have no Pareto zones: the count
 * then comes from the home's hectare in Prism's layer. New recordings keep Pareto's own.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createFixtureApi, personCommute, type PersonView } from '@pareto/parking/contract';
import { hectareZones, parkRailsOf, ptPassOf, type CommuteRecord, type ParetoOptionLike } from '@pareto/parking';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const personCommuteFor = (r: CommuteRecord) => personCommute({ home: { quality: 'exact' } as never }, r);

type Call = (path: string) => Promise<any>;
const realApi = (): Call => {
  const app = createApp(fx);
  return async (path) => (await app.request(path, { headers: { 'X-Demo-User': DESK } })).json();
};
const mockApi = (): Call => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (path) => JSON.parse(JSON.stringify((await api.handle({ method: 'GET', url: path, headers: { 'X-Demo-User': DESK } })).body));
};

describe('Pareto comparison fields', () => {
  const opts = (JSON.parse(readFileSync(new URL('../../../data/demo/pareto/badPt.json', import.meta.url), 'utf8')) as { result: { options: ParetoOptionLike[] } }).result.options;

  it('reads the zone pass of the fastest PT option', () => {
    expect(ptPassOf(opts)).toEqual({ network: 'Mobilis', zones: ['11', '12', '19', '64', '70', '71', '72'], yearlyChf: 2052 });
  });

  it('lists P+Rail options one per station, fastest first, at most 3', () => {
    const pr = parkRailsOf(opts);
    expect(pr.map((p) => p.station)).toEqual(['Puidoux', expect.any(String), expect.any(String)].slice(0, pr.length));
    expect(pr[0]).toMatchObject({ station: 'Puidoux', minutes: 36, yearlyChf: 5284, zones: 4 });
    expect(new Set(pr.map((p) => p.station)).size).toBe(pr.length);
    expect(pr.length).toBeLessThanOrEqual(3);
  });

  it('prefers Pareto zones on the record over the hectare', () => {
    const c = personCommuteFor({ ...fx.commutes.records.find((r) => r.employeeId === 'E-0001')!, ptPass: { network: 'Mobilis', zones: ['11', '12'], yearlyChf: 729 } });
    expect(c.zones).toEqual({ count: 2, network: 'Mobilis', passChf: 729, from: 'pareto' });
  });
});

describe.each([
  ['api', realApi],
  ['mock', mockApi],
])('person page Commute card (%s)', (_, make) => {
  const call = make();

  it('E-0001: yearly cost per mode and the P+Rail station', async () => {
    const v = (await call('/api/desk/people/E-0001')) as PersonView;
    const rec = fx.commutes.records.find((r) => r.employeeId === 'E-0001')!;
    expect(v.commute?.yearly?.map((y) => y.mode)).toEqual(['car', 'pt', 'parkRail']);
    expect(v.commute?.yearly?.find((y) => y.mode === 'car')?.yearlyChf).toBe(rec.modes.car!.yearlyChf);
    expect(v.commute?.parkRails).toEqual([{ station: 'Puidoux', driveMin: 14, minutes: 36, yearlyChf: 5284 }]);
  });

  it('zones from the home hectare when the recording has none', async () => {
    const site = 'lausanne-hq';
    const byHa = hectareZones((await fx.hectares(site))!);
    const rec = fx.commutes.records.find((r) => r.siteId === site && r.modes.pt && r.hectare !== undefined && byHa.byHectare.has(r.hectare))!;
    const v = (await call(`/api/desk/people/${rec.employeeId}`)) as PersonView;
    expect(v.commute?.zones).toMatchObject({ count: byHa.byHectare.get(rec.hectare!)!.zones, from: 'hectare' });
  });

  it('E-0001 lives outside the layer: zones from the pass price (CHF 2052 = 7 Mobilis zones)', async () => {
    const v = (await call('/api/desk/people/E-0001')) as PersonView;
    expect(v.commute?.zones).toEqual({ count: 7, passChf: 2052, from: 'passPrice' });
  });
});
