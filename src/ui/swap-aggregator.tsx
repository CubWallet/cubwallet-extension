import React, { useEffect, useRef, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, usePrefs } from './prefs';
import { ConfirmOps } from './ops-flow';
import { shownError } from '../lib/amount';
import { confirmVisual } from '../lib/confirm-visual';
import type { Operation } from '../lib/ops';
import {
  AGGREGATOR_DEFAULT_HOPS, AGGREGATOR_QUOTE_DEBOUNCE_MS, AGGREGATOR_QUOTE_REFRESH_MS,
  abortAggregatorQuotes, aggregatorCheckFromQuote, aggregatorQuoteBody, assertAggregatorOperations, formatAggregatorRoute, serviceFeeText,
  swapQuoteWanted, type AggregatorAsset, type AggregatorBuild, type AggregatorQuote, type AggregatorQuoteParams,
} from '../lib/aggregator';
import type { WalletOpsPreview } from '../lib/messages';

export function useAggregatorAssets(enabled: boolean): AggregatorAsset[] {
  const [assets, setAssets] = useState<AggregatorAsset[]>([]);
  useEffect(() => {
    if (!enabled) { setAssets([]); return; }
    let alive = true;
    void send<AggregatorAsset[]>({ type: 'aggregatorAssets' }).then((list) => { if (alive) setAssets(list); }, () => { if (alive) setAssets([]); });
    return () => { alive = false; };
  }, [enabled]);
  return assets;
}

export function useAggregatorQuote(input: {
  enabled: boolean;
  assetIn: string | null;
  assetOut: string | null;
  amountIn: string;
  slippageBps: number;
  maxHops: number;
  split: boolean;
  paused?: boolean;
}): { quote: AggregatorQuote | null; quoting: boolean; error: string | null; params: AggregatorQuoteParams | null } {
  const t = useT();
  const [quote, setQuote] = useState<AggregatorQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gen = useRef(0);
  const quoteRef = useRef<AggregatorQuote | null>(null);
  const paramsRef = useRef<AggregatorQuoteParams | null>(null);
  const [params, setParams] = useState<AggregatorQuoteParams | null>(null);
  quoteRef.current = quote;

  const load = (keepPrevious: boolean) => {
    const my = ++gen.current;
    if (!keepPrevious) setQuote(null);
    setError(null);
    if (!input.enabled || !swapQuoteWanted(input.amountIn, input.assetIn, input.assetOut)) {
      setQuoting(false);
      return;
    }
    if (!keepPrevious) setQuoting(true);
    let params;
    try {
      params = aggregatorQuoteBody({
        assetIn: input.assetIn!, assetOut: input.assetOut!, amountIn: input.amountIn,
        slippageBps: input.slippageBps, maxHops: input.maxHops, split: input.split,
      });
    } catch (e) {
      if (gen.current === my) { setQuoting(false); setError(shownError(e, t)); }
      return;
    }
    void send<AggregatorQuote>({ type: 'aggregatorQuote', params }).then((q) => {
      if (gen.current !== my) return;
      paramsRef.current = params;
      setParams(params);
      setQuote(q); setError(null); setQuoting(false);
    }, (e) => {
      if (gen.current !== my) return;
      if (!keepPrevious || !quoteRef.current) { setQuote(null); setError(shownError(e, t)); }
      setQuoting(false);
    });
  };

  useEffect(() => {
    setQuote(null);
    setError(null);
    const wanted = input.enabled && swapQuoteWanted(input.amountIn, input.assetIn, input.assetOut);
    setQuoting(wanted);
    const timer = setTimeout(() => load(false), wanted ? AGGREGATOR_QUOTE_DEBOUNCE_MS : 0);
    return () => { clearTimeout(timer); gen.current += 1; };
  }, [input.enabled, input.assetIn, input.assetOut, input.amountIn, input.slippageBps, input.maxHops, input.split]);

  useEffect(() => {
    if (!input.enabled) return;
    const id = setInterval(() => {
      if (input.paused) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      if (!quoteRef.current) return;
      load(true);
    }, AGGREGATOR_QUOTE_REFRESH_MS);
    return () => clearInterval(id);
  }, [input.enabled, input.paused, input.assetIn, input.assetOut, input.amountIn, input.slippageBps, input.maxHops, input.split]);

  useEffect(() => {
    if (!input.paused) return;
    gen.current += 1;
    abortAggregatorQuotes();
    setQuoting(false);
  }, [input.paused]);

  return { quote, quoting, error, params: params ?? paramsRef.current };
}

