import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { AccountNamesProvider } from './lib/account-names-ctx';
import { LangProvider } from './lib/i18n';
import { WalletProvider } from './lib/wallet-ctx';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LangProvider>
      <WalletProvider>
        <AccountNamesProvider>
          <App />
        </AccountNamesProvider>
      </WalletProvider>
    </LangProvider>
  </React.StrictMode>,
);
