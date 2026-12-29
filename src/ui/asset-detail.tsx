import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { AssetIcon, HelpTip, Icon, PageHeader, VerifiedBadge } from './kit';
import { formatAmount } from '../lib/amount';
import { formatFiatFixed, isFiatCurrency } from '../lib/prices';
import type { AssetDetails, WalletState } from '../lib/messages';
import type { Nav } from './nav';
import { openTrade, tradeAvailable } from '../lib/trade-link';
import { openManage } from '../lib/manage-link';
import { useWhitelist } from './whitelist-store';
import { receiveRouteArg } from './product-copy';

export function AssetDetailScreen({ state, nav, assetId }: { state: WalletState; nav: Nav; assetId: string }) {
  const t = useT();
  const { lang, settings } = usePrefs();
  const explorer = useExplorer(state.network);
  const account = state.accounts.find((a) => a.id === state.selectedAccountId);
  const currency = settings?.preferences.currency ?? 'CNY';
  const [info, setInfo] = useState<AssetDetails | null>(null);
  const [prices, setPrices] = useState<{ assets: Record<string, { bts: number | null; CNY: number | null; USD: number | null; EUR: number | null }> } | null>(null);
  const { busy, error, run } = useAsync();
  const whitelist = useWhitelist(state.network);
  const verified = !!(info && (whitelist?.assets ?? []).some((a) => a.id === info.id));
  useEffect(() => {
    void run(async () => setInfo(await send({ type: 'getAssetDetails', assetId, accountId: account?.id })));
  }, [assetId, account?.id, state.network]);
  useEffect(() => {
    if (!info || currency === 'none') { setPrices(null); return; }
    void send<{ assets: Record<string, { bts: number | null; CNY: number | null; USD: number | null; EUR: number | null }> }>({ type: 'getPrices', assetIds: [info.id] }).then(setPrices, () => setPrices(null));
  }, [info?.id, currency, state.network]);
  if (!info && (busy || !error)) {
    return (
      <div className="screen" data-testid="asset-detail">
        <PageHeader title={t('资产详情', 'Asset details')} onBack={nav.back} />
        <div className="screen-body"><div className="muted">{t('正在加载…', 'Loading…')}</div></div>
      </div>
    );
  }
  if (!info) {
    return (
      <div className="screen" data-testid="asset-detail">
        <PageHeader title={t('资产详情', 'Asset details')} onBack={nav.back} />
        <div className="screen-body"><ErrorBox error={error} /></div>
      </div>
    );
  }
  const amt = info.balance != null ? Number(info.balance) / 10 ** info.precision : null;
  const unit = prices?.assets[info.id];
  let fiat: string | null = null;
  let priceLine: string | null = null;
  if (amt != null && Number.isFinite(amt) && isFiatCurrency(currency) && unit?.[currency] != null) {
    fiat = formatFiatFixed(amt * unit[currency]!, currency);
    priceLine = formatFiatFixed(unit[currency]!, currency) + (lang === 'en' ? ' per token' : ' / 枚');
  } else if (amt != null && currency === 'BTS' && info.id !== '1.3.0' && unit?.bts != null) {
    fiat = `≈ ${formatAmount(Math.round(amt * unit.bts * 1e5).toString(), 5)} BTS`;
  }
  const url = explorer('asset', info.symbol);
  const haveBal = info.balance != null && info.balance !== '0';
  return (
    <div className="screen" data-testid="asset-detail">
      <PageHeader title={info.symbol} onBack={nav.back} />
      <div className="screen-body">
        <div className="asset-hero">
          <AssetIcon symbol={info.symbol} id={info.id} size={48} />
          <div>
            <h1 className="asset-symbol-row"><span className="asset-symbol">{info.symbol}</span>{verified ? <VerifiedBadge title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}</h1>
            <div className="muted">{info.shortName || info.description || info.symbol}</div>
          </div>
        </div>
        {info.description && info.description !== info.shortName ? <p className="asset-desc">{info.description}</p> : null}
        <div className="balance-block">
          <div className="balance-big" data-testid="asset-balance">{formatAmount(info.balance ?? '0', info.precision)} <span>{info.symbol}</span></div>
          {fiat ? <div className="fiat-total" data-testid="asset-fiat">{fiat}</div> : null}
        </div>
        <div className="asset-actions">
          <button type="button" className="primary" data-testid="asset-send" disabled={!account || account.watchOnly || !haveBal} onClick={() => nav.go('send', info.id)}>{t('发送', 'Send')}</button>
          <button type="button" data-testid="asset-receive" disabled={!account} onClick={() => nav.go('receive', receiveRouteArg(info.id, info.symbol))}>{t('接收', 'Receive')}</button>
          <button type="button" data-testid="asset-swap" disabled={!account || account.watchOnly} onClick={() => nav.go('swap', info.id)}>{t('兑换', 'Swap')}</button>
          {tradeAvailable(state.network) ? <button type="button" data-testid="asset-trade" title={t('在 CubWallet Trade 打开该币的行情和交易页(新标签页)', 'Open this token on CubWallet Trade (new tab)')} onClick={() => openTrade(info.symbol)}><Icon name="candles" size={14} /> {t('交易', 'Trade')}</button> : null}
          {account && info.issuer === account.id ? <button type="button" data-testid="asset-manage" onClick={() => openManage({ account: account.name, network: state.network, section: 'assets', asset: info.id })}>{t('管理资产', 'Manage asset')}</button> : null}
          <button type="button" data-testid="asset-create" onClick={() => openManage({ account: account?.name, network: state.network, section: 'assets', mode: 'create' })}>{t('创建资产', 'Create asset')}</button>
          {info.isBitasset ? <button type="button" data-testid="asset-settle" disabled={!account} onClick={() => account && openManage({ account: account.name, network: state.network, section: 'stablecoin', asset: info.id, mode: 'settle' })}>{t('清算', 'Settle')}</button> : null}
        </div>
        <dl className="kv-list" data-testid="asset-meta">
          <dt>{t('资产 ID', 'Asset ID')}</dt><dd className="mono">{info.id}</dd>
          <dt>{t('发行人', 'Issuer')}</dt><dd>{info.issuerName || info.issuer}{info.issuerName ? <span className="muted"> · {info.issuer}</span> : null}</dd>
          <dt>{t('精度', 'Precision')}</dt><dd>{info.precision}</dd>
          <dt>{t('当前供应量', 'Current supply')}</dt><dd>{formatAmount(info.currentSupply, info.precision)}</dd>
          <dt>{t('最大供应量', 'Max supply')}</dt><dd>{formatAmount(info.maxSupply, info.precision)}</dd>
          <dt>{t('市场手续费', 'Market fee')}</dt><dd>{info.marketFeePercent}%{info.maxMarketFee !== '0' ? ` · ${t('上限', 'cap')} ${formatAmount(info.maxMarketFee, info.precision)}` : ''}</dd>
          <dt>{t('已开启标志', 'Flags')}</dt><dd>{lang === 'en' ? info.flagSummaryEn : info.flagSummaryZh}</dd>
          <dt>{t('权限', 'Permissions')}</dt><dd>{lang === 'en' ? info.permissionSummaryEn : info.permissionSummaryZh}</dd>
          {priceLine ? <><dt>{t('价格', 'Price')}</dt><dd data-testid="asset-price">{priceLine}</dd></> : null}
        </dl>
        {url ? <a className="btn" href={url} target="_blank" rel="noreferrer noopener" data-testid="asset-explorer"><Icon name="external" size={14} /> {t('在区块浏览器查看', 'View in explorer')}</a> : null}
        <div className="asset-secondary" data-testid="asset-secondary">
          <h3 className="page-title-row">{t('其他操作', 'Other actions')}<HelpTip text={t('销毁和转入黑洞是分开的操作,都不可恢复。', 'Burn and send-to-black-hole are separate actions. Neither can be undone.')} /></h3>
          <div className="asset-secondary-actions">
            <button type="button" data-testid="asset-burn" disabled={!account} onClick={() => nav.go('asset-burn', info.id)}>{t('销毁', 'Burn')}</button>
            <button type="button" data-testid="asset-blackhole" disabled={!account} onClick={() => nav.go('asset-blackhole', info.id)}>{t('转入黑洞', 'Send to black hole')}</button>
          </div>
        </div>
        <ErrorBox error={error} />
      </div>
    </div>
  );
}
