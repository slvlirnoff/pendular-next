import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { SettingsLock } from '../components/SettingsLock.js';
import { COMPANY_MODULES, companyConfigOf, modulesOf, policyKindOf, policyUses, type CompanyModules, shiftSlotsOf, slotListProblems, type CompanyConfig, type ExclusivityGroup, type HrFieldKey, type HrFieldMapping, type Lang, type Localized, type RoundPolicy, type Shift, type Site, type SlotType, type Weekday } from '@pareto/parking';
import { HR_FIELD_KEYS, ONBOARDING_STEPS, type CompanySetup, type OnboardingProblem, type OnboardingStepId, type OnboardingView, type SiteInput } from '@pareto/parking/contract';
import { CardHead, DateField, FormActions, href, Notice, Panel, RowMenu, ScreenHead, Segmented, Show, StickyActions, Tabs, trackDemo, useI18n, useRoute, TimeField } from '@pareto/parking-ui';
import './parking.css';
import { AddressSearch } from '../components/AddressSearch.js';
import { PinMap } from '../components/DeskMap.js';
import { TierEditor } from '../components/TierEditor.js';
import { PolicySettings } from '../components/PolicySettings.js';
import { poolNamer, useAction, useReadOnly, useSettingsFrozen, useRouteIf, useRuleEnums, useStaff } from '../lib/data.js';
import { fmtNum } from '../lib/format.js';
import { CONFIG_GROUPS, ConfigValues, configGroupsFor, modulePart, subLabel, TOOL_ONLY_SUBS, valueWords } from './CompanyConfig.js';
import { fmtDate } from '../lib/format.js';

const WEEKDAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const LANGS: Lang[] = ['fr', 'de', 'it', 'en'];
const CANTONS = ['AG', 'AI', 'AR', 'BE', 'BL', 'BS', 'FR', 'GE', 'GL', 'GR', 'JU', 'LU', 'NE', 'NW', 'OW', 'SG', 'SH', 'SO', 'SZ', 'TG', 'TI', 'UR', 'VD', 'VS', 'ZG', 'ZH'];

/** Values the rules step offers as a list instead of free text. */
const ENUMS: Record<string, string[]> = {
  'reducedMobility.source': ['declaredProof', 'hr', 'both'],
  'visitor.billing': ['hostCostCentre', 'free', 'notTracked'],
  tieBreak: ['lottery', 'seniority'],
  'renewalTier.rankedBy': ['seniorityYears', 'lottery'],
  'closureCompensation.kind': ['ptDayPass', 'credit', 'none'],
  'notifications.defaultEmail': ['each', 'digest', 'off'],
  'payroll.layout': ['generic', 'abacus', 'sap', 'swissSalary'],
};
/**
 * Optional values a group shows even when the company has not set them (empty = not set), so each
 * has an editor: carpool crew cap and fixed driver price, a digest time, closure compensation, payroll.
 */
const OPTIONAL: Partial<Record<keyof CompanyConfig, Record<string, unknown>>> = {
  carpool: { crewMax: null, driverPriceChf: null },
  notifications: { defaultEmail: 'each', digestAt: '', deskAnswerWorkingDays: 2 },
  closureCompensation: { kind: 'none', chfPerDay: 0 },
  payroll: { cutOffDay: 20, payDay: 25, layout: 'generic', wageCodes: {} },
};
/** Sub-values a number input shows even when empty (null). */
const NUMBER_SUBS = new Set(['carpool.crewMax', 'carpool.driverPriceChf']);
/** A draft value back to what the configuration stores: empty optional values are dropped. */
function cleanValue(k: keyof CompanyConfig, v: unknown): unknown {
  if (!OPTIONAL[k] || !v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== null && x !== ''));
}
/** Keys a tab edits with its own form (slots, HR) or that are set elsewhere (holidays per site, shared quotas): the value tables leave them out. */
const ELSEWHERE = new Set<keyof CompanyConfig>(['slotTypes', 'release', 'shiftSlotsOpenToAll', 'hrFields', 'reducedMobility', 'holidayCalendar', 'quotaGroups']);

/** Tabs of Company configuration (Cyprien 10 Dec): values only; self-contained objects have their own screens. */
export const CONFIG_TABS = ['general', 'sites', 'calendar', 'eligibility', 'money', 'carpool', 'hr', 'messages', 'values', 'checklist'] as const;
export type ConfigTab = (typeof CONFIG_TABS)[number];

/** Where each setup step is done now: a tab here, or the screen that owns the object. */
export function stepHref(id: OnboardingStepId): string {
  switch (id) {
    case 'company':
      return href('onboarding', 'general');
    case 'rules':
      return href('onboarding', 'calendar');
    case 'sites':
    case 'hr':
      return href('onboarding', id);
    case 'slots':
    case 'carParks':
      return href('setup');
    case 'offers':
      return href('offers');
    case 'tiers':
      return href('rounds', 'policies');
    case 'travel':
      return href('travel-policy');
    case 'users':
      return href('users');
    case 'employees':
      return href('employees');
  }
}

/** Old `#onboarding/<step>` links: a step that became a tab opens it, a step that moved opens its screen. */
const OLD_STEP: Record<string, ConfigTab> = { company: 'general', rules: 'calendar', review: 'checklist' };

/**
 * A12: Company configuration. Company values in tabs, each tab saving what it edits; the setup
 * checklist says what holds and links to the screen that fixes it (sites and car parks, offers,
 * tier policies, travel policy, desk users, staff file each live on their own screen).
 */
export function Onboarding({ step }: { step?: string }) {
  const { t } = useI18n();
  const company = useRoute('GET /api/company', {});
  const moved = step && !(CONFIG_TABS as readonly string[]).includes(step) && !OLD_STEP[step] && (ONBOARDING_STEPS as string[]).includes(step) ? stepHref(step as OnboardingStepId) : null;
  useEffect(() => {
    if (moved) location.replace(moved);
  }, [moved]);
  const frozen = useSettingsFrozen();
  const tab: ConfigTab = (CONFIG_TABS as readonly string[]).includes(step ?? '') ? (step as ConfigTab) : (OLD_STEP[step ?? ''] ?? 'general');
  return (
    <>
      <ScreenHead id="A12" title={t('d.onb.title')} actions={<NewCompany />} />
      <Tabs label={t('d.onb.title')} value={tab} items={configTabsFor(modulesOf(company.state === 'ok' ? company.data.company.config : null)).map((id) => ({ id, label: t(`d.cfg.tab.${id}`), href: href('onboarding', id) }))} />
      <SettingsLock greyed />
      {/* Layout round 2 (M2, option B): frozen settings show greyed; the lock note above says how to open them. */}
      <fieldset className="dk-plain" disabled={frozen}>
        <Show res={company}>{(c) => <ConfigTabBody key={c.company.id} tab={tab} c={c} />}</Show>
      </fieldset>
    </>
  );
}

