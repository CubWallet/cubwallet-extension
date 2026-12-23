import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount } from '../../../../src/lib/amount';
import { AmountField, AssetIcon, AssetPickerField, EmptyState, SubmitHint, confirmAction, useSubmitText } from '../components/ui';
import { lookupAsset, type AssetRef } from '../lib/data';
import { estimateGridFees, loadGridConfigs, loadLiveGridOrders, loadPairPrice } from '../lib/grid-chain';
import {
  GRID_MAX_CELLS, GRID_MIN_CELLS, allocateMarkBase, buildGridConfig, buildGridOperations, cancelGridOperations,
  groupOrdersByGrid, newGridId, planGrid, type GridConfig, type GridPlan, type LiveGridOrder,
} from '../lib/grid-v3';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';

export function PoolGridPanel() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [base, setBase] = useState<AssetRef | null>(null);
  const [quote, setQuote] = useState<AssetRef | null>(null);
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [currentPrice, setCurrentPrice] = useState('');
  const [gridN, setGridN] = useState('8');
  const [quotePerGrid, setQuotePerGrid] = useState('');
  const [plan, setPlan] = useState<GridPlan | null>(null);
  const [planErr, setPlanErr] = useState<string | null>(null);
  const [feeRaw, setFeeRaw] = useState<string | null>(null);
  const [configs, setConfigs] = useState<GridConfig[]>([]);
  const [orders, setOrders] = useState<LiveGridOrder[]>([]);
  const [symbols, setSymbols] = useState<Record<string, AssetRef>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void Promise.all([lookupAsset('BTS'), lookupAsset('CNY')]).then(([a, b]) => {
      if (a) setBase({ id: a.id, symbol: a.symbol, precision: a.precision });
      if (b) setQuote({ id: b.id, symbol: b.symbol, precision: b.precision });
    }).catch(() => {});
  }, [s.network]);

  useEffect(() => {
    if (!base || !quote) return;
    setCurrentPrice('');
    setMinPrice('');
    setMaxPrice('');
    void loadPairPrice(base, quote).then((price) => {
      if (!price) return;
      setCurrentPrice(price);
      const n = Number(price);
      if (n > 0) {
        setMinPrice(trim(n * 0.8));
        setMaxPrice(trim(n * 1.2));
      }
    }).catch(() => {});
  }, [base?.id, quote?.id, s.network]);

  useEffect(() => {
    if (!s.viewed) { setConfigs([]); setOrders([]); return; }
    void Promise.all([loadGridConfigs(s.viewed.id), loadLiveGridOrders(s.viewed.id)]).then(([c, o]) => {
      setConfigs(c);
      setOrders(o);
    }).catch(() => { setConfigs([]); setOrders([]); });
  }, [s.viewed?.id, s.network, s.refreshKey]);

  useEffect(() => {
    const ids = [...new Set([
      ...configs.flatMap((c) => [c.base, c.quote]),
      ...orders.flatMap((o) => [o.sellAsset, o.receiveAsset]),
    ])];
    if (!ids.length) return;
    void Promise.all(ids.map((id) => lookupAsset(id))).then((rows) => {
      const next: Record<string, AssetRef> = {};
      for (const row of rows) if (row) next[row.id] = { id: row.id, symbol: row.symbol, precision: row.precision };
      setSymbols(next);
    }).catch(() => {});
  }, [configs, orders]);

  const usedMarks = useMemo(() => [
    ...orders.map((o) => o.mark),
    ...configs.flatMap((c) => Array.from({ length: c.grid_n }, (_, i) => c.mark_base + i)),
  ], [orders, configs]);

  useEffect(() => {
    setPlan(null);
    setFeeRaw(null);
    if (!base || !quote || !minPrice || !maxPrice || !currentPrice || !quotePerGrid) { setPlanErr(null); return; }
    try {
      const markBase = allocateMarkBase(usedMarks, Math.floor(Number(gridN) || 0));
      const next = planGrid({ base, quote, minPrice, maxPrice, currentPrice, gridN: Number(gridN), quotePerGrid, markBase });
      setPlan(next);
      setPlanErr(null);
      if (s.viewed) {
        const config = buildGridConfig(next, '0'.repeat(32), 0);
        void estimateGridFees(buildGridOperations(next, s.viewed.id, config)).then(setFeeRaw);
      }
    } catch (e) {
      setPlanErr((e as Error).message);
    }
  }, [base, quote, minPrice, maxPrice, currentPrice, gridN, quotePerGrid, usedMarks, s.viewed?.id]);

  const groups = useMemo(() => groupOrdersByGrid(orders, configs), [orders, configs]);

  const submit = async () => {
    if (!s.viewed || !plan) return;
    setBusy(true); setErr(null);
    try {
      const id = newGridId();
      const config = buildGridConfig(plan, id);
      await s.sign(buildGridOperations(plan, s.viewed.id, config));
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const cancelGroup = async (config: GridConfig | null, rows: LiveGridOrder[]) => {
    if (!s.viewed) return;
    if (!confirmAction(t('确认撤掉这个网格的全部挂单？', 'Cancel every order in this grid?'))) return;
    setBusy(true); setErr(null);
    try {
      await s.sign(cancelGridOperations(s.viewed.id, rows.map((r) => r.id), config));
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const label = (id: string) => symbols[id]?.symbol ?? id;
  const prec = (id: string) => symbols[id]?.precision ?? 5;

  return (
    <div className="stack" data-testid="pool-grid">
      <section className="card stack">
        <h3>{t('自定义区间', 'Custom range')}</h3>
        <p className="pool-note">{t('自定义区间用链上限价单网格模拟区间流动性。现价下方挂买单，上方挂卖单。一格成交后，链上自动止盈会挂出反向单。价格跑出区间时，仓位会变成单边资产。', 'Custom range simulates concentrated liquidity with on-chain limit orders. Bids sit below the current price and asks sit above it. After a cell fills, the chain places the reverse order. If price leaves the range, the position becomes one-sided.')}</p>
        <div className="two-col">
          <AssetPickerField label={t('基础资产', 'Base asset')} value={base} onChange={setBase} testid="grid-base" exclude={quote?.id} />
          <AssetPickerField label={t('报价资产', 'Quote asset')} value={quote} onChange={setQuote} testid="grid-quote" exclude={base?.id} />
        </div>
        <p className="muted" data-testid="grid-current-price">{base && quote ? t(`当前价格：1 ${base.symbol} = ${currentPrice || '—'} ${quote.symbol}`, `Current price: 1 ${base.symbol} = ${currentPrice || '—'} ${quote.symbol}`) : t('请选择交易对', 'Choose a pair')}</p>
        <div className="two-col">
          <AmountField label={t('最低价', 'Min price')} value={minPrice} onChange={setMinPrice} testid="grid-min" />
          <AmountField label={t('最高价', 'Max price')} value={maxPrice} onChange={setMaxPrice} testid="grid-max" />
        </div>
        <div className="two-col">
          <AmountField label={t(`格数（${GRID_MIN_CELLS}–${GRID_MAX_CELLS}）`, `Grid cells (${GRID_MIN_CELLS}–${GRID_MAX_CELLS})`)} value={gridN} onChange={setGridN} testid="grid-n" />
          <AmountField label={t('每格报价资产数量', 'Quote amount per cell')} value={quotePerGrid} onChange={setQuotePerGrid} unit={quote?.symbol} icon={quote?.symbol} testid="grid-quote-amount" />
        </div>
        {planErr ? <div className="banner bad">{planErr}</div> : null}
        {plan ? (
          <>
            <div className="grid-stats" data-testid="grid-preview-stats">
              <div className="grid-stat"><span className="muted">{t('需要', 'Need')} {plan.base.symbol}</span><b>{formatAmount(plan.needBase, plan.base.precision)}</b></div>
              <div className="grid-stat"><span className="muted">{t('需要', 'Need')} {plan.quote.symbol}</span><b>{formatAmount(plan.needQuote, plan.quote.precision)}</b></div>
              <div className="grid-stat"><span className="muted">{t('预估手续费', 'Estimated fee')}</span><b>{feeRaw ? `${formatAmount(feeRaw, 5)} BTS` : t('计算中', 'Calculating')}</b></div>
            </div>
            <div className="pool-table-wrap">
              <table className="grid-preview" data-testid="grid-preview">
                <thead><tr><th>#</th><th>{t('价格', 'Price')}</th><th>{t('方向', 'Side')}</th><th>{t('卖出', 'Sell')}</th><th>{t('买入', 'Receive')}</th></tr></thead>
                <tbody>
                  {plan.cells.map((cell) => (
                    <tr key={cell.index}>
                      <td>{cell.index + 1}</td>
                      <td>{shortPrice(cell.price)}</td>
                      <td className={cell.side === 'sell' ? 'grid-side-sell' : cell.side === 'buy' ? 'grid-side-buy' : ''}>{cell.side === 'sell' ? t('卖出', 'Sell') : cell.side === 'buy' ? t('买入', 'Buy') : t('空档', 'Empty')}</td>
                      <td>{cell.side === 'empty' ? '—' : `${formatAmount(cell.sellAmount, cell.side === 'buy' ? plan.quote.precision : plan.base.precision)} ${cell.side === 'buy' ? plan.quote.symbol : plan.base.symbol}`}</td>
                      <td>{cell.side === 'empty' ? '—' : `${formatAmount(cell.receiveAmount, cell.side === 'buy' ? plan.base.precision : plan.quote.precision)} ${cell.side === 'buy' ? plan.base.symbol : plan.quote.symbol}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
        {err ? <div className="banner bad">{err}</div> : null}
        <div className="actions">
          <button type="button" className="primary" data-testid="grid-submit" disabled={!s.canSign || busy || !plan} onClick={() => void submit()}>{submitText}</button>
        </div>
        <SubmitHint hint={!s.canSign ? s.signHint : !plan ? t('请先填好区间、格数和每格数量。', 'Set the range, cell count and amount first.') : null} />
      </section>
      <section className="card stack" data-testid="grid-positions">
        <h3>{t('我的网格仓位', 'My grid positions')}</h3>
        {groups.length === 0 ? <EmptyState text={t('当前账户还没有网格仓位。', 'This account has no grid positions yet.')} testid="grid-empty" /> : groups.map((g) => {
          const baseId = g.config?.base ?? g.orders[0]?.sellAsset ?? '';
          const quoteId = g.config?.quote ?? g.orders[0]?.receiveAsset ?? '';
          return (
            <div key={`${g.markBase}-${g.config?.id ?? 'live'}`} className="subcard" data-testid="grid-position">
              <div className="hero-id">
                {baseId ? <AssetIcon symbol={label(baseId)} /> : null}
                <div>
                  <div className="row-title">{label(baseId)}/{label(quoteId)}</div>
                  <div className="row-sub">
                    {g.config ? t(`区间 ${priceText(g.config.min_price)} – ${priceText(g.config.max_price)} · ${g.gridN} 格`, `Range ${priceText(g.config.min_price)} – ${priceText(g.config.max_price)} · ${g.gridN} cells`) : t('未读到链上配置，仍可按标记撤单', 'On-chain config was not found. Orders can still be cancelled by marker.')}
                    {' · '}{t(`当前挂单 ${g.orders.length}`, `${g.orders.length} open orders`)}
                  </div>
                </div>
              </div>
              {g.orders.map((o) => (
                <div key={o.id} className="row-sub">{o.id} · {t('卖出', 'Sell')} {formatAmount(o.sellAmount, prec(o.sellAsset))} {label(o.sellAsset)}</div>
              ))}
              <div className="actions">
                <button type="button" className="danger" data-testid="grid-cancel" disabled={!s.canSign || busy || (!g.orders.length && !g.config)} onClick={() => void cancelGroup(g.config, g.orders)}>{t('撤销全部挂单', 'Cancel all orders')}</button>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}

function trim(n: number): string {
  return n.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
}

function shortPrice(price: string): string {
  const n = Number(price);
  if (!Number.isFinite(n)) return price;
  return trim(n);
}

function priceText(scaled: string): string {
  const n = BigInt(scaled);
  const s = n.toString().padStart(13, '0');
  const int = s.slice(0, s.length - 12) || '0';
  const frac = s.slice(s.length - 12).replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}
