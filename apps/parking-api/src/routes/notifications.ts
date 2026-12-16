/** P5: the employee's news and e-mail settings (M10), the desk's outbox, and round campaigns (M6). */
import { campaignOf, campaignProblem, campaignView, cleanCampaign, firstStored, markNewsRead, notAskedOf, movedClose, notificationList, outboxList, remindProblem, scheduledDigests } from '@pareto/parking/contract';
import type { Lang, RoundCampaign } from '@pareto/parking/types';
import { badRequest, conflict } from '../service.js';
import { campaignData, sendCampaignStep } from '../notify.js';
import { at, ms } from '../util.js';
import type { Handlers } from './router.js';

const PREFS = ['each', 'digest', 'off'];

export const notificationRoutes: Handlers = {
  'GET /api/me/notifications': ({ svc, who }) => notificationList(svc.notificationsOf(svc.employeeOf(who).id), svc.employeeOf(who).id),

  'POST /api/me/notifications/read': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    if (body?.ids !== undefined && (!Array.isArray(body.ids) || body.ids.some((x) => typeof x !== 'string'))) badRequest('ids is a list of notification ids');
    for (const n of markNewsRead(svc.db.all('notifications'), e.id, svc.now, body?.ids)) svc.db.put('notifications', n);
    return notificationList(svc.db.all('notifications'), e.id);
  },

  'GET /api/me/settings': ({ svc, who }) => {
    const e = svc.employeeOf(who);
    return { email: e.notify?.email ?? svc.config.notifications?.defaultEmail ?? 'each', language: e.language };
  },

  'PUT /api/me/settings': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    if (!body || typeof body !== 'object') badRequest('Send email and/or language');
    if (body.email !== undefined && !PREFS.includes(body.email)) badRequest(`email is one of ${PREFS.join(', ')}`);
    const langs: Lang[] = svc.db.meta.company.languages?.length ? svc.db.meta.company.languages : ['fr', 'en', 'de', 'it'];
    if (body.language !== undefined && !langs.includes(body.language)) badRequest(`language is one of ${langs.join(', ')}`);
    const next = svc.db.put('employees', { ...e, ...(body.email ? { notify: { email: body.email } } : {}), ...(body.language ? { language: body.language } : {}) });
    return { email: next.notify?.email ?? svc.config.notifications?.defaultEmail ?? 'each', language: next.language };
  },

  'GET /api/desk/outbox': ({ svc, who, query }) => {
    svc.deskRead(who);
    // U5: today's digests not sent yet are listed too (scheduled, with their send time). ST10c: from the news not mailed (one slice).
    const dueAt = at(svc.today(), svc.config.notifications?.digestAt ?? '17:00');
    const scheduled = ms(svc.now) < ms(dueAt) && !query.get('roundId') ? scheduledDigests(svc.db.all('employees'), svc.db.by('notifications', 'unmailed', (n) => (n.emailedAt ? undefined : 'u')).get('u') ?? [], svc.config, svc.now).map((m) => ({ ...m, at: dueAt })) : [];
    return outboxList([...svc.db.all('outbox'), ...scheduled], { employeeId: query.get('employeeId'), roundId: query.get('roundId') });
  },

  'GET /api/rounds/:id/campaign': ({ svc, who, params }) => {
    svc.deskRead(who);
    const r = svc.round(params.id);
    return campaignView(r, campaignData(svc, r), svc.db.get('offers', r.offerId), (e) => svc.nameOf(e));
  },

  'PUT /api/rounds/:id/campaign': ({ svc, who, params, body }) => {
    svc.deskWrite(who);
    const r = svc.round(params.id);
    if (r.kind !== 'yearly') conflict('notYearly', 'Campaigns are for yearly rounds');
    const current = campaignOf(r, svc.db.get('offers', r.offerId));
    const problem = campaignProblem(body, current, svc.today());
    if (problem) badRequest(problem);
    const campaign: RoundCampaign = firstStored(r, cleanCampaign(body, current, r.id), svc.today());
    const moved = movedClose(r, campaign);
    if (moved && 'problem' in moved) badRequest(moved.problem);
    const saved = svc.db.put('rounds', { ...r, ...(moved && 'closesAt' in moved ? { closesAt: moved.closesAt } : {}), campaign });
    // A step dated today or earlier goes out with this save (afterWrite sends due steps).
    return campaignView(saved, campaignData(svc, saved), svc.db.get('offers', r.offerId), (e) => svc.nameOf(e));
  },

  'POST /api/rounds/:id/campaign/remind': ({ svc, who, params, body }) => {
    svc.deskWrite(who);
    const r = svc.round(params.id);
    if (r.kind !== 'yearly') conflict('notYearly', 'Campaigns are for yearly rounds');
    if (r.status === 'published') conflict('published', 'The round is published: its results went out');
    const notAsked = notAskedOf(r, campaignData(svc, r)).people.map((p) => p.employeeId);
    const ids = body?.employeeIds;
    if (ids !== undefined && (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string'))) badRequest('employeeIds is a list of employee ids');
    const people = ids ?? notAsked;
    for (const id of people) svc.employee(id);
    const blocked = remindProblem(r, ids ? 'all' : 'notAsked', svc.today());
    if (blocked) conflict(blocked.code, blocked.message);
    const sent = sendCampaignStep(svc, r, 'reminder', people);
    // The reminder joins the campaign's dates, sent now, so the calendar shows it.
    const today = svc.today();
    const c = firstStored(r, campaignOf(r), today);
    const campaign: RoundCampaign = { ...c, dates: [...c.dates, { id: `${r.id}-reminder-now-${svc.db.nextId('CR-')}`, step: 'reminder', on: today, audience: ids ? 'all' : 'notAsked', sentAt: svc.now, reached: sent.length }] };
    svc.db.put('rounds', { ...svc.round(r.id), campaign: { ...campaign, dates: campaign.dates.sort((a, b) => a.on.localeCompare(b.on)) } });
    return { reminded: sent.length, notificationIds: sent };
  },
};
