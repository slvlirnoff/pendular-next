/**
 * F2: the travel policy's verdict on each way to make a trip for work. The caller gathers the facts
 * (Paths durations and prices, free pool vehicles, distances) and gets the options in the policy's
 * order, each with its cost to the company, CO2 and verdict. The policy pick is the first option of
 * `modeOrder` that is allowed outright; a video call is always shown, never the pick (it is the
 * question "could this be a call?", with what it saves against the pick).
 */
import type { CarReason, Chf, FleetCategoryId, FleetVehicleKind, PolicyVerdict, RefundReference, TextRef, TravelPartner, TravelPolicy, TripMode, TripOption, VerdictLevel } from '../types.js';

/** A pool vehicle category for the trip's window: how many are free and what it costs. */
export interface FleetFact {
  categoryId: FleetCategoryId;
  kind: FleetVehicleKind;
  label: string;
  free: number;
  perKmChf: Chf;
  perHourChf?: Chf;
}

/** What the caller knows about the trip. Durations and km are one way, door to door. */
export interface TripFacts {
  /** Out and back (false = one way). */
  returns: boolean;
  pt: {
    durationMin: number;
    backDurationMin?: number;
    /** Departures an hour around the asked time (the bad-PT frequency rule). */
    departuresPerHour: number;
    km: number;
    /** Refundable price both ways (after pass coverage), from `refundReference`. */
    refundChf: Chf;
    reference?: RefundReference;
    tripIds?: { out?: string; back?: string };
  } | null;
  car: { durationMin: number; km: number } | null;
  bike: { durationMin: number; km: number } | null;
  /** Pool car and van categories at the trip's site, in the order to offer them. */
  fleetCars: FleetFact[];
  /** Pool e-bike and cargo bike categories. */
  fleetBikes: FleetFact[];
  /** Hours the pool vehicle would be booked (for a price per hour). */
  bookedHours: number;
  partners: TravelPartner[];
}

const t = (key: string, fallback: string, params?: TextRef['params']): TextRef => ({ key: `travel.verdict.${key}`, fallback, ...(params ? { params } : {}) });
const v = (level: VerdictLevel, text: TextRef): PolicyVerdict => ({ level, text });
const round2 = (x: number) => Math.round(x * 100) / 100;
const round1 = (x: number) => Math.round(x * 10) / 10;

/** kg CO2e per km for a mode (policy factors, Pareto's by default). */
export function co2PerKm(mode: 'pt' | 'ev' | 'car' | 'van' | 'ebike', policy: TravelPolicy): number {
  return policy.co2KgPerKm?.[mode] ?? 0;
}

function kindFactor(kind: FleetVehicleKind): 'ev' | 'car' | 'van' | 'ebike' {
  return kind === 'cargoBike' ? 'ebike' : kind;
}

/** Why the pool car is allowed, or what it needs (reason or approval), against PT. */
export function fleetCarVerdict(facts: TripFacts, carMin: number, policy: TravelPolicy, reason?: CarReason | null): PolicyVerdict {
  const r = policy.fleetCar;
  if (!facts.pt) return v('allowed', t('noPt', 'No PT connection'));
  const saved = facts.pt.durationMin - carMin;
  if (saved >= r.minSavedMin) return v('allowed', t('saves', `Allowed: saves ${saved} min each way`, { min: saved }));
  if (facts.pt.departuresPerHour < r.minPtDeparturesPerHour) return v('allowed', t('rarePt', `Allowed: under ${r.minPtDeparturesPerHour} departures an hour by PT`, { n: r.minPtDeparturesPerHour }));
  if (r.withReason) return reason ? v('allowed', t('reasonGiven', 'Allowed with your reason')) : v('reason', t('needsReason', `Needs a reason: the train is only ${Math.max(saved, 0)} min slower`, { min: Math.max(saved, 0) }));
  return v('approval', t('needsApproval', 'Needs the desk: PT is the policy here'));
}

/**
 * Every option of a trip, in the policy's order, with the pick marked. `reason`: a reason the person
 * already gave for a car (then "needs a reason" reads allowed).
 */
