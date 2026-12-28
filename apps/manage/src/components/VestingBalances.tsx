import React, { useEffect, useMemo, useState } from 'react';
import { shownError } from '../../../../src/lib/amount';
import { loadVestingBalances, type VestingBook, type VestingRowView } from '../../../../src/background/extra-data';
import { manageChain } from '../lib/chain-client';
import { formatDisplayAmount } from '../lib/display';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import {
  buildVestingWithdrawOp,
  groupVestingByAsset,
  maxVestingAmountText,
  parseVestingWithdrawAmount,
  splitDustVestingRows,
  vestingAmountIssue,
  vestingBarVisible,
  vestingNowSec,
  vestingPercentAmountText,
  vestingProgress,
  vestingSubmitDisabled,
  vestingTypeLine,
  vestingWithdrawBlockedReason,
  visibleVestingRows,
} from '../lib/vesting-ui';
import { AmountField, AssetIcon, ChainIdNote, ConnectSubmit, HelpTip, PercentRow, SubmitHint } from './ui';
import { ProposeToggle } from './propose';
import { ActionDrawer } from './ActionDrawer';

export function VestingBalancesCard() {
  const t = useT();
  const s = useSession();
  const [book, setBook] = useState<VestingBook | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showDust, setShowDust] = useState(false);
  const [openGroup, setOpenGroup] = useState('');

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
  const dustSplit = useMemo(() => splitDustVestingRows(rows, showDust), [rows, showDust]);
  const groups = useMemo(() => groupVestingByAsset(dustSplit.visible), [dustSplit.visible]);
  const nowSec = vestingNowSec(book?.now);
  const row = rows.find((r) => r.id === pick) ?? null;

  useEffect(() => {
    if (!pick) return;
    if (!rows.some((r) => r.id === pick)) { setPick(''); setAmount(''); }
  }, [pick, rows]);

  if (!s.viewed) return null;
  if (!book && !loadErr) {
    return (
      <section className="card" data-testid="overview-vesting" id="overview-vesting" aria-busy="true">
        <div className="skel skel-title" />
        <div className="skel skel-row" />
        <div className="skel skel-row" />
      </section>
    );
  }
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

  const closeDrawer = () => { setPick(''); setAmount(''); setErr(null); };

  const submit = async () => {
    if (!s.viewed || !row) return;
    setBusy(true); setErr(null);
    try {
      const withdrawable = BigInt(row.withdrawable);
      if (withdrawable <= 0n) throw new Error(t('当前可提取为 0，暂时不能领取。', 'Nothing can be withdrawn now.'));
      const raw = parseVestingWithdrawAmount(amount, row.precision, withdrawable);
      await s.sign([buildVestingWithdrawOp(s.viewed.id, row.id, raw.toString(), row.assetId)]);
      closeDrawer();
    } catch (e) {
      setErr(shownError(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" data-testid="overview-vesting" id="overview-vesting">
      <div className="page-head">
        <h2 className="page-title-row">{t('锁仓余额', 'Vesting balances')}<HelpTip text={t('锁仓余额按链上策略分期释放，包括手续费返还、见证人报酬和预算项目锁仓发放。可提取数量按链上规则和当前链上时间计算。提取后资金进入当前账户的可用余额。', 'A vesting balance unlocks over time, including fee cashback, witness pay, and worker vesting. Withdrawable amounts follow chain rules and chain time. Withdrawn funds go to this account’s available balance.')} /></h2>
        <span className="muted">{rows.length} {t('笔', '')}</span>
      </div>
      {book?.note.error && !book.note.unsupported ? <div className="banner">{book.note.error}</div> : null}
      <div className="vesting-list" data-testid="overview-vesting-list">
        {groups.map((group) => {
          const multi = group.rows.length > 1;
          const expanded = !multi || openGroup === group.key;
          const head = group.rows[0]!;
          const progress = vestingProgress(head.policy, BigInt(group.total), BigInt(group.withdrawable), nowSec);
          return (
            <div key={group.key} className="vesting-group" data-testid="overview-vesting-group">
              {multi ? (
                <button type="button" className="vesting-hit vesting-group-hit" data-testid="overview-vesting-group-toggle" onClick={() => setOpenGroup((cur) => (cur === group.key ? '' : group.key))}>
                  <AssetIcon symbol={group.symbol} />
                  <div className="vesting-main">
                    <div className="row-title">{group.symbol}</div>
                    <div className="row-sub">{group.rows.length} {t('笔锁仓', 'vesting balances')}</div>
                  </div>
                  <div className="vesting-amts">
                    <div>{t('总额', 'Total')} {formatDisplayAmount(group.total, group.precision)} {group.symbol}</div>
                    <div className="row-title">{t('当前可提取', 'Withdrawable now')} {formatDisplayAmount(group.withdrawable, group.precision)}</div>
                  </div>
                </button>
              ) : null}
              {expanded ? group.rows.map((item) => {
                const type = vestingTypeLine(item.kind, item.policy);
                const total = BigInt(item.total);
                const withdrawable = BigInt(item.withdrawable);
                const itemProgress = vestingProgress(item.policy, total, withdrawable, nowSec);
                const open = pick === item.id;
                return (
                  <div key={item.id} className={`vesting-row ${open ? 'on' : ''}`} data-testid="overview-vesting-row">
                    <button type="button" className="vesting-hit" data-testid="overview-vesting-pick" onClick={() => selectRow(item)}>
                      <AssetIcon symbol={item.symbol} />
                      <div className="vesting-main">
                        <div className="row-title">{item.symbol}</div>
                        <div className="row-sub">{t(type.zh, type.en)}</div>
                        <div className="row-sub" data-testid="overview-vesting-progress">{t(itemProgress.zh, itemProgress.en)}</div>
                      </div>
                      <div className="vesting-amts">
                        <div>{t('总额', 'Total')} {formatDisplayAmount(item.total, item.precision)} {item.symbol}</div>
                        <div className="row-title" data-testid="overview-vesting-withdrawable">{t('当前可提取', 'Withdrawable now')} {formatDisplayAmount(item.withdrawable, item.precision)}</div>
                      </div>
                      {vestingBarVisible(itemProgress.ratio) ? (
                        <div className="vesting-bar" aria-hidden="true"><span style={{ width: `${Math.round(itemProgress.ratio * 100)}%` }} /></div>
                      ) : null}
                    </button>
                  </div>
                );
              }) : null}
              {multi && !expanded && vestingBarVisible(progress.ratio) ? (
                <div className="vesting-bar vesting-bar-group" aria-hidden="true"><span style={{ width: `${Math.round(progress.ratio * 100)}%` }} /></div>
              ) : null}
            </div>
          );
        })}
      </div>
      {dustSplit.dust.length > 0 ? (
        <button type="button" className="ghost dust-toggle" data-testid="overview-vesting-dust" onClick={() => setShowDust((v) => !v)}>
          {showDust ? t('收起小额锁仓', 'Hide small vesting balances') : t(`显示 ${dustSplit.dust.length} 笔小额`, `Show ${dustSplit.dust.length} small balances`)}
        </button>
      ) : null}
      <ActionDrawer
        open={!!row}
        title={t('提取锁仓余额', 'Withdraw vesting balance')}
        onClose={closeDrawer}
        testid="overview-vesting-drawer"
        footer={row ? (
          <VestingWithdrawFooter
            row={row}
            amount={amount}
            nowSec={nowSec}
            busy={busy}
            onSubmit={() => void submit()}
          />
        ) : null}
      >
        {row ? (
          <VestingWithdrawForm
            row={row}
            amount={amount}
            setAmount={setAmount}
            nowSec={nowSec}
            err={err}
          />
        ) : null}
      </ActionDrawer>
    </section>
  );
}

function VestingWithdrawForm({ row, amount, setAmount, nowSec, err }: {
  row: VestingRowView;
  amount: string;
  setAmount: (v: string) => void;
  nowSec: number;
  err: string | null;
}) {
  const t = useT();
  const withdrawable = BigInt(row.withdrawable);
  const blocked = vestingWithdrawBlockedReason(withdrawable, row.policy, BigInt(row.total), nowSec);
  const type = vestingTypeLine(row.kind, row.policy);

  return (
    <div className="vesting-form stack" data-testid="overview-vesting-form">
      <div className="hero-id">
        <AssetIcon symbol={row.symbol} />
        <div>
          <div className="row-title">{t(type.zh, type.en)} · {row.symbol}</div>
          <div className="row-sub">{t('当前可提取', 'Withdrawable now')} {formatDisplayAmount(row.withdrawable, row.precision)} {row.symbol}</div>
        </div>
      </div>
      <AmountField
        label={t('提取数量', 'Amount to withdraw')}
        value={amount}
        onChange={setAmount}
        unit={row.symbol}
        icon={row.symbol}
        testid="overview-vesting-amount"
        hint={t(`可用 ${formatDisplayAmount(row.withdrawable, row.precision)} ${row.symbol}`, `Available ${formatDisplayAmount(row.withdrawable, row.precision)} ${row.symbol}`)}
      />
      <PercentRow
        testidPrefix="overview-vesting-pct"
        maxTestid="overview-vesting-max"
        disabled={withdrawable <= 0n}
        onPick={(pct) => setAmount(pct >= 100 ? maxVestingAmountText(row.withdrawable, row.precision) : vestingPercentAmountText(row.withdrawable, row.precision, pct))}
      />
      <ProposeToggle />
      {blocked ? <p className="small muted" data-testid="overview-vesting-blocked">{t(blocked.zh, blocked.en)}</p> : null}
      {err ? <div className="banner bad" data-testid="overview-vesting-error">{err}</div> : null}
      <ChainIdNote id={row.id} />
    </div>
  );
}

function VestingWithdrawFooter({ row, amount, nowSec, busy, onSubmit }: {
  row: VestingRowView;
  amount: string;
  nowSec: number;
  busy: boolean;
  onSubmit: () => void;
}) {
  const t = useT();
  const withdrawable = BigInt(row.withdrawable);
  const blocked = vestingWithdrawBlockedReason(withdrawable, row.policy, BigInt(row.total), nowSec);
  const amountIssue = blocked ? null : vestingAmountIssue(amount, row.precision, withdrawable);
  const disabled = vestingSubmitDisabled({ canSign: true, busy, withdrawable, amount, precision: row.precision });
  const hint = amountIssue ? t(amountIssue.zh, amountIssue.en) : null;
  return (
    <>
      <ConnectSubmit testid="overview-vesting-submit" disabled={disabled} busy={busy} onClick={onSubmit}>
        {t('提取到当前账户', 'Withdraw to this account')}
      </ConnectSubmit>
      <SubmitHint hint={hint} />
    </>
  );
}
