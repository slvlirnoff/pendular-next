/**
 * Revenue per car park (Cyprien 14 Dec: no space cost in the tool; the company sets this against the
 * cost per car park it keeps elsewhere). One builder for Finance (API and mock) and the Parking and
 * costs PDF: each ledger line goes to the car park of the grant, booking, release or closure it comes from.
 */
import type { Booking, CarPark, Closure, Grant, IsoDate, LedgerLine, Release, SpacePool } from '../types.js';
import { activeOn, isPermit } from '../engine/common.js';
import { holdsCars } from '../engine/spaces.js';

export interface CarParkRevenueRow {
  carParkId: string;
  name: string;
  siteId: string;
  /** Car spaces (pool vehicle, motorbike and bike spaces left out). */
  spaces: number;
  /** Permits held on the last day counted. */
  permits: number;
  /** CHF over the months counted; credits negative. */
  permitFeesChf: number;
  dayParkingChf: number;
  visitorChf: number;
  releaseCreditsChf: number;
  /** Of the release credits, those for days nobody rebooked (negative). */
  releaseCreditsEmptyChf: number;
  closureCreditsChf: number;
  /** Fees and charges less credits. */
  netChf: number;
  /** Net per car space; null without car spaces. */
  perSpaceChf: number | null;
}

export interface CarParkRevenueInput {
  /** Ledger lines of the months counted. */
  lines: LedgerLine[];
  carParks: CarPark[];
  pools: SpacePool[];
  grants: Grant[];
  bookings: Booking[];
  releases: Release[];
  closures?: Closure[] | undefined;
  /** Last day counted (permits held that day). */
  on: IsoDate;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function revenueByCarPark(input: CarParkRevenueInput): CarParkRevenueRow[] {
  const grants = new Map(input.grants.map((g) => [g.id, g]));
  const bookings = new Map(input.bookings.map((b) => [b.id, b]));
  const releases = new Map(input.releases.map((r) => [r.id, r]));
  const closures = new Map((input.closures ?? []).map((c) => [c.id, c]));
  const parkOf = (l: LedgerLine): string | undefined => {
    if (!l.ref) return undefined;
    switch (l.kind) {
      case 'permitFee': return grants.get(l.ref)?.carParkId;
      case 'occasionalFee':
      case 'visitorCharge': return l.carParkId ?? bookings.get(l.ref)?.carParkId;
      case 'releaseCredit': return releases.get(l.ref)?.carParkId;
      case 'closureCredit': return closures.get(l.ref)?.carParkId;
      default: return undefined;
    }
  };
  const zero = () => ({ permitFeesChf: 0, dayParkingChf: 0, visitorChf: 0, releaseCreditsChf: 0, releaseCreditsEmptyChf: 0, closureCreditsChf: 0 });
  const sums = new Map(input.carParks.map((cp) => [cp.id, zero()]));
  for (const l of input.lines) {
    const x = sums.get(parkOf(l) ?? '');
    if (!x) continue;
    if (l.kind === 'permitFee') x.permitFeesChf += l.chf;
    else if (l.kind === 'occasionalFee') x.dayParkingChf += l.chf;
    else if (l.kind === 'visitorCharge') x.visitorChf += l.chf;
    else if (l.kind === 'closureCredit') x.closureCreditsChf += l.chf;
    else if (l.kind === 'releaseCredit') {
      x.releaseCreditsChf += l.chf;
      if (!releases.get(l.ref!)?.rebookedBy) x.releaseCreditsEmptyChf += l.chf;
    }
  }
  return input.carParks.map((cp) => {
    const x = sums.get(cp.id)!;
    const spaces = input.pools.filter((p) => p.carParkId === cp.id && holdsCars(p)).reduce((a, p) => a + p.spaces, 0);
    const net = x.permitFeesChf + x.dayParkingChf + x.visitorChf + x.releaseCreditsChf + x.closureCreditsChf;
    return {
      carParkId: cp.id,
      name: cp.name,
      siteId: cp.siteId,
      spaces,
      permits: input.grants.filter((g) => isPermit(g) && g.carParkId === cp.id && activeOn(g, input.on)).length,
      permitFeesChf: r2(x.permitFeesChf),
      dayParkingChf: r2(x.dayParkingChf),
      visitorChf: r2(x.visitorChf),
      releaseCreditsChf: r2(x.releaseCreditsChf),
      releaseCreditsEmptyChf: r2(x.releaseCreditsEmptyChf),
      closureCreditsChf: r2(x.closureCreditsChf),
      netChf: r2(net),
      perSpaceChf: spaces ? r2(net / spaces) : null,
    };
  });
}
