/** P2 (M3): calls and e-mails the desk logs, and the desk acting for a person. */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import type { Booking, Contact, ParkingRequest, Release } from '@pareto/parking/types';
import type { OnBehalfCheck } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const ANNE = 'E-0010';
const DANIEL = 'E-0019';
const INES = 'E-0001';

function client() {
  const app = createApp(fx);
  const call = async <T = any>(method: string, path: string, user: string | null = DESK, body?: unknown): Promise<{ status: number; body: T }> => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (user) headers['X-Demo-User'] = user;
    const res = await app.request(path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
  return { app, call };
}

function mock() {
  const api = createFixtureApi(fx);
  const call = async <T = any>(method: string, url: string, user: string | null = DESK, body?: unknown): Promise<{ status: number; body: T }> => {
    const r = await api.handle({ method, url, headers: user ? { 'X-Demo-User': user } : {}, body });
    return { status: r.status, body: r.body as T };
  };
  return { call };
}

describe('P2: contacts and acting for a person', () => {
  it('seeds Anne’s e-mail with the doctor’s note, Camille’s call and Daniel’s call-back', async () => {
    const { call, app } = client();
    const all = (await call<Contact[]>('GET', '/api/desk/contacts')).body;
    expect(all.map((c) => c.employeeId)).toEqual(expect.arrayContaining([ANNE, 'E-0004', DANIEL]));
    const anne = all.find((c) => c.employeeId === ANNE)!;
    expect(anne).toMatchObject({ channel: 'email', direction: 'in' });
    expect(anne.files?.[0]).toMatchObject({ fileName: expect.stringContaining('certificat_medical'), mimeType: 'application/pdf' });
    // The note opens for the desk.
    const pdf = await app.request(anne.files![0]!.fileUrl!, { headers: { 'X-Demo-User': DESK } });
    expect(pdf.status).toBe(200);
    const open = (await call<Contact[]>('GET', '/api/desk/contacts?open=true')).body;
    expect(open.map((c) => c.employeeId)).toEqual([DANIEL]);
    expect((await call<Contact[]>(`GET`, `/api/desk/contacts?employeeId=${ANNE}`)).body).toHaveLength(1);
    expect((await call('GET', '/api/desk/contacts', INES)).status).toBe(403);
  });

  it('logs a call, moves and closes its follow-up; read-only desk users cannot', async () => {
    const { call } = client();
    expect((await call('POST', '/api/desk/contacts', DESK, { employeeId: INES, channel: 'fax', summary: 'x' })).status).toBe(400);
    expect((await call('POST', '/api/desk/contacts', 'desk-finance', { employeeId: INES, channel: 'phone', summary: 'x' })).status).toBe(403);
    const c = (await call<Contact>('POST', '/api/desk/contacts', DESK, { employeeId: INES, channel: 'phone', summary: ' New plate from Monday. ', followUpOn: '2026-12-11' })).body;
    expect(c).toMatchObject({ employeeId: INES, by: DESK, direction: 'in', summary: 'New plate from Monday.', followUp: { on: '2026-12-11' } });
    const moved = (await call<Contact>('PUT', `/api/desk/contacts/${c.id}`, DESK, { followUpOn: '2026-12-14' })).body;
    expect(moved.followUp).toEqual({ on: '2026-12-14' });
    const done = (await call<Contact>('PUT', `/api/desk/contacts/${c.id}`, DESK, { done: true, note: 'Called back' })).body;
    expect(done.followUp).toMatchObject({ on: '2026-12-14', doneBy: DESK, note: 'Called back' });
    expect((await call<Contact[]>('GET', '/api/desk/contacts?open=true')).body.some((x) => x.id === c.id)).toBe(false);
  });

  it('checks before promising: Anne keeps her PT subsidy alongside, accessible spaces free, quota skipped', async () => {
    for (const { call } of [client(), mock()]) {
      const chk = (await call<OnBehalfCheck>('GET', `/api/desk/people/${ANNE}/check?offerId=temporary-medical&from=2026-12-14&to=2027-01-22&carParkId=lhq-garage&feature=accessible`)).body;
      expect(chk.eligible).toBe(true);
      const keys = chk.lines.map((l) => l.key);
      expect(keys).toEqual(expect.arrayContaining(['check.eligible', 'check.alongside', 'check.freeFeature', 'check.skipsQuota']));
      expect(chk.lines.find((l) => l.key === 'check.alongside')!.params).toMatchObject({ offerId: 'pt-subsidy' });
      expect(chk.free).toMatchObject({ carParkId: 'lhq-garage', feature: 'accessible', from: '2026-12-14', to: '2027-01-22' });
      expect(chk.free!.capacity).toBeGreaterThan(0);
    }
  });

  it('turns Anne’s e-mail into a request: made by the desk, the note joins the proofs, the desk decides', async () => {
    for (const { call } of [client(), mock()]) {
      const contact = (await call<Contact[]>('GET', `/api/desk/contacts?employeeId=${ANNE}`)).body[0]!;
      const r = (await call<ParkingRequest>('POST', `/api/desk/people/${ANNE}/requests`, DESK, { offerId: 'temporary-medical', period: { from: '2026-12-14', to: '2027-01-22' }, carParkId: 'lhq-garage', contactId: contact.id })).body;
      expect(r).toMatchObject({ employeeId: ANNE, offerId: 'temporary-medical', status: 'needsCheck', period: { from: '2026-12-14', to: '2027-01-22' }, madeBy: { deskUserId: DESK, contactId: contact.id } });
      expect(r.inbox).toContain('manualProcess');
      expect(r.history[0]).toMatchObject({ by: DESK, kind: 'submitted' });
      expect(r.history[0]!.sentence?.en).toContain('from an e-mail');
      expect(r.proofs.map((p) => p.fileName).join()).toContain('certificat_medical');
      const after = (await call<Contact[]>('GET', `/api/desk/contacts?employeeId=${ANNE}`)).body[0]!;
      expect(after.requestIds).toContain(r.id);
      // Anne sees it in her app, made by "the desk", not by Claire.
      const mine = (await call<{ request: ParkingRequest }[]>('GET', '/api/me/requests', ANNE)).body.find((x) => x.request.id === r.id)!;
      expect(JSON.stringify(mine)).not.toContain(DESK);
      // Another person's contact is refused.
      expect((await call('POST', `/api/desk/people/${INES}/requests`, DESK, { offerId: 'temporary-medical', contactId: contact.id })).status).toBe(400);
    }
  });

  it('books days for Daniel over his quota without sending them to the inbox; releases for Ines', async () => {
    const { call } = client();
    const own = (await call<Booking[]>('POST', '/api/me/bookings', DANIEL, { carParkId: 'lhq-garage', dates: ['2026-12-21'] })).body;
    // His own booking over the quota goes to the desk (a Quota request).
    const ownReq = (await call<{ request: ParkingRequest }[]>('GET', '/api/me/requests', DANIEL)).body.find((x) => x.request.id === own[0]!.requestId)!;
    expect(ownReq.request.inbox).toContain('quota');
    const b = (await call<Booking[]>('POST', `/api/desk/people/${DANIEL}/bookings`, DESK, { carParkId: 'lhq-garage', dates: ['2026-12-22'] })).body;
    expect(b).toHaveLength(1);
    expect(b[0]!.madeBy).toMatchObject({ deskUserId: DESK });
    const req = (await call<{ request: ParkingRequest }[]>('GET', '/api/me/requests', DANIEL)).body.find((x) => x.request.id === b[0]!.requestId)!;
    expect(req.request.inbox).not.toContain('quota');
    const rel = (await call<Release[]>('POST', `/api/desk/people/${INES}/releases`, DESK, { dates: ['2026-12-21'] })).body;
    expect(rel[0]).toMatchObject({ employeeId: INES, madeBy: { deskUserId: DESK } });
    expect((await call('POST', `/api/desk/people/${INES}/releases`, 'desk-finance', { dates: ['2026-12-22'] })).status).toBe(403);
  });

  it('uploads a file for a person and logs it with the contact', async () => {
    const { call } = client();
    const f = (await call<{ fileId: string }>('POST', '/api/files', DESK, { fileName: 'note.pdf', mimeType: 'application/pdf', dataBase64: 'JVBERi0xLjQK', employeeId: ANNE })).body;
    const c = (await call<Contact>('POST', '/api/desk/contacts', DESK, { employeeId: ANNE, channel: 'email', summary: 'Second note', files: [{ kind: 'other', fileName: 'note.pdf', fileId: f.fileId }] })).body;
    expect(c.files?.[0]).toMatchObject({ fileId: f.fileId, fileName: 'note.pdf' });
    // Not someone else's upload.
    expect((await call('POST', '/api/desk/contacts', DESK, { employeeId: INES, channel: 'email', summary: 'x', files: [{ kind: 'other', fileName: 'note.pdf', fileId: f.fileId }] })).status).toBe(400);
  });
});
