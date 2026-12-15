/**
 * P4: what M5 adds to the desk inbox, from the stored data only. Shared by the parking API and the
 * fixture API (`?mock=1`) so both answer the same tiles, lists and last contacts.
 *
 * - Waiting on employees: live requests whose next move is the person's (T18 `waitingOn`), oldest
 *   first, with "remind all" (one reminder a request per 24 h).
 * - Due this week: grant review dates, conditions not met, temporary grants and leaves ending
 *   (P3 terms), and contacts to call back (P2), from today to six days on; late ones stay.
 * - Calls to follow up: contacts with an open "call back".
 * - Desk threads waiting on the desk (P9).
 * - Last contact per person: the newest call or e-mail, request message or thread message.
 *
 * Texts are i18n keys (`TextRef`): `inbox.waiting.<what>`, `inbox.due.<kind>`, `inbox.remind.<why>`.
 */
import type { Contact, DeskThreadMessage, EmployeeId, Grant, IsoDate, IsoDateTime, Localized, ParkingRequest, RequestMessage, SiteId, TextRef } from '../types.js';
import { addDays, daysBetween } from '../engine/dates.js';
import type { InboxItem } from './dto.js';
import type { DueItem, InboxTiles, LastContact, RemindResult, ThreadSummary, WaitingItem } from './daily.js';
import type { News } from './notify.js';

type Who = { id: EmployeeId; name: string; department: string; siteId: SiteId };

/** M5: "over 5 days" on the waiting tile. */
export const WAITING_OVER_DAYS = 5;
/** "Due this week": today and the six days after. */
export const DUE_WINDOW_DAYS = 6;
/** One reminder a request every 24 h, whoever sends it (same rule as T3's partner reminders). */
export const REMIND_EVERY_MS = 24 * 3600 * 1000;

export interface InboxExtrasInput {
  today: IsoDate;
  now: IsoDateTime;
  requests: ParkingRequest[];
  messages: RequestMessage[];
  contacts: Contact[];
  grants: Grant[];
  deskThread: DeskThreadMessage[];
  /** The inbox rows already built (the tiles count them). */
  items: InboxItem[];
  who(employeeId: EmployeeId): Who | undefined;
  offerName(r: ParkingRequest): Localized;
  /** `CompanyConfig.acceptWithinDays`: an offered space not answered is withdrawn after these days. */
  acceptWithinDays: number;
  /** Only people of this site, when the inbox is filtered. */
  siteId?: string | null;
}

export interface InboxExtras {
  tiles: InboxTiles;
  waiting: WaitingItem[];
  due: DueItem[];
  followUps: Contact[];
  threads: ThreadSummary[];
  lastContact: Map<EmployeeId, LastContact>;
}

const LIVE = new Set<ParkingRequest['status']>(['submitted', 'needsCheck', 'waitlisted', 'granted']);

/** The last time the desk reminded the person about this request. */
export function lastReminded(r: Pick<ParkingRequest, 'history'>): IsoDateTime | undefined {
  return [...r.history].reverse().find((e) => e.kind === 'reminded' && !e.action)?.at;
}

/** Requests waiting on their employee, oldest first. */
export function waitingItems(x: Pick<InboxExtrasInput, 'today' | 'requests' | 'messages' | 'who' | 'offerName' | 'acceptWithinDays' | 'siteId'>): WaitingItem[] {
  const byReq = new Map<string, RequestMessage[]>();
  for (const m of x.messages) byReq.set(m.requestId, [...(byReq.get(m.requestId) ?? []), m]);
  const out: WaitingItem[] = [];
  for (const r of x.requests) {
    if (r.waitingOn !== 'employee' || !LIVE.has(r.status)) continue;
    const e = x.who(r.employeeId);
    if (!e || (x.siteId && e.siteId !== x.siteId)) continue;
    // What they wait on: the desk's last message the person has not answered.
    const ask = [...(byReq.get(r.id) ?? [])].filter((m) => m.from === 'desk').sort((a, b) => a.at.localeCompare(b.at)).pop();
    const since = ask?.at ?? r.createdAt;
    const what = ask?.kind === 'askDocument' ? 'document' : ask?.kind === 'offerSpace' ? 'offer' : 'answer';
    const days = Math.max(0, daysBetween(since.slice(0, 10), x.today));
    const reminded = lastReminded(r);
    out.push({
      requestId: r.id,
      employee: e,
      offer: { id: r.offerId, name: x.offerName(r) },
      since,
      days,
      what: { key: `inbox.waiting.${what}`, params: what === 'document' ? { document: ask?.document ?? 'other' } : {}, fallback: { document: 'Send a document', offer: 'Answer the space offered', answer: 'Answer the desk' }[what] },
      // An offered space not answered goes back after acceptWithinDays (T18 offers, M5).
      ...(what === 'offer' ? { withdrawOn: addDays(since.slice(0, 10), x.acceptWithinDays) } : {}),
      ...(reminded ? { remindedAt: reminded } : {}),
    });
  }
  return out.sort((a, b) => a.since.localeCompare(b.since));
}

