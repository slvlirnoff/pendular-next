import { useEffect, useState } from 'react';
import type { CommuteView } from '@pareto/parking/contract';
import { DataAge, formatChf, href, Show, Tabs, useI18n, useRoute } from '@pareto/parking-ui';
import { scrollToId, to, useScreenPath } from '../lib/nav.js';
import { CarpoolScreen } from './Carpool.js';
import { useModules } from '../lib/modules.js';
import { CommuteDay } from './DayTrip.js';
import { barShare, commuteRows, sortRows, type CommuteRow, type Measure } from '../lib/commute.js';
import { paretoHref } from '../lib/home.js';
import { Chip, fmtNum } from '../lib/ui.js';
import { AddressCard } from './Address.js';
import { VehiclesCard } from './CarpoolProfile.js';

/**
 * N11 Commute: the ways to work by time, cost and CO2 (Pareto, yearly), Carpool (profile, crew,
 * colleagues on my way), and my address and car. The trip of one day (#commute/day/<date>) is
 * opened from Today.
 *
 *   #commute   options     #commute/carpool[/profile]     #commute/home[/address|/vehicles]
 */
export function CommuteScreen() {
  const { t } = useI18n();
  const [, sub, arg] = useScreenPath();
  const mods = useModules();
  useEffect(() => scrollToId(sub === 'carpool' && arg === 'profile' ? 'carpool-profile' : sub === 'home' && arg === 'vehicles' ? 'vehicles' : undefined), [sub, arg]);
  if (sub === 'day' && arg) return <CommuteDay date={arg} />;
  const view = (sub === 'carpool' && mods.carpool) || sub === 'home' ? sub : 'options';
  return (
    <>
      <header className="me-head">
        <h1>{t('m.tab.commute')}</h1>
      </header>
      <Tabs
        label={t('m.tab.commute')}
        value={view}
        stretch
        items={[
          { id: 'options', label: t('m.com.options'), href: to.commute() },
          ...(mods.carpool ? [{ id: 'carpool', label: t('m.com.carpool'), href: to.carpool() }] : []),
          { id: 'home', label: t('m.com.home'), href: href('commute', 'home') },
        ]}
      />
      {view === 'carpool' ? <CarpoolScreen /> : view === 'home' ? <HomeAndCar /> : <Commute />}
    </>
  );
}

/** My address (a move goes to the desk) and my vehicles (the permit's plate follows). */
function HomeAndCar() {
  const res = useRoute('GET /api/me/commute', {});
  return (
    <Show res={res}>
      {(c) => (
        <>
          <AddressCard home={c.employee.home} />
          <VehiclesCard />
        </>
      )}
    </Show>
  );
}

/**
 * E2: Pareto's yearly results for the person: each way side by side by door-to-door time, yearly
 * cost or CO2, the one used now marked, and what each offer changes.
 */
function Commute() {
  const res = useRoute('GET /api/me/commute', {});
  const company = useRoute('GET /api/company', {});
  return <Show res={res}>{(c) => <CommuteBody c={c} site={company.state === 'ok' ? company.data.sites.find((s) => s.id === c.employee.siteId) ?? null : null} />}</Show>;
}

function CommuteBody({ c, site }: { c: CommuteView; site: { name: string; location: { lat: number; lon: number }; arrivalWindow: { from: string; to: string } } | null }) {
  const { t, l, lang } = useI18n();
  const [m, setM] = useState<Measure>('minutes');
  const rows = commuteRows(c.pareto, c.record, c.current, c.effects);
  const me = useRoute('GET /api/me', {});
  const weekdays = me.state === 'ok' && me.data.kind === 'employee' ? me.data.employee.workPattern.weekdays : [];
  const sorted = sortRows(rows, m);
  const window = c.record?.arrivalWindow ?? site?.arrivalWindow;
  const fmt = (r: CommuteRow) => (m === 'minutes' ? t('m.leg.min', { n: r.minutes }) : m === 'yearlyChf' ? formatChf(r.yearlyChf, lang) : t('m.commute.kg', { n: fmtNum(r.co2Kg, lang) }));
  const pareto = site && c.employee.home.location && window ? paretoHref(lang, { ...c.employee.home.location, name: c.employee.home.address }, { ...site.location, name: site.name }, window, undefined, weekdays) : null;
  return (
    <>
      <div className="me-stack" style={{ gap: 2 }}>
        <span className="pd-k">{t('m.commute.from', { address: `${c.employee.home.address}, ${c.employee.home.town}` })}</span>
        {site && window ? <span className="pd-k">{t('m.commute.to', { site: site.name, time: window.to })}</span> : null}
        <DataAge employeeId={c.employee.id} what={['commute', 'pareto']} data={c.pareto ?? c.record} style={{ marginTop: 2 }} />
      </div>
      <div className="me-row" role="group" aria-label={t('m.commute.compareBy')}>
        {(['minutes', 'yearlyChf', 'co2Kg'] as const).map((x) => (
          <Chip key={x} on={x === m} onClick={() => setM(x)}>
            {t(`m.commute.by.${x}`)}
          </Chip>
        ))}
      </div>
      {sorted.length === 0 ? <p className="pd-k">{t('m.commute.none')}</p> : null}
      <div role="list" className="me-list">
        {sorted.map((r) => (
          <section role="listitem" key={r.id} className={`pd-card me-opt${r.current ? ' now' : ''}`}>
            <div className="me-opt-head">
              <span className="me-opt-name">
                {t(`m.kind.${r.kind}`)}
                {r.current ? <span className="pd-k"> · {t('m.commute.now')}</span> : null}
              </span>
              <span className="me-opt-val">{fmt(r)}</span>
            </div>
            <span className="pd-bar" aria-hidden="true">
              <span style={{ width: `${Math.max(2, barShare(sorted, r, m) * 100)}%`, background: r.current ? 'var(--slate)' : 'var(--accent)' }} />
            </span>
            <div className="pd-k">
              {r.title && (r.kind === 'pt' || r.kind === 'parkRail') ? `${r.title} · ` : ''}
              {[
                m !== 'minutes' ? t('m.leg.min', { n: r.minutes }) : null,
                m !== 'yearlyChf' ? t('m.commute.perYear', { v: formatChf(r.yearlyChf, lang) }) : null,
                m !== 'co2Kg' ? t('m.commute.kgYear', { n: fmtNum(r.co2Kg, lang) }) : null,
                r.hoursPerYear ? t('m.commute.hours', { n: r.hoursPerYear }) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
            {r.best.length ? (
              <div className="me-row">
                {r.best.map((b) => (
                  <span key={b} className="pd-pill" style={{ background: 'var(--accent-tint)', color: 'var(--accent-dark)' }}>
                    {t(`m.commute.best.${b}`)}
                  </span>
                ))}
              </div>
            ) : null}
            {r.effects.map((e) => (
              <div key={e.offerId} className="pd-banner">
                {l(e.sentence)}{' '}
                <a href={to.offer(e.offerId)}>{t('m.commute.seeOffer')}</a>
              </div>
            ))}
          </section>
        ))}
      </div>
      <p className="pd-k" style={{ fontSize: 11.5 }}>
        {t('m.commute.foot')} {pareto ? <a href={pareto} target="_blank" rel="noreferrer">{t('m.commute.openPareto')}</a> : null}
      </p>
    </>
  );
}
