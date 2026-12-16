/**
 * F8 / G6 (A18): fleet and travel report, operations only. Headline, four tiles (fleet booked,
 * approvals outside the policy, claims, held by video), how people travelled, how much each vehicle
 * was booked (idle ones and a move to suggest), vehicles out of service, where trips go, permit
 * holders who drive to customers. CO2 is in the Climate report (cat. 6), money per cost centre in Finance.
 */
import { useModules } from '../../lib/modules.js';
import { useMemo, useState } from 'react';
import type { FleetReport as Report } from '@pareto/parking/contract';
import { defaultReportPeriod } from '@pareto/parking/contract';
import { fmtChf } from '@pareto/parking';
import { EvTag, href, ModeIcon, ScreenHead, Show, Stat, useApi, useI18n, useRoute, DateField, VehicleIcon } from '@pareto/parking-ui';
import { UseBar } from './FleetParts.js';
import { tr } from '../../lib/task.js';
import { fmtDate, fmtNum } from '../../lib/format.js';
import { useCompany } from '../../lib/data.js';
import { useAccess } from '../../lib/roles.js';
import { DestinationMap } from '../../components/DeskMap.js';

const chf = (x: number) => fmtChf(x, { decimals: 0 });
const MODE_COLOUR: Record<string, string> = { pt: '#1D4ED8', fleetCar: '#41618B', ownCar: '#A84C2B', fleetBike: '#2F7D5B', partner: '#7A5BA8', video: '#8A94A6' };

function Bar({ label, pct, value, colour, title }: { label: React.ReactNode; pct: number; value: string; colour: string; title?: string }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 34%) minmax(0, 1fr) minmax(70px, max-content)', gap: 10, alignItems: 'center', fontSize: 13 }} title={title}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      <span className="pd-bar" aria-hidden="true">
        <span style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: colour }} />
      </span>
      <span className="pd-k" style={{ textAlign: 'right' }}>
        {value}
      </span>
    </div>
  );
}

const hours = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;

