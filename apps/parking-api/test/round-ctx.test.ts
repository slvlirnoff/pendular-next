/**
 * ST10b: a round run reads the period attributions and the days of its period only (Service.roundCtx).
 * For every round of the demo, the run on that context is the run on the whole state.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { roundEntrants } from '@pareto/parking/contract';
import { openApp } from '../src/app.js';
import { engine } from '../src/domain/engine.js';

describe('round run on the period’s data (ST10b)', () => {
  it('gives the same result as the whole state for every round', async () => {
    const { service: svc } = await openApp(loadFixtures());
    const ids = await svc.withData(() => svc.db.all('rounds').map((r) => r.id));
    let ran = 0;
    for (const id of ids) {
      await svc.withData(() => {
        const round = svc.round(id);
        const { onTime, late } = roundEntrants(round, svc.roundRequests(round));
        const on = round.covers.from;
        const run = (lean: boolean) => {
          const ctx = svc.roundCtx(round, [...onTime, ...late], on, lean);
          return round.kind === 'daily' ? engine.runDailyRound(round.covers.from, round, onTime, ctx) : engine.runTieredRound(round, onTime, ctx);
        };
        const whole = run(false);
        expect({ ...run(true), ranAt: whole.ranAt }, id).toEqual(whole);
        ran++;
      });
    }
    expect(ran).toBeGreaterThan(3);
  }, 300_000);
});
