/**
 * Organic usage simulation support (S1, S1b; review "Organic usage simulation", 12 Dec 2026).
 * Demo only: save and restore the whole demo state under a name, and start states the
 * simulation's director restores before day one. Never used by the screens.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Round } from '@pareto/parking';
import { HttpError } from './service.js';
import { sendCampaignStep } from './notify.js';
import type { Service } from './service.js';
import { Db, type Snapshot } from './state.js';

const NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** Where snapshots are kept: `PARKING_SNAPSHOT_DIR`, else a folder in the system temp dir. */
export function snapshotDir(): string {
  return process.env.PARKING_SNAPSHOT_DIR || join(tmpdir(), 'pendular-snapshots');
}

function checkName(name: unknown): string {
  if (typeof name !== 'string' || !NAME.test(name)) throw new HttpError(400, 'badRequest', 'name: lower-case letters, digits and hyphens, at most 60');
  return name;
}

export interface SnapshotInfo {
  name: string;
  /** The demo clock when it was saved. */
  now: string;
  savedAt: string;
  bytes: number;
}

/** Saves the current state (demo clock included) as `<name>.json`. The audit log is not part of it. */
export function saveSnapshot(svc: Service, name: unknown, dir = snapshotDir()): SnapshotInfo {
  const n = checkName(name);
  mkdirSync(dir, { recursive: true });
  const text = JSON.stringify(svc.db.snapshot());
  writeFileSync(join(dir, `${n}.json`), text);
  return { name: n, now: svc.now, savedAt: new Date().toISOString(), bytes: text.length };
}

