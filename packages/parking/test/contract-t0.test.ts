import { describe, expect, it } from 'vitest';
import { ACTIONS_BY_REASON, createFixtureApi, expectedActions, groupsOf, sharedActions, type Inbox, type RequestDetail } from '../src/contract/index.js';
import { INBOX_GROUPS, type InboxReason, type ParkingRequest } from '../src/types.js';
import { loadFixtures } from '../src/node/loadFixtures.js';

const fx = loadFixtures();
const DESK = { 'X-Demo-User': 'desk-mobility' };
const as = (id: string) => ({ 'X-Demo-User': id });

async function call<T>(api: ReturnType<typeof createFixtureApi>, method: string, url: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; body: T }> {
  const r = await api.handle({ method, url, headers, body });
  return { status: r.status, body: r.body as T };
}

describe('desk tasks (T0 item 1)', () => {
  it('gives every reason its own actions and a filter group', () => {
    const reasons = Object.keys(ACTIONS_BY_REASON) as InboxReason[];
    for (const r of reasons) {
      expect(ACTIONS_BY_REASON[r].length).toBeGreaterThan(0);
      expect(groupsOf([r]).length).toBe(1);
    }
    expect(new Set(Object.values(INBOX_GROUPS).flat())).toEqual(new Set(reasons));
    expect(expectedActions(['appeal'])).toEqual(['upholdAppeal', 'rejectAppeal']);
    expect(expectedActions(['carpoolPartner'])).toEqual(['remindPartner']);
    expect(expectedActions(['carpoolPartner'])).not.toContain('grant');
    expect(sharedActions([{ expectedActions: expectedActions(['proofToCheck']) }, { expectedActions: expectedActions(['spotCheck']) }])).toEqual(['askDocument']);
  });

  it('the inbox carries actions, checklist, asked summary, keys and group counts', async () => {
    const api = createFixtureApi(fx);
    const { body } = await call<Inbox>(api, 'GET', '/api/desk/inbox', DESK);
    for (const i of body.items) {
      expect(i.expectedActions).toEqual(expectedActions(i.reasons));
      expect(i.whatToCheck.length).toBeGreaterThan(0);
      expect(i.whyText.key).toMatch(/^inbox\.why\./);
      expect(i.standingText.key).toMatch(/^inbox\.standing\./);
      expect(i.asked.offerType).toBeTruthy();
    }
    const total = Object.values(body.groups).reduce((a, n) => a + n, 0);
    expect(total).toBeGreaterThanOrEqual(body.items.length);
    const appeal = body.items.find((i) => i.reasons.includes('appeal'))!;
    const detail = await call<RequestDetail>(api, 'GET', `/api/requests/${appeal.requestId}`, DESK);
    expect(detail.body.task?.expectedActions).toEqual(['upholdAppeal', 'rejectAppeal']);
    expect(detail.body.task?.appealCapacity).toBeDefined();
  });

});

describe('proofs and appeals (T0 item 10)', () => {
  it('keeps uploaded files and amounts on request and appeal proofs', async () => {
    const api = createFixtureApi(fx);
    const nina = fx.employees.personas.cyclist;
    const f = await call<{ fileId: string; fileUrl: string }>(api, 'POST', '/api/files', as(nina), { fileName: 'invoice.pdf', mimeType: 'application/pdf', dataBase64: 'JVBERi0xLjQK' });
    // Mock mode has no server: the file comes back as a data: URL the viewer opens directly.
    expect(f.body.fileUrl).toBe('data:application/pdf;base64,JVBERi0xLjQK');
    const bad = await call(api, 'POST', '/api/files', as(nina), { fileName: 'x.exe', mimeType: 'application/x-msdownload', dataBase64: 'AA==' });
    expect(bad.status).toBe(415);
    const r = await call<ParkingRequest>(api, 'POST', '/api/me/requests', as(nina), { offerId: 'bike-subsidy', proofs: [{ kind: 'bikeInvoice', fileName: 'invoice.pdf', fileId: f.body.fileId, amountChf: 3200, documentDate: '2026-11-28', item: 'ebike' }] });
    expect(r.body.proofs[0]).toMatchObject({ fileId: f.body.fileId, amountChf: 3200, item: 'ebike' });
    // Someone else's upload is refused, as in the API; HR cannot type the facts.
    const stolen = await call(api, 'POST', '/api/me/requests', as(fx.employees.personas.badPt), { offerId: 'bike-subsidy', proofs: [{ kind: 'bikeInvoice', fileName: 'x.pdf', fileId: f.body.fileId }] });
    expect(stolen.status).toBe(400);
    const pid = r.body.proofs[0]!.id;
    expect((await call(api, 'PUT', `/api/requests/${r.body.id}/proofs/${pid}`, { 'X-Demo-User': 'desk-hr' }, { amountChf: 1 })).status).toBe(403);
    expect((await call(api, 'PUT', `/api/requests/${r.body.id}/proofs/${pid}`, as(nina), { amountChf: 1 })).status).toBe(403);
    expect((await call(api, 'PUT', `/api/requests/${r.body.id}/proofs/${pid}`, { 'X-Demo-User': 'desk-mobility' }, { amountChf: 1 })).status).toBe(200);
    const camille = fx.seed.requests.find((x) => x.inbox.includes('appeal'))!;
    // Q3 (process flows): appeals close 14 days after the decision; the seed's decision is from Nov 2025, so the clock goes back to then.
    await call(api, 'POST', '/api/demo/clock', { 'X-Demo-User': 'desk-mobility' }, { now: '2025-11-20T10:00:00+01:00' });
    const ap = await call<ParkingRequest>(api, 'POST', `/api/me/requests/${camille.id}/appeal`, as(camille.employeeId), { text: 'shift schedule attached', proofs: [{ kind: 'shiftSchedule', fileName: 'shifts.pdf' }] });
    expect(ap.body.appeal?.proofs).toHaveLength(1);
  });
});
