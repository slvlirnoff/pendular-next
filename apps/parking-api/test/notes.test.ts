/** Desk note (Cyprien 10 Dec): an internal note on a person, a request or a grant, in the API and in mock mode (same answers). */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, ROUTES, type DeskNoteView } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { DeskNote } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const HR = 'desk-hr';
const INES = 'E-0001';
const INES_PERMIT = 'G-00001';
const INES_2027 = fx.seed.requests.find((r) => r.employeeId === INES && r.roundId === 'round-yearly-2027-lhq')!.id;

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

for (const [name, open] of [['API', real], ['mock', mock]] as const) {
  describe(`desk note (${name})`, () => {
    it('is null until written, then saved in place with the earlier text as a version', async () => {
      const call = await open();
      expect((await call<DeskNoteView>('GET', `/api/desk/notes/grant/${INES_PERMIT}`, DESK)).body).toEqual({ note: null });
      const first = await call<DeskNote>('PUT', `/api/desk/notes/grant/${INES_PERMIT}`, DESK, { text: '  Space near the lift.  ' });
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ id: `grant:${INES_PERMIT}`, kind: 'grant', subjectId: INES_PERMIT, employeeId: INES, text: 'Space near the lift.', by: DESK, versions: [] });
      const second = await call<DeskNote>('PUT', `/api/desk/notes/grant/${INES_PERMIT}`, DESK, { text: 'Space near the lift (knee, 2025).' });
      expect(second.body.versions).toEqual([{ text: 'Space near the lift.', at: first.body.at, by: DESK }]);
      // The same text again changes nothing.
      const same = await call<DeskNote>('PUT', `/api/desk/notes/grant/${INES_PERMIT}`, DESK, { text: 'Space near the lift (knee, 2025).' });
      expect(same.body.versions).toHaveLength(1);
      expect((await call<DeskNoteView>('GET', `/api/desk/notes/grant/${INES_PERMIT}`, HR)).body.note?.text).toBe('Space near the lift (knee, 2025).');
    });

    it("lists the person's notes (own, requests, attributions) and leaves cleared ones out", async () => {
      const call = await open();
      await call('PUT', `/api/desk/notes/person/${INES}`, DESK, { text: 'Prefers e-mail.' });
      await call('PUT', `/api/desk/notes/request/${INES_2027}`, DESK, { text: 'Asked twice about the result.' });
      await call('PUT', `/api/desk/notes/grant/${INES_PERMIT}`, DESK, { text: 'x' });
      await call('PUT', `/api/desk/notes/grant/${INES_PERMIT}`, DESK, { text: '' });
      const list = (await call<DeskNote[]>('GET', `/api/desk/people/${INES}/notes`, DESK)).body;
      expect(list.map((n) => n.kind).sort()).toEqual(['person', 'request']);
      const cleared = (await call<DeskNoteView>('GET', `/api/desk/notes/grant/${INES_PERMIT}`, DESK)).body.note!;
      expect(cleared).toMatchObject({ text: '', versions: [{ text: 'x' }] });
    });

    it('refuses employees, read-only roles writing, unknown subjects and kinds', async () => {
      const call = await open();
      expect((await call('GET', `/api/desk/notes/person/${INES}`, INES)).status).toBe(403);
      expect((await call('PUT', `/api/desk/notes/person/${INES}`, INES, { text: 'mine' })).status).toBe(403);
      expect((await call('PUT', `/api/desk/notes/person/${INES}`, HR, { text: 'hr' })).status).toBe(403);
      expect((await call('GET', '/api/desk/notes/grant/G-nope', DESK)).status).toBe(404);
      expect((await call('GET', `/api/desk/notes/offer/${INES}`, DESK)).status).toBe(400);
      expect((await call('PUT', `/api/desk/notes/person/${INES}`, DESK, { text: 'x'.repeat(4001) })).status).toBe(400);
      expect((await call('PUT', `/api/desk/notes/person/${INES}`, DESK, {})).status).toBe(400);
    });

    it('never reaches the employee: no /api/me answer holds a note', async () => {
      const call = await open();
      const secret = 'Internal: manager confirmed by phone';
      await call('PUT', `/api/desk/notes/person/${INES}`, DESK, { text: secret });
      await call('PUT', `/api/desk/notes/grant/${INES_PERMIT}`, DESK, { text: secret });
      await call('PUT', `/api/desk/notes/request/${INES_2027}`, DESK, { text: secret });
      for (const r of ROUTES.filter((x) => x.method === 'GET' && x.path.startsWith('/api/me') && !x.path.includes(':'))) {
        const res = await call('GET', r.path, INES);
        expect(JSON.stringify(res.body), r.key).not.toContain(secret);
      }
    });
  });
}
