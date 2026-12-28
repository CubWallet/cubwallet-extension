import React, { useEffect, useMemo, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer } from './prefs';
import { HelpTip, PageHeader, TxSuccess } from './kit';
import { gloss } from '../lib/glossary';
import { formatAmount, parseAmount, shownError } from '../lib/amount';
import { applyDeltas, asBig, collateralRatioX1000, formatRatioPct, percentToRatio, ratioWarning } from '../lib/smartcoin';
import type { AssetRef, CallPositionView, SmartcoinState, WalletState } from '../lib/messages';
import { ConfirmOps, useOpsFlow } from './ops-flow';
import { usePropose } from './propose';
import { SettleForm } from './asset-settle';

type Mode = 'borrow' | 'repay' | 'add' | 'remove' | 'bid' | 'settle';

export function SmartcoinScreen({ state, accountId, watchOnly, onBack }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const load = useAsync();
  const [data, setData] = useState<SmartcoinState | null>(null);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<(AssetRef & { bitasset?: string })[]>([]);
  const [assetId, setAssetId] = useState<string>('');
  const [mode, setMode] = useState<Mode>('borrow');
  const [colStr, setColStr] = useState('');
  const [debtStr, setDebtStr] = useState('');
  const [tcrStr, setTcrStr] = useState('');
  const reload = (id?: string) => load.run(async () => {
    const s = await send<SmartcoinState>({ type: 'getSmartcoinState', accountId, assetId: id || undefined });
    setData(s);
    return s;
  });
  useEffect(() => {
    void send<(AssetRef & { bitasset?: string })[]>({ type: 'searchBitassets', query: '' }).then((r) => {
      setHits(r);
      if (r[0] && !assetId) { setAssetId(r[0].id); void reload(r[0].id); }
    });
    void reload();
  }, [accountId]);
  useEffect(() => { if (assetId) void reload(assetId); }, [assetId, accountId]);
  const market = data?.market;
  const position = data?.positions.find((p) => p.debtAsset.id === assetId) ?? null;
  useEffect(() => {
    if (market?.globallySettled && mode !== 'settle') setMode('bid');
    else if (!market?.globallySettled && mode === 'bid') setMode('borrow');
  }, [market?.globallySettled]);
  const setModeAndReset = (m: Mode) => {
    setMode(m);
    setColStr('');
    setDebtStr('');
  };

  const preview = useMemo(() => {
    if (!market) return null;
    try {
      const cur = { collateral: asBig(position?.collateral ?? 0), debt: asBig(position?.debt ?? 0) };
      const colP = market.backing.precision, debtP = market.asset.precision;
      let dCol = 0n, dDebt = 0n;
      if (mode === 'borrow') { dCol = colStr ? parseAmount(colStr, colP) : 0n; dDebt = debtStr ? parseAmount(debtStr, debtP) : 0n; }
      else if (mode === 'repay') { dDebt = debtStr ? -parseAmount(debtStr, debtP) : 0n; dCol = colStr ? -parseAmount(colStr, colP) : 0n; }
      else if (mode === 'add') dCol = colStr ? parseAmount(colStr, colP) : 0n;
      else if (mode === 'remove') dCol = colStr ? -parseAmount(colStr, colP) : 0n;
      else { dCol = colStr ? parseAmount(colStr, colP) : 0n; dDebt = debtStr ? parseAmount(debtStr, debtP) : 0n; }
      const next = mode === 'bid' ? cur : applyDeltas(cur, dCol, dDebt);
      const tcr = tcrStr.trim() ? percentToRatio(Number(tcrStr)) : undefined;
      let cr: bigint | null = null;
      if (mode !== 'bid' && market.feed && next.debt > 0n) {
        cr = collateralRatioX1000(next.collateral, next.debt, market.feed, market.asset.id);
      }
      const warn = mode === 'bid' ? null : ratioWarning(cr, market.mcr, tcr);
      return { dCol, dDebt, next, tcr, cr, warn };
    } catch (e) {
      return { error: shownError(e, t) };
    }
  }, [market, position, mode, colStr, debtStr, tcrStr, t]);

  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('智能币交易已提交', 'Smartcoin transaction submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={onBack} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认智能币操作', 'Confirm smartcoin')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} />;
  }

  const search = () => void send<(AssetRef & { bitasset?: string })[]>({ type: 'searchBitassets', query }).then(setHits);
  const submit = async () => {
    if (!market || !preview || 'error' in preview) return;
    let raw: unknown[];
    if (mode === 'bid') {
      if (preview.dCol <= 0n || preview.dDebt <= 0n) return;
      raw = [['bid_collateral', {
        fee: { amount: 0, asset_id: '1.3.0' }, bidder: accountId,
        additional_collateral: { amount: preview.dCol.toString(), asset_id: market.backing.id },
        debt_covered: { amount: preview.dDebt.toString(), asset_id: market.asset.id },
        extensions: [],
      }]];
    } else {
      if (preview.dCol === 0n && preview.dDebt === 0n && preview.tcr == null) return;
      const extensions = preview.tcr != null ? { target_collateral_ratio: preview.tcr } : [];
      raw = [['call_order_update', {
        fee: { amount: 0, asset_id: '1.3.0' }, funding_account: accountId,
        delta_collateral: { amount: preview.dCol.toString(), asset_id: market.backing.id },
        delta_debt: { amount: preview.dDebt.toString(), asset_id: market.asset.id },
        extensions,
      }]];
    }
    const packed = await propose.wrap(raw);
    void flow.runPreview(packed.operations, packed.signer);
  };

  const bal = (id: string) => data?.balances.find((b) => b.asset_id === id);
  const showCol = true; // repay may also withdraw collateral
  const showDebt = mode !== 'add';
  const showTcr = mode !== 'bid';
  const colLabel = mode === 'bid' ? t('追加抵押', 'Additional collateral')
    : mode === 'remove' ? t('取回抵押', 'Collateral to unlock')
    : mode === 'repay' ? t('取回抵押(可选)', 'Collateral to unlock (optional)')
    : t('抵押 (BTS 等)', 'Collateral');
  const debtLabel = mode === 'bid' ? t('承担债务', 'Debt covered')
    : mode === 'repay' ? t('偿还数量', 'Repay amount')
    : t('借入数量', 'Borrow amount');

  return (
    <div className="screen" data-testid="defi-smartcoin">
      <PageHeader title={t('智能币', 'Smartcoins')} hint={gloss(t, 'smartcoin')} onBack={onBack} />
      <div className="screen-body">
        <ErrorBox error={load.error} />
        {data?.positions.length ? (
          <div className="defi-section" data-testid="smartcoin-positions">
            <h3 className="defi-sub page-title-row">{t('当前债仓', 'Open positions')}<HelpTip text={gloss(t, 'collateralRatio')} /></h3>
            {data.positions.map((p: CallPositionView) => (
              <button type="button" key={p.id} className={`position-card level-${p.level}`} data-testid="smartcoin-position" onClick={() => setAssetId(p.debtAsset.id)}>
                <b>{formatAmount(p.debt, p.debtAsset.precision)} {p.debtAsset.symbol}</b>
                <span className="menu-sub">{t('抵押', 'Collateral')} {formatAmount(p.collateral, p.backingAsset.precision)} {p.backingAsset.symbol}</span>
                <span className={`ratio ${p.level}`} data-testid="smartcoin-cr">{t('抵押率', 'Ratio')} {p.crText} · MCR {formatRatioPct(p.mcr)}</span>
                <span className="menu-sub">{t('喂价', 'Feed')} {p.feedText}</span>
                <span className="menu-sub">{t('爆仓价', 'Call price')} {p.callPriceText}</span>
                {p.targetRatio != null ? <span className="menu-sub">{t('目标抵押率', 'Target ratio')} {formatRatioPct(p.targetRatio)}</span> : null}
                {p.warningZh ? <span className={`warn-inline ${p.level}`}>{t(p.warningZh, p.warningEn ?? p.warningZh)}</span> : null}
              </button>
            ))}
          </div>
        ) : <p className="small muted">{t('当前账户没有债仓。', 'This account has no debt positions.')}</p>}

        <label className="field"><span className="field-label">{t('智能币', 'Smartcoin')}</span>
          <input data-testid="smartcoin-search" value={query} onChange={(e) => setQuery(e.target.value)} onBlur={search} onKeyDown={(e) => { if (e.key === 'Enter') search(); }} placeholder="CNY, USD…" />
        </label>
        <div className="chip-row" data-testid="smartcoin-hits">
          {hits.map((a) => (
            <button type="button" key={a.id} className={`word-chip${assetId === a.id ? ' on' : ''}`} data-testid="smartcoin-asset" onClick={() => setAssetId(a.id)}>{a.symbol}</button>
          ))}
        </div>

        {market ? (
          <>
            <dl className="kv-list" data-testid="smartcoin-market">
              <dt className="page-title-row">{t('喂价', 'Feed')}<HelpTip text={gloss(t, 'feed')} /></dt><dd>{market.feedText}</dd>
              <dt className="page-title-row">MCR / MSSR<HelpTip text={`${gloss(t, 'mcr')} ${gloss(t, 'mssr')}`} /></dt><dd>{formatRatioPct(market.mcr)} / {formatRatioPct(market.mssr)}</dd>
            </dl>
            {market.feedExpired ? <div className="error" data-testid="smartcoin-feed-expired">{t('喂价可能已过期,请谨慎操作。', 'The price feed may be expired. Proceed with caution.')}</div> : null}
            {market.globallySettled ? (
              <div className="warn" data-testid="smartcoin-settled">{t('该资产已全局清算,不能再开新仓。持有人仍可清算剩余智能币,空头可竞价抵押。', 'This asset is globally settled. New loans are closed. Holders can still settle remaining smartcoins, and shorts can bid collateral.')}</div>
            ) : null}

            <div className="seg-tabs nowrap" data-testid="smartcoin-mode">
              {market.globallySettled
                ? ([['bid', t('竞价抵押', 'Bid collateral')], ['settle', t('清算', 'Settle')]] as const).map(([k, lab]) => (
                  <button type="button" key={k} className={`seg ${mode === k ? 'active' : ''}`} data-testid={`smartcoin-tab-${k}`} onClick={() => setModeAndReset(k)}>{lab}</button>
                ))
                : ([['borrow', t('借款', 'Borrow')], ['repay', t('还款', 'Repay')], ['add', t('增加抵押', 'Add collateral')], ['remove', t('减少抵押', 'Remove collateral')], ['settle', t('清算', 'Settle')]] as const).map(([k, lab]) => (
                  <button type="button" key={k} className={`seg ${mode === k ? 'active' : ''}`} data-testid={`smartcoin-tab-${k}`} onClick={() => setModeAndReset(k)}>{lab}</button>
                ))}
            </div>
            {mode === 'settle' ? <SettleForm state={state} accountId={accountId} watchOnly={watchOnly} assetId={assetId} embedded onBack={onBack} /> : null}
            {mode === 'bid' ? <p className="small muted page-title-row">{t('竞价抵押', 'Bid collateral')}<HelpTip text={gloss(t, 'bidCollateral')} /></p> : null}
            {mode === 'borrow' || mode === 'add' || mode === 'remove' || mode === 'repay' ? (
              <p className="small muted page-title-row">{t('初始质押率', 'Initial collateral ratio')}<HelpTip text={gloss(t, 'icr')} /></p>
            ) : null}

            {mode !== 'settle' && showCol ? (
              <label className="field"><span className="field-label page-title-row">{colLabel}<HelpTip text={gloss(t, 'collateral')} /></span>
                <input data-testid="smartcoin-collateral" value={colStr} onChange={(e) => setColStr(e.target.value)} inputMode="decimal" placeholder="0" />
                <span className="hint">{t('可用', 'Available')} {formatAmount(bal(market.backing.id)?.amount ?? '0', market.backing.precision)} {market.backing.symbol}</span>
              </label>
            ) : null}
            {mode !== 'settle' && showDebt ? (
              <label className="field"><span className="field-label">{debtLabel}</span>
                <input data-testid="smartcoin-debt" value={debtStr} onChange={(e) => setDebtStr(e.target.value)} inputMode="decimal" placeholder="0" />
                {mode === 'repay' ? <span className="hint">{t('当前债务', 'Current debt')} {formatAmount(position?.debt ?? '0', market.asset.precision)} {market.asset.symbol}</span> : null}
              </label>
            ) : null}
            {mode !== 'settle' && showTcr ? (
              <label className="field"><span className="field-label page-title-row">{t('目标抵押率 % (可选)', 'Target collateral ratio % (optional)')}<HelpTip text={gloss(t, 'tcr')} /></span>
                <input data-testid="smartcoin-tcr" value={tcrStr} onChange={(e) => setTcrStr(e.target.value)} inputMode="decimal" placeholder={String(market.mcr / 10 + 20)} />
                <span className="hint page-title-row">{t('可选', 'Optional')}<HelpTip text={t('单位为百分比。留空表示不修改。', 'Entered as a percent. Leave blank to leave it unchanged.')} /></span>
              </label>
            ) : null}

            {mode !== 'settle' && preview && 'error' in preview ? <div className="error">{preview.error}</div> : null}
            {mode !== 'settle' && mode !== 'bid' && preview && !('error' in preview) && preview.cr != null ? (
              <p className={`small ratio ${preview.warn?.level ?? 'ok'} page-title-row`} data-testid="smartcoin-next-cr">
                {t('操作后抵押率', 'Resulting ratio')} {formatRatioPct(preview.cr)}
                <HelpTip text={gloss(t, 'collateralRatio')} />
                {preview.warn ? ` — ${t(preview.warn.zh, preview.warn.en)}` : ''}
              </p>
            ) : null}
            {mode !== 'settle' && position && mode !== 'bid' ? <p className="small muted" data-testid="smartcoin-current-cr">{t('当前抵押率', 'Current ratio')} {position.crText}</p> : null}

            {mode !== 'settle' && market.globallySettled && data?.bids && data.bids.length > 0 ? (
              <div className="defi-section">
                <h3 className="defi-sub">{t('现有竞价', 'Existing bids')}</h3>
                <ul className="list compact">{data.bids.map((b, i) => <li key={b.id ?? i}>{b.bidderName ?? b.bidder}: {b.additionalCollateral} / {b.debtCovered}</li>)}</ul>
              </div>
            ) : null}

            {mode !== 'settle' && watchOnly ? <p className="small muted">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</p> : null}
            {mode !== 'settle' ? <ErrorBox error={flow.previewRun.error} /> : null}
            {mode !== 'settle' ? propose.bar : null}
            {mode !== 'settle' ? <button className="primary big" data-testid="smartcoin-continue" disabled={watchOnly || flow.previewRun.busy || !preview || 'error' in preview} onClick={() => void submit()}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button> : null}
          </>
        ) : load.busy ? <p className="small muted">{t('正在读取智能币数据…', 'Loading smartcoin data…')}</p> : null}
      </div>
    </div>
  );
}
