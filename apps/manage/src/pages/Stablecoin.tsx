import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { applyDeltas, asBig, collateralRatioX1000, formatRatioPct, percentToRatio } from '../../../../src/lib/smartcoin';
import { buildAssetSettle, estimateSettlePayout } from '../../../../src/lib/holder-ops';
import { loadFull, loadSmartMarket, searchBitassets, settleBlocked, type AssetRef, type SmartMarket } from '../lib/data';
import { useLang, useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';

type Mode = 'borrow' | 'repay' | 'add' | 'remove' | 'tcr' | 'bid' | 'settle';

export function StablecoinPage() {
  const t = useT();
  const { lang } = useLang();
  const s = useSession();
  const [hits, setHits] = useState<AssetRef[]>([]);
  const [assetId, setAssetId] = useState(s.route.asset);
  const [mode, setMode] = useState<Mode>((s.route.mode as Mode) || 'borrow');
  const [market, setMarket] = useState<SmartMarket | null>(null);
  const [col, setCol] = useState('');
  const [debt, setDebt] = useState('');
  const [tcr, setTcr] = useState('');
  const [settleAmt, setSettleAmt] = useState('');
  const [pos, setPos] = useState<{ collateral: string; debt: string } | null>(null);
  const [bal, setBal] = useState('0');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void searchBitassets('').then((rows) => {
      setHits(rows);
      if (!assetId && rows[0]) setAssetId(rows[0].id);
    }).catch(() => setHits([]));
  }, [s.network]);
  useEffect(() => { if (s.route.asset) setAssetId(s.route.asset); }, [s.route.asset]);
  useEffect(() => { if (s.route.mode) setMode(s.route.mode as Mode); }, [s.route.mode]);
  useEffect(() => {
    if (!assetId || !s.viewed) return;
    let alive = true;
    setErr(null);
    void (async () => {
      const m = await loadSmartMarket(assetId);
      const full = await loadFull(s.viewed!.id);
      const calls = (full.call_orders as Array<Record<string, unknown>>) ?? [];
      const hit = calls.find((c) => String((c.call_price as { quote?: { asset_id?: string } })?.quote?.asset_id) === assetId);
      const bals = (full.balances as Array<{ asset_type?: string; balance?: string }>) ?? [];
      if (!alive) return;
      setMarket(m);
      setPos(hit ? { collateral: String(hit.collateral ?? 0), debt: String(hit.debt ?? 0) } : null);
      setBal(String(bals.find((b) => b.asset_type === assetId)?.balance ?? 0));
      if (m.globallySettled && mode !== 'settle' && mode !== 'bid') setMode('bid');
    })().catch((e) => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [assetId, s.viewed?.id, s.network, s.refreshKey]);

  const preview = useMemo(() => {
    if (!market) return null;
    try {
      const cur = { collateral: asBig(pos?.collateral ?? 0), debt: asBig(pos?.debt ?? 0) };
      let dCol = 0n, dDebt = 0n;
      if (mode === 'borrow') { dCol = col ? parseAmount(col, market.backing.precision) : 0n; dDebt = debt ? parseAmount(debt, market.asset.precision) : 0n; }
      else if (mode === 'repay') { dDebt = debt ? -parseAmount(debt, market.asset.precision) : 0n; dCol = col ? -parseAmount(col, market.backing.precision) : 0n; }
      else if (mode === 'add') dCol = col ? parseAmount(col, market.backing.precision) : 0n;
      else if (mode === 'remove') dCol = col ? -parseAmount(col, market.backing.precision) : 0n;
      else if (mode === 'bid') { dCol = col ? parseAmount(col, market.backing.precision) : 0n; dDebt = debt ? parseAmount(debt, market.asset.precision) : 0n; }
      const next = mode === 'bid' ? cur : applyDeltas(cur, dCol, dDebt);
      const target = (mode === 'tcr' || tcr.trim()) && tcr.trim() ? percentToRatio(Number(tcr)) : undefined;
      const cr = market.feed && next.debt > 0n ? collateralRatioX1000(next.collateral, next.debt, market.feed, market.asset.id) : null;
      return { dCol, dDebt, next, target, cr };
    } catch (e) { return { error: (e as Error).message }; }
  }, [market, pos, mode, col, debt, tcr]);

  const submit = async () => {
    if (!s.viewed || !market) return;
    setBusy(true); setErr(null);
    try {
      if (mode === 'settle') {
        const blocked = settleBlocked(market);
        if (blocked) throw new Error(lang === 'en' ? blocked.en : blocked.zh);
        const amount = parseAmount(settleAmt, market.asset.precision);
        await s.sign([buildAssetSettle(s.viewed.id, market.asset.id, amount)]);
      } else if (mode === 'bid') {
        if (!preview || 'error' in preview || preview.dCol <= 0n || preview.dDebt <= 0n) throw new Error(t('请填写竞价数量', 'Enter bid amounts'));
        await s.sign([['bid_collateral', {
          fee: FEE, bidder: s.viewed.id,
          additional_collateral: { amount: preview.dCol.toString(), asset_id: market.backing.id },
          debt_covered: { amount: preview.dDebt.toString(), asset_id: market.asset.id },
          extensions: [],
        }]]);
      } else {
        if (!preview || 'error' in preview) throw new Error(preview && 'error' in preview ? preview.error : t('请填写数量', 'Enter an amount'));
        if (mode === 'tcr' && preview.target == null) throw new Error(t('请填写目标抵押率', 'Enter a target ratio'));
        if (mode !== 'tcr' && preview.dCol === 0n && preview.dDebt === 0n && preview.target == null) throw new Error(t('请填写数量', 'Enter an amount'));
        await s.sign([['call_order_update', {
          fee: FEE, funding_account: s.viewed.id,
          delta_collateral: { amount: (mode === 'tcr' ? 0n : preview.dCol).toString(), asset_id: market.backing.id },
          delta_debt: { amount: (mode === 'tcr' ? 0n : preview.dDebt).toString(), asset_id: market.asset.id },
          extensions: preview.target != null ? { target_collateral_ratio: preview.target } : [],
        }]]);
      }
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const modes: [Mode, string, string][] = [
    ['borrow', '借款', 'Borrow'], ['repay', '还款', 'Repay'], ['add', '增加抵押', 'Add collateral'],
    ['remove', '减少抵押', 'Remove collateral'], ['tcr', '目标抵押率', 'Target ratio'],
    ['bid', '竞价抵押', 'Bid collateral'], ['settle', '清算', 'Settle'],
  ];

  return (
    <div className="panel" data-testid="page-stablecoin">
      <h2>{t('稳定币', 'Stablecoins')}</h2>
      <p className="muted">{t('清算是持有人发起的强制清算 asset_settle，只有智能币支持。', 'Settle is holder-initiated force settlement (asset_settle). Only smartcoins support it.')}</p>
      <div className="row">
        <select data-testid="smartcoin-asset" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
          <option value="">{t('选择智能币', 'Choose a smartcoin')}</option>
          {hits.map((h) => <option key={h.id} value={h.id}>{h.symbol} · {h.id}</option>)}
        </select>
      </div>
      {market ? <p className="muted">{market.asset.symbol} / {market.backing.symbol} · MCR {(market.mcr / 10).toFixed(1)}%{pos ? ` · ${t('当前抵押率', 'Current ratio')} ${market.feed ? formatRatioPct(collateralRatioX1000(asBig(pos.collateral), asBig(pos.debt), market.feed, market.asset.id)) : '—'}` : ''}</p> : null}
      <div className="tabs">
        {modes.map(([id, zh, en]) => <button key={id} type="button" className={mode === id ? 'on' : ''} data-testid={`smartcoin-${id}`} onClick={() => setMode(id)}>{t(zh, en)}</button>)}
      </div>
      {mode === 'settle' ? (
        <>
          <p className="muted">{t('可用', 'Available')} {market ? formatAmount(bal, market.asset.precision) : '0'} {market?.asset.symbol}</p>
          <label className="field"><span>{t('清算数量', 'Amount to settle')}</span><input data-testid="settle-amount" value={settleAmt} onChange={(e) => setSettleAmt(e.target.value.trim())} /></label>
          {market && settleAmt ? <p className="small muted">{t('预计取回抵押', 'Estimated collateral')} {(() => { try { const p = estimateSettlePayout({ amount: parseAmount(settleAmt, market.asset.precision), debtAssetId: market.asset.id, globallySettled: market.globallySettled, offsetPercent: market.offsetPercent, feed: market.feed }); return p != null ? formatAmount(p.toString(), market.backing.precision) : '—'; } catch { return '—'; } })()} {market.backing.symbol}</p> : null}
        </>
      ) : (
        <>
          {mode !== 'tcr' ? <label className="field"><span>{t('抵押数量', 'Collateral amount')} {market?.backing.symbol}</span><input data-testid="smartcoin-col" value={col} onChange={(e) => setCol(e.target.value.trim())} /></label> : null}
          {mode === 'borrow' || mode === 'repay' || mode === 'bid' ? <label className="field"><span>{t('债务数量', 'Debt amount')} {market?.asset.symbol}</span><input data-testid="smartcoin-debt" value={debt} onChange={(e) => setDebt(e.target.value.trim())} /></label> : null}
          {mode !== 'bid' ? <label className="field"><span>{t('目标抵押率 %（可选）', 'Target ratio % (optional)')}</span><input data-testid="smartcoin-tcr" value={tcr} onChange={(e) => setTcr(e.target.value.trim())} /></label> : null}
          {preview && !('error' in preview) && preview.cr != null ? <p className="small">{t('预计抵押率', 'Estimated ratio')} {formatRatioPct(preview.cr)}</p> : null}
        </>
      )}
      {err ? <div className="banner bad">{err}</div> : null}
      <button type="button" className="primary" data-testid="smartcoin-submit" disabled={!s.canSign || busy || !market} onClick={() => void submit()}>{busy ? t('等待钱包确认…', 'Waiting for wallet…') : t('提交到钱包确认', 'Submit for wallet confirmation')}</button>
    </div>
  );
}
