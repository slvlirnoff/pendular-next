import { useEffect, useMemo, useRef, useState } from 'react';
import type { Departure, StopBoard, StopLine } from '@pareto/paths/types';
import { hhmm } from '@web/lib/format.js';
import { departures as fetchDepartures } from '../lib/api.js';
import { minutesUntil } from '../lib/time.js';
import { Clock } from './Clock.js';
import { OccupancyGauge } from './OccupancyGauge.js';
import { useI18n, type T } from '../i18n/index.js';
import { LineBadge } from './LineBadge.js';
import { Notices } from './Notices.js';

export type BoardState = { status: 'loading' | 'error' } | { status: 'ready'; board: StopBoard; more: 'idle' | 'loading' | 'error' };

/** The departures of a stop: the next ones, then later ones as they are asked for. */
export function useBoard(stopId: string | undefined, lang: string): { state: BoardState; more: () => void; retry: () => void } {
  const [state, setState] = useState<BoardState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const current = useRef(0);
  useEffect(() => {
    if (!stopId) return;
    const ctl = new AbortController();
    const mine = ++current.current;
    setState({ status: 'loading' });
    fetchDepartures(stopId, lang, undefined, ctl.signal)
      .then((board) => mine === current.current && setState({ status: 'ready', board, more: 'idle' }))
      .catch((e: unknown) => (e as Error).name !== 'AbortError' && mine === current.current && setState({ status: 'error' }));
    return () => ctl.abort();
  }, [stopId, lang, attempt]);

  const more = () => {
    if (state.status !== 'ready' || !state.board.later || !stopId || state.more === 'loading') return;
    const mine = current.current;
    const before = state.board;
    setState({ ...state, more: 'loading' });
    fetchDepartures(stopId, lang, before.later)
      .then((next) => {
        if (mine !== current.current) return;
        const lines = new Map(before.lines.map((l) => [`${l.mode}|${l.name}`, l] as const));
        for (const l of next.lines) if (!lines.has(`${l.mode}|${l.name}`)) lines.set(`${l.mode}|${l.name}`, l);
        setState({ status: 'ready', board: { ...before, departures: [...before.departures, ...next.departures], lines: [...lines.values()], later: next.later }, more: 'idle' });
      })
      .catch(() => mine === current.current && setState({ status: 'ready', board: before, more: 'error' }));
  };
  return { state, more, retry: () => setAttempt((a) => a + 1) };
}

/** "voie 3" for a train, "quai A" for anything else. */
export const platformLabel = (platform: string, rail: boolean, t: T) => t(rail ? 'p.platform.rail' : 'p.platform.other', { p: platform });

const FIRST = 8;
const lineKey = (l: { mode: string; name: string }) => `${l.mode}|${l.name}`;

/** The lines that call at a stop, and its next departures; a line can be looked at alone. */
export function Departures(props: { state: BoardState; onMore: () => void; onRetry: () => void; onRun: (d: Departure) => void }) {
  const { t } = useI18n();
  const [only, setOnly] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const { state } = props;
  const board = state.status === 'ready' ? state.board : null;
  const now = board ? new Date(board.now).getTime() : 0;
  const list = useMemo(() => (board?.departures ?? []).filter((d) => !only || lineKey(d.line) === only), [board, only]);
  if (state.status === 'loading') return <p className="hint is-busy">{t('p.dep.loading')}</p>;
  if (state.status === 'error' || !board)
    return (
      <p className="hint is-error" role="alert">
        {t('p.dep.error')}{' '}
        <button type="button" className="link-button" onClick={props.onRetry}>
          {t('p.retry')}
        </button>
      </p>
    );
  const loadingMore = state.status === 'ready' ? state.more : 'idle';
  const visible = all || only ? list : list.slice(0, FIRST);
  const showMore = () => {
    if (!all && !only && list.length > FIRST) setAll(true);
    else props.onMore();
  };
  const canMore = (!all && !only && list.length > FIRST) || !!board.later;
  return (
    <>
      {board.notices && <Notices notices={board.notices} />}
      {board.lines.length > 1 && <Lines lines={board.lines} only={only} onOnly={setOnly} />}
      <h3 className="section-title">{t('p.place.departures')}</h3>
      {visible.length === 0 ? (
        <p className="hint">{t(only ? 'p.dep.noneLine' : 'p.dep.none')}</p>
      ) : (
        <ol className="deps">
          {visible.map((d, i) => {
            const inMin = minutesUntil(d.time, now);
            const rail = d.line.mode === 'rail';
            return (
              <li key={`${d.tripId}-${i}`}>
                <button type="button" className={d.cancelled ? 'dep is-cancelled' : 'dep'} onClick={() => props.onRun(d)} aria-label={t('p.dep.row', { line: d.line.name, headsign: d.headsign, time: hhmm(d.time) })}>
                  <span className="dep-time">
                    {d.cancelled ? <b>{hhmm(d.scheduled)}</b> : <Clock at={d.time} scheduled={d.scheduled} live={d.realTime} />}
                  </span>
                  <span className="dep-line">
                    <LineBadge line={d.line} />
                  </span>
                  <span className="dep-to">
                    <span className="dep-headsign">{d.headsign}</span>
                    {d.cancelled && <span className="tag is-warn">{t('p.dep.cancelled')}</span>}
                  </span>
                  <span className="dep-side">
                    {inMin >= 0 && inMin < 60 && !d.cancelled && <span className="dep-in">{inMin === 0 ? t('p.dep.now') : t('p.dep.min', { n: inMin })}</span>}
                    {d.platform && <span className={d.platformChanged ? 'dep-platform is-changed' : 'dep-platform'}>{platformLabel(d.platform, rail, t)}</span>}
                    {!d.cancelled && d.occupancy && <OccupancyGauge level={d.occupancy} />}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {canMore && (
        <button type="button" className="more-button" onClick={showMore} disabled={loadingMore === 'loading'}>
          {t('p.dep.more')}
        </button>
      )}
      {loadingMore === 'error' && (
        <p className="hint is-error" role="alert">
          {t('p.dep.error')}
        </p>
      )}
    </>
  );
}

function Lines({ lines, only, onOnly }: { lines: StopLine[]; only: string | null; onOnly: (k: string | null) => void }) {
  const { t } = useI18n();
  return (
    <div className="lines" role="group" aria-label={t('p.place.lines')}>
      <h3 className="section-title">{t('p.place.lines')}</h3>
      <div className="lines-row">
        <button type="button" className="line-filter is-all" aria-pressed={only === null} onClick={() => onOnly(null)}>
          {t('p.place.allLines')}
        </button>
        {lines.map((l) => (
          <button key={lineKey(l)} type="button" className="line-filter" aria-pressed={only === lineKey(l)} onClick={() => onOnly(only === lineKey(l) ? null : lineKey(l))} title={l.towards.join(' · ')} aria-label={`${l.name}: ${l.towards.join(', ')}`}>
            <LineBadge line={l} />
          </button>
        ))}
      </div>
    </div>
  );
}
