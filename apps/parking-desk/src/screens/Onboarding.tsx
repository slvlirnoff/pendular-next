import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { COMPANY_MODULES, companyConfigOf, modulesOf, type CompanyModules, shiftSlotsOf, slotListProblems, type CompanyConfig, type ExclusivityGroup, type HrFieldKey, type HrFieldMapping, type Lang, type Localized, type RoundPolicy, type Shift, type Site, type SlotType, type Weekday } from '@pareto/parking';
import { PolicyEditor } from './fleet/TravelPolicy.js';
import { HR_FIELD_KEYS, ONBOARDING_STEPS, type CompanySetup, type OnboardingProblem, type OnboardingStepId, type OnboardingView, type SiteInput } from '@pareto/parking/contract';
import { href, ScreenHead, Show, Tabs, useI18n, useRoute, TimeField } from '@pareto/parking-ui';
import './parking.css';
import { addDays } from '@pareto/parking/dates';
import { AddressSearch } from '../components/AddressSearch.js';
import { TierEditor } from '../components/TierEditor.js';
import { poolNamer, useAction, useReadOnly, useRuleEnums, useStaff } from '../lib/data.js';
import { fmtNum } from '../lib/format.js';
import { CONFIG_GROUPS, ConfigValues, subLabel, TOOL_ONLY_SUBS, valueWords } from './CompanyConfig.js';
import { ParkingSetup } from './ParkingSetup.js';
import { Upload } from './Employees.js';
import { DeskUsers } from './DeskUsers.js';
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
};
/** Keys other steps edit (sites, slots, HR, car parks): the rules step leaves them out. */
const ELSEWHERE = new Set<keyof CompanyConfig>(['slotTypes', 'release', 'shiftSlotsOpenToAll', 'hrFields', 'defaultSiteId', 'mainCarParkId', 'holidayCalendar', 'quotaGroups']);

/**
 * A12 (T16): company onboarding. One step at a time, each saving what it edits: the company and its
 * sites, the company rules (CompanyConfig), car parks and pools, slots, offers and exclusivity
 * groups, tier policies and the yearly round of each site, the HR field mapping and the staff file;
 * the step list doubles as the review page (what holds, what to fix before going live).
 */
