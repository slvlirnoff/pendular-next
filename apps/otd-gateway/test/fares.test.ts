import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FareLog } from '../src/fareLog.js';
import { Fares, fareRequest, parseFares, type FareTrip } from '../src/fares.js';

const trip: FareTrip = {
  id: 't1',
  legs: [{ from: '8501120', to: '8501008', via: ['8501118'], departure: '2026-12-09T07:46:00Z', arrival: '2026-12-09T08:20:00Z', date: '2026-12-09', operator: '11', category: 'IC', number: '716', mode: 'rail', line: 'IC1' }],
};

describe('fare request', () => {
  it('names each ride as NOVA reads it: stops by number, the stops between, times, operator, category, number', () => {
    const x = fareRequest(trip, false, new Date('2026-12-07T16:00:00Z'));
    expect(x).toContain('version="1.0"');
    expect(x).toContain('<StopPointRef>8501120</StopPointRef>');
    expect(x).toContain('<ojp:LegIntermediates><StopPointRef>8501118</StopPointRef>');
    expect(x).toContain('<ojp:TimetabledTime>2026-12-09T07:46:00Z</ojp:TimetabledTime>');
    expect(x).toContain('<ojp:OperatorRef>ojp:11</ojp:OperatorRef>');
    expect(x).toContain('<ojp:ShortName><ojp:Text>IC</ojp:Text></ojp:ShortName>');
    expect(x).toContain('<ojp:PublishedJourneyNumber><ojp:Text>716</ojp:Text></ojp:PublishedJourneyNumber>');
    expect(x).not.toContain('EntitlementProduct');
  });

  it('asks the half fare in OJP 2.0, where the service reads the card', () => {
    const x = fareRequest(trip, true, new Date('2026-12-07T16:00:00Z'));
    expect(x).toContain('version="2.0"');
    expect(x).toContain('<EntitlementProductRef>HTA</EntitlementProductRef>');
    expect(x).toContain('<TrainNumber>716</TrainNumber>');
    expect(x).toContain('<siri:OperatorRef>ojp:11</siri:OperatorRef>');
  });

  it('escapes what it is given', () => {
    expect(fareRequest({ ...trip, id: 'a<b' }, false, new Date())).toContain('a&#60;b');
  });
});

const product = (ns: string, cls: string, id: string, name: string, price: string, from = 1, to = 1, v2 = false) =>
  `<${ns}:TripFareResult><${ns}:${v2 ? 'FromLegIdRef' : 'FromTripLegIdRef'}>${from}</${ns}:${v2 ? 'FromLegIdRef' : 'FromTripLegIdRef'}><${ns}:${v2 ? 'ToLegIdRef' : 'ToTripLegIdRef'}>${to}</${ns}:${v2 ? 'ToLegIdRef' : 'ToTripLegIdRef'}>` +
  `<${ns}:FareProduct><${ns}:FareProductId>${id}</${ns}:FareProductId><${ns}:FareProductName>${name}</${ns}:FareProductName><${ns}:Price>${price}</${ns}:Price>` +
  `<${ns}:${v2 ? 'FareClass' : 'TravelClass'}>${cls}</${ns}:${v2 ? 'FareClass' : 'TravelClass'}></${ns}:FareProduct></${ns}:TripFareResult>`;

