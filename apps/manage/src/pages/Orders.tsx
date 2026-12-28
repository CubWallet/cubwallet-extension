import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatAmount } from '../../../../src/lib/amount';
import { CapsuleTabs, ChainIdNote, ConnectSubmit, DateTimeField, EmptyState, HelpTip, SubmitHint, TextField, confirmAction, useSubmitText } from '../components/ui';
import { ProposeToggle } from '../components/propose';
import { ActionDrawer } from '../components/ActionDrawer';
import { loadFull, assetsById } from '../lib/data';
import { loadPairPrice } from '../lib/grid-chain';
import { useT } from '../lib/i18n';
import { localInputToChainTime, chainTimeToLocalInput } from '../lib/local-time';
import { formatLocalTime } from '../lib/activity';
import { formatDisplayPrice } from '../lib/pool-add';
import {
  buildLimitOrderCancel, buildLimitOrderCancelBatch, buildLimitOrderUpdate, filterOrders, isGridStrategyOrder,
  linkedOrderPriceAmounts, orderExpectedReceiveRaw, orderPairKey, orderPriceEditError, orderPriceMoved, orderUnitPriceText, uniquePairs, type LiveOrder, type OrderKindFilter,
} from '../lib/orders-board';
import { nextGeneration, sameAsyncScope } from '../lib/async-guard';
import { useSession } from '../lib/session';

