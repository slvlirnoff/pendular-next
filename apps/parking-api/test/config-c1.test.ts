/** C1: the API and mock mode read one company configuration; a value changed there changes the answers of both. */
import { describe, expect, it } from 'vitest';
import { companyConfigOf } from '@pareto/parking';
import { createFixtureApi } from '@pareto/parking/contract';
import type { CalendarDay } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Fixtures } from '@pareto/parking/fixtures';
import { openApp } from '../src/app.js';

const fx = loadFixtures();

/** The demo with its configuration changed. */
function withConfig(change: (c: ReturnType<typeof companyConfigOf>) => ReturnType<typeof companyConfigOf>): Fixtures {
  const config = change(companyConfigOf(fx.company.company));
  return { ...fx, company: { ...fx.company, company: { ...fx.company.company, config } } };
}

async function both(f: Fixtures) {
  const p = await openApp(f);
  const mock = createFixtureApi(f);
  const call = async <T = any>(path: string, user: string): Promise<[T, T]> => {
    const res = await p.app.request(path, { headers: { 'X-Demo-User': user } });
    const m = await mock.handle({ method: 'GET', url: path, headers: { 'X-Demo-User': user } });
    return [(await res.json()) as T, m.body as T];
  };
  return { svc: p.service, call };
}

describe('C1: one company configuration', () => {
  it('answers the stored configuration, the same in mock mode', async () => {
    const { call } = await both(fx);
    const [api, mock] = await call<{ source: string; config: { holidayCalendar: { canton: string } } }>('/api/company/config', 'desk-mobility');
    expect(api.source).toBe('company');
    expect(api.config.holidayCalendar.canton).toBe('VD');
    expect(mock).toEqual(api);
  });

  it('a company closing day closes the day for booking, API and mock alike', async () => {
    const day = (cs: CalendarDay[], d: string) => cs.find((x) => x.date === d)!.book.state;
    const plain = await both(fx);
    const [a0, m0] = await plain.call<{ days: CalendarDay[] }>('/api/me/calendar?month=2026-12', 'E-0019');
    expect(day(a0.days, '2026-12-28')).not.toBe('closed');
    expect(day(m0.days, '2026-12-28')).not.toBe('closed');
    // Vaud's Christmas is closed in both.
    expect(day(a0.days, '2026-12-25')).toBe('closed');
    expect(day(m0.days, '2026-12-25')).toBe('closed');
    const closed = await both(withConfig((c) => ({ ...c, holidayCalendar: { ...c.holidayCalendar, closingDays: ['2026-12-28'] } })));
    const [a1, m1] = await closed.call<{ days: CalendarDay[] }>('/api/me/calendar?month=2026-12', 'E-0019');
    expect(day(a1.days, '2026-12-28')).toBe('closed');
    expect(day(m1.days, '2026-12-28')).toBe('closed');
  });

  it('the release credit shown on the calendar follows the configuration', async () => {
    const { call } = await both(withConfig((c) => ({ ...c, releaseCredit: { chf: 6, onlyWhenRebooked: true } })));
    const [api, mock] = await call<{ releaseCredit: { chf: number; onlyWhenRebooked: boolean } }>('/api/me/calendar?month=2026-12', 'E-0001');
    expect(api.releaseCredit).toEqual({ chf: 6, onlyWhenRebooked: true });
    expect(mock.releaseCredit).toEqual(api.releaseCredit);
  });

  it('the daily round runs at its policy\'s time, else the company value', async () => {
    // 10 Dec: the daily policy holds the time; a policy without one runs at the company value.
    const noTime = withConfig((c) => ({ ...c, dailyRoundAt: '14:00' }));
    const f: Fixtures = { ...noTime, company: { ...noTime.company, roundPolicies: noTime.company.roundPolicies.map(({ runsAt: _t, ...p }) => p) } };
    const { svc } = await both(f);
    // A new daily round (the seeded one for tomorrow keeps the time it was made with).
    const round = svc.dailyRound('2026-12-15', svc.carParkFor('lausanne-hq'));
    expect(round.runsAt).toBe('2026-12-14T14:00:00+01:00');
    expect(svc.db.all('offers').find((o) => o.type === 'occasional')!.calendar.runsAt).toBe('14:00');
    const timed: Fixtures = { ...fx, company: { ...fx.company, roundPolicies: fx.company.roundPolicies.map((p) => (p.kind === 'daily' ? { ...p, runsAt: '13:30' } : p)) } };
    const s2 = (await both(timed)).svc;
    expect(s2.dailyRound('2026-12-15', s2.carParkFor('lausanne-hq')).runsAt).toBe('2026-12-14T13:30:00+01:00');
    expect(s2.db.all('offers').find((o) => o.type === 'occasional')!.calendar.runsAt).toBe('13:30');
  });
});

describe('C1: HR mapping read by the employee upload', () => {
  it('maps a column the configuration names, before guessing', async () => {
    const f = withConfig((c) => ({ ...c, hrFields: { ...c.hrFields, department: { source: 'upload', column: 'Org unit' } } }));
    const p = await openApp(f);
    const csv = 'id,site,address,town,Org unit\nE-9001,lausanne-hq,Rue 1,Lausanne,Finance';
    const res = await p.app.request('/api/employees/upload', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Demo-User': 'desk-mobility' }, body: JSON.stringify({ csv, dryRun: true }) });
    const body = (await res.json()) as { mapping: Record<string, string> };
    expect(body.mapping['Org unit']).toBe('department');
  });
});
