import React, { useMemo } from 'react';
import { SAMPLE_ACCOUNTS, recentAccountsForNetwork } from '../lib/recent-accounts';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { isExtensionManagePage } from '../lib/wallet';
import { Icon } from './ui';

export function EmptyGuide({ onSearch }: { onSearch: () => void }) {
  const t = useT();
  const s = useSession();
  const recent = useMemo(() => recentAccountsForNetwork(s.network), [s.network, s.viewed]);
  const local = isExtensionManagePage();

  return (
    <div className="card empty-guide" data-testid="empty-guide">
      <div className="empty-guide-icon"><Icon name="search" size={22} /></div>
      <h2>{t('先选择一个账户', 'Choose an account first')}</h2>
      <p className="muted">{t('点顶部搜索，或按快捷键打开命令面板，输入账户名即可查看。', 'Use search at the top, or open the command palette with the shortcut, then enter an account name.')}</p>
      <div className="actions">
        <button type="button" className="primary" data-testid="empty-search" onClick={onSearch}>{t('搜索账户', 'Search accounts')}</button>
      </div>
      {recent.length ? (
        <div className="empty-block">
          <div className="muted small">{t('最近查看的账户', 'Recently viewed')}</div>
          <div className="chip-row" data-testid="recent-accounts">
            {recent.map((row) => (
              <button key={`${row.network}:${row.name}`} type="button" className="chip" data-testid="recent-account" onClick={() => void s.setAccountQuery(row.name)}>{row.name}</button>
            ))}
          </div>
        </div>
      ) : null}
      {s.network === 'mainnet' ? (
        <div className="empty-block">
          <div className="muted small">{t('公开主网示例', 'Public mainnet examples')}</div>
          <div className="chip-row" data-testid="sample-accounts">
            {SAMPLE_ACCOUNTS.map((row) => (
              <button key={row.name} type="button" className="chip" data-testid="sample-account" onClick={() => void s.setAccountQuery(row.name)}>{row.name}</button>
            ))}
          </div>
        </div>
      ) : null}
      {s.walletStatus === 'none' && !local ? (
        <p className="hint" data-testid="empty-install-hint">
          {t('未安装小熊钱包时仍可只读查看。', 'You can still browse read-only without CubWallet.')}{' '}
          <a href="https://github.com/CubWallet/cubwallet-extension/releases" target="_blank" rel="noopener noreferrer">{t('下载扩展', 'Download the extension')}</a>
        </p>
      ) : null}
      {local && s.walletStatus !== 'ready' ? (
        <p className="hint" data-testid="empty-local-hint">{t('请先解锁小熊钱包，再回到本页连接。', 'Unlock CubWallet, then return here to connect.')}</p>
      ) : null}
    </div>
  );
}
