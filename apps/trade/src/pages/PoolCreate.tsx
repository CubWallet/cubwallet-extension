import React, { useEffect, useMemo, useState } from 'react';
import { parseAmount } from '../../../../src/lib/amount';
import { useT } from '../lib/i18n';
import { useMarket, type ChainAsset } from '../lib/data';
import { useWallet } from '../lib/wallet-ctx';
import { fetchLpConfig, lpUnavailableMessage, prepareLpCreate, submitLpCreate, LP_CREATE_FEE_BTS, type LpConfig } from '../lib/lp-api';
import { formatTradeError } from '../lib/errors';
import { ConnectButton } from '../components/Header';
import { TokenIcon, useToast } from '../components/ui';
import { TokenPicker } from '../components/TokenPicker';
import { type PickerAsset } from '../lib/swap-picker';

function formatCreateFee(raw: string): string {
  const n = Number(String(raw).replace(/,/g, ''));
  return Number.isFinite(n) ? n.toLocaleString('en-US') : raw;
}

export function PoolCreate() {
  const t = useT();
  const m = useMarket();
  const w = useWallet();
  const toast = useToast();
  const [cfg, setCfg] = useState<LpConfig | null>(null);
  const [down, setDown] = useState(false);
  const [assetA, setAssetA] = useState<ChainAsset | null>(null);
  const [assetB, setAssetB] = useState<ChainAsset | null>(null);
  const [tier, setTier] = useState('');
  const [amountA, setAmountA] = useState('');
  const [amountB, setAmountB] = useState('');
  const [picker, setPicker] = useState<'A' | 'B' | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    void fetchLpConfig().then((c) => {
      if (!alive) return;
      setCfg(c);
      setDown(false);
      setTier((cur) => cur || c.feeTiers[0]?.id || '');
    }, () => { if (alive) { setCfg(null); setDown(true); } });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    void m.loadAssets(['BTS', 'CNY']).then((list) => {
      setAssetA((cur) => cur ?? list.find((a) => a.symbol === 'BTS') ?? null);
      setAssetB((cur) => cur ?? list.find((a) => a.symbol === 'CNY') ?? null);
    });
  }, [m.loadAssets]);

  const pickerAssets: PickerAsset[] = useMemo(() => m.tokens.map((tok) => ({
    id: tok.id, symbol: tok.symbol, name: tok.name, precision: tok.precision,
    balanceRaw: w.balanceOf(tok.id), units: 0, usd: tok.priceUsd, verified: true, tvlBts: tok.tvlBts,
  })), [m.tokens, w]);

  const priceOf = (asset: ChainAsset | null) => {
    if (!asset || !cfg) return null;
    return cfg.prices[asset.symbol] ?? cfg.prices[asset.id] ?? (asset.symbol === 'BTS' && m.btsUsd ? m.btsUsd : null);
  };

  const create = async () => {
    if (!w.account || !assetA || !assetB || !cfg) return;
    setErr('');
    setBusy(true);
    try {
      if (assetA.id === assetB.id) throw new Error(t('请选择两种不同的资产', 'Choose two different assets'));
      const rawA = parseAmount(amountA, assetA.precision);
      const rawB = parseAmount(amountB, assetB.precision);
      const prepared = await prepareLpCreate({
        account: w.account.name,
        asset_a: assetA.id,
        asset_b: assetB.id,
        amount_a: rawA.toString(),
        amount_b: rawB.toString(),
        fee_tier: tier,
      });
      const signed = await w.signActive(prepared.transaction);
      if (signed.broadcasted) throw new Error(t('钱包不应广播这笔建池交易', 'The wallet must not broadcast this pool transaction'));
      const tx = (signed.signed_transaction ?? signed.signed) as { signatures?: string[] } | undefined;
      const signatures = signed.addedSignatures?.length ? [...(tx?.signatures ?? signed.addedSignatures)] : (tx?.signatures ?? []);
      if (!signatures.length) throw new Error(t('钱包没有返回签名', 'The wallet did not return a signature'));
      await submitLpCreate({ transaction: tx ?? prepared.transaction, signatures });
      toast({ kind: 'ok', text: t('流动池已创建。', 'Pool created.'), link: undefined });
      m.refresh();
      void w.refresh();
      location.hash = '#/pools';
    } catch (e) {
      const msg = formatTradeError(e, t);
      setErr(/建池服务暂不可用|Pool creation is unavailable/i.test(msg + String((e as Error).message ?? '')) ? lpUnavailableMessage(t) : msg);
    } finally { setBusy(false); }
  };

  if (down) {
    return (
      <div className="panel empty-state" data-testid="pool-create-unavailable">
        <p>{lpUnavailableMessage(t)}</p>
      </div>
    );
  }
  if (!cfg) return <p className="muted" data-testid="pool-create-loading">{t('正在读取建池档位…', 'Loading pool fee tiers…')}</p>;

  const feeText = formatCreateFee(cfg.createFeeBts || LP_CREATE_FEE_BTS);
  return (
    <div className="swap-card pool-create-card" data-testid="pool-create">
      <div className="swap-card-head"><h1>{t('创建池子', 'Create pool')}</h1></div>
      <div className="pool-form">
        <button type="button" className="ab-asset" data-testid="pool-create-a" onClick={() => setPicker('A')}>
          {assetA ? <><TokenIcon id={assetA.id} symbol={assetA.symbol} size={22} />{assetA.symbol}</> : t('选择资产 A', 'Choose asset A')}
        </button>
        <button type="button" className="ab-asset" data-testid="pool-create-b" onClick={() => setPicker('B')}>
          {assetB ? <><TokenIcon id={assetB.id} symbol={assetB.symbol} size={22} />{assetB.symbol}</> : t('选择资产 B', 'Choose asset B')}
        </button>
        <label>{t('费率档位', 'Fee tier')}
          <select value={tier} onChange={(e) => setTier(e.target.value)} data-testid="pool-create-tier">
            {cfg.feeTiers.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </label>
        <label>{assetA?.symbol ?? t('数量 A', 'Amount A')}
          <input inputMode="decimal" value={amountA} onChange={(e) => setAmountA(e.target.value.replace(/[^\d.]/g, ''))} data-testid="pool-create-amount-a" />
          {amountA && priceOf(assetA) != null ? <span className="muted small">{t('价格', 'Price')} {priceOf(assetA)}</span> : null}
        </label>
        <label>{assetB?.symbol ?? t('数量 B', 'Amount B')}
          <input inputMode="decimal" value={amountB} onChange={(e) => setAmountB(e.target.value.replace(/[^\d.]/g, ''))} data-testid="pool-create-amount-b" />
          {amountB && priceOf(assetB) != null ? <span className="muted small">{t('价格', 'Price')} {priceOf(assetB)}</span> : null}
        </label>
      </div>
      <p className="muted small" data-testid="pool-create-fee">{t(`建池费 ${feeText} BTS，将在一笔交易中完成。`, `The pool creation fee is ${feeText} BTS, paid in one transaction.`)}</p>
      {err ? <div className="err-box small" data-testid="pool-create-error">{err}</div> : null}
      {!w.account ? <ConnectButton big /> : (
        <button type="button" className="connect big" disabled={busy || w.signBlocked || !assetA || !assetB || !amountA || !amountB} onClick={() => void create()} data-testid="pool-create-submit">
          {busy ? t('请在钱包中确认…', 'Confirm in wallet…') : t('创建池子', 'Create pool')}
        </button>
      )}
      {picker ? (
        <TokenPicker
          assets={pickerAssets}
          connected={!!w.account}
          mode="to"
          onPick={(a) => {
            void m.loadAssets([a.id]).then((list) => {
              const hit = list[0];
              if (!hit) return;
              if (picker === 'A') setAssetA(hit); else setAssetB(hit);
            });
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      ) : null}
    </div>
  );
}
