import { useEffect, useState } from 'react';
import { fmtNumber } from '@pareto/parking';
import type { ModalSplitView, Scope3Row } from '@pareto/parking/contract';
import { href, ScreenHead, Show, useApi, useRoute } from '@pareto/parking-ui';
import { LOCALE, useRt } from './i18n.js';
import { foldSplit, MODE_COLOR, modeOf, short, type ModeKey } from './model.js';
import { CardHead, Field, FileButton, StackBar, useTip } from './parts.js';

/** The view with the optional fields the insights compute (W7, PR 5) adds; read when present. */
type SplitView = ModalSplitView & { declaredExtrapolated?: ModalSplitView['declared']; coverage?: { surveyedPct: number; extrapolatedPct: number; modelledPct: number } };

/** A10: allocated, modelled, declared (and observed) split; the gap; survey; Scope 3 cat. 7. */
export function ModalSplit() {
  const company = useRoute('GET /api/company', {});
  const clock = useRoute('GET /api/demo/clock', {});
  return (
    <Show res={company}>
      {(co) => <Show res={clock}>{(c) => <ModalSplitScreen sites={co.sites} year={Number(c.now.slice(0, 4))} />}</Show>}
    </Show>
  );
}

function ModalSplitScreen({ sites, year }: { sites: { id: string; name: string }[]; year: number }) {
  const { t, l } = useRt();
  const { mock } = useApi();
  const [siteId, setSite] = useState('all');
  const [department, setDept] = useState('all');
  const res = useRoute('GET /api/modal-split', { query: { siteId, department } });
  // The departments come with the split (every one, whatever the filter), not from the staff list,
  // which the viewer role may not read. Kept while a new filter loads.
  const [departments, setDepartments] = useState<string[]>([]);
  const got = res.state === 'ok' ? res.data.departments : undefined;
  useEffect(() => {
    if (got?.length) setDepartments(got);
  }, [got]);
  const scope = [siteId === 'all' ? t('r.allSites') : sites.find((s) => s.id === siteId)?.name, department === 'all' ? null : department].filter(Boolean).join(' · ');
  return (
    <>
      <div className="rp-head">
        <Show res={res}>{(v) => <ScreenHead id="A10" title={t('d.modalSplit.title')} sub={t('r.ms.sub', { scope, resp: v.survey.responded, staff: v.survey.staff })} />}</Show>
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
          <FileButton
            route="GET /api/exports/scope3.xlsx"
            args={{ query: siteId === 'all' ? { year } : { year, siteId } }}
            file={`scope3-cat7-${year}${siteId === 'all' ? '' : `-${siteId}`}.xlsx`}
            csv={{ route: 'GET /api/exports/scope3.csv', args: { query: { year } }, file: `scope3-cat7-${year}.csv` }}
          >
            {t('r.ms.export')}
          </FileButton>
          <FileButton
            primary
            route="GET /api/exports/report.pdf"
            args={{ query: siteId === 'all' ? { year } : { year, siteId } }}
            file={`pendular-report-${year}${siteId === 'all' ? '' : `-${siteId}`}.pdf`}
            disabled={mock}
            title={mock ? t('r.ms.reportMock') : t('r.ms.reportSub')}
          >
            {t('r.ms.report')}
          </FileButton>
        </div>
      </div>
      <Show res={res}>
        {(view) => {
          const v = view as SplitView;
          return (
            <>
              {v.provisional ? <p className="pd-banner">{t('r.provisional')}</p> : null}
              <section className="pd-card rp-views">
                <CardHead title={t('r.ms.views')} note={t('r.ms.viewsSub')} />
                <SplitRow name={t('r.ms.allocated')} sub={t('r.ms.allocatedSub')} parts={v.allocated} />
                <SplitRow name={t('r.ms.modelled')} sub={t('r.ms.modelledSub')} parts={v.modelled} />
                <SplitRow name={t('r.ms.declared')} sub={v.declaredExtrapolated ? t('r.ms.declaredExtra') : t('r.ms.declaredSub')} parts={v.declaredExtrapolated ?? v.declared} />
                {v.observed ? (
                  <div className="rp-viewrow">
                    <div>
                      <div className="rp-vname">{t('r.ms.observed')}</div>
                    </div>
                    <div className="pd-k">{t('r.ms.observedSub', { pct: v.observed.carSharePct, basis: v.observed.basis })}</div>
                  </div>
                ) : null}
                {v.coverage ? (
                  <span className="pd-k">
                    {t('r.ms.cov', { s: v.coverage.surveyedPct, e: v.coverage.extrapolatedPct })}
                    {v.coverage.modelledPct > 0 ? t('r.ms.covModelled', { m: v.coverage.modelledPct }) : null}
                  </span>
                ) : null}
                {v.gap.count > 0 ? (
                  <div className="rp-gap">
                    {l(v.gap.sentence)}. <a href={`${href('insights', siteId === 'all' ? sites[0]!.id : siteId)}?finder=couldSwitch`}>{t('r.ms.gapLink')}</a>
                  </div>
                ) : null}
              </section>
              <div className="rp-row">
                <Trend v={v} />
                <Survey v={v} sites={sites} />
              </div>
              <div className="rp-row">
                <Willingness v={v} />
                <Scope3 year={year} coverage={v.coverage ?? null} />
              </div>
            </>
          );
        }}
      </Show>
    </>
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
function Scope3({ year, coverage }: { year: number; coverage: SplitView['coverage'] | null }) {
  const { t, lang } = useRt();
  const res = useRoute('GET /api/exports/scope3', { query: { year } });
  return (
    <section className="pd-card rp-main" style={{ padding: 0 }}>
      <div className="rp-cardhead" style={{ padding: '14px 16px 6px' }}>
        <h2>{t('r.ms.scope3', { year })}</h2>
        <span className="pd-k">{t('r.ms.scope3Sub')}</span>
      </div>
      <Show res={res}>
        {(rows) => {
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
                {t('r.ms.coverage', { s: cov.surveyedPct, m: cov.modelledPct, e: cov.extrapolatedPct })} · {t('r.ms.factors', { f: factors })}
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
