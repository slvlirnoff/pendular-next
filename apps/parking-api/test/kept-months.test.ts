/**
 * ST10c: values kept per month (Service.monthMemo) are computed again for the months a write touched,
 * and only those. After each write below, every kept month must equal the value computed afresh.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';
import type { Service } from '../src/service.js';
import { parkingUse } from '@pareto/parking/contract';
import { warmUp } from '../src/warm.js';
import { insightsInput, insightsInputAll, parkingUseFor } from '../src/routes/reports.js';
import { insightsView, modalSplit, runFinder, scope3, FINDER_IDS } from '@pareto/parking/insights';
import { buildReportData } from '@pareto/parking/report';

const fresh = <T>(svc: Service, f: () => T): T => {
  const keep = (svc as unknown as { monthMemos: Map<string, unknown> }).monthMemos;
  const saved = new Map(keep);
  keep.clear();
  try {
    return f();
  } finally {
    keep.clear();
    for (const [k, v] of saved) keep.set(k, v);
  }
};

describe('kept months (ST10c)', () => {
  it('a write recomputes the ledger of the months it touched, and the result matches a fresh one', async () => {
    const { service: svc } = await openApp(loadFixtures());
    const year = svc.today().slice(0, 4);
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const all = () => svc.withData(() => months.map((m) => svc.ledger(m)));
    const before = await all();
    // Same arrays when nothing changed.
    expect((await all()).every((l, i) => l === before[i])).toBe(true);

    const check = async (what: string) => {
      const kept = await all();
      const again = await svc.withData(() => fresh(svc, () => months.map((m) => svc.ledger(m))));
      // The order of lines follows the order documents were loaded in (with the store: not the same each time).
      const sorted = (ls: typeof kept) => ls.map((l) => [...l].sort((a, b) => (`${a.kind}|${a.ref}|${a.employeeId}` < `${b.kind}|${b.ref}|${b.employeeId}` ? -1 : 1)));
      expect(sorted(kept), what).toEqual(sorted(again));
      return kept;
    };

    // A booking's status changes in place, then is put again (the routes' pattern).
    // (Read and written in one go, as a route does: with the store, what was read may be dropped in between.)
    const booking = await svc.withData(() => {
      const b = svc.db.range('bookings', `${year}-03-01`, `${year}-03-31`).find((x) => x.status === 'granted' && !x.visitor)!;
      b.status = 'cancelled';
      return svc.db.put('bookings', b);
    });
    svc.db.commit();
    let now = await check('booking cancelled');
    months.forEach((m, i) => {
      if (m !== `${year}-03`) expect(now[i], m).toBe(before[i]);
    });

    // A permit's end moves earlier: the months after the new end change too.
    const was = now;
    await svc.withData(() => {
      const permit = svc.db.all('grants').find((g) => g.kind === 'permit' && g.from <= `${year}-01-31` && (g.endedOn ?? g.to) >= `${year}-12-31` && !!g.priceChf)!;
      permit.endedOn = `${year}-05-15`;
      svc.db.put('grants', permit);
    });
    svc.db.commit();
    now = await check('permit ended');
    expect(now[7]).not.toBe(was[7]);

    // A release removed, a booking removed, a write rolled back.
    const rel = svc.db.all('releases').find((r) => r.date.startsWith(year))!;
    svc.db.remove('releases', rel.id);
    svc.db.commit();
    await check('release removed');
    svc.db.begin();
    await svc.withData(() => {
      const b = svc.db.get('bookings', booking.id)!;
      b.status = 'granted';
      svc.db.put('bookings', b);
    });
    await check('inside a write');
    svc.db.rollback();
    await check('rolled back');
    // A setting the ledger reads (the release credit).
    svc.db.begin();
    svc.db.meta.company.config!.releaseCredit.chf += 1;
    svc.db.touchMeta();
    svc.db.commit();
    await check('release credit');
    // Every write above read its document first: none moved all months.
    expect(svc.db.blindWrites).toBe(0);
  }, 120_000);

  it('parking use from the kept months is the one computed on the whole state, also after a write', async () => {
    const { service: svc } = await openApp(loadFixtures());
    const who = { kind: 'desk', user: svc.db.meta.deskUsers.find((u) => u.role === 'hr') ?? svc.db.meta.deskUsers[0]! } as const;
    const year = svc.today().slice(0, 4);
    const whole = (q: URLSearchParams) =>
      svc.withData(() => {
        const from = q.get('from') ?? `${year}-01-01`;
        const to = q.get('to') ?? `${year}-12-31`;
        return parkingUse({ ctx: svc.ctx(), requests: svc.db.all('requests'), employees: svc.db.all('employees'), homeKm: new Map(svc.db.all('commutes').map((c) => [c.employeeId, c.homeKm])), from, to, today: svc.today(), siteId: q.get('siteId') || undefined, withGrade: who.user.role === 'hr' });
      });
    const kept = (q: URLSearchParams) => svc.withData(() => parkingUseFor(svc, who, q));
    for (const q of [new URLSearchParams(), new URLSearchParams({ from: `${year}-02-10`, to: `${year}-04-20` }), new URLSearchParams({ siteId: svc.db.all('carParks')[0]!.siteId })]) {
      expect(await kept(q), q.toString()).toEqual(await whole(q));
    }
    await svc.withData(() => {
      const b = svc.db.range('bookings', `${year}-03-01`, `${year}-03-31`).find((x) => x.status === 'granted' && !x.visitor)!;
      b.status = 'cancelled';
      svc.db.put('bookings', b);
    });
    svc.db.commit();
    expect(await kept(new URLSearchParams())).toEqual(await whole(new URLSearchParams()));
  }, 120_000);

  it('insights, modal split, scope 3 and the report on the light year input are those on every table', async () => {
    const { service: svc } = await openApp(loadFixtures());
    const y = Number(svc.today().slice(0, 4));
    const full = (year?: number) => {
      const all = insightsInputAll(svc);
      if (year === undefined) return all;
      const last = `${year}-12-31`;
      return { ...all, bookings: all.bookings!.filter((b) => b.date.startsWith(String(year))), releases: all.releases!.filter((r) => r.date.startsWith(String(year))), today: all.today! < last ? all.today : last };
    };
    const sites = svc.db.meta.sites.map((x) => x.id);
    // One read per comparison (with nothing kept in memory, each read loads its months again).
    const same = async (what: string, f: (input: ReturnType<typeof full>) => unknown, year?: number) => {
      const lean = await svc.withData(() => f(insightsInput(svc, year)));
      const whole = await svc.withData(() => f(full(year)));
      expect(lean, what).toEqual(whole);
    };
    for (const site of sites) await same(site, (i) => insightsView(site, i, { withIds: true }));
    for (const id of FINDER_IDS) await same(id, (i) => runFinder(id, i, { withIds: true }));
    for (const year of [y, y - 1]) {
      await same(`split ${year}`, (i) => modalSplit(i), year);
      await same(`scope3 ${year}`, (i) => scope3(i, year), year);
      await same(`report ${year}`, (i) => buildReportData({ insights: i, company: svc.db.meta.company, sites: svc.db.meta.sites, carParks: svc.db.all('carParks'), pools: svc.db.all('pools'), year, today: svc.today(), parking: null }), year);
    }
  }, 300_000);

  it('the warm-up after start leaves nothing for finance, parking use and insights to compute', async () => {
    const { service: svc } = await openApp(loadFixtures());
    const memos = (svc as unknown as { monthMemos: Map<string, unknown> }).monthMemos;
    await warmUp(svc, () => {});
    const n = memos.size;
    expect(n).toBeGreaterThan(30);
    const who = { kind: 'desk' as const, user: svc.db.meta.deskUsers[0]! };
    const year = Number(svc.today().slice(0, 4));
    await svc.withData(() => parkingUseFor(svc, who, new URLSearchParams()));
    await svc.withData(() => insightsInput(svc));
    await svc.withData(() => insightsInput(svc, year));
    await svc.withData(() => Array.from({ length: Number(svc.today().slice(5, 7)) }, (_, i) => svc.ledger(`${year}-${String(i + 1).padStart(2, '0')}`)));
    expect(memos.size).toBe(n);
  }, 120_000);
});
