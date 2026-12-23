import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { applyDeltas, asBig, collateralRatioX1000, formatRatioPct, percentToRatio } from '../../../../src/lib/smartcoin';
import { buildAssetSettle, estimateSettlePayout } from '../../../../src/lib/holder-ops';
import { loadFull, loadOverview, loadSmartMarket, searchBitassets, settleBlocked, type AssetRef, type CallRow, type SmartMarket } from '../lib/data';
import { loadPendingSettles, type PendingSettleRow } from '../lib/account-lists';
import { formatProposalExpiration } from '../../../../src/lib/proposal-wrap';
import { useLang, useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { AmountField, AssetIcon, CapsuleTabs, EmptyState, TextField, useSubmitText } from '../components/ui';

type Mode = 'borrow' | 'repay' | 'add' | 'remove' | 'tcr' | 'bid' | 'settle';

export function StablecoinPage() {
  const t = useT();
  const { lang } = useLang();
  const s = useSession();
  const submitText = useSubmitText();
  const [hits, setHits] = useState<AssetRef[]>([]);
  const [query, setQuery] = useState('');
  const [assetId, setAssetId] = useState(s.route.asset);
  const [mode, setMode] = useState<Mode>((s.route.mode as Mode) || 'repay');
  const [market, setMarket] = useState<SmartMarket | null>(null);
  const [col, setCol] = useState('');
  const [debt, setDebt] = useState('');
  const [tcr, setTcr] = useState('');
  const [settleAmt, setSettleAmt] = useState('');
  const [pos, setPos] = useState<{ collateral: string; debt: string } | null>(null);
  const [bal, setBal] = useState('0');
  const [pending, setPending] = useState<PendingSettleRow[]>([]);
  const [mine, setMine] = useState<CallRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [searchOpen, setSearchOpen] = useState(!s.route.asset);

  useEffect(() => {
    if (!s.viewed) { setMine([]); return; }
    void loadOverview(s.viewed).then((d) => {
      setMine(d.calls);
      if (!assetId && d.calls.length === 1) {
        setAssetId(d.calls[0]!.debt.id);
        setMode('repay');
        setSearchOpen(false);
      }
    }).catch(() => setMine([]));
  }, [s.viewed?.id, s.network, s.refreshKey]);
  useEffect(() => {
    const timer = setTimeout(() => {
      void searchBitassets(query).then((rows) => {
        setHits(rows);
        if (!assetId && s.route.asset) setAssetId(s.route.asset);
      }).catch(() => setHits([]));
    }, 180);
    return () => clearTimeout(timer);
  }, [s.network, query]);
  useEffect(() => { if (s.route.asset) { setAssetId(s.route.asset); setSearchOpen(false); } }, [s.route.asset]);
  useEffect(() => { if (s.route.mode && ['borrow', 'repay', 'add', 'remove', 'tcr', 'bid', 'settle'].includes(s.route.mode)) setMode(s.route.mode as Mode); }, [s.route.mode]);
  useEffect(() => { setCol(''); setDebt(''); setTcr(''); setSettleAmt(''); }, [mode, assetId]);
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
      const waits = await loadPendingSettles(s.viewed!.id, assetId).catch(() => [] as PendingSettleRow[]);
      if (!alive) return;
      setPending(waits);
      if (m.globallySettled && mode !== 'settle' && mode !== 'bid') setMode('bid');
      else if (!hit && mode !== 'borrow' && mode !== 'settle' && mode !== 'bid') setMode('borrow');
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
        if (!market.globallySettled) throw new Error(t('只有全局清算后才能竞价抵押', 'Collateral can be bid only after global settlement'));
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

  const modes: [Mode, string][] = [
    ['borrow', t('抵押借款', 'Borrow against collateral')], ['repay', t('还款', 'Repay')], ['add', t('增加抵押', 'Add collateral')],
    ['remove', t('减少抵押', 'Remove collateral')], ['tcr', t('目标抵押率', 'Target ratio')],
    ['bid', t('竞价抵押', 'Bid collateral')], ['settle', t('清算', 'Settle')],
  ];

  const openMine = (row: CallRow) => {
    setAssetId(row.debt.id);
    setMode('repay');
    setSearchOpen(false);
  };
  const openSearch = (id: string) => {
    setAssetId(id);
    setMode(mine.some((c) => c.debt.id === id) ? 'repay' : 'borrow');
    setSearchOpen(false);
  };

  return (
    <div className="stack" data-testid="page-stablecoin">
      <section className="card">
        <div className="page-head">
          <div>
            <h2>{t('稳定币', 'Stablecoins')}</h2>
            <p className="muted">{t('清算是持有人发起的强制清算，只有智能币支持。', 'Settle is holder-initiated force settlement. Only smartcoins support it.')}</p>
          </div>
        </div>
        <h3>{t('我的债仓', 'My debt positions')}</h3>
        <div className="picker" data-testid="smartcoin-mine" style={{ maxHeight: 'none', marginTop: 12 }}>
          {mine.length === 0 ? <EmptyState text={t('当前账户没有债仓。可以在下面借入或清算其他智能币。', 'This account has no debt positions. Borrow or settle another smartcoin below.')} testid="smartcoin-empty" /> : mine.map((c) => (
            <button key={c.debt.id} type="button" className={`pick-row ${assetId === c.debt.id ? 'on' : ''}`} data-testid="smartcoin-mine-row" onClick={() => openMine(c)}>
              <AssetIcon symbol={c.debt.symbol} />
              <div>
                <div className="row-title">{c.debt.symbol}</div>
                <div className="row-sub">{t('抵押', 'Collateral')} {formatAmount(c.collateral, c.backing.precision)} {c.backing.symbol} · {t('债务', 'Debt')} {formatAmount(c.debtAmount, c.debt.precision)} {c.debt.symbol} · {t('当前抵押率', 'Current ratio')} {c.crText}</div>
              </div>
            </button>
          ))}
        </div>
      </section>
      <section className="card">
        <h3>{t('借入或清算其他智能币', 'Borrow or settle another smartcoin')}</h3>
        <TextField label={t('搜索智能币', 'Search smartcoins')} value={query} onChange={(v) => { setQuery(v); setSearchOpen(true); }} testid="smartcoin-search" placeholder="CNY / USD / 1.3.x" />
        {searchOpen || !assetId ? (
          <div className="picker" data-testid="smartcoin-asset">
            {hits.map((h) => (
              <button key={h.id} type="button" className={`pick-row ${assetId === h.id ? 'on' : ''}`} onClick={() => openSearch(h.id)}>
                <AssetIcon symbol={h.symbol} />
                <div><div className="row-title">{h.symbol}</div><div className="row-sub">{h.id}</div></div>
              </button>
            ))}
          </div>
        ) : <div className="actions"><button type="button" className="ghost" onClick={() => setSearchOpen(true)}>{t('更换智能币', 'Change smartcoin')}</button></div>}
      </section>
      {!assetId ? <section className="card"><p className="muted">{t('请先选择一条债仓，或搜索一种智能币。', 'Choose a debt position, or search for a smartcoin.')}</p></section> : (
      <section className="card">
        {market ? (
          <div className="page-head">
            <div className="hero-id"><AssetIcon symbol={market.asset.symbol} size={42} /><div><h3>{market.asset.symbol}</h3><p className="muted">{market.backing.symbol} · MCR {(market.mcr / 10).toFixed(1)}%{pos && market.feed ? ` · ${t('当前抵押率', 'Current ratio')} ${formatRatioPct(collateralRatioX1000(asBig(pos.collateral), asBig(pos.debt), market.feed, market.asset.id))}` : ''}</p></div></div>
          </div>
        ) : null}
        <CapsuleTabs value={mode} onChange={setMode} items={modes} />
        <div className="stack" style={{ marginTop: 16 }}>
          {mode === 'settle' ? (
            <>
              <AmountField label={t('清算数量', 'Amount to settle')} value={settleAmt} onChange={setSettleAmt} unit={market?.asset.symbol} icon={market?.asset.symbol} testid="settle-amount" hint={`${t('可用', 'Available')} ${market ? formatAmount(bal, market.asset.precision) : '0'}`} />
              {market && settleAmt ? <p className="small muted">{t('预计取回抵押', 'Estimated collateral')} {(() => { try { const p = estimateSettlePayout({ amount: parseAmount(settleAmt, market.asset.precision), debtAssetId: market.asset.id, globallySettled: market.globallySettled, offsetPercent: market.offsetPercent, feed: market.feed }); return p != null ? formatAmount(p.toString(), market.backing.precision) : '—'; } catch { return '—'; } })()} {market.backing.symbol}</p> : null}
              <h3>{t('待处理的强制清算', 'Pending force settlements')}</h3>
              <div className="stack" data-testid="settle-pending">
                {pending.length === 0 ? <p className="muted">{t('当前没有待处理的强制清算。', 'No pending force settlements.')}</p> : pending.map((row) => (
                  <div key={row.id || row.settlementDate} className="subcard" data-testid="settle-pending-row">
                    <div className="row-title">{market ? `${formatAmount(row.amount, market.asset.precision)} ${market.asset.symbol}` : row.amount}</div>
                    <div className="row-sub">{row.id || t('清算单', 'Settlement')} · {t('到期', 'Due')} {row.settlementDate ? formatProposalExpiration(row.settlementDate).local : '—'}</div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              {mode !== 'tcr' ? <AmountField label={t('抵押数量', 'Collateral amount')} value={col} onChange={setCol} unit={market?.backing.symbol} icon={market?.backing.symbol} testid="smartcoin-col" /> : null}
              {mode === 'borrow' || mode === 'repay' || mode === 'bid' ? <AmountField label={t('债务数量', 'Debt amount')} value={debt} onChange={setDebt} unit={market?.asset.symbol} icon={market?.asset.symbol} testid="smartcoin-debt" /> : null}
              {mode !== 'bid' ? <AmountField label={t('目标抵押率 %（可选）', 'Target ratio % (optional)')} value={tcr} onChange={setTcr} testid="smartcoin-tcr" /> : null}
              {preview && !('error' in preview) && preview.cr != null ? <p className="small">{t('预计抵押率', 'Estimated ratio')} {formatRatioPct(preview.cr)}</p> : null}
            </>
          )}
          {err ? <div className="banner bad">{err}</div> : null}
          {mode === 'bid' && market && !market.globallySettled ? <p className="warn">{t('当前没有全局清算，不能竞价抵押。', 'There is no global settlement, so collateral cannot be bid.')}</p> : null}
          <div className="actions"><button type="button" className="primary" data-testid="smartcoin-submit" disabled={!s.canSign || busy || !market || (mode === 'bid' && !market.globallySettled)} onClick={() => void submit()}>{busy ? t('等待钱包确认…', 'Waiting for wallet…') : submitText}</button></div>
        </div>
      </section>
      )}
    </div>
  );
}
