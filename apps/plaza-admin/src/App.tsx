import { useEffect, useState } from 'react';
import { api, post, put, setSignedOutHandler } from './api.js';
import { I18n, type Lang } from './i18n.js';
import { langOf } from './format.js';
import { useRoute } from './router.js';
import type { Me } from './types.js';
import { Shell } from './kit/Shell.js';
import { Loading } from './kit/Kit.js';
import { Login } from './screens/Login.js';
import { Overview } from './screens/Overview.js';
import { Baskets, BasketDetail } from './screens/Baskets.js';
import { Orders, OrderDetail } from './screens/Orders.js';
import { Customers, CustomerDetail } from './screens/Customers.js';
import { Rides } from './screens/Rides.js';
import { Events } from './screens/Events.js';
import { Reports } from './screens/Reports.js';
import { Settings } from './screens/Settings.js';
import { DemoTools } from './screens/Demo.js';

const LANG_KEY = 'plaza-admin.lang';

export function App() {
  const [lang, setLangState] = useState<Lang>(langOf(localStorage.getItem(LANG_KEY) ?? navigator.language.slice(0, 2)));
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const { path, query } = useRoute();
  useEffect(() => {
    setSignedOutHandler(() => setMe(null));
    api<Me>('/me').then(setMe, () => setMe(null));
  }, []);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  const setLang = (l: Lang) => {
    setLangState(l);
    localStorage.setItem(LANG_KEY, l);
    if (me) void put('/me/lang', { lang: l }).catch(() => undefined);
  };
  const signedIn = (m: Me) => {
    setMe(m);
    if (!localStorage.getItem(LANG_KEY)) setLangState(langOf(m.lang));
    if (!location.hash) location.hash = '#/overview';
  };
  const signOut = async () => { await post('/logout').catch(() => undefined); setMe(null); };
  if (me === undefined) return <I18n lang={lang} setLang={setLang}><Loading /></I18n>;
  const [screen = 'overview', id] = path;
  // Demo tools (staff accounts, fault switches): a page of their own, signed in or not.
  if (screen === 'demo') return <I18n lang={lang} setLang={setLang}><DemoTools me={me} onSignedIn={signedIn} onSignOut={() => void signOut()} /></I18n>;
  if (!me) return <I18n lang={lang} setLang={setLang}><Login onSignedIn={signedIn} /></I18n>;
  let body;
  switch (screen) {
    case 'baskets': body = id ? <BasketDetail id={id} /> : <Baskets query={query} />; break;
    case 'orders': body = id ? <OrderDetail id={id} me={me} /> : <Orders query={query} me={me} />; break;
    case 'customers': body = id ? <CustomerDetail id={id} me={me} /> : <Customers query={query} me={me} />; break;
    case 'rides': body = <Rides query={query} />; break;
    case 'events': body = <Events query={query} me={me} />; break;
    case 'reports': body = <Reports query={query} name={id} />; break;
    case 'settings': body = me.role === 'admin' ? <Settings me={me} /> : <Overview query={query} />; break;
    default: body = <Overview query={query} />;
  }
  return (
    <I18n lang={lang} setLang={setLang}>
      <Shell me={me} current={screen} onSignOut={() => void signOut()}>
        <div key={`${screen}/${id ?? ''}`} className="stack">{body}</div>
      </Shell>
    </I18n>
  );
}
