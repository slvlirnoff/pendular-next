import { useEffect, useState, type ReactNode } from 'react';
import { useModules } from '../lib/modules.js';
import { fmtDate, fmtNumber, type Lang } from '@pareto/parking';
import type { ClimateView, ModalSplitView, Scope3Row } from '@pareto/parking/contract';
import { href, ScreenHead, Show, StatTile, StatTiles, useApi, useRoute } from '@pareto/parking-ui';
import { LOCALE, useRt } from './i18n.js';
import { foldSplit, MODE_COLOR, modeOf, short, type ModeKey } from './model.js';
import { CardHead, FiguresAt, Field, FileButton, StackBar, useTip } from './parts.js';
import { useAccess } from '../lib/roles.js';

/** The view with the optional fields the insights compute (W7, PR 5) adds; read when present. */
type SplitView = ModalSplitView & { declaredExtrapolated?: ModalSplitView['declared']; coverage?: { surveyedPct: number; extrapolatedPct: number; modelledPct: number } };

/**
 * A10 (G4): the climate report. Scope 3 category 7 (commuting) and 6 (business travel) with pool
 * vehicles beside them (Scope 1/2): totals, the commuting split four ways (declared, modelled,
 * observed from grants, reported), business travel four ways (pool bookings, claims, trip search,
 * imports), the travel policy, the survey. Replaces "Modal split and CO2".
 */
export function Climate() {
  const company = useRoute('GET /api/company', {});
  const clock = useRoute('GET /api/demo/clock', {});
  return (
    <Show res={company}>
      {(co) => <Show res={clock}>{(c) => <ClimateScreen sites={co.sites} year={Number(c.now.slice(0, 4))} />}</Show>}
    </Show>
  );
}

const tonnes = (x: number, lang: string) => x.toLocaleString(LOCALE[lang as keyof typeof LOCALE] ?? 'fr-CH', { maximumFractionDigits: x < 10 ? 2 : 1, minimumFractionDigits: x < 10 ? 2 : 1 });