export function OrdersPage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [rows, setRows] = useState<LiveOrder[]>([]);
  const [pair, setPair] = useState('all');
  const [kind, setKind] = useState<OrderKindFilter>('plain');
  const [picked, setPicked] = useState<string[]>([]);
  const [editId, setEditId] = useState('');
  const [newSell, setNewSell] = useState('');
  const [newReceive, setNewReceive] = useState('');
  const [targetPrice, setTargetPrice] = useState('');
  const [marketPrice, setMarketPrice] = useState<string | null>(null);
  const [deltaSell, setDeltaSell] = useState('');
  const [expiration, setExpiration] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const genRef = useRef(0);
  const liveRef = useRef({ viewedId: '', network: s.network, generation: 0 });
  liveRef.current = { viewedId: s.viewed?.id ?? '', network: s.network, generation: genRef.current };

  const bindEditForm = (row: LiveOrder) => {
    const sellText = formatAmount(row.forSale, row.sellPrecision).replace(/,/g, '');
    const price = orderUnitPriceText(row);
    setNewSell(sellText);
    setTargetPrice(price ?? '');
    setNewReceive(price ? linkedReceive(sellText, price, row) : '');
    setDeltaSell('');
    setExpiration(row.expiration ? chainTimeToLocalInput(row.expiration) : '');
  };

  const reload = () => {
    if (!s.viewed) { setRows([]); return; }
    const generation = nextGeneration(genRef.current);
    genRef.current = generation;
    liveRef.current = { viewedId: s.viewed.id, network: s.network, generation };
    const viewedId = s.viewed.id;
    const network = s.network;
    void loadFull(viewedId).then(async (full) => {
      if (!sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) return;
      const raw = (full.limit_orders as Array<Record<string, unknown>>) ?? [];
      const ids = raw.flatMap((o) => {
        const p = o.sell_price as { base?: { asset_id?: string }; quote?: { asset_id?: string } } | undefined;
        return [String(p?.base?.asset_id ?? ''), String(p?.quote?.asset_id ?? '')];
      });
      const assets = await assetsById(ids);
      if (!sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) return;
      setRows(raw.map((o) => {
        const p = o.sell_price as { base?: { asset_id?: string; amount?: string }; quote?: { asset_id?: string; amount?: string } } | undefined;
        const sellId = String(p?.base?.asset_id ?? '');
        const recvId = String(p?.quote?.asset_id ?? '');
        const sell = assets[sellId];
        const recv = assets[recvId];
        const sellSymbol = sell?.symbol ?? sellId;
        const receiveSymbol = recv?.symbol ?? recvId;
        return {
          id: String(o.id ?? ''),
          seller: String(o.seller ?? viewedId),
          forSale: String(o.for_sale ?? p?.base?.amount ?? 0),
          sellAsset: sellId,
          sellSymbol,
          sellPrecision: sell?.precision ?? 5,
          receiveAsset: recvId,
          receiveSymbol,
          receivePrecision: recv?.precision ?? 5,
          minReceive: String(p?.quote?.amount ?? 0),
          priceBase: String(p?.base?.amount ?? 0),
          priceQuote: String(p?.quote?.amount ?? 0),
          expiration: String(o.expiration ?? ''),
          pair: orderPairKey(sellSymbol, receiveSymbol),
          grid: isGridStrategyOrder(o as { on_fill?: unknown }),
          onFill: o.on_fill,
        };
      }));
    }, (e) => {
      if (!sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) return;
      setErr((e as Error).message);
    });
  };
  useEffect(() => { reload(); }, [s.viewed?.id, s.network, s.refreshKey]);
  useEffect(() => { setEditId(''); setPicked([]); }, [s.viewed?.id, s.network]);

  const shown = useMemo(() => filterOrders(rows, pair, kind), [rows, pair, kind]);
  const pairs = uniquePairs(rows);
  const editing = rows.find((r) => r.id === editId) ?? null;
  const editSnap = editing ? `${editing.id}:${editing.forSale}:${editing.priceBase}:${editing.priceQuote}:${editing.expiration}` : '';
  useEffect(() => {
    if (!editId) return;
    if (!editing) { setEditId(''); return; }
    bindEditForm(editing);
  }, [editId, editSnap]);

  useEffect(() => {
    if (!editing) { setMarketPrice(null); return; }
    let alive = true;
    void loadPairPrice(
      { id: editing.sellAsset, symbol: editing.sellSymbol, precision: editing.sellPrecision },
      { id: editing.receiveAsset, symbol: editing.receiveSymbol, precision: editing.receivePrecision },
    ).then((price) => { if (alive) setMarketPrice(price); }).catch(() => { if (alive) setMarketPrice(null); });
    return () => { alive = false; };
  }, [editing?.id, editing?.sellSymbol, editing?.receiveSymbol]);

  const applyLinkedPrice = (sellAmount: string, price: string, row: LiveOrder) => {
    setNewSell(sellAmount);
    setTargetPrice(price);
    try {
      const linked = linkedOrderPriceAmounts({
        sellAmount, targetPrice: price, sellPrecision: row.sellPrecision, receivePrecision: row.receivePrecision,
      });
      setNewReceive(linked.newReceive);
    } catch {
      setNewReceive('');
    }
  };

  const sign = async (ops: Array<[string, Record<string, unknown>]>) => {
    if (!s.canSign) { setErr(s.signHint); return; }
    setBusy(true); setErr(null);
    try { await s.sign(ops); setPicked([]); setEditId(''); reload(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="stack" data-testid="page-orders">
      <section className="card stack">
        <div className="page-head">
          <div>
            <h2 className="page-title-row">{t('挂单管理', 'Open orders')}<HelpTip text={t('列出当前账户的活跃限价单。限价单不一定在价格到达时立即成交，挂单会冻结资产直到成交、取消或过期。网格策略单可跳到自定义区间仓位。', 'Lists this account’s live limit orders. A limit order may not fill as soon as the price is reached; funds stay locked until the order fills, is cancelled, or expires. Grid strategy orders can open the custom-range position.')} /></h2>
          </div>
        </div>
        <div className="two-col">
          <label className="amount-field">
            <span className="amount-label">{t('交易对', 'Pair')}</span>
            <span className="amount-box">
              <select data-testid="orders-pair" value={pair} onChange={(e) => setPair(e.target.value)}>
                <option value="all">{t('全部交易对', 'All pairs')}</option>
                {pairs.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </span>
          </label>
          <div>
            <div className="amount-label">{t('类型', 'Kind')}</div>
            <CapsuleTabs value={kind} onChange={setKind} items={[['all', t('全部', 'All')], ['plain', t('仅普通挂单', 'Plain orders')], ['grid', t('仅网格单', 'Grid orders')]]} testid="orders-kind" />
          </div>
        </div>
        {err ? <div className="banner bad">{err}</div> : null}
        {shown.length === 0 ? <EmptyState text={t('没有符合筛选的挂单', 'No matching orders')} /> : (
          <div className="gov-table-wrap">
            <table className="gov-table" data-testid="orders-table">
              <thead>
                <tr>
                  <th></th>
                  <th>{t('交易对', 'Pair')}</th>
                  <th>{t('卖出', 'Sell')}</th>
                  <th>{t('单价', 'Price')}</th>
                  <th>{t('预计收到', 'Expected receive')}</th>
                  <th>{t('类型', 'Kind')}</th>
                  <th>{t('到期', 'Expires')}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={row.id} data-testid="orders-row" onClick={() => {
                        setEditId(row.id);
                        bindEditForm(row);
                      }}>
                    <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={picked.includes(row.id)} onChange={() => setPicked((cur) => cur.includes(row.id) ? cur.filter((id) => id !== row.id) : [...cur, row.id])} /></td>
                    <td>{row.pair}</td>
                    <td>{formatAmount(row.forSale, row.sellPrecision)} {row.sellSymbol}</td>
                    <td data-testid="orders-price">{orderUnitPriceText(row) ? `${orderUnitPriceText(row)} ${row.receiveSymbol}/${row.sellSymbol}` : '—'}</td>
                    <td data-testid="orders-receive">{formatAmount(orderExpectedReceiveRaw(row), row.receivePrecision)} {row.receiveSymbol}</td>
                    <td>
                      {row.grid ? (
                        <button type="button" className="ghost" data-testid="orders-grid-link" onClick={() => s.go('pools', { mode: 'custom' })}>{t('网格策略单', 'Grid order')}</button>
                      ) : t('普通挂单', 'Plain order')}
                    </td>
                    <td>{row.expiration ? formatLocalTime(row.expiration) : '—'}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <button type="button" className="row-action" data-testid="orders-edit" onClick={() => {
                        setEditId(row.id);
                        bindEditForm(row);
                      }}>{t('修改', 'Edit')}</button>
                      <button type="button" className="row-action" data-testid="orders-cancel" disabled={!s.canSign || busy} onClick={() => {
                        void (async () => {
                          if (!(await confirmAction(t('确认撤销这笔挂单？', 'Cancel this order?'), { danger: true }))) return;
                          void sign([buildLimitOrderCancel(s.viewed!.id, row.id)]);
                        })();
                      }}>{t('撤单', 'Cancel')}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ProposeToggle />
        <div className="actions">
          <button type="button" className="primary" data-testid="orders-batch-cancel" disabled={!s.canSign || busy || !picked.length} onClick={() => {
            void (async () => {
              if (!(await confirmAction(t(`确认撤销选中的 ${picked.length} 笔挂单？`, `Cancel ${picked.length} selected orders?`), { danger: true }))) return;
              void sign(buildLimitOrderCancelBatch(s.viewed!.id, picked));
            })();
          }}>{s.propose.on ? submitText : t('批量撤单', 'Cancel selected')}</button>
        </div>
        <SubmitHint hint={!s.canSign ? s.signHint : null} />
      </section>
      <ActionDrawer
        open={!!editing}
        title={t('修改挂单', 'Update order')}
        onClose={() => setEditId('')}
        testid="orders-edit-drawer"
        footer={editing ? (
          <ConnectSubmit testid="orders-update-go" disabled={busy} busy={busy} onClick={() => {
            try {
              const priceChanged = orderPriceMoved(orderUnitPriceText(editing), targetPrice) || (newSell.trim() !== '' && newSell.trim() !== formatAmount(editing.forSale, editing.sellPrecision).replace(/,/g, ''));
              const sellForPrice = priceChanged ? newSell : '';
              const recvForPrice = priceChanged ? newReceive : '';
              const priceErr = orderPriceEditError(sellForPrice, recvForPrice);
              if (priceErr) throw new Error(priceErr);
              const op = buildLimitOrderUpdate({
                seller: s.viewed!.id,
                order: editing.id,
                sellAsset: editing.sellAsset,
                sellPrecision: editing.sellPrecision,
                receiveAsset: editing.receiveAsset,
                receivePrecision: editing.receivePrecision,
                newSell: sellForPrice,
                newReceive: recvForPrice,
                deltaSell,
                newExpiration: expiration ? localInputToChainTime(expiration) : '',
              });
              void sign([op]);
            } catch (e) { setErr((e as Error).message); }
          }}>{submitText}</ConnectSubmit>
        ) : null}
      >
        {editing ? (
          <div className="stack" data-testid="orders-edit-form">
            <p className="muted" data-testid="orders-current-price">
              {t('当前单价', 'Current price')} {orderUnitPriceText(editing) ? `${orderUnitPriceText(editing)} ${editing.receiveSymbol}/${editing.sellSymbol}` : '—'}
              {' · '}{t('卖出', 'Sell')} {formatAmount(editing.forSale, editing.sellPrecision)} {editing.sellSymbol}
              {' / '}{t('接收', 'Receive')} {formatAmount(orderExpectedReceiveRaw(editing), editing.receivePrecision)} {editing.receiveSymbol}
            </p>
            <p className="small muted" data-testid="orders-market-price" title={marketPrice || undefined}>
              {t('当前参考市价', 'Reference market price')} {marketPrice ? `${formatDisplayPrice(marketPrice)} ${editing.receiveSymbol}/${editing.sellSymbol}` : t('暂无市价', 'No market price')}
              {targetPrice && marketPrice ? ` · ${t('目标价相对市价', 'Target vs market')} ${(((Number(targetPrice) - Number(marketPrice)) / Number(marketPrice)) * 100).toFixed(2)}%` : ''}
            </p>
            <TextField label={t('目标价格', 'Target price')} value={targetPrice} onChange={(v) => applyLinkedPrice(newSell || formatAmount(editing.forSale, editing.sellPrecision).replace(/,/g, ''), v, editing)} testid="orders-target-price" />
            <TextField label={t('卖出数量', 'Sell amount')} value={newSell} onChange={(v) => applyLinkedPrice(v, targetPrice, editing)} testid="orders-new-sell" />
            <p className="small" data-testid="orders-new-receive">{t('按目标价格预计收到', 'Expected receive at target price')} {newReceive || '—'} {editing.receiveSymbol}</p>
            <TextField label={t('增减卖出数量（可负）', 'Change sell amount (signed)')} value={deltaSell} onChange={setDeltaSell} testid="orders-delta" />
            <DateTimeField label={t('新的到期时间', 'New expiration')} value={expiration} onChange={setExpiration} testid="orders-expiration" />
            <ProposeToggle />
            <ChainIdNote id={editing.id} />
          </div>
        ) : null}
      </ActionDrawer>
    </div>
  );
}

function linkedReceive(sellAmount: string, targetPrice: string, row: LiveOrder): string {
  try {
    return linkedOrderPriceAmounts({
      sellAmount, targetPrice, sellPrecision: row.sellPrecision, receivePrecision: row.receivePrecision,
    }).newReceive;
  } catch {
    return '';
  }
}
