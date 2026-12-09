import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@pareto/parking-ui/styles.css';
import './me.css';
import { ApiProvider, I18nProvider } from '@pareto/parking-ui';
import { App } from './App.js';
import { DICTS } from './i18n.js';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider dicts={DICTS}>
      {/* E-0001 is the persona with bad public transport, the demo's first employee. */}
      <ApiProvider defaultUser="E-0001" storageKey="pendular.me.user">
        <App />
      </ApiProvider>
    </I18nProvider>
  </StrictMode>,
);
