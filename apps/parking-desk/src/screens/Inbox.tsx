import { useCallback, useState, type ReactNode } from 'react';
import { useModules } from '../lib/modules.js';
import { fmtChf, type DeskAction, type DocumentKind, type InboxReason, type Localized, type TextRef } from '@pareto/parking';
import type { FleetCalendar, InboxSiteLine, TravelInbox } from '@pareto/parking/contract';
import { cutAtWord, FilterChips, formatChf, Tabs, href, ScreenHead, UnreadBadge, useApi, useI18n } from '@pareto/parking-ui';
import { useAction, useCompany, useReadOnly, useRouteIf, useStaff, type Staff } from '../lib/data.js';
import { ReadOnlyNote } from '../components/ReadOnlyBanner.js';
import { AddressChangeReview, changeHolds, changeWhat } from '../components/AddressChanges.js';
import { CorrectAddress } from '../components/CorrectAddress.js';
import { CallBackMenu, CallBackPanel } from '../components/CallBack.js';
import { ContactLinks } from '../components/ContactLinks.js';
import { askedLine, bulkActions, dueState, needsReason, tr } from '../lib/task.js';
import { refusalText } from '../lib/words.js';
import { fmtDate, fmtDay, fmtWhen } from '../lib/format.js';
import { LastContactCell, PersonName, useOpenAsks, WaitingList } from '../components/InboxM5.js';
import { chipCounts, ofSite, TODO_CHIPS, type TodoChip, type TodoRow } from '../lib/todo.js';
import { CloseIncident } from './Reception.js';
import { useTodo } from '../lib/useTodo.js';
import { dashSite, useDashPrefs } from '../lib/dashPrefs.js';

export const REASON_LOOK: Record<InboxReason, [string, string]> = {
  appeal: ['#E8EDF4', 'var(--slate)'],
  proofToCheck: ['var(--signal-tint)', 'var(--signal)'],
  addressFailed: ['var(--signal-tint)', 'var(--signal)'],
  addressChange: ['var(--signal-tint)', 'var(--signal)'],
  addressCorrected: ['var(--signal-tint)', 'var(--signal)'],
  carpoolPartner: ['var(--accent-tint)', 'var(--accent-dark)'],
  spotCheck: ['var(--bg-alt)', 'var(--text-muted)'],
  quota: ['#E8EDF4', 'var(--slate)'],
  manualProcess: ['var(--bg-alt)', 'var(--text-muted)'],
  lateRequest: ['var(--bg-alt)', 'var(--text-muted)'],
  tieAtCutOff: ['var(--accent-tint)', 'var(--accent-dark)'],
  taxiToBook: ['var(--accent-tint)', 'var(--accent-dark)'],
  taxiCost: ['var(--bg-alt)', 'var(--text-muted)'],
};

export function ReasonPill({ reason }: { reason: InboxReason }) {
  const { t } = useI18n();
  const [bg, fg] = REASON_LOOK[reason];
  return (
    <span className="pd-pill" style={{ background: bg, color: fg }}>
      {t(`d.reason.${reason}`)}
    </span>
  );
}

/** Which chips show for the role and company (Partners only with the carpool module). */
const chipOn = (c: TodoChip, carpool: boolean) => c !== 'carpoolPartner' || carpool;
const chipLabel = (c: TodoChip, t: (k: string) => string) => (['address', 'calls', 'messages', 'dates', 'incidents', 'fleet', 'travel'].includes(c) ? t(`d.dash.chip.${c}`) : t(`d.group.${c}`));

/**
 * A1 Dashboard (Cyprien 10 Dec): the landing of the roles with work to do. On top, one line per site
 * (mobility manager), payroll and claims (HR) or the fleet (fleet manager); below, one To do list
 * where every kind of work is a row, filtered by one row of chips. Waiting on employee is the only
 * other view. The menu badges count the same rows (lib/todo.ts).
 */
/**
 * B2 (Y15, S2): a company not ready to go live says so on its dashboard, with the setup checklist
 * one click away (a new company read "To do 0 · Nothing to do").
 */
