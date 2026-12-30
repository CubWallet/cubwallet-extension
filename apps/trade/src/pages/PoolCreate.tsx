import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount, plainAmount } from '../../../../src/lib/amount';
import { useLang, useT } from '../lib/i18n';
import { useMarket, wlById, type ChainAsset } from '../lib/data';
import { useWallet } from '../lib/wallet-ctx';
import {
  fetchLpConfig, formatLpFeeBts, lpUnavailableMessage, prepareLpCreate, submitLpCreate,
  duplicatePoolPayload,
  type LpConfig, type LpPrepareResult,
} from '../lib/lp-api';
import { formatTradeError } from '../lib/errors';
import { hydratePools, loadPoolsForPair } from '../lib/pool-chain';
import {
  otherFeeHint, otherFeeTiers, poolDepositHref, primaryPool,
  unverifiedPoolsForPairFee, verifiedPoolsForPairFee,
} from '../lib/pool-exist';
import type { PoolView } from '../lib/pool-display';
import { ConnectButton } from '../components/Header';
import { Icon, TokenIcon, Verified, useToast } from '../components/ui';
import { TokenPicker } from '../components/TokenPicker';
import { type PickerAsset } from '../lib/swap-picker';

function PoolAssetBox({
  label, asset, amount, onAmount, onPick, balance, price, boxTestid, inputTestid, assetTestid, balTestid, maxTestid,
}: {
  label: string;
  asset: ChainAsset | null;
  amount: string;
  onAmount: (value: string) => void;
  onPick: () => void;
  balance: bigint | null;
  price: number | null;
  boxTestid: string;
  inputTestid: string;
  assetTestid: string;
  balTestid: string;
  maxTestid: string;
}) {
  const t = useT();
  return (
    <div className="amount-box swap-box" data-testid={boxTestid}>
      <div className="ab-top"><span className="muted small">{label}</span></div>
      <div className="ab-main">
        <input inputMode="decimal" placeholder="0" value={amount} onChange={(e) => onAmount(e.target.value.replace(/[^\d.]/g, ''))} data-testid={inputTestid} />
        <button type="button" className="ab-asset" data-testid={assetTestid} onClick={onPick}>
          {asset ? <TokenIcon id={asset.id} symbol={asset.symbol} size={22} /> : null}
          {asset?.symbol ?? t('选择资产', 'Select')}
          {asset && wlById.has(asset.id) ? <Verified title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}
          <Icon name="down" size={14} />
        </button>
      </div>
      <div className="ab-foot">
        <span className="muted small">{amount && price != null ? `${t('价格', 'Price')} ${price}` : ''}</span>
        {balance != null && asset ? (
          <span className="muted small" data-testid={balTestid}>
            {t('余额', 'Balance')} {formatAmount(balance, asset.precision)}{' '}
            <button type="button" className="link" data-testid={maxTestid} onClick={() => onAmount(plainAmount(balance, asset.precision))}>{t('最大', 'Max')}</button>
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function PoolCreate() {
  const t = useT();
  const { lang } = useLang();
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
  const [prepared, setPrepared] = useState<LpPrepareResult | null>(null);
  const [pairPools, setPairPools] = useState<PoolView[]>([]);
  const [checking, setChecking] = useState(false);
  const [prepareExists, setPrepareExists] = useState(false);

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

  useEffect(() => { setPrepared(null); setPrepareExists(false); }, [assetA?.id, assetB?.id, tier, amountA, amountB]);

  const selectedTier = cfg?.feeTiers.find((x) => x.id === tier) ?? null;

  useEffect(() => {
    if (!assetA || !assetB || assetA.id === assetB.id || !selectedTier) {
      setPairPools([]);
      setChecking(false);
      return;
    }
    let alive = true;
    setChecking(true);
    const known = new Map([...m.assets.values()].map((a) => [a.id, { id: a.id, symbol: a.symbol, precision: a.precision }]));
    const cached = m.pools.filter((p) => (p.asset_a === assetA.id && p.asset_b === assetB.id) || (p.asset_a === assetB.id && p.asset_b === assetA.id));
    void (async () => {
      try {
        if (cached.length) {
          const local = await hydratePools(cached, known);
          if (alive) setPairPools(local);
        }
        const remote = await loadPoolsForPair(assetA.id, assetB.id);
        const views = await hydratePools(remote.length ? remote : cached, known);
        if (alive) setPairPools(views);
      } catch {
        if (alive && !cached.length) setPairPools([]);
      } finally {
        if (alive) setChecking(false);
      }
    })();
    return () => { alive = false; };
  }, [assetA?.id, assetB?.id, selectedTier?.takerFeePercent, m.pools, m.assets]);

  const pickerAssets: PickerAsset[] = useMemo(() => m.tokens.map((tok) => ({
    id: tok.id, symbol: tok.symbol, name: tok.name, precision: tok.precision,
    balanceRaw: w.balanceOf(tok.id), units: 0, usd: tok.priceUsd, verified: true, tvlBts: tok.tvlBts,
  })), [m.tokens, w]);

  const balA = assetA && w.account ? w.balanceOf(assetA.id) : null;
  const balB = assetB && w.account ? w.balanceOf(assetB.id) : null;

  const priceOf = (asset: ChainAsset | null) => {
    if (!asset || !cfg) return null;
    return cfg.prices[asset.symbol] ?? cfg.prices[asset.id] ?? (asset.symbol === 'BTS' && m.btsUsd ? m.btsUsd : null);
  };

  const fee = selectedTier?.takerFeePercent;
  const verifiedSame = assetA && assetB && fee != null ? verifiedPoolsForPairFee(pairPools, assetA.id, assetB.id, fee) : [];
  const unverifiedSame = assetA && assetB && fee != null ? unverifiedPoolsForPairFee(pairPools, assetA.id, assetB.id, fee) : [];
  const existing = primaryPool(verifiedSame);
  const exists = !!existing || prepareExists;
  const others = assetA && assetB && fee != null ? otherFeeTiers(pairPools, assetA.id, assetB.id, fee) : [];
  const depositHref = existing ? poolDepositHref(existing, verifiedSame) : null;

  const fail = (e: unknown) => {
    const raw = `${formatTradeError(e, t)} ${String((e as Error).message ?? '')}`;
    if (duplicatePoolPayload(e) || duplicatePoolPayload(raw) || /该流动池已存在|This liquidity pool already exists/.test(raw)) {
      setPrepareExists(true);
      setErr(t('该流动池已存在', 'This liquidity pool already exists'));
      return;
    }
    const msg = formatTradeError(e, t);
    setErr(/建池服务暂不可用|Pool creation is unavailable/i.test(msg + String((e as Error).message ?? '')) ? lpUnavailableMessage(t) : msg);
  };

  const prepare = async () => {
    if (!w.account || !assetA || !assetB || !cfg || exists) return;
    setErr('');
    setBusy(true);
    setPrepared(null);
    try {
      if (assetA.id === assetB.id) throw new Error(t('请选择两种不同的资产', 'Choose two different assets'));
      const rawA = parseAmount(amountA, assetA.precision);
      const rawB = parseAmount(amountB, assetB.precision);
      const next = await prepareLpCreate({
        account: w.account.name,
        asset_a: assetA.id,
        asset_b: assetB.id,
        amount_a: rawA.toString(),
        amount_b: rawB.toString(),
        fee_tier: tier,
      });
      setPrepared(next);
    } catch (e) {
      fail(e);
    } finally { setBusy(false); }
  };

  const confirm = async () => {
    if (!prepared || exists) return;
    setErr('');
    setBusy(true);
    try {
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
      fail(e);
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

  const estimate = cfg.createFeeBts ? formatLpFeeBts(cfg.createFeeBts) : null;
  const actualFee = prepared?.feeBts ? formatLpFeeBts(prepared.feeBts) : null;
  const locale = lang === 'en' ? 'en' : 'zh';
  return (
    <div className="swap-card pool-create-card" data-testid="pool-create">
      <div className="swap-card-head"><h1>{t('创建池子', 'Create pool')}</h1></div>
      <PoolAssetBox
        label={t('资产 A', 'Asset A')}
        asset={assetA}
        amount={amountA}
        onAmount={setAmountA}
        onPick={() => setPicker('A')}
        balance={balA}
        price={priceOf(assetA)}
        boxTestid="pool-create-box-a"
        inputTestid="pool-create-amount-a"
        assetTestid="pool-create-a"
        balTestid="pool-create-bal-a"
        maxTestid="pool-create-max-a"
      />
      <PoolAssetBox
        label={t('资产 B', 'Asset B')}
        asset={assetB}
        amount={amountB}
        onAmount={setAmountB}
        onPick={() => setPicker('B')}
        balance={balB}
        price={priceOf(assetB)}
        boxTestid="pool-create-box-b"
        inputTestid="pool-create-amount-b"
        assetTestid="pool-create-b"
        balTestid="pool-create-bal-b"
        maxTestid="pool-create-max-b"
      />
      <div className="pool-form">
        <div>
          <div className="muted small">{t('费率档位', 'Fee tier')}</div>
          <div className="pool-tier-row" data-testid="pool-create-tier">
            {cfg.feeTiers.map((x) => (
              <button key={x.id} type="button" className={tier === x.id ? 'on' : ''} onClick={() => setTier(x.id)}>{x.label}</button>
            ))}
          </div>
          <select className="pool-tier-select" value={tier} onChange={(e) => setTier(e.target.value)} aria-label={t('费率档位', 'Fee tier')}>
            {cfg.feeTiers.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </div>
      </div>
      {checking ? <p className="muted small" data-testid="pool-create-checking">{t('正在检查链上是否已有该流动池…', 'Checking the chain for an existing pool…')}</p> : null}
      {exists ? (
        <div className="warn-box pool-exists" data-testid="pool-create-exists">
          <b>{t('该流动池已存在', 'This liquidity pool already exists')}</b>
          {depositHref ? <a className="btn" href={depositHref} data-testid="pool-create-deposit">{t('去注资', 'Deposit')}</a> : null}
        </div>
      ) : null}
      {!exists && unverifiedSame.length ? (
        <div className="warn-box" data-testid="pool-create-unverified-similar">{t('已有未核实的同类池子，建议创建已核实版本', 'An unverified pool already exists for this pair and fee. Creating a verified pool is recommended.')}</div>
      ) : null}
      {others.length ? (
        <div className="pool-other-fees" data-testid="pool-create-other-fees">
          {others.map((item) => (
            <a key={item.fee} href={item.href}>{otherFeeHint(item, locale)}</a>
          ))}
        </div>
      ) : null}
      {prepared ? (
        <div className="pool-create-details" data-testid="pool-create-details">
          {actualFee ? <p data-testid="pool-create-actual-fee">{t(`实际建池费 ${actualFee} BTS`, `Actual pool creation fee: ${actualFee} BTS`)}</p> : null}
          {prepared.feeItems.length ? (
            <ul data-testid="pool-create-fee-items">
              {prepared.feeItems.map((item) => (
                <li key={`${item.label}-${item.amountBts}`}>{item.label} · {formatLpFeeBts(item.amountBts)} BTS</li>
              ))}
            </ul>
          ) : null}
          {prepared.detailRows.length ? (
            <ul data-testid="pool-create-detail-rows">
              {prepared.detailRows.map((row) => (
                <li key={`${row.label}-${row.value}`}>{row.label} · {row.value}</li>
              ))}
            </ul>
          ) : null}
          {!actualFee && !prepared.feeItems.length && !prepared.detailRows.length ? (
            <p className="muted small">{t('建池费按链上实际手续费收取', 'The pool creation fee is charged at the actual on-chain fee.')}</p>
          ) : null}
        </div>
      ) : (
        <p className="muted small" data-testid="pool-create-fee">
          {estimate
            ? t(`建池费约 ${estimate} BTS，按链上实际手续费收取`, `The pool creation fee is about ${estimate} BTS, charged at the actual on-chain fee.`)
            : t('建池费按链上实际手续费收取', 'The pool creation fee is charged at the actual on-chain fee.')}
        </p>
      )}
      {err && err !== t('该流动池已存在', 'This liquidity pool already exists') ? <div className="err-box small" data-testid="pool-create-error">{err}</div> : null}
      {exists && err ? <div className="err-box small" data-testid="pool-create-error">{err}</div> : null}
      {!w.account ? <ConnectButton big /> : (
        <button
          type="button"
          className="connect big"
          disabled={busy || checking || exists || w.signBlocked || !assetA || !assetB || !amountA || !amountB}
          onClick={() => void (prepared ? confirm() : prepare())}
          data-testid="pool-create-submit"
        >
          {busy
            ? (prepared ? t('请在钱包中确认…', 'Confirm in wallet…') : t('正在准备交易…', 'Preparing transaction…'))
            : (prepared ? t('确认创建', 'Confirm and create') : t('创建池子', 'Create pool'))}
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
