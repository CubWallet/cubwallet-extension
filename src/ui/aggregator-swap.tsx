import React, { useEffect, useMemo, useRef, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, usePrefs } from './prefs';
import { AssetIcon, Modal, PageHeader, TxSuccess } from './kit';
import { ConfirmOps } from './ops-flow';
import { formatAmount, shownError } from '../lib/amount';
import { confirmVisual } from '../lib/confirm-visual';
import type { Operation } from '../lib/ops';
import {
  AGGREGATOR_DEFAULT_HOPS, AGGREGATOR_QUOTE_DEBOUNCE_MS, AGGREGATOR_SLIPPAGES,
  aggregatorCheckFromQuote, aggregatorGainPositive, aggregatorQuoteBody, assertAggregatorOperations,
  filterAggregatorAssets, formatAggregatorRoute,
  type AggregatorAsset, type AggregatorBuild, type AggregatorQuote, type AggregatorQuoteParams,
} from '../lib/aggregator';
import type { BalanceView, WalletOpsPreview, WalletState } from '../lib/messages';

export function AggregatorSwapForm({ state, embedded }: { state: WalletState; embedded?: boolean }) {
  const t = useT();
  const { lang } = usePrefs();
  const account = state.accounts.find((a) => a.id === state.selectedAccountId)!;
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [assets, setAssets] = useState<AggregatorAsset[]>([]);
  const [payId, setPayId] = useState('1.3.0');
  const [recvId, setRecvId] = useState('1.3.113');
  const [amount, setAmount] = useState('');
  const [slip, setSlip] = useState(50);
  const [custom, setCustom] = useState('');
  const [hops, setHops] = useState(AGGREGATOR_DEFAULT_HOPS);
  const [split, setSplit] = useState(true);
  const [quote, setQuote] = useState<AggregatorQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [picker, setPicker] = useState<'in' | 'out' | null>(null);
  const [search, setSearch] = useState('');
  const [jsonText, setJsonText] = useState('');
  const [preview, setPreview] = useState<WalletOpsPreview | null>(null);
  const [builtOps, setBuiltOps] = useState<unknown[] | null>(null);
  const [check, setCheck] = useState<ReturnType<typeof aggregatorCheckFromQuote> | null>(null);
  const [txid, setTxid] = useState<string | null>(null);
  const gen = useRef(0);
  const load = useAsync();
  const submit = useAsync();
  const slipBps = custom ? Math.round(Number(custom) * 100) : slip;
  const mainnet = state.network === 'mainnet';

  useEffect(() => { void send<BalanceView[]>({ type: 'getBalances', accountId: account.id }).then(setBalances, () => {}); }, [account.id]);
  useEffect(() => {
    if (!mainnet) return;
    void send<AggregatorAsset[]>({ type: 'aggregatorAssets' }).then(setAssets, (e) => load.setError(shownError(e, t)));
  }, [mainnet, state.network, lang]);

  const pay = assets.find((a) => a.id === payId) ?? (payId === '1.3.0' ? { id: '1.3.0', symbol: 'BTS', precision: 5 } : null);
  const recv = assets.find((a) => a.id === recvId) ?? (recvId === '1.3.113' ? { id: '1.3.113', symbol: 'CNY', precision: 4 } : null);
  const bal = balances.find((b) => b.asset_id === payId);

  useEffect(() => {
    const my = ++gen.current;
    setQuote(null);
    setJsonText('');
    if (!mainnet || !amount || !(Number(amount) > 0) || payId === recvId) {
      setQuoting(false);
      setQuoteErr(payId === recvId && amount ? (lang === 'zh' ? '不能兑换相同资产' : 'Cannot swap an asset for itself') : null);
      return;
    }
    setQuoting(true);
    const timer = setTimeout(() => {
      let params: AggregatorQuoteParams;
      try { params = aggregatorQuoteBody({ assetIn: payId, assetOut: recvId, amountIn: amount, slippageBps: slipBps, maxHops: hops, split }); }
      catch (e) { if (gen.current === my) { setQuoting(false); setQuoteErr(shownError(e, t)); } return; }
      void send<AggregatorQuote>({ type: 'aggregatorQuote', params }).then((q) => {
        if (gen.current !== my) return;
        setQuote(q); setQuoteErr(null); setQuoting(false);
      }, (e) => {
        if (gen.current !== my) return;
        setQuote(null); setQuoteErr(shownError(e, t)); setQuoting(false);
      });
    }, AGGREGATOR_QUOTE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [amount, payId, recvId, slipBps, hops, split, mainnet, lang]);

  const listed = useMemo(() => filterAggregatorAssets(assets, search), [assets, search]);

  const showJson = () => load.run(async () => {
    const params = aggregatorQuoteBody({ assetIn: payId, assetOut: recvId, amountIn: amount, slippageBps: slipBps, maxHops: hops, split });
    const built = await send<AggregatorBuild>({ type: 'aggregatorBuildTx', params: { ...params, account_id: account.id } });
    const q = built.quote ?? quote;
    if (!q) throw new Error(t('没有可用报价', 'No quote available'));
    assertAggregatorOperations(built.operations, aggregatorCheckFromQuote(account.id, q));
    setJsonText(JSON.stringify({ operations: built.operations, warnings: built.warnings ?? [] }, null, 2));
  });

  const enterConfirm = () => load.run(async () => {
    if (!quote) return;
    const params = aggregatorQuoteBody({ assetIn: payId, assetOut: recvId, amountIn: amount, slippageBps: slipBps, maxHops: hops, split });
    const built = await send<AggregatorBuild>({ type: 'aggregatorBuildTx', params: { ...params, account_id: account.id } });
    const q = built.quote ?? quote;
    const ctx = aggregatorCheckFromQuote(account.id, q);
    const ops = assertAggregatorOperations(built.operations, ctx);
    const p = await send<WalletOpsPreview>({ type: 'previewAggregatorSwap', operations: ops, ...ctx });
    setBuiltOps(ops);
    setCheck(ctx);
    setPreview(p);
  });

  const doSubmit = (ownerPassword?: string, confirmName?: string) => submit.run(async () => {
    if (!builtOps || !check) return;
    const r = await send<{ txid: string }>({ type: 'executeAggregatorSwap', operations: builtOps, ...check, ownerPassword, confirmName });
    setTxid(r.txid);
    setPreview(null);
  });

  if (txid) {
    return (
      <TxSuccess
        title={t('聚合兑换已提交', 'Aggregator swap submitted')}
        message={t('交易已提交。可以在区块浏览器查看。', 'The transaction was submitted. You can view it in the explorer.')}
        txid={txid}
        txUrl={null}
        pendingLabel={t('处理中', 'Pending')}
        doneLabel={t('完成', 'Done')}
        onBack={() => { setTxid(null); setAmount(''); setQuote(null); }}
        onDone={() => { setTxid(null); setAmount(''); setQuote(null); }}
        pageTestId="agg-success-page"
        cardTestId="agg-success"
        txidTestId="agg-txid"
        doneTestId="agg-done"
      />
    );
  }

  if (preview && quote) {
    return (
      <ConfirmOps
        title={t('确认聚合兑换', 'Confirm aggregator swap')}
        preview={preview}
        busy={submit.busy}
        error={submit.error}
        txError={preview.txError}
        accountName={account.name}
        requiresOwner={preview.requiresOwner}
        onBack={() => { setPreview(null); submit.setError(null); }}
        onSubmit={(pw, name) => void doSubmit(pw, name)}
        operations={builtOps}
        headline={t(`聚合兑换 ${amount} ${pay?.symbol ?? ''} → ${quote.asset_out.symbol}`, `Aggregator swap ${amount} ${pay?.symbol ?? ''} → ${quote.asset_out.symbol}`)}
        details={(
          <>
            <dl className="kv-list small" data-testid="agg-confirm-details">
              <dt>{t('预计获得', 'Expected')}</dt><dd>{quote.amount_out_human} {quote.asset_out.symbol}</dd>
              <dt>{t('最少获得', 'Minimum received')}</dt><dd>{quote.min_amount_out_human} {quote.asset_out.symbol}</dd>
              <dt>{t('服务费', 'Service fee')}</dt><dd data-testid="agg-confirm-fee">{quote.service_fee && quote.service_fee.bps > 0 ? `${quote.service_fee.amount_human ?? quote.service_fee.amount} ${quote.asset_in.symbol}（${quote.service_fee.bps / 100}%）` : t('无', 'None')}</dd>
              <dt>{t('操作数', 'Operations')}</dt><dd>{builtOps?.length ?? 0}</dd>
            </dl>
            <ol className="agg-confirm-ops" data-testid="agg-confirm-ops">
              {(builtOps ?? []).map((op, i) => {
                const visual = confirmVisual(op as Operation, { accounts: preview.accounts ?? {}, assets: preview.assets ?? {}, myAccounts: [account.id] });
                return <li key={i}>{lang === 'en' ? visual.headlineEn : visual.headlineZh}</li>;
              })}
            </ol>
          </>
        )}
      />
    );
  }

  return (
    <div className="screen" data-testid="agg-screen">
      {embedded ? null : <PageHeader title={t('聚合', 'Aggregator')} />}
      <div className="screen-body">
        <p className="small muted" data-testid="agg-lead">{t('自动比较流动性池与订单簿，支持多跳与拆单，一笔交易原子成交。', 'Compares pools and the order book, supports multi-hop routes and splits, and settles atomically in one transaction.')}</p>
        {!mainnet ? <div className="warn" data-testid="agg-mainnet">{t('聚合闪兑仅支持主网。原有兑换不受影响。', 'Aggregator swap is mainnet only. Regular swap is unaffected.')}</div> : null}
        <div className="swap-box">
          <div className="swap-side">
            <div className="swap-side-head"><span className="small muted">{t('支付', 'You pay')}</span></div>
            <div className="swap-row">
              <input className="swap-amount" data-testid="agg-amount" inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />
              <button type="button" className="asset-pick" data-testid="agg-from" onClick={() => { setPicker('in'); setSearch(''); }}>
                {pay ? <AssetIcon symbol={pay.symbol} id={pay.id} size={22} /> : null}
                <span>{pay?.symbol ?? t('选择资产', 'Select')}</span>
              </button>
            </div>
            <div className="swap-side-foot"><span className="small muted">{t('余额', 'Balance')} {bal ? formatAmount(bal.amount, bal.precision) : '0'}</span></div>
          </div>
          <button type="button" className="swap-flip" data-testid="agg-flip" title={t('交换方向', 'Flip')} onClick={() => { setPayId(recvId); setRecvId(payId); setQuote(null); }}><span className="flip-arrows" aria-hidden>↑↓</span></button>
          <div className="swap-side">
            <div className="swap-side-head"><span className="small muted">{t('获得(预计)', 'You receive (est.)')}</span></div>
            <div className="swap-row">
              <div className="swap-amount out" data-testid="agg-out">{quote?.amount_out_human ?? '0'}</div>
              <button type="button" className="asset-pick" data-testid="agg-to" onClick={() => { setPicker('out'); setSearch(''); }}>
                {recv ? <AssetIcon symbol={recv.symbol} id={recv.id} size={22} /> : null}
                <span>{recv?.symbol ?? t('选择资产', 'Select')}</span>
              </button>
            </div>
          </div>
        </div>
        <div className="chips" data-testid="agg-slippage">
          {AGGREGATOR_SLIPPAGES.map((v) => <button type="button" key={v} className={`word-chip${slip === v && !custom ? ' on' : ''}`} data-testid={`agg-slip-${v}`} onClick={() => { setSlip(v); setCustom(''); }}>{v / 100}%</button>)}
          <input className="slip-input" data-testid="agg-slip-custom" placeholder={t('自定义 %', 'Custom %')} value={custom} inputMode="decimal" onChange={(e) => { const v = e.target.value.replace(/[^\d.]/g, ''); setCustom(v); const n = Math.round(Number(v) * 100); if (v && Number.isFinite(n) && n >= 0 && n <= 5000) setSlip(n); }} />
        </div>
        <div className="chips" data-testid="agg-hops">
          <span className="small muted">{t('最大跳数', 'Max hops')}</span>
          {[1, 2, 3].map((n) => <button type="button" key={n} className={`word-chip${hops === n ? ' on' : ''}`} data-testid={`agg-hops-${n}`} onClick={() => setHops(n)}>{n}</button>)}
        </div>
        <label className="ack" data-testid="agg-split"><input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} /> {t('拆单路由', 'Split routes')}</label>
        {quoting ? <div className="small muted" data-testid="agg-quoting">{t('报价中…', 'Quoting…')}</div> : null}
        {quoteErr ? <div className="error" data-testid="agg-error">{quoteErr}</div> : null}
        {quote ? (
          <dl className="kv-list small" data-testid="agg-details">
            <dt>{t('最少获得', 'Minimum received')}</dt><dd data-testid="agg-min">{quote.min_amount_out_human} {quote.asset_out.symbol}</dd>
            <dt>{t('服务费', 'Service fee')}</dt><dd data-testid="agg-service-fee">{quote.service_fee && quote.service_fee.bps > 0 ? `${quote.service_fee.amount_human ?? quote.service_fee.amount} ${quote.asset_in.symbol}（${quote.service_fee.bps / 100}%）` : t('无', 'None')}</dd>
            <dt>{t('策略', 'Strategy')}</dt><dd>{quote.strategy === 'split' ? t('拆单聚合', 'Split aggregation') : t('单一路径', 'Single route')}</dd>
            <dt>{t('聚合增益', 'Aggregation gain')}</dt><dd>{aggregatorGainPositive(quote) ? `${quote.aggregation_gain_human} ${quote.asset_out.symbol}` : t('与最佳单一路径相同', 'Same as the best single route')}</dd>
            <dt>{t('网络手续费', 'Network fee')}</dt><dd>{quote.network_fee_bts_human ?? '—'} BTS</dd>
            {(quote.routes ?? []).map((r, i) => (
              <React.Fragment key={i}>
                <dt>{t('路由', 'Route')} {r.percent != null ? `${r.percent}%` : ''}</dt>
                <dd data-testid={`agg-route-${i}`}>{formatAggregatorRoute(r, lang)}</dd>
              </React.Fragment>
            ))}
          </dl>
        ) : null}
        <ErrorBox error={load.error ?? submit.error} />
        {account.watchOnly ? <div className="warn">{t('观察账户不能兑换', 'Watch-only accounts cannot swap')}</div> : null}
        <div className="row">
          <button type="button" className="link" data-testid="agg-json" disabled={!quote} onClick={() => void showJson()}>{t('查看/复制交易 JSON', 'View / copy transaction JSON')}</button>
        </div>
        {jsonText ? (
          <div data-testid="agg-json-view">
            <pre className="raw">{jsonText}</pre>
            <button type="button" className="link" data-testid="agg-copy-json" onClick={() => { void navigator.clipboard.writeText(jsonText); }}>{t('复制', 'Copy')}</button>
          </div>
        ) : null}
        <div className="row">
          <button type="button" className="primary" data-testid="agg-next" disabled={!quote || !!quoteErr || account.watchOnly || !mainnet || load.busy} onClick={() => void enterConfirm()}>{t('聚合兑换', 'Aggregator swap')}</button>
        </div>
      </div>
      {picker ? (
        <Modal title={picker === 'in' ? t('选择支付资产', 'Select asset to pay') : t('选择获得资产', 'Select asset to receive')} onClose={() => setPicker(null)} testid="agg-picker">
          <input data-testid="agg-asset-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('搜索符号或 1.3.x', 'Search symbol or 1.3.x')} />
          <ul className="list compact">
            {listed.map((a) => (
              <li key={a.id}><button type="button" className="link" data-testid={`agg-asset-${a.id}`} onClick={() => { if (picker === 'in') setPayId(a.id); else setRecvId(a.id); setPicker(null); }}>{a.symbol} · {a.id}</button></li>
            ))}
          </ul>
        </Modal>
      ) : null}
    </div>
  );
}
