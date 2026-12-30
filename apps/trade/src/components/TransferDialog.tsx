import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import { lpTitleOf } from '../lib/portfolio-lp';
import { chain } from '../lib/chain';
import { useWallet } from '../lib/wallet-ctx';
import type { Holding } from '../lib/portfolio';
import {
  CORE_ASSET, MAX_MEMO, TRANSFER_ERRORS, estimateTransferFee, maxSendable, normalizeAccountName,
  toInputAmount, transferFeeParams, validateTransfer, type FeeParams,
} from '../lib/transfer';
import { accountNameError } from '../../../../src/lib/account-name';
import { formatAmount } from '../../../../src/lib/amount';
import { Icon, TokenIcon, explorer, useToast } from './ui';
import { formatTradeError } from '../lib/errors';

let feeCache: Promise<FeeParams | null> | null = null;
const loadFeeParams = () => (feeCache ??= chain.db('get_global_properties').then(transferFeeParams).catch(() => { feeCache = null; return null; }));

/** Desktop transfer dialog: recipient, asset (from holdings), amount with max, optional memo. */
export function TransferDialog({ holdings, assetId, onClose }: { holdings: Holding[]; assetId?: string; onClose: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const w = useWallet();
  const labelOf = (x: Holding) => (x.lp ? lpTitleOf(x.lp, lang === 'en' ? 'en' : 'zh') : x.displayName);
  const toast = useToast();
  const me = w.account!;
  const [to, setTo] = useState('');
  const [asset, setAsset] = useState(assetId ?? holdings[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [picking, setPicking] = useState(false);
  const [touched, setTouched] = useState<{ to?: boolean; amount?: boolean }>({});
  const [lookup, setLookup] = useState<Record<string, { id: string; name: string } | 'missing'>>({});
  const [fee, setFee] = useState<FeeParams | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const toRef = useRef<HTMLInputElement>(null);

  useEffect(() => { toRef.current?.focus(); void loadFeeParams().then(setFee); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);

  const name = normalizeAccountName(to);
  useEffect(() => {
    if (!name || accountNameError(name) || lookup[name]) return;
    const timer = setTimeout(() => {
      void chain.db<any>('get_account_by_name', name)
        .then((a) => setLookup((m) => ({ ...m, [name]: a?.id ? { id: a.id, name: a.name } : 'missing' })))
        .catch(() => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [name, lookup]);

  const h = holdings.find((x) => x.id === asset) ?? null;
  const balance = h?.amount ?? 0n;
  const coreBalance = w.balanceOf(CORE_ASSET);
  const feeRaw = fee ? estimateTransferFee(fee, memo) : null;
  const check = useMemo(() => validateTransfer({
    from: me, recipientInput: to, recipient: name ? lookup[name] : undefined,
    asset: h ? { id: h.id, precision: h.precision } : null, amountInput: amount, memo, balance, coreBalance, fee: feeRaw,
  }), [me, to, name, lookup, h, amount, memo, balance, coreBalance, feeRaw]);
  const errs = check.ok ? {} : check.errors;
  const msg = (e?: keyof typeof TRANSFER_ERRORS) => (e ? t(...TRANSFER_ERRORS[e]) : null);
  const toErr = touched.to && errs.recipient && errs.recipient !== 'recipient_pending' ? msg(errs.recipient) : null;
  const amtErr = touched.amount && errs.amount && errs.amount !== 'amount_empty' ? msg(errs.amount) : null;
  const resolved = name ? lookup[name] : undefined;

  const setMax = () => {
    if (!h) return;
    setAmount(toInputAmount(maxSendable(h.id, balance, feeRaw ?? 0n), h.precision));
    setTouched((x) => ({ ...x, amount: true }));
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({ to: true, amount: true });
    setSubmitErr(null);
    if (!check.ok) return;
    setBusy(true);
    try {
      // re-check the recipient right before handing off to the wallet
      const a = await chain.db<any>('get_account_by_name', check.to.name);
      if (!a?.id || a.id !== check.to.id) { setLookup((m) => ({ ...m, [check.to.name]: 'missing' })); return; }
      const r = await w.sign([check.op]);
      toast({ kind: 'ok', text: t('转账已提交', 'Transfer submitted'), link: explorer('tx', r.txid) });
      onClose();
    } catch (err) {
      setSubmitErr(formatTradeError(err, t));
    } finally { setBusy(false); }
  };

  return (
    <div className="modal-veil" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }} data-testid="transfer-dialog">
      <form className="modal panel" onSubmit={(e) => void submit(e)} role="dialog" aria-modal="true" aria-labelledby="transfer-title" noValidate>
        <header className="panel-head"><h3 id="transfer-title">{t('转账', 'Transfer')}</h3>
          <button type="button" className="icon-btn" onClick={onClose} disabled={busy} aria-label={t('关闭', 'Close')}><Icon name="close" /></button>
        </header>
        <div className="form">
          <label className="field">
            <span className="muted small">{t('付款账户', 'From')}</span>
            <div className="from-acct">{me.name} <span className="muted small">{me.id}</span></div>
          </label>
          <label className="field">
            <span className="muted small">{t('收款账户', 'Recipient')}</span>
            <input ref={toRef} value={to} onChange={(e) => setTo(e.target.value)} onBlur={() => setTouched((x) => ({ ...x, to: true }))}
              placeholder={t('输入 BitShares 账户名', 'BitShares account name')} autoComplete="off" spellCheck={false} data-testid="transfer-to" />
            {toErr ? <span className="field-err" data-testid="transfer-to-err">{toErr}</span>
              : resolved && resolved !== 'missing' ? <span className="field-ok small" data-testid="transfer-to-ok"><Icon name="check" size={13} />{resolved.name} · {resolved.id}</span> : null}
          </label>
          <div className="field">
            <span className="muted small">{t('资产', 'Asset')}</span>
            <button type="button" className="asset-pick" onClick={() => setPicking((x) => !x)} data-testid="transfer-asset">
              {h ? <>{h.lp?.left && h.lp.right ? <span className="pool-icons"><TokenIcon id={h.lp.left.id} symbol={h.lp.left.symbol} size={22} /><TokenIcon id={h.lp.right.id} symbol={h.lp.right.symbol} size={22} /></span> : <TokenIcon id={h.id} symbol={h.kind === 'lp' ? 'LP' : h.symbol} size={22} />}<b>{labelOf(h)}</b>{h.kind === 'lp' ? null : <span className="muted small">{h.id}</span>}</> : <span className="muted">{t('选择资产', 'Select asset')}</span>}
              <Icon name="down" className="pick-caret" />
            </button>
            {picking ? (
              <div className="asset-list" data-testid="transfer-asset-list">
                {holdings.map((x) => (
                  <button type="button" key={x.id} className={x.id === asset ? 'on' : ''} onClick={() => { setAsset(x.id); setPicking(false); setAmount(''); setTouched((s) => ({ ...s, amount: false })); }} data-testid="transfer-asset-opt">
                    {x.lp?.left && x.lp.right ? <span className="pool-icons"><TokenIcon id={x.lp.left.id} symbol={x.lp.left.symbol} size={22} /><TokenIcon id={x.lp.right.id} symbol={x.lp.right.symbol} size={22} /></span> : <TokenIcon id={x.id} symbol={x.kind === 'lp' ? 'LP' : x.symbol} size={22} />}<b>{labelOf(x)}</b>{x.kind === 'lp' ? null : <span className="muted small">{x.id}</span>}
                    <span className="r">{formatAmount(x.amount, x.precision)}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="amount-box" data-testid="transfer-amount-box">
            <div className="ab-top"><span className="muted small">{t('金额', 'Amount')}</span>
              {h ? <span className="muted small">{t('可用', 'Available')} {formatAmount(balance, h.precision)} <button type="button" className="link" onClick={setMax} data-testid="transfer-max">{t('最大', 'Max')}</button></span> : null}
            </div>
            <div className="ab-main">
              <input inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ''))} onBlur={() => setTouched((x) => ({ ...x, amount: true }))} data-testid="transfer-amount" />
              {h ? <span className="ab-asset"><TokenIcon id={h.id} symbol={h.kind === 'lp' ? 'LP' : h.symbol} size={22} />{labelOf(h)}</span> : null}
            </div>
          </div>
          {amtErr ? <span className="field-err" data-testid="transfer-amount-err">{amtErr}</span> : null}
          <label className="field">
            <span className="muted small">{t('备注（可选）', 'Memo (optional)')}</span>
            <textarea value={memo} onChange={(e) => setMemo(e.target.value)} rows={2} maxLength={MAX_MEMO} placeholder={t('钱包会用你的备注密钥加密', 'Encrypted by the wallet with your memo key')} data-testid="transfer-memo" />
          </label>
          <dl className="kv small">
            <dt>{t('预估网络手续费', 'Est. network fee')}</dt><dd data-testid="transfer-fee">{feeRaw != null ? `${formatAmount(feeRaw, 5)} BTS` : '—'}</dd>
          </dl>
          {submitErr ? <div className="err-box small" data-testid="transfer-error">{submitErr}</div> : null}
          <button type="submit" className="cta buy" disabled={busy || !check.ok} data-testid="transfer-submit">
            {busy ? t('等待钱包确认…', 'Waiting for wallet…') : t('转账', 'Transfer')}
          </button>
          <p className="muted fine">{t('网页不接触私钥。点击后小熊钱包会弹出确认窗口，签名和提交都在钱包中完成。', 'This page never sees your keys. CubWallet opens its own confirmation. Signing and submitting happen in the wallet.')}</p>
        </div>
      </form>
    </div>
  );
}
