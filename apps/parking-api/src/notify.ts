/**
 * P5: telling employees. `notifyEmployee(svc, news)` is the one call other tasks use (P3 grant
 * actions, P6 closures, P7 statements, P9 desk thread): it stores the notification and, per the
 * person's e-mail choice, the e-mail in the outbox (the demo sends nothing).
 *
 * `afterWrite(svc, who)` runs at the end of every write route, before the store saves: it tells
 * people about decisions and desk messages the write made (newsFromChanges in the contract, the
 * fixture API does the same), sends campaign steps whose day came, marks a published round's
 * results as sent, and writes the digests that fell due.
 */
import { isPeriodGrant, modulesOf } from '@pareto/parking';
import { crewNews, welcomesDue, audienceOf, campaignNews, campaignOf, digestEmail, dueSteps, emailPreferenceOf, markSent, newsFromChanges, notify, resultsSent, roundForNews, type News } from '@pareto/parking/contract';
import type { Notification, Round } from '@pareto/parking/types';
import type { Service, Who } from './service.js';
import { at, ms } from './util.js';

export function notifyEmployee(svc: Service, news: News): Notification {
  const employee = svc.employee(news.employeeId);
  // The e-mail id is taken only when an e-mail is written, so the counter has no holes.
  const { notification, email } = notify(news, { employee, config: svc.config, now: svc.now, id: svc.db.nextId('N-'), emailId: '' });
  svc.db.put('notifications', notification);
  if (email) svc.db.put('outbox', { ...email, id: svc.db.nextId('MAIL-') });
  return notification;
}

/** Sends one campaign step (announce or reminder) to its audience, or to the given people; returns the notification ids. */
export function sendCampaignStep(svc: Service, round: Round, step: 'announce' | 'reminder', people: string[]): string[] {
  const offer = svc.db.get('offers', round.offerId);
  const ids: string[] = [];
  for (const id of people) {
    const e = svc.db.get('employees', id);
    if (!e) continue;
    ids.push(notifyEmployee(svc, campaignNews(round, step, e, offer)).id);
  }
  return ids;
}

/** What a round's campaign reads: the site's people, the requests of the round or its offer, the offer's attributions (ST10b: slices). */
export const campaignData = (svc: Service, round: Round) => {
  const byId = new Map([...svc.db.sliceMany('requests', 'round', (r) => r.roundId, [round.id]), ...svc.db.sliceMany('requests', 'offer', (r) => r.offerId, [round.offerId])].map((r) => [r.id, r]));
  const grants = (svc.db.by('grants', 'period', (g) => (isPeriodGrant(g) ? 'p' : undefined)).get('p') ?? []).filter((g) => g.offerId === round.offerId);
  return { employees: svc.db.all('employees'), requests: [...byId.values()], grants, carParks: svc.db.all('carParks') };
};

