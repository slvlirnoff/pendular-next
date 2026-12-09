/**
 * K4, A6b: every carpool crew with driver, plate, passengers and their answers, seats, spaces
 * freed and grace period. The desk sees every name (no aggregation, per Cyprien).
 */
import { useState } from 'react';
import type { CarpoolCrew } from '@pareto/parking';
import type { DeskCrewRow } from '@pareto/parking/contract';
import { href, ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';
import { CrewStatus, seatsOf } from '../components/CrewCard.js';
import { fmtDate } from '../lib/format.js';

const FILTERS = ['live', 'forming', 'active', 'grace', 'all'] as const;
type Filter = (typeof FILTERS)[number];

/** Pure: crews a filter keeps. "live" = everything but ended. Grace includes crews past it (standard price). */
export function filterCrews(rows: DeskCrewRow[], f: Filter): DeskCrewRow[] {
  const keep = (s: CarpoolCrew['status']) => (f === 'all' ? true : f === 'live' ? s !== 'ended' : f === 'grace' ? s === 'grace' || s === 'standardPrice' : s === f);
  return rows.filter((r) => keep(r.crew.status));
}

/** Pure: the counts at the top. */
export function crewTotals(rows: DeskCrewRow[]) {
  const live = rows.filter((r) => r.crew.status !== 'ended');
  return {
    live: live.length,
    forming: live.filter((r) => r.crew.status === 'forming').length,
    grace: live.filter((r) => r.crew.status === 'grace' || r.crew.status === 'standardPrice').length,
    riders: live.reduce((a, r) => a + seatsOf(r).confirmed, 0),
    invited: live.reduce((a, r) => a + seatsOf(r).invited, 0),
    freed: live.reduce((a, r) => a + r.spacesFreed, 0),
  };
}

export function Crews() {
  const { t, lang } = useI18n();
  const res = useRoute('GET /api/desk/carpool/crews', {});
  const [f, setF] = useState<Filter>('live');
  return (
    <Show res={res}>
      {(rows) => {
        const n = crewTotals(rows);
        const shown = filterCrews(rows, f);
        return (
          <>
            <ScreenHead id="A6" title={t('d.k4.crews.title')} sub={t('d.k4.crews.sub', n)} />
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }} role="group" aria-label={t('d.k4.crews.filter')}>
              {FILTERS.map((x) => (
                <button key={x} type="button" className="pd-btn" aria-pressed={f === x} style={f === x ? { background: 'var(--accent-tint)', color: 'var(--accent)', borderColor: 'var(--accent-tint-strong)' } : undefined} onClick={() => setF(x)}>
                  {t(`d.k4.crews.f.${x}`)}
                </button>
              ))}
              <a href={href('insights')} className="pd-k" style={{ marginLeft: 'auto' }}>
                {t('d.k4.crews.toInsights')}
              </a>
            </div>
            <section className="pd-card" style={{ padding: 0, overflowX: 'auto' }}>
              {shown.length === 0 ? (
                <p className="pd-k" style={{ padding: 16 }}>
                  {t('d.k4.crews.none')}
                </p>
              ) : (
                <table className="pd-table">
                  <thead>
                    <tr>
                      <th>{t('d.k4.crew.driver')}</th>
                      <th>{t('d.k4.crew.passengers')}</th>
                      <th className="num">{t('d.k4.crew.seats')}</th>
                      <th className="num">{t('d.k4.crew.freed')}</th>
                      <th>{t('d.k4.crews.status')}</th>
                      <th>{t('d.k4.crew.permit')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => {
                      const s = seatsOf(r);
                      return (
                        <tr key={r.crew.id}>
                          <td>
                            <b>{r.driver.name}</b>
                            <div className="pd-k">
                              {r.crew.id}
                              {r.crew.plate ? ` · ${r.crew.plate}` : ''} · {t('d.k4.crews.since', { date: fmtDate(r.crew.createdAt, lang) })}
                            </div>
                          </td>
                          <td>
                            {r.passengers.length
                              ? r.passengers.map((p) => (
                                  <div key={p.id}>
                                    {p.name} <span className="pd-k">· {t(`d.k4.crew.p.${p.state}`)}</span>
                                  </div>
                                ))
                              : <span className="pd-k">{t('d.k4.crew.noPassenger')}</span>}
                          </td>
                          <td className="num">
                            {s.confirmed + s.invited} / {r.crew.seats}
                          </td>
                          <td className="num">{r.spacesFreed}</td>
                          <td>
                            <CrewStatus crew={r.crew} />
                          </td>
                          <td>
                            <a href={href('requests', r.crew.permitRequestId)}>{r.crew.permitRequestId}</a>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </section>
            <p className="pd-k">{t('d.k4.crews.foot')}</p>
          </>
        );
      }}
    </Show>
  );
}
