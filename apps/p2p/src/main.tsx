import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { LangProvider } from './lib/i18n';
import { WalletProvider } from './lib/wallet-ctx';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LangProvider>
      <WalletProvider>
        <App />
      </WalletProvider>
    </LangProvider>
  </React.StrictMode>,
);
