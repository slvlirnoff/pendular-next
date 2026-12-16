/**
 * The engine on the Demo SA synthetic data (data/demo/): the 2027 yearly round for the Lausanne
 * HQ garage, the daily round for Thursday 10 December, the December ledger and occupancy.
 */
import { describe as group, expect, it } from 'vitest';
import { loadFixtures } from '../../src/node/loadFixtures.js';
import {
  contextFromFixtures,
  diffResults,
  NOTE,
  finalPlacements,
  ledgerForMonth,
  occupancy,
  payrollRows,
  publishRound,
  runDailyRound,
  runTieredRound,
  featuredFree,
  spareFree,
} from '../../src/process.js';
import { LANGS } from '../../src/engine/text.js';
import { gridFor } from '../../src/engine/slots.js';

const f = loadFixtures();
const ctx = contextFromFixtures({ company: f.company, employees: f.employees, commutes: f.commutes, seed: f.seed }, '2026-12-09T10:00:00+01:00');
const yearly = f.seed.rounds.find((r) => r.id === 'round-yearly-2027-lhq')!;
const daily = f.seed.rounds.find((r) => r.id === 'round-daily-2026-12-10')!;
const P = f.employees.personas;

group('Demo SA, yearly round 2027', () => {
  const res = runTieredRound(yearly, f.seed.requests, ctx);
  const finals = finalPlacements(res);

  it('is repeatable', () => {
    expect(JSON.stringify(runTieredRound(yearly, f.seed.requests, ctx))).toBe(JSON.stringify(res));
  });

  it('never attributions more than the capacity plus the tiers’ own pools', () => {
    const own = Object.values(res.ownPools).reduce((a, b) => a + b, 0);
    const spaces = new Set<string>();
    for (const t of res.tiers) for (const p of t.placements) if (p.granted) spaces.add(p.note?.startsWith('crew') ? p.note : p.employeeId);
    expect(spaces.size).toBeLessThanOrEqual(yearly.capacity + own);
    // Demand is above supply: the general pool is used up and some are left waiting. Accessible
    // spaces nobody with reduced mobility took stay free (kept, 10 Dec), so a few may be left.
    const accessible = f.company.pools.find((p) => p.id === 'lhq-garage-yearly')!.features!.find((x) => x.feature === 'accessible')!.spaces;
    expect(spaces.size).toBeGreaterThanOrEqual(yearly.capacity + own - accessible);
    expect(res.assignment!.accessibleOverflow).toEqual([]);
    expect(res.waitlist.length).toBeGreaterThan(0);
  });

  it('places everyone once, attributed or on the waitlist, with a sentence in four languages', () => {
    const granted = res.tiers.flatMap((t) => t.placements.filter((p) => p.granted).map((p) => p.employeeId));
    expect(new Set(granted).size).toBe(granted.length);
    for (const p of res.waitlist) expect(granted).not.toContain(p.employeeId);
    for (const p of finals.values()) for (const l of LANGS) expect(p.sentence[l], `${p.employeeId} ${l}`).toMatch(/\S/);
  });

  it('tells the personas their story', () => {
    expect(finals.get(P.badPt)).toMatchObject({ tierId: 't4-no-pt', granted: true });
    expect(finals.get(P.badPt)!.sentence.en).toMatch(/^Attributed: your PT trip takes \d+ min (?:in and \d+ min home )?vs \d+ by car \(ratio \d\.\d\)\. Tier 3, [^:]+: rank \d+ of \d+\.$/);
    expect(finals.get(P.earlyShift)).toMatchObject({ tierId: 't2-shift', granted: true });
    // Sofia and Léo ask for a carpool space instead of permits (one of the group): not in the round.
    expect(finals.has(P.carpool)).toBe(false);
    expect(finals.has('E-0006')).toBe(false);
    expect(f.seed.requests.some((r) => r.employeeId === P.carpool && r.offerId === 'carpool' && r.inbox.includes('carpoolPartner'))).toBe(true);
    // Léa has a good PT alternative: open tier, below the cut-off (she then takes the PT subsidy).
    expect(finals.get(P.couldSwitch)).toMatchObject({ tierId: null, granted: false, fellFrom: ['t6-open'] });
    expect(finals.get(P.couldSwitch)!.sentence.en).toMatch(/^Tier 5, [^:]+: rank \d+ of \d+; the spaces went to the first \d+\. On the waitlist, place \d+\./);
    // Marco's disability card is not checked yet: open tier, flagged for the desk.
    expect(finals.get(P.reducedMobility)!.note).toContain(NOTE.onceChecked);
  });

  it('attributes everyone who needs a space, then cuts the open tier at mid-rank', () => {
    // Q5 (process flows, 11 Dec): only reduced mobility is granted past capacity; the other need tiers are ranked and cut.
    expect(yearly.policy.tiers.find((t) => t.id === 't1-reduced')!.grantAll).toBe(true);
    for (const id of ['t2-shift', 't4-no-pt', 't5-dependants']) expect(yearly.policy.tiers.find((t) => t.id === id)!.grantAll, id).toBeFalsy();
    const need = res.tiers.filter((t) => t.tierId !== 't6-open');
    for (const t of need) expect(t.granted, t.tierId).toBe(t.candidates);
    const open = res.tiers.find((t) => t.tierId === 't6-open')!;
    expect(open.cutOffRank).toBe(open.granted);
    expect(open.granted).toBeGreaterThan(open.candidates / 3);
    expect(open.granted).toBeLessThan(open.candidates);
    expect(open.placements[open.cutOffRank!]!.sentence.en).toMatch(new RegExp(`^Tier 5, [^:]+: rank ${open.cutOffRank! + 1} of ${open.placements.length}; the spaces went to the first ${open.cutOffRank}\\.$`));
    // The open tier ranks by score: the better your alternatives, the lower you sit.
    const scores = open.placements.map((p) => p.score!.total);
    expect([...scores].sort((x, y) => y - x)).toEqual(scores);
  });

  it('what if: 20 fewer spaces', () => {
    const less = runTieredRound({ ...yearly, capacity: yearly.capacity - 20 }, f.seed.requests, ctx);
    const d = diffResults(res, less);
    // The accessible spaces kept free today are among the 20 lost, so fewer than 20 people lose theirs.
    const granted = (r: typeof res) => r.tiers.reduce((a, t) => a + t.granted, 0);
    const lost = granted(res) - granted(less);
    expect(lost).toBeGreaterThan(10);
    expect(lost).toBeLessThanOrEqual(20);
    expect(d.changed).toHaveLength(lost);
    expect(d.summary.en).toBe(`Changes ${lost} people: 0 now attributed, ${lost} no longer attributed, 0 in another tier or car park.`);
  });

  it('publishes a decision for every request in the round', () => {
    const out = publishRound({ ...yearly, result: res }, f.seed.requests, ctx);
    const status = (s: string) => out.filter((x) => x.request.status === s).length;
    expect(status('granted')).toBe([...finals.values()].filter((p) => p.granted).length);
    expect(status('waitlisted')).toBe(res.waitlist.length);
    expect(out.every((x) => x.request.decision?.sentence.fr)).toBe(true);
    const grants = out.flatMap((x) => x.grants);
    expect(grants.filter((g) => g.kind === 'permit').every((g) => g.carParkId === 'lhq-garage' && g.priceChf === 110 && g.from === '2027-01-01')).toBe(true);
    expect(grants.some((g) => g.employeeId === P.carpool || g.employeeId === 'E-0006')).toBe(false);
  });
});

