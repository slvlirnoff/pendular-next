import { describe, expect, it } from 'vitest';
import { ACTIONS_BY_REASON, createFixtureApi, expectedActions, groupsOf, sharedActions, type CalendarView, type CarpoolInvitation, type DecideResult, type HomeView, type Inbox, type MyOffer, type PrepublishCheck, type RequestDetail } from '../src/contract/index.js';
import { INBOX_GROUPS, type Grant, type InboxReason, type ParkingRequest } from '../src/types.js';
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

  it('decide takes task verbs and asks a reason for refusals', async () => {
    const api = createFixtureApi(fx);
    const appeal = fx.seed.requests.find((r) => r.inbox.includes('appeal'))!;
    const noReason = await call<DecideResult>(api, 'POST', '/api/desk/decide', DESK, { requestIds: [appeal.id], decision: 'rejectAppeal' });
    expect(noReason.body.updated).toHaveLength(0);
    expect(noReason.body.rejected[0]!.why).toMatch(/reason/);
    const ok = await call<DecideResult>(api, 'POST', '/api/desk/decide', DESK, { requestIds: [appeal.id], decision: 'upholdAppeal' });
    const r = ok.body.updated[0]!;
    expect(r.appeal?.outcome).toBe('upheld');
    expect(r.inbox).not.toContain('appeal');
    expect(ok.body.done?.[0]?.action).toBe('upholdAppeal');
  });
});

describe('carpool partner routes (T0 item 2)', () => {
  it('lists the invitation for the partner, who can decline', async () => {
    const api = createFixtureApi(fx);
    const req = fx.seed.requests.find((r) => r.offerId === 'carpool' && r.carpool)!;
    const partner = req.carpool!.partners[0]!.employeeId;
    const inv = await call<CarpoolInvitation[]>(api, 'GET', '/api/me/carpool-invitations', as(partner));
    const mine = inv.body.find((i) => i.requestId === req.id)!;
    expect(mine.from.employeeId).toBe(req.employeeId);
    expect(mine.status).toBe(req.carpool!.partners[0]!.confirmed ? 'confirmed' : 'pending');
    const declined = await call<ParkingRequest>(api, 'POST', `/api/me/requests/${req.id}/decline-carpool`, as(partner));
    expect(declined.body.carpool!.partners[0]!.declinedAt).toBeTruthy();
    const after = await call<CarpoolInvitation[]>(api, 'GET', '/api/me/carpool-invitations', as(partner));
    expect(after.body.find((i) => i.requestId === req.id)!.status).toBe('declined');
    expect(after.body.find((i) => i.requestId === req.id)!.requestStatus).toBe('refused');
  });

  it('mock mode: a confirmed crew gets one space at a split price (T3)', async () => {
    const api = createFixtureApi(fx);
    const req = fx.seed.requests.find((r) => r.offerId === 'carpool' && r.carpool && r.status === 'needsCheck')!;
    const partner = req.carpool!.partners[0]!.employeeId;
    const before = await call<CarpoolInvitation[]>(api, 'GET', '/api/me/carpool-invitations', as(partner));
    expect(before.body.find((i) => i.requestId === req.id)!.priceShareChf).toBe(27.5);
    const ok = await call<ParkingRequest>(api, 'POST', `/api/me/requests/${req.id}/confirm-carpool`, as(partner));
    expect(ok.body.status).toBe('granted');
    // Privacy: the partner gets the trimmed view, as from the API.
    expect(ok.body.declared).toEqual({});
    expect(ok.body.proofs).toEqual([]);
    expect(ok.body.plate).toBeUndefined();
    expect(ok.body.history.every((h) => h.by === partner)).toBe(true);
    const grants = await call<Grant[]>(api, 'GET', '/api/me/grants', as(req.employeeId));
    expect(grants.body.find((g) => g.requestId === req.id)!.crewShares!.map((x) => x.priceShareChf)).toEqual([27.5, 27.5]);
    const inv = await call<CarpoolInvitation[]>(api, 'GET', '/api/me/carpool-invitations', as(partner));
    expect(inv.body.find((i) => i.requestId === req.id)).toMatchObject({ status: 'confirmed', requestStatus: 'granted' });
  });
});

describe('pending days (T0 item 3)', () => {
  it('a booked day shows as requested until the daily round', async () => {
    const api = createFixtureApi(fx);
    const ines = fx.employees.personas.couldSwitch;
    await call(api, 'POST', '/api/me/bookings', as(ines), { carParkId: 'lhq-garage', dates: ['2026-12-16'], part: 'full' });
    const cal = await call<CalendarView>(api, 'GET', '/api/me/calendar?month=2026-12', as(ines));
    const day = cal.body.days.find((d) => d.date === '2026-12-16')!;
    // A permit holder's own space wins; otherwise the day is requested.
    if (day.mine.state !== 'mySpace') {
      expect(day.mine.state).toBe('requested');
      expect(day.mine.decidedAt).toMatch(/^2026-12-15T/);
    }
    const nina = fx.employees.personas.cyclist;
    await call(api, 'POST', '/api/me/bookings', as(nina), { carParkId: 'lhq-garage', dates: ['2026-12-10'], part: 'full' });
    const home = await call<HomeView>(api, 'GET', '/api/me/home?from=2026-12-10&days=1', as(nina));
    expect(home.body.days[0]!.holding.kind).toBe('requested');
  });
});

describe('switch start date (T0 item 12)', () => {
  it('a permit holder asking for the PT subsidy gives up the permit the day before the start picked', async () => {
    const api = createFixtureApi(fx);
    const lea = fx.employees.personas.couldSwitch;
    const offers = await call<MyOffer[]>(api, 'GET', '/api/me/offers', as(lea));
    const pt = offers.body.find((o) => o.offer.id === 'pt-subsidy')!;
    if (!pt.givesUp.length) return; // depends on the seeded holdings
    expect(pt.givesUp[0]!.endsOn).toBeTruthy();
    // T4: the start must fall while the permit still runs (her permit ends 31 Dec 2026), else nothing is given up.
    const r = await call<ParkingRequest>(api, 'POST', '/api/me/requests', as(lea), { offerId: 'pt-subsidy', period: { from: '2026-12-15', to: '2027-12-31' }, acknowledgedGivesUp: true });
    expect(r.body.switchFrom?.endsOn).toBe('2026-12-14');
    expect(r.body.acknowledgedGivesUp).toBe(true);
  });
});

describe('pre-publish check (T0 item 11)', () => {
  it('lists open items with links', async () => {
    const api = createFixtureApi(fx);
    const round = fx.seed.rounds.find((r) => r.kind === 'yearly')!;
    const { status, body } = await call<PrepublishCheck>(api, 'GET', `/api/rounds/${round.id}/prepublish`, DESK);
    expect(status).toBe(200);
    expect(body.clear).toBe(body.items.length === 0);
    for (const i of body.items) expect(i.link).toBe(`/requests/${i.requestId}`);
    expect(Object.values(body.counts).reduce((a, n) => a + n, 0)).toBe(body.items.length);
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
    const ap = await call<ParkingRequest>(api, 'POST', `/api/me/requests/${camille.id}/appeal`, as(camille.employeeId), { text: 'shift schedule attached', proofs: [{ kind: 'shiftSchedule', fileName: 'shifts.pdf' }] });
    expect(ap.body.appeal?.proofs).toHaveLength(1);
  });
});
