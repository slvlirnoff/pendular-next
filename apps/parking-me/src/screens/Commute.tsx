import { useEffect, useState } from 'react';
import type { CommuteView } from '@pareto/parking/contract';
import { DataAge, formatChf, href, Show, Tabs, useI18n, useRoute, Segmented } from '@pareto/parking-ui';
import { scrollToId, to, useScreenPath } from '../lib/nav.js';
import { CarpoolScreen } from './Carpool.js';
import { useModules } from '../lib/modules.js';
import { usePanes, useWide } from '../lib/layout.js';
import { useWaiting } from '../lib/waiting.js';
import { TripMap } from './trips/TripMap.js';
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
  // A computer: Carpool is a sidebar item of its own.
  const wide = useWide();
  const w = useWaiting();
  if (wide && view === 'carpool')
    return (
      <>
        <header className="me-head">
          <h1>{t('m.dk.side.carpool')}</h1>
        </header>
        <CarpoolScreen />
      </>
    );
  return (
    <>
      <header className="me-head">
        <h1>{t('m.tab.commute')}</h1>
      </header>
      <Tabs
        label={t('m.tab.commute')}
        value={view}
        stretch={!wide}
        items={[
          { id: 'options', label: t('m.com.options'), href: to.commute() },
          ...(mods.carpool && !wide ? [{ id: 'carpool', label: t('m.com.carpool'), href: to.carpool(), badge: w.carpool }] : []),
          { id: 'home', label: t(mods.parking || mods.carpool ? 'm.com.home' : 'm.mo.com.home'), href: href('commute', 'home') },
        ]}
      />
      {view === 'carpool' ? <CarpoolScreen /> : view === 'home' ? <HomeAndCar /> : <Commute />}
    </>
  );
}

