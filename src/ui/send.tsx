import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { AssetIcon, Avatar, Icon, PageHeader, TxSuccess } from './kit';
import { formatAmount } from '../lib/amount';
import { formatFiatFixed } from '../lib/prices';
import { assetToFiat, fiatToAssetDisplay, formatFiatInput, isInsufficient, tryParseAmount } from '../lib/send-amount';
import type { BalanceView, Contact, RecentRecipient, TransferPreview, WalletState } from '../lib/messages';
import type { Nav } from './nav';

type PriceMap = Record<string, { bts: number | null; CNY: number | null; USD: number | null }>;
type Step = 'asset' | 'to' | 'amount' | 'confirm' | 'success';
type FeeInfo = { maxDisplay: string; feeSameAsset: boolean; fee: string; feeAsset: string };

function unitPriceOf(assetId: string, prices: PriceMap | null, currency: string): number | null {
  const unit = prices?.[assetId];
  if (!unit || currency === 'none') return null;
  if (currency === 'BTS') return assetId === '1.3.0' ? null : unit.bts;
  if (currency === 'USD' || currency === 'CNY') return unit[currency];
  return null;
}

function fiatOfBalance(b: BalanceView, prices: PriceMap | null, currency: string): string | null {
  if (currency === 'none') return null;
  const amt = Number(b.amount) / 10 ** b.precision;
  if (!Number.isFinite(amt)) return null;
  if (currency === 'BTS') {
    if (b.asset_id === '1.3.0') return null;
    const per = prices?.[b.asset_id]?.bts;
    if (per == null) return null;
    return `≈ ${formatAmount(Math.round(amt * per * 1e5).toString(), 5)} BTS`;
  }
  if (currency !== 'USD' && currency !== 'CNY') return null;
  const per = prices?.[b.asset_id]?.[currency];
  if (per == null) return null;
  return formatFiatFixed(amt * per, currency);
}

function fiatOfAmount(assetAmount: string, precision: number, assetId: string, prices: PriceMap | null, currency: string): string | null {
  const per = unitPriceOf(assetId, prices, currency);
  if (per == null) return null;
  const v = assetToFiat(assetAmount, precision, per);
  if (v == null) return null;
  if (currency === 'BTS') return `≈ ${formatAmount(Math.round(v * 1e5).toString(), 5)} BTS`;
  if (currency === 'USD' || currency === 'CNY') return formatFiatFixed(v, currency);
  return null;
}