export function AggregatorQuoteDetails({ quote }: { quote: AggregatorQuote }) {
  const t = useT();
  const { lang } = usePrefs();
  return (
    <div data-testid="swap-agg-details">
      <dl className="kv-list small">
        <dt>{t('最少获得', 'Minimum received')}</dt><dd data-testid="swap-agg-min"><span data-testid="swap-min">{quote.min_amount_out_human} {quote.asset_out.symbol}</span></dd>
        <dt>{t('服务费', 'Service fee')}</dt><dd data-testid="swap-agg-fee">{serviceFeeText(quote, t('无', 'None'))}</dd>
        {quote.network_fee_bts_human ? <><dt>{t('网络手续费', 'Network fee')}</dt><dd data-testid="swap-agg-netfee">{quote.network_fee_bts_human} BTS</dd></> : null}
      </dl>
      <details className="swap-route-fold" data-testid="swap-agg-routes-fold">
        <summary data-testid="swap-agg-routes-toggle">{t('路径明细', 'Route details')}</summary>
        <dl className="kv-list small">
          {(quote.routes ?? []).map((r, i) => (
            <React.Fragment key={i}>
              <dt>{t('路径', 'Route')} {r.percent != null ? `${r.percent}%` : ''}</dt>
              <dd data-testid={`swap-agg-route-${i}`}>{formatAggregatorRoute(r, lang)}</dd>
            </React.Fragment>
          ))}
        </dl>
      </details>
    </div>
  );
}

export function AggregatorConfirmScreen({
  accountId, accountName, amount, paySymbol, quote, hops, split, slippageBps, quoteParams, onBack, onDone,
}: {
  accountId: string;
  accountName: string;
  amount: string;
  paySymbol: string;
  quote: AggregatorQuote;
  hops: number;
  split: boolean;
  slippageBps: number;
  quoteParams?: AggregatorQuoteParams | null;
  onBack: () => void;
  onDone: (txid: string) => void;
}) {
  const t = useT();
  const { lang } = usePrefs();
  const load = useAsync();
  const submit = useAsync();
  const [preview, setPreview] = useState<WalletOpsPreview | null>(null);
  const [builtOps, setBuiltOps] = useState<unknown[] | null>(null);
  const [check, setCheck] = useState<ReturnType<typeof aggregatorCheckFromQuote> | null>(null);

  useEffect(() => {
    let alive = true;
    void load.run(async () => {
      const params = quoteParams ?? aggregatorQuoteBody({
        assetIn: quote.asset_in.id, assetOut: quote.asset_out.id, amountIn: amount,
        slippageBps, maxHops: hops, split,
      });
      abortAggregatorQuotes();
      const built = await send<AggregatorBuild>({ type: 'aggregatorBuildTx', params: { ...params, account_id: accountId } });
      const q = built.quote ?? quote;
      const ctx = aggregatorCheckFromQuote(accountId, q);
      const ops = assertAggregatorOperations(built.operations, ctx);
      const p = await send<WalletOpsPreview>({ type: 'previewAggregatorSwap', operations: ops, ...ctx, legs: built.legs, quote: q });
      if (!alive) return;
      setBuiltOps(ops);
      setCheck(ctx);
      setPreview(p);
    });
    return () => { alive = false; };
  }, [accountId, amount, hops, split, slippageBps, quote.asset_in.id, quote.asset_out.id, quoteParams]);

  const doSubmit = (ownerPassword?: string, confirmName?: string) => submit.run(async () => {
    if (!builtOps || !check) return;
    const r = await send<{ txid: string }>({ type: 'executeAggregatorSwap', operations: builtOps, ...check, ownerPassword, confirmName });
    onDone(r.txid);
  });

  if (!preview) {
    return (
      <div className="screen" data-testid="swap-agg-confirm-loading">
        <div className="screen-body">
          <p className="muted">{t('正在准备交易…', 'Preparing the transaction…')}</p>
          <ErrorBox error={load.error} />
          <button type="button" className="link" data-testid="swap-agg-confirm-back" onClick={onBack}>{t('返回', 'Back')}</button>
        </div>
      </div>
    );
  }

  return (
    <ConfirmOps
      title={t('确认兑换', 'Confirm swap')}
      preview={preview}
      busy={submit.busy}
      error={submit.error}
      txError={preview.txError}
      accountName={accountName}
      requiresOwner={preview.requiresOwner}
      onBack={onBack}
      onSubmit={(pw, name) => void doSubmit(pw, name)}
      operations={builtOps}
      headline={t(`兑换 ${amount} ${paySymbol} → ${quote.asset_out.symbol}`, `Swap ${amount} ${paySymbol} → ${quote.asset_out.symbol}`)}
      details={(
        <>
          <dl className="kv-list small" data-testid="agg-confirm-details">
            <dt>{t('预计获得', 'Expected')}</dt><dd>{quote.amount_out_human} {quote.asset_out.symbol}</dd>
            <dt>{t('最少获得', 'Minimum received')}</dt><dd>{quote.min_amount_out_human} {quote.asset_out.symbol}</dd>
            <dt>{t('服务费', 'Service fee')}</dt><dd data-testid="agg-confirm-fee">{serviceFeeText(quote, t('无', 'None'))}</dd>
            <dt>{t('操作数', 'Operations')}</dt><dd>{builtOps?.length ?? 0}</dd>
          </dl>
          <ol className="agg-confirm-ops" data-testid="agg-confirm-ops">
            {(builtOps ?? []).map((op, i) => {
              const visual = confirmVisual(op as Operation, { accounts: preview.accounts ?? {}, assets: preview.assets ?? {}, myAccounts: [accountId] });
              return <li key={i}>{lang === 'en' ? visual.headlineEn : visual.headlineZh}</li>;
            })}
          </ol>
        </>
      )}
    />
  );
}

export { AGGREGATOR_DEFAULT_HOPS };
