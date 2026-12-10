import { useState } from 'react';
import { companyConfigOf, type CompanyConfig, type FinderId, type Site } from '@pareto/parking';
import type { CarpoolNudgeResult, InsightsView, SaveFinderBody } from '@pareto/parking/contract';
import { formatChf, href, ScreenHead, Show, useApi, useRoute } from '@pareto/parking-ui';
import { useAction, useReadOnly } from '../lib/data.js';
import { errorText } from '../lib/errors.js';
import { useRt } from './i18n.js';
import { InsightsMap } from './InsightsMap.js';
import { BLUE_RAMP, LAYER_BOUNDS, SEGMENT_COLOR, type PrismLayer } from './model.js';
import { CardHead, Field, Swatch, Toggle } from './parts.js';
import { fmtRatio } from '@pareto/parking';

/** The finder asked for in the address ("#/insights/lausanne-hq?finder=couldSwitch"), from A10's gap link. */
function finderFromHash(): FinderId | null {
  const q = location.hash.split('?')[1];
  return (q ? (new URLSearchParams(q).get('finder') as FinderId | null) : null) ?? null;
}

/** A9: where the staff live against Prism's reach of the site, the finders, carpool and shuttles. */
export function Insights({ siteId }: { siteId: string }) {
  const company = useRoute('GET /api/company', {});
  const { t } = useRt();
  // T16: a company being onboarded may have no site yet.
  return <Show res={company}>{(co) => (co.sites.length ? <InsightsScreen siteId={siteId} sites={co.sites} settings={companyConfigOf(co.company)} /> : <ScreenHead id="A9" title={t('d.insights.title')} sub={t('d.onb.sitesFirstShort')} />)}</Show>;
}

function InsightsScreen({ siteId, sites, settings }: { siteId: string; sites: Site[]; settings: CompanyConfig }) {
  const { t, l } = useRt();
  const site = sites.find((s) => s.id === siteId) ?? sites.find((s) => s.id === settings.defaultSiteId) ?? sites[0]!;
  const res = useRoute('GET /api/insights/:siteId', { params: { siteId: site.id } });
  const hect = useRoute('GET /api/insights/:siteId/hectares', { params: { siteId: site.id } });
  const [finder, setFinder] = useState<FinderId | null>(finderFromHash);
  const [layer, setLayer] = useState<PrismLayer>('pt');
  const k = settings.privacyThreshold;
  return (
    <Show res={res}>
      {(v) => {
        const sel = v.finders.find((f) => f.id === finder) ?? null;
        const onMap = v.cells.reduce((a, c) => a + c.people, 0);
        return (
          <>
            <div className="rp-head">
              <ScreenHead id="A9" title={t('d.insights.title')} sub={t('r.ins.sub', { site: site.name, n: onMap, k })} />
              <div className="rp-filters">
                <Field label={t('r.site')}>
                  <select className="pd-select" value={site.id} onChange={(e) => (location.hash = href('insights', e.target.value))}>
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <SaveButtons siteId={site.id} finder={sel} k={k} />
              </div>
            </div>
            {v.provisional ? <p className="pd-banner">{t('r.provisional')}</p> : null}

            <div className="rp-row">
              <section className="pd-card rp-finders" aria-label={t('r.ins.finders')}>
                <h2>{t('r.ins.finders')}</h2>
                <FinderButton active={finder === null} onClick={() => setFinder(null)} name={t('r.ins.mapAll')} count={onMap} />
                {v.finders.map((f) => (
                  <FinderButton
                    key={f.id}
                    active={finder === f.id}
                    onClick={() => setFinder(f.id)}
                    name={f.name}
                    count={f.count}
                    rule={t(`r.finder.${f.id}`) === `r.finder.${f.id}` ? ruleText(f.condition) : t(`r.finder.${f.id}`, { n: connectionsMin(f.condition) ?? 2, walk: ruleValue(f.condition, 'walkMin') ?? 20, ratioMin: ruleValue(f.condition, 'ptMin', 'lte') ?? 30 })}
                  />
                ))}
              </section>
              <section className="pd-card rp-mapcard">
                <div className="rp-cardhead">
                  <h2>{sel ? t('r.ins.mapTitle', { finder: l(sel.name), n: sel.count }) : t('r.ins.mapAll')}</h2>
                  <Toggle<PrismLayer>
                    label={t('r.ins.layer')}
                    value={layer}
                    onChange={setLayer}
                    options={(['none', 'pt', 'ratio', 'parkRail', 'ebike'] as const).map((x) => ({ v: x, label: t(`r.ins.layer.${x}`) }))}
                  />
                </div>
                <Show res={hect}>{(h) => <InsightsMap site={site} cells={v.cells} finder={finder} finderName={sel ? l(sel.name) : ''} hectares={h} layer={layer} />}</Show>
                <div className="rp-legend">
                  {(Object.keys(SEGMENT_COLOR) as (keyof typeof SEGMENT_COLOR)[]).map((s) => (
                    <Swatch key={s} color={SEGMENT_COLOR[s]}>
                      {t(`r.seg.${s}`)}
                    </Swatch>
                  ))}
                  {finder ? <span className="pd-k">{t('r.ins.faded')}</span> : null}
                  {layer !== 'none' ? <LayerLegend layer={layer} /> : null}
                </div>
              </section>
            </div>

            <div className="rp-grid3">
              <Carpool v={v} settings={settings} />
              <Shuttles v={v} settings={settings} />
              <Reach v={v} />
            </div>
          </>
        );
      }}
    </Show>
  );
}