function ClimateScreen({ sites, year }: { sites: { id: string; name: string }[]; year: number }) {
  const { t, l, lang } = useRt();
  // Modules (14 Dec): the observed split reads permits and subsidies (parking).
  const parkingOn = useModules().parking;
  const [siteId, setSite] = useState('all');
  const [department, setDept] = useState('all');
  // Cyprien 15 Dec: the last figures come at once; Refresh waits for new ones.
  // A Refresh holds for the filters it was asked with (another site or year shows the last figures at once again).
  const scopeKey = `${year}|${siteId}|${department}`;
  const [refresh, setRefresh] = useState<{ at: string; n: number } | null>(null);
  const again = refresh?.at === scopeKey ? { refresh: refresh.n } : {};
  const res = useRoute('GET /api/modal-split', { query: { siteId, department, ...again } }, { keep: true });
  const climate = useRoute('GET /api/reports/climate', { query: { year, siteId, department, ...again } }, { keep: true });
  const computedAt = res.state === 'ok' ? res.data.computedAt : undefined;
  // The departments come with the split (every one, whatever the filter), not from the staff list,
  // which the viewer role may not read. Kept while a new filter loads.
  const [departments, setDepartments] = useState<string[]>([]);
  const got = res.state === 'ok' ? res.data.departments : undefined;
  useEffect(() => {
    if (got?.length) setDepartments(got);
  }, [got]);
  const scope = [siteId === 'all' ? t('r.allSites') : sites.find((s) => s.id === siteId)?.name, department === 'all' ? null : department].filter(Boolean).join(' · ');
  const fileSuffix = siteId === 'all' ? '' : `-${siteId}`;
  return (
    <>
      <div className="rp-head">
        <ScreenHead
          id="A10"
          title={t('d.modalSplit.title')}
          sub={
            <>
              {t('r.cl.sub', { scope, year })}
              <FiguresAt at={computedAt} busy={res.state === 'loading'} onRefresh={() => setRefresh((r) => ({ at: scopeKey, n: (r?.n ?? 0) + 1 }))} />
            </>
          }
        />
        <div className="rp-filters">
          <Field label={t('r.site')}>
            <select className="pd-select" value={siteId} onChange={(e) => setSite(e.target.value)}>
              <option value="all">{t('r.allSites')}</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('r.dept')}>
            <select className="pd-select" value={department} onChange={(e) => setDept(e.target.value)}>
              <option value="all">{t('r.allDepts')}</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </Field>
          <FileButton route="GET /api/exports/climate.xlsx" args={{ query: siteId === 'all' ? { year } : { year, siteId } }} file={`climate-${year}${fileSuffix}.xlsx`} title={t('r.cl.xlsxSub')}>
            {t('r.cl.xlsx')}
          </FileButton>
          <FileButton
            primary
            route="GET /api/exports/report.pdf"
            args={{ query: siteId === 'all' ? { year } : { year, siteId } }}
            file={`climate-report-${year}${fileSuffix}.pdf`}
            title={t('r.cl.pdfSub')}
          >
            {t('r.ms.report')}
          </FileButton>
        </div>
      </div>
      {department !== 'all' ? <p className="pd-k">{t('r.cl.deptNote')}</p> : null}
      {/* Layout round 2 (M3): the tiles and the split show together, so the cards do not move down on load. */}
      <Show res={climate}>{(c) => <Totals c={c} lang={lang} />}</Show>
      <Show res={climate.state === 'ok' ? res : climate}>
        {(view) => {
          const v = view as SplitView;
          return (
            <>
              {v.provisional ? <p className="pd-banner">{t('r.provisional')}</p> : null}
              <section className="pd-card rp-views" id="cl-commuting">
                <CardHead title={t('r.cl.commuting')} note={t('r.cl.commutingSub')} />
                <SplitRow name={t('r.ms.declared')} sub={v.declaredExtrapolated ? t('r.ms.declaredExtra') : t('r.ms.declaredSub')} parts={v.declaredExtrapolated ?? v.declared} />
                <SplitRow name={t('r.ms.modelled')} sub={t('r.ms.modelledSub')} parts={v.modelled} />
                {v.observedSplit?.length && parkingOn ? <SplitRow name={t('r.ms.observed')} sub={v.observedDays ? t('r.cl.observedSub', { n: v.observedDays.days }) : t('r.cl.observedSub0')} parts={v.observedSplit} /> : null}
                {v.coverage ? (
                  <span className="pd-k">
                    {t('r.ms.cov', { s: v.coverage.surveyedPct, e: v.coverage.extrapolatedPct })}
                    {(v.coverage.benefitPct ?? 0) > 0 ? t('r.ms.covBenefit', { b: v.coverage.benefitPct ?? 0 }) : null}
                    {v.coverage.modelledPct > 0 ? t('r.ms.covModelled', { m: v.coverage.modelledPct }) : null}
                    {v.observedSplit?.length && parkingOn ? ` · ${t('r.cl.observedNote')}` : null}
                  </span>
                ) : null}
                {v.gap.count > 0 ? (
                  <div className="rp-gap">
                    {l(v.gap.sentence)}. <a href={`${href('insights', siteId === 'all' ? sites[0]!.id : siteId)}?finder=couldSwitch`}>{t('r.ms.gapLink')}</a>
                  </div>
                ) : null}
              </section>
              <Show res={climate}>{(c) => <Travel c={c} />}</Show>
              <div className="rp-row">
                <Show res={climate}>{(c) => <Policy c={c} />}</Show>
                <Trend v={v} />
              </div>
              <div className="rp-row" id="cl-survey">
                <Survey v={v} sites={sites} />
                <Willingness v={v} />
              </div>
              <div className="rp-row" id="cl-tables">
                <Scope3 year={year} coverage={v.coverage ?? null} siteId={siteId} />
                <Show res={climate}>{(c) => <Cat6 c={c} />}</Show>
              </div>
              <Show res={climate}>
                {(c) => (
                  <p className="pd-k">
                    {t('r.cl.boundary', { out: c.boundary.out.map((o) => t(`r.cl.out.${o}`)).join(', ') })} · {t('r.ms.factors', { f: versionText(c.factors.lifecycle, lang) })}
                  </p>
                )}
              </Show>
            </>
          );
        }}
      </Show>
    </>
  );
}

