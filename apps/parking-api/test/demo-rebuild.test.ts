/**
 * Dataset rebuild (Cyprien, 10 Dec): carpool crews with their 2026 history, every past occasional
 * day decided by its daily round (one per car park), a daily round for tomorrow at each site, and
 * permits that fit their pools. What the seed keeps true, plus the API serving it.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const seed = fx.seed;
const TODAY = '2026-12-09';
const TOMORROW = '2026-12-10';
const DAILY_PARKS = ['lhq-garage', 'renens-lot'];
const roundIdOf = (date: string, cp: string) => (cp === 'lhq-garage' ? `round-daily-${date}` : `round-daily-${date}-${cp}`);
const crews = seed.crews ?? [];
const running = crews.filter((c) => c.id !== 'CREW-0001');
const pool = (id: string) => fx.company.pools.find((p) => p.id === id)!;

describe('carpool crews with their history', () => {
  it('four crews run at HQ besides Sofia’s: all year, the 7-seat car, one a passenger left, one in its grace period', () => {
    expect(running).toHaveLength(4);
    expect(running.every((c) => c.siteId === 'lausanne-hq' && c.grantId)).toBe(true);
    const seven = fx.employees.employees.find((e) => e.vehicles?.some((v) => v.seats === 7))!;
    expect(running.find((c) => c.driverId === seven.id)!.passengers.filter((p) => p.state === 'confirmed').length).toBeGreaterThanOrEqual(3);
    expect(running.filter((c) => c.passengers.some((p) => p.state === 'left'))).toHaveLength(2);
    const grace = running.find((c) => c.status === 'grace')!;
    expect(grace.graceUntil).toBe('2026-12-25');
    expect(grace.passengers.every((p) => p.state === 'left')).toBe(true);
  });

  it('the driver holds the carpool space at the carpool rate, passengers ride with no space; a leaver’s attribution ends', () => {
    for (const c of running) {
      const g = seed.grants.find((x) => x.id === c.grantId)!;
      expect(g).toMatchObject({ employeeId: c.driverId, kind: 'carpoolPermit', crewRole: 'driver', poolId: 'lhq-garage-carpool', priceChf: 55, to: '2026-12-31' });
      for (const p of c.passengers) {
        const pg = seed.grants.find((x) => x.id === p.grantId)!;
        expect(pg).toMatchObject({ employeeId: p.employeeId, crewRole: 'passenger', crewId: c.id });
        expect(pg.poolId).toBeUndefined();
        if (p.state === 'left') expect(pg.endedOn).toBe(p.leftOn);
      }
    }
    // Crews hold fewer spaces than the carpool pool has: the rest go to solo drivers day by day.
    const held = seed.grants.filter((g) => g.poolId === 'lhq-garage-carpool' && g.from <= TODAY && (g.endedOn ?? g.to) >= TODAY);
    expect(held.length).toBeLessThan(pool('lhq-garage-carpool').spaces);
  });

  it('running crews renewed for 2027; their members are not in the 2027 space round', () => {
    for (const c of running.filter((x) => x.status === 'active')) {
      expect(seed.grants.some((g) => g.employeeId === c.driverId && g.crewRole === 'driver' && g.from === '2027-01-01')).toBe(true);
      const members = [c.driverId, ...c.passengers.map((p) => p.employeeId)];
      expect(seed.requests.filter((r) => r.roundId === 'round-yearly-2027-lhq' && members.includes(r.employeeId))).toEqual([]);
    }
  });

  it('crew members do not ask for occasional days', () => {
    const members = new Set(running.flatMap((c) => [c.driverId, ...c.passengers.map((p) => p.employeeId)]));
    expect(seed.requests.filter((r) => r.offerId === 'occasional' && members.has(r.employeeId))).toEqual([]);
  });
});

describe('daily rounds decide every occasional day', () => {
  const pastDays = [...new Set(seed.bookings.filter((b) => b.date <= TODAY).map((b) => b.date))].sort();

  it('a published round per working day and car park up to today, an open one for tomorrow at each site', () => {
    for (const date of pastDays) for (const cp of DAILY_PARKS) expect(seed.rounds.find((r) => r.id === roundIdOf(date, cp))?.status, roundIdOf(date, cp)).toBe('published');
    for (const cp of DAILY_PARKS) {
      const r = seed.rounds.find((x) => x.id === roundIdOf(TOMORROW, cp))!;
      expect(r).toMatchObject({ status: 'open', kind: 'daily', carParkIds: [cp] });
      expect(seed.requests.filter((q) => q.roundId === r.id).length).toBeGreaterThan(0);
    }
  });

  it('every attributed occasional booking up to today comes from its round, with the request it decided', () => {
    const reqs = new Map(seed.requests.map((r) => [r.id, r]));
    const occasional = seed.bookings.filter((b) => b.date <= TODAY && b.status === 'granted' && b.roundId?.startsWith('round-daily-'));
    expect(occasional.length).toBeGreaterThan(500);
    for (const b of occasional) {
      expect(b.roundId).toBe(roundIdOf(b.date, b.carParkId));
      expect(reqs.get(b.requestId!)).toMatchObject({ status: 'granted', roundId: b.roundId });
    }
    // Day bookings in the occasional pools with no round are the shift slots and Nina, booked first come after the round.
    const unrounded = seed.bookings.filter((b) => b.date <= TODAY && b.status === 'granted' && b.poolId?.endsWith('-occasional') && !b.roundId);
    expect(unrounded.every((b) => b.carParkId === 'renens-lot')).toBe(true);
  });

  it('HQ asks for more than there is room for: each past round has a waitlist; nobody gets two spaces a day', () => {
    for (const date of pastDays) {
      const id = roundIdOf(date, 'lhq-garage');
      expect(seed.requests.filter((r) => r.roundId === id && r.status === 'waitlisted').length, id).toBeGreaterThan(0);
      const people = seed.bookings.filter((b) => b.date === date && b.status === 'granted' && !b.visitor).map((b) => b.employeeId);
      expect(new Set(people).size, date).toBe(people.length);
    }
  });

  it('solo drivers get the carpool spaces the crews leave free, never more', () => {
    for (const date of pastDays) {
      const held = seed.grants.filter((g) => g.poolId === 'lhq-garage-carpool' && g.from <= date && (g.endedOn ?? g.to) >= date).length;
      const days = seed.bookings.filter((b) => b.date === date && b.poolId === 'lhq-garage-carpool' && b.status === 'granted').length;
      expect(held + days, date).toBeLessThanOrEqual(pool('lhq-garage-carpool').spaces);
    }
  });

  it('the API serves the past rounds and tomorrow’s Renens round', async () => {
    const { app } = await openApp(fx);
    const rounds = (await (await app.request('/api/rounds', { headers: { 'X-Demo-User': 'desk-mobility' } })).json()) as { id: string; status: string; siteId?: string }[];
    expect(rounds.find((r) => r.id === 'round-daily-2026-12-08')).toMatchObject({ status: 'published', siteId: 'lausanne-hq' });
    expect(rounds.find((r) => r.id === roundIdOf(TOMORROW, 'renens-lot'))).toMatchObject({ status: 'open', siteId: 'renens' });
  });
});

describe('2026 spaces fit their pools', () => {
  it('Renens: standard spaces within the standard spaces, the rest on the 2026 waitlist', () => {
    for (const id of ['renens-lot-yearly', 'prail-renens-yearly']) {
      const p = pool(id);
      const held = seed.grants.filter((g) => g.poolId === id && g.from === '2026-01-01');
      expect(held.length, id).toBeLessThanOrEqual(p.spaces);
    }
    const waiting = seed.requests.filter((r) => r.offerId === 'yearly-permit-renens' && r.period?.from === '2026-01-01' && r.status === 'waitlisted');
    expect(waiting.length).toBeGreaterThan(0);
    expect(seed.grants.filter((g) => waiting.some((w) => w.employeeId === g.employeeId) && g.from <= '2026-12-31' && g.kind !== 'carpoolPermit' && g.offerId !== 'bike-subsidy')).toEqual([]);
  });
});