export function listSnapshots(dir = snapshotDir()): SnapshotInfo[] {
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  return files
    .map((f) => {
      const path = join(dir, f);
      const st = statSync(path);
      let now = '';
      try {
        // The clock sits in meta, near the start of the file: no need to parse the whole state.
        now = /"now":"([^"]+)"/.exec(readFileSync(path, 'utf8').slice(0, 200_000))?.[1] ?? '';
      } catch {
        /* unreadable: listed without a clock */
      }
      return { name: f.slice(0, -5), now, savedAt: st.mtime.toISOString(), bytes: st.size };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Loads `<name>.json` as the working state. The caller writes it to the store. */
export function restoreSnapshot(svc: Service, name: unknown, dir = snapshotDir()): { name: string; now: string } {
  const n = checkName(name);
  let snap: Snapshot;
  try {
    snap = JSON.parse(readFileSync(join(dir, `${n}.json`), 'utf8')) as Snapshot;
  } catch {
    throw new HttpError(404, 'notFound', `No snapshot named ${n}`);
  }
  if (!snap?.meta || !snap.collections) throw new HttpError(400, 'badRequest', `Snapshot ${n} is not a demo state`);
  svc.db = new Db(snap);
  svc.db.commit();
  return { name: n, now: svc.now };
}

// ---------------------------------------------------------------------------------------------
// Start states (S1b)
// ---------------------------------------------------------------------------------------------

export const SCENARIOS = ['open-round-2027'] as const;
export type ScenarioName = (typeof SCENARIOS)[number];

/** Share of eligible people whose 2027 request is taken back, so they still have to ask during the run. */
const NOT_ASKED_SHARE = 0.3;

// Open since 1 Oct as in the seed (requests are dated October), the close moved to 14 Dec.
const OPEN = { opensOn: '2026-10-01', closesOn: '2026-12-14', runsOn: '2026-12-15', resultsOn: '2026-12-17', appealsCloseOn: '2026-12-31', reminders: ['2026-10-28', '2026-11-30'], lastReminderOn: '2026-12-10' };

/** A stable number in [0, 1) from a string (same people left out on every run). */
function unit(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}

/**
 * From the seed, the state the simulation starts on. `open-round-2027`: Wed 9 Dec 2026 10:00 with
 * both 2027 yearly rounds still open (Cyprien, 12 Dec): requests close Mon 14 Dec 23:59, the rounds
 * run Tue 15 Dec 06:00, results planned Thu 17 Dec, appeals to 31 Dec. The draft results are gone,
 * about 30% of the people who had asked have not asked yet. The round opened 1 Oct (announce), reminders
 * went out 28 Oct and 30 Nov with the new closing date, the last one (people who have not asked) is due
 * 10 Dec and not sent.
 */
export function applyScenario(svc: Service, name: unknown): { name: ScenarioName; rounds: string[]; requestsTakenBack: number; announced: number } {
  if (!SCENARIOS.includes(name as ScenarioName)) throw new HttpError(400, 'badRequest', `Unknown scenario; one of ${SCENARIOS.join(', ')}`);
  svc.reset();
  const db = svc.db;
  const now = svc.now;
  const offset = now.slice(19) || '+01:00';
  const at = (d: string, hhmm: string) => `${d}T${hhmm}:00${offset}`;
  const yearly = db.all('rounds').filter((r) => r.kind === 'yearly' && r.covers.from === '2027-01-01' && r.status !== 'published');
  const roundIds = new Set(yearly.map((r) => r.id));

  // Every id that something other than its own request names: those requests stay (stories).
  const named = new Set<string>();
  const ownIds = new Set(db.all('requests').filter((r) => r.roundId && roundIds.has(r.roundId)).map((r) => r.id));
  for (const coll of ['grants', 'deskThread', 'contacts', 'notifications', 'outbox', 'incidents', 'crews', 'addressChanges'] as const) {
    const text = JSON.stringify(db.all(coll));
    for (const id of ownIds) if (text.includes(`"${id}"`)) named.add(id);
  }
  let takenBack = 0;
  for (const r of db.all('requests')) {
    if (!r.roundId || !roundIds.has(r.roundId) || r.status !== 'submitted' || named.has(r.id)) continue;
    if (db.get('employees', r.employeeId)?.persona) continue;
    if (unit(`sim-notasked-${r.id}`) >= NOT_ASKED_SHARE) continue;
    db.remove('requests', r.id);
    takenBack++;
  }

  // The offers' calendars carry the dates the employee app shows.
  for (const offerId of new Set(yearly.map((r) => r.offerId))) {
    const o = db.get('offers', offerId);
    if (o) db.put('offers', { ...o, calendar: { ...o.calendar, opensOn: OPEN.opensOn, closesOn: OPEN.closesOn, runsOn: OPEN.runsOn } });
  }

  // The old campaign's news and mails (October dates) go; the new announce and first reminder are sent at their dates.
  for (const n of db.all('notifications')) if (n.roundId && roundIds.has(n.roundId)) db.remove('notifications', n.id);
  for (const m of db.all('outbox')) if (m.roundId && roundIds.has(m.roundId)) db.remove('outbox', m.id);
  for (const id of roundIds) db.remove('roundHistory', id);

  let announced = 0;
  const asked = (empId: string, roundId: string) => db.all('requests').some((q) => q.employeeId === empId && q.roundId === roundId);
  for (const r of yearly) {
    const open: Round = {
      ...r,
      status: 'open',
      opensAt: at(OPEN.opensOn, '00:00'),
      closesAt: at(OPEN.closesOn, '23:59'),
      runsAt: at(OPEN.runsOn, '06:00'),
      offerDates: { opensOn: OPEN.opensOn, closesOn: OPEN.closesOn, runsOn: OPEN.runsOn },
      overrides: [],
    };
    delete open.result;
    delete open.publishedAt;
    delete open.publishedBy;
    const staff = db.all('employees').filter((e) => e.siteId === r.siteId && !(e.employment?.to && e.employment.to < svc.today()));
    const holders = new Set(db.all('grants').filter((g) => g.offerId === r.offerId && g.from <= '2026-12-31' && g.to >= '2026-12-31').map((g) => g.employeeId));
    // The tool sends on those days: the clock is set back for the sends, then forward again.
    db.meta.now = at(OPEN.opensOn, '08:00');
    const ann = sendCampaignStep(svc, open, 'announce', staff.map((e) => e.id));
    // A reminder reaches 2026 holders who had not asked by that day (request dates are kept).
    const askedBy = (empId: string, on: string) => db.all('requests').some((q) => q.employeeId === empId && q.roundId === r.id && q.createdAt.slice(0, 10) <= on);
    const sent = OPEN.reminders.map((on) => {
      db.meta.now = at(on, '08:00');
      return sendCampaignStep(svc, open, 'reminder', staff.filter((e) => holders.has(e.id) && !askedBy(e.id, on)).map((e) => e.id));
    });
    const rem = sent.flat();
    db.meta.now = now;
    announced += ann.length;
    // News of people who have asked since are read.
    for (const id of [...ann, ...rem]) {
      const n = db.get('notifications', id);
      if (n && asked(n.employeeId, r.id)) db.put('notifications', { ...n, readAt: n.at });
    }
    const c = r.campaign;
    open.campaign = {
      ...(c ?? {}),
      dates: [
        { id: `${r.id}-announce`, step: 'announce', on: OPEN.opensOn, sentAt: at(OPEN.opensOn, '08:00'), reached: ann.length },
        ...OPEN.reminders.map((on, i) => ({ id: `${r.id}-reminder-${i + 1}`, step: 'reminder' as const, on, audience: 'notAsked' as const, sentAt: at(on, '08:00'), reached: sent[i]!.length })),
        { id: `${r.id}-reminder-${OPEN.reminders.length + 1}`, step: 'reminder', on: OPEN.lastReminderOn, audience: 'notAsked' },
        { id: `${r.id}-close`, step: 'close', on: OPEN.closesOn },
        { id: `${r.id}-results`, step: 'results', on: OPEN.resultsOn },
        { id: `${r.id}-appealsClose`, step: 'appealsClose', on: OPEN.appealsCloseOn },
      ],
      appealWithinDays: c?.appealWithinDays ?? 14,
    };
    db.put('rounds', open);
  }
  db.touchMeta();
  db.commit();
  return { name: name as ScenarioName, rounds: [...roundIds], requestsTakenBack: takenBack, announced };
}
