import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@pareto/parking-ui/styles.css';
import './desk.css';
import { ApiProvider, I18nProvider } from '@pareto/parking-ui';
import { App } from './App.js';
import { ReasonProvider } from './components/ReasonPrompt.js';
import { DICTS } from './i18n.js';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider dicts={DICTS}>
      <ApiProvider defaultUser="desk-mobility" storageKey="pendular.desk.user">
        <ReasonProvider>
          <App />
        </ReasonProvider>
      </ApiProvider>
    </I18nProvider>
  </StrictMode>,
);
