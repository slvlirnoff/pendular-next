/**
 * A5 (audit Q12): alerts. Pure: the API's AuditLog and the fixture API run the same rules on the
 * same lines.
 *
 * An alert is itself a line of the log: the security stream, action `alert.raised`, actor
 * `system:alerts`, the rule and the lines that raised it in `alert`. Closing one is a desk write
 * (`audit.alert.close` on the changes stream, the alert as subject, the note as reason). The list
 * of alerts and their state is read from those lines (`alertsOf`): nothing else is stored, so an
 * alert can never be edited or dropped without breaking the chain.
 *
 * Rules (thresholds in `AUDIT_ALERTS`, a company may change them in `CompanyConfig.audit.alerts`):
 * - bulkViewing: one desk user opened `count` different people within `minutes`.
 * - offHoursExport: an export outside office hours (local time, `from`-`to`) or on a weekend.
 * - ownFile: a desk user who is staff too read or changed their own file (Q10 blocks deciding it).
 * - roleChange: desk users or their roles changed.
 * - configDuringRound: a configuration change while a yearly or monthly round is between opening
 *   and publishing.
 * - failedSignIns: `count` failed sign-ins of one account within `minutes`.
 * - chainCheck: a chain or seal check found a problem.
 *
 * Windowed rules raise once per person and window (`AlertWatch.last`), the others once per line.
 * Times are the tool's (`appAt`, the demo clock) when a line has one, else the server's.
 */
import type { CompanyConfig, DeskUser, IsoDateTime, Round } from '../types.js';
import { AUDIT_ALERTS, type AuditAlert, type AuditAlertRule, type AuditAlertSettings, type AuditDraft, type AuditEvent, type AuditStream, type AuditSubject, systemActor } from './audit.js';

export const ALERT_RAISED = 'alert.raised';
export const ALERT_CLOSE = 'audit.alert.close';

export const AUDIT_ALERT_RULES = Object.keys(AUDIT_ALERTS) as AuditAlertRule[];

/** What a line points to: "<stream>:<seq>". */
export const lineRef = (l: Pick<AuditEvent, 'stream' | 'seq'>): string => `${l.stream}:${l.seq}`;

/** A rule's settings: the tool's defaults with the company's changes on top. */
export function alertSettings(rule: AuditAlertRule, config?: Pick<CompanyConfig, 'audit'> | null): AuditAlertSettings {
  return { ...AUDIT_ALERTS[rule], ...(config?.audit?.alerts?.[rule] ?? {}) };
}

export interface AlertCtx {
  config?: Pick<CompanyConfig, 'audit' | 'timezone'> | null;
  deskUsers: readonly Pick<DeskUser, 'id' | 'employeeId'>[];
  /** Was a yearly or monthly round running at that time (opened, not published)? */
  roundRunning: (at: IsoDateTime) => boolean;
}

/** A round between opening and publishing at `at` (daily rounds open every day: they do not count). */
export function roundRunningAt(rounds: readonly Pick<Round, 'kind' | 'opensAt' | 'status' | 'publishedAt'>[], at: IsoDateTime): boolean {
  const t = Date.parse(at);
  return rounds.some((r) => r.kind !== 'daily' && Date.parse(r.opensAt) <= t && (r.publishedAt ? t < Date.parse(r.publishedAt) : r.status !== 'published'));
}

/** What the rules remember between batches: recent lines (for windows) and the last raise per key. */
export interface AlertWatch {
  recent: AuditEvent[];
  last: Record<string, number>;
}

export const newAlertWatch = (): AlertWatch => ({ recent: [], last: {} });

/** The longest window of any rule, so `recent` keeps enough. */
const KEEP_MS = 24 * 60 * 60_000;

/** When a line happened in the tool's time (the demo clock when it differs from the server's). */
const when = (l: Pick<AuditEvent, 'at' | 'appAt'>): string => l.appAt ?? l.at;

const deskSubject = (id: string): AuditSubject => ({ kind: 'deskUser', id });

function peopleOf(l: AuditEvent): string[] {
  const out = new Set<string>();
  for (const s of l.subjects) if (s.employeeId) out.add(s.employeeId);
  if (l.viewAs) out.add(l.viewAs);
  if (l.onBehalfOf) out.add(l.onBehalfOf);
  return [...out];
}

/** Local hour and minute, and the weekday (0 = Sunday), in the company's time zone. */
function localTime(at: string, timeZone: string): { minutes: number; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' }).formatToParts(new Date(at));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { minutes: Number(get('hour')) * 60 + Number(get('minute')), weekday };
}

