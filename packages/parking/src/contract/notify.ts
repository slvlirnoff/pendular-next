/**
 * P5: news for employees (M10) and the e-mails the tool would send. One function, `notify()`,
 * turns a piece of news into a `Notification` (every language) and, per the person's e-mail
 * preference, an `OutboxEmail` in their language. The demo sends nothing: the e-mail waits in the
 * outbox the desk reads.
 *
 * Builders make the news of each event (`decisionNews`, `deskMessageNews`, `campaignNews`, …);
 * `newsFromChanges` finds the news a write made (decisions, desk messages), so the API and the
 * fixture API tell people the same things without each route calling it. Tasks with events of
 * their own (P3 grant actions, P6 closures, P7 statements, P9 desk thread) build a `News` and call
 * `notify()` through their side's helper (API: `notifyEmployee(svc, news)` in apps/parking-api/src/notify.ts).
 *
 * Privacy (T14): news is about the person only. Builders never name a colleague or a desk user.
 */
import type {
  CampaignMessage,
  CampaignOutcome,
  CompanyConfig,
  Decision,
  EmailPreference,
  Employee,
  EmployeeId,
  IsoDate,
  IsoDateTime,
  Lang,
  Localized,
  Notification,
  NotificationKind,
  Offer,
  OutboxEmail,
  ParkingRequest,
  RequestMessage,
  Round,
} from '../types.js';
import { addDays } from '../engine/dates.js';
import { appealOf } from '../config.js';
import { fmtChf, fmtDate } from '../format.js';

export const NOTIFY_LANGS: Lang[] = ['fr', 'en', 'de', 'it'];

/** A piece of news for one person, before it is stored (ids and times come from `notify`). */
export interface News {
  employeeId: EmployeeId;
  kind: NotificationKind;
  title: Localized;
  body: Localized;
  requestId?: string;
  grantId?: string;
  roundId?: string;
  closureId?: string;
  /** F5-F7: the fleet booking, trip or claim the news is about. */
  fleetBookingId?: string;
  tripId?: string;
  claimId?: string;
  action?: Notification['action'];
  /** Campaign mails are counted per round in the outbox filter. */
  emailRoundId?: string;
  /** Mailed even when the person chose a digest (a result, an offered space waiting on an answer). */
  urgent?: boolean;
  /** B4: signed by the desk or by Pendular; absent = by kind (`senderOf`). */
  from?: Notification['from'];
}

/** Kinds of news a desk user makes; every other kind is the tool's own (signed Pendular). */
const DESK_KINDS = new Set<NotificationKind>(['deskMessage', 'deskAction', 'campaign', 'reminder', 'decision']);

/** B4 (Y2): who signs a piece of news: the mobility desk, or Pendular when nobody at the desk did anything. */
export function senderOf(n: Pick<Notification, 'kind' | 'from'>): 'desk' | 'pendular' {
  return n.from ?? (DESK_KINDS.has(n.kind) ? 'desk' : 'pendular');
}

export interface NotifyCtx {
  employee: Employee;
  config: Pick<CompanyConfig, 'notifications'>;
  now: IsoDateTime;
  /** The new notification's id, and the e-mail's when one is written. */
  id: string;
  emailId: string;
}

/** The person's e-mail choice: theirs, else the company's default, else one e-mail per piece of news. */
export function emailPreferenceOf(e: Employee, config: Pick<CompanyConfig, 'notifications'>): EmailPreference {
  return e.notify?.email ?? config.notifications?.defaultEmail ?? 'each';
}

const pick = (l: Localized, lang: Lang): string => l[lang] ?? l.fr;

/**
 * Makes the notification and, when the person's preference says so, the e-mail. "each": now;
 * "digest": later, in one e-mail (`digestEmail`), unless the news is urgent; "off": never.
 */
