/**
 * F8 (A18): fleet and travel report. Headline, four tiles (CO2, cost, fleet booked, held by video),
 * how people travelled, how much each vehicle was booked (idle ones and a move to suggest), where
 * trips go (bars and a map), permit holders who drive to customers (link into Employees), and what
 * each cost centre was charged. The Scope 3 category 6 workbook downloads from here.
 */
import { useMemo, useState } from 'react';
import type { FleetReport as Report } from '@pareto/parking/contract';
import { defaultReportPeriod } from '@pareto/parking/contract';
import { fmtChf } from '@pareto/parking';
import { href, ScreenHead, Show, Stat, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { tr } from '../../lib/task.js';
import { fmtDate, fmtNum } from '../../lib/format.js';
import { useCompany } from '../../lib/data.js';
import { useAccess } from '../../lib/roles.js';
import { FileButton } from '../../reports/parts.js';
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
  const year = to.slice(0, 4);
  return (
    <>
      <header style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <Show res={res}>
          {(r) => (
            <ScreenHead
              id="A18"
              title={tr(t, r.headline)}
              sub={t('d.fr.sub', { period: `${fmtDate(r.from, lang)} – ${fmtDate(r.to, lang)}`, n: r.trips, v: r.byVehicle.reduce((a, v) => a + (v.count ?? 1), 0) })}
            />
          )}
        </Show>
        <FileButton route="GET /api/exports/scope3-cat6.xlsx" args={{ query: { year } }} file={`scope3-cat6-${year}.xlsx`} title={t('d.fr.xlsxTitle')}>
          {t('d.fr.xlsx', { year })}
        </FileButton>
      </header>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', margin: '6px 0 4px' }}>
        <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {t('d.fr.from')}
          <input className="dk-input" type="date" value={from} max={to} onChange={(e) => e.target.value && setPeriod({ ...period, from: e.target.value })} />
        </label>
        <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {t('d.fr.to')}
          <input className="dk-input" type="date" value={to} min={from} onChange={(e) => e.target.value && setPeriod({ ...period, to: e.target.value })} />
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
  const idle = r.byVehicle.filter((v) => v.bookedPct < r.idleBelowPct);
  // The idle sentence names the vehicles in the reader's language (e-bikes are a group).
  const idleText = r.idleText ? tr(t, { ...r.idleText, params: { ...r.idleText.params, names: idle.map(vehicleLabel).join(', ') } }) : t('d.fr.allBusy', { pct: r.idleBelowPct });
  const ids = r.permitDrivers.employeeIds;
  // HR and finance see this report but not every screen it links to.
  const access = useAccess();
  const sees = (area: 'fleet' | 'employees') => !!access?.see.includes(area);
  return (
    <>
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }} aria-label={t('d.fr.title')}>
        <Stat
          label={t('d.fr.co2')}
          value={t('d.fr.tonnes', { t: (r.co2Kg / 1000).toLocaleString(lang === 'en' ? 'en-GB' : `${lang}-CH`, { maximumFractionDigits: 1, minimumFractionDigits: 1 }) })}
          sub={r.co2ChangePct === null ? t('d.fr.noBefore') : t('d.fr.change', { pct: `${r.co2ChangePct > 0 ? '+' : ''}${r.co2ChangePct}`, days })}
        />
        <Stat label={t('d.fr.cost')} value={chf(r.costChf.fleet + r.costChf.claims)} sub={t('d.fr.costSub', { fleet: chf(r.costChf.fleet), claims: chf(r.costChf.claims) })} />
        <Stat label={t('d.fr.booked')} value={`${r.bookedPct} %`} sub={t('d.fr.bookedSub', { from: fleetDay?.dayFrom ?? '07:00', to: fleetDay?.dayTo ?? '19:00' })} />
        <Stat label={t('d.fr.video')} value={t('d.fr.videoValue', { n: r.video.trips })} sub={t('d.fr.videoSub', { time: hours(r.video.savedMin), chf: chf(r.video.savedChf) })} />
      </section>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 16, marginTop: 16 }}>
        <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} aria-labelledby="fr-modes">
          <h2 id="fr-modes">{t('d.fr.modes')}</h2>
          {r.byMode.map((m) => (
            <Bar
              key={m.mode}
              label={m.mode === 'partner' ? t('travel.mode.partners') : t(`travel.mode.${m.mode}`)}
              pct={(m.trips / maxModes) * 100}
              value={`${r.trips ? Math.round((m.trips / r.trips) * 100) : 0} % · ${fmtNum(m.trips, lang)}`}
              colour={MODE_COLOUR[m.mode] ?? '#41618B'}
            />
          ))}
          {!r.byMode.length ? <span className="pd-k">{t('d.fr.noDest')}</span> : null}
        </section>
        <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} aria-labelledby="fr-vehicles">
          <h2 id="fr-vehicles">{t('d.fr.vehicles')}</h2>
          {r.byVehicle.map((v) => (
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
        <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-labelledby="fr-drivers">
          <h2 id="fr-drivers">{t('d.fr.drivers')}</h2>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>{t('d.fr.driversText', { n: r.permitDrivers.count, min: r.permitDrivers.minTrips })}</p>
          {ids.length && sees('employees') ? (
            <a className="pd-btn" style={{ alignSelf: 'flex-start' }} href={`${href('employees')}?ids=${ids.join(',')}`}>
              {t('d.fr.driversLink', { n: ids.length })}
            </a>
          ) : null}
        </section>
      </div>
      {r.byCostCentre?.length ? (
        <section className="pd-card" style={{ padding: 0, overflowX: 'auto', marginTop: 16 }} aria-labelledby="fr-cc">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', padding: '14px 16px 8px' }}>
            <h2 id="fr-cc">{t('d.fr.cc')}</h2>
            <span className="pd-k">{t('d.fr.ccNote')}</span>
          </div>
          <table className="pd-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>{t('d.fr.ccCol')}</th>
                <th className="num">{t('d.fr.ccTrips')}</th>
                <th className="num">{t('d.fr.ccBookings')}</th>
                <th className="num">{t('d.fr.ccKm')}</th>
                <th className="num">{t('d.fr.ccFleet')}</th>
                <th className="num">{t('d.fr.ccClaims')}</th>
                <th className="num">{t('d.fr.ccCo2')}</th>
              </tr>
            </thead>
            <tbody>
              {r.byCostCentre.map((l) => (
                <tr key={l.costCentre}>
                  <td>{l.costCentre}</td>
                  <td className="num">{fmtNum(l.trips, lang)}</td>
                  <td className="num">{fmtNum(l.fleetBookings, lang)}</td>
                  <td className="num">{fmtNum(l.fleetKm, lang)}</td>
                  <td className="num">{chf(l.fleetChf)}</td>
                  <td className="num">{chf(l.claimsChf)}</td>
                  <td className="num">{(l.co2Kg / 1000).toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
      <p className="pd-k" style={{ marginTop: 10 }}>
        {t('d.fr.method')}
      </p>
    </>
  );
}
