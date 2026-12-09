import { describe, expect, it } from 'vitest';
import { Formations, legFormation, parseFormation, trainFormation } from '../src/formation.js';

// As the service gave them on 7.12.2026: IC 727 at Lausanne (two units), IR 1824 at Brig (engine and coaches).
const IC727 = '@A,F,[(1:1#VH;BZ;NF,1:2#VH;KW;NF@B,1:3#VH;NF,W2:4#BHP;NF,2:5#BHP;NF@C,2:6#VH;KW;NF,2:7#VH;KW;NF,FA):8#KW;NF@D,(1:11#VH;BZ;NF,1:12#VH;KW;NF,1:13#VH;NF@E,W2:14#BHP;NF,2:15#BHP;NF@F,2:16#VH;KW;NF,2:17#VH;KW;NF,FA):18#KW;NF]';
const IR1824 = '@A,F@B,[(LK,2:1#NF,1):2#BHP;NF,(1:3@C,2:4#VH,2:5#BHP;VH,2:6#VH@D,2:7#VH,2:8#VH,2):9#VH;FZ],F,F,F';

describe('formationShortString', () => {
  it('reads the vehicles in order, with their class, number, sectors and what they offer', () => {
    const v = parseFormation(IC727);
    expect(v).toHaveLength(16);
    expect(v[0]).toEqual({ position: 1, kind: 'coach', class: '1', number: '1', sectors: ['A'], features: ['bike', 'business', 'lowFloor'] });
    // "@B" after coach 2: sector B starts with coach 3.
    expect(v.slice(0, 3).map((x) => x.sectors)).toEqual([['A'], ['A'], ['B']]);
    expect(v[3]).toMatchObject({ kind: 'restaurant', class: '2', number: '4', features: ['wheelchair', 'lowFloor'] });
    expect(v[7]).toMatchObject({ kind: 'family', number: '8', sectors: ['C'] });
    expect(v[8]!.sectors).toEqual(['D']);
    expect(v.at(-1)!.position).toBe(16);
  });

  it('marks where there is no passage between two vehicles: between the two units', () => {
    const v = parseFormation(IC727);
    expect(v.flatMap((x, i) => (x.gapAfter ? [i + 1] : []))).toEqual([8]);
  });

  it('counts the engine, not the gaps of the platform (F) or what stands outside the train', () => {
    const v = parseFormation(IR1824);
    expect(v.map((x) => x.kind)).toEqual(['engine', 'coach', 'coach', 'coach', 'coach', 'coach', 'coach', 'coach', 'coach', 'coach']);
    expect(v[2]).toMatchObject({ position: 3, class: '1', number: '2', features: ['wheelchair', 'lowFloor'] });
    expect(v[9]!.features).toEqual(['bike', 'family']);
  });

  it('marks closed coaches and restaurants open but not served', () => {
    const v = parseFormation('@A,[-2:5#NF,%WR:6,>2:7]');
    expect(v.map((x) => [x.closed, x.notServed, x.groups])).toEqual([
      [true, undefined, undefined],
      [undefined, true, undefined],
      [undefined, undefined, true],
    ]);
  });
});

describe('a ride’s view of the formation', () => {
  const raw = {
    lastUpdate: '2026-12-07T16:11:32',
    formationsAtScheduledStops: [
      { formationShort: { formationShortString: '@A,[(1:1,2:2@B,2:3)]', vehicleGoals: [{ destinationStopPoint: { uic: 8504100, name: 'Fribourg/Freiburg' }, fromVehicleAtPosition: 1, toVehicleAtPosition: 2 }, { destinationStopPoint: { uic: 8507000, name: 'Bern' }, fromVehicleAtPosition: 3, toVehicleAtPosition: 3 }] }, scheduledStop: { stopPoint: { uic: 8501120, name: 'Lausanne' }, track: '7' } },
      { formationShort: { formationShortString: '@A,[(1:1,2:2)]' }, scheduledStop: { stopPoint: { uic: 8504100, name: 'Fribourg/Freiburg' } } },
      { formationShort: { formationShortString: '@A,[(2:3)]' }, scheduledStop: { stopPoint: { uic: 8507000, name: 'Bern' } } },
    ],
  };
  const f = trainFormation(raw, 'SBBP', '1', '2026-12-07');

  it('is the train where the traveller boards it, and where they get off', () => {
    const l = legFormation(f, '8501120', '8504100')!;
    expect(l.stops.map((s) => [s.name, s.track, s.vehicles.length])).toEqual([
      ['Lausanne', '7', 3],
      ['Fribourg/Freiburg', undefined, 2],
    ]);
    expect(l.updated).toBe('2026-12-07T16:11:32');
  });

  it('says which coaches leave the train before the traveller’s stop', () => {
    const toBern = legFormation(f, '8501120', '8507000')!;
    expect(toBern.stops[0]!.vehicles.map((v) => v.endsAt)).toEqual(['Fribourg/Freiburg', 'Fribourg/Freiburg', undefined]);
    const toFribourg = legFormation(f, '8501120', '8504100')!;
    expect(toFribourg.stops[0]!.vehicles.every((v) => !v.endsAt)).toBe(true);
  });

  it('knows nothing of a stop the train does not call at', () => {
    expect(legFormation(f, '8501008')).toBeNull();
  });
});

describe('formation service', () => {
  const answer = { formationsAtScheduledStops: [{ formationShort: { formationShortString: '@A,[(2:1)]' }, scheduledStop: { stopPoint: { uic: 8501120, name: 'Lausanne' } } }] };
  const service = (now: number) => {
    const asked: string[] = [];
    const fetch = (async (u: string) => (asked.push(String(u)), new Response(JSON.stringify(answer)))) as unknown as typeof globalThis.fetch;
    const f = new Formations({ token: 'k', url: 'http://f.test', freshS: 600, missingS: 1800, perMinute: 40, perDay: 1000, timezone: 'Europe/Zurich', fetch, now: () => now, log: () => {} });
    return { f, asked };
  };
  const NOON = Date.parse('2026-12-07T11:00:00Z');

  it('asks a train once a day, and again only when its copy is old', async () => {
    const { f, asked } = service(NOON);
    await f.get('11', '727', '2026-12-07');
    await f.get('11', '727', '2026-12-07');
    expect(asked).toEqual(['http://f.test?evu=SBBP&operationDate=2026-12-07&trainNumber=727']);
  });

  it('asks nothing for another day, an operator it does not cover, or without a key', async () => {
    const { f, asked } = service(NOON);
    expect(await f.get('11', '727', '2026-12-08')).toBeNull();
    expect(await f.get('151', '1', '2026-12-07')).toBeNull();
    expect(asked).toEqual([]);
  });
});
