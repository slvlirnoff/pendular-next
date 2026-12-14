import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@pareto/parking-ui/styles.css';
import './desk.css';
import { ApiProvider, DESK_USER_KEY, I18nProvider, isDeskView, signedIn } from '@pareto/parking-ui';
import { App } from './App.js';
import { ReasonProvider } from './components/ReasonPrompt.js';
import { DICTS } from './i18n.js';
import { SignIn } from './screens/SignIn.js';

// S1: the sign-in page (#login, or nobody signed in in this browser). The simulation and links with ?as= go straight in.
const signIn = !isDeskView() && (location.hash === '#login' || !signedIn(DESK_USER_KEY));

// Typing #login later opens the sign-in page too.
addEventListener('hashchange', () => {
  if (location.hash === '#login') location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider dicts={DICTS}>
      {signIn ? (
        // No user: the page's calls go out anonymous.
        <ApiProvider defaultUser="" storageKey="pendular.signin.none">
          <SignIn />
        </ApiProvider>
      ) : (
        <ApiProvider defaultUser="desk-mobility" storageKey={DESK_USER_KEY}>
          <ReasonProvider>
            <App />
          </ReasonProvider>
        </ApiProvider>
      )}
    </I18nProvider>
  </StrictMode>,
);
