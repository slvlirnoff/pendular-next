import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@pareto/parking-ui/styles.css';
import './desk.css';
import { ApiProvider, DESK_USER_KEY, I18nProvider, isDeskView, isMockMode, isProduction, isSimMode, loadServerMode, meBase, serverHealth, signedIn, startStats } from '@pareto/parking-ui';
import type { SessionInfo } from '@pareto/parking/contract';
import { App } from './App.js';
import { ReasonProvider } from './components/ReasonPrompt.js';
import { DICTS } from './i18n.js';
import { ProdSignIn } from './screens/ProdSignIn.js';
import { SignIn } from './screens/SignIn.js';

// Typing #login later opens the sign-in page too.
addEventListener('hashchange', () => {
  if (location.hash === '#login') location.reload();
});

const root = createRoot(document.getElementById('root')!);

const desk = (user: string) => (
  <ApiProvider defaultUser={user} storageKey={DESK_USER_KEY} app="desk">
    <ReasonProvider>
      <App />
    </ReasonProvider>
  </ApiProvider>
);

/** Production (split of 14 Dec 2026): the session cookie decides; the sign-in page has no demo in it. */
async function production() {
  const onLogin = location.hash.startsWith('#login') || location.hash.startsWith('#set-password');
  const r = await fetch('/api/auth/session', { headers: { accept: 'application/json' } });
  const s = r.ok ? ((await r.json()) as SessionInfo) : null;
  // An employee who opens the desk goes to their app.
  if (s?.kind === 'employee') return void (location.href = meBase());
  const signInPage = !s || (onLogin && location.hash.startsWith('#set-password'));
  startStats(serverHealth(), signInPage ? 'login' : 'desk');
  if (signInPage) return root.render(<StrictMode><I18nProvider dicts={DICTS}><ProdSignIn /></I18nProvider></StrictMode>);
  if (onLogin) history.replaceState(null, '', location.pathname + location.search);
  root.render(<StrictMode><I18nProvider dicts={DICTS}>{desk(s.user)}</I18nProvider></StrictMode>);
}

/** Demo (S1): the sign-in page (#login, or nobody signed in in this browser). The simulation and links with ?as= go straight in. */
function demo() {
  const signIn = !isDeskView() && (location.hash === '#login' || !signedIn(DESK_USER_KEY));
  startStats(serverHealth(), signIn ? 'login' : 'desk', { mock: isMockMode(), sim: isSimMode(), deskView: isDeskView() });
  root.render(
    <StrictMode>
      <I18nProvider dicts={DICTS}>
        {signIn ? (
          // No user: the page's calls go out anonymous.
          <ApiProvider defaultUser="" storageKey="pendular.signin.none">
            <SignIn />
          </ApiProvider>
        ) : (
          desk('desk-mobility')
        )}
      </I18nProvider>
    </StrictMode>,
  );
}

void loadServerMode().then(() => (isProduction() ? production() : demo()));