/** My address (a move goes to the desk) and my vehicles (the permit's plate follows). */
function HomeAndCar() {
  const res = useRoute('GET /api/me/commute', {});
  // Modules (14 Dec): the plate serves the gate (parking) and the seats a crew (carpool); with neither, no vehicle card.
  const mods = useModules();
  return (
    <Show res={res}>
      {(c) => (
        <>
          <AddressCard home={c.employee.home} />
          {mods.parking || mods.carpool ? <VehiclesCard /> : null}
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
  const parkingOn = useModules().parking;
  const [m, setM] = useState<Measure>('minutes');
  const rows = commuteRows(c.pareto, c.record, c.current, c.effects);
  const me = useRoute('GET /api/me', {});
  const weekdays = me.state === 'ok' && me.data.kind === 'employee' ? me.data.employee.workPattern.weekdays : [];
  const sorted = sortRows(rows, m);
  const window = c.record?.arrivalWindow ?? site?.arrivalWindow;
  const fmt = (r: CommuteRow) => (m === 'minutes' ? t('m.leg.min', { n: r.minutes }) : m === 'yearlyChf' ? formatChf(r.yearlyChf, lang) : t('m.commute.kg', { n: fmtNum(r.co2Kg, lang) }));
  const panes = usePanes();
  const [picked, setPicked] = useState<string | null>(null);
  const selId = picked ?? sorted.find((r) => r.current)?.id ?? sorted[0]?.id ?? null;
  const pareto = site && c.employee.home.location && window ? paretoHref(lang, { ...c.employee.home.location, name: c.employee.home.address }, { ...site.location, name: site.name }, window, undefined, weekdays) : null;
  const list = (
    <>
      <div className="me-stack" style={{ gap: 2 }}>
        <span className="pd-k">
          {t('m.commute.from', { address: `${c.employee.home.address}, ${c.employee.home.town}` })}{' '}
          {/* 11 Dec: people notice a wrong address here; the desk checks what they report. */}
          <a href={to.address()} className="pd-linkbtn" data-testid="report-wrong-address">
            {t('m.ag.fix')}
          </a>
        </span>
        {site && window ? <span className="pd-k">{t('m.commute.to', { site: site.name, time: window.to })}</span> : null}
        <DataAge employeeId={c.employee.id} what={['commute', 'pareto']} data={c.pareto ?? c.record} style={{ marginTop: 2 }} />
      </div>
      <Segmented stretch label={t('m.commute.compareBy')} value={m} onChange={(x) => setM(x as typeof m)} items={(['minutes', 'yearlyChf', 'co2Kg'] as const).map((x) => ({ id: x, label: t(`m.commute.by.${x}`) }))} />
      {sorted.length === 0 ? <p className="pd-k">{t('m.commute.none')}</p> : null}
      <div role="list" className="me-list">
        {sorted.map((r) => (
          <section
            role="listitem"
            key={r.id}
            className={`pd-card me-opt${r.current ? ' now' : ''}${panes ? ` me-pick${r.id === selId ? ' on' : ''}` : ''}`}
            {...(panes ? { tabIndex: 0, 'aria-selected': r.id === selId, onClick: () => setPicked(r.id), onKeyDown: (e: React.KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && setPicked(r.id) } : {})}
          >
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
    </>
  );
  const sel = sorted.find((r) => r.id === selId) ?? null;
  return (
    <>
      {panes ? (
        <div className="me-panes flip">
          <div className="me-pane">{list}</div>
          <div className="me-pane stick">
            <CommuteMap c={c} site={site} row={sel} />
          </div>
        </div>
      ) : (
        list
      )}
      <p className="pd-k" style={{ fontSize: 11.5 }}>
        {t(parkingOn ? 'm.commute.foot' : 'm.mo.commute.foot')} {pareto ? <a href={pareto} target="_blank" rel="noreferrer">{t('m.commute.openPareto')}</a> : null}
      </p>
    </>
  );
}

/**
 * The option picked, on the map: the route shapes Pareto returns for each leg (Cyprien, 10 Dec:
 * "let's pull pareto shapes too"), with the legs under it.
 */
function CommuteMap({ c, site, row }: { c: CommuteView; site: { name: string; location: { lat: number; lon: number } } | null; row: CommuteRow | null }) {
  const { t } = useI18n();
  const opt = row ? c.pareto?.options.find((o) => o.id === row.id) : undefined;
  const home = c.employee.home.location;
  if (!home || !site) return null;
  type L = { mode: string; from: { name: string; lat: number; lon: number }; to: { name: string; lat: number; lon: number }; departure: string; arrival: string; durationMin: number; geometry?: [number, number][]; line?: { name: string } };
  const legs = ((opt?.itinerary.legs ?? []) as unknown as L[]).filter((l) => l.from && l.to);
  const trip = legs.length ? ({ id: opt!.id, legs: legs.map((l) => ({ ...l, mode: MAP_MODE[l.mode] ?? l.mode })) } as unknown as Parameters<typeof TripMap>[0]['trip']) : null;
  return (
    <section className="pd-card me-stack" style={{ padding: 0, overflow: 'hidden' }} aria-label={row ? t(`m.kind.${row.kind}`) : undefined}>
      <TripMap from={{ ...home, label: c.employee.home.address }} to={{ ...site.location, label: site.name }} trip={trip} height={420} />
      <div className="me-stack" style={{ padding: '12px 16px 14px' }}>
        {row ? (
          <b>
            {t(`m.kind.${row.kind}`)}
            {row.title && (row.kind === 'pt' || row.kind === 'parkRail') ? <span className="pd-k"> · {row.title}</span> : null} · {t('m.leg.min', { n: row.minutes })}
          </b>
        ) : null}
        {legs.length > 1 ? (
          <span className="me-row" style={{ gap: 4 }}>
            {legs.map((l, i) => (
              <span key={i} className="pd-pill">
                {l.line?.name ?? t(`m.dk.leg.${['walk', 'car', 'bike', 'ebike'].includes(MAP_MODE[l.mode] ?? '') ? MAP_MODE[l.mode] : 'ride'}`)} {t('m.leg.min', { n: l.durationMin })}
              </span>
            ))}
          </span>
        ) : legs.length ? null : (
          <span className="pd-k">{t('m.dk.mapNone')}</span>
        )}
      </div>
    </section>
  );
}

/** Pareto's leg modes in the map's colours (TripMap: rail, bus, car, bike, walk). */
const MAP_MODE: Record<string, string> = { transit: 'bus', train: 'rail', rail: 'rail', bus: 'bus', tram: 'tram', metro: 'metro', funicular: 'metro', car: 'car', bike: 'bike', ebike: 'ebike', bikeRide: 'bike', walk: 'walk', foot: 'walk' };
