/** P5: news, e-mails, settings and round campaigns, in the API and in mock mode (same answers). */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type CampaignView, type HomeView, type MySettings, type NotificationList } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { OutboxEmail, Round } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const MARCO = 'E-0003';
const MARCO_2027 = 'R-00609';
const ROUND = fx.seed.rounds.find((r) => r.kind === 'yearly' && r.status !== 'published')!.id;

type Call = <T = any>(method: string, path: string, user: string, body?: unknown) => Promise<{ status: number; body: T }>;

async function real(f = fx): Promise<Call> {
  const p = await openApp(f);
  return async (method, path, user, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}

async function mock(f = fx): Promise<Call> {
  const m = createFixtureApi(f);
  return async (method, path, user, body) => {
    const res = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, body });
    return { status: res.status, body: res.body as any };
  };
}

const deskIds = fx.company.deskUsers.map((d) => d.id);

for (const [name, open] of [['API', real], ['mock', mock]] as const) {
  describe(`P5 notifications (${name})`, () => {
    it('a desk message reaches the employee as news and an e-mail in their language, never naming the desk user', async () => {
      const call = await open();
      const before = (await call<NotificationList>('GET', '/api/me/notifications', MARCO)).body;
      const sent = await call('POST', `/api/requests/${MARCO_2027}/messages`, DESK, { kind: 'askDocument', document: 'medicalCertificate', body: 'Please send the card valid after March.' });
      expect(sent.status).toBe(200);
      const list = (await call<NotificationList>('GET', '/api/me/notifications', MARCO)).body;
      expect(list.unread).toBe(before.unread + 1);
      const n = list.items[0]!;
      expect(n.kind).toBe('deskMessage');
      expect(n.requestId).toBe(MARCO_2027);
      expect(n.action?.kind).toBe('sendDocument');
      expect(n.body.fr).toContain('Please send the card');
      expect(JSON.stringify(list)).not.toMatch(new RegExp(deskIds.join('|')));
      // Home shows it on top.
      const home = (await call<HomeView>('GET', '/api/me/home', MARCO)).body;
      expect(home.news?.[0]?.id).toBe(n.id);
      // The desk reads the e-mail in the outbox, in Marco's language, to his address.
      const marco = fx.employees.employees.find((e) => e.id === MARCO)!;
      const mails = (await call<OutboxEmail[]>('GET', `/api/desk/outbox?employeeId=${MARCO}`, DESK)).body;
      expect(mails[0]!.notificationId).toBe(n.id);
      expect(mails[0]!.to).toBe(marco.email);
      expect(mails[0]!.lang).toBe(marco.language);
      expect(mails[0]!.body).toContain(marco.firstName);
      // Employees cannot read the outbox.
      expect((await call('GET', '/api/desk/outbox', MARCO)).status).toBe(403);
    });

    it('the employee’s own message makes no news; reading clears the count', async () => {
      const call = await open();
      await call('POST', `/api/requests/${MARCO_2027}/messages`, DESK, { kind: 'clarify', body: 'Still valid?' });
      const n0 = (await call<NotificationList>('GET', '/api/me/notifications', MARCO)).body;
      await call('POST', `/api/requests/${MARCO_2027}/messages`, MARCO, { kind: 'text', body: 'Yes' });
      const n1 = (await call<NotificationList>('GET', '/api/me/notifications', MARCO)).body;
      expect(n1.items.length).toBe(n0.items.length);
      const read = (await call<NotificationList>('POST', '/api/me/notifications/read', MARCO, {})).body;
      expect(read.unread).toBe(0);
      expect(read.items.every((x) => x.readAt)).toBe(true);
    });

    it('settings: off keeps the news on Home but writes no e-mail; digest waits for the digest time', async () => {
      const call = await open();
      const s = (await call<MySettings>('PUT', '/api/me/settings', MARCO, { email: 'off' })).body;
      expect(s.email).toBe('off');
      expect((await call('PUT', '/api/me/settings', MARCO, { email: 'loud' })).status).toBe(400);
      const mails0 = (await call<OutboxEmail[]>('GET', `/api/desk/outbox?employeeId=${MARCO}`, DESK)).body.length;
      await call('POST', `/api/requests/${MARCO_2027}/messages`, DESK, { kind: 'text', body: 'FYI' });
      expect((await call<OutboxEmail[]>('GET', `/api/desk/outbox?employeeId=${MARCO}`, DESK)).body.length).toBe(mails0);
      expect((await call<NotificationList>('GET', '/api/me/notifications', MARCO)).body.unread).toBeGreaterThan(0);

      await call('PUT', '/api/me/settings', MARCO, { email: 'digest' });
      await call('POST', `/api/requests/${MARCO_2027}/messages`, DESK, { kind: 'text', body: 'Second note' });
      // U5: nothing sent yet; the outbox lists the coming digest with its send time (17:00), marked scheduled.
      const waiting = (await call<OutboxEmail[]>('GET', `/api/desk/outbox?employeeId=${MARCO}`, DESK)).body;
      expect(waiting.filter((m) => !m.scheduled).length).toBe(mails0);
      expect(waiting.find((m) => m.scheduled)).toMatchObject({ digest: true, at: expect.stringMatching(/T17:00/) });
      await call('POST', '/api/demo/clock', DESK, { now: '2026-12-09T17:30:00+01:00' });
      const mails = (await call<OutboxEmail[]>('GET', `/api/desk/outbox?employeeId=${MARCO}`, DESK)).body;
      expect(mails.length).toBe(mails0 + 1);
      expect(mails[0]!.digest).toBe(true);
      // The digest holds what was never mailed (the "off" note too: the person now wants e-mails).
      expect(mails[0]!.body).toContain('Second note');
    });
  });

  describe(`P5 round campaign (${name})`, () => {
    it('shows who has not asked, previews per outcome in four languages, and reminds them', async () => {
      const call = await open();
      const v = (await call<CampaignView>('GET', `/api/rounds/${ROUND}/campaign`, DESK)).body;
      expect(v.campaign.dates.map((d) => d.step)).toEqual(expect.arrayContaining(['announce', 'close', 'results', 'appealsClose']));
      expect(new Set(v.previews.map((p) => p.lang))).toEqual(new Set(['fr', 'en', 'de', 'it']));
      expect(v.previews.find((p) => p.outcome === 'granted' && p.lang === 'en')!.people).toBeGreaterThan(0);
      expect(v.notAsked.total).toBe(v.notAsked.people.length);
      expect(v.notAsked.total).toBe(v.notAsked.holdersEnding + v.notAsked.waitlisted);
      // Employees do not see the campaign (it lists colleagues).
      expect((await call('GET', `/api/rounds/${ROUND}/campaign`, MARCO)).status).toBe(403);
      if (!v.notAsked.total) return;
      // U8 (Q2): requests closed on 31 Oct: a reminder is refused with the reason ...
      const closed = await call<{ error: string; message: string }>('POST', `/api/rounds/${ROUND}/campaign/remind`, DESK);
      expect(closed.status).toBe(409);
      expect(closed.body.error).toBe('closed');
      expect(closed.body.message).toContain('end of the waitlist');
      // ... until the desk moves the close date (the round's close moves with it).
      const dates = v.campaign.dates.map((d) => (d.step === 'close' ? { ...d, on: '2026-12-11' } : d));
      const moved = await call<CampaignView>('PUT', `/api/rounds/${ROUND}/campaign`, DESK, { ...v.campaign, dates });
      expect(moved.status).toBe(200);
      expect((await call<{ closesAt: string }>('GET', `/api/rounds/${ROUND}`, DESK)).body.closesAt.slice(0, 10)).toBe('2026-12-11');
      const r = (await call<{ reminded: number; notificationIds: string[] }>('POST', `/api/rounds/${ROUND}/campaign/remind`, DESK)).body;
      expect(r.reminded).toBe(v.notAsked.total);
      const someone = v.notAsked.people[0]!.employeeId;
      const news = (await call<NotificationList>('GET', '/api/me/notifications', someone)).body;
      expect(news.items[0]!.kind).toBe('reminder');
      expect(news.items[0]!.action?.kind).toBe('request');
      const after = (await call<CampaignView>('GET', `/api/rounds/${ROUND}/campaign`, DESK)).body;
      expect(after.campaign.dates.some((d) => d.step === 'reminder' && d.sentAt && d.reached === r.reminded)).toBe(true);
      // Once a day per audience: a second press is refused, nothing sent twice.
      const again = await call<{ error: string }>('POST', `/api/rounds/${ROUND}/campaign/remind`, DESK);
      expect(again.status).toBe(409);
      expect(again.body.error).toBe('alreadyToday');
    });

    it('a reminder on a round with no campaign of its own does not send the default announce weeks late (sim T-005)', async () => {
      // The round left its campaign to the default (announce on the opening day, never sent) and is still open.
      const round = { ...fx.seed.rounds.find((r) => r.id === ROUND)!, closesAt: '2026-12-14T23:59:00+01:00' };
      delete round.campaign;
      const call = await open({ ...fx, seed: { ...fx.seed, rounds: fx.seed.rounds.map((r) => (r.id === ROUND ? round : r)) } });
      const v = (await call<CampaignView>('GET', `/api/rounds/${ROUND}/campaign`, DESK)).body;
      expect(v.campaign.dates.find((d) => d.step === 'announce')?.on).toBe('2026-10-01');
      const other = fx.employees.employees.find((e) => e.id !== MARCO && e.siteId === round.siteId)!;
      const news = async (id: string) => (await call<NotificationList>('GET', '/api/me/notifications', id)).body.items.filter((n) => n.roundId === ROUND).map((n) => n.id + n.kind);
      const [marcoBefore, otherBefore] = [await news(MARCO), await news(other.id)];
      const sent = await call<{ reminded: number }>('POST', `/api/rounds/${ROUND}/campaign/remind`, DESK, { employeeIds: [MARCO] });
      expect(sent.status).toBe(200);
      expect(sent.body.reminded).toBe(1);
      const after = (await call<CampaignView>('GET', `/api/rounds/${ROUND}/campaign`, DESK)).body;
      expect(after.campaign.dates.some((d) => d.step === 'announce')).toBe(false);
      expect(after.campaign.dates.filter((d) => d.sentAt).map((d) => [d.step, d.reached])).toEqual([['reminder', 1]]);
      // Only Marco heard from the campaign, once: the reminder, no announce.
      const marcoNew = (await news(MARCO)).filter((x) => !marcoBefore.includes(x));
      expect(marcoNew.map((x) => x.replace(/^.*?(reminder|campaign)$/, '$1'))).toEqual(['reminder']);
      expect(await news(other.id)).toEqual(otherBefore);
    });

    it('saves dates and messages; a sent step keeps its date; a past unsent reminder is refused', async () => {
      const call = await open();
      const v = (await call<CampaignView>('GET', `/api/rounds/${ROUND}/campaign`, DESK)).body;
      const results = { ...v.campaign.results!, waitlisted: { subject: { fr: 'Liste {place}', en: 'List {place}' }, body: { fr: 'Bonjour {firstName}, place {place}, recours jusqu’au {appealUntil}.', en: 'Hello {firstName}, place {place}, appeal until {appealUntil}.' } } };
      const saved = await call<CampaignView>('PUT', `/api/rounds/${ROUND}/campaign`, DESK, { ...v.campaign, results, appealWithinDays: 10 });
      expect(saved.status).toBe(200);
      // Q3 (process flows): the appeal window is the offer's; the campaign does not change it.
      expect(saved.body.campaign.appealWithinDays).toBe(14);
      expect(saved.body.previews.find((p) => p.outcome === 'waitlisted' && p.lang === 'en')?.body).toMatch(/^Hello \S+, place \d+, appeal until /);
      const bad = await call('PUT', `/api/rounds/${ROUND}/campaign`, DESK, { ...v.campaign, dates: [...v.campaign.dates, { step: 'reminder', on: '2026-11-01' }] });
      expect(bad.status).toBe(400);
      expect((await call('PUT', `/api/rounds/${ROUND}/campaign`, MARCO, v.campaign)).status).toBe(403);
    });

    it('publishing tells each person their result with the campaign message, and marks results sent', async () => {
      const call = await open();
      const v = (await call<CampaignView>('GET', `/api/rounds/${ROUND}/campaign`, DESK)).body;
      const results = { ...v.campaign.results!, waitlisted: { subject: { fr: 'Liste d’attente, place {place}', en: 'Waitlist, place {place}' }, body: { fr: 'Bonjour {firstName}, place {place}.', en: 'Hello {firstName}, place {place}.' } } };
      await call('PUT', `/api/rounds/${ROUND}/campaign`, DESK, { ...v.campaign, results });
      const sim = (await call<{ simulationId: string }>('POST', `/api/rounds/${ROUND}/simulate`, DESK, {})).body;
      const pub = await call<Round>('POST', `/api/rounds/${ROUND}/publish`, DESK, { simulationId: sim.simulationId, confirmOpenItems: true });
      expect(pub.status).toBe(200);
      const after = (await call<CampaignView>('GET', `/api/rounds/${ROUND}/campaign`, DESK)).body;
      const res = after.campaign.dates.find((d) => d.step === 'results')!;
      expect(res.sentAt).toBeTruthy();
      expect(res.reached).toBeGreaterThan(0);
      // Results read sent today; appeals close the window's days later (what people read).
      expect(res.on).toBe(res.sentAt!.slice(0, 10));
      const appeals = after.campaign.dates.find((d) => d.step === 'appealsClose')!;
      expect(Date.parse(appeals.on) - Date.parse(res.on)).toBe((after.campaign.appealWithinDays ?? 14) * 86_400_000);
      const mails = (await call<OutboxEmail[]>('GET', `/api/desk/outbox?roundId=${ROUND}`, DESK)).body;
      expect(mails.length).toBeGreaterThan(0);
      const waitMail = mails.find((m) => /^(Waitlist|Liste d’attente), (place )?\d+/.test(m.subject));
      expect(waitMail, 'a waitlisted person got the campaign message').toBeTruthy();
      expect(waitMail!.body).not.toContain('{place}');
      // A notification for the waitlisted person, with the appeal as the one action.
      const n = (await call<NotificationList>('GET', '/api/me/notifications', waitMail!.employeeId)).body.items.find((x) => x.roundId === ROUND)!;
      expect(n.kind).toBe('decision');
      expect(n.action?.kind).toBe('appeal');
    });

    it('a seeded campaign with no result messages of its own uses the default ones on publish', async () => {
      const call = await open();
      const sim = (await call<{ simulationId: string }>('POST', `/api/rounds/${ROUND}/simulate`, DESK, {})).body;
      expect((await call('POST', `/api/rounds/${ROUND}/publish`, DESK, { simulationId: sim.simulationId, confirmOpenItems: true })).status).toBe(200);
      const mails = (await call<OutboxEmail[]>('GET', `/api/desk/outbox?roundId=${ROUND}`, DESK)).body;
      const subjects = new Set(['Votre place de parc : liste d’attente', 'Your parking space: waitlist', 'Ihr Parkplatz: Warteliste', 'Il suo posto auto: lista d’attesa']);
      const wait = mails.find((m) => subjects.has(m.subject));
      expect(wait, 'default waitlist message').toBeTruthy();
      expect(wait!.body).toMatch(/\d+/);
      expect(wait!.body).not.toMatch(/\{\w+\}/);
    });
  });
}