export function Onboarding({ step }: { step?: string }) {
  const { t } = useI18n();
  const res = useRoute('GET /api/onboarding', {});
  const company = useRoute('GET /api/company', {});
  const current = (ONBOARDING_STEPS as string[]).includes(step ?? '') ? (step as OnboardingStepId) : step === 'review' ? 'review' : null;
  // D3 (N4b): Company configuration is this screen's "All values" tab.
  const values = step === 'values';
  return (
    <>
      <ScreenHead id="A12" title={t('d.onb.title')} actions={<NewCompany />} />
      <Tabs
        label={t('d.onb.title')}
        value={values ? 'values' : 'steps'}
        items={[
          { id: 'steps', label: t('d.b4.setup.tabSteps'), href: href('onboarding') },
          { id: 'values', label: t('d.b4.setup.tabValues'), href: href('onboarding', 'values') },
        ]}
      />
      {values ? (
        <Show res={company}>{(c) => <ConfigValues c={c} />}</Show>
      ) : (
        <Show res={res}>
          {(v) => (
            <div className="dk-split" style={{ alignItems: 'flex-start' }}>
              <StepList v={v} current={current ?? 'review'} />
              <div style={{ flex: '3 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Show res={company}>{(c) => <StepPanel key={c.company.id} id={current ?? 'review'} v={v} c={c} />}</Show>
              </div>
            </div>
          )}
        </Show>
      )}
    </>
  );
}

/** Demo only: empty the company to run the wizard from the start (Reset in the shell brings the demo back). */
function NewCompany() {
  const { t } = useI18n();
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
        if (await run('POST /api/demo/blank', { body: { name } })) {
          setOpen(false);
          location.hash = '#onboarding/company';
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
      <button type="button" className="pd-btn dk-link" onClick={() => setOpen(false)}>
        {t('d.close')}
      </button>
      <span className="pd-k" style={{ flexBasis: '100%' }}>
        {t('d.onb.blankNote')}
      </span>
      {error ? <span className="pd-error">{error}</span> : null}
    </form>
  );
}

const STATE_CHIP: Record<string, string> = { done: 'on', check: '', fix: 'warn', todo: '' };

function StepList({ v, current }: { v: OnboardingView; current: string }) {
  const { t } = useI18n();
  return (
    <nav className="pd-card" style={{ flex: '1 1 240px', maxWidth: 320, display: 'flex', flexDirection: 'column', gap: 4 }} aria-label={t('d.onb.steps')}>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
        {v.steps.map((s, i) => (
          <li key={s.id}>
            <a href={href('onboarding', s.id)} aria-current={current === s.id ? 'step' : undefined} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 8px', borderRadius: 6, textDecoration: 'none', color: 'inherit', background: current === s.id ? 'var(--surface-2, #eef3fb)' : undefined }}>
              <span className="dk-num-badge">{i + 1}</span>
              <span style={{ flex: 1 }}>
                <b style={{ fontWeight: current === s.id ? 700 : 500 }}>{t(`d.onb.step.${s.id}`)}</b>
                <span className="pd-k" style={{ display: 'block' }}>
                  {Object.entries(s.counts)
                    .map(([k, n]) => t(`d.onb.count.${k}`, { n }))
                    .join(' · ')}
                </span>
              </span>
              <span className={`pd-chip ${STATE_CHIP[s.state] ?? ''}`} style={s.state === 'fix' ? { background: '#FDECEC', color: '#B42318' } : undefined}>
                {t(`d.onb.state.${s.state}`)}
              </span>
            </a>
          </li>
        ))}
        <li>
          <a href={href('onboarding', 'review')} aria-current={current === 'review' ? 'step' : undefined} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 8px', borderRadius: 6, textDecoration: 'none', color: 'inherit', background: current === 'review' ? 'var(--surface-2, #eef3fb)' : undefined }}>
            <span className="dk-num-badge">✓</span>
            <b style={{ flex: 1 }}>{t('d.onb.step.review')}</b>
            <span className={`pd-chip ${v.ready ? 'on' : ''}`}>{t(v.ready ? 'd.onb.ready' : 'd.onb.notReady')}</span>
          </a>
        </li>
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

function StepPanel({ id, v, c }: { id: OnboardingStepId | 'review'; v: OnboardingView; c: CompanySetup }) {
  const { t } = useI18n();
  const s = v.steps.find((x) => x.id === id);
  const i = ONBOARDING_STEPS.indexOf(id as OnboardingStepId);
  const next = id === 'review' ? null : (ONBOARDING_STEPS[i + 1] ?? 'review');
  const body: Record<OnboardingStepId | 'review', () => ReactNode> = {
    company: () => (
      <>
        <CompanyStep c={c} />
        <ModulesCard c={c} />
      </>
    ),
    sites: () => <SitesStep c={c} />,
    rules: () => <RulesStep c={c} />,
    carParks: () => <CarParksStep c={c} />,
    slots: () => <SlotsStep c={c} />,
    offers: () => <OffersStep c={c} />,
    tiers: () => <TiersStep c={c} />,
    hr: () => <HrStep c={c} />,
    travel: () => <PolicyEditor c={c} inOnboarding />,
    users: () => <DeskUsers bare />,
    employees: () => <StaffStep v={v} />,
    review: () => <Review v={v} />,
  };
  return (
    <>
      <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} aria-label={t(`d.onb.step.${id}`)}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
          <h2 style={{ margin: 0 }}>
            {i >= 0 ? `${i + 1}. ` : ''}
            {t(`d.onb.step.${id}`)}
          </h2>
          {next ? (
            <a className="pd-btn" href={href('onboarding', next)}>
              {t('d.onb.next', { step: t(`d.onb.step.${next}`) })}
            </a>
          ) : null}
        </div>
        <p className="pd-k" style={{ margin: 0 }}>
          {t(`d.onb.help.${id}`)}
        </p>
        {s ? <Problems list={s.problems} /> : null}
      </section>
      {body[id]()}
    </>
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
  const { t } = useI18n();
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
              {new Date(Date.UTC(2026, i, 1)).toLocaleString(langs[0] ?? 'fr', { month: 'long', timeZone: 'UTC' })}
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

const blankSite = (): SiteInput => ({ name: '', address: '', location: { lat: 0, lon: 0 }, openingHours: { from: '06:00', to: '21:00' }, arrivalWindow: { from: '07:30', to: '08:30' }, shifts: [] });

function SitesStep({ c }: { c: CompanySetup }) {
  const { t } = useI18n();
  const ro = useReadOnly();
  const [editing, setEditing] = useState<string | null>(c.sites.length ? null : 'new');
  const config = companyConfigOf(c.company);
  return (
    <>
      {c.sites.map((s) =>
        editing === s.id ? (
          <SiteForm key={s.id} c={c} site={s} onDone={() => setEditing(null)} />
        ) : (
          <section key={s.id} className="pd-card" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <b>{s.name}</b> <code className="pd-k">{s.id}</code>
              <div className="pd-k">{s.address}</div>
              <div className="pd-k">
                {t('d.onb.siteLine', { open: `${s.openingHours.from}–${s.openingHours.to}`, arrive: `${s.arrivalWindow.from}–${s.arrivalWindow.to}`, shifts: s.shifts.map((x) => `${x.name.fr} ${x.start}–${x.end}`).join(', ') || '–', canton: config.holidayCalendar.bySite?.[s.id] ?? config.holidayCalendar.canton ?? '–' })}
              </div>
            </div>
            {ro ? null : (
              <button type="button" className="pd-btn" onClick={() => setEditing(s.id)}>
                {t('d.onb.edit')}
              </button>
            )}
          </section>
        ),
      )}
      {editing === 'new' ? (
        <SiteForm c={c} onDone={() => setEditing(null)} />
      ) : ro ? null : (
        <button type="button" className="pd-btn pri" style={{ alignSelf: 'flex-start' }} onClick={() => setEditing('new')}>
          {t('d.onb.addSite')}
        </button>
      )}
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
  return (
    <section className="pd-card dk-form" style={{ display: 'flex', flexDirection: 'column', gap: 12 }} aria-label={site ? site.name : t('d.onb.addSite')}>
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
      <fieldset className="dk-fieldset" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <legend className="pd-k">{t('d.onb.shifts')}</legend>
        {d.shifts.map((s, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label className="dk-field" style={{ width: 90 }}>
              <span className="pd-k">{t('d.onb.shiftId')}</span>
              <input className="dk-input" value={s.id} onChange={(e) => setShift(i, { id: e.target.value })} />
            </label>
            <label className="dk-field" style={{ width: 140 }}>
              <span className="pd-k">{t('d.onb.shiftName')}</span>
              <input className="dk-input" value={s.name.fr} onChange={(e) => setShift(i, { name: { ...s.name, fr: e.target.value } })} />
            </label>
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
            <button type="button" className="pd-btn dk-link" onClick={() => set({ shifts: d.shifts.filter((_, k) => k !== i) })}>
              {t('d.onb.remove')}
            </button>
          </div>
        ))}
        <button type="button" className="pd-btn dk-small" style={{ alignSelf: 'flex-start' }} onClick={() => set({ shifts: [...d.shifts, { id: `shift-${d.shifts.length + 1}`, name: { fr: '' }, start: '06:00', end: '14:00', weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'] }] })}>
          {t('d.onb.addShift')}
        </button>
      </fieldset>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="pd-btn pri" disabled={busy} onClick={save}>
          {t('d.onb.save')}
        </button>
        <button type="button" className="pd-btn dk-link" onClick={onDone}>
          {t('d.close')}
        </button>
        {site ? (
          <button type="button" className="pd-btn dk-link" disabled={busy} onClick={remove}>
            {t('d.onb.removeSite')}
          </button>
        ) : null}
        <SaveLine busy={busy} error={error} saved={false} />
      </div>
    </section>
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
  if (typeof value === 'number' || (value === null && /pct/i.test(path)))
    return <input className="dk-input" type="number" style={{ width: 110 }} value={value === null ? '' : String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />;
  if (typeof value === 'string' && /^\d\d:\d\d$/.test(value)) return <TimeField className="dk-input" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />;
  if (Array.isArray(value) && value.every((x) => typeof x === 'string'))
    return <input className="dk-input" value={(value as string[]).join(', ')} disabled={disabled} onChange={(e) => onChange(e.target.value.split(/[,\s]+/).filter(Boolean))} title={t('d.onb.listHint')} />;
  return <input className="dk-input" value={value === null || value === undefined ? '' : String(value)} disabled={disabled} onChange={(e) => onChange(e.target.value)} />;
}

function RulesStep({ c }: { c: CompanySetup }) {
  const { t, lang } = useI18n();
  const ro = useReadOnly();
  const config = companyConfigOf(c.company);
  const [draft, setDraft] = useState<CompanyConfig>(config);
  const [saved, setSaved] = useState<string | null>(null);
  const { run, busy, error } = useAction();
  useEffect(() => setDraft(companyConfigOf(c.company)), [c.company]);
  const setAt = (key: keyof CompanyConfig, sub: string | null, v: unknown) =>
    setDraft((d) => ({ ...d, [key]: sub ? { ...(d[key] as Record<string, unknown>), [sub]: v } : v }) as CompanyConfig);
  const group = CONFIG_GROUPS.map((g) => ({ ...g, keys: g.keys.filter((k) => !ELSEWHERE.has(k)) }));
  const save = async (id: string, keys: (keyof CompanyConfig)[]) => {
    const body = Object.fromEntries(keys.map((k) => [k, draft[k]])) as Partial<CompanyConfig>;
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
                                {subLabel(t, sub)}: {valueWords(sub, x, c, t, lang)}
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
          {ro ? null : (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button type="button" className="pd-btn pri" disabled={busy} onClick={() => save(g.id, g.keys)}>
                {t('d.onb.saveGroup', { group: t(`d.cfg.g.${g.id}`) })}
              </button>
              <SaveLine busy={busy && saved !== g.id} error={saved === g.id || !saved ? error : null} saved={saved === g.id} />
            </div>
          )}
        </section>
      ))}
      <p className="pd-k">
        {t('d.onb.rulesElsewhere')} <a href={href('onboarding', 'values')}>{t('d.onb.seeConfig')}</a>
      </p>
    </>
  );
}

// --- 4. Car parks ---------------------------------------------------------------------------

function CarParksStep({ c }: { c: CompanySetup }) {
  const { t } = useI18n();
  const ro = useReadOnly();
  const config = companyConfigOf(c.company);
  const { run, busy, error } = useAction();
  return (
    <>
      <section className="pd-card" style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <label className="dk-field" style={{ minWidth: 260 }}>
          <span className="pd-k">{t('d.onb.mainCarPark')}</span>
          <select className="pd-select" disabled={ro || busy || !c.carParks.length} value={config.mainCarParkId ?? ''} onChange={(e) => run('PUT /api/company/config', { body: { mainCarParkId: e.target.value } as CompanyConfig })}>
            <option value="">–</option>
            {c.carParks.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <span className="pd-k" style={{ flex: '1 1 240px' }}>
          {t('d.onb.mainCarParkHint')}
        </span>
        {error ? <span className="pd-error">{error}</span> : null}
      </section>
      {c.sites.length ? <ParkingSetup /> : <p className="pd-k">{t('d.onb.sitesFirst')}</p>}
    </>
  );
}

// --- 5. Slots (T6: the company's slot list, weights, shifts and release rules) ----------------

function SlotsStep({ c }: { c: CompanySetup }) {
  const { t, lang, l } = useI18n();
  const ro = useReadOnly();
  const config = companyConfigOf(c.company);
  const [slots, setSlots] = useState<SlotType[]>(config.slotTypes);
  const [release, setRelease] = useState<{ partial: boolean; splitOnRebook: boolean }>(config.release ?? { partial: false, splitOnRebook: false });
  const [openToAll, setOpenToAll] = useState<boolean>(!!config.shiftSlotsOpenToAll);
  const [saved, setSaved] = useState(false);
  const { run, busy, error } = useAction();
  useEffect(() => {
    const k = companyConfigOf(c.company);
    setSlots(k.slotTypes);
    setRelease(k.release ?? { partial: false, splitOnRebook: false });
    setOpenToAll(!!k.shiftSlotsOpenToAll);
  }, [c.company]);
  const edit = (next: SlotType[]) => (setSlots(next), setSaved(false));
  const set = (i: number, p: Partial<SlotType>) => edit(slots.map((s, k) => (k === i ? { ...s, ...p } : s)));
  const problems = slotListProblems(slots, c.carParks);
  const shifts = c.sites.flatMap((x) => x.shifts).filter((sh, i, all) => all.findIndex((y) => y.id === sh.id) === i);
  const fromShifts = shiftSlotsOf(c.sites).filter((x) => !slots.some((s) => s.id === x.id));
  const newId = () => {
    let n = slots.length + 1;
    while (slots.some((s) => s.id === `slot${n}`)) n++;
    return `slot${n}`;
  };
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <p className="dk-note" style={{ margin: 0 }}>
        {t('d.onb.slotIntro')}
      </p>
      <table className="pd-table">
        <thead>
          <tr>
            <th style={{ textAlign: 'left' }}>{t('d.onb.slotId')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.onb.slotLabel')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.onb.slotFrom')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.onb.slotTo')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.onb.slotWeight')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.onb.slotShift')}</th>
            <th style={{ textAlign: 'left' }}>{t('d.onb.slotCarParks')}</th>
            {ro ? null : <th />}
          </tr>
        </thead>
        <tbody>
          {slots.map((s, i) => (
            <tr key={i}>
              <td>{s.id === 'full' || ro ? <code>{s.id}</code> : <input className="dk-input" style={{ width: 90 }} value={s.id} aria-label={t('d.onb.slotId')} onChange={(e) => set(i, { id: e.target.value.trim() })} />}</td>
              <td>
                <input className="dk-input" value={s.label[lang] ?? s.label.fr ?? ''} aria-label={t('d.onb.slotLabel')} disabled={ro} onChange={(e) => set(i, { label: { ...s.label, [lang]: e.target.value } as Localized })} />
              </td>
              <td>
                <TimeField className="dk-input" value={s.from} aria-label={t('d.onb.slotFrom')} disabled={ro} onChange={(e) => set(i, { from: e.target.value })} />
              </td>
              <td>
                <TimeField className="dk-input" value={s.to} aria-label={t('d.onb.slotTo')} disabled={ro} onChange={(e) => set(i, { to: e.target.value })} />
                {s.to <= s.from ? <span className="pd-k"> {t('d.onb.slotNextDay')}</span> : null}
              </td>
              <td>
                <input className="dk-input" type="number" min={0.05} max={2} step={0.05} style={{ width: 70 }} value={s.weight} aria-label={t('d.onb.slotWeight')} disabled={ro} onChange={(e) => set(i, { weight: Number(e.target.value) })} />
              </td>
              <td>
                <select className="dk-input" value={s.shiftId ?? ''} aria-label={t('d.onb.slotShift')} disabled={ro} onChange={(e) => set(i, e.target.value ? { shiftId: e.target.value } : { shiftId: undefined })}>
                  <option value="">{t('d.onb.slotNoShift')}</option>
                  {shifts.map((sh) => (
                    <option key={sh.id} value={sh.id}>
                      {l(sh.name)}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <select
                  className="dk-input"
                  multiple
                  size={Math.min(4, Math.max(2, c.carParks.length))}
                  value={s.carParkIds ?? []}
                  aria-label={t('d.onb.slotCarParks')}
                  title={t('d.onb.slotCarParksHint')}
                  disabled={ro}
                  onChange={(e) => {
                    const ids = [...e.target.selectedOptions].map((o) => o.value);
                    set(i, ids.length ? { carParkIds: ids } : { carParkIds: undefined });
                  }}
                >
                  {c.carParks.map((cp) => (
                    <option key={cp.id} value={cp.id}>
                      {cp.name}
                    </option>
                  ))}
                </select>
              </td>
              {ro ? null : (
                <td>
                  {s.id === 'full' ? null : (
                    <button type="button" className="pd-btn" onClick={() => edit(slots.filter((_, k) => k !== i))}>
                      {t('d.onb.slotRemove')}
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {ro ? null : (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="pd-btn" onClick={() => edit([...slots, { id: newId(), label: { fr: '', en: '', de: '', it: '' }, from: '08:00', to: '12:00', weight: 0.5 }])}>
            {t('d.onb.slotAdd')}
          </button>
          {fromShifts.length ? (
            <button type="button" className="pd-btn" onClick={() => edit([...slots, ...fromShifts])}>
              {t('d.onb.slotFromShifts', { n: fromShifts.length })}
            </button>
          ) : null}
        </div>
      )}
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <legend style={{ fontWeight: 600 }}>{t('d.onb.slotRelease')}</legend>
        <label>
          <input type="checkbox" checked={release.partial} disabled={ro} onChange={(e) => (setRelease({ ...release, partial: e.target.checked }), setSaved(false))} /> {t('d.onb.slotPartial')}
        </label>
        <label>
          <input type="checkbox" checked={release.splitOnRebook} disabled={ro} onChange={(e) => (setRelease({ ...release, splitOnRebook: e.target.checked }), setSaved(false))} /> {t('d.onb.slotSplit')}
        </label>
        <label>
          <input type="checkbox" checked={openToAll} disabled={ro} onChange={(e) => (setOpenToAll(e.target.checked), setSaved(false))} /> {t('d.onb.slotOpenToAll')}
        </label>
      </fieldset>
      {problems.length ? (
        <ul className="pd-error" style={{ margin: 0, paddingLeft: 18 }}>
          {problems.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : null}
      {ro ? null : (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button
            type="button"
            className="pd-btn pri"
            disabled={busy || problems.length > 0}
            onClick={async () => setSaved(!!(await run('PUT /api/company/config', { body: { slotTypes: slots, release, shiftSlotsOpenToAll: openToAll } as CompanyConfig })))}
          >
            {t('d.onb.save')}
          </button>
          <SaveLine busy={busy} error={error} saved={saved} />
        </div>
      )}
    </section>
  );
}

// --- 6. Offers and exclusivity groups ------------------------------------------------------

function OffersStep({ c }: { c: CompanySetup }) {
  const { t, l } = useI18n();
  const ro = useReadOnly();
  const res = useRoute('GET /api/offers', {});
  return (
    <Show res={res}>
      {(v) => (
        <>
          <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <h3 style={{ margin: 0 }}>{t('d.onb.offersList')}</h3>
              {ro ? null : (
                <a className="pd-btn pri" href={href('offers', 'new')}>
                  {t('d.offers.new')}
                </a>
              )}
            </div>
            {v.offers.length ? (
              <table className="pd-table">
                <tbody>
                  {v.offers.map((o) => (
                    <tr key={o.id}>
                      <td>
                        <a href={href('offers', o.id)}>{l(o.name)}</a>
                      </td>
                      <td className="pd-k">{t(`d.onb.process.${o.process}`)}</td>
                      <td className="pd-k">{o.siteIds.map((s) => c.sites.find((x) => x.id === s)?.name ?? s).join(', ')}</td>
                      <td>
                        <span className={`pd-chip ${o.active ? 'on' : ''}`}>{t(o.active ? 'd.onb.active' : 'd.onb.inactive')}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="pd-k">{t('d.onb.noOffers')}</p>
            )}
            <p className="pd-k" style={{ margin: 0 }}>
              {t('d.onb.offersHint')}
            </p>
          </section>
          <Groups groups={v.exclusivityGroups} offers={v.offers.map((o) => ({ id: o.id, name: l(o.name) }))} langs={c.company.languages} />
        </>
      )}
    </Show>
  );
}

function Groups({ groups, offers, langs }: { groups: ExclusivityGroup[]; offers: { id: string; name: string }[]; langs: Lang[] }) {
  const { t, lang } = useI18n();
  const ro = useReadOnly();
  const [d, setD] = useState<ExclusivityGroup[]>(groups);
  const [saved, setSaved] = useState(false);
  const { run, busy, error } = useAction();
  const set = (i: number, p: Partial<ExclusivityGroup>) => setD(d.map((g, k) => (k === i ? { ...g, ...p } : g)));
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
              <button type="button" className="pd-btn dk-link" onClick={() => setD(d.filter((_, k) => k !== i))}>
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
function starterPolicy(id: string, name: string, pools: string[]): RoundPolicy {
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

function TiersStep({ c }: { c: CompanySetup }) {
  const { t, l } = useI18n();
  const ro = useReadOnly();
  const res = useRoute('GET /api/round-policies', {});
  const rounds = useRoute('GET /api/rounds', { query: { kind: 'yearly' } });
  const { departments } = useStaff();
  const enums = useRuleEnums(c, departments);
  const poolName = poolNamer(c, (x) => t(`d.pool.${x}`));
  const [pick, setPick] = useState<string | null>(null);
  const [draft, setDraft] = useState<RoundPolicy | null>(null);
  const [saved, setSaved] = useState(false);
  const { run, busy, error } = useAction();
  return (
    <Show res={res}>
      {(policies) => {
        const current = draft ?? policies.find((p) => p.id === pick) ?? policies[0] ?? null;
        const choose = (id: string) => {
          setPick(id);
          setDraft(null);
          setSaved(false);
        };
        const add = () => {
          const id = `policy-${policies.length + 1}`;
          setPick(id);
          setDraft(starterPolicy(id, t('d.onb.newPolicyName'), c.pools.filter((p) => p.category === 'yearly' || p.category === 'reducedMobility').map((p) => p.id)));
        };
        return (
          <>
            <section className="pd-card" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {policies.map((p) => (
                <button key={p.id} type="button" className={`pd-btn ${current?.id === p.id ? 'pri' : ''}`} onClick={() => choose(p.id)}>
                  {l(p.name)} ({p.tiers.length})
                </button>
              ))}
              {ro ? null : (
                <button type="button" className="pd-btn dk-link" onClick={add}>
                  {t('d.onb.addPolicy')}
                </button>
              )}
            </section>
            {current ? (
              <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label className="dk-field">
                  <span className="pd-k">{t('d.onb.policyName')}</span>
                  <input className="dk-input" disabled={ro} value={current.name.fr} onChange={(e) => setDraft({ ...current, name: { ...current.name, fr: e.target.value } })} />
                </label>
                <TierEditor policy={current} onChange={(p) => setDraft(p)} pools={c.pools} poolName={poolName} enums={enums} readOnly={ro} />
                {ro ? null : (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <button
                      type="button"
                      className="pd-btn pri"
                      disabled={busy}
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
                    <SaveLine busy={busy} error={error} saved={saved} />
                  </div>
                )}
              </section>
            ) : (
              <p className="pd-k">{t('d.onb.noPolicy')}</p>
            )}
            <Show res={rounds}>{(rs) => <YearlyRounds c={c} policies={policies} rounds={rs} />}</Show>
          </>
        );
      }}
    </Show>
  );
}

function YearlyRounds({ c, policies, rounds }: { c: CompanySetup; policies: RoundPolicy[]; rounds: { id: string; name: Localized; status: string; covers: { from: string; to: string }; capacity: number }[] }) {
  const { t, l } = useI18n();
  const ro = useReadOnly();
  const clock = useRoute('GET /api/demo/clock', {});
  const year = clock.state === 'ok' ? Number(clock.data.now.slice(0, 4)) : new Date().getFullYear();
  const [site, setSite] = useState(c.sites[0]?.id ?? '');
  const [policy, setPolicy] = useState(policies.find((p) => !p.id.includes('daily'))?.id ?? policies[0]?.id ?? '');
  const { run, busy, error } = useAction();
  const offset = clock.state === 'ok' ? clock.data.now.slice(19) || '+01:00' : '+01:00';
  // U9: dates from today. Before October the usual campaign (1-31 Oct, results 15 Nov); later in the
  // year the round opens today for three weeks and covers next year from the week after its results.
  const today = clock.state === 'ok' ? clock.data.now.slice(0, 10) : `${year}-01-01`;
  const late = today > `${year}-09-30`;
  const opens = late ? today : `${year}-10-01`;
  const closes = late ? addDays(today, 21) : `${year}-10-31`;
  const runs = late ? addDays(closes, 3) : `${year}-11-15`;
  const from = runs >= `${year + 1}-01-01` ? addDays(runs, 7) : `${year + 1}-01-01`;
  const create = () =>
    run('POST /api/rounds', {
      body: { kind: 'yearly', siteId: site, policyId: policy, covers: { from, to: `${year + 1}-12-31` }, opensAt: `${opens}T00:00:00${offset}`, closesAt: `${closes}T23:59:00${offset}`, runsAt: `${runs}T06:00:00${offset}` },
    });
  return (
    <section className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} aria-label={t('d.onb.yearlyRounds')}>
      <h3 style={{ margin: 0 }}>{t('d.onb.yearlyRounds')}</h3>
      {rounds.length ? (
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {rounds.map((r) => (
            <li key={r.id}>
              <a href={href('rounds', r.id)}>{l(r.name)}</a> <span className="pd-k">{t('d.onb.roundLine', { status: t(`d.onb.round.${r.status}`), spaces: r.capacity })}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="pd-k">{t('d.onb.noRounds')}</p>
      )}
      {ro || !c.sites.length || !policies.length ? null : (
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <label className="dk-field">
            <span className="pd-k">{t('d.onb.roundSite')}</span>
            <select className="pd-select" value={site} onChange={(e) => setSite(e.target.value)}>
              {c.sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="dk-field">
            <span className="pd-k">{t('d.onb.roundPolicy')}</span>
            <select className="pd-select" value={policy} onChange={(e) => setPolicy(e.target.value)}>
              {policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {l(p.name)}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="pd-btn pri" disabled={busy || !site || !policy} onClick={create}>
            {t('d.onb.createRound', { year: year + 1 })}
          </button>
          <span className="pd-k" style={{ flexBasis: '100%' }}>
            {t('d.onb.roundDates', { year })}
          </span>
          {error ? <span className="pd-error">{error}</span> : null}
        </div>
      )}
    </section>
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
                  <select className="pd-select" disabled={ro} value={m?.source ?? ''} onChange={(e) => set(k, e.target.value ? { source: e.target.value as HrFieldMapping['source'], ...(m?.column ? { column: m.column } : {}) } : null)}>
                    {SOURCES.map((s) => (
                      <option key={s} value={s}>
                        {t(`d.onb.src.${s || 'unset'}`)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>{m && m.source !== 'none' ? <input className="dk-input" disabled={ro} value={m.column ?? ''} placeholder={t('d.onb.columnPh')} onChange={(e) => set(k, { ...m, column: e.target.value })} /> : <span className="pd-k">–</span>}</td>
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

// --- 9. Staff -------------------------------------------------------------------------------

function StaffStep({ v }: { v: OnboardingView }) {
  const { t } = useI18n();
  const ro = useReadOnly();
  const s = v.steps.find((x) => x.id === 'employees')!;
  const [open, setOpen] = useState(true);
  return (
    <>
      <section className="pd-card" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <span>{t('d.onb.staffNow', { n: fmtNum(s.counts.employees ?? 0, 'fr'), q: s.counts.toPlace ?? 0 })}</span>
        <a className="pd-btn" href={href('employees')}>
          {t('d.onb.openEmployees')}
        </a>
      </section>
      {ro ? null : open ? <Upload onClose={() => setOpen(false)} /> : (
        <button type="button" className="pd-btn pri" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(true)}>
          {t('d.employees.upload')}
        </button>
      )}
    </>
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
                <a href={href('onboarding', s.id)}>{t(`d.onb.step.${s.id}`)}</a>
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
                  <a href={href('onboarding', s.id)}>{t(`d.onb.step.${s.id}`)}</a>: {text(p)}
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
