import type { ReactNode } from 'react';
import { href, LangSwitch, MockBanner, Show, UnreadBadge, useApi, useHashPath, useI18n, useRoute, Wordmark } from '@pareto/parking-ui';
import { Home } from './screens/Home.js';
import { Commute } from './screens/Commute.js';
import { Offers } from './screens/Offers.js';
import { Book } from './screens/Book.js';
import { Requests } from './screens/Requests.js';
import { Survey } from './screens/Survey.js';
import { CarpoolScreen } from './screens/Carpool.js';
import { DeskThreadScreen, LifeEventsScreen } from './screens/DeskThread.js';
import { Settings } from './screens/News.js';
import { TripsScreen } from './screens/trips/Trips.js';
import { Claims } from './screens/Claims.js';

const TABS: { path: string; key: string }[] = [
  { path: 'home', key: 'm.tab.home' },
  { path: 'trips', key: 'm.tab.trips' },
  { path: 'commute', key: 'm.tab.commute' },
  { path: 'offers', key: 'm.tab.offers' },
  { path: 'book', key: 'm.tab.book' },
  { path: 'requests', key: 'm.tab.requests' },
];

const SCREENS: Record<string, () => ReactNode> = {
  home: () => <Home />,
  commute: () => <Commute />,
  offers: () => <Offers />,
  book: () => <Book />,
  requests: () => <Requests />,
  survey: () => <Survey />,
  carpool: () => <CarpoolScreen />,
  desk: () => <DeskThreadScreen />,
  changed: () => <LifeEventsScreen />,
  settings: () => <Settings />,
  trips: () => <TripsScreen />,
  claims: () => <Claims />,
};

/** F6/F7: the Claims tab shows once the claims screen is registered (F7). */
const tabs = () => (SCREENS.claims ? [...TABS, { path: 'claims', key: 'm.tab.claims' }] : TABS);

/**
 * The demo's role switcher: the six personas first, then a few others. Demo only (T14): it lists
 * colleagues' names, which no employee screen does; a real deployment signs people in instead.
 */
function PersonaSwitch() {
  const { user, setUser } = useApi();
  const { t } = useI18n();
  const users = useRoute('GET /api/demo/users', {});
  return (
    <Show res={users}>
      {(u) => (
        <select className="pd-select" aria-label={t('m.persona')} title={t('m.personaDemoOnly')} value={user} onChange={(e) => setUser(e.target.value)} style={{ maxWidth: 190 }}>
          <optgroup label={t('m.personaDemoOnly')}>
            {u.employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
                {e.persona ? ` · ${e.persona}` : ''}
              </option>
            ))}
          </optgroup>
        </select>
      )}
    </Show>
  );
}

/** T18: unread desk messages across my requests, on the Requests tab. */
function RequestsBadge() {
  const { t } = useI18n();
  const res = useRoute('GET /api/me/requests', {});
  const n = res.state === 'ok' ? res.data.reduce((a, r) => a + (r.unread ?? 0), 0) : 0;
  return n ? (
    <>
      {' '}
      <UnreadBadge n={n} label={t('m.msg.tabUnread', { n })} />
    </>
  ) : null;
}

export function App() {
  const [first = 'home'] = useHashPath();
  const { t } = useI18n();
  const { mock } = useApi();
  const screen = SCREENS[first] ?? SCREENS.home!;
  return (
    <div className="me">
      <MockBanner />
      <div className="me-top">
        <Wordmark size={17} />
        <PersonaSwitch />
        <LangSwitch />
      </div>
      <main className="me-main">{screen()}</main>
      <nav className="me-tabs" aria-label="Pendular">
        {tabs().map((tab) => (
          <a key={tab.path} href={href(tab.path)} aria-current={tab.path === first ? 'page' : undefined}>
            {t(tab.key)}
            {tab.path === 'requests' ? <RequestsBadge /> : null}
          </a>
        ))}
      </nav>
    </div>
  );
}
