import React from 'react';
import { ErrorBox } from './common';
import { useT, usePrefs } from './prefs';
import { fmtTime } from './kit';
import { formatAmount, shownError } from '../lib/amount';
import { feeRatePercent } from '../lib/defi-ops';
import { formatFiatFixed, isFiatCurrency } from '../lib/prices';
import {
  formatCreditDuration, positionFiat, type HomeDefiView,
} from '../lib/home-defi';
import type { Currency } from '../lib/settings';

type Prices = Record<string, { bts: number | null; CNY: number | null; USD: number | null; EUR: number | null }>;

export function HomeDefiPanel({
  view, loading, error, currency, prices, onRetry,   onPool, onCredit, onSmartcoin, onCreatePool,
}: {
  view: HomeDefiView | null;
  loading: boolean;
  error: unknown;
  currency: Currency;
  prices: Prices | null;
  onRetry: () => void;
  onPool: (poolId: string) => void;
  onCredit: () => void;
  onSmartcoin: () => void;
  onCreatePool?: () => void;
}) {
  const t = useT();
  const { lang } = usePrefs();
  const zh = lang !== 'en';
  if (loading && !view) return <div className="small muted center-text" data-testid="home-defi-loading">{t('正在读取去中心化金融仓位…', 'Loading DeFi positions…')}</div>;
  if (error && !view) {
    return (
      <div data-testid="home-defi-error">
        <ErrorBox error={shownError(error, t)} />
        <button type="button" className="small-btn" data-testid="home-defi-retry" onClick={onRetry}>{t('重试', 'Retry')}</button>
      </div>
    );
  }
  if (!view) return null;
  const note = (n: { zh: string; en: string } | undefined, testid: string) => n
    ? <div className="error" data-testid={testid}>{zh ? n.zh : n.en}</div>
    : null;
  const fiat = (parts: { assetId: string; amount: string; precision: number }[]) => {
    if (!prices || currency === 'none') return null;
    const n = positionFiat(parts, prices, currency);
    if (n == null) return null;
    if (isFiatCurrency(currency)) return formatFiatFixed(n, currency);
    return `≈ ${formatAmount(Math.round(n * 1e5).toString(), 5)} BTS`;
  };
  const rows = view.pools.length + view.offers.length + view.borrows.length + view.lends.length + view.calls.length;
  const notes = !!(view.notes.pools || view.notes.credit || view.notes.calls);
  return (
    <div className="home-defi" data-testid="home-defi">
      {view.pools.length || view.notes.pools ? (
        <section>
          <div className="section-head">
            <h3 className="defi-sub">{t('流动池', 'Liquidity pools')}</h3>
            {onCreatePool ? <button type="button" className="small-btn" data-testid="home-pool-create" onClick={onCreatePool}>{t('创建', 'Create')}</button> : null}
          </div>
          {note(view.notes.pools, 'home-defi-pools-error')}
          {view.pools.map((p) => {
            const value = fiat([
              { assetId: p.assetA.id, amount: p.amountA, precision: p.assetA.precision },
              { assetId: p.assetB.id, amount: p.amountB, precision: p.assetB.precision },
            ]);
            return (
              <button type="button" key={p.poolId} className="asset-row home-defi-row" data-testid="home-lp-row" data-pool={p.poolId} onClick={() => onPool(p.poolId)}>
                <span className="asset-main">
                  <b>{p.assetA.symbol} / {p.assetB.symbol}</b>
                  <span className="home-defi-sub">{t('份额', 'Shares')} {formatAmount(p.shareAmount, p.sharePrecision)} {p.shareSymbol}</span>
                  <span className="home-defi-sub">{formatAmount(p.amountA, p.assetA.precision)} {p.assetA.symbol} + {formatAmount(p.amountB, p.assetB.precision)} {p.assetB.symbol}</span>
                </span>
                {value ? <span className="amt"><span className="fiat-value" data-testid="home-lp-fiat">{value}</span></span> : null}
              </button>
            );
          })}
        </section>
      ) : null}
      {view.offers.length || view.borrows.length || view.lends.length || view.notes.credit ? (
        <section>
          <h3 className="defi-sub">{t('借贷', 'Lending')}</h3>
          {note(view.notes.credit, 'home-defi-credit-error')}
          {view.offers.map((o) => {
            const value = fiat([{ assetId: o.assetId, amount: o.available, precision: o.precision }]);
            return (
              <button type="button" key={o.id} className="asset-row home-defi-row" data-testid="home-offer-row" data-offer={o.id} onClick={onCredit}>
                <span className="asset-main">
                  <b>{t('借出', 'Lending')} {o.symbol}</b>
                  <span className="home-defi-sub">{t('可用', 'Available')} {formatAmount(o.available, o.precision)} / {t('总计', 'Total')} {formatAmount(o.total, o.precision)} {o.symbol}</span>
                  <span className="home-defi-sub">{t('费率', 'Fee')} {feeRatePercent(o.feeRate)} · {t('期限', 'Duration')} {formatCreditDuration(o.maxDurationSeconds, zh)}{o.enabled ? '' : ` · ${t('已关闭', 'Disabled')}`}</span>
                </span>
                {value ? <span className="amt"><span className="fiat-value">{value}</span></span> : null}
              </button>
            );
          })}
          {view.borrows.map((d) => (
            <button type="button" key={`b-${d.id}`} className="asset-row home-defi-row" data-testid="home-borrow-row" data-deal={d.id} onClick={onCredit}>
              <span className="asset-main">
                <b>{t('借入', 'Borrowed')} {formatAmount(d.debtAmount, d.debtPrecision)} {d.debtSymbol}</b>
                <span className="home-defi-sub">{t('抵押', 'Collateral')} {formatAmount(d.collateralAmount, d.collateralPrecision)} {d.collateralSymbol}</span>
                <span className="home-defi-sub">{t('还款截止', 'Repay by')} {fmtTime(d.latestRepayTime, lang) || '—'}{d.counterpartyName ? ` · ${d.counterpartyName}` : ''}</span>
              </span>
            </button>
          ))}
          {view.lends.map((d) => (
            <button type="button" key={`l-${d.id}`} className="asset-row home-defi-row" data-testid="home-lend-row" data-deal={d.id} onClick={onCredit}>
              <span className="asset-main">
                <b>{t('出借', 'Lent')} {formatAmount(d.debtAmount, d.debtPrecision)} {d.debtSymbol}</b>
                <span className="home-defi-sub">{t('抵押', 'Collateral')} {formatAmount(d.collateralAmount, d.collateralPrecision)} {d.collateralSymbol}</span>
                <span className="home-defi-sub">{t('还款截止', 'Repay by')} {fmtTime(d.latestRepayTime, lang) || '—'}{d.counterpartyName ? ` · ${d.counterpartyName}` : ''}</span>
              </span>
            </button>
          ))}
        </section>
      ) : null}
      {view.calls.length || view.notes.calls ? (
        <section>
          <h3 className="defi-sub">{t('抵押债仓', 'Margin debt')}</h3>
          {note(view.notes.calls, 'home-defi-calls-error')}
          {view.calls.map((p) => (
            <button type="button" key={p.id} className={`asset-row home-defi-row level-${p.level}`} data-testid="home-defi-call" data-call={p.id} onClick={onSmartcoin}>
              <span className="asset-main">
                <b>{p.debtAsset.symbol}</b>
                <span className="home-defi-sub">{t('债务', 'Debt')} {formatAmount(p.debt, p.debtAsset.precision)} {p.debtAsset.symbol} · {t('抵押', 'Collateral')} {formatAmount(p.collateral, p.backingAsset.precision)} {p.backingAsset.symbol}</span>
                <span className="home-defi-sub">{t('抵押率', 'Ratio')} {p.crText} · {t('爆仓价', 'Call price')} {p.callPriceText}</span>
              </span>
            </button>
          ))}
        </section>
      ) : null}
      {!rows && !notes ? (
        <div className="empty" data-testid="home-defi-empty">
          {t('这个账户还没有流动池、借贷或抵押债仓。', 'This account has no pool, lending, or margin positions.')}
          {onCreatePool ? <div><button type="button" className="small-btn" data-testid="home-pool-create" onClick={onCreatePool}>{t('创建流动池', 'Create liquidity pool')}</button></div> : null}
        </div>
      ) : null}
    </div>
  );
}