export function notify(news: News, ctx: NotifyCtx): { notification: Notification; email: OutboxEmail | null } {
  const pref = emailPreferenceOf(ctx.employee, ctx.config);
  const mailNow = pref === 'each' || (pref === 'digest' && !!news.urgent);
  const notification: Notification = {
    id: ctx.id,
    employeeId: news.employeeId,
    at: ctx.now,
    kind: news.kind,
    title: news.title,
    body: withoutEcho(news.title, news.body),
    ...(news.requestId ? { requestId: news.requestId } : {}),
    ...(news.grantId ? { grantId: news.grantId } : {}),
    ...(news.roundId ? { roundId: news.roundId } : {}),
    ...(news.closureId ? { closureId: news.closureId } : {}),
    ...(news.fleetBookingId ? { fleetBookingId: news.fleetBookingId } : {}),
    ...(news.tripId ? { tripId: news.tripId } : {}),
    ...(news.claimId ? { claimId: news.claimId } : {}),
    ...(news.action ? { action: news.action } : {}),
    ...(news.from ? { from: news.from } : {}),
    ...(mailNow ? { emailedAt: ctx.now } : {}),
  };
  const email = mailNow ? emailOf(notification, ctx.employee, ctx.emailId, ctx.now, news.emailRoundId ?? news.roundId, ctx.config.notifications?.appUrl) : null;
  return { notification, email };
}

const HELLO: Localized = { fr: 'Bonjour {firstName},', en: 'Hello {firstName},', de: 'Guten Tag {firstName},', it: 'Buongiorno {firstName},' };
const FOOTER: Localized = {
  fr: 'Vous recevez cet e-mail pour les nouvelles du bureau de la mobilité. Modifiez ce choix dans Pendular, Réglages.',
  en: 'You get this e-mail for news from the mobility desk. Change this in Pendular, Settings.',
  de: 'Sie erhalten diese E-Mail für Neuigkeiten des Mobilitätsbüros. Ändern Sie das in Pendular, Einstellungen.',
  it: 'Riceve questa e-mail per le novità dell’ufficio mobilità. Lo cambi in Pendular, Impostazioni.',
};
const SIGN: Localized = { fr: 'Le bureau de la mobilité', en: 'The mobility desk', de: 'Das Mobilitätsbüro', it: 'L’ufficio mobilità' };
const SIGN_TOOL: Localized = { fr: 'Pendular', en: 'Pendular', de: 'Pendular', it: 'Pendular' };

/** The e-mail of one notification, in the person's language. */
export function emailOf(n: Notification, e: Employee, id: string, at: IsoDateTime, roundId?: string, appUrl?: string): OutboxEmail {
  const lang = e.language;
  const lines = [fill(pick(HELLO, lang), { firstName: e.firstName }), '', pick(n.body, lang), ''];
  // Run 5 W1: one action line, the label as the button text; W2: the line carries the link.
  if (n.action) lines.push(`→ ${pick(n.action.label, lang)}${lang === 'fr' ? '\u202f:' : ':'} ${newsLink(n, appUrl)}`, '');
  lines.push(pick(senderOf(n) === 'desk' ? SIGN : SIGN_TOOL, lang), '', '—', pick(FOOTER, lang));
  return { id, employeeId: e.id, to: e.email, lang, subject: pick(n.title, lang), body: lines.join('\n'), at, notificationId: n.id, ...(roundId ? { roundId } : {}) };
}

/** The demo's employee app address, when the company sets none (`notifications.appUrl`). */
export const DEMO_APP_URL = 'https://pendular.demo/';

const seg = (...parts: string[]) => '#/' + parts.map(encodeURIComponent).join('/');

/** W2: where a piece of news opens in the employee app (hash path), the same place its card links to. */
export function newsPath(n: Pick<Notification, 'kind' | 'action' | 'requestId' | 'fleetBookingId' | 'tripId'>): string {
  const a = n.action;
  if (n.kind === 'deskMessage' && !n.requestId && !a?.requestId) return seg('me', 'messages');
  if (n.kind === 'carpool' && !n.requestId) return a?.kind === 'request' ? seg('today', 'days', 'book') : seg('commute', 'carpool');
  const req = (id?: string) => seg('benefits', 'requests', ...(id ? [id] : []));
  if (n.kind === 'survey') return a?.kind === 'weekCheck' ? seg('me', 'week') : seg('me', 'survey');
  if (!a) return req(n.requestId);
  if (a.kind === 'request') return seg('benefits', 'ask');
  if (a.kind === 'statement') return seg('benefits', 'payments');
  if (a.kind === 'claim') return seg('trips', 'claims');
  if (a.kind === 'fleetBooking' && n.fleetBookingId) return seg('trips', 'booking', n.fleetBookingId);
  if (a.kind === 'trip') return n.tripId ? seg('trips', n.tripId) : seg('trips', 'mine');
  return req(a.requestId ?? n.requestId);
}

