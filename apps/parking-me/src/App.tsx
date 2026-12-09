import type { ReactNode } from 'react';
import { href, LangSwitch, Show, useApi, useHashPath, useI18n, useRoute, Wordmark } from '@pareto/parking-ui';
import { Home } from './screens/Home.js';
import { Commute } from './screens/Commute.js';
import { Offers } from './screens/Offers.js';
import { Book } from './screens/Book.js';
import { Requests } from './screens/Requests.js';
import { Survey } from './screens/Survey.js';

const TABS: { path: string; key: string }[] = [
  { path: 'home', key: 'm.tab.home' },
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
};

/** The demo's role switcher: the six personas first, then a few others. */
function PersonaSwitch() {
  const { user, setUser } = useApi();
  const { t } = useI18n();
  const users = useRoute('GET /api/demo/users', {});
  return (
    <Show res={users}>
      {(u) => (
        <select className="pd-select" aria-label={t('m.persona')} value={user} onChange={(e) => setUser(e.target.value)} style={{ maxWidth: 190 }}>
          {u.employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
              {e.persona ? ` · ${e.persona}` : ''}
            </option>
          ))}
        </select>
      )}
    </Show>
  );
}

export function App() {
  const [first = 'home'] = useHashPath();
  const { t } = useI18n();
  const { mock } = useApi();
  const screen = SCREENS[first] ?? SCREENS.home!;
  return (
    <div className="me">
      <div className="me-top">
        <Wordmark size={17} />
        <PersonaSwitch />
        <LangSwitch />
      </div>
      {mock ? <div className="pd-banner" style={{ margin: '8px 16px 0' }}>{t('c.mock')}</div> : null}
      <main className="me-main">{screen()}</main>
      <nav className="me-tabs" aria-label="Pendular">
        {TABS.map((tab) => (
          <a key={tab.path} href={href(tab.path)} aria-current={tab.path === first ? 'page' : undefined}>
            {t(tab.key)}
          </a>
        ))}
      </nav>
    </div>
  );
}