const hm = (s: string | undefined, fallback: number): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
};

/** Is this time outside office hours (or on a weekend)? */
export function offHours(at: string, s: AuditAlertSettings, timeZone = 'Europe/Zurich'): boolean {
  const { minutes, weekday } = localTime(at, timeZone);
  if (weekday === 0 || weekday === 6) return true;
  return minutes < hm(s.from, 7 * 60) || minutes >= hm(s.to, 19 * 60);
}

function draft(l: Pick<AuditEvent, 'at' | 'appAt' | 'company'>, rule: AuditAlertRule, lines: string[], subjects: AuditSubject[], actorId?: string, params?: Record<string, string | number>): AuditDraft {
  const d: AuditDraft = {
    at: l.at,
    company: l.company,
    stream: 'security',
    actor: systemActor('alerts'),
    action: ALERT_RAISED,
    category: 'security',
    outcome: 'ok',
    source: { app: 'job' },
    subjects,
    alert: { rule, lines, ...(actorId ? { actorId } : {}), ...(params ? { params } : {}) },
  };
  d.appAt = when(l);
  return d;
}

/**
 * The alerts that new lines raise, given what the watch remembers; the watch moves on. Alert
 * lines themselves raise nothing. Drafts carry the raising line's times; the API stamps its own
 * server time on them (a chain's `at` never goes back) and keeps the tool time in `appAt`.
 */
export function alertsFor(lines: readonly AuditEvent[], watch: AlertWatch, ctx: AlertCtx): AuditDraft[] {
  const out: AuditDraft[] = [];
  const s = Object.fromEntries(AUDIT_ALERT_RULES.map((r) => [r, alertSettings(r, ctx.config)])) as Record<AuditAlertRule, AuditAlertSettings>;
  const tz = ctx.config?.timezone || 'Europe/Zurich';
  const staffOf = new Map(ctx.deskUsers.filter((u) => u.employeeId).map((u) => [u.id, u.employeeId!]));
  const sorted = [...lines].filter((l) => l.action !== ALERT_RAISED).sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0));
  /** Raise a windowed alert at most once per key and window. */
  const once = (key: string, t: number, minutes: number): boolean => {
    const last = watch.last[key];
    if (last !== undefined && t - last < minutes * 60_000) return false;
    watch.last[key] = t;
    return true;
  };

  for (const l of sorted) {
    const t = Date.parse(when(l));
    watch.recent.push(l);
    const actorId = l.actor.kind === 'desk' || l.actor.kind === 'employee' ? l.actor.id : undefined;

    // One desk user opening many people.
    if (s.bulkViewing.on && l.stream === 'access' && l.actor.kind === 'desk' && peopleOf(l).length) {
      const minutes = s.bulkViewing.minutes ?? 60;
      const count = s.bulkViewing.count ?? 50;
      const mine = watch.recent.filter((x) => x.stream === 'access' && x.actor.id === l.actor.id && t - Date.parse(when(x)) < minutes * 60_000);
      const people = new Set(mine.flatMap(peopleOf));
      if (people.size >= count && once(`bulkViewing|${l.actor.id}`, t, minutes)) {
        out.push(draft(l, 'bulkViewing', mine.map(lineRef), [deskSubject(l.actor.id)], l.actor.id, { people: people.size, minutes }));
      }
    }

    // An export at night or on a weekend.
    if (s.offHoursExport.on && l.stream === 'access' && l.category === 'export' && l.actor.kind === 'desk' && offHours(when(l), s.offHoursExport, tz)) {
      out.push(draft(l, 'offHoursExport', [lineRef(l)], [deskSubject(l.actor.id)], l.actor.id, { file: l.file?.name ?? '', ...(l.file?.people ? { people: l.file.people } : {}) }));
    }

    // A desk user's own file.
    const own = l.actor.kind === 'desk' ? staffOf.get(l.actor.id) : undefined;
    if (s.ownFile.on && own && peopleOf(l).includes(own) && once(`ownFile|${l.actor.id}|${l.stream}`, t, 60)) {
      out.push(draft(l, 'ownFile', [lineRef(l)], [deskSubject(l.actor.id), { kind: 'person', id: own, employeeId: own }], l.actor.id, { action: l.action }));
    }

    // Who may do what changed.
    if (s.roleChange.on && l.stream === 'changes' && l.outcome === 'ok' && (l.changes ?? []).some((c) => c.coll === 'meta.deskUsers' || c.coll === 'deskUsers')) {
      out.push(draft(l, 'roleChange', [lineRef(l)], actorId ? [deskSubject(actorId)] : [], actorId));
    }

    // Settings changed while a round runs (its results may differ from what was announced).
    if (s.configDuringRound.on && l.stream === 'changes' && l.outcome === 'ok' && l.category === 'config' && l.actor.kind !== 'system' && ctx.roundRunning(when(l)) && once(`configDuringRound|${l.actor.id}`, t, 60)) {
      out.push(draft(l, 'configDuringRound', [lineRef(l)], actorId ? [deskSubject(actorId)] : [], actorId, { action: l.action }));
    }

    // Someone guessing a password.
    if (s.failedSignIns.on && l.stream === 'security' && l.action === 'auth.signInFailed') {
      const minutes = s.failedSignIns.minutes ?? 15;
      const count = s.failedSignIns.count ?? 5;
      const mine = watch.recent.filter((x) => x.action === 'auth.signInFailed' && x.actor.id === l.actor.id && t - Date.parse(when(x)) < minutes * 60_000);
      if (mine.length >= count && once(`failedSignIns|${l.actor.id}`, t, minutes)) {
        out.push(draft(l, 'failedSignIns', mine.map(lineRef), l.subjects, l.actor.id, { attempts: mine.length, minutes }));
      }
    }
  }
  // Keep only what a window can still need.
  // In the tool's time, as the windows are (the demo clock can be days from the server's).
  const newest = sorted.length ? Date.parse(when(sorted.at(-1)!)) : Date.now();
  watch.recent = watch.recent.filter((x) => newest - Date.parse(when(x)) < KEEP_MS);
  return out;
}

