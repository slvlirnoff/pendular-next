/**
 * T1: every desk verb, run the same way on the parking API and on the fixture API (`?mock=1`),
 * so the desk behaves the same in both.
 */
import { describe, expect, it } from 'vitest';
import { actionRefusal, createFixtureApi, grantRunsOn, reserveFree, roundWaitlistWithTop, sharedActions, topOfWaitlist, type DecideResult, type Inbox, type RequestDetail } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Grant, ParkingRequest, Round, SpacePool } from '@pareto/parking/types';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
// The seeded inbox, found by reason so the tests follow the demo data.
const byReason = (reason: string, emp?: string) => fx.seed.requests.filter((r) => r.inbox.includes(reason as never) && (!emp || r.employeeId === emp)).map((r) => r.id);
const MARCO_PROOF = byReason('proofToCheck', 'E-0003')[0]!; // yearly permit in the 2027 round, disability card to check
const CAMILLE_APPEAL = byReason('appeal', 'E-0004')[0]!; // appeal against a published waitlist decision
const JONAS_ADDRESS = byReason('addressFailed')[0]!;
const SOFIA_CARPOOL = byReason('carpoolPartner', 'E-0005')[0]!;
const NINA_BIKE = byReason('proofToCheck', 'E-0007')[0]!;
const DANIEL_QUOTA = byReason('quota')[0]!;
const [SPOT, SPOT2, SPOT3] = byReason('spotCheck') as [string, string, string];

type Call = <T = any>(method: string, path: string, body?: unknown) => Promise<{ status: number; body: T }>;

