/**
 * W4: start the world on a day before the demo's today. The seed's yearly history (requests,
 * permits, subsidies, rounds) stays; its synthetic daily layer (day bookings, releases, daily
 * rounds, visitor days) from that day on is removed, so the world writes it instead. The people
 * of the demo stories keep theirs (`CAST`), and the world leaves them to people or LLM actors.
 */
import type { Booking, CarPark, IsoDate, Release, Round, SpacePool } from '@pareto/parking';
import type { Tool } from './api.js';
import { at } from './run.js';

/** Personas, sim actors and their partners (contract README, docs/usability/sim/actors). */
export const CAST = new Set(['E-0001', 'E-0002', 'E-0003', 'E-0004', 'E-0005', 'E-0006', 'E-0007', 'E-0019', 'E-0020', 'E-0044']);

export async function startOn(tool: Tool, from: IsoDate, keep = CAST): Promise<{ bookings: number; releases: number; rounds: number }> {
  const db = tool.db;
  let bookings = 0;
  let releases = 0;
  let rounds = 0;
  for (const b of db.all('bookings') as Booking[]) if (b.date >= from && !keep.has(b.employeeId)) (db.remove('bookings', b.id), bookings++);
  for (const r of db.all('releases') as Release[]) if (r.date >= from && !keep.has(r.employeeId)) (db.remove('releases', r.id), releases++);
  for (const r of db.all('rounds') as Round[]) if (r.kind === 'daily' && r.covers.from >= from) (db.remove('rounds', r.id), rounds++);
  await tool.clock(at(from, '06:00'));
  return { bookings, releases, rounds };
}

/** Set a pool's size the way the desk does (Car parks screen, PUT /api/carparks/:id). */
export async function setPool(tool: Tool, poolId: string, spaces: number): Promise<void> {
  const pool = tool.db.get('pools', poolId) as SpacePool | undefined;
  if (!pool) throw new Error(`no pool ${poolId}`);
  const cp = tool.db.get('carParks', pool.carParkId) as CarPark;
  const pools = (tool.db.all('pools') as SpacePool[]).filter((p) => p.carParkId === cp.id).map(({ id: _id, carParkId: _cp, ...p }) => (p.category === pool.category ? { ...p, spaces, ...(p.features ? { features: p.features.map((f) => ({ ...f, spaces: Math.min(spaces, Math.round((f.spaces * spaces) / Math.max(1, pool.spaces))) })) } : {}) } : p));
  const delta = spaces - pool.spaces;
  const r = await tool.call('PUT', `/api/carparks/${cp.id}`, 'desk-mobility', { ...cp, totalSpaces: (cp.totalSpaces ?? 0) + delta, pools });
  if (r.status !== 200) throw new Error(`pool ${poolId}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
}
