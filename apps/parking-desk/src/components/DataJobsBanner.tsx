import { useEffect, useRef, useState } from 'react';
import { useApi, useI18n } from '@pareto/parking-ui';
import type { DataJob, EmployeeDataStatus } from '@pareto/parking/contract';
import { fmtNum } from '../lib/format.js';

const FAST_MS = 2000;
const SLOW_MS = 15000;

/**
 * Cyprien 10 Dec: on every desk screen while the background jobs after an upload still have work
 * (addresses, commutes, trips): one bar per job and why rounds wait. Screens reload when they end.
 */
export function DataJobsBanner() {
  const { t, lang } = useI18n();
  const { client, version, refresh, user } = useApi();
  const [s, setS] = useState<EmployeeDataStatus | null>(null);
  const wasLeft = useRef(false);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let next = SLOW_MS;
      try {
        const got = await client.call('GET /api/data-jobs', {});
        if (!live) return;
        setS(got);
        const left = got.addresses.left + got.commutes.left + (got.trips.offline ? 0 : got.trips.left) > 0;
        // The jobs just ended: screens show the new addresses and commutes.
        if (wasLeft.current && !left) refresh();
        wasLeft.current = left;
        if (left) next = FAST_MS;
      } catch {
        // Roles or mock mode without the route: try again later, show nothing.
      }
      if (live) timer = setTimeout(tick, next);
    };
    void tick();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
    // A save (an upload) checks at once.
  }, [client, version, user, refresh]);
  if (!s) return null;
  const jobs: [string, DataJob][] = [
    ['addresses', s.addresses],
    ['commutes', s.commutes],
    ...(s.trips.offline ? [] : ([['trips', s.trips]] as [string, DataJob][])),
  ];
  if (!jobs.some(([, j]) => j.left > 0)) return null;
  return (
    <div className="pd-banner dk-datajobs" role="status" data-testid="data-jobs-banner">
      <b>{t('d.b4.data.title')}</b>
      <div className="dk-datajobs-rows">
        {jobs.map(([k, j]) => {
          const total = j.done + j.left;
          return (
            <div key={k} className="dk-datajobs-row">
              <span>{t(`d.b4.data.${k}`)}</span>
              <progress max={total || 1} value={j.done} aria-label={t(`d.b4.data.${k}`)} />
              <span className="num">
                {t('d.b4.data.count', { done: fmtNum(j.done, lang), total: fmtNum(total, lang) })}
                {j.failed ? ` · ${t('d.b4.data.failed', { n: fmtNum(j.failed, lang) })}` : ''}
              </span>
            </div>
          );
        })}
      </div>
      {s.busy ? <span>{t('d.b4.data.rounds')}</span> : null}
    </div>
  );
}
