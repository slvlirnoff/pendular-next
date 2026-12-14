import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@pareto/parking-ui/styles.css';
import './me.css';
import { ApiProvider, deskBase, goToSignIn, I18nProvider, isDeskView, isMockMode, isProduction, isSimMode, loadServerMode, ME_USER_KEY, serverHealth, signedIn, startStats } from '@pareto/parking-ui';
import { APP_HEADER, type SessionInfo } from '@pareto/parking/contract';
import { App } from './App.js';
import { DICTS } from './i18n.js';

const render = (user: string) => {
  startStats(serverHealth(), 'me', { mock: isMockMode(), sim: isSimMode(), deskView: isDeskView() });
  return createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <I18nProvider dicts={DICTS}>
        <ApiProvider defaultUser={user} storageKey={ME_USER_KEY} app="me">
          <App />
        </ApiProvider>
      </I18nProvider>
    </StrictMode>,
  );
};

/** Production (split of 14 Dec 2026): the session cookie decides; a desk user who is staff too opens their own app. */
async function production() {
  if (isDeskView()) return render('');
  const r = await fetch('/api/auth/session', { headers: { accept: 'application/json', [APP_HEADER]: 'me' } });
  if (r.status === 403) return void (location.href = deskBase());
  if (!r.ok) return goToSignIn('me');
  render(((await r.json()) as SessionInfo).user);
}

// S1 (demo): nobody signed in in this browser: the sign-in page (in the desk app). The desk's read-only view and ?as= links go straight in.
// E-0001 is the persona with bad public transport, the demo's first employee.
void loadServerMode().then(() => (isProduction() ? production() : !isDeskView() && !signedIn(ME_USER_KEY) ? goToSignIn() : render('E-0001')));
