import React, { useEffect, useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import { invertCandle, type MarketCandle } from '../../../../src/lib/market-candles';
import { displayLimitPrice } from '../../../../src/lib/limit-price';
import {
  loadPairMarketCandles, pairChartChange, SWAP_CHART_RANGE_KEYS, swapChartRange,
  type PairAsset, type SwapChartRange,
} from '../lib/pair-candles';
import { PriceChart } from './Chart';

export function PairPriceChart({
  sell, receive, invert, sellSymbol, receiveSymbol,
}: {
  sell: PairAsset | null;
  receive: PairAsset | null;
  invert?: boolean;
  sellSymbol: string;
  receiveSymbol: string;
}) {
  const t = useT();
  const { lang } = useLang();
  const [range, setRange] = useState<SwapChartRange>('1W');
  const [candles, setCandles] = useState<MarketCandle[]>([]);
  const [busy, setBusy] = useState(false);
  const tf = swapChartRange(range);

  useEffect(() => {
    if (!sell || !receive || sell.id === receive.id) { setCandles([]); setBusy(false); return; }
    let alive = true;
    setBusy(true);
    void loadPairMarketCandles(sell, receive, range).then((rows) => {
      if (alive) setCandles(rows);
    }, () => { if (alive) setCandles([]); }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [sell?.id, receive?.id, sell?.precision, receive?.precision, range]);

  const shown = invert ? candles.map(invertCandle) : candles;
  const { price, changePct } = pairChartChange(shown);
  const base = invert ? receiveSymbol : sellSymbol;
  const quote = invert ? sellSymbol : receiveSymbol;
  const up = changePct == null ? true : changePct >= 0;

  return (
    <div className="swap-chart-panel" data-testid="swap-chart-panel">
      <div className="swap-chart-head">
        <div>
          <div className="swap-chart-pair" data-testid="swap-chart-pair">{base && quote ? `${base}/${quote}` : '—'}</div>
          <div className="swap-chart-px">
            <b data-testid="swap-chart-price">{displayLimitPrice(price)}</b>
            {changePct != null ? (
              <span className={up ? 'up' : 'down'} data-testid="swap-chart-change">{`${changePct > 0 ? '+' : ''}${changePct.toFixed(2)}%`}</span>
            ) : null}
          </div>
        </div>
        <div className="swap-chart-ranges" data-testid="swap-chart-ranges">
          {SWAP_CHART_RANGE_KEYS.map((key) => (
            <button
              type="button"
              key={key}
              className={`limit-chip${range === key ? ' on' : ''}`}
              data-testid={`swap-chart-range-${key}`}
              onClick={() => setRange(key)}
            >
              {key === '1D' ? t('1天', '1D') : key === '1W' ? t('1周', '1W') : t('1月', '1M')}
            </button>
          ))}
        </div>
      </div>
      <div className="limit-chart-panel" data-testid="order-chart-panel">
        {busy ? <div className="chart chart-empty muted">{t('加载图表…', 'Loading chart…')}</div>
          : !shown.length ? <div className="chart chart-empty muted" data-testid="swap-chart-empty">{t('这个交易对暂无成交数据', 'No trades for this pair')}</div>
            : <PriceChart compact candles={shown} mode="line" span={tf.span} bucket={tf.bucket * tf.group} lang={lang === 'en' ? 'en' : 'zh'} quote={quote} />}
      </div>
    </div>
  );
}
