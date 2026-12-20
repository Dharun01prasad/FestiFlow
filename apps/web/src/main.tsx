import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';
import { registerServiceWorker, unlockSound } from './lib/alerts.ts';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Installable app + Android notifications. Not in dev, so Vite's hot reload is never intercepted.
if (import.meta.env.PROD) registerServiceWorker();
// Browsers only allow sound after the person has touched the page once.
window.addEventListener('pointerdown', unlockSound, { once: true, capture: true });
