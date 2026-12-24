import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, shownError } from '../../../../src/lib/amount';
import { loadVestingBalances, type VestingBook, type VestingRowView } from '../../../../src/background/extra-data';
import { manageChain } from '../lib/chain-client';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import {
  buildVestingWithdrawOp,
  maxVestingAmountText,
  parseVestingWithdrawAmount,
  vestingAmountIssue,
  vestingNowSec,
  vestingProgress,
  vestingSubmitDisabled,
  vestingTypeLine,
  vestingWithdrawBlockedReason,
  visibleVestingRows,
} from '../lib/vesting-ui';
import { AmountField, AssetIcon, SubmitHint, useSubmitText } from './ui';
import { ProposeToggle } from './propose';

export function VestingBalancesCard() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText(t('提取到当前账户', 'Withdraw to this account'));
  const [book, setBook] = useState<VestingBook | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!s.viewed) { setBook(null); setLoadErr(null); return; }
    let alive = true;
    setLoadErr(null);
    void loadVestingBalances(manageChain, s.viewed.id).then((next) => {
      if (!alive) return;
      setBook(next);
    }, (e) => {
      if (!alive) return;
      setBook(null);
      setLoadErr((e as Error).message);
    });
    return () => { alive = false; };
  }, [s.viewed?.id, s.network, s.refreshKey]);

  const rows = useMemo(() => visibleVestingRows(book?.rows ?? []), [book]);
  const nowSec = vestingNowSec(book?.now);
  const row = rows.find((r) => r.id === pick) ?? null;

  useEffect(() => {
    if (!pick) return;
    if (!rows.some((r) => r.id === pick)) { setPick(''); setAmount(''); }
  }, [pick, rows]);

  if (!s.viewed) return null;
  if (!book && !loadErr) return null;
  if (loadErr) {
    return (
      <section className="card" data-testid="overview-vesting" id="overview-vesting">
        <div className="page-head"><h2>{t('锁仓余额', 'Vesting balances')}</h2></div>
        <div className="banner bad">{loadErr}</div>
      </section>
    );
  }
  if (book?.note.unsupported && rows.length === 0) {
    return (
      <section className="card" data-testid="overview-vesting" id="overview-vesting">
        <div className="page-head"><h2>{t('锁仓余额', 'Vesting balances')}</h2></div>
        <p className="muted" data-testid="vesting-unsupported">{t('当前节点没有锁仓余额接口。', 'This node has no vesting-balance API.')}</p>
      </section>
    );
  }
  if (rows.length === 0) return null;

  const selectRow = (next: VestingRowView) => {
    setPick(next.id);
    setAmount(maxVestingAmountText(next.withdrawable, next.precision));
    setErr(null);
  };

  const submit = async () => {
    if (!s.viewed || !row) return;
    setBusy(true); setErr(null);
    try {
      const withdrawable = BigInt(row.withdrawable);
      if (withdrawable <= 0n) throw new Error(t('当前可提取为 0，暂时不能领取。', 'Nothing can be withdrawn now.'));
      const raw = parseVestingWithdrawAmount(amount, row.precision, withdrawable);
      await s.sign([buildVestingWithdrawOp(s.viewed.id, row.id, raw.toString(), row.assetId)]);
      setPick('');
      setAmount('');
    } catch (e) {
      setErr(shownError(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" data-testid="overview-vesting" id="overview-vesting">
      <div className="page-head">
        <h2>{t('锁仓余额', 'Vesting balances')}</h2>
        <span className="muted">{rows.length} {t('笔', '')}</span>
      </div>
      <p className="small muted">{t('可提取数量按链上规则和当前链上时间计算。提取后资金进入当前账户的可用余额。', 'Withdrawable amounts follow chain rules and chain time. Withdrawn funds go to this account’s available balance.')}</p>
      {book?.note.error && !book.note.unsupported ? <div className="banner">{book.note.error}</div> : null}
      <div className="vesting-list" data-testid="overview-vesting-list">
        {rows.map((item) => {
          const type = vestingTypeLine(item.kind, item.policy);
          const total = BigInt(item.total);
          const withdrawable = BigInt(item.withdrawable);
          const progress = vestingProgress(item.policy, total, withdrawable, nowSec);
          const open = pick === item.id;
          return (
            <div key={item.id} className={`vesting-row ${open ? 'on' : ''}`} data-testid="overview-vesting-row">
              <button type="button" className="vesting-hit" data-testid="overview-vesting-pick" onClick={() => selectRow(item)}>
                <AssetIcon symbol={item.symbol} />
                <div className="vesting-main">
                  <div className="row-title">{t(type.zh, type.en)} · {item.symbol}</div>
                  <div className="row-sub">{item.id}</div>
                  <div className="row-sub" data-testid="overview-vesting-progress">{t(progress.zh, progress.en)}</div>
                  <div className="vesting-bar" aria-hidden="true"><span style={{ width: `${Math.round(progress.ratio * 100)}%` }} /></div>
                </div>
                <div className="vesting-amts">
                  <div>{t('总额', 'Total')} {formatAmount(item.total, item.precision)} {item.symbol}</div>
                  <div className="row-title" data-testid="overview-vesting-withdrawable">{t('当前可提取', 'Withdrawable now')} {formatAmount(item.withdrawable, item.precision)}</div>
                </div>
              </button>
              {open ? (
                <VestingWithdrawForm
                  row={item}
                  amount={amount}
                  setAmount={setAmount}
                  nowSec={nowSec}
                  busy={busy}
                  err={err}
                  submitText={submitText}
                  onSubmit={() => void submit()}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function VestingWithdrawForm({ row, amount, setAmount, nowSec, busy, err, submitText, onSubmit }: {
  row: VestingRowView;
  amount: string;
  setAmount: (v: string) => void;
  nowSec: number;
  busy: boolean;
  err: string | null;
  submitText: string;
  onSubmit: () => void;
}) {
  const t = useT();
  const s = useSession();
  const withdrawable = BigInt(row.withdrawable);
  const blocked = vestingWithdrawBlockedReason(withdrawable, row.policy, BigInt(row.total), nowSec);
  const amountIssue = blocked ? null : vestingAmountIssue(amount, row.precision, withdrawable);
  const disabled = vestingSubmitDisabled({ canSign: s.canSign, busy, withdrawable, amount, precision: row.precision });
  const hint = !s.canSign ? s.signHint
    : amountIssue ? t(amountIssue.zh, amountIssue.en)
    : null;

  return (
    <div className="vesting-form stack" data-testid="overview-vesting-form">
      <div className="vesting-amount-row">
        <AmountField
          label={t('提取数量', 'Amount to withdraw')}
          value={amount}
          onChange={setAmount}
          unit={row.symbol}
          icon={row.symbol}
          testid="overview-vesting-amount"
          hint={t(`最多 ${formatAmount(row.withdrawable, row.precision)} ${row.symbol}`, `At most ${formatAmount(row.withdrawable, row.precision)} ${row.symbol}`)}
        />
        <button
          type="button"
          className="ghost"
          data-testid="overview-vesting-max"
          disabled={withdrawable <= 0n}
          onClick={() => setAmount(maxVestingAmountText(row.withdrawable, row.precision))}
        >{t('最大', 'Max')}</button>
      </div>
      <ProposeToggle />
      <div className="actions">
        <button type="button" className="primary" data-testid="overview-vesting-submit" disabled={disabled} onClick={onSubmit}>
          {busy ? t('等待钱包确认…', 'Waiting for wallet…') : submitText}
        </button>
      </div>
      <SubmitHint hint={hint} />
      {blocked ? <p className="small muted" data-testid="overview-vesting-blocked">{t(blocked.zh, blocked.en)}</p> : null}
      {err ? <div className="banner bad" data-testid="overview-vesting-error">{err}</div> : null}
    </div>
  );
}