/** The full link of a piece of news for an e-mail. */
export function newsLink(n: Pick<Notification, 'kind' | 'action' | 'requestId' | 'fleetBookingId' | 'tripId'>, appUrl?: string): string {
  const base = (appUrl?.trim() || DEMO_APP_URL).replace(/\/?$/, '/');
  return `${base}${newsPath(n)}`;
}

/**
 * W2 (run 5): the body does not open with the title's first words again ("Accordé : Parking
 * occasionnel" then "Accordé : ven. 11 décembre"): the repeated head is dropped from the body.
 */
export function withoutEcho(title: Localized, body: Localized): Localized {
  const out = { ...body } as Record<string, string | undefined>;
  for (const lang of NOTIFY_LANGS) {
    const t = title[lang];
    const b = body[lang];
    if (!t || !b) continue;
    const head = t.split(/\s*[:\u202f]\s*:|\s*:/)[0]!.trim();
    if (!head || head === t.trim()) continue;
    const m = b.match(new RegExp(`^${head.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\u00a0\\u202f]*:\\s*`));
    if (!m) continue;
    const rest = b.slice(m[0].length);
    if (rest) out[lang] = rest.charAt(0).toLocaleUpperCase() + rest.slice(1);
  }
  return out as Localized;
}

const DIGEST_SUBJECT: Localized = { fr: 'Vos nouvelles du bureau de la mobilité', en: 'Your news from the mobility desk', de: 'Ihre Neuigkeiten vom Mobilitätsbüro', it: 'Le sue novità dall’ufficio mobilità' };

/** One e-mail for the news a digest person has not been mailed yet; null when there is none. */
export function digestEmail(e: Employee, pending: Notification[], id: string, at: IsoDateTime): OutboxEmail | null {
  if (!pending.length) return null;
  const lang = e.language;
  const items = [...pending].sort((a, b) => a.at.localeCompare(b.at)).flatMap((n) => [`• ${pick(n.title, lang)}`, `  ${pick(n.body, lang)}`, '']);
  const body = [fill(pick(HELLO, lang), { firstName: e.firstName }), '', ...items, pick(SIGN, lang), '', '—', pick(FOOTER, lang)].join('\n');
  return { id, employeeId: e.id, to: e.email, lang, subject: pick(DIGEST_SUBJECT, lang), body, at, digest: true };
}

/**
 * U5: the digests still to go out today, as they stand (one per person who chose a daily e-mail and
 * has news not mailed yet), dated at the digest time. Listed in the outbox with `scheduled`.
 */
export function scheduledDigests(employees: Employee[], notifications: Notification[], config: Pick<CompanyConfig, 'notifications'>, dueAt: IsoDateTime): OutboxEmail[] {
  const pending = notifications.filter((n) => !n.emailedAt && n.at <= dueAt);
  const byPerson = new Map<string, Notification[]>();
  for (const n of pending) byPerson.set(n.employeeId, [...(byPerson.get(n.employeeId) ?? []), n]);
  const out: OutboxEmail[] = [];
  for (const e of employees) {
    const list = byPerson.get(e.id);
    if (!list || emailPreferenceOf(e, config) !== 'digest') continue;
    const mail = digestEmail(e, list, `DIGEST-${e.id}`, dueAt);
    if (mail) out.push({ ...mail, scheduled: true });
  }
  return out;
}

/** Fills `{name}` placeholders; unknown ones stay as written. */
export function fill(s: string, vars: Record<string, string | number | undefined>): string {
  return s.replace(/\{(\w+)\}/g, (all, k: string) => (vars[k] === undefined ? all : String(vars[k])));
}

