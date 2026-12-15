/**
 * PR 198 review: a day the desk grants or allows over the quota takes a free space, else it waits on
 * that day's waitlist, and the decision says so (never "granted" for a day that has no space). Both APIs.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type DecideResult, type RequestDetail } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const DANIEL_QUOTA = fx.seed.requests.find((r) => r.inbox.includes('quota'))!;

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

async function closeAll(call: Call, cp: string, day: string) {
  for (const p of fx.company.pools.filter((x) => x.carParkId === cp)) {
    const c = await call('POST', '/api/closures', { carParkId: cp, poolIds: [p.id], spaces: p.spaces, from: day, to: day, reason: { en: 'Works', fr: 'Travaux', de: 'Arbeiten', it: 'Lavori' }, apply: true });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
  }
}

describe.each([
  ['parking API', realApi],
  ['fixture API (mock mode)', mockApi],
])('a full day on the %s', (_n, make) => {
  it('a day allowed over the quota with no free space waits on the waitlist', async () => {
    const call = make();
    const cp = DANIEL_QUOTA.carParkId!;
    const [d1] = DANIEL_QUOTA.dates! as [string];
    await closeAll(call, cp, d1);
    const a = await call<DecideResult>('POST', '/api/desk/decide', { requestIds: [DANIEL_QUOTA.id], decision: 'allowOverQuota', days: DANIEL_QUOTA.dates });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const r = (await call<RequestDetail>('GET', `/api/requests/${DANIEL_QUOTA.id}`)).body.request;
    expect(r.decision?.sentence.en).toContain('On the waitlist');
  });
});

// The fixture API books a day straight into the daily round (no request), so this one is the parking API's.
describe('a full day on the parking API', () => {
  it('a day request the desk attributes on a full day waits on the waitlist, and the decision says so', async () => {
    const call = realApi();
    const day = '2026-12-11';
    await closeAll(call, 'lhq-garage', day);
    const booked = await call<any[]>('POST', '/api/me/bookings', { carParkId: 'lhq-garage', dates: [day], part: 'full' }, 'E-0030');
    expect(booked.status, JSON.stringify(booked.body)).toBe(200);
    const id = booked.body[0]!.requestId as string;
    const d = await call<DecideResult>('POST', '/api/desk/decide', { requestIds: [id], decision: 'grant' });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    const r = (await call<RequestDetail>('GET', `/api/requests/${id}`)).body.request;
    expect(r.status).toBe('waitlisted');
    expect(r.decision?.sentence.en).toContain('On the waitlist');
  });
});
