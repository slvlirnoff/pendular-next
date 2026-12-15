/** P3: grant terms (decide with terms and preview) and grant actions, in the API and in mock mode (same answers). */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type DecideResult, type GateList, type GrantActionResult, type GrantDetail, type MessageThread } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Grant, ParkingRequest, RequestMessage } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const INES = 'E-0001';
const LEA = 'E-0002';
const MARCO_2027 = 'R-00609';
const RENENS_GRANT = fx.seed.grants.find((g) => g.carParkId === 'renens-lot' && g.kind === 'permit' && g.from <= '2026-12-14' && g.to >= '2026-12-31')!.id;

type Call = <T = any>(method: string, path: string, user: string, body?: unknown) => Promise<{ status: number; body: T }>;

async function real(): Promise<Call> {
  const p = await openApp(fx);
  return async (method, path, user, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}

async function mock(): Promise<Call> {
  const m = createFixtureApi(fx);
  return async (method, path, user, body) => {
    const res = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, body });
    return { status: res.status, body: res.body as any };
  };
}

const TERMS = {
  carParkId: 'lhq-garage',
  from: '2027-01-04',
  to: '2027-06-30',
  reviewOn: '2027-05-03',
  condition: { document: 'disabilityCard', text: 'disability card valid in 2027', by: '2026-12-18', ifMissing: 'remindThenEnd', endOn: '2027-01-15' },
} as const;

const gate = async (call: Call, date: string, cp = 'lhq-garage') => (await call<GateList>('GET', `/api/occupancy/gate?carParkId=${cp}&date=${date}`, DESK)).body.rows;

