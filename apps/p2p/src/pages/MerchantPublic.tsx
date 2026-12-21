import React, { useEffect, useState } from 'react';
import { p2pConfig, resolveConfig } from '../lib/config';
import { isDisplayAuthority, merchantCredit, type ChainAuthority } from '../lib/listing';
import { STATUS_LABEL } from '../lib/labels';
import type { OrderView } from '../lib/machine';
import { ordersFromSnapshot } from '../lib/orders';
import { loadAccounts, loadSnapshot, type ListedAd } from '../lib/reader';
import { useT } from '../lib/i18n';
import { displayAccountName } from '../lib/account-names';
import { useAccountName, useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';

/** 只展示链上能核对的公开信息。 */
export function MerchantPublic({ id }: { id: string }) {
  const t = useT();
  const resolvedName = useAccountName(id);
  const [name, setName] = useState(id);
  const [ads, setAds] = useState<ListedAd[]>([]);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [deposit, setDeposit] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadSnapshot(p2pConfig, fetch, new Date(), {
      onPartial: (snap) => { if (alive) setAds(snap.ads.filter((ad) => ad.account === id)); },
    }).then(async (snap) => {
      const resolved = resolveConfig(p2pConfig, snap.published);
      const clock = snap.headTime ?? Math.floor(Date.now() / 1000);
      const mine = snap.ads.filter((ad) => ad.account === id);
      const rows = await ordersFromSnapshot(snap, { now: clock, platform: resolved.platform, foundation: resolved.foundation, arbiters: resolved.arbiters, ratingPublisher: resolved.ratingPublisher, limits: resolved.limits });
      if (!alive) return;
      setAds(mine);
      setOrders(rows.filter((order) => order.parties.merchant === id));
      const depositId = mine[0]?.ad.deposit_account;
      setDeposit(depositId ?? null);
      if (snap.node) {
        const accounts = await loadAccounts(snap.node, [id, ...(depositId ? [depositId] : [])]).catch(() => null);
        if (!alive || !accounts) return;
        setName(accounts.get(id)?.name || id);
        const dep = depositId ? accounts.get(depositId) : undefined;
        if (dep && resolved.platform) {
          const ok = isDisplayAuthority(dep.owner as ChainAuthority, id, resolved.platform) && isDisplayAuthority(dep.active as ChainAuthority, id, resolved.platform);
          setDeposit(`${depositId} · ${ok ? '白名单通过' : '白名单未通过'}`);
        }
      }
    }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [id]);

  useResolveAccountNames([id, deposit?.split(' · ')[0]]);
  const shown = name !== id ? name : resolvedName;
  const now = Math.floor(Date.now() / 1000);
  const credit = merchantCredit(orders, id, now);
  const losses = orders.filter((order) => order.state === 'nopay_dispute').length;
  return (
    <section className="page" data-testid="merchant-public">
      <p><a href="#/">{t('交易', 'Trade')}</a></p>
      <h1 title={id}>{shown || displayAccountName(id)}</h1>
      <p className="muted">{id}</p>
      {error ? <p className="hint warn-t">{error}</p> : null}
      <p>{credit.trades} {t('成交量', 'trades')} | {credit.rate == null ? '—' : `${(credit.rate * 100).toFixed(2)}%`} {t('成交率', 'completion')}</p>
      <p>{t('展示保证金', 'Display deposit')} {deposit ? <DepositLine text={deposit} /> : t('还没有', 'None')}</p>
      <p>{t('未付款争议结束', 'Unpaid disputes')} {losses}</p>
      <h2>{t('公开纠纷', 'Public disputes')}</h2>
      <ul data-testid="public-disputes">
        {orders.filter((order) => order.state === 'nopay_dispute' || order.resolvedReason === 'fraud' || order.resolvedWinner).map((order) => {
          const winnerId = order.resolvedWinner === 'buyer' ? order.parties.coinBuyer : order.resolvedWinner === 'seller' ? order.parties.coinSeller : '';
          const fraud = order.resolvedReason === 'fraud' && winnerId && winnerId !== id;
          return <li key={order.id}>{order.id.slice(0, 10)}… {fraud ? t('欺诈败诉', 'Fraud loss') : t(STATUS_LABEL[order.state][0], STATUS_LABEL[order.state][1])}</li>;
        })}
      </ul>
      <h2>{t('广告', 'Ads')}</h2>
      <ul className="ad-mine">
        {ads.filter((ad) => ad.ad.status === 'open').map((ad) => <li key={ad.ref}>{ad.ad.side === 'sell' ? t('出售', 'Sell') : t('收购', 'Buy')} ￥ {ad.ad.price}</li>)}
      </ul>
      <h2>{t('公开订单', 'Public orders')}</h2>
      <ul>
        {orders.slice(-8).map((order) => <li key={order.id}>{order.id.slice(0, 10)}… {t(STATUS_LABEL[order.state][0], STATUS_LABEL[order.state][1])}</li>)}
      </ul>
    </section>
  );
}

function DepositLine({ text }: { text: string }) {
  const [account, ...rest] = text.split(' · ');
  return <>{account ? <AccountLabel id={account} /> : text}{rest.length ? ` · ${rest.join(' · ')}` : ''}</>;
}
