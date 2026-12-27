import React, { useEffect, useRef, useState } from 'react';
import { send, useAsync, useTxRecord, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { useWhitelist } from './whitelist-store';
import { AssetIcon, Avatar, Icon, PageHeader, TxSuccess, VerifiedBadge } from './kit';
import { AuthNote, txErrorAside } from './confirm-card';
import { ChangePreview } from './change-preview';
import { assessRiskAck, confirmedOwnerSubmit } from '../lib/risk-ack';
import { OwnerPasswordFields, useOwnerPassword } from './risk-password';
import { formatAmount } from '../lib/amount';
import { localizeError } from '../lib/error-en';
import { formatFiatFixed } from '../lib/prices';
import { assetToFiat, isInsufficient, tryParseAmount } from '../lib/send-amount';
import { acceptAccountLookup, normalizeAccountQuery } from '../lib/account-lookup';
import { clearSendDraft, readSendDraft, writeSendDraft } from '../lib/send-draft';
import type { BalanceView, Contact, RecentRecipient, TransferPreview, WalletState } from '../lib/messages';
import type { Nav } from './nav';
import { headerPrimaryName } from './product-copy';

type PriceMap = Record<string, { bts: number | null; CNY: number | null; USD: number | null }>;
type Step = 'form' | 'confirm' | 'success';
type FeeInfo = { maxDisplay: string; feeSameAsset: boolean; fee: string; feeAsset: string; feePrecision?: number };
type ResolvedTo = { name: string; id: string } | 'missing' | 'error' | null;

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
  const [memo, setMemo] = useState('');
  const [resolved, setResolved] = useState<ResolvedTo>(null);
  const [lookupTick, setLookupTick] = useState(0);
  const [feeInfo, setFeeInfo] = useState<FeeInfo | null>(null);
  const [assetQuery, setAssetQuery] = useState('');
  const [picking, setPicking] = useState(false);
  const [step, setStep] = useState<Step>('form');
  const [preview, setPreview] = useState<TransferPreview | null>(null);
  const [txid, setTxid] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [draftReady, setDraftReady] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const pw = useOwnerPassword();
  const load = useAsync();
  const submit = useAsync();
  const lookupGen = useRef(0);
  const whitelist = useWhitelist(state.network);
  const wlIds = new Set((whitelist?.assets ?? []).map((a) => a.id));
  const txRecord = useTxRecord(txid);

  const spendable = balances.filter((b) => {
    try { return BigInt(b.amount) > 0n; } catch { return b.amount !== '0'; }
  });
  const bal = spendable.find((b) => b.asset_id === assetId);
  const others = state.accounts.filter((a) => a.id !== account.id && a.network === state.network);
  const hasMemoKey = account.pubs.some((p) => p.role === 'memo');

  useEffect(() => {
    void load.run(async () => setBalances(await send({ type: 'getBalances', accountId: account.id })));
    void send<Contact[]>({ type: 'listContacts' }).then(setContacts, () => {});
    void send<RecentRecipient[]>({ type: 'listRecentRecipients' }).then(setRecent, () => {});
  }, [account.id]);
  useEffect(() => {
    let stop = false;
    setDraftReady(false);
    setDraftRestored(false);
    void readSendDraft(account.id).then((draft) => {
      if (stop) return;
      if (draft) {
        setTo(draft.to);
        if (draft.assetId) setAssetId(draft.assetId);
        setAmount(draft.amount);
        setMemo(draft.memo);
        setDraftRestored(true);
      }
      setDraftReady(true);
    });
    return () => { stop = true; };
  }, [account.id]);
  useEffect(() => {
    if (!draftReady) return;
    void writeSendDraft(account.id, { to, assetId, amount, memo });
  }, [account.id, to, assetId, amount, memo, draftReady]);
  useEffect(() => {
    if (!spendable.length) return;
    if (assetId && spendable.some((b) => b.asset_id === assetId)) return;
    if (initialAsset && spendable.some((b) => b.asset_id === initialAsset)) setAssetId(initialAsset);
    else setAssetId(spendable[0]!.asset_id);
  }, [balances, assetId, initialAsset]);
  useEffect(() => {
    if (!spendable.length || currency === 'none') { setPrices(null); return; }
    void send<{ assets: PriceMap }>({ type: 'getPrices', assetIds: spendable.map((b) => b.asset_id) }).then((r) => setPrices(r.assets), () => setPrices(null));
  }, [balances, currency, state.network]);
  useEffect(() => {
    const q = normalizeAccountQuery(to);
    const gen = ++lookupGen.current;
    if (!q) { setResolved(null); return; }
    const h = setTimeout(() => {
      void send<{ name: string; id: string } | null>({ type: 'resolveAccount', name: q }).then((row) => {
        const next = acceptAccountLookup(to, q, gen, lookupGen.current, row);
        if (next !== 'stale') setResolved(next);
      }, () => {
        if (gen !== lookupGen.current) return;
        if (normalizeAccountQuery(to) !== q) return;
        setResolved('error');
      });
    }, 250);
    return () => { lookupGen.current += 1; clearTimeout(h); };
  }, [to, lookupTick]);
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
    setAssetQuery('');
    setPicking(false);
  };
  const fillMax = () => {
    const max = feeInfo?.maxDisplay || (bal ? formatAmount(bal.amount, bal.precision).replace(/,/g, '') : '');
    if (max) setAmount(max);
  };
  const onAssetAmount = (raw: string) => {
    const v = raw.replace(/,/g, '');
    if (v && !/^\d*\.?\d*$/.test(v)) return;
    setAmount(v);
  };
  const tooMuch = !!(bal && amount && feeInfo && isInsufficient(amount, bal.precision, feeInfo.maxDisplay));
  const amountOk = !!(bal && tryParseAmount(amount, bal.precision) && !tooMuch);
  const feeAssetBal = spendable.find((b) => b.asset_id === (feeInfo?.feeAsset ?? '1.3.0'));
  const feeUnpaid = !!(feeInfo && !feeInfo.feeSameAsset && BigInt(feeInfo.fee) > 0n && BigInt(feeAssetBal?.amount ?? '0') < BigInt(feeInfo.fee));
  const recipientOk = resolved !== null && resolved !== 'missing' && resolved !== 'error';
  const canContinue = amountOk && !feeUnpaid && !submit.busy && !!feeInfo && recipientOk;
  const resolvedAccount = resolved && resolved !== 'missing' && resolved !== 'error' ? resolved : null;
  const ownHit = resolvedAccount ? others.find((a) => a.id === resolvedAccount.id || a.name === resolvedAccount.name) : undefined;
  const sendingToSelf = !!(resolvedAccount && (resolvedAccount.id === account.id || resolvedAccount.name === account.name));

  const expectedName = preview ? (preview.confirmName || account.name) : account.name;
  const gate = assessRiskAck({
    high: !!(preview && (preview.simulation.highRisk || preview.simulation.risk === 'high' || preview.requiresOwner)),
    requiresOwner: !!preview?.requiresOwner,
    typedName: typed,
    expectedName,
    password: pw.password,
    verifiedPassword: pw.verifiedPassword,
    rejectedPassword: pw.rejectedPassword,
    failure: pw.failure,
    txError: preview?.txError,
    busy: submit.busy || pw.checking,
  });
  const goConfirm = () => submit.run(async () => {
    const p = await send<TransferPreview>({ type: 'previewTransfer', from: account.id, to, assetId, amount, memo: memo || undefined });
    setPreview(p);
    setTyped('');
    pw.reset();
    setStep('confirm');
  });
  const doSend = () => {
    const payload = confirmedOwnerSubmit(gate, !!preview?.requiresOwner);
    if (!preview || !payload) return;
    void submit.run(async () => {
      const r = await send<{ txid: string }>({ type: 'executeTransfer', from: account.id, to, assetId, amount, memo: memo || undefined, ownerPassword: payload.ownerPassword, confirmName: payload.confirmName });
      await clearSendDraft(account.id);
      setDraftRestored(false);
      setTxid(r.txid);
      setStep('success');
    });
  };
  const cancelSend = () => {
    void clearSendDraft(account.id);
    nav.back();
  };
  const backToForm = () => { setStep('form'); setPreview(null); setTyped(''); pw.reset(); submit.setError(null); };
  const txUrl = txid ? explorer('tx', txid) : null;
  const q = assetQuery.trim().toUpperCase();
  const listed = spendable.filter((b) => !q || b.symbol.toUpperCase().includes(q) || b.asset_id.toUpperCase().includes(q));
  const recentShown = recent.filter((r) => r.name !== account.name && !others.some((a) => a.name === r.name));
  const contactsShown = contacts.filter((c) => c.name !== account.name && !others.some((a) => a.name === c.name) && !recentShown.some((r) => r.name === c.name));
  const showPeople = !to.trim();
  const feePrecision = feeInfo?.feePrecision ?? (feeInfo?.feeAsset === '1.3.0' || !feeInfo ? 5 : (spendable.find((b) => b.asset_id === feeInfo.feeAsset)?.precision ?? 5));
  const feeSym = feeInfo?.feeAsset === '1.3.0' || !feeInfo ? 'BTS' : (spendable.find((b) => b.asset_id === feeInfo.feeAsset)?.symbol ?? feeInfo.feeAsset);

  if (step === 'success' && txid) {
    const failReason = txRecord.status === 'failed' && txRecord.error ? localizeError(txRecord.error, lang) : null;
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
        status={txRecord.status}
        confirmedLabel={t('已上链', 'Confirmed')}
        failedLabel={t('失败', 'Failed')}
        error={failReason}
        pageTestId="send-success-page"
        cardTestId="send-success"
        txidTestId="send-txid"
        doneTestId="send-done"
      />
    );
  }

  if (step === 'confirm' && preview) {
    const sim = preview.simulation;
    const fiatLine = fiatOfAmount(formatAmount(preview.amount, preview.precision).replace(/,/g, ''), preview.precision, preview.assetId, prices, currency);
    const aside = txErrorAside(preview.txError, preview.authNote);
    return (
      <div className="screen send-flow" data-testid="send-confirm-page">
        <PageHeader title={t('确认', 'Confirm')} onBack={backToForm} />
        <div className="screen-body send-body">
          {gate.showWall ? (
            <div className="risk-wall" data-testid="risk-wall">
              <h1>{t('高风险操作', 'High-risk operation')}</h1>
              <ChangePreview preview={sim.preview ?? null} lang={lang} />
              {preview.requiresOwner ? <p className="risk-type-hint" data-testid="owner-needed">{t('此交易需要 owner 私钥。owner 密钥单独加密存储,不会在普通解锁时解密。请输入账户名并重新输入钱包密码;签名后密钥会立即从内存清除。', 'This transaction needs the owner private key. Owner keys are stored in a separate encrypted blob and are not decrypted on a normal unlock. Type the account name and re-enter the wallet password; the key is wiped after signing.')}</p> : null}
              <ul className="risk-reasons">{(sim.highRiskReasons ?? []).map((r) => <li key={r.zh}>{lang === 'en' ? r.en : r.zh}</li>)}</ul>
              <p className="risk-type-hint">{t(`请输入账户名「${expectedName}」以确认你了解后果。`, `Type the account name “${expectedName}” to confirm you understand the consequences.`)}</p>
              <input className="risk-name" data-testid="ack" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={expectedName} />
              {preview.requiresOwner ? (
                <OwnerPasswordFields
                  password={pw.password}
                  onChange={pw.setPassword}
                  onVerify={() => void pw.verify()}
                  error={gate.passwordError}
                  busy={pw.checking}
                  canVerify={gate.nameOk && pw.password.length > 0 && !gate.passwordVerified}
                  verified={gate.passwordVerified}
                />
              ) : null}
              <AuthNote note={preview.authNote} txError={preview.txError} />
              {aside ? <div className="error" data-testid="tx-error">{localizeError(aside, lang)}</div> : null}
            </div>
          ) : (
            <div className="send-confirm" data-testid="send-confirm">
              <ChangePreview preview={sim.preview ?? null} lang={lang} />
              <div className="confirm-headline" data-testid="headline">{t(`转账 ${formatAmount(preview.amount, preview.precision)} ${preview.symbol} 给 ${preview.to.name}`, `Send ${formatAmount(preview.amount, preview.precision)} ${preview.symbol} to ${preview.to.name}`)}</div>
              <div className="send-confirm-party">
                <div className="send-party" data-testid="send-confirm-from">
                  <Avatar name={account.name} size={40} />
                  <b>{headerPrimaryName(account)}</b>
                  <span className="muted small" data-testid="send-from-name">{account.name}</span>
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
              <dl className="kv-list">
                <dt>{t('网络手续费', 'Network fee')}</dt><dd data-testid="send-confirm-fee">{formatAmount(preview.fee, preview.feePrecision)} {preview.feeSymbol}</dd>
                {preview.memo ? <dt>{t('备注', 'Memo')}</dt> : null}
                {preview.memo ? <dd data-testid="send-confirm-memo">{preview.memo}</dd> : null}
              </dl>
              {sim.entireBalance ? <div className="note" data-testid="send-entire-note">{t('这将发送该资产的全部可用余额(已扣除同资产手续费,如适用)。', 'This sends the entire available balance of this asset (minus the fee when it is paid in the same asset).')}</div> : null}
              <AuthNote note={preview.authNote} txError={preview.txError} />
              {aside ? <div className="error" data-testid="tx-error">{localizeError(aside, lang)}</div> : null}
              <ErrorBox error={submit.error} />
            </div>
          )}
        </div>
        <div className="send-footer">
          <button type="button" data-testid="send-confirm-back" onClick={backToForm}>{t('取消', 'Cancel')}</button>
          <button type="button" className="primary" data-testid="send-confirm-go" disabled={!gate.approveEnabled} onClick={() => void doSend()}>{submit.busy ? t('提交中…', 'Submitting…') : (gate.showWall ? t('签名并广播', 'Sign and broadcast') : t('确认', 'Confirm'))}</button>
        </div>
      </div>
    );
  }

  if (picking) {
    return (
      <div className="screen send-flow" data-testid="send-screen">
        <PageHeader title={t('选择资产', 'Select asset')} onBack={() => { setPicking(false); setAssetQuery(''); }} />
        <div className="send-search-wrap">
          <Icon name="search" size={16} />
          <input className="send-search" data-testid="send-asset-search" value={assetQuery} onChange={(e) => setAssetQuery(e.target.value)} placeholder={t('搜索要发送的资产', 'Search for an asset to send')} autoComplete="off" spellCheck={false} autoFocus />
        </div>
        <div className="screen-body send-body send-asset-step" data-testid="send-asset-step">
          {balances.length > 0 && spendable.length === 0 ? <div className="empty" data-testid="send-no-asset">{t('没有可发送的余额', 'No spendable balance')}</div> : null}
          <ul className="send-asset-list">
            {listed.map((b) => (
              <li key={b.asset_id}>
                <button type="button" className="asset-row" data-testid="send-asset-row" data-asset={b.asset_id} data-symbol={b.symbol} onClick={() => pickAsset(b.asset_id)}>
                  <AssetIcon symbol={b.symbol} id={b.asset_id} size={36} />
                  <span className="asset-main"><span className="asset-sym-line"><b>{b.symbol}</b>{wlIds.has(b.asset_id) ? <VerifiedBadge title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}</span></span>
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

  const fiatLine = bal ? fiatOfAmount(amount || '0', bal.precision, bal.asset_id, prices, currency) : null;
  const avail = bal ? formatAmount(bal.amount, bal.precision) : '—';

  return (
    <div className="screen send-flow" data-testid="send-screen">
      <PageHeader title={t('发送', 'Send')} onBack={nav.back} />
      <div className="screen-body send-body send-form-step" data-testid="send-form">
        {draftRestored ? <div className="note small" data-testid="send-draft-restored">{t('已恢复未完成的转账', 'Restored an unfinished transfer')}</div> : null}
        <label className="field">
          <span className="field-label">{t('收款账户', 'To')}</span>
          <input className="send-to-input" data-testid="send-to" value={to} onChange={(e) => setTo(e.target.value)} placeholder={t('输入账户名或编号', 'Enter an account name or id')} autoComplete="off" spellCheck={false} autoFocus />
          {resolvedAccount ? (
            <div className="send-to-resolved ok" data-testid="send-to-resolved"><Avatar name={resolvedAccount.name} size={22} /> {resolvedAccount.name}</div>
          ) : null}
          {resolved === 'missing' && to.trim() ? <div className="error" data-testid="send-to-missing">{t('账户不存在', 'Account does not exist')}</div> : null}
          {resolved === 'error' && to.trim() ? (
            <div className="error send-to-retry" data-testid="send-to-lookup-error">
              <span>{t('暂时无法校验收款账户，请检查节点', 'Could not verify the recipient. Check the node.')}</span>
              <button type="button" className="small-btn" data-testid="send-to-retry" onClick={() => setLookupTick((n) => n + 1)}>{t('重试', 'Retry')}</button>
            </div>
          ) : null}
          {sendingToSelf ? <div className="warn" data-testid="send-to-self">{t('收款账户就是当前账户', 'The recipient is the current account')}</div> : null}
          {!sendingToSelf && ownHit ? <div className="note small" data-testid="send-to-own">{t(`这是你的账户：${ownHit.label || ownHit.name}`, `This is your account: ${ownHit.label || ownHit.name}`)}</div> : null}
        </label>
        {showPeople && others.length ? (
          <div>
            <div className="send-section">{t('我的账户', 'Your accounts')}</div>
            <ul className="send-people" data-testid="send-your-accounts">
              {others.map((a) => (
                <li key={a.id}>
                  <button type="button" data-testid="send-your-account" onClick={() => setTo(a.name)}>
                    <Avatar name={a.name} size={32} />
                    <span className="grow left send-chip-meta"><b>{a.label || a.name}</b><span className="muted small">{a.name}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {showPeople && recentShown.length ? (
          <div>
            <div className="send-section">{t('最近', 'Recent')}</div>
            <ul className="send-people" data-testid="send-recent">
              {recentShown.map((r) => (
                <li key={r.name}>
                  <button type="button" data-testid="send-recent-row" onClick={() => setTo(r.name)}>
                    <Avatar name={r.name} size={32} />
                    <span className="grow left send-chip-meta"><b>{r.name}</b></span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {showPeople && contactsShown.length ? (
          <div>
            <div className="send-section">{t('联系人', 'Contacts')}</div>
            <ul className="send-people" data-testid="send-contacts">
              {contactsShown.map((c) => (
                <li key={c.name}>
                  <button type="button" data-testid="send-contact-row" onClick={() => setTo(c.name)}>
                    <Avatar name={c.name} size={32} />
                    <span className="grow left send-chip-meta"><b>{c.label || c.name}</b><span className="muted small">{c.name}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <label className="field">
          <span className="field-label">{t('金额', 'Amount')}</span>
          <div className="send-amt-box">
            <input className="send-amt-input" data-testid="send-amount" inputMode="decimal" placeholder="0" value={amount} onChange={(e) => onAssetAmount(e.target.value)} />
            <button type="button" className="send-asset-btn" data-testid="send-asset" onClick={() => setPicking(true)} disabled={!spendable.length}>
              {bal ? <AssetIcon symbol={bal.symbol} id={bal.asset_id} size={22} /> : null}
              <span className="asset-sym-line">{bal?.symbol ?? t('选择', 'Select')}{bal && wlIds.has(bal.asset_id) ? <VerifiedBadge title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}</span>
              <Icon name="down" size={14} />
            </button>
          </div>
          <div className="send-amt-meta">
            <span data-testid="send-amount-fiat">{fiatLine ?? ''}</span>
            <span>
              <span data-testid="send-available">{bal ? t(`${avail} ${bal.symbol} 可用`, `${avail} ${bal.symbol} available`) : t('没有可发送的余额', 'No spendable balance')}</span>
              {bal ? <button type="button" className="link" data-testid="send-max" onClick={fillMax}>{t('最大', 'Max')}</button> : null}
            </span>
          </div>
          {feeInfo ? <div className="small muted" data-testid="send-fee-estimate">{t(`预估手续费 ${formatAmount(feeInfo.fee, feePrecision)} ${feeSym}`, `Estimated fee ${formatAmount(feeInfo.fee, feePrecision)} ${feeSym}`)}</div> : null}
        </label>
        {balances.length > 0 && spendable.length === 0 ? <div className="hint" data-testid="send-no-asset">{t('没有可发送的余额', 'No spendable balance')}</div> : null}

        <label className="field">
          <span className="field-label">{t('备注（可选）', 'Memo (optional)')}</span>
          <input data-testid="send-memo" value={memo} onChange={(e) => setMemo(e.target.value)} disabled={!hasMemoKey} placeholder={hasMemoKey ? t('附加给收款方的加密备注', 'Encrypted memo for the recipient') : t('钱包里没有 memo 私钥', 'No memo key in this wallet')} />
        </label>
        {tooMuch ? <div className="error" data-testid="send-amount-error">{feeInfo?.feeSameAsset ? t(`余额不足(已扣除手续费,最多可发送 ${feeInfo.maxDisplay} ${bal!.symbol})`, `Insufficient balance (including the fee; max ${feeInfo.maxDisplay} ${bal!.symbol})`) : t('余额不足', 'Insufficient balance')}</div> : null}
        {feeUnpaid ? <div className="error" data-testid="send-fee-error">{t(`手续费余额不足(需要 ${formatAmount(feeInfo!.fee, 5)} ${feeSym})`, `Insufficient balance to cover the ${formatAmount(feeInfo!.fee, 5)} ${feeSym} fee`)}</div> : null}
        <ErrorBox error={submit.error || load.error} />
      </div>
      <div className="send-footer">
        <button type="button" data-testid="send-cancel" onClick={cancelSend}>{t('取消', 'Cancel')}</button>
        <button type="button" className="primary" data-testid="send-next" disabled={!canContinue} onClick={() => void goConfirm()}>{submit.busy ? t('构建交易…', 'Building…') : t('继续', 'Continue')}</button>
      </div>
    </div>
  );
}
