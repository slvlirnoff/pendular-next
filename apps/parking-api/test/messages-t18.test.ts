/** T18: messages on a request, desk and employee, in the API and in mock mode (same answers). */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type HomeView, type Inbox, type MessageThread, type MyRequest } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Grant, ParkingRequest, RequestMessage } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const MARCO = 'E-0003';
const CAMILLE = 'E-0004';
const MARCO_2027 = 'R-00609';
const CAMILLE_APPEAL = 'R-01026';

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
  describe(`T18 messages (${name})`, () => {
    it('the desk asks, the employee sees "Mobility desk", an unread badge, and that it waits on them', async () => {
      const call = await open();
      const sent = await call<RequestMessage>('POST', `/api/requests/${MARCO_2027}/messages`, DESK, { kind: 'clarify', body: 'Is the card still valid after March?' });
      expect(sent.status).toBe(200);
      expect(sent.body.by).toBe(DESK);

      const t = await call<MessageThread>('GET', `/api/requests/${MARCO_2027}/messages`, MARCO);
      expect(t.body.messages).toHaveLength(1);
      expect(t.body.messages[0]!.by).toBe('desk');
      expect(t.body.waitingOn).toBe('employee');
      expect(t.body.unread).toBe(1);

      const home = await call<HomeView>('GET', '/api/me/home', MARCO);
      expect(home.body.unreadMessages).toBe(1);
      expect(home.body.waitingOnMe).toEqual([MARCO_2027]);
      const mine = await call<MyRequest[]>('GET', '/api/me/requests', MARCO);
      expect(mine.body.find((r) => r.request.id === MARCO_2027)).toMatchObject({ unread: 1, waitingOn: 'employee' });

      // Waiting on the employee: out of the count the desk acts on.
      const inbox = await call<Inbox>('GET', '/api/desk/inbox', DESK);
      const row = inbox.body.items.find((i) => i.requestId === MARCO_2027)!;
      expect(row.waitingOn).toBe('employee');
      expect(inbox.body.stats.openRequests.needCheck).toBe(inbox.body.items.filter((i) => i.waitingOn !== 'employee').length);

      const read = await call<MessageThread>('POST', `/api/requests/${MARCO_2027}/messages/read`, MARCO);
      expect(read.body.unread).toBe(0);
      expect((await call<HomeView>('GET', '/api/me/home', MARCO)).body.unreadMessages).toBe(0);
    });

    it('a reply with a document answers the ask, joins the proofs, and the desk sees it unread', async () => {
      const call = await open();
      const ask = await call('POST', '/api/desk/decide', DESK, { requestIds: [MARCO_2027], decision: 'askDocument', document: 'disabilityCard', reason: 'The scan is blurred, please send a new one.' });
      expect(ask.status).toBe(200);
      const t = await call<MessageThread>('GET', `/api/requests/${MARCO_2027}/messages`, MARCO);
      expect(t.body.messages.at(-1)).toMatchObject({ kind: 'askDocument', document: 'disabilityCard', body: 'The scan is blurred, please send a new one.' });
      expect(t.body.waitingOn).toBe('employee');

      const reply = await call<RequestMessage>('POST', `/api/requests/${MARCO_2027}/messages`, MARCO, { kind: 'text', body: 'Here is a new scan.', attachments: [{ kind: 'disabilityCard', fileName: 'card-new.pdf' }] });
      expect(reply.status).toBe(200);
      const after = await call<MessageThread>('GET', `/api/requests/${MARCO_2027}/messages`, DESK);
      expect(after.body.messages.find((m) => m.kind === 'askDocument')!.answer).toBe('accepted');
      expect(after.body.waitingOn).toBe('desk');
      expect(after.body.unread).toBe(1);
      const r = (await call<{ request: ParkingRequest }>('GET', `/api/requests/${MARCO_2027}`, DESK)).body.request;
      expect(r.proofs.some((p) => p.fileName === 'card-new.pdf')).toBe(true);
      expect(r.inbox).toContain('proofToCheck');
      expect(r.history.some((h) => h.text?.includes('Here is a new scan.'))).toBe(true);
      const inbox = await call<Inbox>('GET', '/api/desk/inbox', DESK);
      expect(inbox.body.items.find((i) => i.requestId === MARCO_2027)).toMatchObject({ unread: 1, waitingOn: 'desk' });
      expect(inbox.body.unreadMessages).toBeGreaterThanOrEqual(1);
    });

    it('an employee question on an attributed request reaches the inbox until the desk answers', async () => {
      const call = await open();
      const q = await call('POST', '/api/requests/R-00001/messages', 'E-0001', { kind: 'text', body: 'Can I park at Renens next week?' });
      expect(q.status).toBe(200);
      let inbox = await call<Inbox>('GET', '/api/desk/inbox', DESK);
      const row = inbox.body.items.find((i) => i.requestId === 'R-00001')!;
      expect(row.waitingOn).toBe('desk');
      expect(row.whyText.key).toBe('inbox.why.message');
      expect(row.whyText.params?.excerpt).toBe('Can I park at Renens next week?');
      await call('POST', '/api/requests/R-00001/messages', DESK, { kind: 'text', body: 'Yes, show your badge at the gate.' });
      inbox = await call<Inbox>('GET', '/api/desk/inbox', DESK);
      expect(inbox.body.items.some((i) => i.requestId === 'R-00001')).toBe(false);
    });

    it('offer a space: accept attributes it at the proposed car park; a second answer is refused', async () => {
      const call = await open();
      const offer = await call<RequestMessage>('POST', `/api/requests/${CAMILLE_APPEAL}/messages`, DESK, { kind: 'offerSpace', body: 'A space in the garage is free until the end of the year.', proposal: { carParkId: 'lhq-garage', spaceId: '-2/199', period: { from: '2026-12-14', to: '2026-12-31' } } });
      expect(offer.status).toBe(200);
      expect((await call<MessageThread>('GET', `/api/requests/${CAMILLE_APPEAL}/messages`, CAMILLE)).body.waitingOn).toBe('employee');

      const yes = await call<RequestMessage>('POST', `/api/requests/${CAMILLE_APPEAL}/messages/${offer.body.id}/answer`, CAMILLE, { answer: 'accepted' });
      expect(yes.status).toBe(200);
      expect(yes.body.answer).toBe('accepted');
      const d = (await call<{ request: ParkingRequest }>('GET', `/api/requests/${CAMILLE_APPEAL}`, DESK)).body.request;
      expect(d.status).toBe('granted');
      expect(d.carParkId).toBe('lhq-garage');
      expect(d.decision?.by).toBe(DESK);
      expect(d.decision?.sentence.en).toContain('Lausanne HQ garage');
      const grants = (await call<Grant[]>('GET', '/api/me/grants', CAMILLE)).body.filter((g) => g.requestId === CAMILLE_APPEAL);
      expect(grants.some((g) => g.carParkId === 'lhq-garage' && g.space === '-2/199')).toBe(true);
      expect((await call<MessageThread>('GET', `/api/requests/${CAMILLE_APPEAL}/messages`, CAMILLE)).body.waitingOn).toBe(null);

      const again = await call('POST', `/api/requests/${CAMILLE_APPEAL}/messages/${offer.body.id}/answer`, CAMILLE, { answer: 'declined' });
      expect(again.status).toBe(409);
    });

    it('declining leaves the request as it was and puts it back to the desk', async () => {
      const call = await open();
      const offer = await call<RequestMessage>('POST', `/api/requests/${CAMILLE_APPEAL}/messages`, DESK, { kind: 'offerSpace', body: '', proposal: { carParkId: 'lhq-garage' } });
      const no = await call<RequestMessage>('POST', `/api/requests/${CAMILLE_APPEAL}/messages/${offer.body.id}/answer`, CAMILLE, { answer: 'declined' });
      expect(no.body.answer).toBe('declined');
      const d = (await call<{ request: ParkingRequest }>('GET', `/api/requests/${CAMILLE_APPEAL}`, DESK)).body.request;
      expect(d.status).toBe('needsCheck');
      expect(d.inbox).toContain('appeal');
    });

    it('guards: other employees, the employee writing desk kinds, read-only desk users, unknown car parks', async () => {
      const call = await open();
      expect((await call('GET', `/api/requests/${MARCO_2027}/messages`, CAMILLE)).status).toBe(403);
      expect((await call('POST', `/api/requests/${MARCO_2027}/messages`, CAMILLE, { kind: 'text', body: 'hi' })).status).toBe(403);
      expect((await call('POST', `/api/requests/${MARCO_2027}/messages`, MARCO, { kind: 'offerSpace', body: 'x', proposal: { carParkId: 'renens-lot' } })).status).toBe(400);
      expect((await call('POST', `/api/requests/${MARCO_2027}/messages`, 'desk-hr', { kind: 'text', body: 'hi' })).status).toBe(403);
      expect((await call('POST', `/api/requests/${MARCO_2027}/messages`, DESK, { kind: 'offerSpace', body: '', proposal: { carParkId: 'nowhere' } })).status).toBe(400);
      expect((await call('POST', `/api/requests/${MARCO_2027}/messages`, DESK, { kind: 'text', body: '   ' })).status).toBe(400);
    });
  });
}
