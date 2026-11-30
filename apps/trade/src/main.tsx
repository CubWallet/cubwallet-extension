import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LangProvider } from './lib/i18n';
import { MarketProvider } from './lib/data';
import { WalletProvider } from './lib/wallet-ctx';
import { ToastProvider } from './components/ui';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LangProvider>
      <MarketProvider>
        <WalletProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </WalletProvider>
      </MarketProvider>
    </LangProvider>
  </React.StrictMode>,
);
