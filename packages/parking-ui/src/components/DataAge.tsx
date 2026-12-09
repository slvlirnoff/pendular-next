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
  if (!u) return null;
  if (u.why === 'offline') return t('c.data.offline');
  if (u.why === 'noAddress') return t('c.data.noAddress');
  return t('c.data.error', { message: u.message ?? '' });
}

type State = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; problem: string | null } | { kind: 'failed'; message: string };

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
export function DataAge({ employeeId, employeeIds, what, dates, data, label, style }: { employeeId?: string; employeeIds?: string[]; what: RefreshWhat[]; dates?: string[]; data: Freshness | null | undefined; /** Replaces the age line (a list has no one age). */ label?: string; style?: React.CSSProperties }) {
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
      setState({ kind: 'done', problem });
      if (!problem) refresh();
    } catch (err) {
      setState({ kind: 'failed', message: err instanceof Error ? err.message : String(err) });
    }
  };
  // Mock mode cannot fetch anything: say so at once instead of an empty card.
  const offlineNow = !data && !label && mock && state.kind === 'idle';
  const note = offlineNow ? t('c.data.offline') : state.kind === 'done' ? (state.problem ?? t('c.data.updated')) : state.kind === 'failed' ? t('c.data.error', { message: state.message }) : null;
  return (
    <div className="pd-k pd-data-age" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', ...style }} aria-live="polite">
      <span>{label ?? dataAgeText(data, lang, t, demoNow)}</span>
      {ids.length && !offlineNow ? (
        <button type="button" className="pd-btn" style={{ minHeight: 28, padding: '4px 10px', fontSize: 12 }} disabled={state.kind === 'busy'} onClick={run}>
          {state.kind === 'busy' ? t('c.data.refreshing') : data || label ? t('c.data.refresh') : t('c.data.fetch')}
        </button>
      ) : null}
      {note ? <span style={state.kind === 'failed' || (state.kind === 'done' && state.problem) || offlineNow ? { color: 'var(--signal)' } : undefined}>{note}</span> : null}
    </div>
  );
}
