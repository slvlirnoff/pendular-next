import { currentRound } from '../lib/roundPick.js';
import { useEffect, useMemo, useState } from 'react';
import type { Condition, DocumentKind, Lang, Offer, OfferCalendar, OfferCategory, OfferType, PersonalField, PriceUnit, ProcessKind, ProofItem, QuotaByCondition, RuleField, SpacePool } from '@pareto/parking';
import { poolPurposeOf, RULE_FIELDS, IN_PLACE_FIELDS, TEXT_FIELDS, fmtChf, formatToday, inPlaceOnly, offerChanges, oneSiteOffer, offerFlow } from '@pareto/parking';
import type { EligibilityCount, OfferVersionInfo, OffersView, RoundSummary } from '@pareto/parking/contract';
import { categoryOf, isSubsidyType, REQUEST_TYPES, slugOf, textProblems, TYPES_OF_CATEGORY, withKindDefaults } from '@pareto/parking/contract';
import { RequestTypeEditor } from './RequestTypes.js';
import { SettingsLock } from '../components/SettingsLock.js';
import { useConfirm } from '../components/ReasonPrompt.js';
import { CardHead, FormActions, href, LANGS, Notice, Panel, ScreenHead, Show, StickyActions, Tabs, useApi, useI18n, useRoute, DateField as DateInput } from '@pareto/parking-ui';
import './parking.css';
import { RulesBuilder } from '../components/RulesBuilder.js';
import { useAction, useCompany, useReadOnly, useRuleEnums, useStaff } from '../lib/data.js';
import { fmtDate, fmtNum } from '../lib/format.js';
import { FIELD_META, fieldLabel, opLabel, removeAt, replaceAt, setLocalized } from '../lib/rules.js';
import { DOC_KINDS } from './Inbox.js';
import { Groups, starterPolicy } from './Onboarding.js';
import { FlowDiagram, FlowSettings } from '../components/FlowDiagram.js';
import { useFlowInput } from './Processes.js';

