import { formatAmount } from '../../../../src/lib/amount';
import type { GridPlan } from '../lib/grid-v3';
import { buildGridPreviewRows, formatDisplayPrice } from '../lib/pool-add';

export function GridOrderBook({
  plan, currentPrice, inverted, unit, t,
}: {
  plan: GridPlan;
  currentPrice: string;
  inverted: boolean;
  unit: string;
  t: (zh: string, en: string) => string;
}) {
  const rows = buildGridPreviewRows(plan.cells, currentPrice, inverted);
  const maxSell = Math.max(0, ...plan.cells.filter((c) => c.side === 'sell').map((c) => Number(c.sellAmount) || 0));
  const maxBuy = Math.max(0, ...plan.cells.filter((c) => c.side === 'buy').map((c) => Number(c.sellAmount) || 0));
  return (
    <table className="grid-preview grid-book" data-testid="grid-preview">
      <thead>
        <tr>
          <th className="book-price">{t('价格', 'Price')}{unit ? ` (${unit})` : ''}</th>
          <th className="book-num">{t('数量', 'Amount')}</th>
          <th className="book-num">{t('价差', 'Spread')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          if (row.kind === 'market') {
            return (
              <tr key="market" className="grid-market" data-testid="grid-market-row">
                <td colSpan={3}>
                  <span className="book-mid-label">{t('当前市价', 'Market')}</span>
                  <b className="book-mid-price" title={row.displayPrice}>{formatDisplayPrice(row.displayPrice)}</b>
                  {unit ? <span className="book-mid-unit">{unit}</span> : null}
                </td>
              </tr>
            );
          }
          const sell = row.cell.side === 'sell';
          const depthMax = sell ? maxSell : maxBuy;
          const depth = depthMax > 0 ? Math.max(8, Math.round((Number(row.cell.sellAmount) / depthMax) * 100)) : 0;
          const precision = sell ? plan.base.precision : plan.quote.precision;
          const symbol = sell ? plan.base.symbol : plan.quote.symbol;
          return (
            <tr
              key={row.cell.index}
              className={sell ? 'grid-row-sell' : 'grid-row-buy'}
              style={{ ['--depth' as string]: `${depth}%` }}
            >
              <td className={`book-price ${sell ? 'grid-side-sell' : 'grid-side-buy'}`} title={row.displayPrice}>
                <span className="book-badge">{sell ? t('卖', 'S') : t('买', 'B')}</span>
                {formatDisplayPrice(row.displayPrice)}
              </td>
              <td className="book-num">{formatAmount(row.cell.sellAmount, precision)} {symbol}</td>
              <td className="book-num">{row.cell.spreadPercent} bps</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
