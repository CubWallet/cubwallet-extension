import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatAmount, parseAmount, plainAmount } from '../../../../src/lib/amount';
import { useLang, useT } from '../lib/i18n';
import { useMarket, wlById, type ChainAsset } from '../lib/data';
import { useWallet } from '../lib/wallet-ctx';
import {
  defaultCreateFeeTierId, fetchLpConfig, formatLpFeeBts, formatWithdrawalFeeInput, initialLpConfig, isHighWithdrawalFee, isLpError, lpUnavailableMessage,
  parseCreateWithdrawalFee, prepareLpCreate, resolveCreateFeeTierId, submitLpCreate, duplicatePoolPayload,
  DEFAULT_WITHDRAWAL_FEE_ON, LP_CHANGED_ZH, LP_DUPLICATE_SUBMIT_ZH, LP_EXPIRED_ZH, LP_PRICE_CHANGED_ZH,
  LP_SUBMIT_MAYBE_ZH, LP_WITHDRAWAL_UNSUPPORTED_EN, LP_WITHDRAWAL_UNSUPPORTED_ZH,
  type LpConfig, type LpPrepareResult,
} from '../lib/lp-api';
import { formatPoolFeePercent } from '../../../../src/lib/pool-create';
import { formatTradeError } from '../lib/errors';
import { hydratePools, loadPoolsForPair } from '../lib/pool-chain';
import { poolHref, rememberCreatedPool } from '../lib/pool-display';
import {
  otherFeeHint, otherFeeTiers, poolDepositHref, primaryPool,
  unverifiedPoolsForPairFee, verifiedPoolsForPairFee,
} from '../lib/pool-exist';
import type { PoolView } from '../lib/pool-display';
import { ConnectButton } from '../components/Header';
import { Icon, Skeleton, TokenIcon, Verified, useToast } from '../components/ui';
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

function markJustCreated(): void {
  try { sessionStorage.setItem('lp-just-created', '1'); } catch { /* ignore */ }
}

