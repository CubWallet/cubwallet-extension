import React, { useEffect, useState } from 'react';
import { useT } from '../lib/i18n';
import { useMarket, type ChainAsset } from '../lib/data';
import { AggregatorForm } from '../components/AggregatorForm';
import { Icon } from '../components/ui';

export function AggregatorPage({ pay, recv }: { pay?: string; recv?: string }) {
  const t = useT();
  const m = useMarket();
  const [pair, setPair] = useState<{ pay: ChainAsset; recv: ChainAsset } | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    const payKey = pay || 'BTS';
    const recvKey = recv || 'CNY';
    setErr('');
    void m.loadAssets([payKey, recvKey]).then((list) => {
      if (!alive) return;
      const payAsset = list.find((a) => a.symbol === payKey || a.id === payKey.toLowerCase() || a.id === payKey);
      const recvAsset = list.find((a) => a.symbol === recvKey || a.id === recvKey.toLowerCase() || a.id === recvKey);
      if (!payAsset || !recvAsset) {
        setPair(null);
        setErr(t(`找不到资产 ${!payAsset ? payKey : recvKey}`, `Asset ${!payAsset ? payKey : recvKey} not found`));
        return;
      }
      setPair({ pay: payAsset, recv: recvAsset });
    }, (e) => { if (alive) setErr(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [pay, recv]);

  return (
    <div className="page agg-page" data-testid="aggregator-page">
      <h1>{t('聚合闪兑', 'Aggregator swap')}</h1>
      <p className="muted">{t('自动比较流动性池与订单簿，支持多跳与拆单，一笔交易原子成交。', 'Compares pools and the order book, supports multi-hop routes and splits, and settles atomically in one transaction.')}</p>
      {err ? <div className="empty-state"><Icon name="info" size={28} /><p>{err}</p></div> : null}
      {!err && !pair ? <p className="muted">{t('加载资产…', 'Loading assets…')}</p> : null}
      {pair ? <section className="panel trade-panel"><AggregatorForm payAsset={pair.pay} recvAsset={pair.recv} /></section> : null}
    </div>
  );
}
