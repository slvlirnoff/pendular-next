import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PocketApp } from './PocketApp';
import '../styles.css';
import './pocket.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PocketApp />
  </StrictMode>,
);