function realApi(): Call {
  const app = createApp(fx);
  return async (method, path, body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': DESK }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx);
  return async (method, path, body) => {
    const res = await api.handle({ method, url: path, headers: { 'X-Demo-User': DESK }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, body: res.body as any };
  };
}

const decide = (call: Call, body: Record<string, unknown>) => call<DecideResult>('POST', '/api/desk/decide', body).then((r) => r.body);
const request = (call: Call, id: string) => call<RequestDetail>('GET', `/api/requests/${id}`).then((r) => r.body);
const inboxIds = (call: Call) => call<Inbox>('GET', '/api/desk/inbox').then((r) => r.body.items.map((i) => i.requestId));

describe.each([
  ['parking API', realApi],
  ['fixture API (mock mode)', mockApi],
])('desk verbs on the %s', (_name, make) => {
  it('inbox items have keys, not English, and a standing from the round', async () => {
    const call = make();
    const { body } = await call<Inbox>('GET', '/api/desk/inbox');
    for (const i of body.items) {
      expect(i).not.toHaveProperty('why');
      expect(i).not.toHaveProperty('standing');
      expect(i.standingText.key).toMatch(/^inbox\.standing\./);
    }
    expect(body.items.find((i) => i.requestId === CAMILLE_APPEAL)!.standingText).toMatchObject({ key: 'inbox.standing.waitlist', params: { rank: 4 } });
  });

  it('a valid proof keeps a round request in the round, and grants a bike subsidy', async () => {
    const call = make();
    const d = await decide(call, { requestIds: [MARCO_PROOF], decision: 'proofValid' });
    expect(d.done?.[0]?.text.key).toBe('desk.done.proofValid.round');
    const marco = (await request(call, MARCO_PROOF)).request;
    expect(marco.status).toBe('submitted');
    expect(marco.proofs.every((p) => p.ok)).toBe(true);
    expect(marco.roundId).toBe('round-yearly-2027-lhq');

    const n = await decide(call, { requestIds: [NINA_BIKE], decision: 'proofValid' });
    expect(n.done?.[0]?.text.key).toBe('desk.done.proofValid.granted');
    const nina = await request(call, NINA_BIKE);
    expect(nina.request.status).toBe('granted');
    expect(nina.holdings.some((g) => g.requestId === NINA_BIKE)).toBe(true);
    expect(await inboxIds(call)).not.toContain(NINA_BIKE);
  });

  it('a spot check passes or the subsidy is withdrawn, with a reason', async () => {
    const call = make();
    const ok = await decide(call, { requestIds: [SPOT], decision: 'receiptOk' });
    expect(ok.updated[0]!.status).toBe('granted');
    expect(ok.updated[0]!.inbox).toEqual([]);
    expect(await inboxIds(call)).not.toContain(SPOT);

    const other = SPOT2;
    expect((await decide(call, { requestIds: [other], decision: 'withdraw' })).rejected[0]!.why).toMatch(/reason/);
    const w = await decide(call, { requestIds: [other], decision: 'withdraw', reason: 'The receipt is for another person' });
    expect(w.updated[0]!.status).toBe('refused');
    // A verb for another reason is refused.
    expect((await decide(call, { requestIds: [other], decision: 'receiptOk' })).rejected).toHaveLength(1);
  });

  it('an upheld appeal on a permit gives a reserve space when one is free', async () => {
    const call = make();
    const before = await request(call, CAMILLE_APPEAL);
    expect(before.task?.appealCapacity?.reserveFree).toBeGreaterThan(0);
    const d = await decide(call, { requestIds: [CAMILLE_APPEAL], decision: 'upholdAppeal' });
    expect(d.done?.[0]?.text.key).toBe('desk.done.upholdAppeal.reserve');
    const after = await request(call, CAMILLE_APPEAL);
    expect(after.request.appeal?.outcome).toBe('upheld');
    expect(after.request.status).toBe('granted');
    expect(after.request.inbox).toEqual([]);
  });

  it('a rejected appeal needs a reason and leaves the decision appealed against', async () => {
    const call = make();
    expect((await decide(call, { requestIds: [CAMILLE_APPEAL], decision: 'rejectAppeal' })).rejected).toHaveLength(1);
    const d = await decide(call, { requestIds: [CAMILLE_APPEAL], decision: 'rejectAppeal', reason: 'Your shift is covered by the 05:12 bus' });
    const r = d.updated[0]!;
    expect(r.appeal?.outcome).toBe('rejected');
    // Camille appealed a published waitlist decision: she stays on the waitlist.
    expect(r.status).toBe('waitlisted');
  });

  it('never confirms carpool partners: grant is refused, remind is the task', async () => {
    const call = make();
    expect((await decide(call, { requestIds: [SOFIA_CARPOOL], decision: 'grant' })).rejected[0]!.why).toMatch(/partners/);
    const d = await decide(call, { requestIds: [SOFIA_CARPOOL], decision: 'remindPartner' });
    const r = d.updated[0]!;
    expect(r.carpool!.partners.every((p) => p.confirmed || p.remindedAt)).toBe(true);
    expect(r.carpool!.partners.some((p) => p.confirmed)).toBe(false);
    expect(await inboxIds(call)).toContain(SOFIA_CARPOOL);
    // One reminder per partner every 24 h, whoever sends it (T3).
    expect((await decide(call, { requestIds: [SOFIA_CARPOOL], decision: 'remindPartner' })).rejected[0]!.why).toMatch(/24 hours/);
  });

  it('decides quota days one by one', async () => {
    const call = make();
    const t = (await request(call, DANIEL_QUOTA)).task!;
    expect(t.quotaDays!.length).toBeGreaterThan(1);
    expect(t.quotaDays![0]!.limit).toBeGreaterThan(0);
    const [d1, ...rest] = t.quotaDays!.map((q) => q.date) as [string, ...string[]];
    const a = await decide(call, { requestIds: [DANIEL_QUOTA], decision: 'allowOverQuota', days: [d1] });
    expect(a.done?.[0]?.text.key).toBe('desk.done.allowOverQuota.partly');
    expect(await inboxIds(call)).toContain(DANIEL_QUOTA);
    expect((await decide(call, { requestIds: [DANIEL_QUOTA], decision: 'refuseDays', days: rest })).rejected).toHaveLength(1);
    const b = await decide(call, { requestIds: [DANIEL_QUOTA], decision: 'refuseDays', days: rest, reason: 'Over your quota this month' });
    expect(b.updated[0]!.status).toBe('granted');
    expect(b.updated[0]!.dates).toEqual([d1]);
    expect(await inboxIds(call)).not.toContain(DANIEL_QUOTA);
  });

  it('fixes an address: the yearly permit goes back to its round with its original date (R2, B2-03)', async () => {
    const call = make();
    const before = (await request(call, JONAS_ADDRESS)).request;
    expect((await decide(call, { requestIds: [JONAS_ADDRESS], decision: 'fixAddress' })).rejected).toHaveLength(1);
    const d = await decide(call, { requestIds: [JONAS_ADDRESS], decision: 'fixAddress', location: { lat: 46.5196, lon: 6.6752, label: 'Chemin du Blessoney 12, 1092 Belmont-sur-Lausanne' } });
    expect(d.done?.[0]?.text.key).toBe('desk.done.fixAddress.round');
    const r = await request(call, JONAS_ADDRESS);
    expect(r.employee.home).toMatchObject({ quality: 'exact', address: 'Chemin du Blessoney 12', postcode: '1092', town: 'Belmont-sur-Lausanne' });
    expect(r.request).toMatchObject({ status: 'submitted', inbox: [], roundId: 'round-yearly-2027-lhq', createdAt: before.createdAt });
    expect(r.request.late).toBeFalsy();
    expect(await inboxIds(call)).not.toContain(JONAS_ADDRESS);
  });

  it('bulk refusals need a reason; processed items leave the inbox', async () => {
    const call = make();
    const ids = [SPOT2, SPOT3];
    const no = await decide(call, { requestIds: ids, decision: 'refuse' });
    expect(no.rejected).toHaveLength(2);
    const ok = await decide(call, { requestIds: ids, decision: 'receiptOk' });
    expect(ok.updated).toHaveLength(2);
    const left = await inboxIds(call);
    for (const id of ids) expect(left).not.toContain(id);
  });
});

describe('appeal helpers', () => {
  const pools: SpacePool[] = [{ id: 'cp-reserve', carParkId: 'cp', category: 'reserve', spaces: 1 }];
  const g = (id: string): Grant => ({ id, requestId: id, employeeId: 'E', offerId: 'o', kind: 'permit', carParkId: 'cp', poolId: 'cp-reserve', from: '2026-01-01', to: '2026-12-31' });
  it('counts free reserve spaces', () => {
    expect(reserveFree(pools, [], '2026-12-09', 'cp')).toEqual({ free: 1, poolId: 'cp-reserve' });
    expect(reserveFree(pools, [g('a')], '2026-12-09', 'cp')).toEqual({ free: 0 });
    expect(reserveFree(pools, [{ ...g('a'), endedOn: '2026-06-30' }], '2026-12-09', 'cp').free).toBe(1);
  });
  it('puts an upheld appeal first on the waitlist and moves the others down', () => {
    const w = (id: string, rank: number): ParkingRequest => ({ id, employeeId: id, offerId: 'o', status: 'waitlisted', createdAt: '', roundId: 'R', declared: {}, proofs: [], inbox: [], history: [], placement: { employeeId: id, requestId: id, tierId: null, rank, key: 1, granted: false, sentence: { fr: '' } } }) as unknown as ParkingRequest;
    const me = { ...w('me', 40), status: 'needsCheck' } as ParkingRequest;
    const out = topOfWaitlist(me, [w('a', 1), w('b', 2), me], { fr: 'premier' });
    expect(out.request.placement).toMatchObject({ tierId: null, rank: 1 });
    expect(out.request.status).toBe('waitlisted');
    expect(out.shifted.map((x) => x.placement!.rank)).toEqual([2, 3]);
  });
  it('moves the round waitlist too, so the employee app reads the new order', () => {
    const p = (id: string, rank: number) => ({ employeeId: id, requestId: id, tierId: null, rank, key: 1, granted: false, sentence: { fr: '' } });
    const round = { result: { waitlist: [p('a', 1), p('me', 2), p('b', 3)] } } as unknown as Round;
    const out = roundWaitlistWithTop(round, p('me', 1));
    expect(out.result!.waitlist.map((x) => [x.requestId, x.rank])).toEqual([['me', 1], ['a', 2], ['b', 4]]);
  });
  it('a grant ending later is still held (endedOn is its last day)', () => {
    expect(grantRunsOn({ to: '2026-12-31', endedOn: '2026-12-20' }, '2026-12-09')).toBe(true);
    expect(grantRunsOn({ to: '2026-12-31', endedOn: '2026-12-08' }, '2026-12-09')).toBe(false);
    expect(grantRunsOn({ to: '2026-12-31' }, '2026-12-09')).toBe(true);
  });
  it('a declined partner does not block the grant; one who has not answered does', () => {
    const r = { status: 'needsCheck', inbox: ['manualProcess'], carpool: { partners: [{ employeeId: 'x', confirmed: false, declinedAt: '2026-12-08T10:00:00Z' }, { employeeId: 'y', confirmed: true }] } } as unknown as ParkingRequest;
    expect(actionRefusal(r, 'grant', {})).toBeNull();
    const waiting = { ...r, carpool: { partners: [...r.carpool!.partners, { employeeId: 'z', confirmed: false }] } } as ParkingRequest;
    expect(actionRefusal(waiting, 'grant', {})).toMatch(/partners/);
  });
  it('offers in bulk only what every picked item has', () => {
    expect(sharedActions([{ expectedActions: ['receiptOk', 'withdraw'] }, { expectedActions: ['proofValid', 'withdraw'] }])).toEqual(['withdraw']);
  });
});
