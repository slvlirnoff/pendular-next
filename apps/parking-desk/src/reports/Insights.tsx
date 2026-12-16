import { useState } from 'react';
import { companyConfigOf, type CarPark, type CompanyConfig, type FinderId, type Lang, type Localized, type Site, type SpacePool } from '@pareto/parking';
import { carpoolNudgeNews, type CarpoolCorridor, type CarpoolNudgeResult, type FindingId, type InsightsView, type SaveFinderBody } from '@pareto/parking/contract';
import { FindingDetail, FindingList } from './Findings.js';
import { type T, formatChf, href, FormActions, Panel, ScreenHead, Segmented, Show, Tabs, useApi, useRoute } from '@pareto/parking-ui';
import { useAction, useReadOnly } from '../lib/data.js';
import { errorText } from '../lib/errors.js';
import { useRt } from './i18n.js';
import { InsightsMap } from './InsightsMap.js';
import { BLUE_RAMP, LAYER_BOUNDS, SEGMENT_COLOR, type PrismLayer } from './model.js';
import { CardHead, Field, FiguresAt, Swatch, Toggle } from './parts.js';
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
  return <Show res={company}>{(co) => (co.sites.length ? <InsightsScreen siteId={siteId} sites={co.sites} carParks={co.carParks} pools={co.pools} settings={companyConfigOf(co.company)} /> : <ScreenHead id="A9" title={t('d.insights.title')} sub={t('d.onb.sitesFirstShort')} />)}</Show>;
}