for (const [name, open] of [['API', real], ['mock', mock]] as const) {
  describe(`P3 attribution terms and actions (${name})`, () => {
    it('previews an attribution with terms without saving, then attributes with them and asks for the document', async () => {
      const call = await open();
      const pre = await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [MARCO_2027], decision: 'grant', terms: TERMS, preview: true });
      expect(pre.status).toBe(200);
      expect(pre.body.rejected).toEqual([]);
      const p = pre.body.preview![0]!;
      expect(p).toMatchObject({ requestId: MARCO_2027, carParkId: 'lhq-garage', priceChf: 110 });
      expect(p.sentence.en).toContain('Lausanne HQ garage');
      // Sites (10 Dec): never a car park of the other site.
      const other = await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [MARCO_2027], decision: 'grant', terms: { ...TERMS, carParkId: 'renens-lot' }, preview: true });
      expect(other.body.rejected.map((x) => x.requestId)).toEqual([MARCO_2027]);
      expect(p.sentence.en).toContain('Please send disability card valid in 2027 by');
      expect(p.effects.map((e) => e.key)).toEqual(expect.arrayContaining(['grant.effect.priceOf', 'grant.effect.until', 'grant.effect.review', 'grant.effect.condition', 'grant.effect.conditionEnd']));
      // Nothing saved.
      expect((await call<{ request: ParkingRequest }>('GET', `/api/requests/${MARCO_2027}`, DESK)).body.request.status).toBe('needsCheck');

      const res = await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [MARCO_2027], decision: 'grant', terms: TERMS });
      expect(res.body.rejected).toEqual([]);
      const r = res.body.updated[0]!;
      expect(r.status).toBe('granted');
      expect(r.decision!.sentence).toEqual(p.sentence);
      const grants = (await call<Grant[]>('GET', '/api/me/grants', 'E-0003')).body.filter((g) => g.requestId === MARCO_2027);
      expect(grants).toHaveLength(1);
      expect(grants[0]).toMatchObject({ carParkId: 'lhq-garage', poolId: 'lhq-garage-yearly', features: ['accessible'], from: '2027-01-04', to: '2027-06-30', reviewOn: '2027-05-03', priceChf: 110, condition: { document: 'disabilityCard', by: '2026-12-18', ifMissing: 'remindThenEnd', endOn: '2027-01-15' } });
      expect(grants[0]!.condition!.messageId).toBeTruthy();
      expect(grants[0]!.changes![0]!.by).toBe('desk'); // T14: the employee never sees which desk user
      const thread = await call<MessageThread>('GET', `/api/requests/${MARCO_2027}/messages`, 'E-0003');
      expect(thread.body.messages.at(-1)).toMatchObject({ kind: 'askDocument', document: 'disabilityCard' });
      expect(thread.body.waitingOn).toBe('employee');
    });

    it('refuses terms that do not hold', async () => {
      const call = await open();
      const bad = await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [MARCO_2027], decision: 'grant', terms: { to: '2026-01-01' } });
      expect(bad.body.rejected[0]!.why).toMatch(/before/);
      const other = await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [MARCO_2027], decision: 'refuse', reason: 'x', terms: TERMS });
      expect(other.body.rejected[0]!.why).toMatch(/grant or upholdAppeal/);
    });

    it('lists the actions of a running space and ends it early: prorated, dry run first', async () => {
      const call = await open();
      const d = await call<GrantDetail>('GET', '/api/grants/G-00001', DESK);
      expect(d.body.employee.id).toBe(INES);
      expect(d.body.actions).toEqual(['changeVehicle', 'move', 'suspend', 'end', 'review', 'terms']);
      expect((await call('GET', '/api/grants/G-00001', INES)).status).toBe(403);

      const dry = await call<GrantActionResult>('POST', '/api/grants/G-00001/actions', DESK, { action: 'end', lastDay: '2026-12-15', reason: 'leaves the region', dryRun: true });
      expect(dry.status).toBe(200);
      expect(dry.body.dryRun).toBe(true);
      expect(dry.body.effects[0]).toMatchObject({ key: 'grant.effect.prorated', params: { days: 15, of: 31 } });
      expect((await call<GrantDetail>('GET', '/api/grants/G-00001', DESK)).body.grant.endedOn).toBeUndefined();

      const done = await call<GrantActionResult>('POST', '/api/grants/G-00001/actions', DESK, { action: 'end', lastDay: '2026-12-15', reason: 'leaves the region' });
      expect(done.body.grant.endedOn).toBe('2026-12-15');
      expect(done.body.sentence.en).toMatch(/^Ends on .*15 Dec \(leaves the region\)\.$/);
      expect((await gate(call, '2026-12-16')).some((x) => x.employeeId === INES)).toBe(false);
      expect((await gate(call, '2026-12-15')).some((x) => x.employeeId === INES)).toBe(true);

      const late = await call('POST', '/api/grants/G-00001/actions', DESK, { action: 'end', lastDay: '2027-02-01', reason: 'x' });
      expect(late.status).toBe(400);
    });

    it('a new vehicle shows at the gate from its date; a suspension takes the person off the gate list', async () => {
      const call = await open();
      const v = await call<GrantActionResult>('POST', '/api/grants/G-00001/actions', DESK, { action: 'changeVehicle', plate: 'vd 999 111', from: '2026-12-11' });
      expect(v.body.grant.plate).toBe('VD 999 111');
      expect((await gate(call, '2026-12-10')).find((x) => x.employeeId === INES)!.plate).not.toBe('VD 999 111');
      expect((await gate(call, '2026-12-11')).find((x) => x.employeeId === INES)!.plate).toBe('VD 999 111');

      const s = await call<GrantActionResult>('POST', '/api/grants/G-00002/actions', DESK, { action: 'suspend', from: '2026-12-14', to: '2026-12-31', reason: 'parental leave' });
      expect(s.status).toBe(200);
      expect(s.body.effects.map((e) => e.key)).toEqual(['grant.effect.noFee', 'grant.effect.occasional']);
      expect((await gate(call, '2026-12-14')).some((x) => x.employeeId === LEA)).toBe(false);
      // P5: Léa hears of it, in the desk's words, with no desk user's name.
      const news = (await call<{ items: { kind: string; body: Record<string, string> }[] }>('GET', '/api/me/notifications', LEA)).body.items.find((n) => n.kind === 'grantChange');
      expect(news?.body.en).toMatch(/^Suspended .* \(parental leave\)\.$/);
      expect((await gate(call, '2026-12-11')).some((x) => x.employeeId === LEA)).toBe(true);
      const again = await call('POST', '/api/grants/G-00002/actions', DESK, { action: 'suspend', from: '2026-12-20', to: '2026-12-22', reason: 'x' });
      expect(again.status).toBe(400);
      const back = await call<GrantActionResult>('POST', '/api/grants/G-00002/actions', DESK, { action: 'resume', from: '2026-12-21' });
      expect(back.body.grant.suspensions).toEqual([expect.objectContaining({ from: '2026-12-14', to: '2026-12-20' })]);
    });

    it('moves a running space: it ends the day before and a new attribution runs at the new car park and price', async () => {
      const call = await open();
      // A Renens holder, from the surface lot to P+Rail Renens (same site, another price).
      const m = await call<GrantActionResult>('POST', `/api/grants/${RENENS_GRANT}/actions`, DESK, { action: 'move', carParkId: 'prail-renens', from: '2026-12-14' });
      expect(m.status).toBe(200);
      expect(m.body.grant).toMatchObject({ id: `${RENENS_GRANT}-m1`, carParkId: 'prail-renens', poolId: 'prail-renens-yearly', from: '2026-12-14', priceChf: 95 });
      expect(m.body.effects[0]).toMatchObject({ key: 'grant.effect.priceChange', params: { beforeChf: 80, afterChf: 95 } });
      const old = (await call<GrantDetail>('GET', `/api/grants/${RENENS_GRANT}`, DESK)).body.grant;
      expect(old.endedOn).toBe('2026-12-13');
      expect((await gate(call, '2026-12-14', 'prail-renens')).some((x) => x.employeeId === old.employeeId)).toBe(true);
      expect((await gate(call, '2026-12-14', 'renens-lot')).some((x) => x.employeeId === old.employeeId)).toBe(false);
      // Sites (10 Dec): never to the other site.
      expect((await call('POST', '/api/grants/G-00001/actions', DESK, { action: 'move', carParkId: 'renens-lot', from: '2026-12-14' })).status).toBe(400);
    });

    it('an offered space on an attributed request moves the space when accepted (T18)', async () => {
      const call = await open();
      const g = (await call<GrantDetail>('GET', `/api/grants/${RENENS_GRANT}`, DESK)).body.grant;
      // Sites (10 Dec): a permit is never offered at the other site (days requests may be, R5 review).
      expect((await call('POST', `/api/requests/${g.requestId}/messages`, DESK, { kind: 'offerSpace', body: 'Lausanne instead?', proposal: { carParkId: 'lhq-garage', period: { from: '2026-12-14', to: '2026-12-31' } } })).status).toBe(400);
      const sent = await call<RequestMessage>('POST', `/api/requests/${g.requestId}/messages`, DESK, { kind: 'offerSpace', body: 'P+Rail instead, from Monday?', proposal: { carParkId: 'prail-renens', period: { from: '2026-12-14', to: '2026-12-31' } } });
      expect(sent.status).toBe(200);
      const ans = await call<RequestMessage>('POST', `/api/requests/${g.requestId}/messages/${sent.body.id}/answer`, g.employeeId, { answer: 'accepted' });
      expect(ans.status).toBe(200);
      const mine = (await call<Grant[]>('GET', '/api/me/grants', g.employeeId)).body;
      expect(mine.find((x) => x.id === `${RENENS_GRANT}-m1`)).toMatchObject({ carParkId: 'prail-renens', from: '2026-12-14' });
    });
  });
}