function SetupCard() {
  const { t } = useI18n();
  const res = useRouteIf(true, 'GET /api/onboarding', {});
  if (res.state !== 'ok' || res.data.ready) return null;
  // Counted as the checklist counts them: steps not started, plus problems to fix.
  const n = res.data.steps.reduce((a, s) => a + (s.state === 'todo' ? 1 : 0) + s.problems.filter((p) => p.level === 'fix').length, 0);
  if (!n) return null;
  return (
    <section className="pd-card dk-note" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }} data-testid="setup-card">
      <b>{t('d.b2.dash.setup', { n })}</b>
      <a className="pd-btn pri" href={href('onboarding', 'checklist')}>
        {t('d.b2.dash.open')}
      </a>
    </section>
  );
}

export function Dashboard() {
  const { t, l, lang } = useI18n();
  const { user, demoNow } = useApi();
  const company = useCompany();
  const modules = useModules();
  const readOnly = useReadOnly();
  const staff = useStaff();
  const siteOf = useCallback((id: string) => staff.sites[id] ?? null, [staff.sites]);
  const todo = useTodo(siteOf);
  const [prefs, setPrefs] = useDashPrefs(user);
  const [view, setView] = useState<'todo' | 'waiting'>('todo');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<DeskAction | null>(null);
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<string[] | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const { run, busy, error } = useAction();
  const cpName = (id: string) => company?.carParks.find((c) => c.id === id)?.name ?? id;
  const { sources, inbox } = todo;

  const lines = inbox?.sites ?? [];
  const siteId = dashSite(prefs, lines);
  const siteRows = ofSite(todo.rows, siteId);
  const counts = chipCounts(siteRows);
  const chips = TODO_CHIPS.filter((c) => counts[c] && chipOn(c, modules.carpool));
  const chip: TodoChip | 'all' = prefs.chip !== 'all' && counts[prefs.chip] ? prefs.chip : 'all';
  const rows = chip === 'all' ? siteRows : siteRows.filter((r) => r.chips.includes(chip));
  const openAsks = useOpenAsks(sources.parking);
  const nWaiting = (inbox?.waiting?.length ?? 0) + openAsks.length;
  const today = inbox?.today ?? (demoNow ?? '').slice(0, 10);

  // Bulk decide on the request rows, as before.
  const requestRows = rows.flatMap((r) => (r.kind === 'request' ? [r.item] : []));
  const live = new Set(requestRows.map((i) => i.requestId));
  const pickedItems = requestRows.filter((i) => picked.has(i.requestId));
  const actions = bulkActions(pickedItems);
  const allPicked = requestRows.length > 0 && requestRows.every((r) => picked.has(r.requestId));
  const canBulk = sources.parking && !readOnly;
  const nameOf = (id: string) => requestRows.find((i) => i.requestId === id)?.employee.name ?? id;
  const decide = async () => {
    if (!bulk) return;
    const r = await run('POST /api/desk/decide', {
      body: {
        requestIds: pickedItems.map((i) => i.requestId),
        decision: bulk,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      },
    });
    if (r) {
      setDone([
        t('d.inbox.saved', { n: r.updated.length, action: t(`d.act.${bulk}`) }),
        ...r.rejected.map((x) =>
          t('d.inbox.couldNot', {
            name: nameOf(x.requestId),
            why: refusalText(x.why, t),
          }),
        ),
      ]);
      setPicked(new Set());
      setBulk(null);
      setReason('');
    }
  };

  // Layout round 2 (M3): the head shows at once; the rest waits for every source, so nothing below it moves or reorders.
  const loading = !todo.ready || (sources.parking && (!inbox || !staff.ready)) || (!sources.parking && sources.travel && !todo.travel) || (!sources.parking && !sources.travel && sources.fleet && !todo.fleet);
  const cols = 5 + (canBulk ? 1 : 0) + (sources.parking ? 1 : 0);
  return (
    <>
      <ScreenHead
        id="A1"
        title={t('d.dash.title')}
        actions={
          lines.length > 1 ? (
            <select className="pd-select" aria-label={t('d.dash.site')} value={siteId ?? ''} onChange={(e) => setPrefs({ site: e.target.value })}>
              <option value="">{t('d.dash.allSites')}</option>
              {lines.map((s) => (
                <option key={s.siteId} value={s.siteId}>
                  {s.name}
                </option>
              ))}
            </select>
          ) : null
        }
      />
      {loading ? (
        <p className="pd-k">…</p>
      ) : (
      <>
      {sources.parking && !readOnly ? <SetupCard /> : null}
      {/* Modules (14 Dec): the site line is parking's (occupancy, gate list, rounds); off, the payroll or fleet line shows. */}
      {sources.parking && modules.parking ? (
        <SiteStrip lines={siteId ? lines.filter((s) => s.siteId === siteId) : lines} />
      ) : sources.travel && todo.travel && modules.travelExpense ? (
        <PayrollStrip x={todo.travel} />
      ) : sources.fleet && todo.fleet ? (
        <FleetStrip x={todo.fleet} />
      ) : null}

      {sources.parking ? (
        <Tabs
          label={t('d.dash.todo')}
          value={view}
          onChange={(x) => setView(x as typeof view)}
          items={[
            { id: 'todo', label: t('d.dash.todo'), count: siteRows.length },
            { id: 'waiting', label: t('d.dash.waiting'), count: nWaiting },
          ]}
        />
      ) : null}
      <section className="pd-card pd-listcard" aria-label={t('d.dash.todo')}>
        <div className="dk-dash-bar">
          {sources.parking ? null : (
            <h2>
              {t('d.dash.todo')} <span className="pd-k">{siteRows.length}</span>
            </h2>
          )}
          {sources.parking ? <ReadOnlyNote /> : null}
          {view === 'todo' && chips.length > 1 ? (
            <FilterChips
              label={t('d.dash.chips')}
              value={chip}
              onChange={(x) => setPrefs({ chip: x as typeof chip })}
              items={[{ id: 'all', label: t('d.filter.all'), count: siteRows.length }, ...chips.map((c) => ({ id: c, label: chipLabel(c, t), count: counts[c] ?? 0 }))]}
            />
          ) : null}
        </div>
        {view === 'waiting' && inbox ? (
          <WaitingList inbox={inbox} bare />
        ) : (
          <>
            {pickedItems.length > 0 && canBulk ? (
              <div className="dk-bulk" role="region" aria-label={t('d.inbox.bulk')}>
                <b>{t('d.inbox.picked', { n: pickedItems.length })}</b>
                {actions.length ? (
                  actions.map((a) => (
                    <button key={a} type="button" className={`pd-btn${bulk === a ? ' pri' : ''}`} aria-pressed={bulk === a} onClick={() => setBulk(a)}>
                      {t(`d.act.${a}`)}
                    </button>
                  ))
                ) : (
                  <span className="pd-k">{t('d.inbox.noShared')}</span>
                )}
                {bulk ? (
                  <form
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      flexBasis: '100%',
                    }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      void decide();
                    }}
                  >
                    <b>
                      {t('d.inbox.confirm', {
                        action: t(`d.act.${bulk}`),
                        n: pickedItems.length,
                      })}
                    </b>
                    <span>{pickedItems.map((i) => i.employee.name).join(', ')}</span>
                    {needsReason(bulk) ? (
                      <label
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 4,
                        }}
                      >
                        <span className="pd-k">{t('d.bulk.reasonLabel', { n: pickedItems.length })}</span>
                        <textarea
                          className="dk-input"
                          rows={2}
                          placeholder={t('d.bulk.reasonPh', {
                            action: t(`d.act.${bulk}`),
                          })}
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          required
                        />
                      </label>
                    ) : null}
                    {needsReason(bulk) && reason.trim() ? (
                      <span className="dk-note" style={{ margin: 0 }}>
                        {t('d.bulk.eachReads', {
                          names: pickedItems.map((i) => i.employee.name).join(', '),
                        })}{' '}
                        <q>{reason.trim()}</q>
                      </span>
                    ) : needsReason(bulk) ? (
                      <span className="pd-k">{t('d.bulk.reasonFirst')}</span>
                    ) : null}
                    <span style={{ display: 'flex', gap: 8 }}>
                      <button type="submit" className="pd-btn pri" disabled={busy || (needsReason(bulk) && !reason.trim())}>
                        {t('d.inbox.confirmGo')}
                      </button>
                      <button type="button" className="pd-btn" onClick={() => setBulk(null)}>
                        {t('d.cancel')}
                      </button>
                    </span>
                  </form>
                ) : null}
              </div>
            ) : null}
            {done ? (
              <div className="dk-note" role="status" style={{ margin: '0 16px 8px' }}>
                {done.map((x, k) => (
                  <div key={k}>{x}</div>
                ))}
              </div>
            ) : null}
            {error ? (
              <p className="pd-error" style={{ margin: '0 16px 8px' }}>
                {error}
              </p>
            ) : null}
            <div style={{ overflowX: 'auto' }}>
              <table className="pd-table dk-todo" data-testid="todo">
                <thead>
                  <tr>
                    {canBulk ? (
                      <th style={{ width: 32 }}>
                        <input
                          type="checkbox"
                          aria-label={t('d.inbox.pickAll')}
                          checked={allPicked}
                          disabled={!requestRows.length}
                          onChange={(e) => setPicked(e.target.checked ? new Set(requestRows.map((r) => r.requestId)) : new Set())}
                        />
                      </th>
                    ) : null}
                    <th>{t('d.dash.col.what')}</th>
                    <th>{t('d.dash.col.who')}</th>
                    <th>{t('d.col.why')}</th>
                    {sources.parking ? <th>{t('d.m5.col.lastContact')}</th> : null}
                    <th>{t('d.col.due')}</th>
                    <th>
                      <span className="dk-sr">{t('d.rounds.actions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <TodoLine
                      key={r.key}
                      r={r}
                      cols={cols}
                      today={today}
                      staff={staff}
                      lastContactCol={sources.parking}
                      pick={
                        canBulk
                          ? r.kind === 'request'
                            ? {
                                checked: picked.has(r.item.requestId),
                                set: (on: boolean) => {
                                  const next = new Set([...picked].filter((x) => live.has(x)));
                                  if (on) next.add(r.item.requestId);
                                  else next.delete(r.item.requestId);
                                  setPicked(next);
                                  setBulk(null);
                                },
                              }
                            : 'empty'
                          : null
                      }
                      open={openKey === r.key}
                      onOpen={() => setOpenKey(openKey === r.key ? null : r.key)}
                      onDone={(x) => {
                        setOpenKey(null);
                        setDone(x);
                      }}
                      cpName={cpName}
                      l={l}
                    />
                  ))}
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={cols} className="pd-k">
                        {t('d.dash.empty')}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      </>
      )}
    </>
  );
}

