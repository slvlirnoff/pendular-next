/** P4 (M5): inbox tiles, waiting on employees with "remind all", last contact; the quota increase, API and mock alike. */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type CalendarView, type DecideResult, type Inbox, type RemindResult } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { ParkingRequest } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const DANIEL = 'E-0019';
type Call = <T = any>(method: string, path: string, user: string, body?: unknown) => Promise<{ status: number; body: T }>;

async function api(): Promise<{ call: Call; svc: Awaited<ReturnType<typeof openApp>>['service'] }> {
  const p = await openApp(fx);
  const call: Call = async (method, path, user, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { call, svc: p.service };
}

function mock(): { call: Call } {
  const m = createFixtureApi(fx);
  const call: Call = async (method, url, user, body) => {
    const res = await m.handle({ method, url, headers: { 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, body: res.body as any };
  };
  return { call };
}

const occasionalId = fx.company.offers.find((o) => o.type === 'occasional')!.id;

for (const [name, open] of [['API', api], ['mock', mock]] as const) {
  describe(`P4 quota increase (${name})`, () => {
    it('asked, shown to the desk as a quota task, attributed for fewer days; the calendar counts it', async () => {
      const { call } = await open();
      const before = (await call<CalendarView>('GET', '/api/me/calendar?month=2026-12', DANIEL)).body.quotaStatus!;
      expect(before.perMonth).not.toBeNull();
      const cur = before.perMonth!;
      const asked = await call<ParkingRequest>('POST', '/api/me/quota-increase', DANIEL, { offerId: occasionalId, askedPerMonth: cur + 4, period: { from: '2026-12-10', to: '2027-02-28' }, reason: 'Physiotherapy twice a week' });
      expect(asked.status).toBe(200);
      expect(asked.body).toMatchObject({ kind: 'quotaIncrease', status: 'needsCheck', inbox: ['quota'], quotaIncrease: { currentPerMonth: cur, askedPerMonth: cur + 4 } });
      const again = await call('POST', '/api/me/quota-increase', DANIEL, { offerId: occasionalId, askedPerMonth: cur + 2, period: { from: '2026-12-10', to: '2027-01-31' }, reason: 'again' });
      expect(again.status).toBe(409);
      // The person sees it in their requests and on Home like any other request.
      const mine = await call<{ request: ParkingRequest }[]>('GET', '/api/me/requests', DANIEL);
      expect(mine.status).toBe(200);
      expect(JSON.stringify(mine.body)).toContain(asked.body.id);
      expect((await call('GET', '/api/me/home', DANIEL)).status).toBe(200);

      const inbox = (await call<Inbox>('GET', '/api/desk/inbox', DESK)).body;
      const item = inbox.items.find((i) => i.requestId === asked.body.id)!;
      expect(item.expectedActions).toEqual(['grant', 'refuse']);
      expect(item.whyText.key).toBe('inbox.why.quotaIncrease');
      expect(item.groups).toContain('quota');

      const dayByDay = await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [asked.body.id], decision: 'allowOverQuota' });
      expect(dayByDay.body.rejected).toHaveLength(1);
      const tooMany = await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [asked.body.id], decision: 'grant', grantedPerMonth: cur + 9 });
      expect(tooMany.body.rejected).toHaveLength(1);
      const granted = await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [asked.body.id], decision: 'grant', grantedPerMonth: cur + 2 });
      expect(granted.body.updated[0]).toMatchObject({ status: 'granted', inbox: [], quotaIncrease: { grantedPerMonth: cur + 2 } });
      expect(granted.body.done![0]!.text.key).toBe('desk.done.grant.quotaIncrease');

      const after = (await call<CalendarView>('GET', '/api/me/calendar?month=2027-01', DANIEL)).body.quotaStatus!;
      expect(after.perMonth).toBe(cur + 2);
      expect(after.increase).toMatchObject({ perMonth: cur + 2, until: '2027-02-28', requestId: asked.body.id });
      const march = (await call<CalendarView>('GET', '/api/me/calendar?month=2027-03', DANIEL)).body.quotaStatus!;
      expect(march.perMonth).toBe(cur);
      expect(march.increase).toBeUndefined();
    });

    it('refused: the quota stays, the person reads why', async () => {
      const { call } = await open();
      const cur = (await call<CalendarView>('GET', '/api/me/calendar?month=2026-12', DANIEL)).body.quotaStatus!.perMonth!;
      const asked = await call<ParkingRequest>('POST', '/api/me/quota-increase', DANIEL, { offerId: occasionalId, askedPerMonth: cur + 1, period: { from: '2026-12-10', to: '2026-12-31' }, reason: 'Moving house' });
      const noReason = await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [asked.body.id], decision: 'refuse' });
      expect(noReason.body.rejected).toHaveLength(1);
      const res = await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [asked.body.id], decision: 'refuse', reason: 'The garage is full in December' });
      expect(res.body.updated[0]).toMatchObject({ status: 'refused', decision: { reason: 'The garage is full in December' } });
      expect(res.body.updated[0]!.decision!.sentence.en).toContain(`stays at ${cur} days`);
      expect((await call<CalendarView>('GET', '/api/me/calendar?month=2026-12', DANIEL)).body.quotaStatus!.perMonth).toBe(cur);
    });

    it('checks what is asked', async () => {
      const { call } = await open();
      const bad = [
        { offerId: occasionalId, askedPerMonth: 1, period: { from: '2026-12-10', to: '2026-12-31' }, reason: 'x' },
        { offerId: occasionalId, askedPerMonth: 20, period: { from: '2026-12-31', to: '2026-12-10' }, reason: 'x' },
        { offerId: occasionalId, askedPerMonth: 20, period: { from: '2026-12-10', to: '2026-12-31' }, reason: ' ' },
        { askedPerMonth: 20, period: { from: '2026-12-10', to: '2026-12-31' }, reason: 'x' },
      ];
      for (const b of bad) expect((await call('POST', '/api/me/quota-increase', DANIEL, b)).status, JSON.stringify(b)).toBe(400);
    });
  });

  describe(`P4 inbox additions (${name})`, () => {
    it('the seeded call-back (P2) shows in calls to follow up, due this week and as last contact', async () => {
      const { call } = await open();
      const inbox = (await call<Inbox>('GET', '/api/desk/inbox', DESK)).body;
      const c = inbox.followUps!.find((x) => x.employeeId === DANIEL)!;
      expect(c).toBeTruthy();
      expect(inbox.tiles!.followUps.total).toBe(inbox.followUps!.length);
      expect(inbox.due!.some((d) => d.kind === 'followUp' && d.contactId === c.id)).toBe(true);
      const row = inbox.items.find((i) => i.employee.id === DANIEL)!;
      expect(row.lastContact).toBeDefined();
      expect(row.lastContact!.at >= c.at).toBe(true);
    });

    it('a document asked of the person: waiting on them, reminded once a day, last contact on the row', async () => {
      const { call } = await open();
      const inbox0 = (await call<Inbox>('GET', '/api/desk/inbox', DESK)).body;
      expect(inbox0.tiles).toBeDefined();
      expect(inbox0.tiles!.waitingOnEmployees.days).toBe(5);
      const target = inbox0.items.find((i) => i.expectedActions.includes('askDocument') && i.waitingOn !== 'employee')!;
      await call('POST', '/api/desk/decide', DESK, { requestIds: [target.requestId], decision: 'askDocument', document: 'ptReceipt', reason: 'The scan is blurred' });
      const inbox = (await call<Inbox>('GET', '/api/desk/inbox', DESK)).body;
      const w = inbox.waiting!.find((x) => x.requestId === target.requestId)!;
      expect(w).toMatchObject({ days: 0, what: { key: 'inbox.waiting.document', params: { document: 'ptReceipt' } } });
      expect(inbox.tiles!.waitingOnEmployees.total).toBe(inbox.waiting!.length);
      expect(inbox.tiles!.needsYou.total).toBe(inbox.items.filter((i) => i.waitingOn !== 'employee').length);
      const row = inbox.items.find((i) => i.requestId === target.requestId)!;
      expect(row.lastContact).toMatchObject({ channel: 'message', direction: 'out', by: DESK });

      const first = await call<RemindResult>('POST', '/api/desk/remind', DESK, { requestIds: [target.requestId, 'R-NOPE'] });
      expect(first.body.reminded).toEqual([target.requestId]);
      expect(first.body.skipped.map((s) => s.why.key)).toEqual(['inbox.remind.notFound']);
      const owner = inbox.items.find((i) => i.requestId === target.requestId)!.employee.id;
      const news = await call<{ items: { kind: string; requestId?: string }[] }>('GET', '/api/me/notifications', owner);
      expect(news.body.items.some((n) => n.kind === 'reminder' && n.requestId === target.requestId)).toBe(true);
      const second = await call<RemindResult>('POST', '/api/desk/remind', DESK, { requestIds: [target.requestId] });
      expect(second.body.skipped[0]!.why.key).toBe('inbox.remind.tooSoon');
      const after = (await call<Inbox>('GET', '/api/desk/inbox', DESK)).body;
      expect(after.waiting!.find((x) => x.requestId === target.requestId)!.remindedAt).toBeTruthy();
      expect((await call('POST', '/api/desk/remind', 'desk-hr', { requestIds: [target.requestId] })).status).toBe(403);
    });
  });
}
