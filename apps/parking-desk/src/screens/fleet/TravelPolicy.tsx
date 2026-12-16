/**
 * F9 (A19): the company's travel policy, one row per rule as in the mockup (DeskPolicy), saved
 * with PUT /api/company/config `{ travel }`. "Preview on a trip" searches a demo trip again under
 * the edited policy, next to the saved one (POST /api/travel/policy/preview): nothing is saved.
 * The same form is the optional "Fleet and travel" onboarding step.
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { SettingsLock } from '../../components/SettingsLock.js';
import { useAskReason } from '../../components/ReasonPrompt.js';
import { ApiCallError, categoryLabel, type CompanySetup, type PolicyPreview } from '@pareto/parking/contract';
import { companyConfigOf, fmtChf, travelPolicyOf, travelPolicyProblems, type CompanyConfig, type Lang, type TravelPolicy, type TripMode, type TripOption, type VerdictLevel } from '@pareto/parking';
import { ScreenHead, Show, StickyActions, useApi, useI18n, useRoute, type T } from '@pareto/parking-ui';
import { errorText } from '../../lib/errors.js';
import { tr } from '../../lib/task.js';
import { fmtDate } from '../../lib/format.js';
import { useCanWrite } from '../../lib/roles.js';
import { useSettingsFrozen } from '../../lib/data.js';
import { useModules } from '../../lib/modules.js';

const MODES: TripMode[] = ['video', 'pt', 'fleetBike', 'fleetCar', 'ownCar', 'partner'];

export function TravelPolicyScreen() {
  const { t } = useI18n();
  const res = useRoute('GET /api/company', {});
  return (
    <Show res={res}>
      {(c) => (
        <>
          <ScreenHead id="A19" title={t('d.tp.title')} sub={t('d.tp.sub', { company: c.company.name })} />
          <SettingsLock greyed />
          <PolicyEditor c={c} />
        </>
      )}
    </Show>
  );
}

/** The policy form and its preview; `inOnboarding` drops the preview to keep the wizard short. */
export function PolicyEditor({ c, inOnboarding = false, part }: { c: CompanySetup; inOnboarding?: boolean; part?: PolicyPart }) {
  const { t, lang } = useI18n();
  const { client, refresh } = useApi();
  const canWrite = useCanWrite('config');
  const config = companyConfigOf(c.company);
  const saved = useMemo(() => travelPolicyOf(config), [c.company]);
  const [p, setP] = useState<TravelPolicy>(saved);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setP(saved), [saved]);
  const dirty = JSON.stringify(p) !== JSON.stringify(saved);
  const problems = travelPolicyProblems(p);
  const frozen = useSettingsFrozen();
  const ro = !canWrite || busy || frozen;
  const set = (f: (x: TravelPolicy) => TravelPolicy) => {
    setNote(null);
    setP((x) => f(x));
  };
  const askReason = useAskReason();
  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      // Q11: once the company is live, a settings change says why (the API asks).
      const body = { travel: p } as CompanyConfig;
      try {
        await client.call('PUT /api/company/config', { body });
      } catch (e) {
        if (!(e instanceof ApiCallError) || typeof e.body === 'string' || e.body.error !== 'reasonRequired') throw e;
        const reason = await askReason();
        if (!reason) return;
        await client.call('PUT /api/company/config', { body, reason });
      }
      refresh();
      setNote(t('d.tp.saved'));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const num = (v: number, on: (n: number) => void, o: { step?: number; min?: number; max?: number; label: string; wide?: boolean } ) => (
    <input
      className="dk-input dk-num"
      style={o.wide ? undefined : { width: 72 }}
      type="number"
      aria-label={o.label}
      disabled={ro}
      step={o.step ?? 1}
      min={o.min ?? 0}
      {...(o.max !== undefined ? { max: o.max } : {})}
      value={Number.isFinite(v) ? v : ''}
      onChange={(e) => on(e.target.value === '' ? NaN : Number(e.target.value))}
    />
  );
  // Modules (14 Dec): pool vehicles off = no pool car or bike to rank, no fleet rules; travel expenses off = no refund rules.
  const mods = useModules();
  const fleetOn = mods.fleet;
  const claimsOn = mods.travelExpense;
  const full = [...p.modeOrder, ...MODES.filter((m) => !p.modeOrder.includes(m))];
  const shown = (m: TripMode) => fleetOn || (m !== 'fleetCar' && m !== 'fleetBike');
  const order = full.filter(shown);
  const move = (i: number, d: -1 | 1) =>
    set((x) => {
      const o = [...order];
      const j = i + d;
      if (j < 0 || j >= o.length) return x;
      [o[i], o[j]] = [o[j]!, o[i]!];
      // Hidden modes keep their place after the shown ones.
      return { ...x, modeOrder: [...o, ...full.filter((m) => !shown(m))] };
    });
  const modeName = (m: TripMode) => (m === 'partner' ? p.partners.map((x) => x.name).join(', ') || t('travel.mode.partners') : t(`travel.mode.${m}`));
  const firstH = p.ptRefund.firstClassAboveMin;

  const noPreview = inOnboarding || (!!part && part !== 'trips');
  return (
    <PartContext.Provider value={part}>
    <div className="tp-wrap" style={{ display: 'grid', gridTemplateColumns: noPreview ? '1fr' : 'minmax(0, 7fr) minmax(0, 5fr)', gap: 16, alignItems: 'start' }}>
      <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 0, padding: '4px 16px 12px' }} aria-label={t('d.tp.title')}>
        {!c.company.config?.travel ? <p className="pd-banner" style={{ marginTop: 12 }}>{t('d.tp.defaults')}</p> : null}
        {!canWrite ? <p className="pd-banner" style={{ marginTop: 12 }}>{t('d.tp.readOnly')}</p> : null}
        <Row part="trips" label={t('d.tp.order')} hint={t('d.tp.orderHint')}>
          <ol style={{ margin: 0, paddingLeft: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
            {order.map((m, i) => (
              <li key={m} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="dk-num-badge">{i + 1}</span>
                <span style={{ flex: 1 }}>{modeName(m)}</span>
                <button type="button" className="pd-btn pd-btn-s" disabled={ro || i === 0} aria-label={t('d.tp.up', { mode: modeName(m) })} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button type="button" className="pd-btn pd-btn-s" disabled={ro || i === order.length - 1} aria-label={t('d.tp.down', { mode: modeName(m) })} onClick={() => move(i, 1)}>
                  ↓
                </button>
              </li>
            ))}
          </ol>
        </Row>
        {fleetOn ? (
        <Row part="trips" label={t('d.tp.car')} hint={t('d.tp.carHint')}>
          <Inline>
            {t('d.tp.carSaves')} {num(p.fleetCar.minSavedMin, (n) => set((x) => ({ ...x, fleetCar: { ...x.fleetCar, minSavedMin: n } })), { label: t('d.tp.carSaves') })} {t('d.tp.minEachWay')}
          </Inline>
          <Inline>
            {t('d.tp.carRarePt')} {num(p.fleetCar.minPtDeparturesPerHour, (n) => set((x) => ({ ...x, fleetCar: { ...x.fleetCar, minPtDeparturesPerHour: n } })), { label: t('d.tp.carRarePt') })}
          </Inline>
          <Inline grow>
            <input type="checkbox" disabled={ro} checked={p.fleetCar.withReason} onChange={(e) => set((x) => ({ ...x, fleetCar: { ...x.fleetCar, withReason: e.target.checked } }))} /> <span style={{ flex: '1 1 0', minWidth: 0 }}>{t('d.tp.carReason')}</span>
          </Inline>
          <span className="pd-k">{t('d.tp.carElse')}</span>
        </Row>
        ) : null}
        {fleetOn ? (
        <Row part="trips" label={t('d.tp.bike')}>
          <Inline>
            {t('d.tp.bikeUpTo')} {num(p.fleetBike.maxKm, (n) => set((x) => ({ ...x, fleetBike: { maxKm: n } })), { label: t('d.tp.bike') })} {t('d.tp.kmEachWay')}
          </Inline>
        </Row>
        ) : null}
        <Row part="trips" label={t('d.tp.own')}>
          {claimsOn ? (
          <Inline>
            {t('d.tp.ownKm')} {num(p.ownCar.kmAllowanceChf, (n) => set((x) => ({ ...x, ownCar: { ...x.ownCar, kmAllowanceChf: n } })), { label: t('d.tp.ownKm'), step: 0.05, max: 5 })} {t('d.tp.ownPerKm')}
          </Inline>
          ) : null}
          <select className="pd-select" style={{ maxWidth: '100%' }} disabled={ro} aria-label={t('d.tp.own')} value={p.ownCar.allowed} onChange={(e) => set((x) => ({ ...x, ownCar: { ...x.ownCar, allowed: e.target.value as TravelPolicy['ownCar']['allowed'] } }))}>
            {(['noPoolCarFree', 'always', 'approval'] as const).filter((k) => fleetOn || k !== 'noPoolCarFree' || p.ownCar.allowed === k).map((k) => (
              <option key={k} value={k}>
                {t(`d.tp.own.${k}`)}
              </option>
            ))}
          </select>
        </Row>
        {claimsOn ? (
        <Row part="claims" label={t('d.tp.pt')} hint={t('d.tp.ptHint')}>
          <select className="pd-select" style={{ maxWidth: '100%' }} disabled={ro} aria-label={t('d.tp.pt')} value={p.ptRefund.basis} onChange={(e) => set((x) => ({ ...x, ptRefund: { ...x.ptRefund, basis: e.target.value as 'halfFare' | 'fullFare' } }))}>
            <option value="halfFare">{t('d.tp.basis.halfFare')}</option>
            <option value="fullFare">{t('d.tp.basis.fullFare')}</option>
          </select>
          <Inline>
            <input type="checkbox" disabled={ro} aria-label={t('d.tp.first')} checked={firstH !== null} onChange={(e) => set((x) => ({ ...x, ptRefund: { ...x.ptRefund, firstClassAboveMin: e.target.checked ? (saved.ptRefund.firstClassAboveMin ?? 120) : null } }))} /> {t('d.tp.first')}{' '}
            {firstH !== null ? (
              <>
                {num(firstH / 60, (n) => set((x) => ({ ...x, ptRefund: { ...x.ptRefund, firstClassAboveMin: Math.round(n * 60) } })), { label: t('d.tp.first'), step: 0.5 })} {t('d.tp.hoursEachWay')}
              </>
            ) : (
              <span className="pd-k">({t('d.tp.firstNever')})</span>
            )}
          </Inline>
        </Row>
        ) : null}
        {claimsOn ? (
        <Row part="claims" label={t('d.tp.pass')} hint={t('d.tp.passHint')}>
          <Inline grow>
            <input type="checkbox" disabled={ro} checked={p.passCoverage} onChange={(e) => set((x) => ({ ...x, passCoverage: e.target.checked }))} /> <span style={{ flex: '1 1 0', minWidth: 0 }}>{t('d.tp.passOn')}</span>
          </Inline>
        </Row>
        ) : null}
        <Row part="trips" label={t('d.tp.home')} hint={t('d.tp.homeHint')}>
          <select className="pd-select" style={{ maxWidth: '100%' }} disabled={ro} aria-label={t('d.tp.home')} value={p.fromHome} onChange={(e) => set((x) => ({ ...x, fromHome: e.target.value as TravelPolicy['fromHome'] }))}>
            {(['shorter', 'home', 'site'] as const).map((k) => (
              <option key={k} value={k}>
                {t(`d.tp.home.${k}`)}
              </option>
            ))}
          </select>
        </Row>
        {claimsOn ? (
        <Row part="claims" label={t('d.tp.claims')}>
          <Inline>
            {t('d.tp.claimsPct')} {num(p.claims.autoApproveWithinPct, (n) => set((x) => ({ ...x, claims: { ...x.claims, autoApproveWithinPct: n } })), { label: t('d.tp.claimsPct'), max: 100 })} {t('d.tp.pctOfRef')}
          </Inline>
          <Inline>
            {t('d.tp.receipts')} {num(p.claims.withinDays, (n) => set((x) => ({ ...x, claims: { ...x.claims, withinDays: n } })), { label: t('d.tp.receipts'), min: 1 })} {t('d.tp.days')}
          </Inline>
        </Row>
        ) : null}
        {fleetOn ? (
        <Row part="fleet" label={t('d.tp.fleet')} hint={t('d.tp.privateHint')}>
          <Inline>
            {t('d.tp.bufferEv')} {num(p.fleet.bufferMin.ev ?? 0, (n) => set((x) => ({ ...x, fleet: { ...x.fleet, bufferMin: { ...x.fleet.bufferMin, ev: n } } })), { label: t('d.tp.bufferEv') })} {t('d.tp.min')}
          </Inline>
          <Inline>
            {t('d.tp.bufferCar')} {num(p.fleet.bufferMin.car ?? 0, (n) => set((x) => ({ ...x, fleet: { ...x.fleet, bufferMin: { ...x.fleet.bufferMin, car: n } } })), { label: t('d.tp.bufferCar') })} {t('d.tp.min')}
          </Inline>
          <Inline>
            {t('d.tp.bufferVan')} {num(p.fleet.bufferMin.van ?? 0, (n) => set((x) => ({ ...x, fleet: { ...x.fleet, bufferMin: { ...x.fleet.bufferMin, van: n } } })), { label: t('d.tp.bufferVan') })} {t('d.tp.min')}
          </Inline>
          <Inline>
            {t('d.tp.handover')} {num(p.fleet.handoverMin, (n) => set((x) => ({ ...x, fleet: { ...x.fleet, handoverMin: n } })), { label: t('d.tp.handover') })} {t('d.tp.min')}
          </Inline>
          <Inline>
            {t('d.tp.longest')} {num(p.fleet.maxBookingDays, (n) => set((x) => ({ ...x, fleet: { ...x.fleet, maxBookingDays: n } })), { label: t('d.tp.longest'), min: 1 })} {t('d.tp.days')}
          </Inline>
          <select className="pd-select" disabled aria-label={t('d.tp.privateNo')} value="no">
            <option value="no">{t('d.tp.privateNo')}</option>
          </select>
        </Row>
        ) : null}
        {/* Fleet screens (11 Dec): the use each vehicle type should reach; the Fleet list and report mark vehicles under it. */}
        {fleetOn ? (
        <Row part="fleet" label={t('d.tp.targets')}>
          {(['car', 'van', 'ebike', 'cargoBike'] as const).map((k) => {
            const hours = k === 'car' || k === 'van';
            return (
              <Inline key={k}>
                {t(`d.fs.shape.${k}`)}{' '}
                {num(
                  p.fleet.usageTarget?.[k] ?? NaN,
                  (n) => set((x) => ({ ...x, fleet: { ...x.fleet, usageTarget: { ...x.fleet.usageTarget, [k]: n } } })),
                  { label: t(`d.fs.shape.${k}`), ...(hours ? { max: 100 } : { step: 0.05 }) },
                )}{' '}
                {hours ? t('d.tp.pctHours') : t('d.tp.tripsDay')}
              </Inline>
            );
          })}
        </Row>
        ) : null}
        {fleetOn ? (
        <Row part="fleet" label={t('d.tp.cats')} hint={t('d.tp.catsHint')}>
          {p.categories.map((x) => (
            <span key={x.id} className="pd-pill">
              {categoryLabel(x, lang)}
            </span>
          ))}
          {p.partners.map((x) => (
            <a key={x.id} className="pd-pill" href={x.url} target="_blank" rel="noreferrer">
              {x.name} ↗
            </a>
          ))}
        </Row>
        ) : null}
        {problems.length ? (
          <div role="alert" className="pd-banner" style={{ marginTop: 8 }}>
            {t('d.tp.problems')}
            <ul style={{ margin: '4px 0 0' }}>
              {problems.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="pd-banner" style={{ marginTop: 8 }}>
            {error}
          </p>
        ) : null}
        {note ? (
          <p className="pd-k" role="status">
            {note}
          </p>
        ) : null}
        {dirty && canWrite ? (
          <StickyActions note={t('d.tp.unsaved')}>
            <button type="button" className="pd-btn" disabled={busy} onClick={() => set(() => saved)}>
              {t('d.tp.reset')}
            </button>
            <button type="button" className="pd-btn pri" disabled={busy || problems.length > 0} onClick={() => void save()} data-testid="tp-save">
              {t('d.tp.save')}
            </button>
          </StickyActions>
        ) : null}
      </section>
      {noPreview ? null : <Preview policy={p} />}
    </div>
    </PartContext.Provider>
  );
}

/** JM task 2 (O2): Business setup shows the policy in tabs (trips, claims, fleet); one form, saved whole. */
export type PolicyPart = 'trips' | 'claims' | 'fleet';
const PartContext = createContext<PolicyPart | undefined>(undefined);

function Row({ label, hint, children, part }: { label: string; hint?: string; children: ReactNode; part?: PolicyPart }) {
  const shown = useContext(PartContext);
  if (shown && part && part !== shown) return null;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(140px, 190px) minmax(0, 1fr)', gap: 12, padding: '10px 0', borderTop: '1px solid var(--border)', alignItems: 'start' }}>
      <div>
        <div style={{ fontWeight: 600 }}>{label}</div>
        {hint ? <div className="pd-k">{hint}</div> : null}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>{children}</div>
    </div>
  );
}