export function policyOptions(facts: TripFacts, policy: TravelPolicy, reason?: CarReason | null): TripOption[] {
  const ways = facts.returns ? 2 : 1;
  const byMode = new Map<TripMode, TripOption[]>();
  const add = (o: TripOption) => byMode.set(o.mode, [...(byMode.get(o.mode) ?? []), o]);

  // PT
  if (facts.pt) {
    const p = facts.pt;
    add({
      id: 'pt',
      mode: 'pt',
      label: { key: 'travel.mode.pt', fallback: 'Train, bus' },
      durationMin: p.durationMin,
      ...(p.backDurationMin !== undefined ? { backDurationMin: p.backDurationMin } : {}),
      km: p.km,
      costChf: round2(p.refundChf),
      ...(p.reference?.basisText ? { costBasis: p.reference.basisText } : {}),
      co2Kg: round1(p.km * ways * co2PerKm('pt', policy)),
      verdict: v('allowed', t('ptDefault', 'Policy default')),
      ...(p.tripIds ? { ptTripIds: p.tripIds } : {}),
      ...(p.reference ? { reference: p.reference } : {}),
    });
  } else {
    add({ id: 'pt', mode: 'pt', label: { key: 'travel.mode.pt', fallback: 'Train, bus' }, durationMin: 0, costChf: 0, co2Kg: 0, verdict: v('notOffered', t('noPtConnection', 'No PT connection for these times')) });
  }

  // Pool car: the first category with a free vehicle (the caller orders them); else the first, not offered.
  const car = facts.car;
  const freeCar = facts.fleetCars.find((c) => c.free > 0);
  const carCat = freeCar ?? facts.fleetCars[0];
  if (carCat && car) {
    const cost = car.km * ways * carCat.perKmChf + facts.bookedHours * (carCat.perHourChf ?? 0);
    add({
      id: `fleetCar:${carCat.categoryId}`,
      mode: 'fleetCar',
      label: { key: 'travel.mode.fleetCar', fallback: 'Pool car', params: { category: carCat.label } },
      durationMin: car.durationMin,
      km: car.km,
      costChf: round2(cost),
      costBasis: { key: 'travel.basis.internal', fallback: `Internal price CHF ${carCat.perKmChf.toFixed(2)}/km`, params: { chf: carCat.perKmChf.toFixed(2) } },
      co2Kg: round1(car.km * ways * co2PerKm(kindFactor(carCat.kind), policy)),
      verdict: freeCar ? fleetCarVerdict(facts, car.durationMin, policy, reason) : v('notOffered', t('noneFree', 'No pool car free then')),
      categoryId: carCat.categoryId,
      free: carCat.free,
    });
  }

  // Pool e-bike
  const bike = facts.bike;
  const freeBike = facts.fleetBikes.find((c) => c.free > 0);
  const bikeCat = freeBike ?? facts.fleetBikes[0];
  if (bikeCat && bike) {
    const max = policy.fleetBike.maxKm;
    const verdict = bike.km > max ? v('notOffered', t('overKm', `Over the ${max} km limit`, { km: max })) : freeBike ? v('allowed', t('bikeOk', 'Within the e-bike distance')) : v('notOffered', t('noneFree', 'No e-bike free then'));
    add({
      id: `fleetBike:${bikeCat.categoryId}`,
      mode: 'fleetBike',
      label: { key: 'travel.mode.fleetBike', fallback: 'Pool e-bike' },
      durationMin: bike.durationMin,
      km: bike.km,
      costChf: 0,
      co2Kg: round1(bike.km * ways * co2PerKm('ebike', policy)),
      verdict,
      categoryId: bikeCat.categoryId,
      free: bikeCat.free,
    });
  }

  // Own car
  if (car) {
    const a = policy.ownCar;
    const cost = car.km * ways * a.kmAllowanceChf;
    const poolFree = !!freeCar;
    const verdict =
      a.allowed === 'always'
        ? v('allowed', t('ownCarOk', 'Km allowance'))
        : a.allowed === 'approval'
          ? v('approval', t('ownCarApproval', 'Needs the desk'))
          : poolFree
            ? v('approval', t('poolFree', 'Needs approval: a pool car is free'))
            : v('allowed', t('noPoolCar', 'Allowed: no pool car free'));
    add({
      id: 'ownCar',
      mode: 'ownCar',
      label: { key: 'travel.mode.ownCar', fallback: 'Own car' },
      durationMin: car.durationMin,
      km: car.km,
      costChf: round2(cost),
      costBasis: { key: 'travel.basis.km', fallback: `km allowance CHF ${a.kmAllowanceChf.toFixed(2)}`, params: { chf: a.kmAllowanceChf.toFixed(2) } },
      co2Kg: round1(car.km * ways * co2PerKm('car', policy)),
      verdict,
    });
  }

  // Partners (car sharing): shown with a link; refunded only when no pool car is free.
  if (car) {
    for (const p of facts.partners) {
      add({
        id: `partner:${p.id}`,
        mode: 'partner',
        label: { key: 'travel.mode.partner', fallback: p.name, params: { name: p.name } },
        durationMin: car.durationMin,
        km: car.km,
        costChf: 0,
        co2Kg: round1(car.km * ways * co2PerKm('car', policy)),
        verdict: freeCar ? v('notRefunded', t('partnerPoolFree', 'A pool car is free')) : v('allowed', t('partner', `Book in the ${p.name} app`, { name: p.name })),
        link: p.url,
      });
    }
  }

  // Order by the policy, then mark the pick: the first allowed outright, not video.
  const order = [...policy.modeOrder, ...(['video', 'pt', 'fleetBike', 'fleetCar', 'ownCar', 'partner'] as TripMode[]).filter((m) => !policy.modeOrder.includes(m))];
  const list = order.flatMap((m) => byMode.get(m) ?? []);
  const pick = list.find((o) => o.verdict.level === 'allowed' && o.mode !== 'partner');
  if (pick) pick.verdict = { level: 'pick', text: pick.verdict.text };

  // Video: what it saves against the pick (both ways).
  const base = pick ?? list.find((o) => o.verdict.level !== 'notOffered');
  const video: TripOption = {
    id: 'video',
    mode: 'video',
    label: { key: 'travel.mode.video', fallback: 'Video call' },
    durationMin: 0,
    costChf: 0,
    co2Kg: 0,
    verdict: v('allowed', t('video', 'Always an option')),
    ...(base ? { saves: { minutes: base.durationMin + (facts.returns ? (base.backDurationMin ?? base.durationMin) : 0), chf: base.costChf, co2Kg: base.co2Kg } } : {}),
  };
  const vi = order.indexOf('video');
  const before = order.slice(0, vi);
  const at = list.findIndex((o) => !before.includes(o.mode));
  list.splice(at < 0 ? list.length : at, 0, video);
  return list;
}

/** Does choosing this option need the desk before the trip, or a reason? */
export function choiceNeeds(o: TripOption): { approval: boolean; reason: boolean; allowed: boolean } {
  return { approval: o.verdict.level === 'approval', reason: o.verdict.level === 'reason', allowed: o.verdict.level !== 'notOffered' };
}