const dueText = (kind: DueItem['kind'], params: Record<string, string | number>, fallback: string): TextRef => ({ key: `inbox.due.${kind}`, params, fallback });

/** Conditions, reviews, temporary grants and leaves ending, and calls to return, up to six days on. */
export function dueItems(x: Pick<InboxExtrasInput, 'today' | 'grants' | 'contacts' | 'who' | 'siteId'>): DueItem[] {
  const until = addDays(x.today, DUE_WINDOW_DAYS);
  const out: DueItem[] = [];
  const add = (item: Omit<DueItem, 'employee'>, employeeId: EmployeeId) => {
    const e = x.who(employeeId);
    if (!e || (x.siteId && e.siteId !== x.siteId) || item.on > until) return;
    out.push({ ...item, employee: e });
  };
  for (const g of x.grants) {
    const last = g.endedOn ?? g.to;
    if (last < x.today) continue;
    if (g.reviewOn) add({ kind: 'review', on: g.reviewOn, grantId: g.id, requestId: g.requestId, text: dueText('review', { on: g.reviewOn }, 'Review the attribution') }, g.employeeId);
    const c = g.condition;
    if (c && !c.metAt) add({ kind: 'condition', on: c.by, grantId: g.id, requestId: g.requestId, text: dueText('condition', { document: c.document, on: c.by }, `Document due: ${c.text ?? c.document}`) }, g.employeeId);
    // Temporary grants only: a grant that runs to the end of a year ends with its round, not as a task.
    if (!g.endedOn && !g.to.endsWith('-12-31') && g.to >= x.today && (g.kind === 'permit' || g.kind === 'carpoolPermit' || g.madeBy)) add({ kind: 'grantEnds', on: g.to, grantId: g.id, requestId: g.requestId, text: dueText('grantEnds', { on: g.to }, 'Temporary attribution ends') }, g.employeeId);
    for (const s of g.suspensions ?? []) if (s.to >= x.today) add({ kind: 'suspensionEnds', on: s.to, grantId: g.id, requestId: g.requestId, text: dueText('suspensionEnds', { on: s.to }, 'Leave ends, the attribution runs again') }, g.employeeId);
  }
  for (const c of x.contacts) {
    if (!c.followUp || c.followUp.doneAt || !c.followUp.on) continue;
    add({ kind: 'followUp', on: c.followUp.on, contactId: c.id, text: dueText('followUp', { summary: c.summary.slice(0, 80) }, `Call back: ${c.summary.slice(0, 80)}`) }, c.employeeId);
  }
  return out.sort((a, b) => a.on.localeCompare(b.on) || a.employee.name.localeCompare(b.employee.name));
}

/** Contacts with an open "call back", the oldest due first (no date last). */
export function openFollowUps(contacts: Contact[], keep: (c: Contact) => boolean = () => true): Contact[] {
  return contacts.filter((c) => c.followUp && !c.followUp.doneAt && keep(c)).sort((a, b) => (a.followUp!.on ?? '9').localeCompare(b.followUp!.on ?? '9') || a.at.localeCompare(b.at));
}