const TYPES: OfferType[] = ['yearlyPermit', 'monthlyPermit', 'temporaryPermit', 'occasional', 'carpool', 'visitor', 'motorbike', 'release', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget'];
const PROCESSES: ProcessKind[] = ['tieredRound', 'instant', 'firstCome', 'deskReview'];
const UNITS: PriceUnit[] = ['month', 'day', 'year', 'oneOff', 'free'];
const PERIODS: OfferCalendar['period'][] = ['calendarYear', 'anniversary', 'month', 'day', 'oneOff'];
const BIKE_ITEMS: ProofItem[] = ['bike', 'ebike', 'cargoBike'];
const DECLARED: PersonalField[] = ['reducedMobility', 'dependants', 'carpoolConfirmed', 'businessCarUse', 'hasPlate'];

/** A5: offers on the left; the one picked in the editor (eligibility rules, exclusivity, price, process, calendar, texts). */

/**
 * JM task 2 (Cyprien 15 Dec 2026): the same screen for each category. Commute "Offers" (Commute group), business and
 * operations "Request types" (Business setup, Operations), at `base`; a request type opens its short editor.
 */
export function Offers({ id, category = 'commute', base = ['offers'], embedded = false }: { id?: string; category?: OfferCategory; base?: string[]; embedded?: boolean }) {
  const { t } = useI18n();
  const commute = category === 'commute';
  const res = useRoute('GET /api/offers', {});
  const readOnly = useReadOnly();
  // Kept above the reload: saving reloads the offers, which mounts the editor again.
  const [saved, setSaved] = useState<{ id: string; text: string } | null>(null);
  return (
    <>
      {embedded ? (
        readOnly ? null : (
          <div className="pd-row">
            <a className="pd-btn pri" href={href(...base, 'new')}>
              {t('d.rt.new')}
            </a>
          </div>
        )
      ) : (
      <header style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <ScreenHead id="A5" title={t(commute ? 'd.offers.title' : 'd.rt.title')} />
        {readOnly ? null : (
          <a className="pd-btn pri" href={href(...base, 'new')}>
            {t(commute ? 'd.offers.new' : 'd.rt.new')}
          </a>
        )}
      </header>
      )}
      {/* R2 (run 5 A-09): offers are settings; frozen, each change says why. */}
      <SettingsLock writersOnly />
      {commute ? (
      <Tabs
        label={t('d.offers.title')}
        value={id === 'groups' ? 'groups' : 'offers'}
        items={[
          { id: 'offers', label: t('d.offers.tab.offers'), href: href(...base) },
          { id: 'groups', label: t('d.offers.tab.groups'), href: href(...base, 'groups') },
        ]}
      />
      ) : null}
      {commute && id === 'groups' ? <GroupsTab /> : <Show res={res}>
        {(v) => {
          const mine = v.offers.filter((o) => categoryOf(o) === category);
          const current = id === 'new' ? null : (mine.find((o) => o.id === id) ?? mine[0] ?? null);
          // A request type (work day, new place, taxi, other request) has its short form; spaces and subsidies the full one.
          const short = current ? REQUEST_TYPES.includes(current.type) : !commute;
          return (
            <div className="dk-split">
              <OfferList offers={mine} base={base} current={id === 'new' ? 'new' : (current?.id ?? null)} newLabel={t(commute ? 'd.offers.new' : 'd.rt.new')} />
              {short ? (
                <RequestTypeEditor key={`${current?.id ?? 'new'}@${current?.version ?? 1}`} offer={current} category={category} base={base} readOnly={readOnly} />
              ) : (
                <OfferEditor key={`${current?.id ?? 'new'}@${current?.version ?? 1}`} v={v} offer={current} base={base} types={TYPES.filter((x) => TYPES_OF_CATEGORY[category].includes(x))} readOnly={readOnly} justSaved={current && saved?.id === current.id ? saved.text : null} onSaved={(id, text) => setSaved(id ? { id, text: text ?? '' } : null)} />
              )}
            </div>
          );
        }}
      </Show>}
    </>
  );
}

/** Offers › Exclusivity groups (moved from Company setup). */
function GroupsTab() {
  const { l } = useI18n();
  const [saved, setSaved] = useState(false);
  const res = useRoute('GET /api/offers', {});
  const company = useRoute('GET /api/company', {});
  return (
    <Show res={res}>
      {(v) => <Show res={company}>{(c) => <Groups key={JSON.stringify(v.exclusivityGroups)} groups={v.exclusivityGroups} offers={v.offers.map((o) => ({ id: o.id, name: l(o.name) }))} langs={c.company.languages} saved={saved} onSaved={setSaved} />}</Show>}
    </Show>
  );
}

/** Boolean rule fields a quota rule can test (holdings, personal and HR yes/no fields). */
const QUOTA_FIELDS = (Object.keys(FIELD_META) as RuleField[]).filter((f) => FIELD_META[f].kind === 'bool' && RULE_FIELDS[f] !== 'access');

/**
 * Cyprien 10 Dec: other monthly quotas for people who match a condition (PT subsidy holders 4 days,
 * carpool passengers 6 days); the first rule a person matches wins.
 */
function QuotaRules({ quota, onChange }: { quota: Offer['quota']; onChange(q: Offer['quota']): void }) {
  const { t, lang } = useI18n();
  const rules = quota?.byCondition ?? [];
  const put = (next: QuotaByCondition[]) => onChange(next.length ? { ...quota, byCondition: next } : dropKey(quota, 'byCondition'));
  return (
    <fieldset className="dk-fieldset" style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
      <legend className="pd-k">{t('d.quota.rules')}</legend>
      {rules.map((r, i) => {
        const rule = 'field' in r.when ? r.when : null;
        return (
          <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="dk-num-badge">{i + 1}</span>
            <select className="pd-select" aria-label={t('d.quota.who')} value={rule?.field ?? ''} onChange={(e) => put(replaceAt(rules, i, { ...r, when: { field: e.target.value as RuleField, op: rule?.op === 'isFalse' ? 'isFalse' : 'isTrue' } }))}>
              {rule ? null : <option value="">{t('d.quota.custom')}</option>}
              {QUOTA_FIELDS.map((f) => (
                <option key={f} value={f}>
                  {fieldLabel(f, lang)}
                </option>
              ))}
            </select>
            <select className="pd-select" aria-label={t('d.quota.who')} disabled={!rule} value={rule?.op === 'isFalse' ? 'isFalse' : 'isTrue'} onChange={(e) => rule && put(replaceAt(rules, i, { ...r, when: { ...rule, op: e.target.value as 'isTrue' | 'isFalse' } }))}>
              <option value="isTrue">{opLabel('isTrue', lang)}</option>
              <option value="isFalse">{opLabel('isFalse', lang)}</option>
            </select>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input className="dk-input dk-num" type="number" min={0} value={r.perMonth} onChange={(e) => put(replaceAt(rules, i, { ...r, perMonth: Number(e.target.value) || 0 }))} />
              <span className="pd-k">{t('d.quota.daysMonth')}</span>
            </label>
            <button type="button" className="pd-linkbtn" onClick={() => put(removeAt(rules, i))}>
              {t('d.onb.remove')}
            </button>
          </div>
        );
      })}
      <button type="button" className="pd-btn pd-btn-s" style={{ alignSelf: 'flex-start' }} onClick={() => put([...rules, { when: { field: 'holdsPtSubsidy', op: 'isTrue' }, perMonth: quota?.perMonth ?? 4 }])}>
        {t('d.quota.add')}
      </button>
      <span className="pd-k">{t('d.quota.note')}</span>
    </fieldset>
  );
}

function OfferList({ offers, base, current, newLabel }: { offers: Offer[]; base: string[]; current: string | null; newLabel: string }) {
  const { t, l } = useI18n();
  return (
    <nav className="pd-card" style={{ flex: '0 1 260px', padding: 6, display: 'flex', flexDirection: 'column', gap: 2, alignSelf: 'flex-start' }} aria-label={t('d.offers.title')}>
      {offers.map((o) => (
        <a key={o.id} href={href(...base, o.id)} className="dk-list-item" aria-current={o.id === current ? 'page' : undefined}>
          <span style={{ fontWeight: 600, color: 'var(--text)' }}>
            {l(o.name)} {o.active ? null : <span className="pd-k">({t('d.offers.inactive')})</span>}
          </span>
          <span className="pd-k">{t(`d.process.${o.process}`)}</span>
        </a>
      ))}
      {current === 'new' ? (
        <span className="dk-list-item" aria-current="page">
          <span style={{ fontWeight: 600 }}>{newLabel}</span>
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
    active: true, // U9: a new offer is open; the desk closes it on purpose.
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

function OfferEditor({ v, offer, base, types, readOnly, justSaved, onSaved }: { v: OffersView; offer: Offer | null; base: string[]; types: OfferType[]; readOnly: boolean; justSaved: string | null; onSaved(id: string | null, text?: string): void }) {
  const { t, l, lang } = useI18n();
  const company = useCompany();
  const { departments } = useStaff();
  const enums = useRuleEnums(company, departments);
  const { run, busy, error } = useAction();
  // A new offer covers the company's sites; the company may load after the first render (it fell
  // back to the demo's lausanne-hq before, so a new company's first offer failed with "Site not found").
  const [o, setO] = useState<Omit<Offer, 'id'> & { id?: string }>(() => {
    if (offer) {
      try {
        const d = localStorage.getItem(`pd-offer-draft:${offer.id}:${offer.version ?? 1}`);
        if (d) return JSON.parse(d) as Offer;
      } catch {
        /* no draft */
      }
      return offer;
    }
    return blankOffer(company?.sites.map((s) => s.id) ?? []);
  });
  const siteKey = company?.sites.map((s) => s.id).join(',') ?? '';
  // B2 (Y15): a new offer starts with its kind's defaults (car parks of its sites with a pool for it).
  const kindCtx = { carParks: company?.carParks ?? [], pools: company?.pools ?? [] };
  useEffect(() => {
    if (!offer && siteKey) setO((x) => (x.id || x.siteIds.length ? x : withKindDefaults({ ...x, siteIds: siteKey.split(',') }, x.type, kindCtx)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offer, siteKey]);
  const [saved, setSavedLocal] = useState<string | null>(justSaved);
  const setSaved = (x: string | null, id?: string) => {
    setSavedLocal(x);
    onSaved(x !== null ? (id ?? null) : null, x ?? undefined);
  };
  // T7: the offer's versions; new terms on an offer with requests ask for a date first.
  const versions = offer ? (v.versions ?? []).filter((x) => x.offerId === offer.id) : [];
  const usage = { r: versions.reduce((a, x) => a + x.requests, 0), h: versions.reduce((a, x) => a + x.grants + (x.days ?? 0), 0), permits: versions.reduce((a, x) => a + x.grants, 0), now: versions.reduce((a, x) => a + (x.holdersNow ?? 0), 0), days: versions.reduce((a, x) => a + (x.days ?? 0), 0) };
  const waiting = versions.find((x) => x.status === 'scheduled');
  const [asking, setAsking] = useState<string | null>(null);
  const changes = offer ? offerChanges(offer, o as Offer) : [];
  const [textLang, setTextLang] = useState<Lang>(lang);
  const count = useEligibility(o.eligibility, o.siteIds);
  const set = (patch: Partial<Offer>) => {
    setO((x) => ({ ...x, ...patch }));
    setSaved(null);
    setAsking(null);
  };
  const group = v.exclusivityGroups.find((g) => g.id === o.exclusivityGroupId);
  const parks = company?.carParks.filter((c) => o.siteIds.includes(c.siteId)) ?? [];
  const oneSite = oneSiteOffer(o);
  // U9: a subsidy or budget offer needs its amount before it can be saved.
  const amountMissing = (o.type === 'ptSubsidy' || o.type === 'bikeSubsidy' || o.type === 'mobilityBudget') && !(o.subsidy?.fixedChf || o.subsidy?.pct || o.subsidy?.capChf);
  // B2 (Y15, R5): a yearly-round offer with two sites is stopped here, not by a 400 on save.
  const twoSites = oneSite && o.siteIds.length > 1;
  const subsidy = isSubsidyType(o.type);
  // B2: the id a new or unused offer gets from its name.
  const unused = !offer || (usage.r === 0 && usage.h === 0 && versions.length <= 1);
  const typed = o.name.en || o.name.fr;
  const idNow = offer && !unused ? offer.id : typed ? slugOf(typed, 'offer') : '';
  const copied = textProblems(o, (company?.company.languages ?? []) as Lang[]).filter((p) => p.kind === 'copied' && p.field === 'name');
  const save = async () => {
    const { id, ...body } = o;
    if (amountMissing || twoSites) return;
    if (id && usage.r > 0 && !inPlaceOnly(changes)) {
      // U8: the first day of the new version has no default; the desk picks it.
      setAsking('');
      return;
    }
    const textOnly = !!id && usage.r > 0 && changes.some((c) => TEXT_FIELDS.includes(c));
    const r = id ? await run('PUT /api/offers/:id', { params: { id }, body: { ...body, id } as Offer }) : await run('POST /api/offers', { body });
    if (r) {
      setSaved(textOnly ? t('d.ver.textSaved', { n: r.version ?? 1 }) : t('d.saved'), r.id);
      // B2: a new offer, or an unused one renamed (its id follows the name), opens at its id.
      if (!id || r.id !== id) location.hash = href(...base, r.id);
    }
  };
  // U8 (Q1): a price change may also apply to current holders, from a date (they are told).
  const confirm = useConfirm();
  const [holders, setHolders] = useState(false);
  const [holdersFrom, setHoldersFrom] = useState('');
  const priceChanged = changes.includes('price');
  const permit = o.type === 'yearlyPermit' || o.type === 'monthlyPermit' || o.type === 'temporaryPermit';
  const saveVersion = async (validFrom: string) => {
    const { id, ...body } = o;
    if (!id) return;
    // R2 (run 5 A-09): saving again replaces the version still waiting for its date: say so first.
    if (waiting && !(await confirm({ title: t('d.ver.replaceConfirm', { n: waiting.version, date: fmtDate(waiting.validFrom, lang) }), go: t('d.onb.save') }))) return;
    const r = await run('POST /api/offers/:id/versions', { params: { id }, body: { ...body, validFrom, ...(holders && priceChanged && permit && holdersFrom ? { holders: { from: holdersFrom } } : {}) } });
    if (r) {
      setAsking(null);
      // A version waiting for its date: the editor shows the version in force again.
      if (validFrom > formatToday() && offer) setO(offer);
      setSaved(validFrom <= formatToday() ? t('d.ver.savedNow', { n: r.version ?? 2 }) : t('d.ver.savedLater', { n: r.version ?? 2, date: fmtDate(validFrom, lang) }), id);
    }
  };
  const toggle = <T,>(xs: T[], x: T, on: boolean): T[] => (on ? [...xs, x] : xs.filter((y) => y !== x));

  // Layout round 2 (M2, option A, Cyprien 11 Dec): an existing offer reads as four blocks; Change opens the
  // block in a side panel; changes collect in one draft ("Version N in preparation", kept in this browser)
  // until Save or "Put in force…". A new offer keeps the full form.
  const draftKey = offer ? `pd-offer-draft:${offer.id}:${offer.version ?? 1}` : null;
  useEffect(() => {
    if (!draftKey) return;
    try {
      if (changes.length) localStorage.setItem(draftKey, JSON.stringify(o));
      else localStorage.removeItem(draftKey);
    } catch {
      /* private mode: the draft lives until the page closes */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o]);
  const [block, setBlock] = useState<{ k: 'general' | 'elig' | 'price' | 'texts'; before: typeof o } | null>(null);
  const versioned = !!offer && usage.r > 0 && !inPlaceOnly(changes);
  const nextV = waiting?.version ?? (offer?.version ?? 1) + 1;
  const activeBox = (
    <label className="pd-row pd-check">
      <input type="checkbox" checked={o.active} onChange={(e) => set({ active: e.target.checked })} />
      {t('d.offers.active')}
    </label>
  );
  const blockGeneral = (
    <>
      {activeBox}
          {/* U8: who can ask, for what, and who decides, in one sentence. */}
      <p className="dk-offer-line" data-testid="offer-line">
        {offerLine(o, count, company?.sites ?? [], group ? l(group.name) : null, parks, t, lang)}
      </p>
      <div className="dk-grid2">
        <label className="dk-field">
          <span className="pd-k">{t('d.offers.type')}</span>
          <select className="pd-select" value={o.type} onChange={(e) => set(withKindDefaults(o, e.target.value as OfferType, kindCtx))}>
            {(types.includes(o.type) ? types : [o.type, ...types]).map((x) => (
              <option key={x} value={x}>
                {t(`d.offerType.${x}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.offers.process')}</span>
          {/* G14 (process flows): carpool permits are granted when a passenger confirms; the process is fixed. */}
          <select className="pd-select" value={o.process} disabled={o.type === 'carpool'} onChange={(e) => set({ process: e.target.value as ProcessKind })}>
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
                {oneSite ? (
                  // Sites (10 Dec): a yearly-round offer is for one site, with that site's car parks only.
                  <input type="radio" name="offer-site" checked={o.siteIds.includes(s.id)} onChange={() => set({ siteIds: [s.id], carParkIds: o.carParkIds.filter((id) => company?.carParks.find((c) => c.id === id)?.siteId === s.id) })} />
                ) : (
                  <input type="checkbox" checked={o.siteIds.includes(s.id)} onChange={(e) => set({ siteIds: toggle(o.siteIds, s.id, e.target.checked), ...(e.target.checked ? {} : { carParkIds: o.carParkIds.filter((id) => company?.carParks.find((c) => c.id === id)?.siteId !== s.id) }) })} />
                )}
                {s.name}
              </label>
            ))}
          </span>
          {twoSites ? <span className="pd-error">{t('d.b2.offer.twoSites')}</span> : oneSite ? <span className="pd-k">{t('d.offers.oneSite')}</span> : null}
        </div>
        {subsidy ? null : <div className="dk-field">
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
        </div>}
        <span className="pd-k" style={{ gridColumn: '1 / -1' }} data-testid="offer-id">
          {t('d.b2.offer.kindHint')}
        </span>
        <div className="dk-field" style={{ gridColumn: '1 / -1' }}>
          <span className="pd-k">{t('d.offers.exclusivity')}</span>
          <span style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <select className="pd-select" aria-label={t('d.offers.exclusivity')} value={o.exclusivityGroupId ?? ''} onChange={(e) => setO((x) => { const { exclusivityGroupId: _g, ...rest } = x; return e.target.value ? { ...rest, exclusivityGroupId: e.target.value } : rest; })}>
              <option value="">{t('d.offers.noGroup')}</option>
              {v.exclusivityGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {l(g.name)}
                </option>
              ))}
            </select>
            {group ? (
              <span className="pd-k" style={{ flex: '1 1 260px' }}>
                {t(group.rule === 'oneOf' ? 'd.offers.oneOf' : 'd.offers.notSameMonth', { name: l(group.name), offers: group.offerIds.map((x) => l(v.offers.find((y) => y.id === x)?.name) || x).join(', ') })}
                {group.exception ? ` ${l(group.exception)}` : ''}
              </span>
            ) : null}
          </span>
          {o.process === 'tieredRound' ? <RoundLink policyId={o.roundPolicyId} /> : null}
        </div>
        {o.process === 'tieredRound' ? <PolicyField o={o} set={set} sites={company?.sites.filter((s) => o.siteIds.includes(s.id)) ?? []} pools={(company?.pools ?? []).filter((p) => o.carParkIds.includes(p.carParkId))} /> : null}
      </div>
    </>
  );
  const blockElig = (
    <>
      <span className="pd-k" aria-live="polite">
        {count ? t('d.offers.count', { n: fmtNum(count.employees, lang), e: fmtNum(count.eligible, lang) }) : ''}
      </span>
          <RulesBuilder value={o.eligibility} onChange={(c) => set({ eligibility: c })} counts={count?.perRule} enums={enums} readOnly={readOnly} label={t('d.offers.eligibility')} />
      {/* No saved rule: one line instead of a card saying so. */}
      {v.savedRules.length === 0 ? <span className="pd-k">{t('d.b4.offer.noSaved')}</span> : null}
      <div className="dk-note" id="saved-rules" style={{ display: v.savedRules.length ? 'flex' : 'none', flexDirection: 'column', gap: 6 }}>
        <b>{t('d.offers.savedRules', { n: v.savedRules.length })}</b>
        <span className="pd-k">{t('d.offers.savedRulesHint')}</span>
        {v.savedRules.map((r) => (
          <span key={r.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span>{l(r.name)}</span>
            {r.finderId ? <span className="pd-pill" style={{ background: 'var(--accent-tint)', color: 'var(--accent-dark)' }}>{t('d.offers.fromFinder')}</span> : null}
            {readOnly ? null : (
              <button
                type="button"
                className="pd-btn pd-btn-s"
                onClick={() => set({ eligibility: o.eligibility ? { all: ['all' in o.eligibility ? o.eligibility.all : [o.eligibility], [r.condition]].flat() } : r.condition })}
              >
                {t('d.offers.addRule')}
              </button>
            )}
          </span>
        ))}
      </div>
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
    </>
  );
  const blockPrice = (
    <>
            <PriceFields o={o} set={set} parks={parks} />
      <div className="dk-grid4">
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
        {/* B6 (Y3, Q4): a temporary permit (medical): the person picks From and Until, at most this many days. */}
        {(o.type === 'monthlyPermit' || o.maxStayDays) && o.process !== 'tieredRound' ? (
          <label className="dk-field">
            <span className="pd-k">{t('d.b6.maxStay')}</span>
            <input className="dk-input dk-num" type="number" min={1} max={730} value={o.maxStayDays ?? ''} onChange={(e) => set(e.target.value && Number(e.target.value) > 0 ? { maxStayDays: Math.round(Number(e.target.value)) } : { maxStayDays: undefined })} />
            <small className="pd-k">{t('d.b6.maxStayHelp')}</small>
          </label>
        ) : null}
        {o.process === 'tieredRound' && (o.type === 'yearlyPermit' || o.type === 'monthlyPermit') ? (
          <>
            <DateField label={t('d.offers.opens')} value={o.calendar.opensOn} onChange={(x) => set({ calendar: withOpt(o.calendar, 'opensOn', x) })} />
            <DateField label={t('d.offers.closes')} value={o.calendar.closesOn} onChange={(x) => set({ calendar: withOpt(o.calendar, 'closesOn', x) })} />
            <DateField label={t('d.offers.runs')} value={o.calendar.runsOn} onChange={(x) => set({ calendar: withOpt(o.calendar, 'runsOn', x) })} />
          </>
        ) : null}
        {o.process === 'tieredRound' && o.type === 'occasional' ? (
          // 10 Dec: the round time is the daily policy's (set with its tiers).
          <p className="pd-k dk-field">
            <a href={href('rounds', 'policies')}>{t('d.offers.runsAtConfig', { time: o.calendar.runsAt ?? '' })}</a>
          </p>
        ) : null}
        {subsidy ? null : <>
        <label className="dk-field">
          <span className="pd-k">{t('d.offers.quotaMonth')}</span>
          <input className="dk-input dk-num" type="number" min={0} value={o.quota?.perMonth ?? ''} onChange={(e) => set({ quota: e.target.value ? { ...o.quota, perMonth: Number(e.target.value) } : dropKey(o.quota, 'perMonth') })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.offers.quotaYear')}</span>
          <input className="dk-input dk-num" type="number" min={0} value={o.quota?.perYear ?? ''} onChange={(e) => set({ quota: e.target.value ? { ...o.quota, perYear: Number(e.target.value) } : dropKey(o.quota, 'perYear') })} />
        </label>
        </>}
      </div>
      {o.type === 'occasional' || o.quota?.byCondition?.length ? <QuotaRules quota={o.quota} onChange={(quota) => set({ quota })} /> : null}
      {o.type === 'release' ? (
        // Cyprien 10 Dec: how releasing works sits on the release offer (was a company setting).
        <fieldset className="dk-fieldset" style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
          <legend className="pd-k">{t('d.onb.slotRelease')}</legend>
          <label>
            <input type="checkbox" checked={o.releaseRules?.partial ?? true} onChange={(e) => set({ releaseRules: { partial: e.target.checked, splitOnRebook: o.releaseRules?.splitOnRebook ?? true } })} /> {t('d.onb.slotPartial')}
          </label>
          <label>
            <input type="checkbox" checked={o.releaseRules?.splitOnRebook ?? true} onChange={(e) => set({ releaseRules: { partial: o.releaseRules?.partial ?? true, splitOnRebook: e.target.checked } })} /> {t('d.onb.slotSplit')}
          </label>
        </fieldset>
      ) : null}
    </>
  );
  const blockTexts = (
    <>
            <span className="pd-seg" role="group" aria-label={t('c.lang')}>
              {LANGS.map((x) => (
                <button key={x} type="button" aria-pressed={x === textLang} onClick={() => setTextLang(x)}>
                  {x.toUpperCase()}
                  {o.name[x] ? '' : ' ·'}
                  {copied.some((p) => p.lang === x) ? ` (${t('d.b2.offer.copied', { lang: copied.find((p) => p.lang === x)!.from!.toUpperCase() })})` : ''}
                </button>
              ))}
            </span>
          <label className="dk-field">
        <span className="pd-k">{t('d.offers.name', { lang: textLang.toUpperCase() })}</span>
        <input className="dk-input" required={textLang === 'fr'} value={o.name[textLang] ?? ''} placeholder={textLang === 'fr' ? '' : o.name.fr} onChange={(e) => set({ name: setLocalized(o.name, textLang, e.target.value) })} />
      </label>
      <label className="dk-field">
        <span className="pd-k">{t('d.offers.description', { lang: textLang.toUpperCase() })}</span>
        <textarea className="dk-input" rows={3} value={o.description[textLang] ?? ''} placeholder={textLang === 'fr' ? '' : o.description.fr} onChange={(e) => set({ description: setLocalized(o.description, textLang, e.target.value) })} />
      </label>
      <span className="pd-k">{t('d.offers.frFallback')}</span>
    </>
  );
  const BLOCKS = { general: [t('d.of.general'), blockGeneral], elig: [t('d.offers.eligibility'), blockElig], price: [t('d.offers.priceCal'), blockPrice], texts: [t('d.offers.texts'), blockTexts] } as const;
  const open = (k: keyof typeof BLOCKS) => setBlock({ k, before: o });
  const changeBtn = (k: keyof typeof BLOCKS) =>
    readOnly ? null : (
      <button type="button" className="pd-btn pd-btn-s" onClick={() => open(k)} data-testid={`offer-change-${k}`}>
        {t('d.lay.change')}
      </button>
    );
  const marked = (fields: string[]) => (changes.some((c) => fields.includes(c)) ? <span className="pd-pill dk-pill-draft">{versioned ? t('d.of.inV', { n: nextV }) : t('d.of.unsavedPill')}</span> : null);
  const siteNames = (company?.sites ?? []).filter((x) => o.siteIds.includes(x.id)).map((x) => x.name).join(', ') || '–';
  const parkNames = parks.filter((c) => o.carParkIds.includes(c.id)).map((c) => c.name).join(', ') || '–';
  const quotaText = [o.quota?.perMonth ? t('d.of.perMonth', { n: o.quota.perMonth }) : '', o.quota?.perYear ? t('d.of.perYear', { n: o.quota.perYear }) : '', o.quota?.byCondition?.length ? t('d.of.quotaRules', { n: o.quota.byCondition.length }) : ''].filter(Boolean).join(' · ');
  const dates = [o.calendar.opensOn ? `${t('d.offers.opens')} ${fmtDate(o.calendar.opensOn, lang)}` : '', o.calendar.closesOn ? `${t('d.offers.closes')} ${fmtDate(o.calendar.closesOn, lang)}` : '', o.calendar.runsOn ? `${t('d.offers.runs')} ${fmtDate(o.calendar.runsOn, lang)}` : ''].filter(Boolean).join(' · ');
  const missingLangs = LANGS.filter((x) => !o.name[x]);
  if (offer)
    return (
      <form
        className="pd-stack pd-stack-4 dk-offer-read"
        onSubmit={(e) => {
          e.preventDefault();
        }}
      >
        {versions.length ? <Versions versions={versions} /> : null}
        {!readOnly && changes.length ? (
          <Notice
            tone="info"
            testId="offer-draft"
            title={versioned ? t('d.of.v2', { n: nextV }) : t('d.of.unsaved')}
            action={
              <>
                <button
                  type="button"
                  className="pd-btn"
                  onClick={() => {
                    setO(offer);
                    setSaved(null);
                  }}
                >
                  {t('d.of.discard')}
                </button>
                <button type="button" className="pd-btn pri" disabled={busy || amountMissing || twoSites || !o.name.fr} onClick={() => void save()} data-testid="offer-save">
                  {versioned ? t('d.of.putInForce') : t('d.save')}
                </button>
              </>
            }
          >
            {t('d.of.changed', { fields: changes.map((c) => t(`d.ver.f.${c}`)).join(', ') })}
            {versioned ? ` · ${t('d.of.v1Stays', { v: offer.version ?? 1 })}` : ''}
          </Notice>
        ) : saved ? (
          <Notice tone="info">{saved}</Notice>
        ) : null}
        {amountMissing ? <Notice tone="warn">{t('d.b4.offer.needAmount')}</Notice> : null}
        {error ? <p className="pd-error pd-m0">{error}</p> : null}
        <section className="pd-card pd-stack">
          <CardHead title={<span className="pd-row">{l(o.name) || offer.id} <span className="pd-pill">{o.active ? t('d.of.open') : t('d.of.closed')}</span></span>}>{changeBtn('general')}</CardHead>
          <p className="dk-offer-line pd-m0" data-testid="offer-line">
            {offerLine(o, count, company?.sites ?? [], group ? l(group.name) : null, parks, t, lang)}
          </p>
          <dl className="dk-kv">
            <dt>{t('d.offers.type')}</dt>
            <dd>{t(`d.offerType.${o.type}`)} {marked(['type', 'active'])}</dd>
            <dt>{t('d.offers.process')}</dt>
            <dd>{t(`d.process.${o.process}`)} {marked(['process', 'roundPolicyId'])}</dd>
            <dt>{t('d.offers.sites')}</dt>
            <dd>{siteNames} {marked(['siteIds'])}</dd>
            {subsidy ? null : (
              <>
                <dt>{t('d.offers.carParks')}</dt>
                <dd>{parkNames} {marked(['carParkIds'])}</dd>
              </>
            )}
            <dt>{t('d.offers.exclusivity')}</dt>
            <dd>{group ? l(group.name) : t('d.offers.noGroup')} {marked(['exclusivityGroupId'])}</dd>
          </dl>
          {o.process === 'tieredRound' ? <RoundLink policyId={o.roundPolicyId} /> : null}
        </section>
        <section className="pd-card pd-stack">
          <CardHead title={t('d.offers.eligibility')} note={count ? t('d.offers.count', { n: fmtNum(count.employees, lang), e: fmtNum(count.eligible, lang) }) : undefined}>
            {marked(['eligibility', 'declaredFields', 'documents'])}
            {changeBtn('elig')}
          </CardHead>
          <RulesBuilder value={o.eligibility} onChange={() => undefined} counts={count?.perRule} enums={enums} readOnly label={t('d.offers.eligibility')} />
          <dl className="dk-kv">
            <dt>{t('d.offers.declared')}</dt>
            <dd>{o.declaredFields.map((f) => t(`d.declared.${f}`)).join(', ') || '–'}</dd>
            <dt>{t('d.offers.documents')}</dt>
            <dd>{o.documents.map((d) => t(`d.doc.${d}`)).join(', ') || '–'}</dd>
          </dl>
        </section>
        <section className="pd-card pd-stack">
          <CardHead title={t('d.offers.priceCal')}>
            {marked(['price', 'subsidy', 'calendar', 'quota'])}
            {changeBtn('price')}
          </CardHead>
          <dl className="dk-kv">
            <dt>{subsidy ? t('d.of.amount') : t('d.of.price')}</dt>
            <dd>{priceText(o, parks, t) || '–'}</dd>
            <dt>{t('d.offers.period')}</dt>
            <dd>{t(`d.period.${o.calendar.period}`)}{dates ? ` · ${dates}` : ''}</dd>
            {o.maxStayDays ? (
              <>
                <dt>{t('d.b6.maxStay')}</dt>
                <dd>{o.maxStayDays}</dd>
              </>
            ) : null}
            {subsidy ? null : (
              <>
                <dt>{t('d.of.quota')}</dt>
                <dd>{quotaText || '–'}</dd>
              </>
            )}
          </dl>
        </section>
        <section className="pd-card pd-stack">
          <CardHead title={t('d.offers.texts')}>
            {marked(['name', 'description'])}
            {changeBtn('texts')}
          </CardHead>
          <b>{l(o.name)}</b>
          <p className="pd-m0 dk-prewrap">{l(o.description) || '–'}</p>
          {missingLangs.length ? <span className="pd-k">{t('d.of.missingLangs', { list: missingLangs.map((x) => x.toUpperCase()).join(', ') })}</span> : null}
        </section>
        <OfferProcess o={o} offer={offer} changed={changes.length > 0} />
        {block ? (
          <Panel
            title={BLOCKS[block.k][0]}
            sub={l(o.name)}
            onClose={() => (setO(block.before), setBlock(null))}
            testId="offer-block"
            footer={
              <FormActions onCancel={() => (setO(block.before), setBlock(null))} cancelLabel={t('d.p2.cancel')} note={versioned ? t('d.of.goesToV', { n: nextV }) : null}>
                <button type="button" className="pd-btn pri" onClick={() => setBlock(null)} data-testid="offer-block-keep">
                  {versioned ? t('d.of.addToV', { n: nextV }) : t('d.of.keep')}
                </button>
              </FormActions>
            }
          >
            <fieldset className="dk-plain pd-stack">{BLOCKS[block.k][1]}</fieldset>
          </Panel>
        ) : null}
        {asking !== null ? (
          <Panel
            title={t('d.of.putTitle', { n: nextV })}
            sub={l(o.name)}
            onClose={() => setAsking(null)}
            testId="offer-put-in-force"
            footer={
              <FormActions onCancel={() => setAsking(null)} cancelLabel={t('d.p2.cancel')} note={error ? <span className="pd-error">{error}</span> : null}>
                <button type="button" className="pd-btn pri" disabled={busy || !asking || asking < formatToday() || (holders && priceChanged && permit && (!holdersFrom || holdersFrom < asking))} onClick={() => void saveVersion(asking)} data-testid="offer-put-go">
                  {t('d.of.putGo')}
                </button>
              </FormActions>
            }
          >
              {/* Run 5 D-10: a permit offer counts permits and today's holders, not "attributions or days". */}
              <b id="ver-ask">{t(permit && !usage.days ? 'd.r3.ver.needPermits' : 'd.ver.need', { r: usage.r, h: permit && !usage.days ? usage.permits : usage.h, now: usage.now, v: offer.version ?? 1, next: waiting?.version ?? (offer.version ?? 1) + 1, fields: changes.filter((c) => !IN_PLACE_FIELDS.includes(c)).map((c) => t(`d.ver.f.${c}`)).join(', ') })}</b>
              {waiting ? <span className="pd-k">{t('d.ver.replacesWaiting', { n: waiting.version, date: fmtDate(waiting.validFrom, lang) })}</span> : null}
              <label className="dk-field" style={{ maxWidth: 240 }}>
                <span className="pd-k">{t('d.ver.fromLabel')}</span>
                <DateInput className="dk-input" min={formatToday()} value={asking} required onChange={(e) => setAsking(e.target.value)} />
              </label>
              {priceChanged && permit ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input type="checkbox" checked={holders} onChange={(e) => setHolders(e.target.checked)} />
                    {t('d.b4.ver.holders')}
                  </label>
                  {holders ? (
                    <label className="dk-field" style={{ maxWidth: 240, paddingLeft: 22 }}>
                      <span className="pd-k">{t('d.b4.ver.holdersFrom')}</span>
                      <DateInput className="dk-input" min={asking || formatToday()} value={holdersFrom} required onChange={(e) => setHoldersFrom(e.target.value)} />
                    </label>
                  ) : null}
                  <span className="pd-k" style={{ paddingLeft: 22 }}>
                    {holders ? `${t('d.r3.ver.holdersPayMore', { n: usage.now })} ${t('d.b4.ver.holdersTold')}` : t('d.b4.ver.holdersKeep')}
                  </span>
                </div>
              ) : null}
              {/* B8 (Y9, D-10): a disabled save says what is missing. */}
              {!busy && (!asking || asking < formatToday()) ? (
                <span className="pd-error" role="status">{t('d.b8.ver.needFrom')}</span>
              ) : !busy && holders && priceChanged && permit && (!holdersFrom || holdersFrom < asking!) ? (
                <span className="pd-error" role="status">{t('d.b8.ver.needHoldersFrom', { date: fmtDate(asking!, lang) })}</span>
              ) : null}
          </Panel>
        ) : null}
      </form>
    );

  return (
    <form
      style={{ flex: '1 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {offer && versions.length ? <Versions versions={versions} /> : null}
      <fieldset disabled={readOnly} className="dk-plain">
        <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <h2>{l(o.name) || t('d.offers.new')}</h2>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={o.active} onChange={(e) => set({ active: e.target.checked })} />
              {t('d.offers.active')}
            </label>
          </div>
          {/* U8: who can ask, for what, and who decides, in one sentence. */}
          <p className="dk-offer-line" data-testid="offer-line">
            {offerLine(o, count, company?.sites ?? [], group ? l(group.name) : null, parks, t, lang)}
          </p>
          <div className="dk-grid2">
            <label className="dk-field">
              <span className="pd-k">{t('d.offers.type')}</span>
              <select className="pd-select" value={o.type} onChange={(e) => set(withKindDefaults(o, e.target.value as OfferType, kindCtx))}>
                {(types.includes(o.type) ? types : [o.type, ...types]).map((x) => (
                  <option key={x} value={x}>
                    {t(`d.offerType.${x}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="dk-field">
              <span className="pd-k">{t('d.offers.process')}</span>
              {/* G14 (process flows): carpool permits are granted when a passenger confirms; the process is fixed. */}
              <select className="pd-select" value={o.process} disabled={o.type === 'carpool'} onChange={(e) => set({ process: e.target.value as ProcessKind })}>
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
                    {oneSite ? (
                      // Sites (10 Dec): a yearly-round offer is for one site, with that site's car parks only.
                      <input type="radio" name="offer-site" checked={o.siteIds.includes(s.id)} onChange={() => set({ siteIds: [s.id], carParkIds: o.carParkIds.filter((id) => company?.carParks.find((c) => c.id === id)?.siteId === s.id) })} />
                    ) : (
                      <input type="checkbox" checked={o.siteIds.includes(s.id)} onChange={(e) => set({ siteIds: toggle(o.siteIds, s.id, e.target.checked), ...(e.target.checked ? {} : { carParkIds: o.carParkIds.filter((id) => company?.carParks.find((c) => c.id === id)?.siteId !== s.id) }) })} />
                    )}
                    {s.name}
                  </label>
                ))}
              </span>
              {twoSites ? <span className="pd-error">{t('d.b2.offer.twoSites')}</span> : oneSite ? <span className="pd-k">{t('d.offers.oneSite')}</span> : null}
            </div>
            {subsidy ? null : <div className="dk-field">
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
            </div>}
            <span className="pd-k" style={{ gridColumn: '1 / -1' }} data-testid="offer-id">
              {t('d.b2.offer.kindHint')}
            </span>
            <div className="dk-field" style={{ gridColumn: '1 / -1' }}>
              <span className="pd-k">{t('d.offers.exclusivity')}</span>
              <span style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <select className="pd-select" aria-label={t('d.offers.exclusivity')} value={o.exclusivityGroupId ?? ''} onChange={(e) => setO((x) => { const { exclusivityGroupId: _g, ...rest } = x; return e.target.value ? { ...rest, exclusivityGroupId: e.target.value } : rest; })}>
                  <option value="">{t('d.offers.noGroup')}</option>
                  {v.exclusivityGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {l(g.name)}
                    </option>
                  ))}
                </select>
                {group ? (
                  <span className="pd-k" style={{ flex: '1 1 260px' }}>
                    {t(group.rule === 'oneOf' ? 'd.offers.oneOf' : 'd.offers.notSameMonth', { name: l(group.name), offers: group.offerIds.map((x) => l(v.offers.find((y) => y.id === x)?.name) || x).join(', ') })}
                    {group.exception ? ` ${l(group.exception)}` : ''}
                  </span>
                ) : null}
              </span>
              {o.process === 'tieredRound' ? <RoundLink policyId={o.roundPolicyId} /> : null}
            </div>
            {o.process === 'tieredRound' ? <PolicyField o={o} set={set} sites={company?.sites.filter((s) => o.siteIds.includes(s.id)) ?? []} pools={(company?.pools ?? []).filter((p) => o.carParkIds.includes(p.carParkId))} /> : null}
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
          {/* No saved rule: one line instead of a card saying so. */}
          {v.savedRules.length === 0 ? <span className="pd-k">{t('d.b4.offer.noSaved')}</span> : null}
          <div className="dk-note" id="saved-rules" style={{ display: v.savedRules.length ? 'flex' : 'none', flexDirection: 'column', gap: 6 }}>
            <b>{t('d.offers.savedRules', { n: v.savedRules.length })}</b>
            <span className="pd-k">{t('d.offers.savedRulesHint')}</span>
            {v.savedRules.map((r) => (
              <span key={r.id} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span>{l(r.name)}</span>
                {r.finderId ? <span className="pd-pill" style={{ background: 'var(--accent-tint)', color: 'var(--accent-dark)' }}>{t('d.offers.fromFinder')}</span> : null}
                {readOnly ? null : (
                  <button
                    type="button"
                    className="pd-btn pd-btn-s"
                    onClick={() => set({ eligibility: o.eligibility ? { all: ['all' in o.eligibility ? o.eligibility.all : [o.eligibility], [r.condition]].flat() } : r.condition })}
                  >
                    {t('d.offers.addRule')}
                  </button>
                )}
              </span>
            ))}
          </div>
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

        <div>
          <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h2>{t('d.offers.priceCal')}</h2>
            <PriceFields o={o} set={set} parks={parks} />
            <div className="dk-grid4">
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
              {/* B6 (Y3, Q4): a temporary permit (medical): the person picks From and Until, at most this many days. */}
              {(o.type === 'monthlyPermit' || o.maxStayDays) && o.process !== 'tieredRound' ? (
                <label className="dk-field">
                  <span className="pd-k">{t('d.b6.maxStay')}</span>
                  <input className="dk-input dk-num" type="number" min={1} max={730} value={o.maxStayDays ?? ''} onChange={(e) => set(e.target.value && Number(e.target.value) > 0 ? { maxStayDays: Math.round(Number(e.target.value)) } : { maxStayDays: undefined })} />
                  <small className="pd-k">{t('d.b6.maxStayHelp')}</small>
                </label>
              ) : null}
              {o.process === 'tieredRound' && (o.type === 'yearlyPermit' || o.type === 'monthlyPermit') ? (
                <>
                  <DateField label={t('d.offers.opens')} value={o.calendar.opensOn} onChange={(x) => set({ calendar: withOpt(o.calendar, 'opensOn', x) })} />
                  <DateField label={t('d.offers.closes')} value={o.calendar.closesOn} onChange={(x) => set({ calendar: withOpt(o.calendar, 'closesOn', x) })} />
                  <DateField label={t('d.offers.runs')} value={o.calendar.runsOn} onChange={(x) => set({ calendar: withOpt(o.calendar, 'runsOn', x) })} />
                </>
              ) : null}
              {o.process === 'tieredRound' && o.type === 'occasional' ? (
                // 10 Dec: the round time is the daily policy's (set with its tiers).
                <p className="pd-k dk-field">
                  <a href={href('rounds', 'policies')}>{t('d.offers.runsAtConfig', { time: o.calendar.runsAt ?? '' })}</a>
                </p>
              ) : null}
              {subsidy ? null : <>
              <label className="dk-field">
                <span className="pd-k">{t('d.offers.quotaMonth')}</span>
                <input className="dk-input dk-num" type="number" min={0} value={o.quota?.perMonth ?? ''} onChange={(e) => set({ quota: e.target.value ? { ...o.quota, perMonth: Number(e.target.value) } : dropKey(o.quota, 'perMonth') })} />
              </label>
              <label className="dk-field">
                <span className="pd-k">{t('d.offers.quotaYear')}</span>
                <input className="dk-input dk-num" type="number" min={0} value={o.quota?.perYear ?? ''} onChange={(e) => set({ quota: e.target.value ? { ...o.quota, perYear: Number(e.target.value) } : dropKey(o.quota, 'perYear') })} />
              </label>
              </>}
            </div>
            {o.type === 'occasional' || o.quota?.byCondition?.length ? <QuotaRules quota={o.quota} onChange={(quota) => set({ quota })} /> : null}
            {o.type === 'release' ? (
              // Cyprien 10 Dec: how releasing works sits on the release offer (was a company setting).
              <fieldset className="dk-fieldset" style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8 }}>
                <legend className="pd-k">{t('d.onb.slotRelease')}</legend>
                <label>
                  <input type="checkbox" checked={o.releaseRules?.partial ?? true} onChange={(e) => set({ releaseRules: { partial: e.target.checked, splitOnRebook: o.releaseRules?.splitOnRebook ?? true } })} /> {t('d.onb.slotPartial')}
                </label>
                <label>
                  <input type="checkbox" checked={o.releaseRules?.splitOnRebook ?? true} onChange={(e) => set({ releaseRules: { partial: o.releaseRules?.partial ?? true, splitOnRebook: e.target.checked } })} /> {t('d.onb.slotSplit')}
                </label>
              </fieldset>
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
                  {copied.some((p) => p.lang === x) ? ` (${t('d.b2.offer.copied', { lang: copied.find((p) => p.lang === x)!.from!.toUpperCase() })})` : ''}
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
      {/* PF1: the offer's process, drawn from the form as it stands (unsaved changes included). */}
      <OfferProcess o={o} offer={offer} changed={changes.length > 0 || !offer} />
      {error ? <p className="pd-error">{error}</p> : null}
      {readOnly ? (
        <span className="pd-k">{t('d.readOnly')}</span>
      ) : (
        <>
          {/* N4a: Save stays in view (it sat 2.5 screens down). */}
          <StickyActions note={amountMissing ? <span className="pd-error">{t('d.b4.offer.needAmount')}</span> : saved ? <span role="status">{saved}</span> : changes.length || !offer ? t('d.b4.offer.unsaved') : null}>
            <button type="submit" className="pd-btn pri" disabled={busy || !o.name.fr || asking !== null || amountMissing || twoSites}>
              {t('d.save')}
            </button>
          </StickyActions>
        </>
      )}
    </form>
  );
}

/** T7: the offer's versions, newest first: from when, in force or not, what changed, how many requests and running grants. */
function OfferProcess({ o, offer, changed }: { o: Omit<Offer, 'id'> & { id?: string }; offer: Offer | null; changed: boolean }) {
  const { t } = useI18n();
  const draft = useMemo(() => ({ ...o, id: o.id ?? offer?.id ?? 'new', active: true }) as Offer, [o, offer]);
  const input = useFlowInput();
  const flow = useMemo(() => (input && draft.name.fr ? offerFlow(draft, { ...input, offers: input.offers.some((x) => x.id === draft.id) ? input.offers.map((x) => (x.id === draft.id ? draft : x)) : [...input.offers, draft] }) : null), [input, draft]);
  if (!flow) return null;
  return (
    <section className="pd-card pd-stack" id="offer-process">
      <CardHead title={t('d.offers.process')} note={changed ? t('d.offers.processDraft') : undefined} />
      <FlowDiagram flow={flow} />
      <FlowSettings flow={flow} />
    </section>
  );
}

function Versions({ versions }: { versions: OfferVersionInfo[] }) {
  const { t, lang } = useI18n();
  const byVersion = new Map(versions.map((x) => [x.version, x]));
  const waiting = versions.find((x) => x.status === 'scheduled');
  return (
    <section className="pd-card" aria-labelledby="versions" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h2 id="versions">{t('d.ver.title')}</h2>
      <span className="pd-k">{t('d.ver.hint')}</span>
      {waiting ? <div className="dk-note">{t('d.ver.scheduled', { n: waiting.version, date: fmtDate(waiting.validFrom, lang) })}</div> : null}
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {[...versions].reverse().map((x) => {
          const prev = byVersion.get(x.version - 1)?.offer;
          const price = prev?.price && x.offer.price && x.changes.includes('price') && prev.price.chf !== x.offer.price.chf ? t('d.ver.price', { a: fmtChf(prev.price.chf), b: fmtChf(x.offer.price.chf) }) : null;
          const fields = x.changes.map((c) => (c === 'price' && price ? price : t(`d.ver.f.${c}`)));
          const last = x.textFixes?.[x.textFixes.length - 1];
          return (
            <li key={x.id} data-version={x.version} style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '6px 0', borderTop: '1px solid var(--border)' }}>
              <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <b>{t('d.ver.v', { n: x.version })}</b>
                <span className="pd-k">{x.validFrom ? t('d.ver.from', { date: fmtDate(x.validFrom, lang) }) : t('d.ver.sinceStart')}</span>
                <span className="pd-pill" style={x.status === 'current' ? { background: 'var(--accent-tint)', color: 'var(--accent-dark)' } : undefined}>
                  {t(`d.ver.status.${x.status}`)}
                </span>
                <span className="pd-k">{t('d.ver.counts', { r: x.requests, h: x.grants + (x.days ?? 0) })}</span>
              </span>
              {fields.length ? <span>{t('d.ver.changed', { fields: fields.join(', ') })}</span> : null}
              {last ? <span className="pd-k">{t('d.ver.textFixes', { n: x.textFixes!.length, date: fmtDate(last.at, lang) })}</span> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The round that runs this offer's tiers (same policy), as a link; the newest if there are several. */
/**
 * Company configuration review (10 Dec): the tier policy that decides the offer's rounds, and for
 * daily rounds a site's own policy. Changed in place (it decides future rounds, not the offer's terms).
 */
function PolicyField({ o, set, sites, pools }: { o: Omit<Offer, 'id'>; set(p: Partial<Offer>): void; sites: { id: string; name: string }[]; pools: SpacePool[] }) {
  const { t, l } = useI18n();
  const res = useRoute('GET /api/round-policies', {});
  const policies = res.state === 'ok' ? res.data : [];
  const { run, busy, error } = useAction();
  // B2 (Y15, S5a/S6): a tier policy made from the offer, on the offer's own pools, without leaving the form.
  const daily = o.type === 'occasional';
  const makePolicy = async () => {
    const name = t('d.b2.offer.policyName', { offer: l(o.name) || t(`d.offerType.${o.type}`) });
    const base = slugOf(name, 'policy');
    let id = base;
    for (let i = 2; policies.some((p) => p.id === id); i++) id = `${base}-${i}`;
    const own = pools.filter((p) => (daily ? poolPurposeOf(p) !== 'fleet' && poolPurposeOf(p) !== 'visitor' : poolPurposeOf(p) === 'yearly')).map((p) => p.id);
    const p = { ...starterPolicy(id, name, own), kind: daily ? ('daily' as const) : ('yearly' as const) };
    const saved = await run('PUT /api/round-policies/:id', { params: { id }, body: p });
    if (saved) set({ roundPolicyId: saved.id });
  };
  const bySite = o.type === 'occasional' && sites.length > 1;
  const setSite = (site: string, id: string) => {
    const next = { ...(o.roundPolicyBySite ?? {}) };
    if (id) next[site] = id;
    else delete next[site];
    set({ roundPolicyBySite: Object.keys(next).length ? next : undefined });
  };
  const options = (none: string) => [
    <option key="" value="">
      {none}
    </option>,
    ...policies.map((p) => (
      <option key={p.id} value={p.id}>
        {l(p.name)}
      </option>
    )),
  ];
  return (
    <div style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'flex-start' }} data-testid="offer-policy">
      <label className="dk-field">
        <span className="pd-k">{t('d.pol.policy')}</span>
        <select className="pd-select" value={o.roundPolicyId ?? ''} onChange={(e) => set({ roundPolicyId: e.target.value || undefined })}>
          {options(t('d.pol.none'))}
        </select>
      </label>
      {bySite
        ? sites.map((s) => (
            <label key={s.id} className="dk-field">
              <span className="pd-k">{t('d.pol.bySite', { site: s.name })}</span>
              <select className="pd-select" value={o.roundPolicyBySite?.[s.id] ?? ''} onChange={(e) => setSite(s.id, e.target.value)}>
                {options(t('d.pol.sameAsOffer'))}
              </select>
            </label>
          ))
        : null}
      {o.roundPolicyId ? (
        <a className="pd-k" href={href('rounds', 'policies')}>
          {t('d.pol.edit')}
        </a>
      ) : (
        <button type="button" className="pd-btn pd-btn-s" disabled={busy} onClick={() => void makePolicy()}>
          {t('d.b2.offer.newPolicy')}
        </button>
      )}
      {error ? <span className="pd-error">{error}</span> : null}
    </div>
  );
}

function RoundLink({ policyId }: { policyId: string | undefined }) {
  const { t, l } = useI18n();
  const { client } = useApi();
  const [round, setRound] = useState<RoundSummary | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    if (!policyId) {
      setRound(null);
      return;
    }
    (async () => {
      const list = await client.call('GET /api/rounds', {});
      const sorted = [...list].sort((a, b) => b.runsAt.localeCompare(a.runsAt));
      let found: RoundSummary | null = null;
      // Perf H: the list names each round's policy; an older API without it means opening rounds one by one.
      // Y11: the round of the period to come, not the last one made (2028 after 2027 was published).
      if (sorted.every((r) => r.policyId !== undefined)) found = currentRound(sorted, policyId, formatToday());
      else
        for (const r of sorted) {
          const full = await client.call('GET /api/rounds/:id', { params: { id: r.id } });
          if (full.policy.id === policyId) {
            found = r;
            break;
          }
        }
      if (live) setRound(found);
    })().catch(() => live && setRound(null));
    return () => {
      live = false;
    };
  }, [client, policyId]);
  if (round === undefined) return null;
  if (!round)
    return (
      <span className="pd-k">
        {t('d.offers.noRound')} <a href={href('rounds')}>{t('d.nav.rounds')}</a>
      </span>
    );
  return (
    <a href={href('rounds', round.id)} className="pd-btn" style={{ alignSelf: 'flex-start' }}>
      {t('d.offers.editTiers', { round: l(round.name) })}
    </a>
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
      <DateInput className="dk-input" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function PriceFields({ o, set, parks }: { o: Omit<Offer, 'id'>; set(p: Partial<Offer>): void; parks: { id: string; name: string }[] }) {
  const { t } = useI18n();
  const subsidyType = o.type === 'ptSubsidy' || o.type === 'bikeSubsidy' || o.type === 'mobilityBudget';
  if (subsidyType) {
    const s = o.subsidy ?? { per: 'year' as const };
    return (
      <div className="dk-grid4">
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
        {o.type === 'bikeSubsidy' ? (
          // B2 (Y15, S9/R5): a cap per item (bike 300, e-bike 600) and "once in N years".
          <>
            <label className="dk-field">
              <span className="pd-k">{t('d.b2.offer.everyYears')}</span>
              <input className="dk-input dk-num" type="number" min={1} value={s.everyYears ?? ''} onChange={(e) => set({ subsidy: withOpt(s, 'everyYears', e.target.value === '' ? '' : Number(e.target.value)) })} />
            </label>
            {BIKE_ITEMS.map((it) => (
              <label key={it} className="dk-field">
                <span className="pd-k">
                  {t('d.b2.offer.itemCaps')}: {t(`d.b2.offer.item.${it}`)}
                </span>
                <input
                  className="dk-input dk-num"
                  type="number"
                  min={0}
                  value={s.itemCaps?.[it] ?? ''}
                  placeholder={s.capChf ? String(s.capChf) : ''}
                  onChange={(e) => {
                    const caps = { ...(s.itemCaps ?? {}) };
                    if (e.target.value === '') delete caps[it];
                    else caps[it] = Number(e.target.value);
                    set({ subsidy: withOpt(s, 'itemCaps', Object.keys(caps).length ? caps : '') });
                  }}
                />
              </label>
            ))}
          </>
        ) : null}
      </div>
    );
  }
  const p = o.price ?? { unit: 'day' as PriceUnit, chf: 0 };
  const chosen = parks.filter((c) => o.carParkIds.includes(c.id));
  // N4a: with several car parks, one price per car park and no base price beside them (it said
  // the same thing twice). The base price follows the first car park's, for anything that reads it.
  const perPark = chosen.length > 1 && p.unit !== 'free';
  const setAt = (id: string, chf: number | null) => {
    const by = { ...(p.byCarPark ?? {}) };
    if (chf === null) delete by[id];
    else by[id] = chf;
    const first = chosen[0]?.id;
    set({ price: { ...p, byCarPark: by, ...(first && by[first] !== undefined ? { chf: by[first]! } : {}) } });
  };
  return (
    <div className="dk-grid4">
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
      {p.unit === 'free' ? null : perPark ? (
        chosen.map((c) => (
          <label key={c.id} className="dk-field">
            <span className="pd-k">{t('d.offers.priceAt', { name: c.name })}</span>
            <input className="dk-input dk-num" type="number" min={0} required value={p.byCarPark?.[c.id] ?? p.chf} onChange={(e) => setAt(c.id, e.target.value === '' ? null : Number(e.target.value))} />
          </label>
        ))
      ) : (
        <label className="dk-field">
          <span className="pd-k">{t('d.offers.price')}</span>
          <input className="dk-input dk-num" type="number" min={0} value={p.chf} onChange={(e) => set({ price: { ...p, chf: Number(e.target.value) } })} />
        </label>
      )}
    </div>
  );
}

type TFn = (k: string, v?: Record<string, string | number>) => string;

/** U8: "749 of 1'200 employees at Lausanne HQ and Renens can ask for it: Yearly permit, CHF 80 to 110 a month. Round by tiers, desk confirms." */
/** The offer's price or amount in words ("CHF 110 a month", "50 % up to CHF 600 a year"). */
export function priceText(o: Omit<Offer, 'id'>, parks: { id: string; name: string }[], t: TFn): string {
  let price = '';
  if (o.subsidy && (o.type === 'ptSubsidy' || o.type === 'bikeSubsidy' || o.type === 'mobilityBudget')) {
    const per = t(`d.per.${o.subsidy.per}`);
    price = o.subsidy.fixedChf ? t('d.b4.offer.fixed', { chf: fmtChf(o.subsidy.fixedChf), per }) : o.subsidy.pct ? t(o.subsidy.capChf ? 'd.b4.offer.pctCap' : 'd.b4.offer.pct', { pct: o.subsidy.pct, cap: fmtChf(o.subsidy.capChf ?? 0), per }) : o.subsidy.capChf ? t('d.b4.offer.cap', { cap: fmtChf(o.subsidy.capChf), per }) : t('d.b4.offer.noAmount');
  } else if (o.price) {
    const unit = t(`d.unit.${o.price.unit}`);
    const chosen = parks.filter((c) => o.carParkIds.includes(c.id));
    const all = chosen.length > 1 ? chosen.map((c) => o.price!.byCarPark?.[c.id] ?? o.price!.chf) : [o.price.chf];
    const lo = Math.min(...all);
    const hi = Math.max(...all);
    price = o.price.unit === 'free' || hi === 0 ? t('d.unit.free') : lo === hi ? t('d.b4.offer.price', { chf: fmtChf(lo), unit }) : t('d.b4.offer.range', { a: fmtChf(lo), b: fmtChf(hi), unit });
  }
  return price;
}

export function offerLine(
  o: Omit<Offer, 'id'>,
  count: EligibilityCount | null,
  sites: { id: string; name: string }[],
  group: string | null,
  parks: { id: string; name: string }[],
  t: TFn,
  lang: Lang,
): string {
  const at = sites.filter((x) => o.siteIds.includes(x.id)).map((x) => x.name).join(', ') || '–';
  const who = count ? t('d.b4.offer.who', { n: fmtNum(count.eligible, lang), total: fmtNum(count.employees, lang), sites: at }) : t('d.b4.offer.whoSites', { sites: at });
  const price = priceText(o, parks, t);
  const what = [t(`d.offerType.${o.type}`), price].filter(Boolean).join(', ');
  const how = [t(`d.process.${o.process}`), group ? t('d.b4.offer.group', { group }) : ''].filter(Boolean).join(' · ');
  return `${o.active ? '' : `${t('d.b4.offer.closed')} `}${t('d.b4.offer.line', { who, what, how })}`;
}
