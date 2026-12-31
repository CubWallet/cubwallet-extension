import React from 'react';
import { useT } from '../lib/i18n';
import { tokensHref } from '../lib/pages';
import { Icon } from '../components/ui';

export function PerpsPage() {
  const t = useT();
  const features = [
    { icon: 'chart', title: t('杠杆交易', 'Leverage trading'), text: t('在主流市场上做多或做空。', 'Go long or short on major markets.') },
    { icon: 'shield', title: t('链上结算', 'Settled on chain'), text: t('保证金和仓位都在 BitShares 链上，资产始终由你掌控。', 'Margin and positions live on BitShares. You keep custody.') },
    { icon: 'bolt', title: t('快速确认', 'Fast confirmation'), text: t('BitShares 大约每 3 秒出一个区块，网络手续费低。', 'BitShares produces a block about every 3 seconds, with a low network fee.') },
    { icon: 'lock', title: t('钱包签名', 'Wallet signing'), text: t('每笔交易都在小熊钱包中确认。', 'Every trade is confirmed in CubWallet.') },
  ];
  return (
    <div className="page perps" data-testid="perps-page">
      <div className="perps-hero">
        <div className="perps-copy">
          <span className="pt-badge big">{t('即将推出', 'Coming soon')}</span>
          <h1>{t('BTS 永续合约', 'BTS Perpetuals')}</h1>
          <p className="lead muted">{t('在同一个页面里交易现货和永续合约。我们正在设计和测试合约市场，上线后会在这里开放。', 'Trade spot and perpetuals in one place. We are designing and testing the perpetual markets. They will open here when ready.')}</p>
          <div className="perps-feats">
            {features.map((f) => (
              <div key={f.title} className="feat"><span className="feat-ic"><Icon name={f.icon} size={18} /></span><div><b>{f.title}</b><p className="muted small">{f.text}</p></div></div>
            ))}
          </div>
          <div className="perps-cta">
            <a className="cta buy" href={tokensHref()}>{t('先去交易现货', 'Trade spot now')}</a>
            <a className="btn" href="https://github.com/CubWallet/cubwallet-extension" target="_blank" rel="noreferrer">{t('关注进展', 'Follow progress')} <Icon name="external" size={13} /></a>
          </div>
        </div>
        <div className="perps-preview" aria-hidden="true">
          <div className="pp-head"><span className="pp-sym">BTS-PERP</span><span className="muted">{t('标记价格', 'Mark price')} —</span><span className="muted">{t('资金费率', 'Funding rate')} —</span><span className="muted">{t('持仓量', 'Open interest')} —</span></div>
          <div className="pp-body">
            <svg viewBox="0 0 400 180" preserveAspectRatio="none" className="pp-chart">
              {Array.from({ length: 34 }, (_, i) => {
                const o = 90 + Math.sin(i / 3) * 30 + (i % 5) * 3, c = o + (i % 3 === 0 ? -14 : 12);
                return <g key={i} className={c < o ? 'up' : 'down'}><line x1={8 + i * 11.6} x2={8 + i * 11.6} y1={Math.min(o, c) - 10} y2={Math.max(o, c) + 10} /><rect x={4 + i * 11.6} y={Math.min(o, c)} width={8} height={Math.abs(c - o)} /></g>;
              })}
            </svg>
            <div className="pp-form">
              <div className="side-toggle"><button className="on buy">{t('做多', 'Long')}</button><button>{t('做空', 'Short')}</button></div>
              <div className="pp-field">{t('杠杆', 'Leverage')} <b>—×</b></div>
              <div className="pp-slider"><span style={{ width: '45%' }} /></div>
              <div className="pp-field">{t('保证金', 'Margin')} <b>— BTS</b></div>
              <div className="pp-field">{t('强平价格', 'Liquidation price')} <b>—</b></div>
              <button className="cta buy" disabled>{t('即将推出', 'Coming soon')}</button>
            </div>
          </div>
          <div className="pp-veil"><Icon name="clock" size={22} /><span>{t('敬请期待', 'Stay tuned')}</span></div>
        </div>
      </div>
    </div>
  );
}
