import React, { useEffect, useState } from 'react';
import { useT } from '../lib/i18n';
import { useMarket, type ChainAsset } from '../lib/data';
import { SwapForm } from '../components/SwapForm';
import { SwapLimitForm } from '../components/SwapLimitForm';
import { Icon, Tabs } from '../components/ui';
import { formatTradeError } from '../lib/errors';

export function SwapPage({ pay, recv }: { pay?: string; recv?: string }) {
  const t = useT();
  const m = useMarket();
  const [pair, setPair] = useState<{ pay: ChainAsset; recv: ChainAsset } | null>(null);
  const [err, setErr] = useState('');
  const [hub, setHub] = useState<'swap' | 'limit'>('swap');
  const [showChart, setShowChart] = useState(false);
  const toggleChart = () => setShowChart((v) => !v);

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
    }, (e) => { if (alive) setErr(formatTradeError(e, t)); });
    return () => { alive = false; };
  }, [pay, recv]);

  return (
    <div className={`page swap-page${showChart ? ' chart-open' : ''}`} data-testid="swap-page">
      <Tabs
        value={hub}
        onChange={setHub}
        testid="swap-hub-tabs"
        className="swap-hub-tabs"
        items={[{ id: 'swap', label: t('兑换', 'Swap') }, { id: 'limit', label: t('限价', 'Limit') }]}
      />
      {hub === 'limit' ? <SwapLimitForm showChart={showChart} onToggleChart={toggleChart} /> : (
        <>
          {err ? <div className="empty-state"><Icon name="info" size={28} /><p>{err}</p></div> : null}
          {!err && !pair ? <p className="muted">{t('加载资产…', 'Loading assets…')}</p> : null}
          {pair ? <SwapForm payAsset={pair.pay} recvAsset={pair.recv} showChart={showChart} onToggleChart={toggleChart} /> : null}
        </>
      )}
    </div>
  );
}