export function FleetReportScreen() {
  const { t, lang } = useI18n();
  const { demoNow } = useApi();
  const today = (demoNow ?? new Date().toISOString()).slice(0, 10);
  const def = useMemo(() => defaultReportPeriod(today), [today]);
  const [period, setPeriod] = useState<{ from?: string; to?: string; siteId?: string }>({});
  const from = period.from ?? def.from;
  const to = period.to ?? def.to;
  const company = useCompany();
  const sites = useMemo(() => company?.sites ?? [], [company]);
  const res = useRoute('GET /api/reports/fleet', { query: { from, to, ...(period.siteId ? { siteId: period.siteId } : {}) } });
  return (
    <>
      <header style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <Show res={res}>
          {(r) => (
            <ScreenHead
              id="A18"
              // Run 5 F-07: the title is a noun with the period; the figures go under it.
              title={t('d.r3.fr.title', { period: `${fmtDate(r.from, lang)} – ${fmtDate(r.to, lang)}` })}
              sub={`${t('d.r3.fr.sub', { n: r.trips, v: r.byVehicle.reduce((a, v) => a + (v.count ?? 1), 0) })} · ${tr(t, r.headline)}`}
            />
          )}
        </Show>
      </header>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', margin: '6px 0 4px' }}>
        <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {t('d.fr.from')}
          <DateField className="dk-input" value={from} max={to} onChange={(e) => e.target.value && setPeriod({ ...period, from: e.target.value })} />
        </label>
        <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {t('d.fr.to')}
          <DateField className="dk-input" value={to} min={from} onChange={(e) => e.target.value && setPeriod({ ...period, to: e.target.value })} />
        </label>
        <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {t('d.fr.site')}
          <select className="pd-select" value={period.siteId ?? ''} onChange={(e) => setPeriod({ ...period, siteId: e.target.value || undefined })}>
            <option value="">{t('d.fr.allSites')}</option>
            {company?.sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        {period.from || period.to ? (
          <button type="button" className="pd-btn" onClick={() => setPeriod({ siteId: period.siteId })}>
            {t('d.fr.last3')}
          </button>
        ) : null}
      </div>
      <Show res={res}>{(r) => <Body r={r} sites={sites} />}</Show>
    </>
  );
}

function Body({ r, sites }: { r: Report; sites: { id: string; name: string; location: { lat: number; lon: number } }[] }) {
  const { t, lang } = useI18n();
  const policy = useRoute('GET /api/company/config', {});
  const fleetDay = policy.state === 'ok' ? policy.data.config.travel?.fleet : undefined;
  const days = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86_400_000) + 1;
  const maxModes = Math.max(1, ...r.byMode.map((m) => m.trips));
  const maxDest = Math.max(1, ...r.destinations.map((d) => d.trips));
  const vehicleLabel = (v: Report['byVehicle'][number]) => (v.vehicleId ? v.label : t('d.fr.ebikes', { n: v.count ?? 0 }));
  // Fleet screens: the server names the vehicles under target (one row per vehicle, e-bikes too).
  const idle = r.byVehicle.filter((v) => (v.use ? v.use.low : v.bookedPct < r.idleBelowPct));
  const idleText = r.idleText ? tr(t, r.byShape ? r.idleText : { ...r.idleText, params: { ...r.idleText.params, names: idle.map(vehicleLabel).join(', ') } }) : t('d.fr.allBusy', { pct: r.idleBelowPct });
  const ids = r.permitDrivers.employeeIds;
  // Modules (14 Dec): permit holders exist only with parking.
  const mods = useModules();
  const parkingOn = mods.parking;
  // HR and finance see this report but not every screen it links to.
  const access = useAccess();
  const sees = (area: 'fleet' | 'employees' | 'insights' | 'finance') => !!access?.see.includes(area);
  return (
    <>
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }} aria-label={t('d.fr.title')}>
        <Stat label={t('d.fr.booked')} value={`${r.bookedPct} %`} sub={t('d.fr.bookedSub', { from: fleetDay?.dayFrom ?? '07:00', to: fleetDay?.dayTo ?? '19:00' })} />
        {r.approvals ? (
          <Stat
            label={t('d.fr.approvals')}
            value={fmtNum(r.approvals.approved + r.approvals.refused + r.approvals.pending, lang)}
            sub={t('d.fr.approvalsSub', { ok: r.approvals.approved, no: r.approvals.refused, open: r.approvals.pending, h: r.approvals.medianHours ?? '–' })}
          />
        ) : null}
        {r.claims && (mods.travelExpense || r.claims.sent) ? (
          <Stat label={t('d.fr.claims')} value={fmtNum(r.claims.sent, lang)} sub={t('d.fr.claimsSub', { auto: r.claims.auto, open: r.claims.waiting, no: r.claims.refused, chf: chf(r.claims.refundedChf) })} />
        ) : null}
        <Stat label={t('d.fr.video')} value={t('d.fr.videoValue', { n: r.video.trips })} sub={access?.see.includes('travel') ? t('d.fr.videoSub', { time: hours(r.video.savedMin), chf: chf(r.video.savedChf) }) : t('d.b7.fr.videoSubTime', { time: hours(r.video.savedMin) })} />
      </section>
      {/* Two columns that each stack their cards, so a short card never waits for a tall one beside it (Cyprien, 10 Dec). */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 16, alignItems: 'flex-start' }}>
          <div style={{ flex: '1 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} aria-labelledby="fr-modes">
            <h2 id="fr-modes">{t('d.fr.modes')}</h2>
            {r.byMode.map((m) => (
              <Bar
                key={m.mode}
                label={
                  <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                    <ModeIcon mode={m.mode} size={20} />
                    {m.mode === 'partner' ? t('travel.mode.partners') : t(`travel.mode.${m.mode}`)}
                  </span>
                }
                pct={(m.trips / maxModes) * 100}
                value={`${r.trips ? Math.round((m.trips / r.trips) * 100) : 0} % · ${fmtNum(m.trips, lang)}`}
                colour={MODE_COLOUR[m.mode] ?? '#41618B'}
              />
            ))}
            {!r.byMode.length ? <span className="pd-k">{t('d.fr.noDest')}</span> : null}
          </section>
          {r.outOfService ? (
            <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }} aria-labelledby="fr-out">
              <h2 id="fr-out">{t('d.fr.out')}</h2>
              {r.outOfService.length ? (
                <table className="pd-table" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>{t('d.fr.outVehicle')}</th>
                      <th>{t('d.fr.outReason')}</th>
                      <th className="num">{t('d.fr.outDays')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.outOfService.map((o) => (
                      <tr key={o.vehicleId}>
                        <td>
                          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                            {o.shape ? <VehicleIcon shape={o.shape} size={20} /> : null}
                            {sees('fleet') ? <a href={href('fleet-vehicles', o.vehicleId)}>{o.label}</a> : o.label}
                          </span>
                          {o.siteName ? <div className="pd-k" style={{ fontSize: 11 }}>{o.siteName}</div> : null}
                        </td>
                        <td>{o.reasons.map((x) => t(`d.fl.reason.${x}`)).join(', ')}</td>
                        <td className="num">{fmtNum(o.days, lang)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <span className="pd-k">{t('d.fr.outNone')}</span>
              )}
              {r.damage ? (
                <div data-testid="fr-damage" style={{ borderTop: '1px solid var(--border)', paddingTop: 6, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <b>{t('d.fr.damage')}</b>
                  <span>{t('d.fr.damageLine', { n: r.damage.reports, b: r.damage.blocking })}</span>
                  <span className="pd-k">{t('d.fr.daysLost', { d: r.damage.daysLost.damage, s: r.damage.daysLost.service, o: r.damage.daysLost.other })}</span>
                </div>
              ) : null}
            </section>
          ) : null}
          {parkingOn || r.permitDrivers.count ? (
          <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-labelledby="fr-drivers">
            <h2 id="fr-drivers">{t('d.fr.drivers')}</h2>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>{t('d.fr.driversText', { n: r.permitDrivers.count, min: r.permitDrivers.minTrips })}</p>
            {ids.length && sees('employees') ? (
              <a className="pd-btn" style={{ alignSelf: 'flex-start' }} href={`${href('employees')}?ids=${ids.join(',')}`}>
                {t('d.fr.driversLink', { n: ids.length })}
              </a>
            ) : null}
          </section>
          ) : null}
          {/* Cyprien 11 Dec: destinations sit in the left column, beside the long use-by-type card. */}
          <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} aria-labelledby="fr-dest">
            <h2 id="fr-dest">{t('d.fr.dest')}</h2>
            {r.destinations.slice(0, 8).map((d) => (
              <Bar key={d.label} label={d.label} pct={(d.trips / maxDest) * 100} value={t('d.fr.trips', { n: d.trips })} colour="#41618B" />
            ))}
            {r.destinations.length ? (
              <>
                <DestinationMap sites={sites} points={r.destinations} height={240} />
                <span className="pd-k">{t('d.fr.destMap')}</span>
              </>
            ) : (
              <span className="pd-k">{t('d.fr.noDest')}</span>
            )}
          </section>
          </div>
          <div style={{ flex: '1 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-labelledby="fr-vehicles">
            <h2 id="fr-vehicles">{r.byShape ? t('d.fr.useByType') : t('d.fr.vehicles')}</h2>
            {r.byShape
              ? r.byShape.map((g) => (
                  <div key={g.shape} data-shape={g.shape} className="fs-rep-group">
                    <div className="fs-rep-row head">
                      <span className="fs-rep-name">
                        <VehicleIcon shape={g.shape} size={24} />
                        <b>{t('d.fs.group', { type: t(`d.fs.shape.${g.shape}`), n: g.count })}</b>
                      </span>
                      <UseBar u={{ measure: g.measure, value: g.value, ...(g.target !== undefined ? { target: g.target } : {}), low: g.low, trips: g.trips, bookedPct: 0 }} />
                    </div>
                    {r.byVehicle
                      .filter((v) => v.shape === g.shape && v.use)
                      .map((v) => (
                        <div key={v.vehicleId ?? v.label} className="fs-rep-row">
                          <span className="fs-rep-name sub">
                            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {v.vehicleId && sees('fleet') ? <a href={href('fleet-vehicles', v.vehicleId)} title={t('d.fr.openVehicle', { name: v.label })}>{v.label}</a> : v.label}
                              {v.electric ? <EvTag title={t('d.fs.ev')} /> : null}
                            </span>
                            {v.siteName ? <span className="fs-where">{v.siteName}</span> : null}
                          </span>
                          <UseBar u={v.use} />
                        </div>
                      ))}
                  </div>
                ))
              : r.byVehicle.map((v) => (
                  <Bar
                    key={v.vehicleId ?? v.kind}
                    label={v.vehicleId && sees('fleet') ? <a href={href('fleet-vehicles', v.vehicleId)} title={t('d.fr.openVehicle', { name: v.label })}>{v.label}</a> : vehicleLabel(v)}
                    pct={v.bookedPct}
                    value={`${v.bookedPct} %`}
                    colour={v.bookedPct >= r.idleBelowPct ? '#1D4ED8' : '#A84C2B'}
                  />
                ))}
            <span className="pd-k">{idleText}</span>
          </section>
          </div>
      </div>
      <p className="pd-k" style={{ marginTop: 10 }}>
        {t('d.fr.method')}{' '}
        {sees('insights') ? <a href={href('climate')}>{t('d.fr.toClimate')}</a> : null}
        {sees('insights') && sees('finance') ? ' · ' : null}
        {sees('finance') ? <a href={href('finance')}>{t('d.fr.toFinance')}</a> : null}
      </p>
    </>
  );
}
