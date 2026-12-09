/**
 * How old saved Paths / Pareto / commute data is, with a Refresh button (T9). Used wherever
 * saved data is shown: desk A2 (Pareto and Paths cards), employee E1 (trips) and E2 (commute).
 *
 * With data: "Saved 9 Dec 2026, 13:25 · Refresh". Without: "No saved data yet · Fetch now".
 * Refresh asks POST /api/employees/:id/refresh; what was fetched reloads the page's views, what
 * could not be says why ("not available offline" in mock mode or without the live services).
 */
import { useState } from 'react';
import type { Lang } from '@pareto/parking';
import { fmtDateTime } from '@pareto/parking/format';
import type { RefreshResult, RefreshWhat } from '@pareto/parking/contract';
import { useApi } from '../api.js';
import { useI18n, type T } from '../i18n.js';

export interface Freshness {
  fetchedAt?: string;
  source?: 'saved' | 'live';
}

/** "9 Dec 2026, 13:25" in Zurich time (always with the year: it says how old the data is). */
export function formatFetchedAt(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return fmtDateTime(iso, lang, { year: true });
}

/**
 * The line saying how old the data is, or that there is none. Against the demo clock (R4): data
 * fetched after the demo's now (live, on the real clock) says "Fetched live", with no time that
 * would be later than the demo's.
 */
export function dataAgeText(data: Freshness | null | undefined, lang: Lang, t: T, demoNow?: string | null): string {
  if (!data) return t('c.data.missing');
  if (!data.fetchedAt) return t('c.data.saved');
  if (demoNow && Date.parse(data.fetchedAt) > Date.parse(demoNow)) return t('c.data.liveNow');
  return t(data.source === 'live' ? 'c.data.liveAt' : 'c.data.savedOn', { date: formatFetchedAt(data.fetchedAt, lang) });
}

/** Why a refresh fetched nothing; null when it fetched something. */
export function refreshProblem(results: RefreshResult[], t: T): string | null {
  if (results.some((r) => r.refreshed.length > 0)) return null;
  const u = results.flatMap((r) => r.unavailable)[0];
  return u ? unavailableText(u, t) : null;
}

/** Why one item could not be fetched, in words. */
function unavailableText(u: RefreshResult['unavailable'][number], t: T): string {
  if (u.why === 'offline') return t('c.data.offline');
  if (u.why === 'noAddress') return t('c.data.noAddress');
  return t('c.data.error', { message: u.message ?? '' });
}

/** A list refresh per person (R5, B6-01): changed, fetched but the same as saved (or answered from saved data), or failed and why. */
export interface RefreshReport {
  updated: string[];
  unchanged: string[];
  failed: { employeeId: string; why: string }[];
}

export function refreshReport(results: RefreshResult[], t: T): RefreshReport {
  const out: RefreshReport = { updated: [], unchanged: [], failed: [] };
  for (const r of results) {
    // X0: `changed` false = fetched again, same as saved; absent (older API) = counted as updated.
    const changed = r.changed ?? r.refreshed.some((x) => x.source === 'live' && x.changed !== false);
    if (r.refreshed.length && changed) out.updated.push(r.employeeId);
    else if (r.refreshed.length === 0 && r.unavailable.length) out.failed.push({ employeeId: r.employeeId, why: unavailableText(r.unavailable[0]!, t) });
    else out.unchanged.push(r.employeeId);
  }
  return out;
}

type State = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; problem: string | null; report?: RefreshReport } | { kind: 'failed'; message: string };

/**
 * The last outcome per refresh, kept outside the component: a successful refresh reloads the
 * page's views, which can remount this component (the employee screens do), and "Updated." must
 * survive that. Shown for OUTCOME_MS after the refresh.
 */
const OUTCOME_MS = 8000;
const outcomes = new Map<string, { state: State; at: number }>();
const recent = (key: string): State => {
  const o = outcomes.get(key);
  return o && Date.now() - o.at < OUTCOME_MS ? o.state : { kind: 'idle' };
};

/**
 * The age of `data` and a Refresh (or Fetch now) button. `employeeIds` with more than one id
 * refreshes the list (desk only).
 */
