import type { ReactNode } from 'react';
import { cantonHolidays, COMPANY_MODULES, companyConfigOf, configSources, modulesOf, fmtChf, formatToday, type CompanyConfig, type Lang, type Localized } from '@pareto/parking';
import type { CompanySetup } from '@pareto/parking/contract';
import { href, useI18n } from '@pareto/parking-ui';
import { Onboarding } from './Onboarding.js';
import { fmtDate } from '../lib/format.js';

/** Top-level keys in the order the page shows them, grouped as onboarding (T16) will ask for them. */
export const CONFIG_GROUPS: { id: string; keys: (keyof CompanyConfig)[] }[] = [
  // 10 Dec: daily round time, leftover deadline, days to accept and tie-break are set on each tier policy.
  { id: 'calendar', keys: ['timezone', 'workdays', 'holidayCalendar', 'deskReviewWorkingDays', 'slotTypes', 'release', 'shiftSlotsOpenToAll'] },
  { id: 'eligibility', keys: ['exclusionZone', 'reducedMobility', 'trustedDeclarations', 'shiftArrivalBufferMin', 'surveyRequired', 'hrFields'] },
  { id: 'money', keys: ['releaseCredit', 'visitor', 'occasionalDaysForSubsidyHolders', 'quotaGroups', 'spaceValuePerYearChf'] },
  { id: 'rounds', keys: ['renewalTier', 'departmentFloorPct', 'carpool'] },
  { id: 'insights', keys: ['badPt', 'siteAccess', 'workingWeeksPerYear', 'defaultSiteId', 'mainCarParkId'] },
];

/**
 * Tool settings kept out of Company setup (Cyprien 10 Dec): presentation and tuning of the tool,
 * not company choices. They stay in the configuration with the tool defaults; the desk does not edit them.
 */
export const TOOL_ONLY_KEYS: (keyof CompanyConfig)[] = ['privacyThreshold', 'shuttle', 'geocoders'];
/** Sub-values hidden the same way ("badPt.noUsablePtRatio"). */
export const TOOL_ONLY_SUBS = new Set(['badPt.noUsablePtRatio']);

/** A configuration value without its tool-only sub-values. */
export function companyPart(k: string, v: unknown): unknown {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([sub]) => !TOOL_ONLY_SUBS.has(`${k}.${sub}`)));
}

type T = (k: string, p?: Record<string, string | number>) => string;

/** A label from a key, or the key itself when the dictionary has none (never a raw "d.cfg…" on screen). */
function word(t: T, k: string, raw: string): string {
  const s = t(k);
  return s === k ? raw : s;
}

/** A sub-value's name ("maxWalkMin" → "Max walking time (min)"). */
export function subLabel(t: T, sub: string): string {
  return word(t, `d.cfg.f.${sub}`, sub);
}

/**
 * N4b: a configuration value in words: yes/no, choices by their label, weekdays by name, site and
 * car park ids by name, sub-values with their own names. No raw keys on screen.
 */
export function valueWords(k: string, v: unknown, c: CompanySetup, t: T, lang: Lang): string {
  const one = (path: string, x: unknown): string => {
    if (x === null || x === undefined) return '–';
    if (typeof x === 'boolean') return t(x ? 'd.cfg.yes' : 'd.cfg.no');
    if (typeof x === 'number') return /chf/i.test(path) ? fmtChf(x) : String(x);
    if (typeof x === 'string') {
      if (/^\d{4}-\d\d-\d\d$/.test(x)) return fmtDate(x, lang);
      const site = c.sites.find((y) => y.id === x);
      if (site) return site.name;
      const park = c.carParks.find((y) => y.id === x);
      if (park) return park.name;
      if (WEEKDAY.includes(x)) return weekdayName(x, lang);
      if (k === 'trustedDeclarations') return word(t, `d.declared.${x}`, x);
      return word(t, `d.onb.enum.${x}`, word(t, `d.onb.src.${x}`, x));
    }
    if (Array.isArray(x)) {
      if (!x.length) return '–';
      return x
        .map((y) => {
          if (y && typeof y === 'object' && 'label' in y) {
            const sl = y as { label: Localized; from: string; to: string; weight?: number };
            return `${sl.label[lang] ?? sl.label.fr} ${sl.from}–${sl.to}${typeof sl.weight === 'number' && sl.weight !== 1 ? ` ×${sl.weight}` : ''}`;
          }
          if (y && typeof y === 'object' && 'name' in y) {
            const q = y as { name: Localized; perMonth?: number; perYear?: number };
            return `${q.name[lang] ?? q.name.fr}${q.perMonth ? ` ${q.perMonth}/${word(t, 'd.cfg.month', 'm')}` : ''}${q.perYear ? ` ${q.perYear}/${word(t, 'd.cfg.year', 'y')}` : ''}`;
          }
          return one(path, y);
        })
        .join(', ');
    }
    if (typeof x === 'object') {
      const e = Object.entries(x as Record<string, unknown>).filter(([, y]) => y !== undefined);
      if (!e.length) return '–';
      // HR mapping: "Department: Staff file column «Department»".
      if (k === 'hrFields')
        return e
          .map(([f, m]) => {
            const mm = m as { source: string; column?: string };
            return `${word(t, `d.onb.hr.${f}`, f)}: ${word(t, `d.onb.src.${mm.source}`, mm.source)}${mm.column ? ` «${mm.column}»` : ''}`;
          })
          .join(' · ');
      return e.map(([sub, y]) => `${subLabel(t, sub)}: ${y && typeof y === 'object' && !Array.isArray(y) ? Object.entries(y as Record<string, unknown>).map(([a, b]) => `${one(a, a)} ${one(a, b)}`).join(', ') : one(sub, y)}`).join(' · ');
    }
    return String(x);
  };
  return one(k, v);
}

