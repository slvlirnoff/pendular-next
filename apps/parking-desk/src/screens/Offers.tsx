import { useEffect, useState } from 'react';
import type { Condition, DocumentKind, Lang, Offer, OfferCalendar, OfferType, PersonalField, PriceUnit, ProcessKind } from '@pareto/parking';
import type { EligibilityCount, OffersView } from '@pareto/parking/contract';
import { href, LANGS, ScreenHead, Show, useApi, useI18n, useRoute } from '@pareto/parking-ui';
import { RulesBuilder } from '../components/RulesBuilder.js';
import { useAction, useCompany, useReadOnly, useRuleEnums, useStaff } from '../lib/data.js';
import { fmtNum } from '../lib/format.js';
import { setLocalized } from '../lib/rules.js';
import { DOC_KINDS } from './Inbox.js';

const TYPES: OfferType[] = ['yearlyPermit', 'monthlyPermit', 'occasional', 'carpool', 'visitor', 'release', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget'];
const PROCESSES: ProcessKind[] = ['tieredRound', 'instant', 'firstCome', 'deskReview'];
const UNITS: PriceUnit[] = ['month', 'day', 'halfDay', 'year', 'oneOff', 'free'];
const PERIODS: OfferCalendar['period'][] = ['calendarYear', 'anniversary', 'month', 'day', 'halfDay', 'shift', 'oneOff'];
const DECLARED: PersonalField[] = ['reducedMobility', 'dependants', 'carpoolConfirmed', 'businessCarUse', 'hasPlate'];

/** A5: offers on the left; the one picked in the editor (eligibility rules, exclusivity, price, process, calendar, texts). */
export function Offers({ id }: { id?: string }) {
  const { t } = useI18n();
  const res = useRoute('GET /api/offers', {});
  const readOnly = useReadOnly();
  return (
    <>
      <header style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <ScreenHead id="A5" title={t('d.offers.title')} sub={t('d.offers.sub')} />
        {readOnly ? null : (
          <a className="pd-btn pri" href={href('offers', 'new')}>
            {t('d.offers.new')}
          </a>
        )}
      </header>
      <Show res={res}>
        {(v) => {
          const current = id === 'new' ? null : (v.offers.find((o) => o.id === id) ?? v.offers[0] ?? null);
          return (
            <div className="dk-split">
              <OfferList v={v} current={id === 'new' ? 'new' : (current?.id ?? null)} />
              <OfferEditor key={current?.id ?? 'new'} v={v} offer={current} readOnly={readOnly} />
            </div>
          );
        }}
      </Show>
    </>
  );
}

function OfferList({ v, current }: { v: OffersView; current: string | null }) {
  const { t, l } = useI18n();
  return (
    <nav className="pd-card" style={{ flex: '0 1 260px', padding: 6, display: 'flex', flexDirection: 'column', gap: 2, alignSelf: 'flex-start' }} aria-label={t('d.offers.title')}>
      {v.offers.map((o) => (
        <a key={o.id} href={href('offers', o.id)} className="dk-list-item" aria-current={o.id === current ? 'page' : undefined}>
          <span style={{ fontWeight: 600, color: 'var(--text)' }}>
            {l(o.name)} {o.active ? null : <span className="pd-k">({t('d.offers.inactive')})</span>}
          </span>
          <span className="pd-k">{t(`d.process.${o.process}`)}</span>
        </a>
      ))}
      {current === 'new' ? (
        <span className="dk-list-item" aria-current="page">
          <span style={{ fontWeight: 600 }}>{t('d.offers.new')}</span>
        </span>
      ) : null}
    </nav>
  );
}

function blankOffer(siteIds: string[]): Omit<Offer, 'id'> {
  return {
    type: 'occasional',
    name: { fr: '' },
    description: { fr: '' },
    siteIds,
    carParkIds: [],
    eligibility: null,
    process: 'firstCome',
    calendar: { period: 'day' },
    documents: [],
    declaredFields: [],
    active: false,
  };
}

/** Live "N employees · M eligible" and per-rule counts for the rules being edited. */
function useEligibility(condition: Condition | null, siteIds: string[]): EligibilityCount | null {
  const { client } = useApi();
  const [count, setCount] = useState<EligibilityCount | null>(null);
  const dep = JSON.stringify([condition, siteIds]);
  useEffect(() => {
    let live = true;
    const h = setTimeout(() => {
      client.call('POST /api/eligibility/count', { body: { condition, siteIds } }).then(
        (c) => live && setCount(c),
        () => live && setCount(null),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(h);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, dep]);
  return count;
}

function OfferEditor({ v, offer, readOnly }: { v: OffersView; offer: Offer | null; readOnly: boolean }) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const { departments } = useStaff();
  const enums = useRuleEnums(company, departments);
  const { run, busy, error } = useAction();
  const [o, setO] = useState<Omit<Offer, 'id'> & { id?: string }>(() => offer ?? blankOffer(company?.sites.map((s) => s.id) ?? ['lausanne-hq']));
  const [saved, setSaved] = useState(false);
  const [textLang, setTextLang] = useState<Lang>(lang);
  const count = useEligibility(o.eligibility, o.siteIds);
  const set = (patch: Partial<Offer>) => {
    setO((x) => ({ ...x, ...patch }));
    setSaved(false);
  };
  const group = v.exclusivityGroups.find((g) => g.id === o.exclusivityGroupId);
  const parks = company?.carParks.filter((c) => o.siteIds.includes(c.siteId)) ?? [];
  const save = async () => {
    const { id, ...body } = o;
    const r = id ? await run('PUT /api/offers/:id', { params: { id }, body: { ...body, id } as Offer }) : await run('POST /api/offers', { body });
    if (r) {
      setSaved(true);
      if (!id) location.hash = href('offers', r.id);
    }
  };
  const toggle = <T,>(xs: T[], x: T, on: boolean): T[] => (on ? [...xs, x] : xs.filter((y) => y !== x));

  return (
    <form
      style={{ flex: '1 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset disabled={readOnly} className="dk-plain">
        <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <h2>{l(o.name) || t('d.offers.new')}</h2>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={o.active} onChange={(e) => set({ active: e.target.checked })} />
              {t('d.offers.active')}
            </label>
          </div>
          <div className="dk-grid2">
            <label className="dk-field">
              <span className="pd-k">{t('d.offers.type')}</span>
              <select className="pd-select" value={o.type} onChange={(e) => set({ type: e.target.value as OfferType })}>
                {TYPES.map((x) => (
                  <option key={x} value={x}>
                    {t(`d.offerType.${x}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="dk-field">
              <span className="pd-k">{t('d.offers.process')}</span>
              <select className="pd-select" value={o.process} onChange={(e) => set({ process: e.target.value as ProcessKind })}>
                {PROCESSES.map((x) => (
                  <option key={x} value={x}>
                    {t(`d.process.${x}`)}
                  </option>
                ))}
              </select>
            </label>
            <div className="dk-field">
              <span className="pd-k">{t('d.offers.sites')}</span>
              <span style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {company?.sites.map((s) => (
                  <label key={s.id} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <input type="checkbox" checked={o.siteIds.includes(s.id)} onChange={(e) => set({ siteIds: toggle(o.siteIds, s.id, e.target.checked) })} />
                    {s.name}
                  </label>
                ))}
              </span>
            </div>
            <div className="dk-field">
              <span className="pd-k">{t('d.offers.carParks')}</span>
              <span style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {parks.length === 0 ? <span className="pd-k">{t('d.offers.noParks')}</span> : null}
                {parks.map((c) => (
                  <label key={c.id} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <input type="checkbox" checked={o.carParkIds.includes(c.id)} onChange={(e) => set({ carParkIds: toggle(o.carParkIds, c.id, e.target.checked) })} />
                    {c.name}
                  </label>
                ))}
              </span>
            </div>
          </div>
        </section>

        <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-labelledby="elig">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <h2 id="elig">{t('d.offers.eligibility')}</h2>
            <span className="pd-k" aria-live="polite">
              {count ? t('d.offers.count', { n: fmtNum(count.employees, lang), e: fmtNum(count.eligible, lang) }) : ''}
            </span>
          </div>
          <RulesBuilder value={o.eligibility} onChange={(c) => set({ eligibility: c })} counts={count?.perRule} enums={enums} readOnly={readOnly} label={t('d.offers.eligibility')} />
          {v.savedRules.length && !readOnly ? (
            <label className="dk-field" style={{ maxWidth: 360 }}>
              <span className="pd-k">{t('d.offers.savedRule')}</span>
              <select
                className="pd-select"
                value=""
                onChange={(e) => {
                  const r = v.savedRules.find((x) => x.id === e.target.value);
                  if (r) set({ eligibility: o.eligibility ? { all: ['all' in o.eligibility ? o.eligibility.all : [o.eligibility], [r.condition]].flat() } : r.condition });
                }}
              >
                <option value="">{t('d.offers.pickRule')}</option>
                {v.savedRules.map((r) => (
                  <option key={r.id} value={r.id}>
                    {l(r.name)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="dk-field">
            <span className="pd-k">{t('d.offers.declared')}</span>
            <span style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {DECLARED.map((f) => (
                <label key={f} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <input type="checkbox" checked={o.declaredFields.includes(f)} onChange={(e) => set({ declaredFields: toggle(o.declaredFields, f, e.target.checked) })} />
                  {t(`d.declared.${f}`)}
                </label>
              ))}
            </span>
          </div>
          <div className="dk-field">
            <span className="pd-k">{t('d.offers.documents')}</span>
            <span style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {DOC_KINDS.map((d: DocumentKind) => (
                <label key={d} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <input type="checkbox" checked={o.documents.includes(d)} onChange={(e) => set({ documents: toggle(o.documents, d, e.target.checked) })} />
                  {t(`d.doc.${d}`)}
                </label>
              ))}
            </span>
          </div>
        </section>

        <div className="dk-split">
          <section className="pd-card" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h2>{t('d.offers.priceCal')}</h2>
            <PriceFields o={o} set={set} parks={parks} />
            <div className="dk-grid2">
              <label className="dk-field">
                <span className="pd-k">{t('d.offers.period')}</span>
                <select className="pd-select" value={o.calendar.period} onChange={(e) => set({ calendar: { ...o.calendar, period: e.target.value as OfferCalendar['period'] } })}>
                  {PERIODS.map((p) => (
                    <option key={p} value={p}>
                      {t(`d.period.${p}`)}
                    </option>
                  ))}
                </select>
              </label>
              {o.process === 'tieredRound' && (o.type === 'yearlyPermit' || o.type === 'monthlyPermit') ? (
                <>
                  <DateField label={t('d.offers.opens')} value={o.calendar.opensOn} onChange={(x) => set({ calendar: withOpt(o.calendar, 'opensOn', x) })} />
                  <DateField label={t('d.offers.closes')} value={o.calendar.closesOn} onChange={(x) => set({ calendar: withOpt(o.calendar, 'closesOn', x) })} />
                  <DateField label={t('d.offers.runs')} value={o.calendar.runsOn} onChange={(x) => set({ calendar: withOpt(o.calendar, 'runsOn', x) })} />
                </>
              ) : null}
              {o.process === 'tieredRound' && o.type === 'occasional' ? (
                <label className="dk-field">
                  <span className="pd-k">{t('d.offers.runsAt')}</span>
                  <input className="dk-input" type="time" value={o.calendar.runsAt ?? ''} onChange={(e) => set({ calendar: withOpt(o.calendar, 'runsAt', e.target.value) })} />
                </label>
              ) : null}
              <label className="dk-field">
                <span className="pd-k">{t('d.offers.quotaMonth')}</span>
                <input className="dk-input dk-num" type="number" min={0} value={o.quota?.perMonth ?? ''} onChange={(e) => set({ quota: e.target.value ? { ...o.quota, perMonth: Number(e.target.value) } : dropKey(o.quota, 'perMonth') })} />
              </label>
              <label className="dk-field">
                <span className="pd-k">{t('d.offers.quotaYear')}</span>
                <input className="dk-input dk-num" type="number" min={0} value={o.quota?.perYear ?? ''} onChange={(e) => set({ quota: e.target.value ? { ...o.quota, perYear: Number(e.target.value) } : dropKey(o.quota, 'perYear') })} />
              </label>
            </div>
          </section>

          <section className="pd-card" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h2>{t('d.offers.exclusivity')}</h2>
            <select className="pd-select" aria-label={t('d.offers.exclusivity')} value={o.exclusivityGroupId ?? ''} onChange={(e) => setO((x) => { const { exclusivityGroupId: _g, ...rest } = x; return e.target.value ? { ...rest, exclusivityGroupId: e.target.value } : rest; })}>
              <option value="">{t('d.offers.noGroup')}</option>
              {v.exclusivityGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {l(g.name)}
                </option>
              ))}
            </select>
            {group ? (
              <div>
                {t(group.rule === 'oneOf' ? 'd.offers.oneOf' : 'd.offers.notSameMonth', { name: l(group.name), offers: group.offerIds.map((x) => l(v.offers.find((y) => y.id === x)?.name) || x).join(', ') })}
                {group.exception ? <div className="pd-k">{l(group.exception)}</div> : null}
              </div>
            ) : null}
            {o.process === 'tieredRound' && o.roundPolicyId ? (
              <a href={href('rounds')} className="pd-k">
                {t('d.offers.tiersIn')}
              </a>
            ) : null}
          </section>
        </div>

        <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <h2>{t('d.offers.texts')}</h2>
            <span className="pd-seg" role="group" aria-label={t('c.lang')}>
              {LANGS.map((x) => (
                <button key={x} type="button" aria-pressed={x === textLang} onClick={() => setTextLang(x)}>
                  {x.toUpperCase()}
                  {o.name[x] ? '' : ' ·'}
                </button>
              ))}
            </span>
          </div>
          <label className="dk-field">
            <span className="pd-k">{t('d.offers.name', { lang: textLang.toUpperCase() })}</span>
            <input className="dk-input" required={textLang === 'fr'} value={o.name[textLang] ?? ''} placeholder={textLang === 'fr' ? '' : o.name.fr} onChange={(e) => set({ name: setLocalized(o.name, textLang, e.target.value) })} />
          </label>
          <label className="dk-field">
            <span className="pd-k">{t('d.offers.description', { lang: textLang.toUpperCase() })}</span>
            <textarea className="dk-input" rows={3} value={o.description[textLang] ?? ''} placeholder={textLang === 'fr' ? '' : o.description.fr} onChange={(e) => set({ description: setLocalized(o.description, textLang, e.target.value) })} />
          </label>
          <span className="pd-k">{t('d.offers.frFallback')}</span>
        </section>
      </fieldset>
      {error ? <p className="pd-error">{error}</p> : null}
      {readOnly ? (
        <span className="pd-k">{t('d.readOnly')}</span>
      ) : (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="submit" className="pd-btn pri" disabled={busy || !o.name.fr}>
            {t('d.save')}
          </button>
          {saved ? <span role="status">{t('d.saved')}</span> : null}
        </div>
      )}
    </form>
  );
}

function withOpt<T extends object, K extends keyof T>(x: T, k: K, v: T[K] | '' | undefined): T {
  const out = { ...x };
  if (v === '' || v === undefined) delete out[k];
  else out[k] = v as T[K];
  return out;
}

function dropKey<T extends object>(x: T | undefined, k: keyof T): T | undefined {
  if (!x) return undefined;
  const out = { ...x };
  delete out[k];
  return Object.keys(out).length ? out : undefined;
}

function DateField({ label, value, onChange }: { label: string; value: string | undefined; onChange(v: string): void }) {
  return (
    <label className="dk-field">
      <span className="pd-k">{label}</span>
      <input className="dk-input" type="date" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function PriceFields({ o, set, parks }: { o: Omit<Offer, 'id'>; set(p: Partial<Offer>): void; parks: { id: string; name: string }[] }) {
  const { t } = useI18n();
  const subsidyType = o.type === 'ptSubsidy' || o.type === 'bikeSubsidy' || o.type === 'mobilityBudget';
  if (subsidyType) {
    const s = o.subsidy ?? { per: 'year' as const };
    return (
      <div className="dk-grid2">
        <label className="dk-field">
          <span className="pd-k">{t('d.offers.subPct')}</span>
          <input className="dk-input dk-num" type="number" min={0} max={100} value={s.pct ?? ''} onChange={(e) => set({ subsidy: withOpt(s, 'pct', e.target.value === '' ? '' : Number(e.target.value)) })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.offers.subCap')}</span>
          <input className="dk-input dk-num" type="number" min={0} value={s.capChf ?? ''} onChange={(e) => set({ subsidy: withOpt(s, 'capChf', e.target.value === '' ? '' : Number(e.target.value)) })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.offers.subFixed')}</span>
          <input className="dk-input dk-num" type="number" min={0} value={s.fixedChf ?? ''} onChange={(e) => set({ subsidy: withOpt(s, 'fixedChf', e.target.value === '' ? '' : Number(e.target.value)) })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.offers.subPer')}</span>
          <select className="pd-select" value={s.per} onChange={(e) => set({ subsidy: { ...s, per: e.target.value as 'year' } })}>
            {(['year', 'month', 'purchase'] as const).map((p) => (
              <option key={p} value={p}>
                {t(`d.per.${p}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
    );
  }
  const p = o.price ?? { unit: 'day' as PriceUnit, chf: 0 };
  return (
    <div className="dk-grid2">
      <label className="dk-field">
        <span className="pd-k">{t('d.offers.price')}</span>
        <input className="dk-input dk-num" type="number" min={0} value={p.chf} onChange={(e) => set({ price: { ...p, chf: Number(e.target.value) } })} />
      </label>
      <label className="dk-field">
        <span className="pd-k">{t('d.offers.per')}</span>
        <select className="pd-select" value={p.unit} onChange={(e) => set({ price: { ...p, unit: e.target.value as PriceUnit } })}>
          {UNITS.map((u) => (
            <option key={u} value={u}>
              {t(`d.unit.${u}`)}
            </option>
          ))}
        </select>
      </label>
      {o.carParkIds.length > 1
        ? parks
            .filter((c) => o.carParkIds.includes(c.id))
            .map((c) => (
              <label key={c.id} className="dk-field">
                <span className="pd-k">{t('d.offers.priceAt', { name: c.name })}</span>
                <input
                  className="dk-input dk-num"
                  type="number"
                  min={0}
                  value={p.byCarPark?.[c.id] ?? ''}
                  placeholder={String(p.chf)}
                  onChange={(e) => {
                    const by = { ...(p.byCarPark ?? {}) };
                    if (e.target.value === '') delete by[c.id];
                    else by[c.id] = Number(e.target.value);
                    set({ price: { ...p, byCarPark: by } });
                  }}
                />
              </label>
            ))
        : null}
    </div>
  );
}
