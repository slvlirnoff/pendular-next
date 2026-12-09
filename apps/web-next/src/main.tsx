import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@web/styles/tokens.css';
import './styles/app.css';
import { App } from './App.js';
import { startStats } from '@web/lib/track.js';

startStats('pareto');
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
