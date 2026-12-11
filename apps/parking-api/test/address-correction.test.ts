/**
 * AG0-AG5: correcting the address on record (not a move), confirming a home, asking people to
 * confirm theirs, and what a correction may change. Same answers from the parking API and the
 * fixture API (mock mode) where both can answer; the preview's rules and rounds need the engine
 * and the geocoder, so those checks run on the parking API only.
 */
import { describe, expect, it } from 'vitest';
import { correctionChecks, createFixtureApi, type AddressCheckItem, homeToCheck, pinLevel, sameAddressText, type CorrectionPreview, type EmployeeDetail, type FixQueueItem } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { AddressAsk, AddressChangeRequest, HomeAddress, Notification, ParkingRequest } from '@pareto/parking/types';
import { createApp, openApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const CAMILLE = 'E-0004';
const LEA = 'E-0002';
/** No request, a house match on record (Chemin du Brit 2, 1416 Pailly). */
const FREE = 'E-0017';
/** No request, only the town found. */
const TOWN_ONLY = 'E-0037';

type Call = <T = any>(method: string, path: string, body?: unknown, as?: string) => Promise<{ status: number; body: T }>;

function realApi(): Call {
  const app = createApp(fx);
  return async (method, path, body, as = DESK) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Audit-Reason': 'test', 'X-Demo-User': as }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}
function mockApi(): Call {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (method, path, body, as = DESK) => {
    const res = await api.handle({ method, url: path, headers: { 'X-Audit-Reason': 'test', 'X-Demo-User': as }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, body: res.body as any };
  };
}

const homeOf = (id: string) => fx.employees.employees.find((e) => e.id === id)!.home;

describe('pin levels and checks (contract)', () => {
  it('reads a home in one word and says which need a check', () => {
    const base: HomeAddress = { address: 'Rue X 1', postcode: '1000', town: 'Lausanne', location: { lat: 46.5, lon: 6.6 }, quality: 'exact' };
    expect(pinLevel(base)).toBe('house');
    expect(pinLevel({ ...base, quality: 'locality' })).toBe('town');
    expect(pinLevel({ ...base, doubts: ['farFromTown'] })).toBe('doubtful');
    expect(pinLevel({ ...base, quality: 'failed', location: undefined })).toBe('notFound');
    // 11 Dec: an employee's own word is not a check; the desk's is.
    expect(pinLevel({ ...base, quality: 'locality', confirmed: { by: 'employee', at: '2026-12-09T08:00:00Z' } })).toBe('town');
    expect(pinLevel({ ...base, quality: 'locality', confirmed: { by: 'desk', at: '2026-12-09T08:00:00Z' } })).toBe('confirmed');
    expect(homeToCheck(base)).toBe(false);
    expect(homeToCheck({ ...base, quality: 'street' })).toBe(true);
  });
  it('an employee correction waits for the desk only for a reason (Q1)', () => {
    expect(correctionChecks({ resultsChange: false, registerHouse: true, pinMovedM: 120 })).toEqual([]);
    expect(correctionChecks({ resultsChange: true, registerHouse: false, pinMovedM: 900 })).toEqual(['resultsChange', 'notInRegister', 'pinMoved']);
  });
});

describe.each([
  ['parking API', realApi],
  ['fixture API (mock mode)', mockApi],
])('address corrections on the %s', (_name, make) => {
  it('lists homes to check (not house matches), with names', async () => {
    const call = make();
    const q = (await call<FixQueueItem[]>('GET', '/api/geocode/queue')).body;
    expect(q.some((x) => x.employeeId === TOWN_ONLY)).toBe(true);
    expect(q.some((x) => x.employeeId === FREE)).toBe(false);
    expect(q.find((x) => x.employeeId === TOWN_ONLY)!.name).toBeTruthy();
  });

  it('the employee says their home is right: a statement, it stays on the list (11 Dec)', async () => {
    const call = make();
    const h = await call<HomeAddress>('POST', '/api/me/address/confirm', undefined, TOWN_ONLY);
    expect(h.status).toBe(200);
    expect(h.body.confirmed).toBeUndefined();
    const q = (await call<FixQueueItem[]>('GET', '/api/geocode/queue')).body;
    expect(q.some((x) => x.employeeId === TOWN_ONLY)).toBe(true);
  });

  it('Fix my address waits for the desk, with the text only (11 Dec); it is an Address to check', async () => {
    const call = make();
    const was = homeOf(FREE);
    const a = await call<AddressChangeRequest>('POST', '/api/me/address/correct', { address: 'Chemin du Brit 4', postcode: was.postcode, town: was.town, location: { lat: 46.9, lon: 7.4 }, note: 'Number 4, not 2' }, FREE);
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ kind: 'correction', origin: 'employee', status: 'pending', note: 'Number 4, not 2' });
    expect(a.body.needsDesk).toContain('employeeStated');
    expect(a.body.requested.location).not.toEqual({ lat: 46.9, lon: 7.4 });
    expect(a.body.requested.geocoder).not.toBe('employee');
    expect((await call<EmployeeDetail>('GET', `/api/employees/${FREE}`)).body.employee.home).toEqual(was);
    const checks = (await call<AddressCheckItem[]>('GET', '/api/desk/address-checks')).body;
    const item = checks.find((x) => x.employeeId === FREE)!;
    expect(item).toMatchObject({ source: 'employee', stated: { changeId: a.body.id, address: `Chemin du Brit 4, ${was.postcode} ${was.town}`, note: 'Number 4, not 2' } });
    expect(item.dueOn).toBeTruthy();
    // The employee's own app never shows the desk's list.
    expect((await call('GET', '/api/desk/address-checks', undefined, FREE)).status).toBeGreaterThanOrEqual(400);
  });

  it('an appeal may say the address on record is wrong: a statement linked to the appeal (11 Dec)', async () => {
    const call = make();
    // A waitlisted 2027 yearly request of the seed (appealable on both APIs).
    const WHO = 'E-0759';
    const r = { id: 'R-00297' };
    const ap = await call<ParkingRequest>('POST', `/api/me/requests/${r.id}/appeal`, { text: 'My address is wrong', address: { address: 'Grand-Rue 51', postcode: '1530', town: 'Payerne', note: 'Not 15' } }, WHO);
    expect(ap.status, JSON.stringify(ap.body)).toBe(200);
    expect(ap.body.appeal).toBeTruthy();
    const mineChanges = (await call<AddressChangeRequest[]>('GET', '/api/me/address', undefined, WHO)).body;
    expect(mineChanges.find((x) => x.status === 'pending')).toMatchObject({ kind: 'correction', origin: 'appeal', appealOf: r.id });
    const checks = (await call<AddressCheckItem[]>('GET', '/api/desk/address-checks')).body;
    expect(checks.find((x) => x.employeeId === WHO)).toMatchObject({ source: 'appeal', stated: { appealOf: r.id, note: 'Not 15' } });
  });

  it('Ask HR: a question only HR answers, never shown to the employee (11 Dec)', async () => {
    const call = make();
    const q = await call<AddressAsk>('POST', `/api/desk/people/${TOWN_ONLY}/address/ask-hr`, { text: 'Which house number?' });
    expect(q.body).toMatchObject({ to: 'hr', status: 'open', text: 'Which house number?' });
    expect((await call<AddressAsk>('POST', `/api/desk/people/${TOWN_ONLY}/address/ask-hr`, {})).body.id).toBe(q.body.id);
    expect((await call<AddressAsk | null>('GET', '/api/me/address/ask', undefined, TOWN_ONLY)).body).toBeNull();
    const ans = await call<AddressAsk>('POST', `/api/desk/address-asks/${q.body.id}/answer`, { text: 'Rue du Moulin 12' }, 'desk-hr');
    expect(ans.body).toMatchObject({ status: 'answered', answerText: 'Rue du Moulin 12', answeredBy: 'desk-hr' });
    expect((await call('POST', `/api/desk/address-asks/${q.body.id}/answer`, { text: 'again' }, 'desk-hr')).status).toBe(409);
  });

  it('asks people to confirm, once each; the employee sees it and answers by confirming', async () => {
    const call = make();
    expect((await call('POST', '/api/desk/address-asks', { employeeIds: [TOWN_ONLY] }, TOWN_ONLY)).status).toBe(403);
    const asked = await call<AddressAsk[]>('POST', '/api/desk/address-asks', { employeeIds: [TOWN_ONLY, FREE], text: 'Your house number is missing' });
    expect(asked.status).toBe(200);
    expect(asked.body).toHaveLength(2);
    // Five working days from Wed 9 Dec 2026: Wed 16 Dec.
    expect(asked.body[0]).toMatchObject({ status: 'open', dueOn: '2026-12-16', text: 'Your house number is missing' });
    const again = (await call<AddressAsk[]>('POST', '/api/desk/address-asks', { employeeIds: [TOWN_ONLY] })).body;
    expect(again[0]!.id).toBe(asked.body[0]!.id);
    const mine = (await call<AddressAsk | null>('GET', '/api/me/address/ask', undefined, TOWN_ONLY)).body;
    expect(mine?.id).toBe(asked.body[0]!.id);
    const news = (await call<{ items: Notification[] } | Notification[]>('GET', '/api/me/notifications', undefined, TOWN_ONLY)).body;
    const items = Array.isArray(news) ? news : news.items;
    expect(items.some((n) => n.title.en === 'Please check your address')).toBe(true);
    expect((await call('POST', '/api/me/address/confirm', undefined, TOWN_ONLY)).status).toBe(200);
    expect((await call<AddressAsk | null>('GET', '/api/me/address/ask', undefined, TOWN_ONLY)).body).toBeNull();
    const all = (await call<AddressAsk[]>('GET', '/api/desk/address-asks')).body;
    expect(all.find((a) => a.employeeId === TOWN_ONLY)).toMatchObject({ status: 'answered', answer: 'confirmed' });
    // The other one is withdrawn by the desk.
    const other = asked.body[1]!;
    expect((await call<AddressAsk>('POST', `/api/desk/address-asks/${other.id}/cancel`)).body.status).toBe('cancelled');
    expect((await call('POST', `/api/desk/address-asks/${other.id}/cancel`)).status).toBe(409);
  });

  it('the desk corrects an address on record: at once, confirmed, kept as a correction, the person told', async () => {
    const call = make();
    const was = homeOf(FREE);
    const pin = { lat: was.location!.lat + 0.0004, lon: was.location!.lon };
    const a = await call<AddressChangeRequest>('POST', `/api/desk/people/${FREE}/address/correct`, { address: was.address, postcode: was.postcode, town: was.town, location: pin });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ kind: 'correction', origin: 'desk', status: 'approved', appliedOn: '2026-12-09', decidedBy: DESK });
    const e = (await call<EmployeeDetail>('GET', `/api/employees/${FREE}`)).body;
    expect(e.employee.home.location).toEqual(pin);
    expect(e.employee.home.confirmed).toMatchObject({ by: 'desk' });
    expect(e.addressChanges?.[0]).toMatchObject({ kind: 'correction' });
    const news = (await call<{ items: Notification[] } | Notification[]>('GET', '/api/me/notifications', undefined, FREE)).body;
    const items = Array.isArray(news) ? news : news.items;
    expect(items.some((n) => n.title.en === 'Address corrected')).toBe(true);
    // An employee cannot correct someone's address; HR reads but does not write until B5 (staff records).
    expect((await call('POST', `/api/desk/people/${FREE}/address/correct`, { address: was.address, postcode: was.postcode, town: was.town, location: pin }, FREE)).status).toBe(403);
  });

  it('a correction from an appeal says so', async () => {
    const call = make();
    const was = homeOf(CAMILLE);
    const a = await call<AddressChangeRequest>('POST', `/api/desk/people/${CAMILLE}/address/correct`, { address: was.address, postcode: was.postcode, town: was.town, location: was.location, appealOf: 'R-01026' });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ kind: 'correction', origin: 'appeal', appealOf: 'R-01026' });
    expect((await call('POST', `/api/desk/people/${CAMILLE}/address/correct`, { address: was.address, postcode: was.postcode, town: was.town, location: was.location, appealOf: 'R-00002' })).status).toBe(400);
  });

  it('pin fixes from the list are kept as corrections and answer an open ask', async () => {
    const call = make();
    await call('POST', '/api/desk/address-asks', { employeeIds: [TOWN_ONLY] });
    const was = homeOf(TOWN_ONLY);
    const loc = { lat: (was.location?.lat ?? 46.52) + 0.001, lon: was.location?.lon ?? 6.63 };
    expect((await call('PUT', `/api/employees/${TOWN_ONLY}/location`, { location: loc })).status).toBe(200);
    const e = (await call<EmployeeDetail>('GET', `/api/employees/${TOWN_ONLY}`)).body;
    expect(e.addressChanges?.[0]).toMatchObject({ kind: 'correction', origin: 'desk' });
    expect((await call<AddressAsk[]>('GET', '/api/desk/address-asks')).body[0]).toMatchObject({ status: 'answered', answer: 'corrected' });
  });

  it('a move answers an open ask as "moving"', async () => {
    const call = make();
    await call('POST', '/api/desk/address-asks', { employeeIds: [FREE] });
    const m = await call<AddressChangeRequest>('POST', '/api/me/address', { address: 'Rue de Bourg 27', postcode: '1003', town: 'Lausanne', effectiveOn: '2027-01-15' }, FREE);
    expect(m.body).toMatchObject({ kind: 'move', status: 'pending' });
    expect((await call<AddressAsk[]>('GET', '/api/desk/address-asks')).body[0]).toMatchObject({ status: 'answered', answer: 'moving', changeId: m.body.id });
  });
});

