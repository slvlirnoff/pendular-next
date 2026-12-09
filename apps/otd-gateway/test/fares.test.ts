import { describe, expect, it } from 'vitest';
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