group('Demo SA, daily round Thursday 10 December', () => {
  const at15 = { ...ctx, now: '2026-12-09T15:00:00+01:00' };
  const res = runDailyRound('2026-12-10', daily, f.seed.requests, at15);

  it('adds the days holders released and nobody rebooked to the round’s capacity', () => {
    const released = f.seed.releases.filter((r) => r.date === '2026-12-10' && r.carParkId === 'lhq-garage' && !r.rebookedBy && !r.undoneAt).length;
    // Plus the yearly and carpool spaces nobody holds that day (K1: unclaimed spaces go to the daily round).
    const spare = spareFree(at15, ['lhq-garage'], '2026-12-10').reduce((a, x) => a + Math.min(...Object.values(x.free)), 0);
    // The occasional pool's own EV and accessible spaces go as featured spaces, not in the ordinary count.
    const own = featuredFree(at15, ['lhq-garage'], '2026-12-10')
      .filter((x) => x.poolId === 'lhq-garage-occasional')
      .reduce((a, x) => a + Math.min(...Object.values(x.free)), 0);
    expect(own).toBeGreaterThan(0);
    expect(res.capacity).toBe(daily.capacity - own + released + spare);
    const granted = res.tiers.reduce((a, t) => a + t.granted, 0);
    expect(granted).toBeGreaterThan(0);
    expect(granted).toBeLessThanOrEqual(res.capacity * 2);
  });
});

