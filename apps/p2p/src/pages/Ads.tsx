import React, { useEffect, useMemo, useState } from 'react';
import { listAds } from '../lib/api';
import { p2pConfig } from '../lib/config';
import { loadAccounts, type AccountView } from '../lib/chain';
import { cnyLimit, formatUsdAmount, parseAmountFilter, payWindowLabel, type PayMethod } from '../lib/format';
import { adMatchesFilters, isDisplayAuthority, sortAds, type ChainAuthority } from '../lib/listing';
import type { Ad } from '../lib/types';
import { useReloadClock } from '../lib/refresh';
import { useT } from '../lib/i18n';
import { useWallet } from '../lib/wallet-ctx';
import { useSession } from '../lib/session-ctx';
import { displayAccountName } from '../lib/account-names';
import { useResolveAccountNames } from '../lib/account-names-ctx';
import { AccountLabel } from '../components/AccountLabel';
import { OrderDialog } from './OrderDialog';

type Intent = 'buy' | 'sell';
const PAY_LABEL: Record<PayMethod, [string, string]> = {
  alipay: ['支付宝', 'Alipay'],
  wechat: ['微信', 'WeChat'],
  bank: ['银行卡', 'Bank card'],
};

export function AdsPage() {
  const t = useT();
  const [intent, setIntent] = useState<Intent>('buy');
  const [amount, setAmount] = useState('');
  const [pay, setPay] = useState<PayMethod | ''>('');
  const [ads, setAds] = useState<Ad[] | null>(null);
  const [accounts, setAccounts] = useState<Map<string, AccountView> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ordering, setOrdering] = useState<Ad | null>(null);
  const wallet = useWallet();
  const session = useSession();
  const [tick] = useReloadClock();
  const adSide = intent === 'buy' ? 'sell' : 'buy';

  useEffect(() => {
    let alive = true;
    setError(null);
    listAds({ side: adSide }).then((rows) => { if (alive) setAds(rows); }).catch((e: Error) => { if (alive) { setError(e.message); setAds([]); } });
    return () => { alive = false; };
  }, [adSide, tick, session.live]);

  useEffect(() => session.subscribe((event) => {
    if (event.type === 'order' || event.type === 'balance') {
      listAds({ side: adSide }).then(setAds).catch(() => undefined);
    }
  }), [session, adSide]);

  useEffect(() => {
    if (!ads?.length) { setAccounts(new Map()); return; }
    const ids = [...new Set(ads.flatMap((ad) => [ad.merchant, ad.deposit_account, ad.trade_account].filter(Boolean)))];
    let alive = true;
    loadAccounts(ids).then((rows) => { if (alive) setAccounts(rows); }).catch(() => { if (alive) setAccounts(new Map()); });
    return () => { alive = false; };
  }, [ads]);

  useResolveAccountNames(ads?.flatMap((ad) => [ad.merchant, ad.arbiter, ad.trade_account, ad.deposit_account]) ?? []);

  const rows = useMemo(() => {
    if (!ads) return [];
    const visible = ads.filter((ad) => ad.side === adSide && ad.status === 'open' && adMatchesFilters(ad, { pay }) && depositOk(ad, accounts));
    const amountCents = parseAmountFilter(amount);
    const priced = amountCents == null ? visible : visible.filter((ad) => adMatchesFilters(ad, { amountCents }));
    return sortAds(priced, adSide);
  }, [ads, accounts, adSide, pay, amount]);

  const amountInvalid = amount.trim() !== '' && parseAmountFilter(amount) === null;
  const payAll = intent === 'buy' ? t('所有支付方式', 'All payment methods') : t('所有收款方式', 'All receiving methods');

  return (
    <section className="page board" data-testid="ads-page">
      <h1 className="sr">{intent === 'buy' ? t('买入 USD', 'Buy USD') : t('卖出 USD', 'Sell USD')}</h1>
      <div className="trade-row">
        <div className="trade-switch" role="tablist">
          <button type="button" className={intent === 'buy' ? 'on' : ''} onClick={() => setIntent('buy')} data-testid="intent-buy">{t('买入', 'Buy')}</button>
          <button type="button" className={intent === 'sell' ? 'on' : ''} onClick={() => setIntent('sell')} data-testid="intent-sell">{t('卖出', 'Sell')}</button>
        </div>
        <span className="asset-tab" data-testid="asset-usd">USD</span>
      </div>
      <div className="filter-row">
        <label className="field amount-field">
          <span className="sr">{t('交易金额', 'Amount')}</span>
          <input value={amount} inputMode="decimal" placeholder={t('交易金额', 'Amount')} onChange={(e) => setAmount(e.target.value)} data-testid="amount-filter" />
        </label>
        <label className="field fiat-field">
          <span className="sr">{t('法币', 'Fiat')}</span>
          <select value="CNY" disabled data-testid="fiat-cny"><option>CNY</option></select>
        </label>
        <label className="field pay-field">
          <span className="sr">{payAll}</span>
          <select value={pay} onChange={(e) => setPay(e.target.value as PayMethod | '')} data-testid="pay-filter">
            <option value="">{payAll}</option>
            {(Object.keys(PAY_LABEL) as PayMethod[]).map((id) => <option key={id} value={id}>{t(PAY_LABEL[id][0], PAY_LABEL[id][1])}</option>)}
          </select>
        </label>
      </div>
      {amountInvalid ? <p className="hint warn-t" data-testid="amount-invalid">{t('交易金额请填写 CNY，最多两位小数。', 'Enter the amount in CNY, with at most two decimal places.')}</p> : null}
      {error ? <div className="banner bad" data-testid="load-error">{t('读取广告失败：', 'Could not load ads: ')}{error}</div> : null}
      {!session.live && session.session ? <p className="hint" data-testid="stream-fallback">{t('实时推送未连接，页面会定时刷新。', 'Live updates are offline. The page will refresh on a timer.')}</p> : null}
      <table className="ads" data-testid="ads-table">
        <thead>
          <tr>
            <th>{t('广告方', 'Advertiser')}</th>
            <th>{t('价格', 'Price')}</th>
            <th>{t('数量/订单限额', 'Available / Limit')}</th>
            <th>{t('支付方式', 'Payment')}</th>
            <th className="trade-col">{t('交易', 'Trade')}</th>
          </tr>
        </thead>
        <tbody>
          {ads == null ? <tr><td colSpan={5} className="muted" data-testid="ads-loading">{t('正在读取广告…', 'Loading ads…')}</td></tr> : null}
          {ads && rows.length === 0 ? <tr><td colSpan={5} className="muted" data-testid="ads-empty">{t('暂无广告', 'No ads')}</td></tr> : null}
          {rows.map((ad) => {
            const name = displayAccountName(ad.merchant);
            const minCny = cnyLimit(ad.min, ad.price);
            const maxCny = cnyLimit(ad.max, ad.price);
            return (
              <tr key={ad.id} data-testid="ad-row">
                <td>
                  <div className="who">
                    <span className="avatar" aria-hidden="true">{avatarChar(name)}</span>
                    <div>
                      <div className="who-name"><AccountLabel id={ad.merchant} href={`#/m/${ad.merchant}`} /></div>
                      <div className="muted small">{ad.trades ?? '—'} {t('成交量', 'trades')} | {ad.completion_rate == null ? '—' : `${(ad.completion_rate * 100).toFixed(2)}%`} {t('成交率', 'completion')}</div>
                    </div>
                  </div>
                  <div className="pay-time muted small">{payWindowLabel(ad.pay_secs || 3600)}</div>
                </td>
                <td><div className="price-lg">￥ {ad.price}</div></td>
                <td>
                  <div>{formatUsdAmount(ad.remaining || ad.total)} USD</div>
                  <div className="muted small">{minCny ?? '—'} CNY - {maxCny ?? '—'} CNY</div>
                </td>
                <td>
                  <div className="pay-list">
                    {ad.pay.map((id) => (
                      <span key={id} className="pay-item"><i className={`pay-bar ${id}`} />{t(PAY_LABEL[id][0], PAY_LABEL[id][1])}</span>
                    ))}
                  </div>
                </td>
                <td className="trade-col">
                  <button type="button" className={`trade-btn ${intent}`} data-testid="trade-btn" onClick={() => setOrdering(ad)}>
                    {intent === 'buy' ? t('购买 USD', 'Buy USD') : t('出售 USD', 'Sell USD')}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {ordering ? <OrderDialog ad={ordering} user={wallet.account?.id ?? null} loggedIn={Boolean(session.session)} onNeedLogin={() => session.login()} onClose={() => setOrdering(null)} /> : null}
    </section>
  );
}

function depositOk(ad: Ad, accounts: Map<string, AccountView> | null): boolean {
  if (!accounts || accounts.size === 0) return true;
  const deposit = accounts.get(ad.deposit_account);
  if (!deposit) return true;
  return isDisplayAuthority(deposit.owner as ChainAuthority, ad.merchant, p2pConfig.platformAccount)
    && isDisplayAuthority(deposit.active as ChainAuthority, ad.merchant, p2pConfig.platformAccount);
}

function avatarChar(name: string): string {
  const trimmed = name.trim();
  return trimmed ? [...trimmed][0]! : '?';
}

export function SoonPage({ page }: { page: string }) {
  const t = useT();
  const title = page === 'orders' ? t('订单', 'Orders') : page === 'merchant' ? t('商家', 'Merchant') : page === 'arbiter' ? t('仲裁', 'Arbiter') : t('平台', 'Platform');
  return (
    <section className="page" data-testid="soon-page">
      <div className="page-head"><h1>{title}</h1></div>
      <div className="panel empty">
        <p>{t('没有这个页面。', 'This page does not exist.')}</p>
      </div>
    </section>
  );
}