/** A localized text with placeholders filled per language (dates written in each language). */
export function fillLocalized(l: Localized, vars: (lang: Lang) => Record<string, string | number | undefined>): Localized {
  const out = {} as Localized;
  for (const lang of NOTIFY_LANGS) if (l[lang] !== undefined) (out as Record<Lang, string>)[lang] = fill(l[lang]!, vars(lang));
  return out;
}

/** "28 December" in the language, for sentences. */
export function longDate(d: IsoDate, lang: Lang): string {
  return new Intl.DateTimeFormat(`${lang}-CH`, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`));
}

const each = (f: (lang: Lang) => string): Localized => ({ fr: f('fr'), en: f('en'), de: f('de'), it: f('it') });
const name = (o: Pick<Offer, 'name'> | undefined, lang: Lang) => (o ? pick(o.name, lang) : '');

// ---------------------------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------------------------

const DECISION_TITLE: Record<Exclude<Decision['outcome'], 'needsCheck'>, Localized> = {
  granted: { fr: 'Accordé : {offer}', en: 'Attributed: {offer}', de: 'Bewilligt: {offer}', it: 'Concesso: {offer}' },
  refused: { fr: 'Pas accordé : {offer}', en: 'Not attributed: {offer}', de: 'Nicht bewilligt: {offer}', it: 'Non concesso: {offer}' },
  waitlisted: { fr: 'Liste d’attente : {offer}', en: 'Waitlist: {offer}', de: 'Warteliste: {offer}', it: 'Lista d’attesa: {offer}' },
};
const SEE: Localized = { fr: 'Voir ma demande', en: 'See my request', de: 'Meinen Antrag ansehen', it: 'Vedere la mia richiesta' };
const APPEAL: Localized = { fr: 'Faire recours', en: 'Appeal', de: 'Einsprache erheben', it: 'Fare ricorso' };

/**
 * ST1 (Cyprien 15 Dec 2026): a waitlisted day closed before it started without a space. A short
 * notice; nothing for the desk.
 */
export function waitlistClosedNews(c: { requestId: string; employeeId: EmployeeId; dates: IsoDate[] }, carParkName?: string): News {
  const days = (lang: Lang) => c.dates.map((d) => longDate(d, lang)).join(', ');
  const at = (lang: Lang) => (carParkName ? { fr: ` (${carParkName})`, en: ` (${carParkName})`, de: ` (${carParkName})`, it: ` (${carParkName})` }[lang] : '');
  return {
    employeeId: c.employeeId,
    kind: 'decision',
    from: 'pendular',
    requestId: c.requestId,
    action: { kind: 'open', requestId: c.requestId, label: SEE },
    title: { fr: 'Aucune place libérée', en: 'No space came free', de: 'Kein Platz frei geworden', it: 'Nessun posto liberato' },
    body: each((lang) =>
      ({
        fr: `${days(lang)}${at(lang)} : aucune place ne s’est libérée. La liste d’attente est close.`,
        en: `${days(lang)}${at(lang)}: no space came free. The waiting list is closed.`,
        de: `${days(lang)}${at(lang)}: Es wurde kein Platz frei. Die Warteliste ist geschlossen.`,
        it: `${days(lang)}${at(lang)}: non si è liberato alcun posto. La lista d’attesa è chiusa.`,
      })[lang],
    ),
  };
}

/** The round outcome a request's decision reads as in campaign messages. */
export function outcomeOf(r: Pick<ParkingRequest, 'decision'>): CampaignOutcome | null {
  const o = r.decision?.outcome;
  return o === 'granted' || o === 'waitlisted' || o === 'refused' ? o : null;
}

/** Last day to appeal a decision: publish day (or decision day) plus the offer's window (Q3); none when the offer has no appeal. */
export function appealUntilOf(round: Pick<Round, 'publishedAt' | 'campaign'> | undefined, offer: Pick<Offer, 'type' | 'appeal'> | undefined, decidedOn: IsoDate): IsoDate | undefined {
  const days = offer ? appealOf(offer).withinDays : round?.campaign?.appealWithinDays;
  return days === undefined ? undefined : addDays((round?.publishedAt ?? decidedOn).slice(0, 10), days);
}

/**
 * The news of a decision: the offer's name and the sentence the person reads in the app. A round
 * result with a campaign message for its outcome uses that message, filled for the person.
 */
export function decisionNews(r: ParkingRequest, offer: Offer | undefined, e: Pick<Employee, 'firstName'>, round?: Round, carParkName?: (id: string) => string | undefined): News | null {
  const d = r.decision;
  if (!d || d.outcome === 'needsCheck') return null;
  const campaignMsg = round && r.roundId === round.id && d.by === 'system' ? round.campaign?.results?.[d.outcome] : undefined;
  const appealable = d.outcome !== 'granted' && !!offer && (offer.appeal?.allowed ?? ['yearlyPermit', 'monthlyPermit', 'temporaryPermit'].includes(offer.type));
  const action: Notification['action'] = appealable && round && !r.appeal ? { kind: 'appeal', requestId: r.id, label: APPEAL } : { kind: 'open', requestId: r.id, label: SEE };
  const base = { employeeId: r.employeeId, kind: 'decision' as const, from: d.by !== 'system' || (round && r.roundId === round.id && round.publishedBy) ? ('desk' as const) : ('pendular' as const), requestId: r.id, action, ...(round && r.roundId === round.id ? { roundId: round.id } : {}), urgent: !!campaignMsg };
  if (campaignMsg) {
    const until = appealUntilOf(round, offer, d.at.slice(0, 10));
    const place = r.placement?.rank;
    const cp = r.placement?.carParkId ?? r.carParkId ?? offer?.carParkIds[0];
    const year = (r.period?.from ?? round?.covers.from ?? d.at).slice(0, 4);
    const filled = fillCampaign(campaignMsg, (lang) => ({ firstName: e.firstName, place, appealUntil: until ? longDate(until, lang) : undefined, offer: name(offer, lang), year, carPark: (cp ? carParkName?.(cp) : undefined) ?? cp ?? '' }));
    return { ...base, title: filled.subject, body: filled.body };
  }
  // The desk's own reason goes with the sentence, as the confirm dialog promised (B8 Y9, run 4 D-04).
  const reason = d.by !== 'system' ? d.reason?.trim() : undefined;
  const body = reason && !Object.values(d.sentence).some((x) => x?.trim() === reason) ? each((lang) => `${pick(d.sentence, lang)}\n${pick(DESK_WROTE, lang).replace('{reason}', reason)}`) : d.sentence;
  return { ...base, title: fillLocalized(DECISION_TITLE[d.outcome], (lang) => ({ offer: name(offer, lang) })), body };
}
const DESK_WROTE: Localized = { fr: 'Le bureau a écrit : « {reason} »', en: 'The desk wrote: “{reason}”', de: 'Das Büro schrieb: «{reason}»', it: 'L’ufficio ha scritto: «{reason}»' };

export function fillCampaign(m: CampaignMessage, vars: (lang: Lang) => Record<string, string | number | undefined>): CampaignMessage {
  return { subject: fillLocalized(m.subject, vars), body: fillLocalized(m.body, vars) };
}

// ---------------------------------------------------------------------------------------------
// Desk messages on a request (T18)
// ---------------------------------------------------------------------------------------------

const MSG_TITLE: Record<RequestMessage['kind'], Localized> = {
  text: { fr: 'Le bureau de la mobilité vous a écrit', en: 'The mobility desk wrote to you', de: 'Das Mobilitätsbüro hat Ihnen geschrieben', it: 'L’ufficio mobilità le ha scritto' },
  clarify: { fr: 'Une question du bureau de la mobilité', en: 'A question from the mobility desk', de: 'Eine Frage des Mobilitätsbüros', it: 'Una domanda dell’ufficio mobilità' },
  askDocument: { fr: 'Un document à envoyer', en: 'A document to send', de: 'Ein Dokument einzureichen', it: 'Un documento da inviare' },
  offerSpace: { fr: 'Une place vous est proposée', en: 'A space is offered to you', de: 'Ihnen wird ein Platz angeboten', it: 'Le viene proposto un posto' },
};
const MSG_ACTION: Record<RequestMessage['kind'], { kind: NonNullable<Notification['action']>['kind']; label: Localized }> = {
  text: { kind: 'open', label: { fr: 'Lire et répondre', en: 'Read and answer', de: 'Lesen und antworten', it: 'Leggere e rispondere' } },
  clarify: { kind: 'open', label: { fr: 'Répondre', en: 'Answer', de: 'Antworten', it: 'Rispondere' } },
  askDocument: { kind: 'sendDocument', label: { fr: 'Envoyer le document', en: 'Send the document', de: 'Dokument senden', it: 'Inviare il documento' } },
  offerSpace: { kind: 'answerOffer', label: { fr: 'Accepter ou refuser', en: 'Accept or decline', de: 'Annehmen oder ablehnen', it: 'Accettare o rifiutare' } },
};
const ABOUT: Localized = { fr: 'Au sujet de : {offer}.', en: 'About: {offer}.', de: 'Betrifft: {offer}.', it: 'Riguardo a: {offer}.' };

const OFFERED: Localized = { fr: 'Place proposée : {carPark}, {when}.', en: 'Space offered: {carPark}, {when}.', de: 'Angebotener Platz: {carPark}, {when}.', it: 'Posto proposto: {carPark}, {when}.' };
const OTHER_SITE: Localized = { fr: '{carPark} (autre site : {site})', en: '{carPark} (other site: {site})', de: '{carPark} (anderer Standort: {site})', it: '{carPark} (altra sede: {site})' };
const PRICE: Record<'month' | 'year' | 'day', Localized> = {
  month: { fr: 'Prix : {chf} par mois.', en: 'Price: {chf} a month.', de: 'Preis: {chf} pro Monat.', it: 'Prezzo: {chf} al mese.' },
  year: { fr: 'Prix : {chf} par an.', en: 'Price: {chf} a year.', de: 'Preis: {chf} pro Jahr.', it: 'Prezzo: {chf} all’anno.' },
  day: { fr: 'Prix : {chf} par jour.', en: 'Price: {chf} a day.', de: 'Preis: {chf} pro Tag.', it: 'Prezzo: {chf} al giorno.' },
};
const PRICE_FREE: Localized = { fr: 'Gratuit.', en: 'Free.', de: 'Gratis.', it: 'Gratuito.' };
const SPAN: Localized = { fr: 'du {from} au {to}', en: '{from} to {to}', de: '{from} bis {to}', it: 'dal {from} al {to}' };

/** R5 (N-04): where and when an offered space is, in words ("Lausanne HQ garage, Mon 14 Dec to Fri 18 Dec"). */
function offeredLine(p: NonNullable<RequestMessage['proposal']>, carParkName: string, lang: Lang): string {
  const day = (d: string) => fmtDate(d, lang, { weekday: 'short', month: 'short' }).replace(/,/g, '');
  const when = p.dates?.length
    ? p.dates.length <= 5 ? p.dates.map(day).join(', ') : pick(SPAN, lang).replace('{from}', day(p.dates[0]!)).replace('{to}', day(p.dates[p.dates.length - 1]!))
    : p.period ? pick(SPAN, lang).replace('{from}', day(p.period.from)).replace('{to}', day(p.period.to)) : '';
  const where = p.otherSite ? pick(OTHER_SITE, lang).replace('{carPark}', carParkName).replace('{site}', p.otherSite) : carParkName;
  const line = pick(OFFERED, lang).replace('{carPark}', where).replace(when ? '{when}' : ', {when}', when);
  // M2: a permit offered at a car park says its price there.
  if (!p.price) return line;
  const price = p.price.unit === 'free' || p.price.chf === 0 ? pick(PRICE_FREE, lang) : pick(PRICE[p.price.unit === 'year' ? 'year' : p.price.unit === 'day' ? 'day' : 'month'], lang).replace('{chf}', fmtChf(p.price.chf));
  return `${line} ${price}`;
}

/** The news of a desk message: its text as written, and the one thing to do. Never names the desk user. Signed by the desk. */
export function deskMessageNews(m: RequestMessage, r: ParkingRequest, offer: Offer | undefined, carParkName?: (id: string) => string | undefined): News | null {
  if (m.from !== 'desk') return null;
  const about = fillLocalized(ABOUT, (lang) => ({ offer: name(offer, lang) }));
  const text = m.body.trim();
  const p = m.kind === 'offerSpace' ? m.proposal : undefined;
  const body = each((lang) => [p ? offeredLine(p, carParkName?.(p.carParkId) ?? p.carParkId, lang) : '', text, pick(about, lang)].filter(Boolean).join('\n'));
  const a = MSG_ACTION[m.kind];
  return { employeeId: r.employeeId, kind: m.kind === 'offerSpace' ? 'waitlistOffer' : 'deskMessage', title: MSG_TITLE[m.kind], body, requestId: r.id, action: { kind: a.kind, requestId: r.id, label: a.label }, urgent: m.kind === 'offerSpace', from: 'desk' };
}

// ---------------------------------------------------------------------------------------------
// What a write changed
// ---------------------------------------------------------------------------------------------

export interface ChangeLookups {
  offerOf(r: ParkingRequest): Offer | undefined;
  employee(id: EmployeeId): Employee | undefined;
  round(id: string): Round | undefined;
  /** B8 (Y9): the car park's name, for `{carPark}` in round result news. */
  carParkName?(id: string): string | undefined;
}

/**
 * The news a write made: each request whose decision changed (a new outcome or a new decision
 * time), and each new desk message. `self` = the employee who made the write: they see their own
 * result on screen, so they get no news of it.
 */
export function newsFromChanges(
  requests: { before: Pick<ParkingRequest, 'decision'> | undefined; after: ParkingRequest }[],
  newMessages: RequestMessage[],
  look: ChangeLookups,
  self?: EmployeeId,
): News[] {
  const out: News[] = [];
  for (const m of newMessages) {
    if (m.from !== 'desk') continue;
    const r = requests.find((x) => x.after.id === m.requestId)?.after;
    if (!r || r.employeeId === self) continue;
    const n = deskMessageNews(m, r, look.offerOf(r), look.carParkName);
    if (n) out.push(n);
  }
  for (const { before, after } of requests) {
    const d = after.decision;
    if (!d || after.employeeId === self) continue;
    const was = before?.decision;
    if (was && was.at === d.at && was.outcome === d.outcome) continue;
    // U5: days the desk booked for the person at once are told by the desk's own news ("the desk booked …").
    if (after.madeBy && after.dates?.length && d.outcome === 'granted' && d.at === after.createdAt) continue;
    const e = look.employee(after.employeeId);
    if (!e) continue;
    const n = decisionNews(after, look.offerOf(after), e, after.roundId ? look.round(after.roundId) : undefined, look.carParkName);
    if (n) out.push(n);
  }
  return out;
}

/** A person's news, newest first; unread first on Home (`homeNews`). */
export function notificationList(all: Notification[], employeeId: EmployeeId): { items: Notification[]; unread: number } {
  const items = all.filter((n) => n.employeeId === employeeId).sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  return { items, unread: items.filter((n) => !n.readAt).length };
}

/** Home's news: every unread one, then the three latest read ones (folded on screen). */
export function homeNews(all: Notification[], employeeId: EmployeeId): Notification[] {
  const { items } = notificationList(all, employeeId);
  return [...items.filter((n) => !n.readAt), ...items.filter((n) => n.readAt).slice(0, 3)];
}

/** Marks the person's news read (the ids, or all of them); returns only those that changed. */
export function markNewsRead(all: Notification[], employeeId: EmployeeId, at: IsoDateTime, ids?: string[]): Notification[] {
  const only = ids ? new Set(ids) : null;
  return all.filter((n) => n.employeeId === employeeId && !n.readAt && (!only || only.has(n.id))).map((n) => ({ ...n, readAt: at }));
}

/** The outbox, newest first, filtered by person or round. */
export function outboxList(all: OutboxEmail[], q: { employeeId?: string | null; roundId?: string | null }): OutboxEmail[] {
  return all.filter((m) => (!q.employeeId || m.employeeId === q.employeeId) && (!q.roundId || m.roundId === q.roundId)).sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
}