/** Mobility manager: one line per site; every figure links to where it lives (no buttons). */
function SiteStrip({ lines }: { lines: InboxSiteLine[] }) {
  const { t, l, lang } = useI18n();
  if (!lines.length) return null;
  return (
    <section className="pd-card dk-dash-strip" style={{ padding: 0, overflow: 'hidden' }} aria-label={t('d.dash.col.site')}>
      <div style={{ overflowX: 'auto' }}>
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('d.dash.col.site')}</th>
              <th>{t('d.dash.col.today')}</th>
              <th>{t('d.dash.col.daily')}</th>
              <th>{t('d.dash.col.yearly')}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((s) => {
              const pct = Math.round((s.occupancy.used / Math.max(1, s.occupancy.capacity)) * 100);
              const y = s.yearly;
              return (
                <tr key={s.siteId} data-testid="site-line">
                  <td style={{ fontWeight: 600 }}>{s.name}</td>
                  <td className="dk-nowrap">
                    <a href={href('occupancy', ...(s.gateCarParkId ? [s.gateCarParkId] : []))}>
                      {t('d.dash.occ', {
                        pct,
                        used: s.occupancy.used,
                        cap: s.occupancy.capacity,
                      })}
                    </a>
                    {s.gateCarParkId ? (
                      <>
                        {' · '}
                        <a href={href('occupancy', s.gateCarParkId, 'gate')}>{t('d.dash.gate')}</a>
                      </>
                    ) : null}
                  </td>
                  <td>
                    {s.daily ? (
                      <>
                        <a href={href('rounds', s.daily.roundId)}>
                          {t('d.dash.daily', {
                            day: fmtDay(s.daily.date, lang),
                            a: s.daily.requests,
                            b: s.daily.spaces,
                          })}
                        </a>
                        <div className="pd-k">{t('d.dash.dailyRuns', { when: fmtWhen(s.daily.runsAt, lang, t) })}</div>
                      </>
                    ) : (
                      <span className="pd-k">{t('d.dash.none')}</span>
                    )}
                  </td>
                  <td>
                    {y ? (
                      <>
                      <a href={href('rounds', y.roundId)}>
                        {y.opensOn
                          ? t('d.r6.dash.opens', { name: l(y.name), day: fmtDay(y.opensOn, lang) })
                          : y.status === 'simulated' || y.status === 'published'
                          ? t('d.dash.yearlyResult', {
                              name: l(y.name),
                              status: t(`d.roundStatus.${y.status}`),
                              g: y.granted,
                              w: y.waitlisted,
                              ap: y.appealsOpen,
                            })
                          : t('d.dash.yearlyOpen', {
                              name: l(y.name),
                              status: t(`d.roundStatus.${y.status}`),
                              r: y.requests,
                              s: y.spaces,
                            })}
                      </a>
                      {y.late ? (
                        <div role="alert" data-testid="dash-yearly-late" style={{ color: 'var(--signal)', fontWeight: 600 }}>
                          {t(`d.r6.dash.late.${y.late.kind}`, { name: l(y.name), results: fmtDay(y.late.resultsOn, lang), from: fmtDay(y.late.periodFrom, lang), n: y.late.days ?? 0 })}
                        </div>
                      ) : null}
                      </>
                    ) : (
                      <span className="pd-k">{t('d.dash.none')}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** HR: the month's claims and the payroll cut-off. */
function PayrollStrip({ x }: { x: TravelInbox }) {
  const { t, lang } = useI18n();
  const month = new Date(`${x.month}-15T12:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-GB' : `${lang}-CH`, { timeZone: 'UTC', month: 'long', year: 'numeric' });
  return (
    <section className="pd-card dk-dash-strip" style={{ padding: 0, overflow: 'hidden' }} aria-label={t('d.dash.hr.month')}>
      <div style={{ overflowX: 'auto' }}>
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('d.dash.hr.month')}</th>
              <th>{t('d.dash.hr.closes')}</th>
              <th>{t('d.dash.hr.claims')}</th>
              <th>{t('d.dash.hr.auto')}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ fontWeight: 600 }}>{month}</td>
              <td>{x.payrollClosesOn ? <a href={href('payroll')}>{fmtDay(x.payrollClosesOn, lang)}</a> : '–'}</td>
              <td className="dk-nowrap">
                <a href={href('payroll')}>
                  {t('d.dash.hr.claimsVal', {
                    n: x.totals.claims,
                    chf: fmtChf(x.totals.chf, { decimals: 2 }),
                  })}
                </a>
              </td>
              <td>
                {t('d.dash.hr.autoVal', {
                  n: x.totals.autoApproved,
                  of: x.totals.claims,
                })}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Fleet manager: the pool vehicles today. */
function FleetStrip({ x }: { x: FleetCalendar }) {
  const { t } = useI18n();
  const tl = x.tiles;
  return (
    <section className="pd-card dk-dash-strip" style={{ padding: 0, overflow: 'hidden' }} aria-label={t('d.dash.fl.fleet')}>
      <div style={{ overflowX: 'auto' }}>
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('d.dash.fl.fleet')}</th>
              <th>{t('d.dash.fl.free')}</th>
              <th>{t('d.dash.fl.off')}</th>
              <th>{t('d.dash.fl.bookings')}</th>
              <th>{t('d.dash.fl.booked')}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ fontWeight: 600 }}>
                <a href={href('fleet-vehicles')}>{t('d.dash.fl.vehicles', { n: tl.freeNow.of })}</a>
              </td>
              <td>
                <a href={href('fleet')}>
                  {t('d.dash.fl.freeVal', {
                    free: tl.freeNow.free,
                    of: tl.freeNow.of,
                  })}
                </a>
              </td>
              <td>{tl.offService.count ? `${tl.offService.count}${tl.offService.text ? `: ${tl.offService.text}` : ''}` : '0'}</td>
              <td>{tl.bookings.count}</td>
              <td>{tl.bookedPct} %</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** "Pool car to Morges, 2026-12-15" → "…, 15 Dec": the travel titles carry ISO dates, the screen never shows one. */
const datesIn = (text: string, lang: Parameters<typeof fmtDate>[1]) => text.replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (d) => fmtDate(d, lang));

type Pick = { checked: boolean; set(on: boolean): void } | 'empty' | null;

/** One row of the list: who, what, reason, last contact, due, and the one way to act on it. */
function TodoLine({
  r,
  cols,
  today,
  staff,
  lastContactCol,
  pick,
  open,
  onOpen,
  onDone,
  cpName,
  l,
}: {
  r: TodoRow;
  cols: number;
  today: string;
  staff: Staff;
  lastContactCol: boolean;
  pick: Pick;
  open: boolean;
  onOpen(): void;
  onDone(lines: string[]): void;
  cpName(id: string): string;
  l: (x: Localized | undefined) => string;
}) {
  const { t, lang } = useI18n();
  const readOnly = useReadOnly();
  const chf = (n: number) => fmtChf(n, { decimals: 2 });
  const fmtText = (x: TextRef) =>
    tr(t, {
      ...x,
      params: {
        ...x.params,
        ...(typeof x.params?.on === 'string' ? { on: fmtDate(x.params.on, lang) } : {}),
        ...(typeof x.params?.document === 'string' ? { document: t(`d.doc.${x.params.document}`) } : {}),
      },
    });
  let person: { id: string; name: string; department?: string } | null = null;
  let what: ReactNode = null;
  let why: ReactNode = null;
  let action: ReactNode = null;
  let requestId: string | undefined;
  // Layout review (L3): the row opens by its first link (what to do), no "Open" button.
  let target: string | null = null;
  const link = (to: string): null => {
    target = to;
    return null;
  };
  switch (r.kind) {
    case 'request': {
      const i = r.item;
      requestId = i.requestId;
      person = {
        id: i.employee.id,
        name: i.employee.name,
        department: i.employee.department,
      };
      what = (
        <>
          <div style={{ fontWeight: 600 }}>{l(i.offer.name)}</div>
          <div className="pd-k">
            {askedLine(i.asked, t, lang, cpName, (n) => formatChf(n, lang))
              .split(' · ')
              .slice(1)
              .join(' · ')}
          </div>
        </>
      );
      why = (
        <>
          <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {i.reasons.map((x) => (
              <ReasonPill key={x} reason={x} />
            ))}
            {i.reasons.length === 0 ? (
              <span
                className="pd-pill"
                style={{
                  background: 'var(--accent-tint)',
                  color: 'var(--accent-dark)',
                }}
              >
                {t('d.msg.newFromEmployee')}
              </span>
            ) : null}
            <UnreadBadge n={i.unread} label={t('d.inbox.unreadN', { n: i.unread ?? 0 })} />
          </span>
          <WhyText text={i.whyText} />
          <div className="pd-k">{tr(t, i.standingText)}</div>
        </>
      );
      action = link(href('requests', i.requestId));
      break;
    }
    case 'addressChange': {
      const a = r.change;
      person = {
        id: a.employeeId,
        name: staff.names[a.employeeId] ?? a.employeeId,
      };
      what = changeWhat(a, t, lang);
      why = <span className="pd-k">{changeHolds(a, t)}</span>;
      what = (
        <button type="button" className="pd-linkbtn dk-what" aria-expanded={open} onClick={onOpen}>
          {what}
        </button>
      );
      break;
    }
    case 'addressCheck': {
      // 11 Dec: one row a person; the panel sets the address, asks the employee or HR, or keeps it.
      const c = r.check;
      person = { id: c.employeeId, name: c.name };
      const src = c.stated ? t(`d.dash.addrSrc.${c.source}`, { address: c.stated.address }) : t('d.dash.addrSrc.record', { level: t(`d.ag.level.${c.level}`) });
      what = (
        <button type="button" className="pd-linkbtn dk-what" aria-expanded={open} onClick={onOpen} data-testid="address-check-row">
          {t('d.dash.addrCheck')}
        </button>
      );
      why = (
        <>
          <div>{src}</div>
          <div className="pd-k">{c.waiting.length ? t('d.dash.addrWaits', { list: waitList(c.waiting.map((w) => l(w.offerName))) }) : t('d.dash.addrNone')}</div>
        </>
      );
      break;
    }
    case 'call': {
      const c = r.contact;
      person = {
        id: c.employeeId,
        name: staff.names[c.employeeId] ?? c.employeeId,
      };
      // Cyprien 11 Dec: a call-back can be marked done, moved or removed (panel, or the row's ⋯).
      what = (
        <button type="button" className="pd-linkbtn dk-what" aria-expanded={open} onClick={onOpen} data-testid="call-back-row">
          {t('d.dash.callBack', { date: fmtDate(c.at, lang) })}
        </button>
      );
      why = <span className="pd-k">{c.summary}</span>;
      action = <CallBackMenu c={c} readOnly={readOnly} onOpen={onOpen} />;
      break;
    }
    case 'thread': {
      const x = r.thread;
      person = {
        id: x.employee.id,
        name: x.employee.name,
        department: x.employee.department,
      };
      what = t('d.dash.thread', { n: x.unread });
      why = <span className="pd-k">“{x.excerpt}”</span>;
      action = link(href('people', x.employee.id, 'thread'));
      break;
    }
    case 'date': {
      const d = r.due_;
      person = {
        id: d.employee.id,
        name: d.employee.name,
        department: d.employee.department,
      };
      what = t(`d.dash.date.${d.kind}`);
      why = <span className="pd-k">{fmtText(d.text)}</span>;
      action = link(d.requestId ? href('requests', d.requestId) : href('people', d.employee.id));
      break;
    }
    case 'fleet': {
      const f = r.fleet;
      what = t(`d.dash.fleet.${f.kind}`);
      // Y10 (run 4 F-03): the row already says "Damage to decide"; the reason is the damage itself, not the to-do sentence again.
      const damageWhat = f.kind === 'damage' && typeof f.text.params?.what === 'string' ? f.text.params.what : null;
      why = <span className="pd-k">{r.damage ? r.damage.damage.description : (damageWhat ?? tr(t, f.text))}</span>;
      if (r.damage?.who)
        person = {
          id: r.damage.who.id,
          name: r.damage.who.name,
          department: r.damage.who.department,
        };
      // R5 (N-06): who reported it, or who is late back, even without the damage list.
      else if (f.employeeId) person = { id: f.employeeId, name: staff.names[f.employeeId] ?? f.employeeId };
      action = link(href('fleet-vehicles', f.vehicleId));
      break;
    }
    case 'trip': {
      const x = r.trip;
      person = { id: x.who.id, name: x.who.name, department: x.who.department };
      what = t('d.dash.trip', { title: datesIn(x.title, lang) });
      why = (
        <span className="pd-k">
          {tr(t, x.why)}
          {x.reason?.note ? ` · “${x.reason.note}”` : ''}
        </span>
      );
      action = link(href('travel', x.trip.id));
      break;
    }
    case 'round': {
      const y = r.line.yearly!;
      what = t('d.dash.roundToPublish');
      why = <span className="pd-k">{t('d.dash.roundToPublishWhy', { name: l(y.name), granted: y.granted, waitlisted: y.waitlisted })}</span>;
      action = link(href('rounds', y.roundId));
      break;
    }
    case 'incident': {
      const x = r.incident;
      const i = x.incident;
      if (x.employee) person = { id: x.employee.id, name: x.employee.name, department: x.employee.department };
      what = t(i.reportedBy === 'employee' ? (i.kind === 'full' ? 'd.b5.dash.full' : 'd.b5.dash.taken') : 'd.b5.dash.reception', { carPark: x.carParkName, space: i.space ?? '', plate: i.plate });
      why = (
        <span className="pd-k">
          {i.text}
          {i.bookingId ? ` · ${t('d.b5.dash.given')}` : ''}
        </span>
      );
      action = <CloseIncident id={i.id} />;
      break;
    }
    case 'claim': {
      const x = r.claim;
      person = { id: x.who.id, name: x.who.name, department: x.who.department };
      what = t('d.dash.claim', {
        title: datesIn(x.title, lang),
        chf: chf(x.claim.claimedChf),
      });
      why = (
        <span className="pd-k">
          {x.why.map((w) => tr(t, w)).join(' ')}
          {x.refundReferenceChf != null ? ` ${t('d.dash.claimRef', { chf: chf(x.refundReferenceChf) })}` : ''}
        </span>
      );
      action = link(x.claim.tripId ? href('travel', x.claim.tripId) : href('travel'));
      break;
    }
  }
  const due = r.due ? dueState(r.due, today) : null;
  const vehicle = r.kind === 'fleet' ? r.fleet : null;
  return (
    <>
      <tr
        data-kind={r.kind}
        className={target || r.kind === 'addressCheck' || r.kind === 'addressChange' || r.kind === 'call' ? 'pd-row-click' : undefined}
        onClick={(e) => {
          // Dashboard rows (Cyprien 11 Dec): a click anywhere but on another link or button opens the task.
          if ((e.target as HTMLElement).closest('a, button, input, select, label, textarea, summary')) return;
          if (target) location.hash = target.replace(/^#/, '');
          else if (r.kind === 'addressCheck' || r.kind === 'addressChange' || r.kind === 'call') onOpen();
        }}
      >
        {pick ? <td>{pick === 'empty' ? null : <input type="checkbox" aria-label={t('d.inbox.pick', { name: person?.name ?? '' })} checked={pick.checked} onChange={(e) => pick.set(e.target.checked)} />}</td> : null}
        <td className="dk-what-cell">
          {target ? (
            <a className="dk-what" href={target}>
              {what}
            </a>
          ) : (
            what
          )}
        </td>
        <td>
          {vehicle ? <div>{vehicle.vehicleName}</div> : null}
          {person ? (
            <>
              <div className="dk-nowrap dk-todo-who">
                <PersonName id={person.id} name={person.name} />
                <ContactLinks employeeId={person.id} name={person.name} contact={staff.contacts[person.id]} {...(requestId ? { requestId } : {})} />
              </div>
              {person.department ? <div className="pd-k">{person.department}</div> : null}
            </>
          ) : null}
        </td>
        <td>{why}</td>
        {lastContactCol ? <td>{r.kind === 'request' ? <LastContactCell c={r.item.lastContact} today={today} /> : null}</td> : null}
        <td style={{ whiteSpace: 'nowrap' }}>
          {r.due ? fmtDate(r.due, lang) : ''}
          {due ? (
            <span
              className="pd-pill"
              style={{
                marginLeft: 6,
                background: 'var(--signal-tint)',
                color: 'var(--signal)',
              }}
            >
              {t(due === 'late' ? 'd.inbox.late' : 'd.inbox.dueSoon')}
            </span>
          ) : null}
        </td>
        <td style={{ textAlign: 'right' }}>{action}</td>
      </tr>
      {open && r.kind === 'addressCheck' ? <CorrectAddress employeeId={r.check.employeeId} name={r.check.name} home={r.check.home} {...(r.check.stated?.appealOf ? { appealOf: r.check.stated.appealOf } : {})} onClose={onOpen} /> : null}
      {open && r.kind === 'call' ? <CallBackPanel c={r.contact} name={person?.name ?? ''} readOnly={readOnly} onClose={onOpen} /> : null}
      {open && r.kind === 'addressChange' ? <AddressChangeReview a={r.change} name={person?.name ?? ''} readOnly={readOnly} onDone={onDone} onClose={onOpen} /> : null}
    </>
  );
}

export const DOC_KINDS: DocumentKind[] = ['disabilityCard', 'ptReceipt', 'bikeInvoice', 'shiftSchedule', 'medicalCertificate', 'other'];

export function DocSelect({ value, onChange, disabled }: { value: DocumentKind; onChange(d: DocumentKind): void; disabled?: boolean }) {
  const { t } = useI18n();
  return (
    <select className="pd-select" aria-label={t('d.inbox.doc')} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as DocumentKind)}>
      {DOC_KINDS.map((d) => (
        <option key={d} value={d}>
          {t(`d.doc.${d}`)}
        </option>
      ))}
    </select>
  );
}

/** Why a request is here; a long appeal text is cut at a word, with "more" to read it all (R6). */
function WhyText({ text }: { text: TextRef }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const excerpt = typeof text.params?.excerpt === 'string' ? text.params.excerpt : '';
  const short = cutAtWord(excerpt, 110);
  const shown = short.cut && !open ? { ...text, params: { ...text.params, excerpt: short.text } } : text;
  return (
    <div className="pd-k" style={{ marginTop: 4 }}>
      {tr(t, shown)}
      {short.cut ? (
        <>
          {' '}
          <button type="button" className="pd-linkbtn" aria-expanded={open} onClick={() => setOpen(!open)}>
            {t(open ? 'd.less' : 'd.more')}
          </button>
        </>
      ) : null}
    </div>
  );
}

/** World year run (13 Dec): one name per offer, with a count when it repeats ("Occasional parking ×88"), not one per request. */
function waitList(names: string[]): string {
  const n = new Map<string, number>();
  for (const x of names) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].map(([x, k]) => (k > 1 ? `${x} ×${k}` : x)).join(', ');
}
