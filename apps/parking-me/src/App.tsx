import { useEffect, type ReactNode } from 'react';
import { DeskViewBanner, href, ME_USER_KEY, MockBanner, UnreadBadge, useCompanyGuard, useHashPath, useI18n, useRoute, Wordmark } from '@pareto/parking-ui';
import { TodayScreen } from './screens/Home.js';
import { CommuteScreen } from './screens/Commute.js';
import { BenefitsScreen } from './screens/Benefits.js';
import { TripsTab } from './screens/trips/Trips.js';
import { MeScreen } from './screens/Me.js';
import { canonical, ScreenPathProvider, SIDE_GROUPS, sideOf, TAB_IDS, to, type SideId, type TabId } from './lib/nav.js';
import { useWide } from './lib/layout.js';
import { useWaiting, type Waiting } from './lib/waiting.js';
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

/** The bottom tab's badge: what waits on me in that place (lib/waiting.ts). Today has none. */
function TabBadge({ tab, w }: { tab: TabId; w: Waiting }) {
  const { t } = useI18n();
  const n = tab === 'benefits' ? w.requests : tab === 'commute' ? w.carpool : tab === 'trips' ? w.claims : 0;
  return n ? <UnreadBadge n={n} label={t('m.dk.waitingN', { n })} /> : null;
}

/**
 * The computer's sidebar: 7 items in 3 groups, each with what waits on me there, and me at the
 * bottom (the Me menu: something changed, survey, settings, language).
 */
function Sidebar({ path, w }: { path: string[]; w: Waiting }) {
  const { t } = useI18n();
  const mods = useModules();
  const on = sideOf(path);
  const me = useRoute('GET /api/me', {});
  const company = useRoute('GET /api/company', {});
  const e = me.state === 'ok' && me.data.kind === 'employee' ? me.data.employee : null;
  const site = e && company.state === 'ok' ? company.data.sites.find((s) => s.id === e.siteId)?.name : undefined;
  const initials = e ? `${e.firstName?.[0] ?? ''}${e.lastName?.[0] ?? ''}`.toUpperCase() : '·';
  const item: Record<SideId, { href: string; badge: number; icon: Parameters<typeof TabIcon>[0]['tab'] }> = {
    today: { href: to.today(), badge: 0, icon: 'today' },
    ask: { href: to.offers(), badge: 0, icon: 'ask' },
    mine: { href: to.myBenefits(), badge: w.requests, icon: 'mine' },
    commute: { href: to.commute(), badge: 0, icon: 'commute' },
    carpool: { href: to.carpool(), badge: w.carpool, icon: 'carpool' },
    trips: { href: to.trips(), badge: w.claims, icon: 'trips' },
    messages: { href: to.messages(), badge: w.messages, icon: 'messages' },
  };
  // 14 Dec: no parking, no My benefits (permits, subsidies). JM task 2: Ask for stays (work and visitor requests need no parking).
  const shown = (id: SideId) => (id !== 'carpool' || mods.carpool) && (id !== 'mine' || mods.parking);
  return (
    <nav className="me-side" aria-label="Pendular">
      <a className="me-side-logo" href={to.today()}>
        <Wordmark size={18} />
      </a>
      {SIDE_GROUPS.map((g, i) => (
        <div key={i} className="me-side-group">
          {g.filter(shown).map((id) => (
            <a key={id} href={item[id].href} aria-current={on === id ? 'page' : undefined} title={t(`m.dk.side.${id}`)} data-testid={`side-${id}`}>
              <TabIcon tab={item[id].icon} />
              <span className="me-side-l">{t(`m.dk.side.${id}`)}</span>
              {item[id].badge ? <UnreadBadge n={item[id].badge} label={t('m.dk.waitingN', { n: item[id].badge })} /> : null}
            </a>
          ))}
        </div>
      ))}
      <a className="me-side-me" href={to.me()} aria-current={path[0] === 'me' && path[1] !== 'messages' ? 'page' : undefined} title={t('m.me.title')} data-testid="me-button">
        <span className="me-mebtn-i me-side-av">{initials}</span>
        <span className="me-side-who">
          <b>{e ? `${e.firstName} ${e.lastName}` : t('m.me.title')}</b>
          {site ? <span className="pd-k">{site}</span> : null}
        </span>
      </a>
    </nav>
  );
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
  // S1: a browser kept from another company signs in again.
  useCompanyGuard(ME_USER_KEY);
  const raw = useHashPath();
  const path = canonical(raw);
  const { t } = useI18n();
  // Old addresses keep working; the address bar shows the new one.
  const target = href(...path);
  useEffect(() => {
    if (location.hash && location.hash.split('?')[0] !== target) history.replaceState(null, '', `${location.pathname}${location.search}${target}`);
  }, [target]);
  const first = path[0] as TabId | 'me';
  const wide = useWide();
  const w = useWaiting();
  const mods = useModules();
  const screen = <ScreenPathProvider path={path}>{(SCREENS[first] ?? SCREENS.today)()}</ScreenPathProvider>;
  if (wide)
    return (
      <div className="me me-wide">
        <Sidebar path={path} w={w} />
        <div className="me-wide-col">
          <MockBanner />
          <DeskBanner />
          <main className="me-main">{screen}</main>
        </div>
      </div>
    );
  return (
    <div className="me">
      <MockBanner />
      <DeskBanner />
      <div className="me-top">
        <Wordmark size={17} />
        <MeButton on={first === 'me'} />
      </div>
      <main className="me-main">{screen}</main>
      <nav className="me-tabs" aria-label="Pendular">
        {TAB_IDS.filter((tab) => tab !== 'benefits' || mods.parking).map((tab) => (
          <a key={tab} href={href(tab)} aria-current={tab === first ? 'page' : undefined}>
            <TabIcon tab={tab} />
            <span className="me-tab-l">
              {t(`m.tab.${tab}`)}
              <TabBadge tab={tab} w={w} />
            </span>
          </a>
        ))}
      </nav>
    </div>
  );
}