/** Modules (14 Dec): the tabs with something to set; a tab whose values all serve a switched-off module goes (Carpool without carpooling). */
export function configTabsFor(mods: CompanyModules): ConfigTab[] {
  const groups = new Set(configGroupsFor(mods).map((g) => g.id));
  const groupTab = new Set(CONFIG_GROUPS.map((g) => g.id));
  return CONFIG_TABS.filter((id) => !groupTab.has(id) || groups.has(id));
}

function ConfigTabBody({ tab, c }: { tab: ConfigTab; c: CompanySetup }) {
  const { t } = useI18n();
  switch (tab) {
    case 'general':
      return (
        <>
          <CompanyStep c={c} />
          <ModulesCard c={c} />
          <RulesStep c={c} groups={['general']} />
        </>
      );
    case 'calendar':
      return (
        <>
          <RulesStep c={c} groups={['calendar']} />
          <ClosingDays c={c} />
          <p className="pd-k" style={{ margin: 0 }}>
            <a href={href('onboarding', 'sites')}>{t('d.cfg.holidaysPerSite')}</a>
          </p>
          <p className="pd-k" style={{ margin: 0 }}>
            <a href={href('rounds', 'policies')}>{t('d.cfg.policyValues')}</a>
          </p>
        </>
      );
    case 'sites':
      return <SitesStep c={c} />;
    case 'hr':
      return <HrStep c={c} />;
    case 'values':
      return <ConfigValues c={c} />;
    case 'checklist':
      return <Checklist />;
    default:
      return <RulesStep c={c} groups={[tab]} />;
  }
}