export function SendScreen({ state, nav, assetId: initialAsset }: { state: WalletState; nav: Nav; assetId?: string }) {
  const t = useT();
  const { lang, settings } = usePrefs();
  const explorer = useExplorer(state.network);
  const account = state.accounts.find((a) => a.id === state.selectedAccountId)!;
  const currency = settings?.preferences.currency ?? 'CNY';
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [prices, setPrices] = useState<PriceMap | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [recent, setRecent] = useState<RecentRecipient[]>([]);
  const [to, setTo] = useState('');
  const [assetId, setAssetId] = useState(initialAsset || '');
  const [amount, setAmount] = useState('');
  const [fiatInput, setFiatInput] = useState('');
  const [mode, setMode] = useState<'asset' | 'fiat'>('asset');
  const [memo, setMemo] = useState('');
  const [resolved, setResolved] = useState<{ name: string; id: string } | 'missing' | null>(null);
  const [feeInfo, setFeeInfo] = useState<FeeInfo | null>(null);
  const [assetQuery, setAssetQuery] = useState('');
  const [step, setStep] = useState<Step>(() => (initialAsset ? 'to' : 'asset'));
  const [preview, setPreview] = useState<TransferPreview | null>(null);
  const [txid, setTxid] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [ownerPw, setOwnerPw] = useState('');
  const load = useAsync();
  const submit = useAsync();

  const spendable = balances.filter((b) => {
    try { return BigInt(b.amount) > 0n; } catch { return b.amount !== '0'; }
  });
  const bal = spendable.find((b) => b.asset_id === assetId);
  const others = state.accounts.filter((a) => a.id !== account.id && a.network === state.network);
  const hasMemoKey = account.pubs.some((p) => p.role === 'memo');
  const price = unitPriceOf(assetId, prices, currency);
  const canToggle = price != null;

  useEffect(() => {
    void load.run(async () => setBalances(await send({ type: 'getBalances', accountId: account.id })));
    void send<Contact[]>({ type: 'listContacts' }).then(setContacts, () => {});
    void send<RecentRecipient[]>({ type: 'listRecentRecipients' }).then(setRecent, () => {});
  }, [account.id]);
  useEffect(() => {
    if (!spendable.length) return;
    if (assetId && spendable.some((b) => b.asset_id === assetId)) return;
    if (initialAsset && spendable.some((b) => b.asset_id === initialAsset)) setAssetId(initialAsset);
    else if (!assetId) setAssetId(spendable[0]!.asset_id);
  }, [balances, assetId, initialAsset]);
  useEffect(() => {
    if (!spendable.length || currency === 'none') { setPrices(null); return; }
    void send<{ assets: PriceMap }>({ type: 'getPrices', assetIds: spendable.map((b) => b.asset_id) }).then((r) => setPrices(r.assets), () => setPrices(null));
  }, [balances, currency, state.network]);
  useEffect(() => {
    const q = to.trim().toLowerCase();
    if (!q) { setResolved(null); return; }
    const h = setTimeout(() => {
      void send<{ name: string; id: string } | null>({ type: 'resolveAccount', name: q }).then((row) => {
        setResolved(row && row.name === q ? row : 'missing');
      }, () => setResolved('missing'));
    }, 250);
    return () => clearTimeout(h);
  }, [to]);
  useEffect(() => {
    if (!assetId) { setFeeInfo(null); return; }
    const h = setTimeout(() => {
      void send<FeeInfo>({ type: 'estimateTransferFee', from: account.id, to: to.trim() || undefined, assetId, memo: memo || undefined }).then(setFeeInfo, () => setFeeInfo(null));
    }, 250);
    return () => clearTimeout(h);
  }, [account.id, to, assetId, memo]);

  const pickAsset = (id: string) => {
    setAssetId(id);
    setAmount('');
    setFiatInput('');
    setMode('asset');
    setStep('to');
  };
  const pickRecipient = (name: string) => {
    setTo(name);
  };
  const fillMax = () => {
    const max = feeInfo?.maxDisplay || (bal ? formatAmount(bal.amount, bal.precision).replace(/,/g, '') : '');
    if (!max) return;
    setAmount(max);
    if (canToggle && price != null) {
      const v = assetToFiat(max, bal?.precision ?? 5, price);
      if (v != null) setFiatInput(formatFiatInput(v));
    }
    setMode('asset');
  };
  const onAssetAmount = (raw: string) => {
    const v = raw.replace(/,/g, '');
    if (v && !/^\d*\.?\d*$/.test(v)) return;
    setAmount(v);
    if (canToggle && price != null) {
      const f = assetToFiat(v, bal?.precision ?? 5, price);
      setFiatInput(f == null ? '' : formatFiatInput(f));
    }
  };
  const onFiatAmount = (raw: string) => {
    const v = raw.replace(/,/g, '');
    if (v && !/^\d*\.?\d*$/.test(v)) return;
    setFiatInput(v);
    if (price != null) {
      const a = fiatToAssetDisplay(v, bal?.precision ?? 5, price);
      setAmount(a ?? '');
    }
  };
  const toggleMode = () => {
    if (!canToggle) return;
    setMode((m) => (m === 'asset' ? 'fiat' : 'asset'));
  };
  const tooMuch = !!(bal && amount && feeInfo && isInsufficient(amount, bal.precision, feeInfo.maxDisplay));
  const amountOk = !!(bal && tryParseAmount(amount, bal.precision) && !tooMuch);
  const feeAssetBal = spendable.find((b) => b.asset_id === (feeInfo?.feeAsset ?? '1.3.0'));
  const feeUnpaid = !!(feeInfo && !feeInfo.feeSameAsset && BigInt(feeInfo.fee) > 0n && BigInt(feeAssetBal?.amount ?? '0') < BigInt(feeInfo.fee));
  const canContinueAmount = amountOk && !feeUnpaid && !submit.busy && !!feeInfo;

  const goConfirm = () => submit.run(async () => {
    const p = await send<TransferPreview>({ type: 'previewTransfer', from: account.id, to, assetId, amount, memo: memo || undefined });
    setPreview(p);
    setTyped('');
    setOwnerPw('');
    setStep('confirm');
  });
  const doSend = () => submit.run(async () => {
    const r = await send<{ txid: string }>({ type: 'executeTransfer', from: account.id, to, assetId, amount, memo: memo || undefined, ownerPassword: ownerPw || undefined, confirmName: typed || undefined });
    setTxid(r.txid);
    setStep('success');
  });
  const txUrl = txid ? explorer('tx', txid) : null;
  const q = assetQuery.trim().toUpperCase();
  const listed = spendable.filter((b) => !q || b.symbol.toUpperCase().includes(q) || b.asset_id.toUpperCase().includes(q));
  const recentShown = recent.filter((r) => r.name !== account.name && !others.some((a) => a.name === r.name));
  const contactsShown = contacts.filter((c) => c.name !== account.name && !others.some((a) => a.name === c.name) && !recentShown.some((r) => r.name === c.name));

  if (step === 'success' && txid) {
    return (
      <TxSuccess
        title={t('发送成功', 'Transfer submitted')}
        message={t('转账已提交。可以点击下面的链接,在区块浏览器查看交易。', 'Transfer submitted. Open the explorer to view this transaction.')}
        txid={txid}
        txUrl={txUrl}
        pendingLabel={t('处理中', 'Pending')}
        doneLabel={t('完成', 'Done')}
        onBack={nav.back}
        onDone={nav.back}
        pageTestId="send-success-page"
        cardTestId="send-success"
        txidTestId="send-txid"
        doneTestId="send-done"
      />
    );
  }

  if (step === 'confirm' && preview) {
    const sim = preview.simulation;
    const high = !!(sim.highRisk || preview.requiresOwner);
    const confirmName = preview.confirmName || account.name;
    const nameOk = typed.trim().toLowerCase() === confirmName.trim().toLowerCase();
    const acked = !high || (nameOk && (!preview.requiresOwner || !!ownerPw));
    const backToAmount = () => { setStep('amount'); setPreview(null); submit.setError(null); };
    const fiatLine = fiatOfAmount(formatAmount(preview.amount, preview.precision).replace(/,/g, ''), preview.precision, preview.assetId, prices, currency);
    return (
      <div className="screen send-flow" data-testid="send-confirm-page">
        <PageHeader title={t('确认', 'Confirm')} onBack={backToAmount} />
        <div className="screen-body send-body">
          {high && !acked ? (
            <div className="risk-wall" data-testid="risk-wall">
              <h1>{t('高风险操作', 'High-risk operation')}</h1>
              {preview.requiresOwner ? <p className="risk-type-hint" data-testid="owner-needed">{t('此交易需要 owner 私钥。owner 密钥单独加密存储,不会在普通解锁时解密。请输入账户名并重新输入钱包密码;签名后密钥会立即从内存清除。', 'This transaction needs the owner private key. Owner keys are stored in a separate encrypted blob and are not decrypted on a normal unlock. Type the account name and re-enter the wallet password; the key is wiped after signing.')}</p> : null}
              <ul className="risk-reasons">{(sim.highRiskReasons ?? []).map((r) => <li key={r.zh}>{lang === 'en' ? r.en : r.zh}</li>)}</ul>
              <p className="risk-type-hint">{t(`请输入账户名「${confirmName}」以确认你了解后果。`, `Type the account name “${confirmName}” to confirm you understand the consequences.`)}</p>
              <input className="risk-name" data-testid="ack" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={confirmName} />
              {preview.requiresOwner ? <input className="risk-name" type="password" data-testid="owner-pw" autoComplete="current-password" value={ownerPw} onChange={(e) => setOwnerPw(e.target.value)} placeholder={t('钱包密码', 'Wallet password')} /> : null}
              {preview.txError ? <div className="error" data-testid="tx-error">{preview.txError}</div> : null}
              <div className="row">
                <button type="button" onClick={backToAmount}>{t('取消', 'Cancel')}</button>
                <button type="button" className="primary" data-testid="send-confirm-go" disabled={submit.busy || !acked || !!preview.txError} onClick={() => void doSend()}>{submit.busy ? t('提交中…', 'Submitting…') : t('签名并广播', 'Sign and broadcast')}</button>
              </div>
            </div>
          ) : (
            <div className="send-confirm" data-testid="send-confirm">
              <div className="send-confirm-party">
                <div className="send-party" data-testid="send-confirm-from">
                  <Avatar name={account.name} size={40} />
                  <b>{account.label || account.name}</b>
                  <span className="muted small">{account.id}</span>
                </div>
                <Icon name="right" size={20} />
                <div className="send-party" data-testid="send-confirm-to">
                  <Avatar name={preview.to.name} size={40} />
                  <b>{preview.to.name}</b>
                  <span className="muted small">{preview.to.id}</span>
                </div>
              </div>
              <div className="send-confirm-amt" data-testid="send-confirm-amount">{formatAmount(preview.amount, preview.precision)} {preview.symbol}</div>
              {fiatLine ? <div className="fiat-total center-text">{fiatLine}</div> : null}
              {sim ? <div className="sim-preview" data-testid="sim-preview"><div className="sim-title">{t('余额变化预览', 'Balance-change preview')}</div><div className="sim-body">{lang === 'en' ? sim.summaryEn : sim.summaryZh}</div></div> : null}
              <dl className="kv-list">
                <dt>{t('网络手续费', 'Network fee')}</dt><dd data-testid="send-confirm-fee">{formatAmount(preview.fee, preview.feePrecision)} {preview.feeSymbol}</dd>
                {preview.memo ? <dt>{t('备注', 'Memo')}</dt> : null}
                {preview.memo ? <dd data-testid="send-confirm-memo">{preview.memo}</dd> : null}
              </dl>
              {sim.entireBalance ? <div className="note" data-testid="send-entire-note">{t('这将发送该资产的全部可用余额(已扣除同资产手续费,如适用)。', 'This sends the entire available balance of this asset (minus the fee when it is paid in the same asset).')}</div> : null}
              {preview.txError ? <div className="error" data-testid="tx-error">{preview.txError}</div> : null}
              <ErrorBox error={submit.error} />
            </div>
          )}
        </div>
        {!(high && !acked) ? (
          <div className="send-footer">
            <button type="button" data-testid="send-confirm-back" onClick={backToAmount}>{t('取消', 'Cancel')}</button>
            <button type="button" className="primary" data-testid="send-confirm-go" disabled={submit.busy || !!preview.txError} onClick={() => void doSend()}>{submit.busy ? t('提交中…', 'Submitting…') : t('确认', 'Confirm')}</button>
          </div>
        ) : null}
      </div>
    );
  }

  if (step === 'amount' && bal) {
    const avail = formatAmount(bal.amount, bal.precision);
    const inputVal = mode === 'fiat' ? fiatInput : amount;
    const onInput = mode === 'fiat' ? onFiatAmount : onAssetAmount;
    const secondary = mode === 'fiat'
      ? `${formatAmount((tryParseAmount(amount, bal.precision) ?? 0n).toString(), bal.precision)} ${bal.symbol}`
      : fiatOfAmount(amount || '0', bal.precision, bal.asset_id, prices, currency);
    const feeSym = feeInfo?.feeAsset === '1.3.0' || !feeInfo ? 'BTS' : (spendable.find((b) => b.asset_id === feeInfo.feeAsset)?.symbol ?? feeInfo.feeAsset);
    return (
      <div className="screen send-flow" data-testid="send-screen">
        <PageHeader title={t('发送', 'Send')} onBack={() => setStep('to')} />
        <div className="screen-body send-body send-amount-step" data-testid="send-amount-step">
          <div className="send-amount-hero">
            <AssetIcon symbol={bal.symbol} id={bal.asset_id} size={48} />
            <div className="send-amount-sym">{bal.symbol}</div>
            <div className="send-amount-row">
              {mode === 'fiat' && (currency === 'CNY' || currency === 'USD') ? <span className="send-amount-ccy">{currency === 'CNY' ? '¥' : '$'}</span> : null}
              <input className="send-amount-input" data-testid="send-amount" inputMode="decimal" placeholder="0" value={inputVal} onChange={(e) => onInput(e.target.value)} autoFocus />
            </div>
            {canToggle ? (
              <button type="button" className="send-amount-meta" data-testid="send-amount-toggle" onClick={toggleMode}>
                <span data-testid="send-amount-fiat">{secondary}</span>
                <Icon name="swap" size={14} />
              </button>
            ) : (secondary ? <div className="send-amount-meta" data-testid="send-amount-fiat">{secondary}</div> : null)}
            <div className="send-avail">
              <span data-testid="send-available">{t(`${avail} ${bal.symbol} 可用`, `${avail} ${bal.symbol} available`)}</span>
              <button type="button" className="link" data-testid="send-max" onClick={fillMax}>{t('最大', 'Max')}</button>
            </div>
          </div>
          <label className="field send-memo-field">
            <span className="field-label">{t('备注(可选,加密)', 'Memo (optional, encrypted)')}</span>
            <input data-testid="send-memo" value={memo} onChange={(e) => setMemo(e.target.value)} disabled={!hasMemoKey} placeholder={hasMemoKey ? t('附加给收款方的备注', 'A memo for the recipient') : t('钱包里没有 memo 私钥', 'No memo key in this wallet')} />
          </label>
          {tooMuch ? <div className="error" data-testid="send-amount-error">{feeInfo?.feeSameAsset ? t(`余额不足(已扣除手续费,最多可发送 ${feeInfo.maxDisplay} ${bal.symbol})`, `Insufficient balance (including the fee; max ${feeInfo.maxDisplay} ${bal.symbol})`) : t('余额不足', 'Insufficient balance')}</div> : null}
          {feeUnpaid ? <div className="error" data-testid="send-fee-error">{t(`手续费余额不足(需要 ${formatAmount(feeInfo!.fee, 5)} ${feeSym})`, `Insufficient balance to cover the ${formatAmount(feeInfo!.fee, 5)} ${feeSym} fee`)}</div> : null}
          <ErrorBox error={submit.error} />
        </div>
        <div className="send-footer">
          <button type="button" data-testid="send-cancel" onClick={nav.back}>{t('取消', 'Cancel')}</button>
          <button type="button" className="primary" data-testid="send-next" disabled={!canContinueAmount} onClick={() => void goConfirm()}>{submit.busy ? t('构建交易…', 'Building…') : t('继续', 'Continue')}</button>
        </div>
      </div>
    );
  }

  if (step === 'to') {
    const selected = bal || spendable.find((b) => b.asset_id === assetId);
    return (
      <div className="screen send-flow" data-testid="send-screen">
        <PageHeader title={t('发送', 'Send')} onBack={() => setStep('asset')} />
        <div className="screen-body send-body send-to-step" data-testid="send-to-step">
          {selected ? (
            <button type="button" className="send-chip-asset" data-testid="send-asset-chip" onClick={() => setStep('asset')}>
              <AssetIcon symbol={selected.symbol} id={selected.asset_id} size={32} />
              <span className="grow send-chip-meta"><b>{selected.symbol}</b><span className="muted small">{formatAmount(selected.amount, selected.precision)}{fiatOfBalance(selected, prices, currency) ? ` · ${fiatOfBalance(selected, prices, currency)}` : ''}</span></span>
              <Icon name="down" size={16} />
            </button>
          ) : null}
          <label className="field">
            <span className="field-label">{t('收款账户', 'To')}</span>
            <input className="send-to-input" data-testid="send-to" value={to} onChange={(e) => setTo(e.target.value)} placeholder={t('输入账户名', 'Enter an account name')} autoComplete="off" spellCheck={false} autoFocus />
            {resolved && resolved !== 'missing' ? (
              <div className="send-to-resolved ok" data-testid="send-to-resolved"><Avatar name={resolved.name} size={22} /> {resolved.name} · {resolved.id}</div>
            ) : null}
            {resolved === 'missing' && to.trim() ? <div className="error" data-testid="send-to-missing">{t('账户不存在', 'Account does not exist')}</div> : null}
          </label>
          {others.length ? (
            <div>
              <div className="send-section">{t('我的账户', 'Your accounts')}</div>
              <ul className="send-people" data-testid="send-your-accounts">
                {others.map((a) => (
                  <li key={a.id}>
                    <button type="button" data-testid="send-your-account" onClick={() => pickRecipient(a.name)}>
                      <Avatar name={a.name} size={32} />
                      <span className="grow left"><b>{a.label || a.name}</b><span className="muted small">{a.name} · {a.id}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {recentShown.length ? (
            <div>
              <div className="send-section">{t('最近', 'Recent')}</div>
              <ul className="send-people" data-testid="send-recent">
                {recentShown.map((r) => (
                  <li key={r.name}>
                    <button type="button" data-testid="send-recent-row" onClick={() => pickRecipient(r.name)}>
                      <Avatar name={r.name} size={32} />
                      <span className="grow left"><b>{r.name}</b><span className="muted small">{r.id}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {contactsShown.length ? (
            <div>
              <div className="send-section">{t('联系人', 'Contacts')}</div>
              <ul className="send-people" data-testid="send-contacts">
                {contactsShown.map((c) => (
                  <li key={c.name}>
                    <button type="button" data-testid="send-contact-row" onClick={() => pickRecipient(c.name)}>
                      <Avatar name={c.name} size={32} />
                      <span className="grow left"><b>{c.label || c.name}</b><span className="muted small">{c.name}</span></span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <div className="send-footer">
          <button type="button" onClick={nav.back}>{t('取消', 'Cancel')}</button>
          <button type="button" className="primary" data-testid="send-to-next" disabled={!assetId || resolved === null || resolved === 'missing'} onClick={() => setStep('amount')}>{t('继续', 'Continue')}</button>
        </div>
      </div>
    );
  }

  // The continue button above has a messy disabled expr — I'll fix after if needed.
  // Asset step
  return (
    <div className="screen send-flow" data-testid="send-screen">
      <PageHeader title={t('发送', 'Send')} onBack={nav.back} />
      <div className="send-search-wrap">
        <Icon name="search" size={16} />
        <input className="send-search" data-testid="send-asset-search" value={assetQuery} onChange={(e) => setAssetQuery(e.target.value)} placeholder={t('搜索要发送的资产', 'Search for an asset to send')} autoComplete="off" spellCheck={false} />
      </div>
      <div className="screen-body send-body send-asset-step" data-testid="send-asset-step">
        <ErrorBox error={load.error} />
        {balances.length > 0 && spendable.length === 0 ? <div className="empty" data-testid="send-no-asset">{t('没有可发送的余额', 'No spendable balance')}</div> : null}
        <ul className="send-asset-list" data-testid="send-asset">
          {listed.map((b) => (
            <li key={b.asset_id}>
              <button type="button" className="asset-row" data-testid="send-asset-row" data-asset={b.asset_id} data-symbol={b.symbol} onClick={() => pickAsset(b.asset_id)}>
                <AssetIcon symbol={b.symbol} id={b.asset_id} size={36} />
                <span className="asset-main"><b>{b.symbol}</b><span className="small muted">{b.asset_id}</span></span>
                <span className="amt">{formatAmount(b.amount, b.precision)}{fiatOfBalance(b, prices, currency) ? <span className="fiat-value" data-testid="fiat-value">{fiatOfBalance(b, prices, currency)}</span> : null}</span>
              </button>
            </li>
          ))}
        </ul>
        {listed.length === 0 && spendable.length > 0 ? <div className="muted small center-text">{t('没有匹配的资产', 'No matching assets')}</div> : null}
      </div>
    </div>
  );
}
