import { useState, type ReactNode } from 'react';
import { href, LangSwitch, MockBanner, Show, useApi, useHashPath, useI18n, useRoute, Wordmark } from '@pareto/parking-ui';
import { useAction } from './lib/data.js';
import { ReadOnlyBanner } from './components/ReadOnlyBanner.js';
import { fmtDate, fmtDateTime } from './lib/format.js';
import { Inbox } from './screens/Inbox.js';
import { RequestDetail } from './screens/RequestDetail.js';
import { Rounds } from './screens/Rounds.js';
import { OutboxScreen } from './screens/Campaign.js';
import { ParkingSetup } from './screens/ParkingSetup.js';
import { Offers } from './screens/Offers.js';
import { Employees } from './screens/Employees.js';
import { Crews } from './screens/Crews.js';
import { CompanyConfigScreen } from './screens/CompanyConfig.js';
import { Onboarding } from './screens/Onboarding.js';
import { Person } from './screens/Person.js';
import { SearchBox } from './components/SearchBox.js';
import { companyConfigOf, hiddenRuleFields } from '@pareto/parking';
import { HiddenRuleFields } from './components/RulesBuilder.js';
import { REPORT_SCREENS } from './reports/index.js';
import { Reception } from './screens/Reception.js';
import { DeskUsers } from './screens/DeskUsers.js';
import { TravelPolicyScreen } from './screens/fleet/TravelPolicy.js';
import { FleetReportScreen } from './screens/fleet/FleetReport.js';
import { FleetCalendarScreen } from './screens/fleet/FleetCalendar.js';
import { VehiclesScreen } from './screens/fleet/Vehicles.js';
import { TripsClaims } from './screens/fleet/TripsClaims.js';
import { areaOfPath, useAccess } from './lib/roles.js';
import { LogContactButton } from './components/LogContact.js';

/** The left menu, A1 to A10 (spec order of the mockups). W4 owns this shell; W5 adds its routes in reports/. */
const MENU: { path: string; key: string }[] = [
  { path: 'inbox', key: 'd.nav.inbox' },
  { path: 'rounds', key: 'd.nav.rounds' },
  { path: 'occupancy', key: 'd.nav.occupancy' },
  { path: 'insights', key: 'd.nav.insights' },
  { path: 'modal-split', key: 'd.nav.modalSplit' },
  { path: 'offers', key: 'd.nav.offers' },
  { path: 'setup', key: 'd.nav.setup' },
  { path: 'employees', key: 'd.nav.employees' },
  { path: 'crews', key: 'd.nav.crews' },
  { path: 'outbox', key: 'd.nav.outbox' },
  { path: 'finance', key: 'd.nav.finance' },
  { path: 'payroll', key: 'd.nav.payroll' },
  { path: 'company', key: 'd.nav.company' },
  { path: 'fleet', key: 'd.nav.fleet' },
  { path: 'fleet-vehicles', key: 'd.nav.fleetVehicles' },
  { path: 'travel', key: 'd.nav.tripsClaims' },
  { path: 'fleet-report', key: 'd.nav.fleetReport' },
  { path: 'travel-policy', key: 'd.nav.travelPolicy' },
  { path: 'onboarding', key: 'd.nav.onboarding' },
  { path: 'reception', key: 'd.nav.reception' },
  { path: 'users', key: 'd.nav.users' },
];

const SCREENS: Record<string, (p: { rest: string[] }) => ReactNode> = {
  inbox: () => <Inbox />,
  requests: ({ rest }) => <RequestDetail id={rest[0] ?? ''} />,
  rounds: ({ rest }) => <Rounds id={rest[0]} tab={rest[1]} />,
  outbox: () => <OutboxScreen />,
  setup: () => <ParkingSetup />,
  offers: ({ rest }) => <Offers id={rest[0]} />,
  employees: () => <Employees />,
  crews: () => <Crews />,
  company: () => <CompanyConfigScreen />,
  travel: () => <TripsClaims />,
  'fleet-report': () => <FleetReportScreen />,
  'travel-policy': () => <TravelPolicyScreen />,
  fleet: () => <FleetCalendarScreen />,
  'fleet-vehicles': ({ rest }) => <VehiclesScreen id={rest[0]} />,
  onboarding: ({ rest }) => <Onboarding step={rest[0]} />,
  reception: () => <Reception />,
  users: () => <DeskUsers />,
  people: ({ rest }) => <Person id={rest[0] ?? ''} />,
  ...REPORT_SCREENS,
};

