import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { AccountNamesProvider } from './lib/account-names-ctx';
import { LangProvider } from './lib/i18n';
import { SessionProvider } from './lib/session-ctx';
import { WalletProvider } from './lib/wallet-ctx';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LangProvider>
      <WalletProvider>
        <SessionProvider>
          <AccountNamesProvider>
            <App />
          </AccountNamesProvider>
        </SessionProvider>
      </WalletProvider>
    </LangProvider>
  </React.StrictMode>,
);
