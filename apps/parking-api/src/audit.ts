/**
 * A1 + A2: the audit log in the API. The contract builds the events (contract/audit.ts); this file
 * numbers and chains them per company and stream, hands them to the store with the write they
 * record (same transaction), seals each finished day and checks the chains.
 *
 * Capture (app.ts): a write route makes one parent event from what the route itself changed, then
 * one system event for what `afterWrite` changed (news, e-mails, campaign steps) and one for what
 * `settleGrants` changed, both pointing back to the parent (`cause`). A save outside a write route
 * (background data jobs, a refresh) is a system or user event of its own. Refusals (401/403) go on
 * the security stream. Reads and exports are A3.
 *
 * Tails (the last line of each chain) move only once the store has the lines, so a write the
 * store refuses leaves no hole in the chain.
 */
import {
  ALERT_CLOSE,
  ALERT_RAISED,
  AUDIT_GENESIS,
  actorOf,
  alertsFor,
  alertsOf,
  chainAlert,
  newAlertWatch,
  redactForErasure,
  redactForRetention,
  retentionDue,
  systemActor,
  type AuditChange,
  type AlertCtx,
  type AlertWatch,
  type AuditAlert,
  auditFind,
  auditFromWrite,
  auditSignIn,
  auditSystem,
  canonicalJson,
  chainLine,
  verifyChain,
  type AuditActor,
  type AuditChainStatus,
  type AuditDraft,
  type AuditEvent,
  type AuditJob,
  type AuditQuery,
  type AuditSeal,
  type AuditStream,
  type ChainCheck,
  type DocChange,
  type RouteKey,
} from '@pareto/parking/contract';
import type { CompanyConfig } from '@pareto/parking';
import type { Who } from './service.js';

export const AUDIT_STREAMS: AuditStream[] = ['changes', 'access', 'security'];

export type Tail = { seq: number; hash: string } | null;

/** What a store keeps of the audit log. Lines arrive through `Store.apply` (with the write) or `append` (alone). */
export interface AuditStore {
  /** The last line of each chain of the company. */
  tails(company: string): Promise<Record<AuditStream, Tail>>;
  /** Lines of one chain in order, from `fromSeq` (inclusive), at most `limit`. */
  lines(company: string, stream: AuditStream, fromSeq?: number, limit?: number): Promise<AuditEvent[]>;
  /** Lines alone (a refusal, a demo reset): nothing else changes. */
  append(lines: AuditEvent[]): Promise<void>;
  /** A4: lines of a query, newest first, at most `limit + 1` (the extra one says there is more). */
  find(company: string, q: AuditQuery): Promise<AuditEvent[]>;
  seals(company: string, stream: AuditStream): Promise<AuditSeal[]>;
  addSeal(seal: AuditSeal): Promise<void>;
  /** A5: lines with fields taken out (marked `redacted`), in place: same chain place and hash. */
  redact(lines: AuditEvent[]): Promise<void>;
}

/** The memory audit store (demo default): kept as long as the process runs, across demo resets. */
export function memoryAuditStore(): AuditStore & { saved: AuditEvent[] } {
  const saved: AuditEvent[] = [];
  const sealList: AuditSeal[] = [];
  // Line keys taken (a world run's year loads ~100k lines at start: no scan per line).
  const taken = new Set<string>();
  const key = (l: Pick<AuditEvent, 'company' | 'stream' | 'seq'>) => `${l.company}|${l.stream}|${l.seq}`;
  const lastOf = new Map<string, AuditEvent>();
  const of = (company: string, stream: AuditStream) => saved.filter((l) => l.company === company && l.stream === stream);
  return {
    saved,
    async tails(company) {
      const out = { changes: null, access: null, security: null } as Record<AuditStream, Tail>;
      for (const s of AUDIT_STREAMS) {
        const last = lastOf.get(`${company}|${s}`);
        out[s] = last ? { seq: last.seq, hash: last.hash } : null;
      }
      return out;
    },
    async lines(company, stream, fromSeq = 1, limit = Number.MAX_SAFE_INTEGER) {
      return of(company, stream).filter((l) => l.seq >= fromSeq).slice(0, limit);
    },
    async append(lines) {
      // Append-only: a line number already taken is refused, like the primary key in Postgres.
      for (const l of lines) if (taken.has(key(l))) throw new Error(`audit line ${l.id} exists`);
      for (const l of lines) {
        taken.add(key(l));
        const c = structuredClone(l);
        saved.push(c);
        const k = `${l.company}|${l.stream}`;
        if ((lastOf.get(k)?.seq ?? 0) < l.seq) lastOf.set(k, c);
      }
    },
    async find(company, q) {
      return auditFind(saved.filter((l) => l.company === company), q);
    },
    async redact(lines) {
      for (const l of lines) {
        const i = saved.findIndex((x) => x.company === l.company && x.stream === l.stream && x.seq === l.seq);
        const was = saved[i];
        if (!was || was.hash !== l.hash || was.prev !== l.prev || !l.redacted) throw new Error(`audit line ${l.id}: a redaction keeps the line's place and hash`);
        saved[i] = structuredClone(l);
        if (lastOf.get(`${l.company}|${l.stream}`)?.seq === l.seq) lastOf.set(`${l.company}|${l.stream}`, saved[i]!);
      }
    },
    async seals(company, stream) {
      return sealList.filter((s) => s.company === company && s.stream === stream);
    },
    async addSeal(seal) {
      if (sealList.some((s) => s.company === seal.company && s.stream === seal.stream && s.day === seal.day)) return;
      sealList.push(seal);
    },
  };
}

