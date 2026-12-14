import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@pareto/parking-ui/styles.css';
import './me.css';
import { ApiProvider, goToSignIn, I18nProvider, isDeskView, ME_USER_KEY, signedIn } from '@pareto/parking-ui';
import { App } from './App.js';
import { DICTS } from './i18n.js';

// S1: nobody signed in in this browser: the sign-in page (in the desk app). The desk's read-only view and ?as= links go straight in.
if (!isDeskView() && !signedIn(ME_USER_KEY)) goToSignIn();
else createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider dicts={DICTS}>
      {/* E-0001 is the persona with bad public transport, the demo's first employee. */}
      <ApiProvider defaultUser="E-0001" storageKey={ME_USER_KEY}>
        <App />
      </ApiProvider>
    </I18nProvider>
  </StrictMode>,
);
