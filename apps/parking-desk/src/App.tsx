import type { ReactNode } from 'react';
import { href, LangSwitch, Show, useApi, useHashPath, useI18n, useRoute, Wordmark } from '@pareto/parking-ui';
import { Inbox } from './screens/Inbox.js';
import { RequestDetail } from './screens/RequestDetail.js';
import { Rounds } from './screens/Rounds.js';
import { ParkingSetup } from './screens/ParkingSetup.js';
import { Offers } from './screens/Offers.js';
import { Employees } from './screens/Employees.js';
import { REPORT_SCREENS } from './reports/index.js';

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
  { path: 'finance', key: 'd.nav.finance' },
];

const SCREENS: Record<string, (p: { rest: string[] }) => ReactNode> = {
  inbox: () => <Inbox />,
  requests: ({ rest }) => <RequestDetail id={rest[0] ?? ''} />,
  rounds: ({ rest }) => <Rounds id={rest[0]} />,
  setup: () => <ParkingSetup />,
  offers: ({ rest }) => <Offers id={rest[0]} />,
  employees: () => <Employees />,
  ...REPORT_SCREENS,
};

function UserSwitch() {
  const { user, setUser } = useApi();
  const users = useRoute('GET /api/demo/users', {});
  const { t } = useI18n();
  return (
    <Show res={users}>
      {(u) => (
        <label className="pd-k" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {t('c.signedInAs')}
          <select className="pd-select" value={user} onChange={(e) => setUser(e.target.value)}>
            {u.desk.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.role}
              </option>
            ))}
          </select>
        </label>
      )}
    </Show>
  );
}

function Clock() {
  const clock = useRoute('GET /api/demo/clock', {});
  const { t, lang } = useI18n();
  return (
    <Show res={clock}>
      {(c) => (
        <span className="pd-k">
          {t('d.clock')}: {new Date(c.now).toLocaleString(lang === 'en' ? 'en-CH' : `${lang}-CH`, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' })}
        </span>
      )}
    </Show>
  );
}

export function App() {
  const [first = 'inbox', ...rest] = useHashPath();
  const { t } = useI18n();
  const { mock } = useApi();
  const screen = SCREENS[first] ?? SCREENS.inbox!;
  const active = first === 'requests' ? 'inbox' : first;
  const meUrl = `${import.meta.env.DEV ? 'http://localhost:5178/' : '../me/'}${mock ? '?mock=1' : ''}`;
  return (
    <div className="desk">
      <nav className="desk-nav" aria-label={t('d.app')}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 12px 4px' }}>
          <Wordmark />
          <LangSwitch />
        </div>
        <div className="pd-k" style={{ padding: '0 12px 18px' }}>
          {t('d.app')} · Demo SA
        </div>
        {MENU.map((m) => (
          <a key={m.path} href={href(m.path)} aria-current={m.path === active ? 'page' : undefined}>
            {t(m.key)}
          </a>
        ))}
        <div className="foot">
          <UserSwitch />
          <Clock />
          <span className="pd-k">
            {t('d.switchTo')} <a href={meUrl}>{t('d.employeeView')}</a>
          </span>
          {mock ? <span className="pd-banner">{t('c.mock')}</span> : null}
          <span className="pd-k" style={{ fontSize: 10 }}>
            {t('c.credit')}
            <br />
            Data: opentransportdata.swiss
          </span>
        </div>
      </nav>
      <main className="desk-main">{screen({ rest })}</main>
    </div>
  );
}