export interface AuditOptions {
  /** HMAC key for the nightly seals (PARKING_AUDIT_KEY). Absent: a demo key, and seals say so. */
  sealKey?: string;
  /** Server clock (tests set it). */
  clock?: () => Date;
  /** A5: what the alert rules need to know of the company now (settings, desk users, rounds). Absent: no alerts. */
  alertCtx?: (company: string) => AlertCtx | Promise<AlertCtx>;
}

/** The parent and follow-up events of one write, before they are chained. */
export interface WriteDrafts {
  parent: AuditDraft;
  followUps: AuditDraft[];
}

export class AuditLog {
  private tailsByCompany = new Map<string, Record<AuditStream, Tail>>();
  private checked = new Map<string, { seq: number; at: string; problem?: { seq: number; why: string } }>();
  /** Lines kept alone wait their turn: two at once would both chain after the same tail. */
  private lock: Promise<unknown> = Promise.resolve();
  /** A6: lines for an empty log only (a log that has anything keeps it as it is). */
  async importHistory(company: string, drafts: AuditDraft[]): Promise<number> {
    for (const stream of AUDIT_STREAMS) if ((await this.store.lines(company, stream, 1, 1)).length) return 0;
    const n = (await this.appendAlone(company, drafts)).length;
    // The alerts the history raises are kept before the API answers anything.
    await this.alerting;
    return n;
  }

