import React, { useEffect, useRef, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, usePrefs } from './prefs';
import { ConfirmOps } from './ops-flow';
import { shownError } from '../lib/amount';
import { confirmVisual } from '../lib/confirm-visual';
import type { Operation } from '../lib/ops';
import {
  AGGREGATOR_DEFAULT_HOPS, AGGREGATOR_QUOTE_DEBOUNCE_MS,
  aggregatorCheckFromQuote, aggregatorQuoteBody, assertAggregatorOperations, formatAggregatorRoute,
  type AggregatorAsset, type AggregatorBuild, type AggregatorQuote,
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
}): { quote: AggregatorQuote | null; quoting: boolean; error: string | null } {
  const t = useT();
  const [quote, setQuote] = useState<AggregatorQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gen = useRef(0);

  useEffect(() => {
    const my = ++gen.current;
    setQuote(null);
    setError(null);
    if (!input.enabled || !input.assetIn || !input.assetOut || !input.amountIn || !(Number(input.amountIn) > 0) || input.assetIn === input.assetOut) {
      setQuoting(false);
      return;
    }
    setQuoting(true);
    const timer = setTimeout(() => {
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
        setQuote(q); setError(null); setQuoting(false);
      }, (e) => {
        if (gen.current !== my) return;
        setQuote(null); setError(shownError(e, t)); setQuoting(false);
      });
    }, AGGREGATOR_QUOTE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [input.enabled, input.assetIn, input.assetOut, input.amountIn, input.slippageBps, input.maxHops, input.split]);

  return { quote, quoting, error };
}

export function AggregatorQuoteDetails({ quote }: { quote: AggregatorQuote }) {
  const t = useT();
  const { lang } = usePrefs();
  return (
    <dl className="kv-list small" data-testid="swap-agg-details">
      <dt>{t('最少获得', 'Minimum received')}</dt><dd data-testid="swap-agg-min">{quote.min_amount_out_human} {quote.asset_out.symbol}</dd>
      <dt>{t('服务费', 'Service fee')}</dt><dd data-testid="swap-agg-fee">{quote.service_fee && quote.service_fee.bps > 0 ? `${quote.service_fee.amount_human ?? quote.service_fee.amount} ${quote.asset_in.symbol}（${quote.service_fee.bps / 100}%）` : t('无', 'None')}</dd>
      <dt>{t('策略', 'Strategy')}</dt><dd>{quote.strategy === 'split' ? t('拆单聚合', 'Split aggregation') : t('单一路径', 'Single route')}</dd>
      {(quote.routes ?? []).map((r, i) => (
        <React.Fragment key={i}>
          <dt>{t('路由', 'Route')} {r.percent != null ? `${r.percent}%` : ''}</dt>
          <dd data-testid={`swap-agg-route-${i}`}>{formatAggregatorRoute(r, lang)}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

export function AggregatorConfirmScreen({
  accountId, accountName, amount, paySymbol, quote, hops, split, slippageBps, onBack, onDone,
}: {
  accountId: string;
  accountName: string;
  amount: string;
  paySymbol: string;
  quote: AggregatorQuote;
  hops: number;
  split: boolean;
  slippageBps: number;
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
      const params = aggregatorQuoteBody({
        assetIn: quote.asset_in.id, assetOut: quote.asset_out.id, amountIn: amount,
        slippageBps, maxHops: hops, split,
      });
      const built = await send<AggregatorBuild>({ type: 'aggregatorBuildTx', params: { ...params, account_id: accountId } });
      const q = built.quote ?? quote;
      const ctx = aggregatorCheckFromQuote(accountId, q);
      const ops = assertAggregatorOperations(built.operations, ctx);
      const p = await send<WalletOpsPreview>({ type: 'previewAggregatorSwap', operations: ops, ...ctx });
      if (!alive) return;
      setBuiltOps(ops);
      setCheck(ctx);
      setPreview(p);
    });
    return () => { alive = false; };
  }, [accountId, amount, hops, split, slippageBps, quote.asset_in.id, quote.asset_out.id]);

  const doSubmit = (ownerPassword?: string, confirmName?: string) => submit.run(async () => {
    if (!builtOps || !check) return;
    const r = await send<{ txid: string }>({ type: 'executeAggregatorSwap', operations: builtOps, ...check, ownerPassword, confirmName });
    onDone(r.txid);
  });

  if (!preview) {
    return (
      <div className="screen" data-testid="swap-agg-confirm-loading">
        <div className="screen-body">
          <p className="muted">{t('正在准备聚合交易…', 'Preparing the aggregator transaction…')}</p>
          <ErrorBox error={load.error} />
          <button type="button" className="link" data-testid="swap-agg-confirm-back" onClick={onBack}>{t('返回', 'Back')}</button>
        </div>
      </div>
    );
  }

  return (
    <ConfirmOps
      title={t('确认聚合兑换', 'Confirm aggregator swap')}
      preview={preview}
      busy={submit.busy}
      error={submit.error}
      txError={preview.txError}
      accountName={accountName}
      requiresOwner={preview.requiresOwner}
      onBack={onBack}
      onSubmit={(pw, name) => void doSubmit(pw, name)}
      operations={builtOps}
      headline={t(`聚合兑换 ${amount} ${paySymbol} → ${quote.asset_out.symbol}`, `Aggregator swap ${amount} ${paySymbol} → ${quote.asset_out.symbol}`)}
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