/** Signed in as a desk user, or jump to the employee app as one of the employees. */
function UserSwitch({ meUrl }: { meUrl: (as: string) => string }) {
  const { user, setUser } = useApi();
  const users = useRoute('GET /api/demo/users', {});
  const { t } = useI18n();
  return (
    <Show res={users}>
      {(u) => (
        <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {t('c.signedInAs')}
          <select
            className="pd-select"
            value={user}
            onChange={(e) => {
              const v = e.target.value;
              if (u.desk.some((d) => d.id === v)) setUser(v);
              else location.href = meUrl(v);
            }}
          >
            <optgroup label={t('c.desk')}>
              {u.desk.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {t(`d.role.${d.role}`)}
                  {d.readOnly ? ` (${t('d.readOnlyShort')})` : ''}
                </option>
              ))}
            </optgroup>
            <optgroup label={t('d.openAsEmployee')}>
              {u.employees.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} · {x.department}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      )}
    </Show>
  );
}

/** Hides, in every rules builder, the HR fields the company does not have (C1). */
function HiddenFields({ children }: { children: ReactNode }) {
  const company = useRoute('GET /api/company', {});
  const hidden = company.state === 'ok' ? hiddenRuleFields(companyConfigOf(company.data.company)) : new Set<never>();
  return <HiddenRuleFields.Provider value={hidden}>{children}</HiddenRuleFields.Provider>;
}

/** The company's name from its data (C1: no demo name in code). */
function CompanyName() {
  const company = useRoute('GET /api/company', {});
  return company.state === 'ok' ? <> · {company.data.company.name}</> : null;
}

/** The demo's clock: shows it, moves it (rounds whose time passed then run), or resets the demo. */
function Clock() {
  const clock = useRoute('GET /api/demo/clock', {});
  const company = useRoute('GET /api/company', {});
  // Five minutes after the company's daily round (C1: CompanyConfig.dailyRoundAt).
  const roundAt = company.state === 'ok' ? companyConfigOf(company.data.company).dailyRoundAt : '15:00';
  const afterRound = `${roundAt.slice(0, 3)}${String(Math.min(59, Number(roundAt.slice(3, 5)) + 5)).padStart(2, '0')}`;
  const { t, lang } = useI18n();
  const { run, busy, error } = useAction();
  const [ran, setRan] = useState<string[] | null>(null);
  const move = async (now: string) => {
    const r = await run('POST /api/demo/clock', { body: { now } });
    if (r) setRan(r.ran ?? []);
  };
  return (
    <Show res={clock}>
      {(c) => {
        const day = c.now.slice(0, 10);
        const offset = c.now.slice(19) || '+01:00';
        const at = (d: string, hhmm: string) => `${d}T${hhmm}:00${offset}`;
        const next = new Date(`${day}T12:00:00Z`);
        next.setUTCDate(next.getUTCDate() + (next.getUTCDay() === 5 ? 3 : next.getUTCDay() === 6 ? 2 : 1));
        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="pd-k">
              {t('d.clock')}: <b style={{ color: 'var(--text)' }}>{fmtDateTime(c.now, lang)}</b>
            </span>
            <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              <button type="button" className="pd-btn dk-small" disabled={busy} onClick={() => move(at(day, afterRound))} title={t('d.clockRoundAtTitle', { time: afterRound })}>
                {t('d.clockRoundAt', { time: afterRound })}
              </button>
              <button type="button" className="pd-btn dk-small" disabled={busy} onClick={() => move(at(next.toISOString().slice(0, 10), '07:30'))}>
                {t('d.clockNext', { day: fmtDate(next.toISOString().slice(0, 10), lang, 0) })}
              </button>
              <button type="button" className="pd-btn dk-small" disabled={busy} onClick={() => run('POST /api/demo/reset', {}).then(() => setRan(null))}>
                {t('d.clockReset')}
              </button>
            </span>
            {ran ? <span className="pd-k">{ran.length ? t('d.clockRan', { n: ran.length }) : t('d.clockNone')}</span> : null}
            {error ? <span className="pd-error">{error}</span> : null}
          </div>
        );
      }}
    </Show>
  );
}