  /** A3: ordinary reads, kept in batches (every second or 200 lines), off the answer's path. */
  private queued: { company: string; draft: AuditDraft }[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** A5: per company, what the alert rules remember; alerts being kept (after the lines that raised them). */
  private watches = new Map<string, AlertWatch>();
  private alerting: Promise<unknown> = Promise.resolve();

  constructor(
    readonly store: AuditStore,
    private readonly opts: AuditOptions = {},
  ) {}

  now(): string {
    return (this.opts.clock?.() ?? new Date()).toISOString();
  }

  private async tails(company: string): Promise<Record<AuditStream, Tail>> {
    let t = this.tailsByCompany.get(company);
    if (!t) {
      t = await this.store.tails(company);
      this.tailsByCompany.set(company, t);
    }
    return t;
  }

  /**
   * Numbers and chains drafts after the current tails, without moving them. A follow-up whose
   * `cause` is -1 points at the first draft of the batch (its parent).
   */
  async chain(company: string, drafts: AuditDraft[]): Promise<AuditEvent[]> {
    // ST10b: what the alert rules read is read now, while a missing piece can still be loaded and the
    // request run again (after the store has the write, nothing may be loaded and run twice).
    if (drafts.length && this.opts.alertCtx) this.ctxFor.set(company, await this.opts.alertCtx(company));
    const tails = { ...(await this.tails(company)) };
    const out: AuditEvent[] = [];
    let parentSeq: number | undefined;
    for (const d of drafts) {
      const draft = d.cause === -1 ? (parentSeq !== undefined ? { ...d, cause: parentSeq } : (({ cause: _c, ...rest }) => rest)(d)) : d;
      const line = await chainLine(draft, tails[d.stream]);
      tails[d.stream] = { seq: line.seq, hash: line.hash };
      // A follow-up (cause -1) points at the last parent before it: forWrite has one, A6 many.
      if (d.stream === 'changes' && d.cause === undefined) parentSeq = line.seq;
      out.push(line);
    }
    return out;
  }

  /** The store has the lines: move the tails, then run the alert rules on them. */
  committed(lines: AuditEvent[]): void {
    for (const l of lines) {
      const t = this.tailsByCompany.get(l.company);
      if (t) t[l.stream] = { seq: l.seq, hash: l.hash };
    }
    const byCompany = new Map<string, AuditEvent[]>();
    for (const l of lines) if (l.action !== ALERT_RAISED) byCompany.set(l.company, [...(byCompany.get(l.company) ?? []), l]);
    for (const [company, mine] of byCompany) this.watch(company, mine);
  }

  private ctxFor = new Map<string, AlertCtx>();

  private watchOf(company: string): AlertWatch {
    let w = this.watches.get(company);
    if (!w) this.watches.set(company, (w = newAlertWatch()));
    return w;
  }

  /** A5: alerts the lines raise, kept on the security chain after them (never holds the answer). */
  private watch(company: string, lines: AuditEvent[]): void {
    if (!this.opts.alertCtx) return;
    let drafts: AuditDraft[];
    try {
      // Read in chain(), before the lines were kept (ST10b: a background flush may need data loaded first).
      const ctx = this.ctxFor.get(company);
      this.ctxFor.delete(company);
      if (!ctx) return;
      drafts = alertsFor(lines, this.watchOf(company), ctx);
    } catch (err) {
      console.error('audit: alert rules failed', err);
      return;
    }
    this.raise(company, drafts);
  }

  private raise(company: string, drafts: AuditDraft[]): void {
    if (!drafts.length) return;
    // Server time on the line (a chain's time never goes back); the tool's time stays in appAt.
    const stamped = drafts.map((d) => ({ ...d, at: this.now() }));
    this.alerting = this.alerting.then(() => this.appendAlone(company, stamped)).catch((err) => console.error('audit: alert not kept', err));
  }

  /** A5: the company's alerts, newest first (from the raise and close lines). */
  async alerts(company: string, name?: (id: string) => string | undefined): Promise<AuditAlert[]> {
    await this.flush();
    const all = Number.MAX_SAFE_INTEGER;
    const raised = await this.store.find(company, { streams: ['security'], limit: all });
    const closed = await this.store.find(company, { streams: ['changes'], category: 'security', limit: all });
    return alertsOf([...raised, ...closed].filter((l) => l.action === ALERT_RAISED || l.action === ALERT_CLOSE), name);
  }

  /** Forget the tails (another process may have written; next use reloads them). */
  forget(): void {
    this.tailsByCompany.clear();
  }

  /** Chains and stores lines that go with no write (refusals, sign-ins, resets). */
  async appendAlone(company: string, drafts: AuditDraft[]): Promise<AuditEvent[]> {
    if (!drafts.length) return [];
    const run = this.lock.then(async () => {
      const lines = await this.chain(company, drafts);
      await this.store.append(lines);
      this.committed(lines);
      return lines;
    });
    this.lock = run.catch(() => undefined);
    return run;
  }

  /** A3: a read that need not hold its answer: kept within a second (or at once past 200 waiting). */
  queue(company: string, draft: AuditDraft): void {
    this.queued.push({ company, draft });
    if (this.queued.length >= 200) void this.flush();
    else if (!this.timer) {
      this.timer = setTimeout(() => void this.flush(), 1000);
      (this.timer as { unref?: () => void }).unref?.();
    }
  }

  /** Keeps the queued reads now, then the alerts they raised (tests, shutdown, the alert list). */
  async flush(): Promise<void> {
    await this.flushReads();
    await this.alerting;
  }

  /** A failure is reported, the reads are put back. */
  private async flushReads(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const batch = this.queued.splice(0);
    const byCompany = new Map<string, AuditDraft[]>();
    for (const q of batch) byCompany.set(q.company, [...(byCompany.get(q.company) ?? []), q.draft]);
    for (const [company, drafts] of byCompany) {
      try {
        await this.appendAlone(company, drafts);
      } catch (err) {
        console.error('audit: reads not kept yet, retrying', err);
        this.queued.unshift(...drafts.map((draft) => ({ company, draft })));
        if (!this.timer) {
          this.timer = setTimeout(() => void this.flush(), 5000);
          (this.timer as { unref?: () => void }).unref?.();
        }
      }
    }
  }

  /**
   * The events of a write: the route's own changes, then what `afterWrite` and `settleGrants`
   * changed on top (each step's snapshot from `Db.auditChanges()`).
   */
  forWrite(i: {
    company: string;
    appAt: string;
    route: RouteKey;
    params: Record<string, string>;
    body: unknown;
    who: Who;
    steps: { route: DocChange[]; afterWrite: DocChange[]; settle: DocChange[] };
    metaBefore?: Record<string, unknown>;
    metaAfter?: Record<string, unknown>;
    reason?: string;
  }): WriteDrafts {
    const at = this.now();
    const parent = { ...auditFromWrite({ at, company: i.company, actor: actorOf(i.who), route: i.route, params: i.params, body: i.body, changes: i.steps.route, metaBefore: i.metaBefore, metaAfter: i.metaAfter, ...(i.reason ? { reason: i.reason } : {}) }), appAt: i.appAt };
    const followUps: AuditDraft[] = [];
    const notify = stepChanges(i.steps.route, i.steps.afterWrite);
    const settle = stepChanges(i.steps.afterWrite, i.steps.settle);
    const a = auditSystem({ at, company: i.company, job: 'afterWrite', action: 'system.afterWrite', changes: notify, cause: -1 });
    if (a) followUps.push({ ...a, appAt: i.appAt });
    const s = auditSystem({ at, company: i.company, job: 'settleGrants', action: 'system.settleGrants', changes: settle, cause: -1 });
    if (s) followUps.push({ ...s, appAt: i.appAt });
    return { parent, followUps };
  }

  /** A save outside a write route: background data jobs (system), or a user's refresh. */
  forSave(i: { company: string; appAt: string; changes: DocChange[]; who?: Who; route?: RouteKey; job?: AuditJob; metaBefore?: Record<string, unknown>; metaAfter?: Record<string, unknown> }): AuditDraft | null {
    const at = this.now();
    if (i.who && i.route) {
      const d = auditFromWrite({ at, company: i.company, actor: actorOf(i.who), route: i.route, changes: i.changes, metaBefore: i.metaBefore, metaAfter: i.metaAfter });
      return d.changes?.length ? { ...d, appAt: i.appAt } : null;
    }
    const d = auditSystem({ at, company: i.company, job: i.job ?? 'dataJobs', action: `system.${i.job ?? 'dataJobs'}`, changes: [...i.changes, ...metaDocChanges(i.metaBefore, i.metaAfter)] });
    return d ? { ...d, appAt: i.appAt } : null;
  }

  /** Demo reset or blank company: one line, no diff (the whole state is replaced). */
  demoEvent(i: { company: string; appAt: string; who: Who; action: 'demo.reset' | 'demo.blank' | 'demo.restore' | 'demo.scenario'; route?: RouteKey; reason?: string }): AuditDraft {
    // S1 (simulation): a restore or start state replaces the state like a reset; those routes are demo tools outside the contract.
    return { at: this.now(), appAt: i.appAt, company: i.company, stream: 'changes', actor: actorOf(i.who), action: i.action, category: 'system', outcome: 'ok', source: { app: i.who.kind === 'desk' ? 'desk' : 'api', ...(i.route ? { route: i.route } : {}) }, subjects: [], ...(i.reason ? { reason: i.reason } : {}) };
  }

  /** Q9: the demo's user switcher as a sign-in (SSO is a later package). */
  signIn(i: { company: string; appAt: string; actor: AuditActor }): AuditDraft {
    return { ...auditSignIn({ at: this.now(), company: i.company, actor: i.actor, what: 'signIn', method: 'demo' }), appAt: i.appAt };
  }

  // -------------------------------------------------------------------------------------------
  // A5: retention and erasure (redaction: the line keeps its place and hash)
  // -------------------------------------------------------------------------------------------

  /**
   * Takes out what is past its retention (whole body, or the session/IP of lines kept longer),
   * then keeps one `audit.purge` line saying how many. The demo runs it when the status is asked.
   */
  async purgeDue(company: string, config?: Pick<CompanyConfig, 'audit'> | null): Promise<number> {
    const now = this.now();
    let n = 0;
    const touched: AuditChange[] = [];
    for (const stream of AUDIT_STREAMS) {
      const due: AuditEvent[] = [];
      for (const l of await this.store.lines(company, stream)) {
        const what = retentionDue(l, now, config);
        if (what) due.push(redactForRetention(l, what, now));
      }
      if (!due.length) continue;
      await this.store.redact(due);
      n += due.length;
      touched.push({ coll: 'audit.lines', id: `${stream}:${due[0]!.seq}-${due.at(-1)!.seq}`, op: 'update' });
    }
    if (n) await this.appendAlone(company, [{ at: now, company, stream: 'changes', actor: systemActor('purge'), action: 'audit.purge', category: 'system', outcome: 'ok', source: { app: 'job' }, subjects: [], changes: touched, count: n }]);
    return n;
  }

  /** Takes a person's values out of every line about them (erasure); returns how many lines. */
  async erasePerson(company: string, employeeId: string): Promise<number> {
    await this.flush();
    const at = this.now();
    const lines = (await this.store.find(company, { person: employeeId, limit: Number.MAX_SAFE_INTEGER })).filter((l) => !l.redacted?.fields.includes('body'));
    const out = lines.map((l) => redactForErasure(l, employeeId, at));
    await this.store.redact(out);
    // The alert rules' memory keeps no copy of them either.
    const w = this.watches.get(company);
    if (w) w.recent = w.recent.filter((l) => !l.subjects.some((x) => x.employeeId === employeeId) && l.viewAs !== employeeId && l.onBehalfOf !== employeeId);
    return out.length;
  }

  // -------------------------------------------------------------------------------------------
  // A2: seals and checks
  // -------------------------------------------------------------------------------------------

  private async sign(text: string): Promise<string> {
    const key = this.opts.sealKey ?? 'pendular-demo-seal-key';
    const k = await globalThis.crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', k, new TextEncoder().encode(text)));
    const hex = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
    return this.opts.sealKey ? `hmac-sha256:${hex}` : `demo-hmac-sha256:${hex}`;
  }

  static sealText(s: Pick<AuditSeal, 'company' | 'stream' | 'day' | 'lastSeq' | 'hash'>): string {
    return `${s.company}|${s.stream}|${s.day}|${s.lastSeq}|${s.hash}`;
  }

  /** Is a seal's signature right for this log's key? */
  async sealValid(s: AuditSeal): Promise<boolean> {
    return !!s.signature && s.signature === (await this.sign(AuditLog.sealText(s)));
  }

  /**
   * Seals every finished day (UTC) of each chain not sealed yet: the day's last line, signed. A
   * day with no line gets no seal. Then checks the chains (the nightly check). Returns new seals.
   */
  async sealDue(company: string): Promise<AuditSeal[]> {
    const today = this.now().slice(0, 10);
    const made: AuditSeal[] = [];
    for (const stream of AUDIT_STREAMS) {
      const seals = await this.store.seals(company, stream);
      const lastSealed = seals.reduce((m, s) => Math.max(m, s.lastSeq), 0);
      const lines = await this.store.lines(company, stream, lastSealed + 1);
      const lastOfDay = new Map<string, AuditEvent>();
      for (const l of lines) if (l.at.slice(0, 10) < today) lastOfDay.set(l.at.slice(0, 10), l);
      for (const [day, l] of [...lastOfDay].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const base = { company, stream, day, lastSeq: l.seq, hash: l.hash };
        const seal: AuditSeal = { ...base, signedAt: this.now(), signature: await this.sign(AuditLog.sealText(base)) };
        await this.store.addSeal(seal);
        made.push(seal);
      }
    }
    await this.verify(company);
    return made;
  }

  /** Walks every chain of the company (or the lines from a day on), with the seals and their signatures. */
  async verify(company: string, fromDay?: string, toDay?: string): Promise<AuditChainStatus> {
    const streams: AuditChainStatus['streams'] = [];
    for (const stream of AUDIT_STREAMS) {
      const all = await this.store.lines(company, stream);
      const seals = await this.store.seals(company, stream);
      let check: ChainCheck = await verifyChain(all, undefined, seals);
      if (check.ok) {
        for (const s of seals) if (!(await this.sealValid(s))) check = { ok: false, seq: s.lastSeq, why: 'seal' };
      }
      // A period asked for: the whole chain is still walked (a line is only right with the ones before).
      const inPeriod = all.filter((l) => (!fromDay || l.at.slice(0, 10) >= fromDay) && (!toDay || l.at.slice(0, 10) <= toDay));
      const last = inPeriod.at(-1) ?? all.at(-1);
      const lastSeal = seals.at(-1);
      const row: AuditChainStatus['streams'][number] = { stream, verifiedSeq: check.ok ? (last?.seq ?? 0) : check.seq - 1, verifiedAt: this.now() };
      if (lastSeal) row.lastSeal = await this.sealView(company, lastSeal, all.find((l) => l.seq === lastSeal.lastSeq));
      if (!check.ok) {
        row.problem = { seq: check.seq, why: check.why };
        // A5: a broken chain or seal is an alert (once per line and reason).
        const d = chainAlert({ at: this.now(), company, stream, seq: check.seq, why: check.why }, this.watchOf(company));
        if (d) this.raise(company, [d]);
      }
      this.checked.set(`${company}|${stream}`, { seq: row.verifiedSeq, at: row.verifiedAt!, ...(row.problem ? { problem: row.problem } : {}) });
      streams.push(row);
    }
    return { ok: streams.every((s) => !s.problem), streams };
  }

  private sealDays = new Map<string, string | null>();
  /**
   * A seal as the screens show it. R2 (A-06): seals follow server days, the screens the tool's
   * clock: `toolDay` is the tool's day of the sealed line, so the demo never shows a seal dated
   * after its own today.
   */
  private async sealView(company: string, seal: AuditSeal, line?: AuditEvent): Promise<NonNullable<AuditChainStatus['streams'][number]['lastSeal']>> {
    const key = `${company}|${seal.stream}|${seal.lastSeq}`;
    let toolDay = this.sealDays.get(key);
    if (toolDay === undefined) {
      const l = line ?? (await this.store.lines(company, seal.stream, seal.lastSeq, 1))[0];
      toolDay = l?.seq === seal.lastSeq && l.appAt ? l.appAt.slice(0, 10) : null;
      this.sealDays.set(key, toolDay);
    }
    return { day: seal.day, lastSeq: seal.lastSeq, hash: seal.hash, signedAt: seal.signedAt, ...(toolDay ? { toolDay } : {}) };
  }

  /** GET /api/audit/status: the last check and seal per chain (checks now when never checked). */
  async status(company: string): Promise<AuditChainStatus> {
    if (AUDIT_STREAMS.some((s) => !this.checked.has(`${company}|${s}`))) return this.verify(company);
    const streams: AuditChainStatus['streams'] = [];
    for (const stream of AUDIT_STREAMS) {
      const c = this.checked.get(`${company}|${stream}`)!;
      const lastSeal = (await this.store.seals(company, stream)).at(-1);
      const row: AuditChainStatus['streams'][number] = { stream, verifiedSeq: c.seq, verifiedAt: c.at };
      if (lastSeal) row.lastSeal = await this.sealView(company, lastSeal);
      if (c.problem) row.problem = c.problem;
      streams.push(row);
    }
    return { ok: streams.every((s) => !s.problem), streams };
  }
}

/** What a later step changed on top of an earlier snapshot: before = the earlier snapshot's after. */
export function stepChanges(earlier: DocChange[], later: DocChange[]): DocChange[] {
  const was = new Map(earlier.map((c) => [`${c.coll}\u0000${c.id}`, c]));
  const out: DocChange[] = [];
  for (const c of later) {
    const e = was.get(`${c.coll}\u0000${c.id}`);
    if (!e) {
      out.push(c);
      continue;
    }
    if (canonicalJson(e.after) === canonicalJson(c.after)) continue;
    out.push({ coll: c.coll, id: c.id, ...(e.after !== undefined ? { before: e.after } : {}), ...(c.after !== undefined ? { after: c.after } : {}) });
  }
  return out;
}

/** Meta settings as document changes for a system save (sites, desk users… rarely change there). */
function metaDocChanges(before?: Record<string, unknown>, after?: Record<string, unknown>): DocChange[] {
  if (!before || !after) return [];
  const out: DocChange[] = [];
  for (const k of ['company', 'sites', 'deskUsers', 'holidays', 'dayAccess', 'uploadMapping', 'surveys']) {
    if (canonicalJson(before[k]) !== canonicalJson(after[k])) out.push({ coll: `meta.${k}`, id: k, before: before[k], after: after[k] });
  }
  return out;
}

export { AUDIT_GENESIS };
