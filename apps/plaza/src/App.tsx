import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setApiLang, type Config, type Customer } from './api';
import { initialLang, LANGS, translate, type Key, type Lang } from './i18n';
import { BasketPage } from './pages/Basket';
import { Catalogue } from './pages/Catalogue';
import { DemoDashboard, followBasket } from './pages/Demo';
import { FromPaths } from './pages/FromPaths';
import { TermsPage } from './pages/Terms';
import { AccountPage } from './pages/Account';
import { OrderPage } from './pages/Order';
import { RidePage } from './pages/Ride';
import { PassPage } from './pages/Pass';
import { TicketPage } from './pages/Ticket';
import { SbbProductPage } from './components/SbbProducts';
import { trackPage } from './track';

/** Pocket, the traveller's wallet: VITE_POCKET_URL (a host of its own), else this build's /pocket/. */
const POCKET_URL: string = import.meta.env.VITE_POCKET_URL ?? `${import.meta.env.BASE_URL}pocket/`;

/** Paths, for "Plan a trip" and "Open in Paths". */
export const PATHS_URL: string = import.meta.env.VITE_PATHS_URL ?? 'http://localhost:5175/';

interface Ctx {
  lang: Lang;
  t: (k: Key, v?: Record<string, string | number>) => string;
  customer: Customer | null;
  config: Config | null;
  go: (path: string) => void;
  /** The basket on screen: sign-in comes back to it, and the demo dashboard (/demo) follows it. */
  setPanelBasket: (id: string | null) => void;
  refreshMe: () => void;
}
const C = createContext<Ctx>(null as never);
export const useApp = () => useContext(C);

function useRoute(): [string, (p: string) => void] {
  const [path, setPath] = useState(location.pathname + location.search);
  useEffect(() => {
    const on = () => setPath(location.pathname + location.search);
    addEventListener('popstate', on);
    return () => removeEventListener('popstate', on);
  }, []);
  const go = useCallback((p: string) => {
    history.pushState(null, '', p);
    setPath(p);
    scrollTo(0, 0);
  }, []);
  return [path, go];
}

export function Link({ to, children, className, onClick }: { to: string; children: ReactNode; className?: string; onClick?: () => void }) {
  const { go } = useApp();
  return (
    <a
      href={to}
      className={className}
      onClick={(e) => {
        onClick?.();
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        go(to);
      }}
    >
      {children}
    </a>
  );
}

export function App() {
  const [lang, setLang] = useState<Lang>(initialLang);
  setApiLang(lang);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [panelBasket, setPanelBasket] = useState<string | null>(null);
  const [path, go] = useRoute();

  const refreshMe = useCallback(() => void api.me().then((r) => setCustomer(r.customer)).catch(() => setCustomer(null)), []);
  useEffect(() => {
    refreshMe();
    api.config().then(setConfig).catch(() => setConfig(null));
  }, [refreshMe]);
  useEffect(() => {
    localStorage.setItem('plaza.lang', lang);
    document.documentElement.lang = lang;
  }, [lang]);
  useEffect(() => {
    if (panelBasket) followBasket(panelBasket);
  }, [panelBasket]);

  const t = useCallback((k: Key, v?: Record<string, string | number>) => translate(lang, k, v), [lang]);
  const ctx = useMemo<Ctx>(() => ({ lang, t, customer, config, go, setPanelBasket, refreshMe }), [lang, t, customer, config, go, refreshMe]);

  const url = new URL(path, location.origin);
  const parts = url.pathname.split('/').filter(Boolean);
  let page: ReactNode;
  if (parts[0] === 'basket' && parts[1] === 'new') page = <FromPaths payload={url.searchParams.get('payload') ?? ''} />;
  else if (parts[0] === 'basket' && parts[1]) page = <BasketPage id={parts[1]} step={url.searchParams.get('step') === 'pay' ? 'pay' : 'basket'} token={url.searchParams.get('t')} />;
  else if (parts[0] === 'order' && parts[1]) page = <OrderPage id={parts[1]} sessionId={url.searchParams.get('paid')} token={url.searchParams.get('t')} />;
  else if (parts[0] === 'ticket' && parts[1]) page = <TicketPage link={parts[1]} />;
  else if (parts[0] === 'account') page = <AccountPage />;
  else if (parts[0] === 'terms') page = <TermsPage />;
  else if (parts[0] === 'pass' && parts[1]) page = <PassPage product={parts[1]} />;
  else if (parts[0] === 'sbb' && parts[1]) page = <SbbProductPage group={parts[1]} />;
  else if (parts[0] === 'ride') page = <RidePage basketId={url.searchParams.get('basket')} from={url.searchParams.get('from')} fromName={url.searchParams.get('fromName')} />;
  else page = <Catalogue />;

  useEffect(() => {
    if (!['basket', 'order'].includes(parts[0] ?? '') || parts[1] === 'new') setPanelBasket(null);
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps
  // Usage statistics: the kind of page only (track.ts).
  useEffect(() => trackPage(url.pathname, lang), [url.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // The demo dashboard is a page of its own, outside the shop's frame.
  if (parts[0] === 'demo') return <C.Provider value={ctx}><DemoDashboard /></C.Provider>;
  return (
    <C.Provider value={ctx}>
      <header className="top">
        <div className="in">
          <Link to="/" className="brand">
            <span className="word"><b>P</b>laza</span>
            <span className="small subtle">{t('tagline')}</span>
          </Link>
          <nav>
            <a href={PATHS_URL}>{t('navPaths')}</a>
            <Link to="/">{t('navCatalogue')}</Link>
            {customer && <Link to="/account">{t('navAccount')}</Link>}
            <a href={POCKET_URL}>{t('openPocket')}</a>
            {customer ? (
              <button
                type="button"
                className="linkbtn"
                onClick={() =>
                  void api.logout().then((r) => {
                    setCustomer(null);
                    if (r.logoutUrl) location.href = r.logoutUrl;
                  })
                }
              >
                {customer.firstName} · {t('signOut')}
              </button>
            ) : (
              <a href={api.loginUrl(url.pathname + url.search, panelBasket ?? undefined, lang)}>{t('signIn')}</a>
            )}
            <span className="langs">
              {LANGS.map((l) => (
                <button key={l} type="button" aria-current={l === lang} onClick={() => setLang(l)}>
                  {l.toUpperCase()}
                </button>
              ))}
            </span>
          </nav>
        </div>
      </header>
      <main className="page">{page}</main>
    </C.Provider>
  );
}