/** P8: a screen the signed-in role does not see (a link from elsewhere, or a role switch). */
function NotForRole({ first }: { first?: { path: string; key: string } }) {
  const { t } = useI18n();
  const me = useRoute('GET /api/me', {});
  const role = me.state === 'ok' && me.data.kind === 'desk' ? t(`d.role.${me.data.user.role}`) : '';
  return (
    <section className="pd-card" role="note" data-testid="not-for-role">
      <p style={{ margin: 0 }}>{t('d.p8.notForRole', { role })}</p>
      {first ? (
        <p style={{ margin: '8px 0 0' }}>
          <a href={href(first.path)}>{t('d.p8.notForRoleGo', { screen: t(first.key) })}</a>
        </p>
      ) : null}
    </section>
  );
}

export function App() {
  const [hashFirst, ...rest] = useHashPath();
  const { t } = useI18n();
  const { mock } = useApi();
  // P8: the menu and the screens follow the role (ROLE_ACCESS); a screen the role does not see says so.
  const access = useAccess();
  const menu = access ? MENU.filter((m) => access.see.includes(areaOfPath(m.path))) : [];
  // No screen in the URL: the role's first screen (reception lands on Reception).
  const first = hashFirst || (menu[0]?.path ?? 'inbox');
  const path = SCREENS[first] ? first : (menu[0]?.path ?? 'inbox');
  // Nothing until the role is known, so no screen asks for what the role may not see.
  const screen = !access ? () => null : access.see.includes(areaOfPath(path)) ? SCREENS[path]! : () => <NotForRole first={menu[0]} />;
  const active = path === 'requests' ? 'inbox' : path === 'people' ? 'employees' : path;
  const meBase = import.meta.env.DEV ? `${location.protocol}//${location.hostname}:5178/` : '../me/';
  const meUrl = (as?: string) => {
    const q = new URLSearchParams();
    if (mock) q.set('mock', '1');
    if (as) q.set('as', as);
    const s = q.toString();
    return `${meBase}${s ? `?${s}` : ''}`;
  };
  return (
    <div className="desk">
      <nav className="desk-nav" aria-label={t('d.app')}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 12px 4px' }}>
          <Wordmark />
          <LangSwitch />
        </div>
        <div className="pd-k" style={{ padding: '0 12px 18px' }}>
          {t('d.app')}
          <CompanyName />
        </div>
        {menu.map((m) => (
          <a key={m.path} href={href(m.path)} aria-current={m.path === active ? 'page' : undefined}>
            {t(m.key)}
          </a>
        ))}
        <div className="foot">
          <UserSwitch meUrl={meUrl} />
          <Clock />
          <span className="pd-k">
            {t('d.switchTo')} <a href={meUrl()}>{t('d.employeeView')}</a>
          </span>
          <span className="pd-k" style={{ fontSize: 10 }}>
            {t('c.credit')}
            <br />
            Data: opentransportdata.swiss
          </span>
        </div>
      </nav>
      <HiddenFields>
        <main className="desk-main">
          {access?.see.includes('people') ? (
            <div className="dk-topbar">
              <SearchBox />
              <LogContactButton />
            </div>
          ) : null}
          <MockBanner />
          <ReadOnlyBanner />
          {screen({ rest })}
        </main>
      </HiddenFields>
    </div>
  );
}