/** A chain or seal check that failed: one alert per chain and line. */
export function chainAlert(i: { at: IsoDateTime; appAt?: IsoDateTime; company: string; stream: AuditStream; seq: number; why: string }, watch: AlertWatch): AuditDraft | null {
  const key = `chainCheck|${i.stream}|${i.seq}|${i.why}`;
  if (watch.last[key] !== undefined) return null;
  watch.last[key] = Date.parse(i.at);
  return draft({ at: i.at, company: i.company, ...(i.appAt ? { appAt: i.appAt } : {}) }, 'chainCheck', [`${i.stream}:${i.seq}`], [], undefined, { stream: i.stream, seq: i.seq, why: i.why });
}

const TEXT: Record<AuditAlertRule, string> = {
  bulkViewing: '{actor} opened {people} people within {minutes} minutes',
  offHoursExport: '{actor} exported {file} outside office hours',
  ownFile: '{actor} worked on their own file ({action})',
  roleChange: 'Desk users or roles changed by {actor}',
  configDuringRound: '{actor} changed settings while a round is running ({action})',
  failedSignIns: '{attempts} failed sign-ins for {actor} within {minutes} minutes',
  chainCheck: 'Audit chain check failed: {stream} line {seq} ({why})',
};

/**
 * The alerts, newest first, from the raise lines (security stream) and the close lines (changes
 * stream). `name` turns an actor id into a name for the text.
 */
export function alertsOf(lines: readonly AuditEvent[], name: (id: string) => string | undefined = () => undefined): AuditAlert[] {
  const closes = new Map<string, AuditEvent>();
  for (const l of lines) {
    if (l.action !== ALERT_CLOSE || l.outcome !== 'ok') continue;
    const id = l.subjects.find((s) => s.kind === 'alert')?.id;
    if (id && !closes.has(id)) closes.set(id, l);
  }
  const out: AuditAlert[] = [];
  for (const l of lines) {
    if (l.action !== ALERT_RAISED || !l.alert) continue;
    const a = l.alert;
    const params: Record<string, string | number> = { ...(a.params ?? {}), ...(a.actorId ? { actor: name(a.actorId) ?? a.actorId } : {}) };
    const fallback = TEXT[a.rule].replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ''));
    const alert: AuditAlert = { id: l.id, rule: a.rule, at: l.appAt ?? l.at, lines: a.lines, text: { key: `d.audit.alert.${a.rule}`, params, fallback }, state: 'open' };
    if (a.actorId) alert.actorId = a.actorId;
    const c = closes.get(l.id);
    if (c) {
      alert.state = 'closed';
      alert.closedBy = c.actor.id;
      alert.closedAt = c.appAt ?? c.at;
      if (c.why?.reason) alert.note = c.why.reason;
    }
    out.push(alert);
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}
