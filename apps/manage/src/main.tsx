import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LangProvider } from './lib/i18n';
import { SessionProvider } from './lib/session';
import { ThemeProvider } from './lib/theme-provider';
import { ToastProvider } from './lib/toast-provider';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ThemeProvider>
      <LangProvider>
        <SessionProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </SessionProvider>
      </LangProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