/** Desk threads whose last message is the person's (or has unread from them), newest first. */
export function threadSummaries(x: Pick<InboxExtrasInput, 'deskThread' | 'who' | 'siteId'>): ThreadSummary[] {
  const by = new Map<EmployeeId, DeskThreadMessage[]>();
  for (const m of x.deskThread) by.set(m.employeeId, [...(by.get(m.employeeId) ?? []), m]);
  const out: ThreadSummary[] = [];
  for (const [id, ms] of by) {
    const sorted = [...ms].sort((a, b) => a.at.localeCompare(b.at));
    const last = sorted[sorted.length - 1]!;
    const unread = sorted.filter((m) => m.from === 'employee' && !m.readAt).length;
    if (last.from !== 'employee' && !unread) continue;
    const e = x.who(id);
    if (!e || (x.siteId && e.siteId !== x.siteId)) continue;
    const lastIn = [...sorted].reverse().find((m) => m.from === 'employee')!;
    out.push({ employee: e, lastAt: last.at, unread, excerpt: lastIn.body.slice(0, 120), ...(lastIn.topic ? { topic: lastIn.topic } : {}) });
  }
  return out.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** The newest contact with each person: a logged call or e-mail, a request message, a thread message. */
export function lastContacts(x: Pick<InboxExtrasInput, 'requests' | 'messages' | 'contacts' | 'deskThread'>): Map<EmployeeId, LastContact> {
  const ownerOf = new Map(x.requests.map((r) => [r.id, r.employeeId]));
  const out = new Map<EmployeeId, LastContact>();
  const unread = new Map<EmployeeId, number>();
  const offer = (id: EmployeeId, c: LastContact) => {
    const cur = out.get(id);
    if (!cur || c.at > cur.at) out.set(id, c);
  };
  for (const c of x.contacts) offer(c.employeeId, { at: c.at, channel: c.channel, direction: c.direction, by: c.by, excerpt: c.summary.slice(0, 80) });
  for (const m of x.messages) {
    const id = ownerOf.get(m.requestId);
    if (!id) continue;
    offer(id, { at: m.at, channel: 'message', direction: m.from === 'employee' ? 'in' : 'out', by: m.by, excerpt: m.body.slice(0, 80) });
    if (m.from === 'employee' && !m.readAt) unread.set(id, (unread.get(id) ?? 0) + 1);
  }
  for (const m of x.deskThread) {
    offer(m.employeeId, { at: m.at, channel: 'thread', direction: m.from === 'employee' ? 'in' : 'out', by: m.by, excerpt: m.body.slice(0, 80) });
    if (m.from === 'employee' && !m.readAt) unread.set(m.employeeId, (unread.get(m.employeeId) ?? 0) + 1);
  }
  for (const [id, n] of unread) if (n && out.has(id)) out.set(id, { ...out.get(id)!, unread: n });
  return out;
}

/** Everything M5 adds, in one pass. */
export function inboxExtras(x: InboxExtrasInput): InboxExtras {
  const waiting = waitingItems(x);
  const due = dueItems(x);
  const followUps = openFollowUps(x.contacts, (c) => !x.siteId || x.who(c.employeeId)?.siteId === x.siteId);
  const threads = threadSummaries(x);
  const lastContact = lastContacts(x);
  const needsYou = x.items.filter((i) => i.waitingOn !== 'employee');
  const tiles: InboxTiles = {
    needsYou: { total: needsYou.length, dueToday: needsYou.filter((i) => i.dueOn && i.dueOn <= x.today).length },
    waitingOnEmployees: { total: waiting.length, overDays: waiting.filter((w) => w.days > WAITING_OVER_DAYS).length, days: WAITING_OVER_DAYS },
    dueThisWeek: { total: due.length, conditions: due.filter((d) => d.kind === 'condition').length, reviews: due.filter((d) => d.kind === 'review').length, ends: due.filter((d) => d.kind === 'grantEnds' || d.kind === 'suspensionEnds').length, followUps: due.filter((d) => d.kind === 'followUp').length },
    followUps: { total: followUps.length },
    messages: x.items.reduce((n, i) => n + (i.unread ?? 0), 0) + threads.reduce((n, t) => n + t.unread, 0),
  };
  return { tiles, waiting, due, followUps, threads, lastContact };
}

/**
 * "Remind all" (POST /api/desk/remind): which requests get a reminder now. A request not waiting on
 * its employee, or reminded less than 24 h ago, is skipped with why.
 */
export function remindPlan(requestIds: string[], requests: Map<string, ParkingRequest>, now: IsoDateTime): RemindResult {
  const out: RemindResult = { reminded: [], skipped: [] };
  for (const id of [...new Set(requestIds)]) {
    const r = requests.get(id);
    if (!r) {
      out.skipped.push({ requestId: id, why: { key: 'inbox.remind.notFound', fallback: 'No such request' } });
      continue;
    }
    if (r.waitingOn !== 'employee' || !LIVE.has(r.status)) {
      out.skipped.push({ requestId: id, why: { key: 'inbox.remind.notWaiting', fallback: 'Not waiting on the employee' } });
      continue;
    }
    const last = lastReminded(r);
    if (last && Date.parse(now) - Date.parse(last) < REMIND_EVERY_MS) {
      out.skipped.push({ requestId: id, why: { key: 'inbox.remind.tooSoon', params: { at: last }, fallback: 'Already reminded in the last 24 hours' } });
      continue;
    }
    out.reminded.push(id);
  }
  return out;
}

/** The history line and the person's news (P5 `notify`) of a reminder ("The desk is waiting for your answer"). */
export function reminderOf(r: ParkingRequest, by: string, now: IsoDateTime, offerName: Localized): { event: ParkingRequest['history'][number]; news: News } {
  return {
    event: { at: now, by, kind: 'reminded', text: 'Reminder: the desk waits for your answer', say: { key: 'reminded', params: {} } },
    news: {
    employeeId: r.employeeId,
    kind: 'reminder',
    requestId: r.id,
    action: { kind: 'open', requestId: r.id, label: { fr: 'Ouvrir la demande', en: 'Open the request', de: 'Antrag öffnen', it: 'Apri la richiesta' } },
    title: { fr: 'Le bureau de la mobilité attend votre réponse', en: 'The mobility desk is waiting for your answer', de: 'Das Mobilitätsbüro wartet auf Ihre Antwort', it: 'L’ufficio mobilità attende la sua risposta' },
    body: {
      fr: `Votre demande « ${offerName.fr} » attend votre réponse. Ouvrez-la pour répondre.`,
      en: `Your request “${offerName.en}” is waiting for your answer. Open it to reply.`,
      de: `Ihr Antrag «${offerName.de}» wartet auf Ihre Antwort. Öffnen Sie ihn, um zu antworten.`,
      it: `La sua richiesta «${offerName.it}» attende la sua risposta. La apra per rispondere.`,
    },
    },
  };
}