export function PoolCreate() {
  const t = useT();
  const { lang } = useLang();
  const m = useMarket();
  const w = useWallet();
  const toast = useToast();
  const boot = useMemo(() => initialLpConfig(), []);
  const [cfg, setCfg] = useState<LpConfig>(boot);
  const [cfgReady, setCfgReady] = useState(false);
  const [down, setDown] = useState(false);
  const [assetA, setAssetA] = useState<ChainAsset | null>(null);
  const [assetB, setAssetB] = useState<ChainAsset | null>(null);
  const [tier, setTier] = useState(() => defaultCreateFeeTierId(boot.feeTiers));
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [withdrawalOn, setWithdrawalOn] = useState(false);
  const [withdrawalText, setWithdrawalText] = useState(formatWithdrawalFeeInput(DEFAULT_WITHDRAWAL_FEE_ON));
  const [amountA, setAmountA] = useState('');
  const [amountB, setAmountB] = useState('');
  const [picker, setPicker] = useState<'A' | 'B' | null>(null);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'prepare' | 'sign' | 'submit'>('idle');
  const [err, setErr] = useState('');
  const [prepared, setPrepared] = useState<LpPrepareResult | null>(null);
  const [pairPools, setPairPools] = useState<PoolView[]>([]);
  const [checking, setChecking] = useState(false);
  const [prepareExists, setPrepareExists] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    let alive = true;
    void fetchLpConfig().then((c) => {
      if (!alive) return;
      setCfg(c);
      setCfgReady(true);
      setDown(false);
      setErr('');
      setTier((cur) => resolveCreateFeeTierId(c.feeTiers, cur));
    }, (e) => {
      if (!alive) return;
      setCfgReady(false);
      setDown(true);
      const msg = formatTradeError(e, t);
      setErr(/建池服务暂不可用|Pool creation is unavailable/i.test(msg) ? lpUnavailableMessage(t) : msg);
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    void m.loadAssets(['BTS', 'CNY']).then((list) => {
      setAssetA((cur) => cur ?? list.find((a) => a.symbol === 'BTS') ?? null);
      setAssetB((cur) => cur ?? list.find((a) => a.symbol === 'CNY') ?? null);
    });
  }, [m.loadAssets]);

  useEffect(() => { setPrepared(null); setPrepareExists(false); }, [assetA?.id, assetB?.id, tier, amountA, amountB, withdrawalOn, withdrawalText]);

  const selectedTier = cfg.feeTiers.find((x) => x.id === tier) ?? null;
  const withdrawalMax = cfg.withdrawalFeeMax ?? 10_000;
  const withdrawalSupported = !!cfg.withdrawalFeeSupported;
  const withdrawalFee = !withdrawalOn || !withdrawalSupported ? 0 : (parseCreateWithdrawalFee(withdrawalText, withdrawalMax) ?? -1);
  const withdrawalInvalid = withdrawalOn && withdrawalSupported && withdrawalFee < 0;
  const withdrawalHigh = withdrawalFee > 0 && isHighWithdrawalFee(withdrawalFee);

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
    if (!asset) return null;
    return cfg.prices[asset.symbol] ?? cfg.prices[asset.id] ?? (asset.symbol === 'BTS' && m.btsUsd ? m.btsUsd : null);
  };

  const fee = selectedTier?.takerFeePercent;
  const matchWithdrawal = withdrawalFee < 0 ? 0 : withdrawalFee;
  const verifiedSame = assetA && assetB && fee != null ? verifiedPoolsForPairFee(pairPools, assetA.id, assetB.id, fee, matchWithdrawal) : [];
  const unverifiedSame = assetA && assetB && fee != null ? unverifiedPoolsForPairFee(pairPools, assetA.id, assetB.id, fee, matchWithdrawal) : [];
  const existing = primaryPool(verifiedSame);
  const exists = !!existing || prepareExists;
  const others = assetA && assetB && fee != null ? otherFeeTiers(pairPools, assetA.id, assetB.id, fee, matchWithdrawal) : [];
  const depositHref = existing ? poolDepositHref(existing, verifiedSame) : null;

  const fail = (e: unknown) => {
    const raw = `${formatTradeError(e, t)} ${String((e as Error).message ?? '')}`;
    if ((isLpError(e) && e.kind === 'exists') || duplicatePoolPayload(e) || duplicatePoolPayload(raw) || /该流动池已存在|This liquidity pool already exists/.test(raw)) {
      setPrepareExists(true);
      setErr(t('该流动池已存在', 'This liquidity pool already exists'));
      return;
    }
    if (isLpError(e) && e.kind === 'submit_timeout') {
      setErr(t(LP_SUBMIT_MAYBE_ZH, 'The transaction may have been submitted. Check My positions later.'));
      m.refresh();
      void w.refresh();
      return;
    }
    if (isLpError(e) && e.kind === 'duplicate') {
      setErr(t(LP_DUPLICATE_SUBMIT_ZH, 'This transaction was already submitted. Check My positions later.'));
      m.refresh();
      void w.refresh();
      return;
    }
    if (isLpError(e) && e.kind !== 'unavailable') {
      setErr(t(e.message, e.en));
      return;
    }
    const msg = formatTradeError(e, t);
    setErr(/建池服务暂不可用|Pool creation is unavailable/i.test(msg + String((e as Error).message ?? '')) ? lpUnavailableMessage(t) : msg);
  };

  const requestPrepare = async () => {
    if (!w.account || !assetA || !assetB || !cfgReady) throw new Error(t('请先连接钱包并填写建池信息', 'Connect a wallet and fill in the pool details first'));
    if (assetA.id === assetB.id) throw new Error(t('请选择两种不同的资产', 'Choose two different assets'));
    if (withdrawalInvalid) throw new Error(t('撤资费须在 0.01% 到上限之间，最多两位小数', 'The withdrawal fee must be between 0.01% and the maximum, with at most two decimal places'));
    const rawA = parseAmount(amountA, assetA.precision);
    const rawB = parseAmount(amountB, assetB.precision);
    return prepareLpCreate({
      account: w.account.name,
      asset_a: assetA.id,
      asset_b: assetB.id,
      amount_a: rawA.toString(),
      amount_b: rawB.toString(),
      fee_tier: tier,
      withdrawal_fee: withdrawalFee < 0 ? 0 : withdrawalFee,
    });
  };

  const regenerate = async (message: string) => {
    setErr(message);
    setPhase('prepare');
    const next = await requestPrepare();
    setPrepared(next);
  };

  const prepare = async () => {
    if (!w.account || !assetA || !assetB || !cfgReady || down || exists || lock.current) return;
    lock.current = true;
    setErr('');
    setBusy(true);
    setPhase('prepare');
    setPrepared(null);
    try {
      const next = await requestPrepare();
      setPrepared(next);
    } catch (e) {
      fail(e);
    } finally {
      lock.current = false;
      setBusy(false);
      setPhase('idle');
    }
  };

  const confirm = async () => {
    if (!prepared || exists || lock.current) return;
    lock.current = true;
    setErr('');
    setBusy(true);
    setPhase('sign');
    try {
      const signed = await w.signActive(prepared.transaction);
      if (signed.broadcasted) throw new Error(t('钱包不应广播这笔建池交易', 'The wallet must not broadcast this pool transaction'));
      const tx = (signed.signed_transaction ?? signed.signed) as { signatures?: string[] } | undefined;
      const signatures = signed.addedSignatures?.length ? [...(tx?.signatures ?? signed.addedSignatures)] : (tx?.signatures ?? []);
      if (!signatures.length) throw new Error(t('钱包没有返回签名', 'The wallet did not return a signature'));
      setPhase('submit');
      const submitted = await submitLpCreate({ transaction: tx ?? prepared.transaction, signatures });
      toast({ kind: 'ok', text: t('流动池已创建。', 'Pool created.'), link: undefined });
      markJustCreated();
      rememberCreatedPool(submitted.pool);
      m.refresh();
      void w.refresh();
      if (assetA && assetB && selectedTier) {
        const wd = withdrawalFee < 0 ? 0 : withdrawalFee;
        location.hash = `${poolHref(assetA, assetB, selectedTier.takerFeePercent, 1, wd)}&created=1`;
      } else {
        location.hash = '#/pools/positions';
      }
    } catch (e) {
      if (isLpError(e) && (e.kind === 'changed' || e.kind === 'expired' || e.kind === 'reprepare')) {
        try {
          const message = e.kind === 'expired'
            ? t(LP_EXPIRED_ZH, 'The transaction expired. A new one was generated; please confirm again.')
            : e.kind === 'reprepare'
              ? t(LP_PRICE_CHANGED_ZH, 'The pool creation fee changed. A new transaction was generated; please confirm again.')
              : t(LP_CHANGED_ZH, 'Someone created a pool first. A new transaction was generated; please confirm again.');
          await regenerate(message);
        } catch (again) {
          fail(again);
        }
        return;
      }
      fail(e);
    } finally {
      lock.current = false;
      setBusy(false);
      setPhase('idle');
    }
  };

  const estimate = cfgReady && cfg.createFeeBts ? formatLpFeeBts(cfg.createFeeBts) : null;
  const summary = prepared?.summary ?? null;
  const actualFee = (summary?.createFeeBts ?? prepared?.feeBts) ? formatLpFeeBts((summary?.createFeeBts ?? prepared?.feeBts)!) : null;
  const locale = lang === 'en' ? 'en' : 'zh';
  const collapsedWithdrawal = !advancedOpen && withdrawalOn && withdrawalFee > 0
    ? formatPoolFeePercent(withdrawalFee)
    : null;
  const submitLabel = !cfgReady && !down
    ? t('正在加载…', 'Loading…')
    : down
      ? lpUnavailableMessage(t)
      : busy
        ? (phase === 'submit' ? t('正在提交交易…', 'Submitting transaction…')
          : phase === 'sign' ? t('请在钱包中确认…', 'Confirm in wallet…')
            : t('正在生成交易…', 'Generating transaction…'))
        : (prepared ? t('确认创建', 'Confirm and create') : t('创建池子', 'Create pool'));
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
        <div className="pool-advanced" data-testid="pool-create-advanced-wrap">
          <button
            type="button"
            className="pool-advanced-toggle"
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((v) => !v)}
            data-testid="pool-create-advanced"
          >
            <Icon name="down" size={14} className={advancedOpen ? 'pool-advanced-arrow open' : 'pool-advanced-arrow'} />
            <span>{t('高级设置', 'Advanced settings')}</span>
            {collapsedWithdrawal ? <span className="pool-wd-tag" data-testid="pool-create-withdrawal-collapsed">{t(`撤资费 ${collapsedWithdrawal}`, `Withdrawal fee ${collapsedWithdrawal}`)}</span> : null}
          </button>
          {advancedOpen ? (
            <div className="pool-withdraw-fee" data-testid="pool-create-withdrawal">
              <div className="pool-withdraw-head">
                <span>{t('撤资费', 'Withdrawal fee')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={withdrawalOn && withdrawalSupported}
                  className={`pool-toggle${withdrawalOn && withdrawalSupported ? ' on' : ''}`}
                  disabled={!withdrawalSupported}
                  onClick={() => {
                    setWithdrawalOn((on) => {
                      const next = !on;
                      if (next && !parseCreateWithdrawalFee(withdrawalText, withdrawalMax)) {
                        const fallback = Math.min(DEFAULT_WITHDRAWAL_FEE_ON, withdrawalMax);
                        setWithdrawalText(formatWithdrawalFeeInput(fallback > 0 ? fallback : 1));
                      }
                      return next;
                    });
                  }}
                  data-testid="pool-create-withdrawal-switch"
                />
              </div>
              {!withdrawalSupported ? (
                <p className="muted small" data-testid="pool-create-withdrawal-unsupported">{t(LP_WITHDRAWAL_UNSUPPORTED_ZH, LP_WITHDRAWAL_UNSUPPORTED_EN)}</p>
              ) : null}
              {withdrawalOn && withdrawalSupported ? (
                <>
                  <label className="pool-withdraw-input">
                    <input
                      inputMode="decimal"
                      value={withdrawalText}
                      onChange={(e) => setWithdrawalText(e.target.value.replace(/[^\d.]/g, ''))}
                      aria-label={t('撤资费百分比', 'Withdrawal fee percent')}
                      data-testid="pool-create-withdrawal-input"
                    />
                    <span>%</span>
                  </label>
                  <div className="pool-tier-row" data-testid="pool-create-withdrawal-shortcuts">
                    {cfg.withdrawalFeeTiers.map((x) => (
                      <button
                        key={x.id}
                        type="button"
                        className={withdrawalFee === x.withdrawalFeePercent ? 'on' : ''}
                        onClick={() => setWithdrawalText(formatWithdrawalFeeInput(x.withdrawalFeePercent))}
                      >
                        {x.label}
                      </button>
                    ))}
                  </div>
                  <p className="muted small" data-testid="pool-create-withdrawal-hint">
                    {t(
                      '撤资费会在每次撤资时按比例扣除，留在池子里归其他份额持有人。建池后永远不能修改。',
                      'The withdrawal fee is deducted proportionally on every withdrawal and stays in the pool for the other share holders. It cannot be changed after the pool is created.',
                    )}
                  </p>
                  {withdrawalInvalid ? (
                    <div className="err-box small" data-testid="pool-create-withdrawal-invalid">
                      {t(
                        `请输入 0.01%–${formatPoolFeePercent(withdrawalMax)}，最多两位小数`,
                        `Enter 0.01%–${formatPoolFeePercent(withdrawalMax)}, with at most two decimal places`,
                      )}
                    </div>
                  ) : null}
                  {withdrawalHigh ? (
                    <div className="warn-box pool-withdraw-high" data-testid="pool-create-withdrawal-high">
                      {t(
                        `撤资费 ${formatPoolFeePercent(withdrawalFee)} 较高，每次撤资都会按这个比例扣除，请确认后再创建。`,
                        `The withdrawal fee of ${formatPoolFeePercent(withdrawalFee)} is high. Every withdrawal deducts this percentage. Confirm before creating the pool.`,
                      )}
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          ) : null}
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
            <a key={`${item.fee}-${item.label}`} href={item.href}>{otherFeeHint(item, locale)}</a>
          ))}
        </div>
      ) : null}
      {busy && phase === 'prepare' ? <p className="muted small" data-testid="pool-create-preparing">{t('正在生成交易…', 'Generating transaction…')}</p> : null}
      {prepared && summary ? (
        <div className="pool-create-details" data-testid="pool-create-details">
          <dl className="kv small pool-create-summary" data-testid="pool-create-summary">
            {summary.accountName ? <><dt>{t('建池账户', 'Account')}</dt><dd data-testid="pool-create-account">{summary.accountName}</dd></> : null}
            {summary.amountAText ? <><dt>{t('注入资产 A', 'Asset A amount')}</dt><dd>{summary.amountAText}</dd></> : null}
            {summary.amountBText ? <><dt>{t('注入资产 B', 'Asset B amount')}</dt><dd>{summary.amountBText}</dd></> : null}
            {summary.initialPriceText ? <><dt>{t('初始价格', 'Initial price')}</dt><dd data-testid="pool-create-price">{summary.initialPriceText}</dd></> : null}
            {summary.feeTierLabel ? <><dt>{t('费率档位', 'Fee tier')}</dt><dd>{summary.feeTierLabel}</dd></> : null}
            <><dt>{t('撤资费', 'Withdrawal fee')}</dt><dd>{summary.withdrawalFeeText}</dd></>
            {actualFee ? <><dt>{t('建池费', 'Creation fee')}</dt><dd data-testid="pool-create-actual-fee">{actualFee} BTS</dd></> : null}
            {summary.transferFeeBts ? <><dt>{t('转账手续费', 'Transfer fee')}</dt><dd>{formatLpFeeBts(summary.transferFeeBts)} BTS</dd></> : null}
            {summary.totalPayBts ? <><dt>{t('需准备 BTS 合计', 'BTS to prepare')}</dt><dd data-testid="pool-create-total">{formatLpFeeBts(summary.totalPayBts)} BTS</dd></> : null}
            {summary.shareAmountText ? <><dt>{t('将获得', 'You will receive')}</dt><dd data-testid="pool-create-shares">{summary.shareAmountText} {t('流动池份额', 'pool shares')}</dd></> : null}
            {summary.lockedSharesText ? <><dt>{t('永久锁定', 'Permanently locked')}</dt><dd data-testid="pool-create-locked">{summary.lockedSharesText} {t('流动池份额', 'pool shares')}</dd></> : null}
          </dl>
          {summary.lockedSharesText ? (
            <p className="muted small" data-testid="pool-create-locked-note">
              {t('为防止流动池被撤空，少量份额会永久锁定在空账户', 'A small amount of shares is permanently locked in the null account so the pool cannot be emptied.')}
            </p>
          ) : null}
          {summary.feeItems.length ? (
            <details className="pool-create-fee-breakdown" data-testid="pool-create-fee-items">
              <summary>{t('建池费明细', 'Creation fee breakdown')}</summary>
              <ul>
                {summary.feeItems.map((item) => (
                  <li key={`${item.label}-${item.amountBts}`}>{item.label} · {formatLpFeeBts(item.amountBts)} BTS</li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : (
        !cfgReady && !down ? (
          <p className="muted small pool-create-fee-skel" data-testid="pool-create-fee-loading">
            <Skeleton w={168} h={12} />
          </p>
        ) : (
          <p className="muted small" data-testid="pool-create-fee">
            {estimate
              ? t(`建池费约 ${estimate} BTS，按链上实际手续费收取`, `The pool creation fee is about ${estimate} BTS, charged at the actual on-chain fee.`)
              : t('建池费按链上实际手续费收取', 'The pool creation fee is charged at the actual on-chain fee.')}
          </p>
        )
      )}
      {down ? <div className="err-box small" data-testid="pool-create-unavailable">{err || lpUnavailableMessage(t)}</div> : null}
      {err && !down && err !== t('该流动池已存在', 'This liquidity pool already exists') ? <div className="err-box small" data-testid="pool-create-error">{err}</div> : null}
      {exists && err && !down ? <div className="err-box small" data-testid="pool-create-error">{err}</div> : null}
      {isMaybeSubmitted(err) ? <p className="muted small"><a href="#/pools/positions">{t('去我的仓位查看', 'Open My positions')}</a></p> : null}
      {!w.account ? <ConnectButton big /> : (
        <button
          type="button"
          className="connect big"
          disabled={busy || !cfgReady || down || exists || withdrawalInvalid || w.signBlocked || !assetA || !assetB || !amountA || !amountB}
          onClick={() => void (prepared ? confirm() : prepare())}
          data-testid="pool-create-submit"
        >
          {submitLabel}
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

function isMaybeSubmitted(err: string): boolean {
  return err.includes('交易可能已提交') || err.includes('may have been submitted')
    || err.includes('这笔交易已经提交') || err.includes('already submitted');
}