function FinderButton({ active, onClick, name, count, rule }: { active: boolean; onClick(): void; name: string | { fr: string }; count: number; rule?: string }) {
  const { l } = useRt();
  return (
    <button type="button" className="rp-finder" aria-pressed={active} onClick={onClick}>
      <span className="rp-finder-top">
        <span>{typeof name === 'string' ? name : l(name as never)}</span>
        <b>{count}</b>
      </span>
      {rule ? <span className="pd-k">{rule}</span> : null}
    </button>
  );
}

/** The bad-PT connection minimum of a finder's condition (C2: the company's configured value). */
/** The number a finder's rule on `field` (and `op`, when given) tests, wherever it sits in the condition. */
function ruleValue(c: unknown, field: string, op?: string): number | undefined {
  const o = c as { any?: unknown[]; all?: unknown[]; not?: unknown; field?: string; op?: string; value?: unknown };
  if (o.field === field && (!op || o.op === op) && typeof o.value === 'number') return o.value;
  for (const x of [...(o.any ?? []), ...(o.all ?? []), ...(o.not ? [o.not] : [])]) {
    const n = ruleValue(x, field, op);
    if (n !== undefined) return n;
  }
  return undefined;
}

function connectionsMin(c: unknown): number | undefined {
  const o = c as { any?: unknown[]; all?: unknown[]; field?: string; value?: unknown };
  if (o.field === 'ptConnections' && typeof o.value === 'number') return o.value;
  for (const x of [...(o.any ?? []), ...(o.all ?? [])]) {
    const n = connectionsMin(x);
    if (n !== undefined) return n;
  }
  return undefined;
}

/** A finder's condition in short words ("ptCarRatio ≥ 2 or ptMin > 60"). */
function ruleText(c: unknown): string {
  const ops: Record<string, string> = { gte: '≥', gt: '>', lte: '≤', lt: '<', eq: '=', isTrue: '', isFalse: 'no' };
  const go = (x: unknown): string => {
    const o = x as { all?: unknown[]; any?: unknown[]; field?: string; op?: string; value?: unknown };
    if (o.all) return o.all.map(go).join(' and ');
    if (o.any) return o.any.map(go).join(' or ');
    if (o.field) return `${o.op === 'isFalse' ? 'not ' : ''}${o.field}${o.op && ops[o.op] ? ` ${ops[o.op]} ${String(o.value ?? '')}` : ''}`.trim();
    return '';
  };
  return go(c);
}