/** The company's own closing days (bridge days, end of year), on top of each site's public holidays. */
function ClosingDays({ c }: { c: CompanySetup }) {
  const { t, lang } = useI18n();
  const ro = useReadOnly();
  const h = companyConfigOf(c.company).holidayCalendar;
  const [days, setDays] = useState<string[]>(h.closingDays ?? []);
  const [pick, setPick] = useState('');
  const [saved, setSaved] = useState(false);
  const { run, busy, error } = useAction();
  const save = async (next: string[]) => {
    setDays(next);
    setSaved(!!(await run('PUT /api/company/config', { body: { holidayCalendar: { ...h, closingDays: next } } as CompanyConfig })));
  };
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} aria-labelledby="closing-h">
      <h3 id="closing-h" style={{ margin: 0 }}>
        {t('d.cfg.f.closingDays')}
      </h3>
      {days.length ? (
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {days.map((d) => (
            <li key={d}>
              {fmtDate(d, lang)}{' '}
              {ro ? null : (
                <button type="button" className="pd-linkbtn" disabled={busy} onClick={() => save(days.filter((x) => x !== d))}>
                  {t('d.onb.remove')}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <span className="pd-k">{t('d.cfg.closingNone')}</span>
      )}
      {ro ? null : (
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <DateField className="dk-input" value={pick} onChange={(e) => setPick(e.target.value)} aria-label={t('d.cfg.f.closingDays')} />
          <button type="button" className="pd-btn" disabled={busy || !pick || days.includes(pick)} onClick={() => save([...days, pick].sort()).then(() => setPick(''))}>
            {t('d.cfg.closingAdd')}
          </button>
          <SaveLine busy={busy} error={error} saved={saved} />
        </div>
      )}
    </section>
  );
}

/** Setup checklist: each step's state and problems, linked to where it is fixed; no editors here. */
function Checklist() {
  const res = useRoute('GET /api/onboarding', {});
  return (
    <Show res={res}>
      {(v) => (
        <div className="dk-split" style={{ alignItems: 'flex-start' }}>
          <StepList v={v} />
          <div style={{ flex: '3 1 560px', minWidth: 0 }}>
            <Review v={v} />
          </div>
        </div>
      )}
    </Show>
  );
}

/** Demo only: empty the company to run the wizard from the start (Reset in the shell brings the demo back). */
function NewCompany() {
  const { t, lang } = useI18n();
  const readOnly = useReadOnly();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const { run, busy, error } = useAction();
  if (readOnly) return null;
  if (!open)
    return (
      <button type="button" className="pd-btn" onClick={() => setOpen(true)}>
        {t('d.onb.blank')}
      </button>
    );
  return (
    <form
      className="pd-card"
      style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', maxWidth: 520 }}
      onSubmit={async (e) => {
        e.preventDefault();
        // B2 (Y15, R1): the new company speaks the desk's language; it opens on the setup checklist.
        if (await run('POST /api/demo/blank', { body: { name, lang } })) {
          trackDemo('blank_company');
          setOpen(false);
          location.hash = href('onboarding', 'checklist');
        }
      }}
    >
      <label className="dk-field" style={{ flex: '1 1 200px' }}>
        <span className="pd-k">{t('d.onb.blankName')}</span>
        <input className="dk-input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <button type="submit" className="pd-btn pri" disabled={busy || !name.trim()}>
        {t('d.onb.blankGo')}
      </button>
      <button type="button" className="pd-linkbtn" onClick={() => setOpen(false)}>
        {t('d.close')}
      </button>
      <span className="pd-k" style={{ flexBasis: '100%' }}>
        {t('d.onb.blankNote')}
      </span>
      {error ? <span className="pd-error">{error}</span> : null}
    </form>
  );
}

const STATE_CHIP: Record<string, string> = { done: 'pd-pill-ok', check: 'pd-pill-warn', fix: 'pd-pill-bad', todo: '' };

function StepList({ v }: { v: OnboardingView }) {
  const { t } = useI18n();
  return (
    <nav className="pd-card" style={{ flex: '1 1 240px', maxWidth: 360, display: 'flex', flexDirection: 'column', gap: 4 }} aria-label={t('d.onb.steps')}>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        {v.steps.map((s, i) => (
          <li key={s.id}>
            <a href={stepHref(s.id)} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 8px', borderRadius: 6, textDecoration: 'none', color: 'inherit' }}>
              <span className="dk-num-badge">{i + 1}</span>
              <span style={{ flex: 1 }}>
                <b style={{ fontWeight: 500 }}>{t(`d.onb.step.${s.id}`)}</b>
                <span className="pd-k" style={{ display: 'block' }}>
                  {Object.entries(s.counts)
                    .map(([k, n]) => t(`d.onb.count.${k}`, { n }))
                    .join(' · ')}
                </span>
              </span>
              <span className={`pd-pill ${STATE_CHIP[s.state] ?? ''}`}>
                {t(`d.onb.state.${s.state}`)}
              </span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** A problem in the desk's language, from its key and params; the API's English when no key. */
function useProblemText() {
  const { t, lang } = useI18n();
  return (p: OnboardingProblem) => {
    const k = `d.onb.p.${p.key}`;
    // Dates in the params read dd.mm.yyyy, never ISO.
    const params = Object.fromEntries(Object.entries(p.params ?? {}).map(([a, b]) => [a, typeof b === 'string' && /^\d{4}-\d\d-\d\d$/.test(b) ? fmtDate(b, lang) : b]));
    const s = t(k, params);
    return s === k ? p.text : s;
  };
}

function Problems({ list }: { list: OnboardingProblem[] }) {
  const text = useProblemText();
  if (!list.length) return null;
  return (
    <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 2 }}>
      {list.map((p, i) => (
        <li key={i} className={p.level === 'fix' ? 'pd-error' : 'pd-k'}>
          {text(p)}
        </li>
      ))}
    </ul>
  );
}

/** Saved / error line under a form. */
function SaveLine({ busy, error, saved }: { busy: boolean; error: string | null; saved: boolean }) {
  const { t } = useI18n();
  if (error) return <span className="pd-error">{error}</span>;
  if (busy) return <span className="pd-k">{t('d.onb.saving')}</span>;
  return saved ? (
    <span className="pd-k" role="status">
      {t('d.onb.saved')}
    </span>
  ) : null;
}

// --- 1. Company -----------------------------------------------------------------------------

function CompanyStep({ c }: { c: CompanySetup }) {
  const { t, lang } = useI18n();
  const ro = useReadOnly();
  const [name, setName] = useState(c.company.name);
  const [entities, setEntities] = useState(c.company.legalEntities.join('\n'));
  const [month, setMonth] = useState(c.company.fiscalYearStartMonth);
  const [langs, setLangs] = useState<Lang[]>(c.company.languages);
  const [saved, setSaved] = useState(false);
  const { run, busy, error } = useAction();
  return (
    <form
      className="pd-card dk-form"
      style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      onSubmit={async (e) => {
        e.preventDefault();
        setSaved(!!(await run('PUT /api/company', { body: { name, legalEntities: entities.split('\n').map((x) => x.trim()).filter(Boolean), fiscalYearStartMonth: month, languages: langs } })));
      }}
    >
      <label className="dk-field">
        <span className="pd-k">{t('d.onb.companyName')}</span>
        <input className="dk-input" value={name} disabled={ro} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="dk-field">
        <span className="pd-k">{t('d.onb.legalEntities')}</span>
        <textarea className="dk-input" rows={3} value={entities} disabled={ro} onChange={(e) => setEntities(e.target.value)} />
      </label>
      <label className="dk-field" style={{ maxWidth: 240 }}>
        <span className="pd-k">{t('d.onb.fiscalStart')}</span>
        <select className="pd-select" value={month} disabled={ro} onChange={(e) => setMonth(Number(e.target.value))}>
          {Array.from({ length: 12 }, (_, i) => (
            <option key={i} value={i + 1}>
              {/* Y11: months in the desk's language, not the company's first language. */}
              {new Date(Date.UTC(2026, i, 1)).toLocaleString(`${lang}-CH`, { month: 'long', timeZone: 'UTC' })}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="dk-fieldset">
        <legend className="pd-k">{t('d.onb.languages')}</legend>
        {LANGS.map((l) => (
          <label key={l} style={{ marginRight: 12 }}>
            <input type="checkbox" checked={langs.includes(l)} disabled={ro} onChange={(e) => setLangs(e.target.checked ? [...langs, l] : langs.filter((x) => x !== l))} /> {l.toUpperCase()}
          </label>
        ))}
      </fieldset>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button type="submit" className="pd-btn pri" disabled={ro || busy}>
          {t('d.onb.save')}
        </button>
        <SaveLine busy={busy} error={error} saved={saved} />
      </div>
    </form>
  );
}

/** Fleet, travel expense and carpool: each can be switched off for the company (absent = on). */
function ModulesCard({ c }: { c: CompanySetup }) {
  const { t } = useI18n();
  const ro = useReadOnly();
  const [mods, setMods] = useState<CompanyModules>(() => modulesOf(c.company.config));
  useEffect(() => setMods(modulesOf(c.company.config)), [c.company]);
  const [saved, setSaved] = useState(false);
  const { run, busy, error } = useAction();
  // R5 (N-09): switching pool vehicles off says how many bookings are ahead and what happens to them.
  const was = modulesOf(c.company.config);
  const fleetCal = useRouteIf(was.fleet, 'GET /api/fleet/calendar', {});
  const ahead = fleetCal.state === 'ok' ? (fleetCal.data.tiles.bookings.ahead ?? 0) : null;
  return (
    <form
      className="pd-card dk-form"
      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
      aria-labelledby="mod-t"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaved(!!(await run('PUT /api/company/config', { body: { modules: mods } as CompanyConfig })));
      }}
    >
      <h3 id="mod-t" style={{ margin: 0 }}>
        {t('d.mod.title')}
      </h3>
      <p className="pd-k" style={{ margin: 0 }}>
        {t('d.mod.sub')}
      </p>
      {COMPANY_MODULES.map((m) => (
        <label key={m} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={mods[m]} disabled={ro} onChange={(e) => { setSaved(false); setMods({ ...mods, [m]: e.target.checked }); }} data-testid={`module-${m}`} />
          <span>
            <b>{t(`d.mod.${m}`)}</b>
            <span className="pd-k" style={{ display: 'block' }}>
              {t(`d.mod.${m}Help`)}
            </span>
            {m === 'fleet' && was.fleet && !mods.fleet && ahead !== null ? (
              <span role="alert" className="dk-note" style={{ display: 'block', marginTop: 4, borderLeft: '4px solid var(--signal)' }} data-testid="fleet-off-warning">
                {t(ahead ? 'd.r5.fleetOffAhead' : 'd.r5.fleetOffNone', { n: ahead })}
              </span>
            ) : null}
          </span>
        </label>
      ))}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button type="submit" className="pd-btn pri" disabled={ro || busy}>
          {t('d.onb.save')}
        </button>
        <SaveLine busy={busy} error={error} saved={saved} />
      </div>
    </form>
  );
}

// --- 2. Sites -------------------------------------------------------------------------------

const SHIFT_LANGS: Lang[] = ['fr', 'en', 'de', 'it'];
const blankSite = (): SiteInput => ({ name: '', address: '', location: { lat: 0, lon: 0 }, openingHours: { from: '06:00', to: '21:00' }, arrivalWindow: { from: '07:30', to: '08:30' }, shifts: [] });

export function SitesStep({ c }: { c: CompanySetup }) {
  const { t, lang } = useI18n();
  const ro = useReadOnly();
  const [editing, setEditing] = useState<string | null>(null);
  const config = companyConfigOf(c.company);
  const site = editing && editing !== 'new' ? c.sites.find((s) => s.id === editing) : undefined;
  return (
    <>
      {c.sites.map((s) => (
        <section key={s.id} className="pd-card pd-stack-1 pd-stack">
          <CardHead title={s.name}>
            {ro ? null : (
              <button type="button" className="pd-btn pd-btn-s" onClick={() => setEditing(s.id)}>
                {t('d.onb.edit')}
              </button>
            )}
          </CardHead>
          <div className="pd-k">{s.address}</div>
          <div className="pd-k">
            {t('d.onb.siteLine', { open: `${s.openingHours.from}–${s.openingHours.to}`, arrive: `${s.arrivalWindow.from}–${s.arrivalWindow.to}`, shifts: s.shifts.map((x) => `${x.name[lang] ?? x.name.fr} ${x.start}–${x.end}`).join(', ') || '–', canton: config.holidayCalendar.bySite?.[s.id] ?? config.holidayCalendar.canton ?? '–' })}
          </div>
        </section>
      ))}
      {ro ? null : (
        <div className="pd-row">
          <button type="button" className="pd-btn pri" onClick={() => setEditing('new')}>
            {t('d.onb.addSite')}
          </button>
        </div>
      )}
      {editing ? <SiteForm key={editing} c={c} site={site} onDone={() => setEditing(null)} /> : null}
    </>
  );
}

function SiteForm({ c, site, onDone }: { c: CompanySetup; site?: Site; onDone(): void }) {
  const { t } = useI18n();
  const config = companyConfigOf(c.company);
  const [d, setD] = useState<SiteInput>(site ? { ...site, shifts: site.shifts.map((s) => ({ ...s })) } : blankSite());
  const [canton, setCanton] = useState(site ? (config.holidayCalendar.bySite?.[site.id] ?? config.holidayCalendar.canton ?? '') : (config.holidayCalendar.canton ?? 'VD'));
  const { run, busy, error } = useAction();
  const set = (p: Partial<SiteInput>) => setD({ ...d, ...p });
  const setShift = (i: number, p: Partial<Shift>) => set({ shifts: d.shifts.map((s, k) => (k === i ? { ...s, ...p } : s)) });
  const save = async () => {
    const saved = site ? await run('PUT /api/sites/:id', { params: { id: site.id }, body: d }, { refresh: false }) : await run('POST /api/sites', { body: d }, { refresh: false });
    if (!saved) return;
    // The site's canton (public holidays) is part of the company configuration.
    const bySite = { ...(config.holidayCalendar.bySite ?? {}) };
    if (canton) bySite[saved.id] = canton;
    else delete bySite[saved.id];
    const h = { ...config.holidayCalendar, canton: config.holidayCalendar.canton ?? (canton || null), bySite };
    if (await run('PUT /api/company/config', { body: { holidayCalendar: h } as CompanyConfig })) onDone();
  };
  const time = (label: string, value: string, on: (v: string) => void) => (
    <label className="dk-field">
      <span className="pd-k">{label}</span>
      <TimeField className="dk-input" value={value} onChange={(e) => on(e.target.value)} />
    </label>
  );
  const remove = async () => {
    if (site && (await run('DELETE /api/sites/:id', { params: { id: site.id } }))) onDone();
  };
  const placed = !!(d.location.lat || d.location.lon);
  const pinAt = placed ? d.location : (c.sites[0]?.location ?? { lat: 46.52, lon: 6.63 });
  return (
    <Panel
      kind="wide"
      title={site ? site.name : t('d.onb.addSite')}
      onClose={onDone}
      testId="site-form"
      footer={
        <FormActions
          onCancel={onDone}
          cancelLabel={t('d.p2.cancel')}
          note={error ? <span className="pd-error">{error}</span> : null}
          danger={
            site ? (
              <button type="button" className="pd-linkbtn" disabled={busy} onClick={remove}>
                {t('d.onb.removeSite')}
              </button>
            ) : null
          }
        >
          <button type="button" className="pd-btn pri" disabled={busy} onClick={save}>
            {t('d.onb.save')}
          </button>
        </FormActions>
      }
    >
      <div className="pd-panel-map">
        <PinMap at={pinAt} value={placed ? d.location : null} onMove={(p) => set({ location: p })} />
      </div>
      <div className="pd-panel-aside pd-panel-aside-l">
      <div className="dk-grid2">
        <label className="dk-field">
          <span className="pd-k">{t('d.onb.siteName')}</span>
          <input className="dk-input" value={d.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.onb.canton')}</span>
          <select className="pd-select" value={canton} onChange={(e) => setCanton(e.target.value)}>
            <option value="">{t('d.onb.cantonNone')}</option>
            {CANTONS.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
      </div>
      <AddressSearch label={t('d.onb.siteAddress')} value={d.address} onText={(address) => set({ address })} onPick={(hit) => set({ address: hit.label, location: { lat: hit.lat, lon: hit.lon } })} />
      <span className="pd-k">{d.location.lat || d.location.lon ? t('d.onb.placed', { lat: d.location.lat.toFixed(4), lon: d.location.lon.toFixed(4) }) : t('d.onb.notPlaced')}</span>
      <div className="dk-grid2">
        <div className="dk-grid2">
          {time(t('d.onb.openFrom'), d.openingHours.from, (from) => set({ openingHours: { ...d.openingHours, from } }))}
          {time(t('d.onb.openTo'), d.openingHours.to, (to) => set({ openingHours: { ...d.openingHours, to } }))}
        </div>
        <div className="dk-grid2">
          {time(t('d.onb.arriveFrom'), d.arrivalWindow.from, (from) => set({ arrivalWindow: { ...d.arrivalWindow, from } }))}
          {time(t('d.onb.arriveTo'), d.arrivalWindow.to, (to) => set({ arrivalWindow: { ...d.arrivalWindow, to } }))}
        </div>
      </div>
      {/* B5 (QW6): the barrier or reception phone employees see on Today and in Messages. */}
      <div className="dk-grid2">
        <label className="dk-field">
          <span className="pd-k">{t('d.b5.help.phone')}</span>
          <input className="dk-input" value={d.helpLine?.phone ?? ''} placeholder="021 555 44 12" onChange={(e) => set({ helpLine: e.target.value ? { ...d.helpLine, phone: e.target.value } : undefined })} />
        </label>
        <label className="dk-field">
          <span className="pd-k">{t('d.b5.help.hours')}</span>
          <input className="dk-input" value={d.helpLine?.hours ?? ''} placeholder="07:00–19:00" disabled={!d.helpLine?.phone} onChange={(e) => set({ helpLine: { phone: d.helpLine?.phone ?? '', ...(e.target.value ? { hours: e.target.value } : {}) } })} />
        </label>
      </div>
      <fieldset className="dk-fieldset" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <legend className="pd-k">{t('d.onb.shifts')}</legend>
        {d.shifts.map((s, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label className="dk-field" style={{ width: 90 }}>
              <span className="pd-k">{t('d.onb.shiftId')}</span>
              <input className="dk-input" value={s.id} onChange={(e) => setShift(i, { id: e.target.value })} />
            </label>
            {/* Y11: a shift's name is a company text, written in each language staff read (French first, the fallback). */}
            {SHIFT_LANGS.map((lg) => (
              <label key={lg} className="dk-field" style={{ width: 110 }}>
                <span className="pd-k">{t('d.b7.shiftNameIn', { lang: lg.toUpperCase() })}</span>
                <input className="dk-input" value={s.name[lg] ?? ''} placeholder={lg === 'fr' ? '' : s.name.fr} onChange={(e) => setShift(i, { name: { ...s.name, [lg]: e.target.value } })} />
              </label>
            ))}
            {time(t('d.onb.shiftStart'), s.start, (start) => setShift(i, { start }))}
            {time(t('d.onb.shiftEnd'), s.end, (end) => setShift(i, { end }))}
            <span>
              {WEEKDAYS.map((w) => (
                <label key={w} style={{ marginRight: 4 }} className="pd-k">
                  <input type="checkbox" checked={s.weekdays.includes(w)} onChange={(e) => setShift(i, { weekdays: e.target.checked ? WEEKDAYS.filter((x) => x === w || s.weekdays.includes(x)) : s.weekdays.filter((x) => x !== w) })} />
                  {w}
                </label>
              ))}
            </span>
            <button type="button" className="pd-linkbtn" onClick={() => set({ shifts: d.shifts.filter((_, k) => k !== i) })}>
              {t('d.onb.remove')}
            </button>
          </div>
        ))}
        <button type="button" className="pd-btn pd-btn-s" style={{ alignSelf: 'flex-start' }} onClick={() => set({ shifts: [...d.shifts, { id: `shift-${d.shifts.length + 1}`, name: { fr: '' }, start: '06:00', end: '14:00', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'] }] })}>
          {t('d.onb.addShift')}
        </button>
      </fieldset>
      </div>
    </Panel>
  );
}

// --- 3. Rules (CompanyConfig) ---------------------------------------------------------------

/** One value of the configuration as a form control, by its type (number, time, yes/no, list, text). */
function ValueInput({ path, value, onChange, disabled }: { path: string; value: unknown; onChange(v: unknown): void; disabled: boolean }) {
  const { t } = useI18n();
  const opts = ENUMS[path];
  if (opts)
    return (
      <select className="pd-select" value={String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {opts.map((o) => (
          <option key={o} value={o}>
            {t(`d.onb.enum.${o}`)}
          </option>
        ))}
      </select>
    );
  if (typeof value === 'boolean') return <input type="checkbox" checked={value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />;
  if (typeof value === 'number' || (value === null && (/pct/i.test(path) || NUMBER_SUBS.has(path))))
    return <input className="dk-input" type="number" style={{ width: 110 }} value={value === null ? '' : String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />;
  if (typeof value === 'string' && (/^\d\d:\d\d$/.test(value) || (value === '' && /At$/.test(path)))) return <TimeField className="dk-input" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />;
  if (Array.isArray(value) && value.every((x) => typeof x === 'string'))
    return <input className="dk-input" value={(value as string[]).join(', ')} disabled={disabled} onChange={(e) => onChange(e.target.value.split(/[,\s]+/).filter(Boolean))} title={t('d.onb.listHint')} />;
  return <input className="dk-input" value={value === null || value === undefined ? '' : String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value)} />;
}

function RulesStep({ c, groups }: { c: CompanySetup; groups: string[] }) {
  const { t, lang } = useI18n();
  const ro = useReadOnly();
  const config = companyConfigOf(c.company);
  const withOptional = (x: CompanyConfig): CompanyConfig => ({ ...x, ...Object.fromEntries(Object.entries(OPTIONAL).map(([k, d]) => [k, { ...d, ...((x[k as keyof CompanyConfig] as object | undefined) ?? {}) }])) }) as CompanyConfig;
  const [draft, setDraft] = useState<CompanyConfig>(() => withOptional(config));
  const [saved, setSaved] = useState<string | null>(null);
  const { run, busy, error } = useAction();
  useEffect(() => setDraft(withOptional(companyConfigOf(c.company))), [c.company]);
  const setAt = (key: keyof CompanyConfig, sub: string | null, v: unknown) =>
    setDraft((d) => ({ ...d, [key]: sub ? { ...(d[key] as Record<string, unknown>), [sub]: v } : v }) as CompanyConfig);
  const mods = modulesOf(c.company.config);
  const group = configGroupsFor(mods).filter((g) => groups.includes(g.id)).map((g) => ({ ...g, keys: g.keys.filter((k) => !ELSEWHERE.has(k)) })).filter((g) => g.keys.length > 0);
  const allKeys = group.flatMap((g) => g.keys);
  const base = withOptional(config);
  const dirty = allKeys.some((k) => JSON.stringify(draft[k]) !== JSON.stringify(base[k]));
  const save = async (id: string, keys: (keyof CompanyConfig)[]) => {
    const body = Object.fromEntries(keys.map((k) => [k, cleanValue(k, draft[k])])) as Partial<CompanyConfig>;
    if (await run('PUT /api/company/config', { body: body as CompanyConfig })) setSaved(id);
  };
  return (
    <>
      {group.map((g) => (
        <section key={g.id} className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} aria-label={t(`d.cfg.g.${g.id}`)}>
          <h3 style={{ margin: 0 }}>{t(`d.cfg.g.${g.id}`)}</h3>
          <table className="pd-table" style={{ width: '100%' }}>
            <tbody>
              {g.keys.map((k) => {
                const v = draft[k] as unknown;
                const nested = v && typeof v === 'object' && !Array.isArray(v);
                return (
                  <tr key={k}>
                    <th scope="row" style={{ textAlign: 'left', fontWeight: 500, width: '38%', verticalAlign: 'top' }}>
                      {t(`d.cfg.k.${k}`)}
                    </th>
                    <td>
                      {nested ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                          {Object.entries(v as Record<string, unknown>).filter(([sub]) => !TOOL_ONLY_SUBS.has(`${k}.${sub}`)).map(([sub, x]) =>
                            x && typeof x === 'object' && !Array.isArray(x) ? (
                              <span key={sub} className="pd-k">
                                {subLabel(t, sub)}: {valueWords(sub, sub === 'wageCodes' ? (modulePart(k, { wageCodes: x }, mods) as { wageCodes: unknown }).wageCodes : x, c, t, lang)}
                              </span>
                            ) : (
                              <label key={sub} className="dk-field" style={{ minWidth: 110 }}>
                                <span className="pd-k">{subLabel(t, sub)}</span>
                                <ValueInput path={`${k}.${sub}`} value={x} disabled={ro} onChange={(y) => setAt(k, sub, y)} />
                              </label>
                            ),
                          )}
                        </div>
                      ) : (
                        <ValueInput path={k} value={v} disabled={ro} onChange={(y) => setAt(k, null, y)} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ))}
      {saved && !dirty ? <SaveLine busy={false} error={null} saved /> : null}
      {ro || !dirty ? null : (
        <StickyActions note={error ?? t('d.of.unsaved')}>
          <button type="button" className="pd-btn" disabled={busy} onClick={() => setDraft(withOptional(config))}>
            {t('d.of.discard')}
          </button>
          <button type="button" className="pd-btn pri" disabled={busy} data-testid="config-save" onClick={() => save('all', allKeys)}>
            {t('d.tp.save')}
          </button>
        </StickyActions>
      )}
    </>
  );
}

// --- 6. Offers and exclusivity groups ------------------------------------------------------

/** Offers › Exclusivity groups: offers a person can hold only one of (or not in the same month). */
export function Groups({ groups, offers, langs, saved: savedOut, onSaved }: { groups: ExclusivityGroup[]; offers: { id: string; name: string }[]; langs: Lang[]; saved?: boolean; onSaved?(on: boolean): void }) {
  const { t, lang } = useI18n();
  const ro = useReadOnly();
  const [d, setD] = useState<ExclusivityGroup[]>(groups);
  // B2 (S10/R7): saving reloads the groups and mounts this form again; the parent keeps the "Saved" line.
  const [savedIn, setSavedIn] = useState(false);
  const saved = savedOut ?? savedIn;
  const setSaved = (on: boolean) => (onSaved ? onSaved(on) : setSavedIn(on));
  const { run, busy, error } = useAction();
  const set = (i: number, p: Partial<ExclusivityGroup>) => {
    setD(d.map((g, k) => (k === i ? { ...g, ...p } : g)));
    setSaved(false);
  };
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-label={t('d.onb.groups')}>
      <h3 style={{ margin: 0 }}>{t('d.onb.groups')}</h3>
      {d.map((g, i) => (
        <fieldset key={i} className="dk-fieldset" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            {/* U9: one name per company language (it saved French only, so a group named in English failed). */}
            {(langs.length ? langs : [lang]).map((ln) => (
              <label key={ln} className="dk-field" style={{ flex: '1 1 160px' }}>
                <span className="pd-k">{langs.length > 1 ? t('d.b4.group.name', { lang: ln.toUpperCase() }) : t('d.onb.groupName')}</span>
                <input className="dk-input" value={g.name[ln] ?? ''} disabled={ro} onChange={(e) => set(i, { name: { ...g.name, [ln]: e.target.value } as Localized })} />
              </label>
            ))}
            <label className="dk-field">
              <span className="pd-k">{t('d.onb.groupRule')}</span>
              <select className="pd-select" value={g.rule} disabled={ro} onChange={(e) => set(i, { rule: e.target.value as ExclusivityGroup['rule'] })}>
                <option value="oneOf">{t('d.onb.enum.oneOf')}</option>
                <option value="notSameMonth">{t('d.onb.enum.notSameMonth')}</option>
              </select>
            </label>
            <label className="pd-k">
              <input type="checkbox" disabled={ro} checked={!!g.roles?.includes('carpoolPassenger')} onChange={(e) => set(i, { roles: e.target.checked ? ['carpoolPassenger'] : [] })} /> {t('d.onb.passengerCounts')}
            </label>
            {ro ? null : (
              <button type="button" className="pd-linkbtn" onClick={() => setD(d.filter((_, k) => k !== i))}>
                {t('d.onb.remove')}
              </button>
            )}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {offers.map((o) => (
              <label key={o.id} className="pd-k">
                <input type="checkbox" disabled={ro} checked={g.offerIds.includes(o.id)} onChange={(e) => set(i, { offerIds: e.target.checked ? [...g.offerIds, o.id] : g.offerIds.filter((x) => x !== o.id) })} /> {o.name}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {ro ? null : (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="pd-btn" onClick={() => setD([...d, { id: `group-${d.length + 1}`, name: { fr: '' }, rule: 'oneOf', offerIds: [] }])}>
            {t('d.onb.addGroup')}
          </button>
          <button type="button" className="pd-btn pri" disabled={busy} onClick={async () => setSaved(!!(await run('PUT /api/exclusivity-groups', { body: d.map((g) => ({ ...g, name: { ...g.name, fr: g.name.fr || (Object.values(g.name).find((x) => x) ?? '') } as Localized })) })))}>
            {t('d.onb.save')}
          </button>
          <SaveLine busy={busy} error={error} saved={saved} />
        </div>
      )}
    </section>
  );
}

// --- 7. Tiers and yearly rounds ------------------------------------------------------------

/** A first policy: guaranteed need tier, then everyone ranked by how much worse PT is than the car. */
export function starterPolicy(id: string, name: string, pools: string[]): RoundPolicy {
  return {
    id,
    name: { fr: name },
    tiers: [
      { id: 'need', name: { fr: 'Mobilité réduite', en: 'Reduced mobility' }, who: { field: 'reducedMobility', op: 'isTrue' }, rankedBy: [{ field: 'requestedAt', dir: 'asc' }], poolIds: pools, ifNotGranted: 'nextTier', grantAll: true },
      { id: 'open', name: { fr: 'Les autres', en: 'Everyone else' }, who: { all: [] }, rankedBy: [{ field: 'ptCarRatio', dir: 'desc' }], poolIds: pools, ifNotGranted: 'waitlist' },
    ],
    waitlistRankedBy: [{ field: 'requestedAt', dir: 'asc' }],
    renewalTier: false,
    departmentFloorPct: null,
    lotterySeed: Math.floor(Math.random() * 1000) + 1,
  };
}

export function TiersStep({ c }: { c: CompanySetup }) {
  const { t, l } = useI18n();
  const ro = useReadOnly();
  const res = useRoute('GET /api/round-policies', {});
  const offers = useRoute('GET /api/offers', {});
  const { departments } = useStaff();
  const enums = useRuleEnums(c, departments);
  const poolName = poolNamer(c, (x) => t(`d.pool.${x}`));
  const [pick, setPick] = useState<string | null>(null);
  const [draft, setDraft] = useState<RoundPolicy | null>(null);
  const [panel, setPanel] = useState<RoundPolicy | null>(null);
  const [saved, setSaved] = useState(false);
  const { run, busy, error } = useAction();
  return (
    <Show res={res}>
      {(policies) => {
        const offerList = offers.state === 'ok' ? offers.data.offers : [];
        const current = draft ?? policies.find((p) => p.id === pick) ?? policies[0] ?? null;
        const isNew = !!draft && !policies.some((p) => p.id === draft.id);
        const choose = (id: string) => {
          setPick(id);
          setDraft(null);
          setSaved(false);
        };
        const add = () => {
          const id = `policy-${policies.length + 1}`;
          setPick(id);
          setSaved(false);
          setDraft(starterPolicy(id, t('d.onb.newPolicyName'), c.pools.filter((p) => p.category === 'yearly' || p.category === 'reducedMobility').map((p) => p.id)));
        };
        const copy = (from: RoundPolicy) => {
          let id = `${from.id}-copy`;
          for (let i = 2; policies.some((p) => p.id === id); i++) id = `${from.id}-copy-${i}`;
          const name = Object.fromEntries(Object.entries(from.name).map(([k, v]) => [k, v ? t('d.b2.pol.copyName', { name: v }) : v])) as RoundPolicy['name'];
          setPick(id);
          setDraft({ ...from, id, name, lotterySeed: Math.floor(Math.random() * 1000) + 1 });
          setSaved(false);
        };
        const items = policies.map((p) => ({ id: p.id, label: `${l(p.name)} · ${t('d.b2.pol.tiers', { n: p.tiers.length })}` }));
        if (isNew && draft) items.push({ id: draft.id, label: l(draft.name) || t('d.onb.newPolicyName') });
        const kind = current ? policyKindOf(current, offerList) : 'yearly';
        const cfg = companyConfigOf(c.company);
        const uses = current
          ? policyUses(current.id, offerList).map((u) => {
              const o = offerList.find((x) => x.id === u.offerId);
              const at = u.siteIds.map((s) => c.sites.find((x) => x.id === s)?.name ?? s).join(', ');
              return `${o ? l(o.name) : u.offerId}${at ? ` (${at})` : ''}`;
            })
          : [];
        return (
          <>
            <div className="pd-row pd-row-wrap">
              {items.length > 5 ? (
                <select className="pd-select" aria-label={t('d.onb.policyName')} value={current?.id ?? ''} onChange={(e) => choose(e.target.value)}>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.label}
                    </option>
                  ))}
                </select>
              ) : (
                <Segmented items={items} value={current?.id ?? ''} onChange={choose} label={t('d.onb.policyName')} />
              )}
              {ro ? null : (
                <button type="button" className="pd-btn pd-btn-s" onClick={add}>
                  {t('d.onb.addPolicy')}
                </button>
              )}
            </div>
            {current && draft && !ro ? (
              <Notice
                tone="warn"
                testId="policy-draft"
                title={t('d.of.unsaved')}
                action={
                  <span className="pd-row">
                    <button type="button" className="pd-btn pd-btn-s" onClick={() => setDraft(null)}>
                      {t('d.of.discard')}
                    </button>
                    <button
                      type="button"
                      className="pd-btn pd-btn-s pri"
                      disabled={busy}
                      data-testid="policy-save"
                      onClick={async () => {
                        const r = await run('PUT /api/round-policies/:id', { params: { id: current.id }, body: current });
                        if (r) {
                          setDraft(null);
                          setSaved(true);
                        }
                      }}
                    >
                      {t('d.onb.savePolicy')}
                    </button>
                  </span>
                }
              >
                {error ? error : null}
              </Notice>
            ) : saved ? (
              <SaveLine busy={false} error={null} saved />
            ) : null}
            {current ? (
              <section className="pd-card pd-stack" data-testid="policy-card">
                <CardHead title={l(current.name)} note={offers.state !== 'ok' ? '\u00a0' : uses.length ? t('d.pol.usedBy', { list: uses.join(' · ') }) : t('d.pol.unused')}>
                  {ro ? null : (
                    <>
                      <button type="button" className="pd-btn pd-btn-s" data-testid="policy-change" onClick={() => setPanel(current)}>
                        {t('d.lay.change')}
                      </button>
                      {isNew ? null : <RowMenu label={t("d.lay.more")} actions={[{ label: t("d.b2.pol.copy"), onClick: () => copy(current) }]} />}
                    </>
                  )}
                </CardHead>
                <dl className="dk-kv">
                  <dt>{t('d.pol.kind')}</dt>
                  <dd>{t(`d.pol.kind.${kind}`)}</dd>
                  {kind === 'daily' ? (
                    <>
                      <dt>
                        {t('d.pol.runsAt')} ({t('d.pol.dayBefore')})
                      </dt>
                      <dd>{current.runsAt ?? cfg.dailyRoundAt}</dd>
                      <dt>
                        {t('d.pol.leftovers')} ({t('d.pol.onTheDay')})
                      </dt>
                      <dd>{current.leftoversUntil ?? cfg.leftoversUntil}</dd>
                    </>
                  ) : null}
                  <dt>{t('d.pol.tieBreak')}</dt>
                  <dd>{current.tieBreak ? t(`d.onb.enum.${current.tieBreak}`) : t('d.pol.default', { value: t(`d.onb.enum.${cfg.tieBreak}`) })}</dd>
                </dl>
                <TierEditor policy={current} onChange={(p) => (setDraft(p), setSaved(false))} generalPurpose={kind === 'daily' ? 'occasional' : 'yearly'} pools={c.pools} poolName={poolName} enums={enums} readOnly={ro} />
              </section>
            ) : (
              <p className="pd-k">{t('d.onb.noPolicy')}</p>
            )}
            {panel ? (
              <Panel
                title={t('d.lay.change')}
                onClose={() => setPanel(null)}
                testId="policy-panel"
                footer={
                  <FormActions onCancel={() => setPanel(null)} cancelLabel={t('d.p2.cancel')} note={t('d.tiers.draftNote')}>
                    <button
                      type="button"
                      className="pd-btn pri"
                      data-testid="policy-keep"
                      onClick={() => {
                        setDraft(panel);
                        setSaved(false);
                        setPanel(null);
                      }}
                    >
                      {t('d.of.keep')}
                    </button>
                  </FormActions>
                }
              >
                <div className="pd-stack">
                  <label className="dk-field">
                    <span className="pd-k">{t('d.onb.policyName')}</span>
                    <input className="dk-input" value={panel.name.fr} onChange={(e) => setPanel({ ...panel, name: { ...panel.name, fr: e.target.value } })} />
                  </label>
                  <PolicySettings policy={panel} onChange={setPanel} company={c.company} offers={offerList} sites={c.sites} readOnly={false} />
                </div>
              </Panel>
            ) : null}
          </>
        );
      }}
    </Show>
  );
}

// --- 8. HR field mapping -------------------------------------------------------------------

const SOURCES: (HrFieldMapping['source'] | '')[] = ['', 'upload', 'hrExport', 'ldap', 'none'];

function HrStep({ c }: { c: CompanySetup }) {
  const { t } = useI18n();
  const ro = useReadOnly();
  const config = companyConfigOf(c.company);
  const [map, setMap] = useState<Partial<Record<HrFieldKey, HrFieldMapping>>>(config.hrFields);
  const [rm, setRm] = useState(config.reducedMobility);
  const [saved, setSaved] = useState(false);
  const { run, busy, error } = useAction();
  const set = (k: HrFieldKey, m: HrFieldMapping | null) => {
    const next = { ...map };
    if (m) next[k] = m;
    else delete next[k];
    setMap(next);
  };
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <table className="pd-table">
        <thead>
          <tr>
            <th style={{ textAlign: 'left' }}>{t('d.onb.hrField')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.onb.hrSource')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.onb.hrColumn')}</th>
          </tr>
        </thead>
        <tbody>
          {HR_FIELD_KEYS.map((k) => {
            const m = map[k];
            return (
              <tr key={k}>
                <th scope="row" style={{ textAlign: 'left', fontWeight: 500 }}>
                  {t(`d.onb.hr.${k}`)}
                </th>
                <td>
                  <select className="pd-select" aria-label={`${t(`d.onb.hr.${k}`)}: ${t('d.onb.hrSource')}`} disabled={ro} value={m?.source ?? ''} onChange={(e) => set(k, e.target.value ? { source: e.target.value as HrFieldMapping['source'], ...(m?.column ? { column: m.column } : {}) } : null)}>
                    {SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {t(`d.onb.src.${s || 'unset'}`)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>{m && m.source !== 'none' ? <input className="dk-input" aria-label={`${t(`d.onb.hr.${k}`)}: ${t('d.onb.hrColumn')}`} disabled={ro} value={m.column ?? ''} placeholder={t('d.onb.columnPh')} onChange={(e) => set(k, { ...m, column: e.target.value })} /> : <span className="pd-k">–</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="pd-k" style={{ margin: 0 }}>
        {t('d.onb.hrHint')}
      </p>
      <label className="dk-field" style={{ maxWidth: 360 }}>
        <span className="pd-k">{t('d.cfg.k.reducedMobility')}</span>
        <select className="pd-select" disabled={ro} value={rm.source} onChange={(e) => setRm({ ...rm, source: e.target.value as typeof rm.source })}>
          {ENUMS['reducedMobility.source']!.map((o) => (
            <option key={o} value={o}>
              {t(`d.onb.enum.${o}`)}
            </option>
          ))}
        </select>
      </label>
      {ro ? null : (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button type="button" className="pd-btn pri" disabled={busy} onClick={async () => setSaved(!!(await run('PUT /api/company/config', { body: { hrFields: map, reducedMobility: rm } as CompanyConfig })))}>
            {t('d.onb.save')}
          </button>
          <SaveLine busy={busy} error={error} saved={saved} />
        </div>
      )}
    </section>
  );
}

// --- Review ---------------------------------------------------------------------------------

function Review({ v }: { v: OnboardingView }) {
  const { t } = useI18n();
  const text = useProblemText();
  const all = useMemo(() => v.steps.flatMap((s) => s.problems.map((p) => ({ s, p }))), [v]);
  const fix = all.filter((x) => x.p.level === 'fix');
  const check = all.filter((x) => x.p.level === 'check');
  const todo = v.steps.filter((s) => s.state === 'todo');
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <p className={v.ready ? 'dk-note' : 'pd-banner'} style={{ margin: 0 }}>
        {v.ready ? t('d.onb.readyLong', { company: v.companyName }) : t('d.onb.notReadyLong', { n: fix.length + todo.length })}
      </p>
      {todo.length ? (
        <div>
          <h3 style={{ margin: '4px 0' }}>{t('d.onb.toDo')}</h3>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {todo.map((s) => (
              <li key={s.id}>
                <a href={stepHref(s.id)}>{t(`d.onb.step.${s.id}`)}</a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {[
        ['d.onb.toFix', fix],
        ['d.onb.toCheck', check],
      ].map(([k, list]) =>
        (list as typeof all).length ? (
          <div key={k as string}>
            <h3 style={{ margin: '4px 0' }}>{t(k as string)}</h3>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {(list as typeof all).map(({ s, p }, i) => (
                <li key={i} className={p.level === 'fix' ? 'pd-error' : undefined}>
                  <a href={stepHref(s.id)}>{t(`d.onb.step.${s.id}`)}</a>: {text(p)}
                </li>
              ))}
            </ul>
          </div>
        ) : null,
      )}
      <p className="pd-k" style={{ margin: 0 }}>
        {t('d.onb.reviewNote')} <a href={href('onboarding', 'values')}>{t('d.onb.seeConfig')}</a>
      </p>
    </section>
  );
}