function InsightsScreen({ siteId, sites, carParks, pools, settings }: { siteId: string; sites: Site[]; carParks: CarPark[]; pools: SpacePool[]; settings: CompanyConfig }) {
  const { t, l } = useRt();
  // Insights review (14 Dec): findings first; the older finders (rules to save), reach and corridors in a second tab.
  const [tab, setTab] = useState<'findings' | 'rules'>(finderFromHash() ? 'rules' : 'findings');
  const [finding, setFinding] = useState<FindingId | null>(null);
  const site = sites.find((s) => s.id === siteId) ?? sites.find((s) => s.id === settings.defaultSiteId) ?? sites[0]!;
  // Cyprien 15 Dec: the last figures come at once; Refresh waits for new ones.
  // A Refresh holds for the site it was asked on (another site shows its last figures at once again).
  const [refresh, setRefresh] = useState<{ at: string; n: number } | null>(null);
  const res = useRoute('GET /api/insights/:siteId', { params: { siteId: site.id }, ...(refresh?.at === site.id ? { query: { refresh: refresh.n } } : {}) }, { keep: true });
  const hect = useRoute('GET /api/insights/:siteId/hectares', { params: { siteId: site.id } });
  const [finder, setFinder] = useState<FinderId | null>(finderFromHash);
  const [layer, setLayer] = useState<PrismLayer>('pt');
  const k = settings.privacyThreshold;
  return (
    <Show res={res}>
      {(v) => {
        const sel = v.finders.find((f) => f.id === finder) ?? null;
        const fd = (v.findings ?? []).find((f) => f.id === finding) ?? null;
        const onMap = v.cells.reduce((a, c) => a + c.people, 0);
        return (
          <>
            <div className="rp-head">
              <ScreenHead
                id="A9"
                title={t('d.insights.title')}
                sub={
                  <>
                    {t('r.ins.sub', { site: site.name, n: onMap, k })}
                    <FiguresAt at={v.computedAt} busy={res.state === 'loading'} onRefresh={() => setRefresh((r) => ({ at: site.id, n: (r?.n ?? 0) + 1 }))} />
                  </>
                }
              />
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
                {tab === 'rules' ? <SaveButtons siteId={site.id} finder={sel} /> : null}
              </div>
            </div>
            {v.provisional ? <p className="pd-banner">{t('r.provisional')}</p> : null}
            <Tabs
              label={t('d.insights.title')}
              value={tab}
              onChange={(x) => setTab(x as 'findings' | 'rules')}
              items={[
                { id: 'findings', label: t('r.fd.tab'), count: v.findings?.length ?? 0 },
                { id: 'rules', label: t('r.fd.tabRules') },
              ]}
            />
            {tab === 'findings' ? (
              <>
                <div className="rp-row">
                  <FindingList v={v} selected={finding} onPick={setFinding} />
                  <section className="pd-card rp-mapcard">
                    <div className="rp-cardhead">
                      <h2>{fd && fd.people > 0 ? t('r.ins.mapTitle', { finder: t(`r.fd.${fd.id}.title`), n: fd.people }) : t('r.ins.mapAll')}</h2>
                      <Toggle<PrismLayer>
                        label={t('r.ins.layer')}
                        value={layer}
                        onChange={setLayer}
                        options={(['none', 'pt', 'ratio', 'parkRail', 'ebike'] as const).map((x) => ({ v: x, label: t(`r.ins.layer.${x}`) }))}
                      />
                    </div>
                    <Show res={hect}>{(h) => <InsightsMap site={site} cells={v.cells} finder={null} finding={fd && fd.people > 0 ? fd.id : null} finderName={fd ? t(`r.fd.${fd.id}.title`) : ''} hectares={h} layer={layer} />}</Show>
                    <div className="rp-legend">
                      {(Object.keys(SEGMENT_COLOR) as (keyof typeof SEGMENT_COLOR)[]).map((s) => (
                        <Swatch key={s} color={SEGMENT_COLOR[s]}>
                          {t(`r.seg.${s}`)}
                        </Swatch>
                      ))}
                      {fd && fd.people > 0 ? <span className="pd-k">{t('r.ins.faded')}</span> : null}
                      {layer !== 'none' ? <LayerLegend layer={layer} /> : null}
                    </div>
                  </section>
                </div>
                {fd ? <FindingDetail f={fd} carParks={carParks} pools={pools} /> : null}
                <div className="rp-grid3">
                  <Shuttles v={v} settings={settings} />
                </div>
              </>
            ) : (
            <>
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
              <Reach v={v} />
            </div>
            </>
            )}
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

/**
 * Save a finder as a tier rule. No campaign list: outreach campaigns from insights are not a
 * feature yet (Cyprien, 10 Dec), so a saved list had nowhere to go. The API still takes `campaignList`.
 */
function SaveButtons({ siteId, finder }: { siteId: string; finder: InsightsView['finders'][number] | null }) {
  const { t, l } = useRt();
  const { client, refresh } = useApi();
  const readOnly = useReadOnly();
  const [msg, setMsg] = useState<{ kind: 'rule' | 'error'; text: string } | null>(null);
  const save = async (as: SaveFinderBody['as']) => {
    if (!finder) return;
    try {
      const r = await client.call('POST /api/insights/finders/:id/save', { params: { id: finder.id }, query: { siteId }, body: { as, name: finder.name } });
      refresh();
      setMsg({ kind: 'rule', text: t('d.ins.ruleSavedN', { name: l(r.rule?.name), n: finder.count }) });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  };
  // Y11: a role that cannot save rules (the reports reader, finance) does not see the button at all.
  // W2: no finder picked (the whole map): no button and no hint to pick one.
  if (readOnly || !finder) return null;
  return (
    <span className="rp-save">
      <button type="button" className="pd-btn" onClick={() => save('tierRule')}>
        {t('d.ins.saveRule')}
      </button>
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
  // Cyprien 10 Dec: the message is shown (and can be changed) and the send confirmed before it goes.
  const [asking, setAsking] = useState<InsightsView['carpool'][number] | null>(null);
  const crews = v.carpool.reduce((a, c) => a + c.crews.length, 0);
  const freed = v.carpool.reduce((a, c) => a + c.spacesFreed, 0);
  const nudge = async (corridorId: string, text?: Localized) => {
    // No refresh: the insights view does not change, and a reload would drop the answer shown.
    const r = await run('POST /api/desk/carpool/nudge', { body: { siteId: v.siteId, corridorId, ...(text ? { text } : {}) } }, { refresh: false });
    if (r) setSent((x) => ({ ...x, [corridorId]: r }));
    return !!r;
  };
  return (
    <section className="pd-card rp-list">
      <CardHead title={v.carpool.length ? `${t('r.ins.carpool')}: ${t('r.ins.crews', { n: crews })}, ${t('r.ins.freed', { n: freed })}` : t('r.ins.carpool')} />
      <span className="pd-k">{t('r.ins.carpoolSub', { min: settings.carpool.maxDetourMin, pct: settings.carpool.maxDetourPct, win: settings.carpool.arrivalWindowMin })}</span>
      {v.carpool.length === 0 ? <p className="pd-k rp-empty">{t('r.ins.empty')}</p> : null}
      {v.carpool.map((c) => (
        <div key={c.id} className="rp-li" style={{ flexWrap: 'wrap' }}>
          <span>{corridorName(t, c)}</span>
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
            <button type="button" className="pd-btn pd-btn-s" disabled={busy || (c.optedIn ?? 0) >= c.people} title={t('d.k4.nudge.title')} onClick={() => setAsking(c)}>
              {t('d.k4.nudge.button', { n: Math.max(0, c.people - (c.optedIn ?? 0)) })}
            </button>
          )}
        </div>
      ))}
      {error ? <p className="pd-error">{error}</p> : null}
      {asking ? <NudgeDialog corridor={asking} busy={busy} error={error} onClose={() => setAsking(null)} onSend={async (text) => (await nudge(asking.id, text)) && setAsking(null)} /> : null}
      {v.carpool.length ? (
        <span className="pd-k">
          {t('d.k4.nudge.note')} <a href={href('crews')}>{t('d.k4.crews.title')}</a>
        </span>
      ) : null}
    </section>
  );
}

/** "06:12, 06:42, 07:12 and 4 more": a run list kept short. */
const clockList = (xs: string[]) => (xs.length > 5 ? `${xs.slice(0, 5).join(', ')} +${xs.length - 5}` : xs.join(', ') || '–');

function Shuttles({ v, settings }: { v: InsightsView; settings: CompanyConfig }) {
  const { t, lang } = useRt();
  const need = settings.shuttle?.minPeople ?? 0;
  return (
    <section className="pd-card rp-list">
      <CardHead title={t('r.ins.shuttles')} />
      <span className="pd-k">{t('r.ins.shuttlesSub', { n: need, win: settings.shuttle?.windowMin ?? 0 })}</span>
      <span className="pd-k">{t('r.fd.shuttle.space', { chf: formatChf(settings.spaceYearlyChf ?? 2100, lang) })}</span>
      {v.shuttles.length === 0 ? <p className="pd-k rp-empty">{t('r.fd.shuttle.none', { n: Math.max(2, Math.ceil(need / 2)) })}</p> : v.shuttles.every((s) => s.belowMin) ? <p className="pd-k rp-empty">{t('r.ins.shuttle.none', { n: need })}</p> : null}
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
            {t(`r.ins.shuttle.${s.kind}`)}, {t('r.ins.shuttle.arrives', { from: s.window.from, to: s.window.to, runs: s.runs ?? 1 })} · {t('r.ins.perYear', { chf: formatChf(s.yearlyCostChf, lang) })}
            {s.driversMoved !== undefined ? ` · ${t('r.fd.shuttle.moved', { n: s.driversMoved, chf: formatChf(s.spaceValueChf ?? 0, lang) })}` : ` · ${t('r.ins.freed', { n: s.spacesFreed })}`}
          </span>
          {s.timetable ? <span className="pd-k" data-testid="shuttle-trains">{t('r.ins.shuttle.trains', { in: clockList(s.timetable.in), out: clockList(s.timetable.out), vehicles: s.timetable.vehicles, ride: s.timetable.rideMin })}</span> : null}
          {s.pays !== undefined ? <span className={s.pays ? 'rp-pays' : 'pd-k'}>{t(s.pays ? 'r.fd.shuttle.pays' : 'r.fd.shuttle.noPay')}</span> : null}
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

const NUDGE_LANGS: Lang[] = ['fr', 'de', 'it', 'en'];

/**
 * Cyprien 10 Dec: before asking a corridor to opt in to carpooling, the desk sees the message as
 * employees will read it (each in their language), may change it, then confirms who it goes to.
 */
function NudgeDialog({ corridor, busy, error, onClose, onSend }: { corridor: InsightsView['carpool'][number]; busy: boolean; error: string | null; onClose(): void; onSend(text: Localized | undefined): void }) {
  const { t, lang } = useRt();
  const fallback = carpoolNudgeNews('', undefined);
  const [text, setText] = useState<Localized>(fallback.body);
  const [shown, setShown] = useState<Lang>(lang);
  const [confirming, setConfirming] = useState(false);
  const n = Math.max(0, corridor.people - (corridor.optedIn ?? 0));
  const changed = JSON.stringify(text) !== JSON.stringify(fallback.body);
  return (
    <Panel
      title={t('d.b4.nudge.title')}
      sub={t('d.b4.nudge.to', { n, corridor: corridorName(t, corridor), already: corridor.optedIn ?? 0 })}
      onClose={onClose}
      footer={
        <FormActions onCancel={confirming ? () => setConfirming(false) : onClose} cancelLabel={confirming ? t('d.confirm.back') : t('d.cancel')} note={error ? <span className="pd-error">{error}</span> : null}>
          {confirming ? (
            <button type="button" className="pd-btn pri" disabled={busy || n === 0} onClick={() => onSend(changed ? text : undefined)}>
              {t('d.b4.nudge.send', { n })}
            </button>
          ) : (
            <button type="button" className="pd-btn pri" disabled={!text.fr?.trim()} onClick={() => setConfirming(true)}>
              {t('d.b4.nudge.next')}
            </button>
          )}
        </FormActions>
      }
    >
        {confirming ? (
          <>
            <p className="pd-m0"><b>{t('d.b4.nudge.confirm', { n })}</b></p>
            <span className="pd-k">{t(changed ? 'd.b4.nudge.ownText' : 'd.b4.nudge.defaultText')}</span>
          </>
        ) : (
          <>
            <Segmented size="s" label={t('c.lang')} value={shown} onChange={(x) => setShown(x as Lang)} items={NUDGE_LANGS.map((x) => ({ id: x, label: x.toUpperCase() }))} />
            <label className="dk-field">
              <span className="pd-k">{t('d.b4.nudge.text', { lang: shown.toUpperCase() })}</span>
              <textarea className="dk-input" rows={4} value={text[shown] ?? ''} placeholder={text.fr} onChange={(e) => setText({ ...text, [shown]: e.target.value })} />
            </label>
            <div className="dk-note" aria-label={t('d.b4.nudge.preview')}>
              <span className="pd-k">{t('d.b4.nudge.preview')}</span>
              <b className="pd-block">{fallback.title[shown] ?? fallback.title.fr}</b>
              <div className="dk-preline">{text[shown] || text.fr}</div>
              <span className="pd-k">{t('d.b4.nudge.privacy')}</span>
            </div>
          </>
        )}
    </Panel>
  );
}

/** W2: "Nord-est : Lausanne, Epalinges, Payerne et 67 autres lieux vers Lausanne HQ" in the page's language. */
function corridorName(t: T, c: CarpoolCorridor): string {
  const p = c.nameParts;
  if (!p) return c.name;
  const dir = t(`r.ins.dir.${p.direction}`);
  const towns = p.towns.join(', ');
  return p.more > 0 ? t('r.ins.corridorMore', { dir, towns, more: p.more, site: p.site }) : t('r.ins.corridor', { dir, towns, site: p.site });
}
