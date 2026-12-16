/**
 * B8 (run 4 D-08): day asks still waiting for their round, per date, for the occupancy grid. Without
 * them a day reads "0/51" while a hundred asks wait for the 15:00 round. API and mock use this.
 */
import type { IsoDate, ParkingRequest } from '../types.js';

export interface DayAsks {
  date: IsoDate;
  /** Open day asks for this car park on that date (submitted, not decided yet). */
  n: number;
}

export function dayAsksOf(requests: readonly ParkingRequest[], carParkId: string, from: IsoDate, to: IsoDate): DayAsks[] {
  const byDay = new Map<IsoDate, number>();
  for (const r of requests) {
    if (r.carParkId !== carParkId || !r.dates?.length || (r.status !== 'submitted' && r.status !== 'needsCheck')) continue;
    for (const d of r.dates) if (d >= from && d <= to) byDay.set(d, (byDay.get(d) ?? 0) + 1);
  }
  return [...byDay].sort(([a], [b]) => a.localeCompare(b)).map(([date, n]) => ({ date, n }));
}
