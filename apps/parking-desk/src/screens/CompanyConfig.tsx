import type { ReactNode } from 'react';
import { cantonHolidays, companyConfigOf, configSources, fmtChf, formatToday, type CompanyConfig, type Lang, type Localized } from '@pareto/parking';
import type { CompanySetup } from '@pareto/parking/contract';
import { ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';
import { fmtDate } from '../lib/format.js';

/** Top-level keys in the order the page shows them, grouped as onboarding (T16) will ask for them. */
export const CONFIG_GROUPS: { id: string; keys: (keyof CompanyConfig)[] }[] = [
  { id: 'calendar', keys: ['timezone', 'workdays', 'holidayCalendar', 'dailyRoundAt', 'leftoversUntil', 'acceptWithinDays', 'deskReviewWorkingDays', 'slotTypes', 'release', 'shiftSlotsOpenToAll'] },
  { id: 'eligibility', keys: ['exclusionZone', 'reducedMobility', 'trustedDeclarations', 'shiftArrivalBufferMin', 'surveyRequired', 'hrFields'] },
  { id: 'money', keys: ['releaseCredit', 'visitor', 'occasionalDaysForSubsidyHolders', 'quotaGroups', 'spaceValuePerYearChf'] },
  { id: 'rounds', keys: ['tieBreak', 'renewalTier', 'departmentFloorPct', 'carpool'] },
  { id: 'insights', keys: ['badPt', 'workingWeeksPerYear', 'privacyThreshold', 'shuttle', 'geocoders', 'defaultSiteId', 'mainCarParkId'] },
];

/** A value as one short line: times and numbers as they are, lists joined, objects as key: value. */
export function showValue(v: unknown, lang: Lang, path = ''): string {
  if (v === null || v === undefined) return '–';
  if (typeof v === 'boolean') return v ? '✓' : '✗';
  if (typeof v === 'number') return /chf/i.test(path) ? fmtChf(v) : String(v);
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) {
    if (v.length === 0) return '–';
    // A slot (T6): its name, hours and weight ("Morning 07:00–13:00 ×0.5").
    return v
      .map((x) => {
        if (!(x && typeof x === 'object' && 'label' in x)) return showValue(x, lang);
        const s = x as { label: Localized; from: string; to: string; weight?: number };
        return `${s.label[lang] ?? s.label.fr} ${s.from}–${s.to}${typeof s.weight === 'number' && s.weight !== 1 ? ` ×${s.weight}` : ''}`;
      })
      .join(', ');
  }
  if (typeof v === 'object') {
    const e = Object.entries(v as Record<string, unknown>);
    if (e.length === 0) return '–';
    return e.map(([k, x]) => `${k}: ${x && typeof x === 'object' && !Array.isArray(x) ? Object.values(x as object).filter((y) => y !== undefined).join(' ') : showValue(x, lang, k)}`).join(' · ');
  }
  return String(v);
}

/**
 * A11 (C1): the company configuration, read only. Every company rule in one place, with where
 * each value comes from: the company's own configuration or the tool default. Offers, tiers and
 * exclusivity groups keep their own screens. T16 (onboarding) makes it editable.
 */
export function CompanyConfigScreen() {
  const res = useRoute('GET /api/company', {});
  return <Show res={res}>{(c) => <ConfigBody c={c} />}</Show>;
}

function ConfigBody({ c }: { c: CompanySetup }) {
  const { t, lang } = useI18n();
  const config = companyConfigOf(c.company);
  const rows = configSources(c.company);
  const own = rows.filter((r) => r.source === 'company').length;
  const year = Number(formatToday().slice(0, 4));
  const canton = config.holidayCalendar.canton;
  const holidays = canton ? cantonHolidays(canton, year) : [];
  const cell = (k: keyof CompanyConfig): ReactNode => {
    const mine = rows.filter((r) => r.path === k || r.path.startsWith(`${k}.`));
    const source = mine.every((r) => r.source === 'toolDefault') ? 'toolDefault' : mine.some((r) => r.source === 'legacySettings') ? 'legacySettings' : 'company';
    return (
      <tr key={k}>
        <th scope="row" style={{ textAlign: 'left', fontWeight: 500 }}>
          {t(`d.cfg.k.${k}`)}
          <div className="pd-k">
            <code>{k}</code>
          </div>
        </th>
        <td>{showValue(config[k], lang, k)}</td>
        <td>
          <span className={`pd-chip${source === 'company' ? ' on' : ''}`}>{t(`d.cfg.src.${source}`)}</span>
        </td>
      </tr>
    );
  };
  return (
    <>
      <ScreenHead id="A11" title={t('d.cfg.title')} sub={t('d.cfg.sub', { company: c.company.name, n: own, total: rows.length })} />
      <p className="pd-banner">{t('d.cfg.readOnly')}</p>
      {CONFIG_GROUPS.map((g) => (
        <section key={g.id} className="pd-card" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>{t(`d.cfg.g.${g.id}`)}</h2>
          <table className="pd-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th style={{ textAlign: 'left', width: '34%' }}>{t('d.cfg.col.rule')}</th>
                <th style={{ textAlign: 'left' }}>{t('d.cfg.col.value')}</th>
                <th style={{ textAlign: 'left', width: '16%' }}>{t('d.cfg.col.source')}</th>
              </tr>
            </thead>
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
