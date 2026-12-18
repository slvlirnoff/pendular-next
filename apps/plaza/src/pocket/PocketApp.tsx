/**
 * Pocket, the traveller's wallet: tickets, travel cards and passes from each provider's Perron, the people
 * one books for, and travel preferences. Same SwissPass sign-in as the shop; hash routes (#tickets, #passes,
 * #people, #profile, #alerts, #invite/<token>). Live: the Plaza API tells this page when one of its spaces
 * changed. Notifications come from each connected space (the providers' and Plaza's); the bell counts the unread.
 */
import { createContext, type Context, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { initialLang, LANGS, type Lang } from '../i18n';
import { pocketApi, type PocketAlerts, type PocketTicket, type PocketView } from './api';
import { setApiLang } from '../api';
import { keepLang, keptLang } from '../langLinks';
import { pt, type PocketKey } from './i18n';
import { AlertsPage, InvitePage, PassesPage, PeoplePage, ProfilePage, TicketsPage } from './screens';
import type { Key as PlazaKey } from '../i18n';

export type T = (k: PocketKey | PlazaKey, v?: Record<string, string | number>) => string;

interface Ctx {
  lang: Lang;
  t: T;
  customer: { firstName: string; lastName: string };
  me: PocketView | null;
  tickets: { list: PocketTicket[]; errors: { perron: string; message: string }[] } | null;
  alerts: PocketAlerts | null;
  setAlerts: (v: PocketAlerts) => void;
  setMe: (v: PocketView) => void;
  reload: () => void;
  go: (hash: string) => void;
}
const C = createContext<Ctx>(null as never);
export const usePocket = () => useContext(C);
/** For a screen shown signed in or not (the invitation). */
export const PocketCtxOrNull = C as unknown as Context<Ctx | null>;

/** The shop, for "Open Plaza": VITE_PLAZA_SHOP_URL (Pocket on a host of its own), else the build's own base. */
export const SHOP_URL: string = import.meta.env.VITE_PLAZA_SHOP_URL ?? import.meta.env.BASE_URL;
/** Paths, for "Plan a trip": embedded in the shop's host, so a path is read against the shop's address. */
export const PATHS_URL: string = new URL(import.meta.env.VITE_PATHS_URL ?? 'http://localhost:5175/', new URL(SHOP_URL, location.href)).href;

function useHash(): [string, (h: string) => void] {
  const [h, setH] = useState(location.hash.slice(1));
  useEffect(() => {
    const on = () => setH(location.hash.slice(1));
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return [h, useCallback((x: string) => {
    location.hash = x;
    scrollTo(0, 0);
  }, [])];
}

export function PocketApp() {
  const [lang, setLang] = useState<Lang>(initialLang);
  setApiLang(lang);
  const [customer, setCustomer] = useState<Ctx['customer'] | null | undefined>(undefined);
  const [me, setMe] = useState<PocketView | null>(null);
  const [tickets, setTickets] = useState<Ctx['tickets']>(null);
  const [alerts, setAlerts] = useState<PocketAlerts | null>(null);
  const [live, setLive] = useState(false);
  const [hash, go] = useHash();
  const t = useCallback<T>((k, v) => pt(lang, k, v), [lang]);

  useEffect(() => {
    keepLang(lang);
    document.documentElement.lang = lang;
    // An address that says the language says the one shown, so that reloading keeps it.
    const u = new URL(location.href);
    if (u.searchParams.has('lang') && u.searchParams.get('lang') !== lang) {
      u.searchParams.set('lang', lang);
      history.replaceState(history.state, '', u);
    }
  }, [lang]);
  // Back to this page kept by the browser as it was: the language may have been changed elsewhere since.
  useEffect(() => {
    const on = (e: PageTransitionEvent) => {
      const k = e.persisted ? keptLang() : null;
      if (k) setLang(k);
    };
    addEventListener('pageshow', on);
    return () => removeEventListener('pageshow', on);
  }, []);
  useEffect(() => void pocketApi.session().then((r) => setCustomer(r.customer)).catch(() => setCustomer(null)), []);

  const reload = useCallback(() => {
    void pocketApi.me().then(setMe).catch(() => undefined);
    void pocketApi.tickets().then((r) => setTickets({ list: r.tickets, errors: r.errors })).catch(() => undefined);
    void pocketApi.alerts().then(setAlerts).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (customer) reload();
  }, [customer, reload]);

  // Live: one stream per signed-in traveller; each change reads Pocket again (the event says only what changed).
  useEffect(() => {
    if (!customer) return;
    const es = new EventSource('/api/pocket/events');
    let timer: ReturnType<typeof setTimeout> | undefined;
    es.addEventListener('hello', () => setLive(true));
    es.addEventListener('changed', () => {
      clearTimeout(timer);
      timer = setTimeout(reload, 150);
    });
    es.onerror = () => setLive(false);
    return () => {
      clearTimeout(timer);
      es.close();
    };
  }, [customer, reload]);

  const ctx = useMemo<Ctx | null>(() => (customer ? { lang, t, customer, me, tickets, alerts, setAlerts, setMe, reload, go } : null), [lang, t, customer, me, tickets, alerts, reload, go]);
  const [route, arg] = hash.split('/');
  const back = `${location.pathname}${location.hash}`;
  const signIn = pocketApi.loginUrl(back, lang);

  const langs = (
    <span className="langs">
      {LANGS.map((l) => (
        <button key={l} type="button" aria-current={l === lang} onClick={() => setLang(l)}>{l.toUpperCase()}</button>
      ))}
    </span>
  );
  const tab = (id: string, k: PocketKey) => <a key={id} href={`#${id}`} aria-current={(route || 'tickets') === id ? 'page' : undefined}>{t(k)}</a>;
  const tabs = [tab('tickets', 'tabTickets'), tab('passes', 'tabPasses'), tab('people', 'tabPeople'), tab('profile', 'tabProfile')];
  const head = (
    <header className="ptop">
      <div className="ptop-in">
      <a href="#tickets" className="brand"><span className="word"><b>P</b>ocket</span></a>
      {/* Desktop: the tabs sit in the header (on a phone they are the bar at the bottom). */}
      {customer && <nav className="ptabs-top" aria-label="Pocket">{tabs}</nav>}
      <div className="row">
        {customer && <span className="small muted pname">{customer.firstName}</span>}
        {customer && (
          <a href="#alerts" className="pbell" aria-label={alerts?.unread ? t('alertsUnread', { n: alerts.unread }) : t('tabAlerts')} aria-current={route === 'alerts' ? 'page' : undefined}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3a6 6 0 0 0-6 6v3.6L4.3 16a.7.7 0 0 0 .6 1h14.2a.7.7 0 0 0 .6-1L18 12.6V9a6 6 0 0 0-6-6Zm-2.4 15.5a2.5 2.5 0 0 0 4.8 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            {!!alerts?.unread && <span className="pbadge">{alerts.unread > 9 ? '9+' : alerts.unread}</span>}
          </a>
        )}
        {customer && <span className={`dot${live ? ' on' : ''}`} title={live ? t('live') : t('offline')} />}
        {langs}
      </div>
      </div>
    </header>
  );

  if (customer === undefined) return <>{head}<main className="pmain"><p className="muted loading">{t('loading')}</p></main></>;
  if (!ctx) {
    return (
      <>
        {head}
        <main className="pmain">
          {route === 'invite' && arg ? <InvitePage token={arg} signIn={signIn} t={t} lang={lang} /> : (
            <section className="stack">
              <h1>Pocket</h1>
              <p className="muted">{t('intro')}</p>
            </section>
          )}
          <a className="cta wide" href={signIn}>{t('signIn')}</a>
        </main>
      </>
    );
  }

  let page: ReactNode;
  if (route === 'invite' && arg) page = <InvitePage key={arg} token={arg} t={t} lang={lang} />;
  else if (route === 'passes') page = <PassesPage />;
  else if (route === 'people') page = <PeoplePage />;
  else if (route === 'alerts') page = <AlertsPage />;
  else if (route === 'profile') page = <ProfilePage signOut={() => void pocketApi.logout().then((r) => (r.logoutUrl ? (location.href = r.logoutUrl) : location.reload()))} />;
  else page = <TicketsPage />;
  return (
    <C.Provider value={ctx}>
      {head}
      <main className="pmain">{page}</main>
      <nav className="ptabs" aria-label="Pocket">{tabs}</nav>
    </C.Provider>
  );
}