const WEEKDAY = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
function weekdayName(d: string, lang: Lang): string {
  // 7 Dec 2026 is a Monday.
  const date = new Date(Date.UTC(2026, 11, 7 + WEEKDAY.indexOf(d)));
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : `${lang}-CH`, { weekday: 'short', timeZone: 'UTC' }).format(date);
}

/** Where a value is changed in onboarding. */
export function stepOf(k: keyof CompanyConfig): string {
  if (k === 'slotTypes' || k === 'release' || k === 'shiftSlotsOpenToAll') return 'slots';
  if (k === 'hrFields') return 'hr';
  if (k === 'holidayCalendar' || k === 'defaultSiteId') return 'sites';
  if (k === 'mainCarParkId') return 'carParks';
  if (k === 'quotaGroups') return 'offers';
  return 'rules';
}

/** D3 (N4b): the old Configuration screen is now the "All values" tab of Company setup. */
export function CompanyConfigScreen() {
  return <Onboarding step="values" />;
}

/**
 * The "All values" tab of Company setup: every company value in words, grouped, each linked to the
 * step that changes it. "Tool default" shows only where the company has not set the value.
 */
export function ConfigValues({ c }: { c: CompanySetup }) {
  const { t, lang } = useI18n();
  const config = companyConfigOf(c.company);
  const rows = configSources(c.company);
  const year = Number(formatToday().slice(0, 4));
  const canton = config.holidayCalendar.canton;
  const holidays = canton ? cantonHolidays(canton, year) : [];
  const cell = (k: keyof CompanyConfig): ReactNode => {
    const mine = rows.filter((r) => r.path === k || r.path.startsWith(`${k}.`));
    const isDefault = mine.length > 0 && mine.every((r) => r.source === 'toolDefault');
    return (
      <tr key={k}>
        <th scope="row">
          <a href={href('onboarding', stepOf(k))}>{t(`d.cfg.k.${k}`)}</a>
        </th>
        <td>
          {valueWords(k, companyPart(k, config[k]), c, t, lang)}
          {isDefault ? <span className="pd-k"> ({t('d.cfg.isDefault')})</span> : null}
        </td>
      </tr>
    );
  };
  const mods = modulesOf(c.company.config);
  return (
    <>
      <section className="pd-card dk-values">
        <h2 style={{ marginTop: 0 }}>{t('d.mod.title')}</h2>
        <table className="pd-table" style={{ width: '100%' }}>
          <tbody>
            {COMPANY_MODULES.map((m) => (
              <tr key={m}>
                <th scope="row">
                  <a href={href('onboarding', 'company')}>{t(`d.mod.${m}`)}</a>
                </th>
                <td>{t(mods[m] ? 'd.mod.on' : 'd.mod.off')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {CONFIG_GROUPS.map((g) => (
        <section key={g.id} className="pd-card dk-values">
          <h2 style={{ marginTop: 0 }}>{t(`d.cfg.g.${g.id}`)}</h2>
          <table className="pd-table" style={{ width: '100%' }}>
            <tbody>{g.keys.map(cell)}</tbody>
          </table>
          {g.id === 'calendar' && canton ? (
            <p className="pd-k">
              {t('d.cfg.holidays', { canton, year })} {holidays.map((d) => fmtDate(d, lang)).join(', ')}
            </p>
          ) : null}
        </section>
      ))}
      <p className="pd-k">{t('d.cfg.offersNote')}</p>
    </>
  );
}