describe('fare answer', () => {
  it('reads the price of each class (OJP 1.0)', () => {
    const xml = `<ns3:FareResult><ns3:ResultId>t1</ns3:ResultId>${product('ns3', 'first', '125', 'Streckenbillett', '40.60')}${product('ns3', 'second', '125', 'Streckenbillett', '23.80')}</ns3:FareResult>`;
    expect(parseFares(xml, () => 1).get('t1')).toEqual({ first: { chf: 40.6 }, second: { chf: 23.8 } });
  });

  it('reads OJP 2.0, whose class may come with a trailing space, and marks saver tickets', () => {
    const xml = `<ns2:FareResult><ns2:Id>t1</ns2:Id>${product('ns2', 'secondClass ', '84004', 'Sparbillett', '29.60', 1, 1, true)}${product('ns2', 'firstClass', '125', 'Streckenbillett', '20.30', 1, 1, true)}</ns2:FareResult>`;
    expect(parseFares(xml, () => 1).get('t1')).toEqual({ first: { chf: 20.3 }, second: { chf: 29.6, saver: true } });
  });

  it('adds up the stretches priced apart, leaves day passes out, and says when a ride is not priced', () => {
    const xml =
      `<x:FareResult><x:ResultId>t2</x:ResultId>${product('x', 'second', '125', 'Streckenbillett', '23.80', 1, 1)}${product('x', 'second', '2007', 'Mobilis Einzelbillett', '3.90', 2, 2)}` +
      `${product('x', 'second', '2361', 'Tageskarte', '50.00', 1, 2)}</x:FareResult>`;
    expect(parseFares(xml, () => 3).get('t2')).toEqual({ second: { chf: 27.7 }, partial: true });
  });
});

describe('fare service', () => {
  it('asks each trip once, one per request, and keeps the price', async () => {
    const bodies: string[] = [];
    const fetch = (async (_u: string, init: RequestInit) => {
      bodies.push(String(init.body));
      const id = /<ojp:TripId>([^<]*)/.exec(String(init.body))![1];
      return new Response(`<x:FareResult><x:ResultId>${id}</x:ResultId>${product('x', 'second', '125', 'Streckenbillett', '23.80')}</x:FareResult>`);
    }) as unknown as typeof globalThis.fetch;
    const f = new Fares({ token: 'k', url: 'http://f.test', keepS: 3600, parallel: 2, perMinute: 40, perDay: 1000, fetch, log: () => {} });
    const two = [trip, { ...trip, id: 't2', legs: [{ ...trip.legs[0]!, number: '718' }] }];
    expect(Object.fromEntries(await f.price(two, false))).toEqual({ t1: { second: { chf: 23.8 } }, t2: { second: { chf: 23.8 } } });
    await f.price(two, false);
    expect(bodies).toHaveLength(2);
    expect(bodies.every((b) => (b.match(/<ojp:TripFareRequest>/g) ?? []).length === 1)).toBe(true);
  });

  it('gives no price when the budget is spent', async () => {
    const fetch = (async () => new Response('')) as unknown as typeof globalThis.fetch;
    const f = new Fares({ token: 'k', url: 'http://f.test', keepS: 3600, parallel: 1, perMinute: 0, perDay: 0, fetch, log: () => {} });
    expect((await f.price([trip], false)).size).toBe(0);
    expect(f.status().overBudget).toBe(1);
  });
});