describe('address corrections on the parking API (engine and geocoder)', () => {
  it('the preview lists rules and the place in published yearly rounds, saving nothing', async () => {
    const call = realApi();
    const was = homeOf(LEA);
    const p = await call<CorrectionPreview>('POST', `/api/desk/people/${LEA}/address/preview`, { address: was.address, postcode: was.postcode, town: was.town, location: was.location });
    expect(p.status).toBe(200);
    expect(p.body.rounds.map((r) => r.roundId)).toContain('round-yearly-2026-lhq');
    // The published round is run again for her as it ran (its own grants left out): she was granted.
    expect(p.body.rounds.find((r) => r.roundId === 'round-yearly-2026-lhq')!.before.granted).toBe(true);
    // Same home: same place, nothing changes.
    expect(p.body.resultsChange).toBe(false);
    expect(p.body.rules.length).toBeGreaterThan(0);
    const e = (await call<EmployeeDetail>('GET', `/api/employees/${LEA}`)).body;
    expect(e.employee.home).toEqual(was);
  });

  it('the desk sets a stated address where it places the pin; the home is then checked by the desk', async () => {
    const call = realApi();
    const was = homeOf(FREE);
    const far = { lat: was.location!.lat + 0.02, lon: was.location!.lon };
    const a = await call<AddressChangeRequest>('POST', '/api/me/address/correct', { address: was.address, postcode: was.postcode, town: was.town, location: far }, FREE);
    expect(a.body).toMatchObject({ kind: 'correction', status: 'pending' });
    expect((await call<EmployeeDetail>('GET', `/api/employees/${FREE}`)).body.employee.home.location).toEqual(was.location);
    const ok = await call<AddressChangeRequest>('POST', `/api/desk/address-changes/${a.body.id}/decide`, { approve: true, location: far });
    expect(ok.body).toMatchObject({ status: 'approved', appliedOn: '2026-12-09', kind: 'correction' });
    expect(ok.body.needsDesk).toBeUndefined();
    const e = (await call<EmployeeDetail>('GET', `/api/employees/${FREE}`)).body;
    expect(e.employee.home.location).toEqual(far);
    expect(e.employee.home.confirmed).toMatchObject({ by: 'desk' });
    expect((await call<AddressCheckItem[]>('GET', '/api/desk/address-checks')).body.some((x) => x.employeeId === FREE)).toBe(false);
  });

  it('a refused correction leaves the home and tells the employee', async () => {
    const call = realApi();
    const was = homeOf(FREE);
    const a = (await call<AddressChangeRequest>('POST', '/api/me/address/correct', { address: was.address, postcode: was.postcode, town: was.town, location: { lat: was.location!.lat + 0.02, lon: was.location!.lon } }, FREE)).body;
    const no = await call<AddressChangeRequest>('POST', `/api/desk/address-changes/${a.id}/decide`, { approve: false, reason: 'The pin is in the lake' });
    expect(no.body).toMatchObject({ status: 'refused', kind: 'correction' });
    expect((await call<EmployeeDetail>('GET', `/api/employees/${FREE}`)).body.employee.home.location).toEqual(was.location);
    const news = (await call<{ items: Notification[] } | Notification[]>('GET', '/api/me/notifications', undefined, FREE)).body;
    const items = Array.isArray(news) ? news : news.items;
    expect(items.some((n) => n.title.en === 'Address correction not taken')).toBe(true);
  });

  it('the one reminder goes when the clock passes the answer date', async () => {
    const call = realApi();
    await call('POST', '/api/desk/address-asks', { employeeIds: [TOWN_ONLY] });
    expect((await call('POST', '/api/demo/clock', { now: '2026-12-17T08:00:00+01:00' })).status).toBe(200);
    const ask = (await call<AddressAsk[]>('GET', '/api/desk/address-asks')).body[0]!;
    expect(ask.remindedAt).toBeTruthy();
    await call('POST', '/api/demo/clock', { now: '2026-12-18T08:00:00+01:00' });
    expect((await call<AddressAsk[]>('GET', '/api/desk/address-asks')).body[0]!.remindedAt).toBe(ask.remindedAt);
  });

  it('an HR correction that changes results waits for the mobility manager (Q2)', async () => {
    const call = realApi();
    const was = homeOf(LEA);
    const body = { address: 'Grand-Rue 40', postcode: '1530', town: 'Payerne', location: { lat: 46.8205, lon: 6.9385 } };
    const p = await call<CorrectionPreview>('POST', `/api/desk/people/${LEA}/address/preview`, body, 'desk-hr');
    expect(p.body.resultsChange).toBe(true);
    const a = await call<AddressChangeRequest>('POST', `/api/desk/people/${LEA}/address/correct`, body, 'desk-hr');
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ kind: 'correction', origin: 'hr', status: 'pending', needsDesk: ['resultsChange'] });
    expect((await call<EmployeeDetail>('GET', `/api/employees/${LEA}`)).body.employee.home.location).toEqual(was.location);
    expect((await call('POST', `/api/desk/address-changes/${a.body.id}/decide`, { approve: true }, 'desk-hr')).status).toBe(403);
    const ok = await call<AddressChangeRequest>('POST', `/api/desk/address-changes/${a.body.id}/decide`, { approve: true });
    expect(ok.body).toMatchObject({ status: 'approved', kind: 'correction', origin: 'hr' });
    expect((await call<EmployeeDetail>('GET', `/api/employees/${LEA}`)).body.employee.home.town).toBe('Payerne');
  });

  it("the preview from an appeal places the appealed request too (it is left out of the round's entrants)", async () => {
    const call = realApi();
    const p = await call<CorrectionPreview>('POST', `/api/desk/people/${CAMILLE}/address/preview`, { address: 'Rue de Bourg 27', postcode: '1003', town: 'Lausanne', location: { lat: 46.5201, lon: 6.6335 } });
    const r = p.body.rounds.find((x) => x.requestId === 'R-01026')!;
    expect(r.before.tier).not.toBeNull();
    expect(p.body.resultsChange).toBe(true);
  });

  it('a correction that would have won a published round sends it to the desk, the round untouched (Q3)', async () => {
    const api = await openApp(fx);
    const svc = api.service;
    const round = svc.db.get('rounds', 'round-yearly-2026-lhq')!;
    const waiting = svc.db.all('requests').filter((r) => r.roundId === round.id && r.status === 'waitlisted');
    expect(waiting.length).toBeGreaterThan(0);
    const h = { 'content-type': 'application/json', 'X-Audit-Reason': 'test', 'X-Demo-User': DESK };
    let sent: string | undefined;
    for (const r of waiting) {
      const res = await api.app.request(`/api/desk/people/${r.employeeId}/address/correct`, { method: 'POST', headers: h, body: JSON.stringify({ address: 'Grand-Rue 40', postcode: '1530', town: 'Payerne', location: { lat: 46.8205, lon: 6.9385 } }) });
      const a = (await res.json()) as AddressChangeRequest;
      if (a.reviews?.length) { sent = a.reviews[0]; break; }
    }
    expect(sent).toBeTruthy();
    const r = svc.db.get('requests', sent!)!;
    expect(r.inbox).toContain('addressCorrected');
    expect(r.status).toBe('waitlisted');
    expect(svc.db.get('rounds', round.id)!.result).toEqual(round.result);
  });

  it('a published result to review is kept by the desk', async () => {
    const api = await openApp(fx);
    const svc = api.service;
    // Léa's 2026 request, as if a correction had sent it to the desk.
    const r = svc.db.all('requests').find((x) => x.employeeId === LEA && x.roundId === 'round-yearly-2026-lhq')!;
    svc.db.put('requests', { ...r, inbox: ['addressCorrected'] } as ParkingRequest);
    const res = await api.app.request('/api/desk/decide', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Audit-Reason': 'test', 'X-Demo-User': DESK }, body: JSON.stringify({ requestIds: [r.id], decision: 'keepResult' }) });
    expect(res.status).toBe(200);
    expect(svc.db.get('requests', r.id)!.inbox).not.toContain('addressCorrected');
    expect(svc.db.get('requests', r.id)!.status).toBe(r.status);
  });
});