group('Demo SA, December ledger and occupancy', () => {
  it('nets a payroll row per employee with a cost centre', () => {
    const lines = ledgerForMonth('2026-12', ctx, f.employees.employees);
    expect(lines.length).toBeGreaterThan(100);
    expect(lines.every((l) => l.costCentre && l.costCentre !== 'unknown')).toBe(true);
    const rows = payrollRows(lines);
    for (const r of rows) expect(r.net).toBeCloseTo(r.permitFee + r.occasionalFee + r.releaseCredit + r.subsidies, 2);
  });

  it('shows the Lausanne HQ garage on the demo day without negative free spaces', () => {
    const cells = occupancy('lhq-garage', '2026-12-09', '2026-12-11', ctx);
    // 7 pools (F1: with the fleet pool; 10 Dec: no reduced-mobility or EV pool), 3 days, each time segment of the garage's slots (T6: early shift, full day, morning, afternoon) and the day.
    const segs = gridFor(ctx, ['lhq-garage']).segs;
    expect(segs).toEqual(['06:00-07:00', '07:00-13:00', '13:00-14:30', '14:30-19:00']);
    expect(cells.length).toBe(7 * 3 * (segs.length + 1));
    for (const full of cells.filter((c) => c.part === 'full')) {
      const parts = cells.filter((c) => c.poolId === full.poolId && c.date === full.date && c.part !== 'full');
      expect(full.free).toBe(Math.min(...parts.map((h) => h.free)));
      // The day holds the figures of one segment, the car park's busiest.
      expect(parts.some((h) => h.granted === full.granted && h.booked === full.booked && h.capacity === full.capacity)).toBe(true);
    }
    // 10 Dec: the yearly pool says how many of its accessible and EV spaces are used.
    const y = cells.find((c) => c.poolId === 'lhq-garage-yearly' && c.date === '2026-12-09' && c.part === 'full')!;
    expect(y.features!.map((x) => [x.feature, x.spaces])).toEqual([
      ['accessible', 6],
      ['ev', 14],
    ]);
    expect(y.features!.find((x) => x.feature === 'accessible')!.used).toBeGreaterThan(0);
    for (const x of y.features!) expect(x.used).toBeLessThanOrEqual(x.spaces);
    for (const date of ['2026-12-09', '2026-12-10', '2026-12-11']) {
      const day = cells.filter((c) => c.date === date && c.part === 'full');
      expect(day.reduce((a, c) => a + c.capacity, 0)).toBe(366); // F1: with the 6 fleet spaces
    }
    expect(cells.every((c) => c.free >= 0 && c.granted + c.booked <= c.capacity + 1)).toBe(true);
    const yearlyAm = cells.find((c) => c.poolId === 'lhq-garage-yearly' && c.date === '2026-12-10' && c.part === '07:00-13:00')!;
    expect(yearlyAm.released).toBeGreaterThan(0);
  });
});

group('Demo SA, occupancy by use (option A, 10 Dec)', () => {
  const pools = f.company.pools.filter((p) => p.carParkId === 'lhq-garage');
  const sum = (u: NonNullable<ReturnType<typeof occupancy>[number]['use']>) => u.held + u.releasedRebooked + u.releasedEmpty + u.booked + u.vehicles + u.free;
  const check = (cells: ReturnType<typeof occupancy>) => {
    for (const c of cells) {
      const u = c.use!;
      const pool = pools.find((p) => p.id === c.poolId)!;
      // Pools keep their size: released spaces do not move to another pool.
      expect(u.size, `${c.poolId} ${c.date} ${c.part}`).toBe(pool.spaces - (c.closed ?? 0));
      expect(sum(u), `${c.poolId} ${c.date} ${c.part}`).toBe(u.size);
      expect(u.lent).toBeLessThanOrEqual(u.booked);
    }
    // The car park's spaces in use are the same whichever way they are counted.
    for (const d of new Set(cells.map((c) => c.date))) {
      const day = cells.filter((c) => c.date === d && c.part === 'full');
      const inUse = day.reduce((a, c) => a + c.use!.held + c.use!.releasedRebooked + c.use!.booked + c.use!.vehicles, 0);
      expect(inUse).toBe(day.reduce((a, c) => a + c.granted + c.booked, 0));
    }
  };

  it('keeps released spaces in the holder’s pool, rebooked or left empty', () => {
    const cells = occupancy('lhq-garage', '2026-12-07', '2026-12-11', ctx);
    check(cells);
    const y = cells.filter((c) => c.poolId === 'lhq-garage-yearly' && c.part === 'full');
    expect(y.some((c) => c.use!.releasedRebooked > 0)).toBe(true);
    expect(y.some((c) => c.use!.releasedEmpty > 0)).toBe(true);
    for (const c of y) expect(c.use!.releasedRebooked + c.use!.releasedEmpty).toBe(c.released);
    // Rebooked released spaces are not counted again as the occasional pool's bookings.
    const o = cells.find((c) => c.poolId === 'lhq-garage-occasional' && c.date === '2026-12-07' && c.part === 'full')!;
    expect(o.use!.booked).toBeLessThan(o.booked);
  });

  it('shows day bookings on spare yearly and carpool spaces as lent, after the daily round', () => {
    const at15 = { ...ctx, now: '2026-12-09T15:00:00+01:00' };
    const daily = f.seed.rounds.find((r) => r.id === 'round-daily-2026-12-10')!;
    const out = publishRound(daily, f.seed.requests, at15);
    const relUpd = new Map(out.flatMap((x) => x.releases ?? []).map((r) => [r.id, r]));
    const after = { ...at15, bookings: [...at15.bookings, ...out.flatMap((x) => x.bookings ?? [])], releases: at15.releases.map((r) => relUpd.get(r.id) ?? r) };
    const cells = occupancy('lhq-garage', '2026-12-10', '2026-12-10', after);
    check(cells);
    const full = (id: string) => cells.find((c) => c.poolId === id && c.part === 'full')!.use!;
    const lent = full('lhq-garage-yearly').lent + full('lhq-garage-carpool').lent;
    expect(lent).toBeGreaterThan(0);
    expect(full('lhq-garage-occasional').lent).toBe(0);
  });
});