function Inline({ children, grow = false }: { children: ReactNode; grow?: boolean }) {
  return <label style={{ display: 'inline-flex', gap: 6, alignItems: 'baseline', flexWrap: grow ? 'nowrap' : 'wrap', maxWidth: '100%', ...(grow ? { width: '100%' } : {}) }}>{children}</label>;
}

const LEVEL_TONE: Record<VerdictLevel, string> = { pick: 'var(--ok, #1f7a4d)', allowed: 'var(--text)', reason: 'var(--warn, #a85b00)', approval: 'var(--warn, #a85b00)', notRefunded: 'var(--text-muted, #667)', notOffered: 'var(--text-muted, #667)' };

/** The preview card: a sample trip, its options under the saved policy and under the edited one. */
function Preview({ policy }: { policy: TravelPolicy }) {
  const { t, lang } = useI18n();
  const { client } = useApi();
  const [tripId, setTripId] = useState<string | undefined>(undefined);
  const [res, setRes] = useState<PolicyPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  // N4b: only the options the edit changes; all of them on demand.
  const [all, setAll] = useState(false);
  const key = JSON.stringify(policy);
  useEffect(() => {
    let live = true;
    const h = setTimeout(() => {
      client
        .call('POST /api/travel/policy/preview', { body: { policy, ...(tripId ? { tripId } : {}) } })
        .then((r) => {
          if (!live) return;
          // B2: no trip to preview yet (a new company) comes back empty, not as a 404.
          setRes(r.tripId ? r : null);
          setError(r.tripId ? null : t('d.tp.noTrip'));
        })
        .catch((e: unknown) => {
          if (!live) return;
          // A stale table next to an error would read as current.
          setRes(null);
          setError(e instanceof ApiCallError && e.status === 404 ? t('d.tp.noTrip') : errorText(e));
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [key, tripId]);
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8, position: 'sticky', top: 12 }} aria-label={t('d.tp.preview')}>
      <h2 style={{ margin: 0 }}>{t('d.tp.preview')}</h2>
      <p className="pd-k" style={{ margin: 0 }}>
        {t('d.tp.previewHint')}
      </p>
      {error ? (
        <p className="pd-k" role="alert">
          {error}
        </p>
      ) : null}
      {res ? (
        <>
          {res.samples?.length ? (
            <label className="dk-field">
              <span className="pd-k">{t('d.tp.trip')}</span>
              <select className="pd-select" value={res.tripId} onChange={(e) => setTripId(e.target.value)}>
                {res.samples.map((s) => (
                  <option key={s.tripId} value={s.tripId}>
                    {s.label.replace(/\b(\d{4}-\d\d-\d\d)\b/g, (d) => fmtDate(d, lang))}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {res.trip ? (
            <div>
              <div style={{ fontWeight: 600 }}>{t('d.tp.tripLine', { name: res.trip.employeeName, from: res.trip.from, to: res.trip.to, date: fmtDate(res.trip.date, lang) })}</div>
              <div className="pd-k">
                {res.trip.purpose ? `${res.trip.purpose} · ` : ''}
                {res.trip.returnAt ? t('d.tp.backAt', { time: res.trip.returnAt }) : t('d.tp.oneWay')}
              </div>
            </div>
          ) : null}
          <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <strong role="status">{t('d.tp.changed', { n: res.changed.length })}</strong>
            {res.changed.length && res.changed.length < res.options.length ? (
              <button type="button" className="pd-linkbtn" onClick={() => setAll((x) => !x)}>
                {all ? t('d.b4.tp.onlyChanged') : t('d.b4.tp.all', { n: res.options.length })}
              </button>
            ) : null}
          </div>
          {(() => {
            const both = res.changed.length > 0;
            const rows = both && !all ? res.options.filter((o) => res.changed.includes(o.id)) : res.options;
            return (
              <div style={{ overflowX: 'auto' }}>
                <table className="pd-table" style={{ width: '100%', tableLayout: 'fixed', fontSize: 12.5 }}>
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left', width: both ? '30%' : '40%' }}>{t('d.tp.col.option')}</th>
                      {both ? <th style={{ textAlign: 'left' }}>{t('d.tp.col.saved')}</th> : null}
                      <th style={{ textAlign: 'left' }}>{both ? t('d.tp.col.edited') : t('d.b4.tp.verdict')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((o) => {
                      const b = res.before?.find((x) => x.id === o.id);
                      return (
                        <tr key={o.id}>
                          <th scope="row" style={{ textAlign: 'left', fontWeight: 500, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                            {optionName(t, o, policy, lang)}
                            {o.durationMin ? <div className="pd-k">{o.durationMin} min{o.km ? ` · ${o.km} km` : ''}</div> : null}
                          </th>
                          {both ? <td>{b ? <Verdict o={b} t={t} /> : '–'}</td> : null}
                          <td>
                            <Verdict o={o} t={t} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </>
      ) : null}
    </section>
  );
}

function optionName(t: T, o: TripOption, policy: TravelPolicy, lang: Lang): string {
  if (o.mode === 'fleetCar' || o.mode === 'fleetBike') {
    const cat = policy.categories.find((c) => c.id === o.categoryId);
    return cat ? `${t(`travel.mode.${o.mode}`)} · ${categoryLabel(cat, lang)}` : t(`travel.mode.${o.mode}`);
  }
  return tr(t, o.label);
}

function Verdict({ o, t }: { o: TripOption; t: T }) {
  return (
    <div>
      <div style={{ color: LEVEL_TONE[o.verdict.level], fontWeight: o.verdict.level === 'pick' ? 700 : 500 }}>{t(`d.tp.level.${o.verdict.level}`)}</div>
      <div className="pd-k">{tr(t, o.verdict.text)}</div>
      {o.mode !== 'video' && o.verdict.level !== 'notOffered' ? (
        <div className="pd-k">
          {fmtChf(o.costChf)}
          {o.costBasis ? ` · ${tr(t, o.costBasis)}` : ''}
        </div>
      ) : null}
      {o.saves ? <div className="pd-k">−{o.saves.minutes} min · −{fmtChf(o.saves.chf)} · −{o.saves.co2Kg} kg CO2e</div> : null}
    </div>
  );
}