describe('HR file versus the address on record (AG6)', () => {
  it('tells the same place written two ways from a real change', () => {
    const rec = { address: 'Rue du Lac 99', postcode: '1530', town: 'Payerne' };
    expect(sameAddressText({ ...rec, address: 'Rue du Lacc 99' }, rec)).toBe(true);
    expect(sameAddressText({ address: 'Av. de Cour 10', postcode: '1007', town: 'Lausanne' }, { address: 'Avenue de Cour 10', postcode: '1007', town: 'Lausanne' })).toBe(true);
    expect(sameAddressText({ ...rec, address: 'Rue du Lac 9' }, rec)).toBe(false);
    expect(sameAddressText({ ...rec, postcode: '1510' }, rec)).toBe(false);
    expect(sameAddressText({ address: 'Rue du Pont 2', postcode: '1522', town: 'Lucens' }, { address: 'Route de Berne 5', postcode: '1510', town: 'Moudon' })).toBe(false);
  });

  it('keeps a spelling difference, takes a real change as a move from today, exports corrections', async () => {
    const call = realApi();
    const paul = homeOf(FREE);
    const csv = `id;site;address;postcode;town\n${FREE};renens;Ch. du Britt 2;${paul.postcode};${paul.town}\nE-0018;lausanne-hq;Rue de Bourg 27;1003;Lausanne\n`;
    const up = await call('POST', '/api/employees/upload', { csv });
    expect(up.status).toBe(200);
    expect(up.body.addressesKept).toEqual([expect.objectContaining({ line: 2, employeeId: FREE, why: 'spelling' })]);
    expect(up.body.addressesMoved).toBe(1);
    const kept = await call<EmployeeDetail>('GET', `/api/employees/${FREE}`);
    expect(kept.body.employee.home.address).toBe(paul.address);
    const moved = await call<EmployeeDetail>('GET', '/api/employees/E-0018');
    expect(moved.body.employee.home.address).toBe('Rue de Bourg 27');
    expect(moved.body.addressChanges?.find((a) => a.origin === 'upload')).toMatchObject({ kind: 'move', status: 'approved' });
  });

  it('a later HR file that still has the text a correction replaced keeps the record', async () => {
    const call = realApi();
    const town = homeOf(TOWN_ONLY);
    const fix = await call('POST', `/api/desk/people/${TOWN_ONLY}/address/correct`, { address: 'Rue du Village 3', postcode: town.postcode, town: town.town, location: town.location ?? { lat: 46.6, lon: 6.7 } });
    expect(fix.status).toBe(200);
    const site = (await call<EmployeeDetail>('GET', `/api/employees/${TOWN_ONLY}`)).body.employee.siteId;
    const up = await call('POST', '/api/employees/upload', { csv: `id;site;address;postcode;town\n${TOWN_ONLY};${site};${town.address};${town.postcode};${town.town}\n` });
    expect(up.status).toBe(200);
    expect(up.body.addressesKept).toEqual([expect.objectContaining({ employeeId: TOWN_ONLY, why: 'corrected' })]);
    expect(up.body.addressesMoved ?? 0).toBe(0);
    expect((await call<EmployeeDetail>('GET', `/api/employees/${TOWN_ONLY}`)).body.employee.home.address).toBe('Rue du Village 3');
  });

  it('exports the corrections for HR as XLSX', async () => {
    const app = createApp(fx);
    const h = { 'content-type': 'application/json', 'X-Audit-Reason': 'test', 'X-Demo-User': DESK };
    const town = homeOf(TOWN_ONLY);
    const fix = await app.request(`/api/desk/people/${TOWN_ONLY}/address/correct`, { method: 'POST', headers: h, body: JSON.stringify({ address: 'Rue du Village 3', postcode: town.postcode, town: town.town, location: town.location ?? { lat: 46.6, lon: 6.7 } }) });
    expect(fix.status).toBe(200);
    const res = await app.request('/api/exports/address-corrections.xlsx?since=2026-01-01', { headers: h });
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x50, 0x4b]);
    const mock = createFixtureApi(fx, { seed: seedFileOf(fx) });
    const m = await mock.handle({ method: 'GET', url: '/api/exports/address-corrections.xlsx', headers: { 'X-Audit-Reason': 'test', 'X-Demo-User': DESK } });
    expect(m.status).toBe(200);
  });
});