/** Four tiles: each category's tonnes (life cycle, direct below), and per person; each scrolls to its part. */
function Totals({ c, lang }: { c: ClimateView; lang: string }) {
  const { t } = useRt();
  // Modules (14 Dec): no pool vehicles, no fleet tile (unless trips were made before the switch).
  const mods = useModules();
  const change = (p: number | null) => (p === null ? null : t('r.cl.change', { pct: `${p > 0 ? '+' : ''}${p}` }));
  return (
    <StatTiles label={t('d.modalSplit.title')}>
      <StatTile label={t('r.cl.tCommuting')} value={t('r.cl.t', { t: tonnes(c.commuting.tCo2e, lang) })} sub={[t('r.cl.direct', { t: tonnes(c.commuting.tCo2eDirect, lang) }), change(c.change.commutingPct)].filter(Boolean).join(' · ')} target="cl-commuting" />
      <StatTile label={t('r.cl.tTravel')} value={t('r.cl.t', { t: tonnes(c.travel.tCo2e, lang) })} sub={[t('r.cl.trips', { n: c.travel.trips }), t('r.cl.direct', { t: tonnes(c.travel.tCo2eDirect, lang) })].join(' · ')} target="cl-travel" />
      {mods.fleet || c.fleet.trips ? <StatTile label={t('r.cl.tFleet')} value={t('r.cl.t', { t: tonnes(c.fleet.scope1T + c.fleet.scope2T, lang) })} sub={[t('r.cl.trips', { n: c.fleet.trips }), t('r.cl.lifecycle', { t: tonnes(c.fleet.tCo2e, lang) })].join(' · ')} target="cl-tables" /> : null}
      <StatTile label={t('r.cl.perPerson')} value={t('r.cl.kg', { kg: Math.round(c.perPersonKg).toLocaleString(LOCALE[lang as keyof typeof LOCALE] ?? 'fr-CH') })} sub={t('r.cl.staff', { n: c.staff })} />
    </StatTiles>
  );
}

