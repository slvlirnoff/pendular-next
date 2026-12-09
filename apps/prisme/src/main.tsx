import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@web/styles/tokens.css';
import './styles/app.css';
import './styles/report.css';
import { App } from './App.js';
import { applyPalette } from './lib/palette.js';
import { startStats } from '@web/lib/track.js';

startStats('prisme');
applyPalette();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