function SaveButtons({ siteId, finder, k }: { siteId: string; finder: InsightsView['finders'][number] | null; k: number }) {
  const { t, l } = useRt();
  const { client, refresh } = useApi();
  const readOnly = useReadOnly();
  const [msg, setMsg] = useState<{ kind: 'rule' | 'campaign' | 'error'; text: string } | null>(null);
  const save = async (as: SaveFinderBody['as']) => {
    if (!finder) return;
    try {
      const r = await client.call('POST /api/insights/finders/:id/save', { params: { id: finder.id }, query: { siteId }, body: { as, name: finder.name } });
      refresh();
      setMsg(r.campaign ? { kind: 'campaign', text: t('d.ins.campaignSaved', { name: l(r.campaign.name), n: r.campaign.employeeIds.length }) } : { kind: 'rule', text: t('d.ins.ruleSavedN', { name: l(r.rule?.name), n: finder.count }) });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  };
  const hidden = finder && finder.employeeIds.length === 0 && finder.count > 0;
  const why = readOnly ? t('d.ro.action') : !finder ? t('d.ins.pickFinder') : undefined;
  return (
    <span className="rp-save">
      <button type="button" className="pd-btn" disabled={!finder || readOnly} title={why} onClick={() => save('tierRule')}>
        {t('d.ins.saveRule')}
      </button>
      <button type="button" className="pd-btn pri" disabled={!finder || readOnly || !!hidden || finder.count === 0} title={why ?? (hidden ? t('r.ins.hidden', { k }) : undefined)} onClick={() => save('campaignList')}>
        {t('r.ins.saveCampaign', { n: finder?.employeeIds.length ?? 0 })}
      </button>
      {why && !msg ? <span className="pd-k">{why}</span> : null}
      {msg ? (
        <span className={msg.kind === 'error' ? 'pd-error' : 'pd-k'} role="status">
          {msg.text}
          {msg.kind === 'rule' ? (
            <>
              {' '}
              <a href={href('rounds')}>{t('d.ins.openRounds')}</a> · <a href={href('offers')}>{t('d.ins.openOffers')}</a>
            </>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}

function LayerLegend({ layer }: { layer: Exclude<PrismLayer, 'none'> }) {
  const b = LAYER_BOUNDS[layer];
  const unit = layer === 'ratio' ? '×' : ' min';
  return (
    <span className="rp-ramp">
      {b.map((x, i) => (
        <span key={i}>
          <span className="rp-sw" style={{ background: BLUE_RAMP[i + 1], opacity: 0.6 }} />
          {x === Infinity ? `> ${b[i - 1]}${unit}` : `≤ ${x}${unit}`}
        </span>
      ))}
    </span>
  );
}

function Carpool({ v, settings }: { v: InsightsView; settings: CompanyConfig }) {
  const { t } = useRt();
  const readOnly = useReadOnly();
  const { run, busy, error } = useAction();
  /** K4: the answer of the last "ask to opt in", per corridor. */
  const [sent, setSent] = useState<Record<string, CarpoolNudgeResult>>({});
  const crews = v.carpool.reduce((a, c) => a + c.crews.length, 0);
  const freed = v.carpool.reduce((a, c) => a + c.spacesFreed, 0);
  const nudge = async (corridorId: string) => {
    // No refresh: the insights view does not change, and a reload would drop the answer shown.
    const r = await run('POST /api/desk/carpool/nudge', { body: { siteId: v.siteId, corridorId } }, { refresh: false });
    if (r) setSent((x) => ({ ...x, [corridorId]: r }));
  };
  return (
    <section className="pd-card rp-list">
      <CardHead title={v.carpool.length ? `${t('r.ins.carpool')}: ${t('r.ins.crews', { n: crews })}, ${t('r.ins.freed', { n: freed })}` : t('r.ins.carpool')} />
      <span className="pd-k">{t('r.ins.carpoolSub', { min: settings.carpool.maxDetourMin, pct: settings.carpool.maxDetourPct, win: settings.carpool.arrivalWindowMin })}</span>
      {v.carpool.length === 0 ? <p className="pd-k rp-empty">{t('r.ins.empty')}</p> : null}
      {v.carpool.map((c) => (
        <div key={c.id} className="rp-li" style={{ flexWrap: 'wrap' }}>
          <span>{c.name}</span>
          <b>{t('r.ins.crews', { n: c.crews.length })}</b>
          <span className="pd-k">
            {t('r.people', { n: c.people })} · {t('r.ins.freed', { n: c.spacesFreed })}
            {c.optedIn !== undefined ? ` · ${t('d.k4.nudge.optedIn', { n: c.optedIn, of: c.people })}` : ''}
          </span>
          {sent[c.id] ? (
            <span className="pd-k" role="status" style={{ color: 'var(--success)' }}>
              {t('d.k4.nudge.sent', { n: sent[c.id]!.sent, already: sent[c.id]!.alreadyIn })}
            </span>
          ) : readOnly ? null : (
            <button type="button" className="pd-btn dk-small" disabled={busy || (c.optedIn ?? 0) >= c.people} title={t('d.k4.nudge.title')} onClick={() => nudge(c.id)}>
              {t('d.k4.nudge.button', { n: Math.max(0, c.people - (c.optedIn ?? 0)) })}
            </button>
          )}
        </div>
      ))}
      {error ? <p className="pd-error">{error}</p> : null}
      {v.carpool.length ? (
        <span className="pd-k">
          {t('d.k4.nudge.note')} <a href={href('crews')}>{t('d.k4.crews.title')}</a>
        </span>
      ) : null}
    </section>
  );
}

function Shuttles({ v, settings }: { v: InsightsView; settings: CompanyConfig }) {
  const { t, lang } = useRt();
  const need = settings.shuttle?.minPeople ?? 0;
  return (
    <section className="pd-card rp-list">
      <CardHead title={t('r.ins.shuttles')} />
      <span className="pd-k">{t('r.ins.shuttlesSub', { n: need, win: settings.shuttle?.windowMin ?? 0 })}</span>
      {v.shuttles.length === 0 ? <p className="pd-k rp-empty">{t('r.ins.empty')}</p> : v.shuttles.every((s) => s.belowMin) ? <p className="pd-k rp-empty">{t('r.ins.shuttle.none', { n: need })}</p> : null}
      {v.shuttles.map((s) => (
        <div key={s.id} className="rp-li">
          <span>
            <b>{s.name}</b>
          </span>
          <span>
            {t('r.people', { n: s.people })}
            {s.belowMin ? <span className="pd-k"> · {t('r.ins.shuttle.belowMin', { n: need })}</span> : null}
          </span>
          <span className="pd-k">
            {t(`r.ins.shuttle.${s.kind}`)}, {t('r.ins.shuttle.arrives', { from: s.window.from, to: s.window.to, runs: s.runs ?? 1 })} · {t('r.ins.perYear', { chf: formatChf(s.yearlyCostChf, lang) })} · {t('r.ins.freed', { n: s.spacesFreed })}
          </span>
        </div>
      ))}
    </section>
  );
}

function Reach({ v }: { v: InsightsView }) {
  const { t, lang } = useRt();
  const shown = [...v.ptCarRatioByDepartment].sort((a, b) => b.ratio - a.ratio);
  const max = Math.max(2, ...shown.map((d) => d.ratio));
  return (
    <section className="pd-card rp-list">
      <CardHead title={t('r.ins.reach')} note={t('r.ins.reachSub')} />
      <table className="pd-table rp-compact">
        <thead>
          <tr>
            <th />
            <th className="num">30 min</th>
            <th className="num">45 min</th>
            <th className="num">60 min</th>
          </tr>
        </thead>
        <tbody>
          {(['pt', 'bike', 'car'] as const).map((m) => (
            <tr key={m}>
              <td>{t(m === 'bike' ? 'r.seg.cycling' : `r.mode.${m}`)}</td>
              <td className="num">{Math.round(v.within[m].m30)}%</td>
              <td className="num">{Math.round(v.within[m].m45)}%</td>
              <td className="num">{Math.round(v.within[m].m60)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3 className="rp-h3">{t('r.ins.ratioByDept')}</h3>
      <div className="rp-bars">
        {shown.map((d) => (
          <div key={d.department} className="rp-barrow" title={t('r.people', { n: d.people })}>
            <span>{d.department}</span>
            <span className="pd-bar">
              <span style={{ width: `${(d.ratio / max) * 100}%`, background: 'var(--accent)' }} />
            </span>
            <span className="num">{fmtRatio(d.ratio, lang, 2)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