function BarRows({ rows }: { rows: { key: string; label: ReactNode; value: number; text: ReactNode; colour?: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="rp-bars">
      {rows.map((r) => (
        <div key={r.key} className="rp-barrow">
          <span>{r.label}</span>
          <span className="pd-bar">
            <span style={{ width: `${(r.value / max) * 100}%`, background: r.colour ?? 'var(--accent)' }} />
          </span>
          <span className="num">{r.text}</span>
        </div>
      ))}
    </div>
  );
}

const TRAVEL_COLOUR: Record<string, string> = { pt: '#1D4ED8', fleetCar: '#41618B', ownCar: '#A84C2B', fleetBike: '#2F7D5B', partner: '#7A5BA8', video: '#8A94A6' };

/** Business travel four ways: pool bookings, claims, trip search, imports (none yet). */
function Travel({ c }: { c: ClimateView }) {
  const { t, lang } = useRt();
  const s = c.travelSplits;
  const chf = (x: number) => `CHF ${Math.round(x).toLocaleString(LOCALE[lang as keyof typeof LOCALE] ?? 'fr-CH')}`;
  const kinds = (ks: string[]) => ks.map((k) => t(`d.fx.v.kind.${k}`)).join(', ');
  // Modules (14 Dec): pool bookings with pool vehicles, claims with travel expenses (or history).
  const mods = useModules();
  const pools = mods.fleet || s.observedPerPool.length > 0;
  const claims = mods.travelExpense || s.expensed.some((x) => x.claims > 0);
  return (
    <section className="pd-card rp-views" id="cl-travel">
      <CardHead title={t('r.cl.travel')} note={c.travelFrom && c.travelTo ? t('r.cl.travelSub', { from: c.travelFrom.split('-').reverse().join('.'), to: c.travelTo.split('-').reverse().join('.') }) : t('r.cl.noTrips')} />
      <div className="rp-row">
        <div className="rp-main">
          <h3 className="rp-h3">{t('r.cl.searched')}</h3>
          <BarRows rows={s.searched.map((x) => ({ key: x.mode, label: x.mode === 'partner' ? t('travel.mode.partners') : t(`travel.mode.${x.mode}`), value: x.trips, text: t('r.cl.trips', { n: x.trips }), colour: TRAVEL_COLOUR[x.mode] }))} />
        </div>
        <div className="rp-side">
          {pools ? (
            <>
              <h3 className="rp-h3">{t('r.cl.pools')}</h3>
              <BarRows rows={s.observedPerPool.map((p) => ({ key: p.poolId ?? p.siteId + p.kinds.join(), label: `${p.label} · ${kinds(p.kinds)}`, value: p.bookings, text: t('r.cl.bookingsKm', { n: p.bookings, km: p.km.toLocaleString(LOCALE[lang as keyof typeof LOCALE] ?? 'fr-CH') }), colour: '#41618B' }))} />
            </>
          ) : null}
          {claims ? (
            <>
              <h3 className="rp-h3">{t('r.cl.expensed')}</h3>
              <BarRows rows={s.expensed.map((x) => ({ key: x.kind, label: t(`r.cl.claim.${x.kind}`), value: x.chf, text: `${t('r.cl.claims', { n: x.claims })} · ${chf(x.chf)}`, colour: '#A84C2B' }))} />
            </>
          ) : null}
          {s.imported.length === 0 ? <p className="pd-k">{t('r.cl.imported')}</p> : null}
        </div>
      </div>
    </section>
  );
}

/** Trips and claims inside and outside the travel policy. */
function Policy({ c }: { c: ClimateView }) {
  const { t } = useRt();
  const seesPeople = useAccess()?.see.includes('employees') ?? false;
  const claimsOn = useModules().travelExpense;
  const p = c.policy;
  const pct = (n: number) => (p.trips ? Math.round((n / p.trips) * 100) : 0);
  const rows: [string, number, string?][] = [
    [t('r.cl.p.within'), p.within, `${pct(p.within)} %`],
    [t('r.cl.p.approved'), p.approvedOutside],
    [t('r.cl.p.refused'), p.refusedOutside],
    [t('r.cl.p.pending'), p.pendingOutside],
    [t('r.cl.p.carOverPt'), p.carOverPt],
    [t('r.cl.p.video'), p.video],
    // Modules (14 Dec): the claim lines with travel expenses on (or claims sent before the switch).
    ...(claimsOn || p.claims.sent
      ? ([
          [t('r.cl.p.claimsAuto'), p.claims.auto, p.claims.sent ? `${Math.round((p.claims.auto / p.claims.sent) * 100)} %` : undefined],
          [t('r.cl.p.claimsChecked'), p.claims.checked],
          [t('r.cl.p.claimsRefused'), p.claims.refused],
        ] as [string, number, string?][])
      : []),
  ];
  return (
    <section className="pd-card rp-main" style={{ padding: 0 }} id="cl-policy">
      <div className="rp-cardhead" style={{ padding: '14px 16px 6px' }}>
        <h2>{t('r.cl.policy')}</h2>
        <span className="pd-k">{claimsOn || p.claims.sent ? t('r.cl.policySub', { trips: p.trips, claims: p.claims.sent }) : t('d.mo.cl.policySub', { trips: p.trips })}</span>
      </div>
      <div className="rp-scroll">
        <table className="pd-table">
          <tbody>
            {rows.map(([k, n, x]) => (
              <tr key={k}>
                <td>{k}</td>
                <td className="num">{n}</td>
                <td className="num pd-k">{x ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {c.carOverPtPeople.employeeIds.length && seesPeople ? (
        <div className="rp-foot pd-k">
          <a href={`${href('employees')}?ids=${c.carOverPtPeople.employeeIds.join(',')}`}>{t('r.cl.p.carOverPtLink', { n: c.carOverPtPeople.employeeIds.length })}</a>
        </div>
      ) : null}
    </section>
  );
}

/** Category 6 by mode and pool vehicles (Scope 1/2) by kind. */
function Cat6({ c }: { c: ClimateView }) {
  const { t, lang } = useRt();
  const tt = (x: number) => tonnes(x, lang);
  return (
    <section className="pd-card rp-main" style={{ padding: 0 }}>
      <div className="rp-cardhead" style={{ padding: '14px 16px 6px' }}>
        <h2>{t('r.cl.cat6', { year: c.year })}</h2>
        <span className="pd-k">{t('r.cl.cat6Sub')}</span>
      </div>
      <div className="rp-scroll">
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('r.ms.mode')}</th>
              <th className="num">{t('r.cl.tripsCol')}</th>
              <th className="num">{t('r.cl.km')}</th>
              <th className="num">{t('r.ms.t')}</th>
              <th className="num">{t('r.cl.tDirect')}</th>
            </tr>
          </thead>
          <tbody>
            {c.travel.byMode.map((m) => (
              <tr key={m.mode}>
                <td>
                  <span className="rp-sw" style={{ background: TRAVEL_COLOUR[m.mode] }} />
                  {m.mode === 'partner' ? t('travel.mode.partners') : t(`travel.mode.${m.mode}`)}
                </td>
                <td className="num">{m.trips}</td>
                <td className="num">{fmtNumber(m.pkm)}</td>
                <td className="num">{tt(m.tCo2e)}</td>
                <td className="num">{tt(m.tCo2eDirect)}</td>
              </tr>
            ))}
            <tr className="rp-total">
              <td>{t('r.cl.cat6Total')}</td>
              <td className="num">{c.travel.trips}</td>
              <td className="num">{fmtNumber(c.travel.pkm)}</td>
              <td className="num">{tt(c.travel.tCo2e)}</td>
              <td className="num">{tt(c.travel.tCo2eDirect)}</td>
            </tr>
            {c.fleet.byKind.map((k) => (
              <tr key={k.kind}>
                <td>
                  {t(`d.fx.v.kind.${k.kind}`)} <span className="pd-k">{t('r.cl.scope', { n: k.scope })}</span>
                </td>
                <td className="num">{k.trips}</td>
                <td className="num">{fmtNumber(k.km)}</td>
                <td className="num">{tt(k.tCo2e)}</td>
                <td className="num">{tt(k.tCo2eDirect)}</td>
              </tr>
            ))}
            {c.fleet.byKind.length ? (
              <tr className="rp-total">
                <td>{t('r.cl.fleetTotal')}</td>
                <td className="num">{c.fleet.trips}</td>
                <td className="num">{fmtNumber(c.fleet.pkm)}</td>
                <td className="num">{tt(c.fleet.tCo2e)}</td>
                <td className="num">{tt(c.fleet.tCo2eDirect)}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <div className="rp-foot pd-k">{t('r.cl.cat6Note')}</div>
    </section>
  );
}

function SplitRow({ name, sub, parts }: { name: string; sub: string; parts: ModalSplitView['allocated'] }) {
  return (
    <div className="rp-viewrow">
      <div>
        <div className="rp-vname">{name}</div>
        <div className="pd-k">{sub}</div>
      </div>
      <StackBar parts={foldSplit(parts)} label={name} />
    </div>
  );
}

/** Car share per year: few points, so columns with their value on top. */
function Trend({ v }: { v: ModalSplitView }) {
  const { t } = useRt();
  const { tip, on } = useTip();
  const W = 300;
  const H = 110;
  const pad = { t: 18, b: 20 };
  const max = Math.max(50, ...v.trend.map((x) => x.carSharePct));
  const slot = W / Math.max(1, v.trend.length);
  const bw = Math.min(36, slot * 0.5);
  const y = (p: number) => pad.t + (1 - p / max) * (H - pad.t - pad.b);
  return (
    <section className="pd-card rp-side">
      <CardHead title={t('r.ms.trend')} />
      <svg viewBox={`0 0 ${W} ${H}`} className="rp-svg" role="img" aria-label={`${t('r.ms.trend')}: ${v.trend.map((x) => `${x.year} ${x.carSharePct}%`).join(', ')}`}>
        <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="var(--border)" />
        {v.trend.map((x, i) => {
          const cx = slot * i + slot / 2;
          const h = y(0) - y(x.carSharePct);
          const r = Math.min(4, h);
          return (
            <g
              key={x.year}
              className="rp-hit"
              {...on(
                <>
                  {x.year}: <b>{x.carSharePct}%</b>
                </>,
              )}
            >
              <rect x={cx - slot / 2} y={0} width={slot} height={H} fill="transparent" />
              <path
                d={`M${cx - bw / 2},${y(0)} V${y(x.carSharePct) + r} Q${cx - bw / 2},${y(x.carSharePct)} ${cx - bw / 2 + r},${y(x.carSharePct)} H${cx + bw / 2 - r} Q${cx + bw / 2},${y(x.carSharePct)} ${cx + bw / 2},${y(x.carSharePct) + r} V${y(0)} Z`}
                fill={MODE_COLOR.car}
              />
              <text x={cx} y={y(x.carSharePct) - 5} textAnchor="middle" className="rp-val">
                {x.carSharePct}%
              </text>
              <text x={cx} y={H - 5} textAnchor="middle" className="rp-axis">
                {x.year}
              </text>
            </g>
          );
        })}
      </svg>
      {tip}
    </section>
  );
}

function Survey({ v, sites }: { v: ModalSplitView; sites: { id: string; name: string }[] }) {
  const { t } = useRt();
  const rows = [
    { name: t('r.allSites'), responded: v.survey.responded, staff: v.survey.staff },
    ...v.survey.bySite.map((s) => ({ name: sites.find((x) => x.id === s.siteId)?.name ?? s.siteId, responded: s.responded, staff: s.staff })),
  ];
  return (
    <section className="pd-card rp-main">
      <CardHead title={t('r.ms.survey')} />
      <div className="rp-bars">
        {rows.map((r) => {
          const pct = r.staff ? Math.round((r.responded / r.staff) * 100) : 0;
          return (
            <div key={r.name} className="rp-barrow">
              <span>{r.name}</span>
              <span className="pd-bar">
                <span style={{ width: `${pct}%`, background: 'var(--accent)' }} />
              </span>
              <span className="num">
                {pct}%{' '}
                <span className="pd-k">
                  {r.responded} / {r.staff}
                </span>
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Willingness({ v }: { v: ModalSplitView }) {
  const { t } = useRt();
  const realistic = v.willingness.some((w) => w.realistic > 0);
  return (
    <section className="pd-card rp-main" style={{ padding: 0 }}>
      <div className="rp-cardhead" style={{ padding: '14px 16px 6px' }}>
        <h2>{t('r.ms.willing')}</h2>
        <span className="pd-k">
          {v.survey.responded} / {v.survey.staff}
        </span>
      </div>
      <div className="rp-scroll">
        <table className="pd-table">
          <thead>
            <tr>
              <th>{t('r.ms.willingQ')}</th>
              <th className="num">{t('r.ms.yes')}</th>
              <th className="num">{t('r.ms.maybe')}</th>
              <th className="num">{t('r.ms.realistic')}</th>
            </tr>
          </thead>
          <tbody>
            {[...v.willingness]
              .sort((a, b) => b.yes + b.maybe - (a.yes + a.maybe))
              .map((w) => (
                <tr key={w.lever}>
                  <td>{t(`r.lever.${w.lever}`) === `r.lever.${w.lever}` ? w.lever : t(`r.lever.${w.lever}`)}</td>
                  <td className="num">{w.yes}</td>
                  <td className="num">{w.maybe}</td>
                  <td className="num">
                    <b>{v.provisional && !realistic ? '–' : w.realistic}</b>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <div className="rp-foot pd-k">{t('r.ms.realisticNote')}</div>
    </section>
  );
}

const SCOPE3_ORDER: ModeKey[] = ['car', 'carpool', 'pt', 'bike', 'other', 'none'];

/** `coverage`: the modal split's survey coverage, the one figure the PDF report prints too (R4, B10-01). */
function Scope3({ year, coverage, siteId }: { year: number; coverage: SplitView['coverage'] | null; siteId: string }) {
  const { t, lang } = useRt();
  const res = useRoute('GET /api/exports/scope3', { query: { year } });
  // The rows come for every site; the screen keeps the chosen one.
  const only = (rows: Scope3Row[]) => (siteId === 'all' ? rows : rows.filter((r) => r.siteId === siteId));
  return (
    <section className="pd-card rp-main" style={{ padding: 0 }}>
      <div className="rp-cardhead" style={{ padding: '14px 16px 6px' }}>
        <h2>{t('r.cl.cat7', { year })}</h2>
        <span className="pd-k">{t('r.ms.scope3Sub')}</span>
      </div>
      <Show res={res}>
        {(all) => {
          const rows = only(all);
          if (rows.length === 0)
            return (
              <p className="pd-k rp-empty" style={{ padding: '0 16px 16px' }}>
                {t('r.ms.scope3Empty')}
              </p>
            );
          const by = groupScope3(rows);
          const total = by.reduce((a, r) => ({ pkm: a.pkm + r.pkm, t: a.t + r.t }), { pkm: 0, t: 0 });
          // One coverage for the page and the PDF: share of staff surveyed (not the first row's person-days).
          const cov = coverage ?? rows[0]!.coverage;
          const factors = [...new Set(rows.map((r) => r.factor.version))].join(', ');
          return (
            <>
              <div className="rp-scroll">
                <table className="pd-table">
                  <thead>
                    <tr>
                      <th>{t('r.ms.mode')}</th>
                      <th className="num">{t('r.ms.pkm')}</th>
                      <th className="num">{t('r.ms.t')}</th>
                      <th className="num">{t('r.ms.share')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {by.map((r) => (
                      <tr key={r.mode}>
                        <td>
                          <span className="rp-sw" style={{ background: MODE_COLOR[r.mode] }} />
                          {t(`r.mode.${r.mode}`)}
                        </td>
                        <td className="num">{short(r.pkm, LOCALE[lang])}</td>
                        <td className="num">{fmtNumber(r.t)}</td>
                        <td className="num">{total.t ? Math.round((r.t / total.t) * 100) : 0}%</td>
                      </tr>
                    ))}
                    <tr className="rp-total">
                      <td>{t('r.ms.total')}</td>
                      <td className="num">{short(total.pkm, LOCALE[lang])}</td>
                      <td className="num">{fmtNumber(total.t)}</td>
                      <td className="num">100%</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div className="rp-foot pd-k">
                {t('r.ms.coverage', { s: cov.surveyedPct, m: cov.modelledPct, e: cov.extrapolatedPct })} · {t('r.ms.factors', { f: versionText(factors, lang) })}
              </div>
            </>
          );
        }}
      </Show>
    </section>
  );
}

/** Scope 3 rows of all sites folded per mode, in the fixed mode order. */
export function groupScope3(rows: Scope3Row[]): { mode: ModeKey; pkm: number; t: number }[] {
  const m = new Map<ModeKey, { mode: ModeKey; pkm: number; t: number }>();
  for (const r of rows) {
    const k = modeOf(r.mode);
    const x = m.get(k) ?? { mode: k, pkm: 0, t: 0 };
    x.pkm += r.personKm;
    x.t += r.tCo2e;
    m.set(k, x);
  }
  return SCOPE3_ORDER.filter((k) => m.has(k)).map((k) => m.get(k)!);
}

/** W2: a factor version's ISO date as the screens write dates ("mobitool-Faktoren v3.1 (8 Apr 2025)"). */
function versionText(v: string, lang: Lang): string {
  return v.replace(/\d{4}-\d\d-\d\d/g, (d) => fmtDate(d, lang, { year: true }));
}