describe('requests that give no price', () => {
  const answer = (status: number, body: string) => (async () => new Response(body, { status })) as unknown as typeof globalThis.fetch;
  const fares = (fetch: typeof globalThis.fetch, failures: FareLog) => new Fares({ token: 'k', url: 'http://f.test', keepS: 3600, parallel: 1, perMinute: 40, perDay: 1000, fetch, log: () => {}, failures });

  it('keeps what was sent and answered when the service fails', async () => {
    const log = new FareLog({ log: () => {} });
    await fares(answer(500, '<html>mapper failed</html>'), log).price([trip], true);
    const f = log.recent().failures[0]!;
    expect(f).toMatchObject({ kind: 'error', tripId: 't1', halfFare: true, status: 500, response: '<html>mapper failed</html>', trip });
    expect(f.reason).toMatch(/^HTTP 500/);
    expect(f.request).toContain('<EntitlementProductRef>HTA</EntitlementProductRef>');
  });

  it('notes the timeouts, without an answer', async () => {
    const log = new FareLog({ log: () => {} });
    const fetch = (async () => {
      throw new Error('The operation was aborted due to timeout');
    }) as unknown as typeof globalThis.fetch;
    await fares(fetch, log).price([trip], false);
    expect(log.recent().failures[0]).toMatchObject({ kind: 'error', reason: 'The operation was aborted due to timeout' });
    expect(log.recent().failures[0]!.status).toBeUndefined();
  });

  it('notes an answer without a price with the reason the service gives, and one priced in part', async () => {
    const log = new FareLog({ log: () => {} });
    const err = '<OJP><OJPResponse><ojp:OJPFareDelivery><ojp:ErrorCondition><siri:OtherError><siri:ErrorText>FARE_NOT_FOUND stop 8500000</siri:ErrorText></siri:OtherError></ojp:ErrorCondition></ojp:OJPFareDelivery></OJPResponse></OJP>';
    await fares(answer(200, err), log).price([trip], false);
    const two: FareTrip = { id: 't2', legs: [trip.legs[0]!, { ...trip.legs[0]!, number: '0', category: 'B' }] };
    await fares(answer(200, `<x:FareResult><x:ResultId>t2</x:ResultId>${product('x', 'second', '125', 'Streckenbillett', '23.80')}</x:FareResult>`), log).price([two], false);
    expect(log.recent().failures.map((f) => [f.kind, f.reason])).toEqual([
      ['partial', 'some rides not priced'],
      ['unpriced', 'FARE_NOT_FOUND stop 8500000'],
    ]);
    expect(log.recent(20, 'unpriced').failures).toHaveLength(1);
    expect(log.status().byKind).toEqual({ error: 0, unpriced: 1, partial: 1 });
  });

  it('writes a line a request in a file a day, keeps the last days, and cuts long answers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fares-'));
    await writeFile(join(dir, '2026-11-01.jsonl'), '{}\n');
    let t = Date.parse('2026-12-09T10:00:00Z');
    const log = new FareLog({ dir, keepDays: 14, maxResponseChars: 10, now: () => t, log: () => {} });
    await fares(answer(503, 'x'.repeat(50)), log).price([trip], false);
    t += 86_400_000;
    await fares(answer(503, 'busy'), log).price([trip], false);
    await log.flush();
    expect((await readdir(dir)).sort()).toEqual(['2026-12-09.jsonl', '2026-12-10.jsonl']);
    const line = JSON.parse((await readFile(join(dir, '2026-12-09.jsonl'), 'utf8')).trim());
    expect(line).toMatchObject({ at: '2026-12-09T10:00:00.000Z', kind: 'error', status: 503, response: 'xxxxxxxxxx…' });
    await rm(dir, { recursive: true });
  });

  it('counts what an earlier start wrote the same day against the day\'s cap', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fares-'));
    const t = Date.parse('2026-12-09T10:00:00Z');
    const first = new FareLog({ dir, now: () => t, log: () => {} });
    await fares(answer(503, 'busy'), first).price([trip], false);
    await first.flush();
    const size = (await stat(join(dir, '2026-12-09.jsonl'))).size;
    const second = new FareLog({ dir, maxBytesPerDay: size + 10, now: () => t, log: () => {} });
    await fares(answer(503, 'busy'), second).price([trip], false);
    await second.flush();
    expect(second.status().dropped).toBe(1);
    expect((await stat(join(dir, '2026-12-09.jsonl'))).size).toBe(size);
    await rm(dir, { recursive: true });
  });

  it('keeps the HTTP status in the reason when a refusal says why', async () => {
    const log = new FareLog({ log: () => {} });
    const err = '<OJP><ojp:ErrorCondition><siri:OtherError><siri:ErrorText>invalid stop</siri:ErrorText></siri:OtherError></ojp:ErrorCondition></OJP>';
    await fares(answer(400, err), log).price([trip], false);
    expect(log.recent().failures[0]).toMatchObject({ kind: 'error', status: 400, reason: 'HTTP 400: invalid stop' });
  });
});