export function afterWrite(svc: Service, who: Who): void {
  // 1. Decisions and desk messages made by this write.
  const requests = svc.db.changesOf('requests');
  const newMessages = svc.db.changesOf('messages').filter((c) => !c.before).map((c) => c.after);
  if (requests.length || newMessages.length) {
    const touched = new Set(newMessages.map((m) => m.requestId));
    const all = [...requests, ...[...touched].filter((id) => !requests.some((r) => r.after.id === id)).flatMap((id) => (svc.db.get('requests', id) ? [{ before: svc.db.get('requests', id), after: svc.db.get('requests', id)! }] : []))];
    const self = who.kind === 'employee' ? who.employee.id : undefined;
    const news = newsFromChanges(all, newMessages, { offerOf: (r) => svc.db.get('offers', r.offerId), employee: (id) => svc.db.get('employees', id), round: (id) => roundForNews(svc.db.get('rounds', id)), carParkName: (id) => svc.db.get('carParks', id)?.name }, self);
    // Run 5 H-04 (K-02b rule): news about a request a desk user made for the person is signed by the desk.
    const byDesk = (n: (typeof news)[number]) => !n.from && who.kind === 'desk' && !!n.requestId && !!svc.db.get('requests', n.requestId)?.madeBy;
    for (const n of news) notifyEmployee(svc, byDesk(n) ? { ...n, from: 'desk' } : n);
    // A round published by this write: its results step reads sent.
    for (const { before, after } of svc.db.changesOf('rounds')) {
      if (after.kind !== 'yearly' || after.status !== 'published' || before?.status === 'published') continue;
      const reached = news.filter((n) => n.roundId === after.id && n.kind === 'decision').length;
      svc.db.put('rounds', { ...after, campaign: resultsSent(campaignOf(after, svc.db.get('offers', after.offerId)), svc.now, reached) });
    }
  }
  // 1b. U5: crew changes made by this write (a passenger confirmed or left): the crew hears it.
  const crews = svc.db.changesOf('crews');
  if (crews.length) {
    const standardChf = (crew: { grantId?: string }) => {
      const g = crew.grantId ? svc.db.get('grants', crew.grantId) : undefined;
      // Sites (10 Dec): one yearly offer per site, so the one listing the crew's car park.
      const permits = svc.db.all('offers').filter((o) => o.type === 'yearlyPermit' && o.active);
      const permit = permits.find((o) => !!g?.carParkId && o.carParkIds.includes(g.carParkId)) ?? permits[0];
      return permit?.price ? ((g?.carParkId ? permit.price.byCarPark?.[g.carParkId] : undefined) ?? permit.price.chf) : undefined;
    };
    for (const n of crewNews(crews, { employee: (id) => svc.db.get('employees', id), standardChf }, svc.today())) notifyEmployee(svc, n);
  }
  // 2. Campaign steps whose day came (the clock moved, or the desk saved a date for today).
  const today = svc.today();
  // Perf (14 Dec): only yearly rounds run campaigns; the daily rounds (one per site and day) are skipped by index.
  for (const round of [...(svc.db.by('rounds', 'kind', (r) => r.kind).get('yearly') ?? [])]) {
    for (const d of dueSteps(round, today)) {
      const people = audienceOf(round, d, campaignData(svc, round));
      sendCampaignStep(svc, round, d.step as 'announce' | 'reminder', people);
      const now = svc.db.get('rounds', round.id)!;
      svc.db.put('rounds', { ...now, campaign: markSent(now.campaign!, d.id, svc.now, people.length) });
    }
  }
  // 2b. Q3: joiners whose first day is 5 working days away get the "first day is coming" mail.
  // Perf (14 Dec): only the welcome notifications (indexed), not every notification, on every write.
  const welcomes = svc.db.by('notifications', 'kind', (n) => n.kind).get('welcome') ?? [];
  const cal = svc.holidays;
  // Only people whose first day is still ahead (indexed by first day), not all staff.
  const joiners = [...svc.db.by('employees', 'firstDay', (e) => e.employment?.from).entries()].filter(([d]) => d > today).flatMap(([, list]) => list);
  for (const n of welcomesDue(joiners, welcomes, today, (d) => cal.isWorkingDay(d), modulesOf(svc.config).parking)) notifyEmployee(svc, n);
  // 3. Digests: once the day's digest time passed, one e-mail with what was not mailed yet.
  writeDigests(svc);
}

function writeDigests(svc: Service): void {
  const cfg = svc.config.notifications;
  const time = cfg?.digestAt ?? '17:00';
  const dueAt = at(svc.today(), time);
  if (ms(svc.now) < ms(dueAt)) return;
  // Perf (14 Dec): the notifications not mailed yet (indexed), not every notification, on every write.
  const unmailed = svc.db.by('notifications', 'unmailed', (n) => (n.emailedAt ? undefined : 'u')).get('u') ?? [];
  const pending = unmailed.filter((n) => ms(n.at) <= ms(dueAt));
  if (!pending.length) return;
  const byPerson = new Map<string, Notification[]>();
  for (const n of pending) byPerson.set(n.employeeId, [...(byPerson.get(n.employeeId) ?? []), n]);
  for (const [id, list] of byPerson) {
    const e = svc.db.get('employees', id);
    if (!e || emailPreferenceOf(e, svc.config) !== 'digest') continue;
    const mail = digestEmail(e, list, svc.db.nextId('MAIL-'), svc.now);
    if (!mail) continue;
    svc.db.put('outbox', mail);
    for (const n of list) svc.db.put('notifications', { ...n, emailedAt: svc.now });
  }
}
