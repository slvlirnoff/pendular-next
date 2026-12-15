/**
 * T1: every desk verb, run the same way on the parking API and on the fixture API (`?mock=1`),
 * so the desk behaves the same in both.
 */
import { describe, expect, it } from 'vitest';
import { dayList, actionRefusal, createFixtureApi, grantRunsOn, reserveFree, roundWaitlistWithTop, sharedActions, topOfWaitlist, type DecideResult, type Inbox, type RequestDetail } from '@pareto/parking/contract';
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

type Call = <T = any>(method: string, path: string, body?: unknown, as?: string) => Promise<{ status: number; body: T }>;

function realApi(): Call {
  const app = createApp(fx);
  return async (method, path, body, as = DESK) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': as, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx);
  return async (method, path, body, as = DESK) => {
    const res = await api.handle({ method, url: path, headers: { 'X-Demo-User': as, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body } : {}) });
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

  it('a valid proof keeps a round request in the round, and attributes a bike subsidy', async () => {
    const call = make();
    const d = await decide(call, { requestIds: [MARCO_PROOF], decision: 'proofValid' });
    expect(d.done?.[0]?.text.key).toBe('desk.done.proofValid.round');
    const marco = (await request(call, MARCO_PROOF)).request;
    expect(marco.status).toBe('submitted');
    expect(marco.proofs.every((p) => p.ok)).toBe(true);
    expect(marco.roundId).toBe('round-yearly-2027-lhq');

    const n = await decide(call, { requestIds: [NINA_BIKE], decision: 'proofValid', reason: 'CHF 300: plafond vélo' });
    expect(n.done?.[0]?.text.key).toBe('desk.done.proofValid.granted');
    const nina = await request(call, NINA_BIKE);
    expect(nina.request.status).toBe('granted');
    // T-006: the reason reaches the decision the employee reads, once in the history.
    expect(nina.request.decision?.reason).toBe('CHF 300: plafond vélo');
    expect(nina.request.history.filter((h) => h.text === 'CHF 300: plafond vélo')).toHaveLength(1);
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

  it('a passed spot check keeps the PT subsidy (a share of the commute fare, not of the receipt); the person reads the reason', async () => {
    const call = make();
    const before = await request(call, SPOT);
    const proof = before.request.proofs.find((p) => p.kind === 'ptReceipt')!;
    const grantPage = (id: string) => call<{ grant: Grant }>('GET', `/api/grants/${id}`).then((r) => r.body.grant);
    const grant = await grantPage(fx.seed.grants.find((g) => g.requestId === SPOT)!.id);
    const put = await call('PUT', `/api/requests/${SPOT}/proofs/${proof.id}`, { amountChf: 2890, documentDate: '2026-12-06', item: null, coversPeriod: { from: grant.from, to: grant.to } });
    expect(put.status).toBe(200);
    await decide(call, { requestIds: [SPOT], decision: 'receiptOk', reason: 'Abonnement CHF 2890, au moins celui du trajet.' });
    const after = await request(call, SPOT);
    expect(after.request.decision?.reason).toBe('Abonnement CHF 2890, au moins celui du trajet.');
    expect(after.request.decision?.sentence).toEqual(before.request.decision?.sentence);
    const g = await grantPage(grant.id);
    expect(g.subsidyChf).toBe(grant.subsidyChf);
    expect(g.changes ?? []).toEqual(grant.changes ?? []);
  });

  it('an upheld appeal on a space gives a reserve space when one is free', async () => {
    const call = make();
    const before = await request(call, CAMILLE_APPEAL);
    expect(before.task?.appealCapacity?.reserveFree).toBeGreaterThan(0);
    const d = await decide(call, { requestIds: [CAMILLE_APPEAL], decision: 'upholdAppeal', reason: 'Shift starts before the first train' });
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
    // R1: the asked days stay on the request, each with its own state.
    expect(b.updated[0]!.dates).toEqual([d1, ...rest]);
    expect(await inboxIds(call)).not.toContain(DANIEL_QUOTA);
  });

  it('R1 (A5-02): allow 11, refuse 14: 11 stays attributed and on the calendar; a decided day is not decided again', async () => {
    const call = make();
    const t = (await request(call, DANIEL_QUOTA)).task!;
    expect(t.quotaDays!.every((q) => q.state === 'waiting')).toBe(true);
    const [d1, d2] = t.quotaDays!.map((q) => q.date) as [string, string];
    await decide(call, { requestIds: [DANIEL_QUOTA], decision: 'allowOverQuota', days: [d1] });
    const mid = (await request(call, DANIEL_QUOTA)).task!.quotaDays!;
    expect(mid.find((q) => q.date === d1)).toMatchObject({ state: 'allowed', by: DESK });
    expect(mid.find((q) => q.date === d2)!.state).toBe('waiting');
    // The old desk card sent every day ticked: the allowed day is refused by name.
    const both = await decide(call, { requestIds: [DANIEL_QUOTA], decision: 'refuseDays', days: [d1, d2], reason: 'Full that week' });
    expect(both.updated).toHaveLength(0);
    expect(both.rejected[0]!.why).toMatch(new RegExp(`dayDecided: ${d1} is already allowed`));
    // Without days: the waiting ones only.
    const rest = await decide(call, { requestIds: [DANIEL_QUOTA], decision: 'refuseDays', reason: 'Full that week' });
    expect(rest.updated[0]!.status).toBe('granted');
    expect(rest.updated[0]!.decision!.sentence.en).toContain(`Not attributed: ${dayList([d2], "en")}`);
    const end = await call<RequestDetail>('GET', `/api/requests/${DANIEL_QUOTA}`).then((r) => r.body);
    expect(end.request.history.filter((h) => h.action === 'refuseDays').at(-1)!.days).toEqual([d2]);
    const cal = await call<{ days: { date: string; mine: { state: string } }[] }>('GET', `/api/me/calendar?month=${d1.slice(0, 7)}&carParkId=lhq-garage`, undefined, 'E-0019');
    expect(cal.body.days.find((d) => d.date === d1)!.mine.state).toBe('booked');
    expect(cal.body.days.find((d) => d.date === d2)!.mine.state).toBe('none');
  });

  it('fixes an address: the yearly space goes back to its round with its original date (R2, B2-03)', async () => {
    const call = make();
    const before = (await request(call, JONAS_ADDRESS)).request;
    expect((await decide(call, { requestIds: [JONAS_ADDRESS], decision: 'fixAddress' })).rejected).toHaveLength(1);
    const d = await decide(call, { requestIds: [JONAS_ADDRESS], decision: 'fixAddress', location: { lat: 46.5196, lon: 6.6752 }, address: { address: 'Chemin du Blessoney 12', postcode: '1092', town: 'Belmont-sur-Lausanne' } });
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
  it('an attribution ending later is still held (endedOn is its last day)', () => {
    expect(grantRunsOn({ to: '2026-12-31', endedOn: '2026-12-20' }, '2026-12-09')).toBe(true);
    expect(grantRunsOn({ to: '2026-12-31', endedOn: '2026-12-08' }, '2026-12-09')).toBe(false);
    expect(grantRunsOn({ to: '2026-12-31' }, '2026-12-09')).toBe(true);
  });
  it('a crew still waiting on its passengers blocks the attribution', () => {
    const r = { status: 'needsCheck', inbox: ['manualProcess'] } as unknown as ParkingRequest;
    expect(actionRefusal(r, 'grant', {})).toBeNull();
    const waiting = { ...r, inbox: ['carpoolPartner'] } as ParkingRequest;
    expect(actionRefusal(waiting, 'grant', {})).toMatch(/partners/);
  });
  it('offers in bulk only what every picked item has', () => {
    expect(sharedActions([{ expectedActions: ['receiptOk', 'withdraw'] }, { expectedActions: ['proofValid', 'withdraw'] }])).toEqual(['withdraw']);
  });
});

describe.each([
  ['parking API', realApi],
  ['fixture API (mock mode)', mockApi],
])('R1 over the quota on the %s', (_name, make) => {
  it('A5-01: Daniel (8 of 8) asks three more days: all go to the desk as one Quota request', async () => {
    const call = make();
    const before = (await call<{ quota: { perMonth: number; used: number } }>('GET', '/api/me/calendar?month=2026-12&carParkId=lhq-garage', undefined, 'E-0019')).body.quota;
    expect(before.used).toBeGreaterThanOrEqual(before.perMonth);
    const days = ['2026-12-21', '2026-12-22', '2026-12-23'];
    const res = await call<{ status: string; requestId?: string; roundId?: string }[]>('POST', '/api/me/bookings', { carParkId: 'lhq-garage', dates: days, part: 'full' }, 'E-0019');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(3);
    expect(res.body.every((b) => b.status === 'requested' && !b.roundId)).toBe(true);
    const ids = new Set(res.body.map((b) => b.requestId));
    expect(ids.size).toBe(1);
    const t = (await request(call, [...ids][0]!)).task!;
    expect(t.reasons).toContain('quota');
    expect(t.quotaDays!.map((q) => q.date)).toEqual(days);
  });

  it('splits a save: days within what is left go to the round, the rest to the desk', async () => {
    const call = make();
    // Someone with days left: 2 left, asks 3.
    const who = 'E-0005';
    const q = (await call<{ quota: { perMonth: number; used: number } }>('GET', '/api/me/calendar?month=2027-01&carParkId=lhq-garage', undefined, who)).body.quota;
    const left = q.perMonth - q.used;
    const days = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-11', '2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15'].slice(0, left + 1);
    const res = await call<{ status: string; requestId?: string; date: string }[]>('POST', '/api/me/bookings', { carParkId: 'lhq-garage', dates: days, part: 'full' }, who);
    expect(res.status).toBe(200);
    const inbox = await call<Inbox>('GET', '/api/desk/inbox');
    const quotaReqs = inbox.body.items.filter((i) => i.reasons.includes('quota') && res.body.some((b) => b.requestId === i.requestId));
    expect(quotaReqs).toHaveLength(1);
    const t = (await request(call, quotaReqs[0]!.requestId)).task!;
    expect(t.quotaDays!.map((x) => x.date)).toEqual([days.at(-1)]);
  });
});

// C2: what an upheld appeal gives follows the offer (Offer.appeal.onUphold), the same in the API and the mock.
const withUphold = (onUphold: 'grant' | 'reserveSpace' | 'topOfWaitlist' | 'subsidy') => {
  const offerId = fx.seed.requests.find((r) => r.id === CAMILLE_APPEAL)!.offerId;
  // A shallow copy: the fixtures carry functions (hectare loaders) that cannot be cloned; only the offers change.
  return { ...fx, company: { ...fx.company, offers: fx.company.offers.map((o) => (o.id === offerId ? { ...o, appeal: { allowed: true, onUphold } } : o)) } } as typeof fx;
};
const realOf = (f: typeof fx): Call => {
  const app = createApp(f);
  return async (method, path, body, as = DESK) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': as, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
};
const mockOf = (f: typeof fx): Call => {
  const api = createFixtureApi(f);
  return async (method, path, body, as = DESK) => {
    const res = await api.handle({ method, url: path, headers: { 'X-Demo-User': as, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, body: res.body as any };
  };
};

describe.each([
  ['parking API', realOf],
  ['fixture API (mock mode)', mockOf],
])('C2 generic appeals on the %s', (_name, make) => {
  it('topOfWaitlist: first on the waitlist even with reserve spaces free', async () => {
    const call = make(withUphold('topOfWaitlist'));
    expect((await request(call, CAMILLE_APPEAL)).task?.appealCapacity?.reserveFree).toBeGreaterThan(0);
    const d = await decide(call, { requestIds: [CAMILLE_APPEAL], decision: 'upholdAppeal', reason: 'Shift starts before the first train' });
    expect(d.done?.[0]?.text.key).toBe('desk.done.upholdAppeal.waitlistTop');
    const r = (await request(call, CAMILLE_APPEAL)).request;
    expect(r.status).toBe('waitlisted');
    expect(r.placement?.rank).toBe(1);
    expect(r.decision?.sentence.en).toBe('Appeal upheld: you are first on the waitlist.');
    expect(r.appeal?.outcome).toBe('upheld');
  });

  it('attribution: the offer itself is attributed', async () => {
    const call = make(withUphold('grant'));
    const d = await decide(call, { requestIds: [CAMILLE_APPEAL], decision: 'upholdAppeal', reason: 'Shift starts before the first train' });
    expect(d.done?.[0]?.text.key).toBe('desk.done.upholdAppeal.granted');
    const after = await request(call, CAMILLE_APPEAL);
    expect(after.request.status).toBe('granted');
    expect(after.request.decision?.sentence.en).toBe('Attributed on appeal.');
  });

  it('reserveSpace stays the default for a space', async () => {
    const call = make(withUphold('reserveSpace'));
    const d = await decide(call, { requestIds: [CAMILLE_APPEAL], decision: 'upholdAppeal', reason: 'Shift starts before the first train' });
    expect(d.done?.[0]?.text.key).toBe('desk.done.upholdAppeal.reserve');
  });
});

describe('Cyprien 13 Dec: upholding an appeal says why', () => {
  it('is refused without a reason, kept with one', async () => {
    const call = realApi();
    const r = await call('POST', '/api/desk/decide', { requestIds: [CAMILLE_APPEAL], decision: 'upholdAppeal' });
    expect(JSON.stringify(r.body)).toMatch(/needs a reason/);
    const d = await decide(call, { requestIds: [CAMILLE_APPEAL], decision: 'upholdAppeal', reason: 'Shift starts before the first train' });
    expect(d.updated[0]!.history.at(-1)).toMatchObject({ action: 'upholdAppeal', text: 'Shift starts before the first train' });
  });
});
