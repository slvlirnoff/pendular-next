import type { CommuteOption, CompareResult, Leg, LegMode, OptionKind, RuleSet } from '@pendular/engine/types';

const at = (min: number) => new Date(Date.UTC(2027, 0, 19, 5, 0) + min * 60000).toISOString();

export function leg(mode: LegMode, minutes: number, from = 'A', to = 'B', line?: string): Leg {
  return { mode, from: { name: from, lat: 46.5, lon: 6.6 }, to: { name: to, lat: 46.6, lon: 6.7 }, departure: at(0), arrival: at(minutes), durationMin: minutes, distanceM: minutes * 500, line: line ? { name: line } : undefined };
}

/** One way of commuting with just what the page's rules read. */
export function option(p: {
  id: string;
  kind?: OptionKind;
  cost: number;
  minutes: number;
  co2?: number;
  changes?: number;
  legs?: Leg[];
  fare?: string;
  lastHome?: string | null;
  departures?: string[];
  access?: string;
}): CommuteOption {
  const kind = p.kind ?? 'transit';
  const legs = p.legs ?? [leg(kind === 'car' ? 'car' : 'rail', p.minutes, 'Home', 'Work', kind === 'car' ? undefined : 'R8')];
  const ticketed = kind !== 'car' && kind !== 'walk' && kind !== 'bike' && kind !== 'ebike';
  const fare = p.fare ?? (ticketed ? `pass:${p.id}` : undefined);
  return {
    id: p.id,
    kind,
    title: p.id,
    itinerary: { departure: at(0), arrival: at(p.minutes), durationMin: p.minutes, changes: p.changes ?? 0, legs },
    durationMin: p.minutes,
    changes: p.changes ?? 0,
    connections: p.departures?.map((d) => ({ departure: d, arrival: d, durationMin: p.minutes, changes: p.changes ?? 0 })),
    fareKey: fare,
    ticketGroup: `${kind}|${p.access ?? ''}|${fare ?? ''}`,
    returnTrips: p.lastHome === undefined ? (ticketed ? { last: '23:30', lastArrival: '00:20' } : undefined) : p.lastHome === null ? null : { last: p.lastHome, lastArrival: '19:30' },
    kmByMode: kind === 'car' ? { car: 30 } : { rail: 30 },
    cost: { yearly: p.cost, products: [], extras: [], provenance: 'tariff' },
    co2KgPerYear: p.co2 ?? 100,
    hoursPerYear: (p.minutes * 460) / 60,
    access: p.access ? { id: p.access, name: p.access, kind: 'bikeParking', lat: 46.5, lon: 6.6 } : undefined,
  };
}

/** A comparison of these options, with the verdict the engine would give. */
export function result(options: CommuteOption[]): CompareResult {
  const min = (f: (o: CommuteOption) => number) => options.reduce<CommuteOption | undefined>((m, o) => (!m || f(o) < f(m) ? o : m), undefined)?.id;
  return {
    options,
    leftOut: [],
    verdict: { cheapest: min((o) => o.cost.yearly), fastest: min((o) => o.durationMin), greenest: min((o) => o.co2KgPerYear), costPerHourSaved: {} },
    stamp: { generatedAt: at(0), data: {}, rules: {} as RuleSet, tripsPerYear: 460, workingDaysPerYear: 230 },
  };
}
