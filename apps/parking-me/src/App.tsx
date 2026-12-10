import { useEffect, type ReactNode } from 'react';
import { DeskViewBanner, href, MockBanner, UnreadBadge, useHashPath, useI18n, useRoute, Wordmark } from '@pareto/parking-ui';
import { TodayScreen } from './screens/Home.js';
import { CommuteScreen } from './screens/Commute.js';
import { BenefitsScreen } from './screens/Benefits.js';
import { TripsTab } from './screens/trips/Trips.js';
import { MeScreen } from './screens/Me.js';
import { canonical, ScreenPathProvider, TAB_IDS, type TabId } from './lib/nav.js';
import { TabIcon } from './lib/icons.js';
import { useModules } from './lib/modules.js';

/**
 * N8: four tabs (a tab is a place, never a verb) and the Me menu top right. Work trips always
 * shows (Cyprien, 10 Dec): planning a trip is useful on its own (CO2). The company's modules switch
 * off pool vehicles, travel claims and carpool inside the tabs (lib/modules.ts).
 */
const SCREENS: Record<TabId | 'me', () => ReactNode> = {
  today: () => <TodayScreen />,
  benefits: () => <BenefitsScreen />,
  commute: () => <CommuteScreen />,
  trips: () => <TripsTab />,
  me: () => <MeScreen />,
};

/** Unread desk messages on my requests: the Benefits tab's badge. */
function RequestsBadge() {
  const { t } = useI18n();
  const res = useRoute('GET /api/me/requests', {});
  const n = res.state === 'ok' ? res.data.reduce((a, r) => a + (r.unread ?? 0), 0) : 0;
  return n ? <UnreadBadge n={n} label={t('m.msg.tabUnread', { n })} /> : null;
}

/** Done trips with a refund left to claim: the Work trips tab's badge. */
function ClaimsBadge() {
  const { t } = useI18n();
  const mods = useModules();
  const res = useRoute('GET /api/me/home', { query: { days: 2 } });
  const n = mods.travelExpense && res.state === 'ok' ? (res.data.tripsToClaim ?? 0) : 0;
  return n ? <UnreadBadge n={n} label={t('m.cl.home', { n })} /> : null;
}

/** The round Me button: my initials, and a badge when the desk wrote outside any request. */
function MeButton({ on }: { on: boolean }) {
  const { t } = useI18n();
  const me = useRoute('GET /api/me', {});
  const thread = useRoute('GET /api/me/desk-thread', {});
  const e = me.state === 'ok' && me.data.kind === 'employee' ? me.data.employee : null;
  const initials = e ? `${e.firstName?.[0] ?? ''}${e.lastName?.[0] ?? ''}`.toUpperCase() : '·';
  const unread = thread.state === 'ok' ? thread.data.unread : 0;
  return (
    <a className="me-mebtn" href={href('me')} aria-current={on ? 'page' : undefined} aria-label={unread ? `${t('m.me.title')}, ${t('m.msg.homeUnread', { n: unread })}` : t('m.me.title')} data-testid="me-button">
      <span className="me-mebtn-i">{initials}</span>
      {unread ? <span className="me-mebtn-n">{unread}</span> : null}
    </a>
  );
}

/** Opened from the desk's person page: whose app it is, read only. */
function DeskBanner() {
  const me = useRoute('GET /api/me', {});
  const e = me.state === 'ok' && me.data.kind === 'employee' ? me.data.employee : null;
  return <DeskViewBanner name={e ? `${e.firstName} ${e.lastName}` : undefined} />;
}

export function App() {
  const raw = useHashPath();
  const path = canonical(raw);
  const { t } = useI18n();
  // Old addresses keep working; the address bar shows the new one.
  const target = href(...path);
  useEffect(() => {
    if (location.hash && location.hash.split('?')[0] !== target) history.replaceState(null, '', `${location.pathname}${location.search}${target}`);
  }, [target]);
  const first = path[0] as TabId | 'me';
  return (
    <div className="me">
      <MockBanner />
      <DeskBanner />
      <div className="me-top">
        <Wordmark size={17} />
        <MeButton on={first === 'me'} />
      </div>
      <main className="me-main">
        <ScreenPathProvider path={path}>{(SCREENS[first] ?? SCREENS.today)()}</ScreenPathProvider>
      </main>
      <nav className="me-tabs" aria-label="Pendular">
        {TAB_IDS.map((tab) => (
          <a key={tab} href={href(tab)} aria-current={tab === first ? 'page' : undefined}>
            <TabIcon tab={tab} />
            <span className="me-tab-l">
              {t(`m.tab.${tab}`)}
              {tab === 'benefits' ? <RequestsBadge /> : tab === 'trips' ? <ClaimsBadge /> : null}
            </span>
          </a>
        ))}
      </nav>
    </div>
  );
}
