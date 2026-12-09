import { useEffect, useState } from 'react';
import type { PathsPlace, Run, TripStop } from '@pareto/paths/types';
import { hhmm } from '@web/lib/format.js';
import { run as fetchRun } from '../lib/api.js';
import { crowM } from '../lib/mapdata.js';
import { useI18n } from '../i18n/index.js';
import { Back } from './Icons.js';
import { LineBadge } from './LineBadge.js';
import { Notices } from './Notices.js';

export type RunState = { status: 'loading' | 'error' } | { status: 'ready'; run: Run };

export function useRun(tripId: string | null, lang: string): RunState {
  const [state, setState] = useState<RunState>({ status: 'loading' });
  useEffect(() => {
    if (!tripId) return;
    const ctl = new AbortController();
    setState({ status: 'loading' });
    fetchRun(tripId, lang, ctl.signal)
      .then((run) => setState({ status: 'ready', run }))
      .catch((e: unknown) => (e as Error).name !== 'AbortError' && setState({ status: 'error' }));
    return () => ctl.abort();
  }, [tripId, lang]);
  return state;
}

/**
 * Where on the run the stop it was looked up at stands. A station's platforms carry names and
 * numbers of their own ("…, gare routière"), so failing the same stop, the nearest one counts.
 */
export function stopOnRun(stops: TripStop[], place: PathsPlace): number {
  const same = stops.findIndex((s) => (s.ref && place.stopId ? s.ref === place.stopId : s.name === place.name));
  if (same >= 0) return same;
  let best = -1;
  let bestM = 300;
  stops.forEach((s, i) => {
    const m = crowM(s, place);
    if (m < bestM) [best, bestM] = [i, m];
  });
  return best;
}

/** The run of one vehicle: every stop it serves and when, from the stop it was looked up at. */
export function RunView(props: { state: RunState; place: PathsPlace; onBack: () => void; onStop: (s: PathsPlace) => void }) {
  const { t } = useI18n();
  const { state } = props;
  const run = state.status === 'ready' ? state.run : null;
  const here = run ? stopOnRun(run.stops, props.place) : -1;
  // The stops behind the vehicle are folded away: what matters is where it goes from here.
  const [before, setBefore] = useState(false);
  const first = before || here < 1 ? 0 : here;
  return (
    <article className="card" aria-labelledby="run-h">
      <header className="card-head">
        <button type="button" className="icon-button is-plain" aria-label={t('p.run.back')} title={t('p.run.back')} onClick={props.onBack}>
          <Back />
        </button>
        <div className="card-title">
          <h2 id="run-h" tabIndex={-1}>
            {run ? (
              <span className="run-title">
                <LineBadge line={run.line} />
                <span>{t('p.towards', { headsign: run.headsign })}</span>
              </span>
            ) : (
              t('p.run.stops')
            )}
          </h2>
          {run?.line.operator && <p>{run.line.operator}</p>}
        </div>
      </header>
      {state.status === 'loading' && <p className="hint is-busy">{t('p.run.loading')}</p>}
      {state.status === 'error' && (
        <p className="hint is-error" role="alert">
          {t('p.run.error')}
        </p>
      )}
      {run && (
        <>
          {run.notices && <Notices notices={run.notices} />}
          {here > 0 && (
            <button type="button" className="run-before" aria-expanded={before} onClick={() => setBefore(!before)}>
              {t('p.run.before', { n: here })}
              <span className={before ? 'chevron is-open' : 'chevron'} aria-hidden="true" />
            </button>
          )}
          <ol className={first > 0 ? 'run is-cut' : 'run'} aria-label={t('p.run.stops')}>
            {run.stops.map((s, i) => {
              if (i < first) return null;
              const time = s.departure ?? s.arrival;
              const cls = i < here ? 'is-passed' : i === here ? 'is-here' : '';
              return (
                <li key={i} className={cls}>
                  <button type="button" className="run-stop" aria-current={i === here ? 'location' : undefined} onClick={() => props.onStop({ name: s.name, kind: 'stop', lat: s.lat, lon: s.lon, ...(s.ref ? { stopId: s.ref } : {}) })}>
                    <span className="run-time">{time ? hhmm(time) : ''}</span>
                    <span className="run-rail" aria-hidden="true" />
                    <span className="run-name">{s.name}</span>
                    {s.platform && <span className="run-platform">{s.platform}</span>}
                  </button>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </article>
  );
}