export function DataAge({
  employeeId,
  employeeIds,
  what,
  dates,
  data,
  label,
  style,
  disabledWhy,
  names,
}: {
  employeeId?: string;
  employeeIds?: string[];
  what: RefreshWhat[];
  dates?: string[];
  data: Freshness | null | undefined;
  /** Replaces the age line (a list has no one age). */
  label?: string;
  style?: React.CSSProperties;
  /** Refresh is off, and this says why (a read-only desk user, R5). */
  disabledWhy?: string;
  /** Names for the per-person report of a list refresh. */
  names?: Record<string, string>;
}) {
  const { client, mock, refresh, demoNow } = useApi();
  const { t, lang } = useI18n();
  const ids = employeeIds ?? (employeeId ? [employeeId] : []);
  const key = `${ids.join(',')}|${what.join(',')}|${(dates ?? []).join(',')}`;
  const [state, setLocal] = useState<State>(() => recent(key));
  const setState = (s: State) => {
    outcomes.set(key, { state: s, at: Date.now() });
    setLocal(s);
  };
  const run = async () => {
    setState({ kind: 'busy' });
    try {
      const body = { what, ...(dates ? { dates } : {}) };
      const results = ids.length === 1 ? [await client.call('POST /api/employees/:id/refresh', { params: { id: ids[0]! }, body })] : await client.call('POST /api/employees/refresh', { body: { ...body, employeeIds: ids } });
      const problem = refreshProblem(results, t);
      setState({ kind: 'done', problem, ...(ids.length > 1 ? { report: refreshReport(results, t) } : {}) });
      if (!problem) refresh();
    } catch (err) {
      setState({ kind: 'failed', message: err instanceof Error ? err.message : String(err) });
    }
  };
  // Mock mode cannot fetch anything: say so at once instead of an empty card.
  const offlineNow = !data && !label && mock && state.kind === 'idle';
  const report = state.kind === 'done' ? state.report : undefined;
  const note = offlineNow
    ? t('c.data.offline')
    : report
      ? t('c.data.report', { u: report.updated.length, s: report.unchanged.length, f: report.failed.length })
      : state.kind === 'done'
        ? (state.problem ?? t('c.data.updated'))
        : state.kind === 'failed'
          ? t('c.data.error', { message: state.message })
          : null;
  const who = (id: string) => names?.[id] ?? id;
  return (
    <div className="pd-k pd-data-age" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', ...style }} aria-live="polite">
      <span>{label ?? dataAgeText(data, lang, t, demoNow)}</span>
      {ids.length && !offlineNow ? (
        <button type="button" className="pd-btn" style={{ minHeight: 28, padding: '4px 10px', fontSize: 12 }} disabled={state.kind === 'busy' || !!disabledWhy} title={disabledWhy} onClick={run}>
          {state.kind === 'busy' ? t('c.data.refreshing') : data || label ? t('c.data.refresh') : t('c.data.fetch')}
        </button>
      ) : null}
      {note ? <span style={state.kind === 'failed' || (state.kind === 'done' && (state.problem || report?.failed.length)) || offlineNow ? { color: 'var(--signal)' } : undefined}>{note}</span> : null}
      {disabledWhy ? <span>{disabledWhy}</span> : null}
      {report && report.updated.length + report.unchanged.length + report.failed.length > 0 ? (
        <details style={{ flexBasis: '100%' }}>
          <summary style={{ cursor: 'pointer' }}>{t('c.data.reportDetails')}</summary>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {report.failed.map((f) => (
              <li key={f.employeeId}>
                <b>{t('c.data.reportFailed')}</b>: {who(f.employeeId)} · {f.why}
              </li>
            ))}
            {report.updated.length ? (
              <li>
                <b>{t('c.data.reportUpdated')}</b>: {report.updated.map(who).join(', ')}
              </li>
            ) : null}
            {report.unchanged.length ? (
              <li>
                <b>{t('c.data.reportUnchanged')}</b>: {report.unchanged.map(who).join(', ')}
              </li>
            ) : null}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
