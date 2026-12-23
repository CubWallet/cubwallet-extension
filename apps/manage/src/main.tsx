import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LangProvider } from './lib/i18n';
import { SessionProvider } from './lib/session';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LangProvider>
      <SessionProvider>
        <App />
      </SessionProvider>
    </LangProvider>
  </React.StrictMode>,
);
