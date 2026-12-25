import React, { useEffect, useState } from 'react';
import { listAds } from '../lib/api';
import { p2pConfig } from '../lib/config';
import { loadAccounts } from '../lib/chain';
import { isDisplayAuthority, merchantCredit, type ChainAuthority } from '../lib/listing';
import type { Ad } from '../lib/types';
import { useT } from '../lib/i18n';
import { displayAccountName } from '../lib/account-names';
import { useAccountName, useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

export function MerchantPublic({ id }: { id: string }) {
  const t = useT();
  const resolvedName = useAccountName(id);
  const [ads, setAds] = useState<Ad[]>([]);
  const [deposit, setDeposit] = useState<string | null>(null);
  const [trade, setTrade] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    listAds({ merchant: id }).then(async (rows) => {
      if (!alive) return;
      const mine = rows.filter((ad) => ad.merchant === id);
      setAds(mine);
      const depositId = mine[0]?.deposit_account ?? null;
      const tradeId = mine[0]?.trade_account ?? null;
      setDeposit(depositId);
      setTrade(tradeId);
      if (depositId) {
        const accounts = await loadAccounts([id, depositId]).catch(() => null);
        const dep = accounts?.get(depositId);
        if (dep) {
          const ok = isDisplayAuthority(dep.owner as ChainAuthority, id, p2pConfig.platformAccount) && isDisplayAuthority(dep.active as ChainAuthority, id, p2pConfig.platformAccount);
          setDeposit(`${depositId} · ${ok ? '白名单通过' : '白名单未通过'}`);
        }
      }
    }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [id]);

  useResolveAccountNames([id, deposit?.split(' · ')[0], trade]);
  const credit = merchantCredit(ads, id);
  return (
    <section className="page" data-testid="merchant-public">
      <p><a href="#/">{t('交易', 'Trade')}</a></p>
      <h1 title={id}>{resolvedName || displayAccountName(id)}</h1>
      <p className="muted">{id}</p>
      {error ? <p className="hint warn-t">{error}</p> : null}
      <p>{credit.trades} {t('成交量', 'trades')} | {credit.rate == null ? '—' : `${(credit.rate * 100).toFixed(2)}%`} {t('成交率', 'completion')}</p>
      <p>{t('固定交易多签', 'Trade multisig')} {trade ? <AccountLabel id={trade} /> : t('还没有', 'None')}</p>
      <p>{t('展示保证金', 'Display deposit')} {deposit ? <DepositLine text={deposit} /> : t('还没有', 'None')}</p>
      <h2>{t('广告', 'Ads')}</h2>
      <ul className="ad-mine">
        {ads.filter((ad) => ad.status === 'open').map((ad) => <li key={ad.id}>{ad.side === 'sell' ? t('出售', 'Sell') : t('收购', 'Buy')} ￥ {ad.price}</li>)}
      </ul>
    </section>
  );
}

function DepositLine({ text }: { text: string }) {
  const [account, ...rest] = text.split(' · ');
  return <>{account ? <AccountLabel id={account} /> : text}{rest.length ? ` · ${rest.join(' · ')}` : ''}</>;
}
