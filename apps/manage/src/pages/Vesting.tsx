import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { loadVestingBalances, type VestingRowView } from '../../../../src/background/extra-data';
import { AmountField, AssetIcon, AssetPickerField, CapsuleTabs, DateTimeField, EmptyState, Pager, SubmitHint, TextField, useSubmitText } from '../components/ui';
import { manageChain } from '../lib/chain-client';
import { loadOverview, lookupAccount, lookupAsset, type AssetRef } from '../lib/data';
import { useT } from '../lib/i18n';
import { clampPage, pageCount, pageSlice } from '../lib/list';
import { localInputToChainTimeOrNow, nowLocalInput } from '../lib/local-time';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { buildVestingBalanceCreate, vestingPolicy, type VestingPolicyKind } from '../lib/ops-build';
import { parseChainTime } from '../../../../src/lib/credit';
import {
  filterVestingRows, nextVestingSort, sortVestingRows, toVestingBoardRow,
  type SortDir, type VestingBoardRow, type VestingSortKey,
} from '../lib/vesting-board';

const PAGE = 20;

export function VestingPage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [rows, setRows] = useState<VestingRowView[]>([]);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [note, setNote] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<{ key: VestingSortKey; dir: SortDir }>({ key: 'id', dir: 'asc' });
  const [createOpen, setCreateOpen] = useState(s.route.mode === 'create');
  const [pick, setPick] = useState('');
  const [amount, setAmount] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showZero, setShowZero] = useState(false);

  const reload = () => {
    if (!s.viewed) { setRows([]); return; }
    void loadVestingBalances(manageChain, s.viewed.id).then((book) => {
      setRows(book.rows);
      const parsed = parseChainTime(book.now);
      setNowSec(Number.isFinite(parsed) ? parsed : Math.floor(Date.now() / 1000));
      setNote(book.note.unsupported ? t('当前节点没有锁仓余额接口。', 'This node has no vesting-balance API.') : (book.note.error ?? null));
    }, (e) => setErr((e as Error).message));
  };
  useEffect(() => { reload(); }, [s.viewed?.id, s.network, s.refreshKey]);
  useEffect(() => { if (s.route.mode === 'create') setCreateOpen(true); }, [s.route.mode]);

  const board = useMemo(() => rows.map((row) => toVestingBoardRow(row, nowSec)), [rows, nowSec]);
  const shown = useMemo(
    () => sortVestingRows(filterVestingRows(board.filter((r) => showZero || BigInt(r.total) > 0n), query), sort.key, sort.dir),
    [board, query, showZero, sort],
  );
  const pageRows = pageSlice(shown, clampPage(page, shown.length, PAGE), PAGE);
  const selected = board.find((r) => r.id === pick) ?? null;

  const submit = async () => {
    if (!s.viewed || !selected) return;
    if (!s.canSign) { setErr(s.signHint); return; }
    setBusy(true); setErr(null);
    try {
      const raw = parseAmount(amount, selected.precision);
      if (raw > BigInt(selected.withdrawable)) throw new Error(t('超过当前可提取数量', 'Above the amount withdrawable now'));
      await s.sign([['vesting_balance_withdraw', { fee: FEE, vesting_balance: selected.id, owner: s.viewed.id, amount: { amount: raw.toString(), asset_id: selected.assetId } }]]);
      setPick('');
      setAmount('');
      reload();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="stack" data-testid="page-vesting">
      <section className="card stack">
        <div className="gov-head">
          <div>
            <h2>{t('锁仓余额', 'Vesting balances')}</h2>
            <p className="muted">{t('锁仓余额包含见证人报酬、预算项目发放或手续费返还等按锁仓期逐步解锁的余额，在锁仓期内持续解锁，直至全部可提取。', 'Vesting balances include witness pay, worker pay, cashback and similar amounts that unlock over a vesting period until the whole balance can be withdrawn.')}</p>
          </div>
        </div>
        <div className="gov-toolbar">
          <label className="gov-filter"><input data-testid="vesting-search" value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} placeholder={t('筛选...', 'Filter...')} /></label>
          <button type="button" className="primary" data-testid="vesting-create-open" onClick={() => setCreateOpen((v) => !v)}>{createOpen ? t('收起创建表单', 'Hide create form') : t('创建锁仓余额', 'Create vesting balance')}</button>
        </div>
        <label className="check-line"><input type="checkbox" checked={showZero} onChange={() => setShowZero((v) => !v)} data-testid="vesting-show-zero" />{t('显示余额为 0 的记录', 'Show zero-balance records')}</label>
        {note ? <div className="banner">{note}</div> : null}
        {createOpen ? <VestingCreateForm /> : null}
      </section>
      <section className="card stack" data-testid="vesting-table-card">
        {pageRows.length === 0 ? <EmptyState text={t('没有锁仓余额。', 'No vesting balances.')} action={t('创建锁仓余额', 'Create vesting balance')} onAction={() => setCreateOpen(true)} testid="vesting-empty" /> : (
          <div className="gov-table-wrap">
            <table className="gov-table" data-testid="vesting-list">
              <thead>
                <tr>
                  <th>#</th>
                  <th><SortHead label="ID" active={sort.key === 'id'} dir={sort.dir} onClick={() => { setSort((cur) => nextVestingSort(cur, 'id')); setPage(0); }} /></th>
                  <th><SortHead label={t('类型', 'Type')} active={sort.key === 'type'} dir={sort.dir} onClick={() => { setSort((cur) => nextVestingSort(cur, 'type')); setPage(0); }} /></th>
                  <th><SortHead label={t('锁仓总额', 'Vesting balance amount')} active={sort.key === 'amount'} dir={sort.dir} onClick={() => { setSort((cur) => nextVestingSort(cur, 'amount')); setPage(0); }} /></th>
                  <th>{t('所需币天', 'Coin days required')}</th>
                  <th>{t('已获币天', 'Coin days earned')}</th>
                  <th>{t('剩余解锁天数', 'Days left of vesting period')}</th>
                  <th>{t('可提取金额', 'Available to claim')}</th>
                  <th>{t('操作', 'Action')}</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row, i) => (
                  <VestingTableRow
                    key={row.id}
                    index={clampPage(page, shown.length, PAGE) * PAGE + i + 1}
                    row={row}
                    open={pick === row.id}
                    amount={amount}
                    busy={busy}
                    submitText={submitText}
                    onAmount={setAmount}
                    onToggle={() => {
                      if (pick === row.id) { setPick(''); setAmount(''); return; }
                      setPick(row.id);
                      setAmount(formatAmount(row.withdrawable, row.precision).replace(/,/g, ''));
                    }}
                    onSubmit={() => void submit()}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={clampPage(page, shown.length, PAGE)} pages={pageCount(shown.length, PAGE)} onChange={setPage} />
        {err ? <div className="banner bad">{err}</div> : null}
        {selected && BigInt(selected.withdrawable) <= 0n ? <SubmitHint hint={t('当前没有可提取数量。', 'Nothing is withdrawable yet.')} /> : null}
      </section>
    </div>
  );
}

function SortHead({ label, active, dir, onClick }: { label: string; active: boolean; dir: SortDir; onClick: () => void }) {
  return <button type="button" className={`gov-sort ${active ? 'on' : ''}`} onClick={onClick}>{label}{active ? (dir === 'desc' ? ' ↓' : ' ↑') : ''}</button>;
}

function VestingTableRow({ row, index, open, amount, busy, submitText, onAmount, onToggle, onSubmit }: {
  row: VestingBoardRow; index: number; open: boolean; amount: string; busy: boolean; submitText: string;
  onAmount: (v: string) => void; onToggle: () => void; onSubmit: () => void;
}) {
  const t = useT();
  const s = useSession();
  const canClaim = BigInt(row.withdrawable) > 0n;
  return (
    <>
      <tr data-testid="vesting-row">
        <td>{index}</td>
        <td>{row.id}</td>
        <td>{t(row.typeLabel.zh, row.typeLabel.en)}</td>
        <td>{formatAmount(row.total, row.precision)} {row.symbol}</td>
        <td>{row.coinDaysRequired ?? '—'}</td>
        <td>{row.coinDaysEarned ?? '—'}</td>
        <td>{row.unlocked ? t('已解锁', 'Unlocked') : row.daysLeft == null ? '—' : row.daysLeft.toFixed(2)}</td>
        <td>{formatAmount(row.withdrawable, row.precision)} {row.symbol}</td>
        <td><button type="button" className="ghost" data-testid="vesting-claim-open" disabled={!canClaim} onClick={onToggle}>{t('提取', 'Claim')}</button></td>
      </tr>
      {open ? (
        <tr data-testid="vesting-claim-form">
          <td colSpan={9}>
            <div className="subcard">
              <AmountField label={t('提取数量', 'Amount to withdraw')} value={amount} onChange={onAmount} unit={row.symbol} icon={row.symbol} testid="vesting-amount" />
              <div className="actions">
                <button type="button" className="ghost" data-testid="vesting-max" onClick={() => onAmount(formatAmount(row.withdrawable, row.precision).replace(/,/g, ''))}>{t('最大可提取', 'Max withdrawable')}</button>
                <button type="button" className="primary" data-testid="vesting-continue" disabled={busy || !amount} onClick={onSubmit}>{s.propose.on ? submitText : t('提交提取', 'Submit withdrawal')}</button>
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function VestingCreateForm() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [owner, setOwner] = useState('');
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [held, setHeld] = useState<AssetRef[]>([]);
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<VestingPolicyKind>('cdd');
  const [begin, setBegin] = useState(nowLocalInput());
  const [cliffDays, setCliffDays] = useState('0');
  const [durationDays, setDurationDays] = useState('30');
  const [vestDays, setVestDays] = useState('180');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void lookupAsset('BTS').then((a) => { if (a) setAsset({ id: a.id, symbol: a.symbol, precision: a.precision }); }).catch(() => {}); }, [s.network]);
  useEffect(() => { if (s.viewed && !owner) setOwner(s.viewed.name); }, [s.viewed?.name]);
  useEffect(() => {
    if (!s.viewed) { setHeld([]); return; }
    void loadOverview(s.viewed).then((d) => setHeld(d.balances.map((b) => ({ id: b.id, symbol: b.symbol, precision: b.precision })))).catch(() => setHeld([]));
  }, [s.viewed?.id, s.refreshKey]);
  return (
    <div className="stack" data-testid="vesting-create">
      <h3>{t('创建锁仓余额', 'Create vesting balance')}</h3>
      <p className="small muted">{t('线性释放按开始时间、悬崖期和总时长解锁。币天锁仓按币天累积，达到锁仓秒数后可领取。即时策略创建后即可提取。可选择当前账户持有的任意资产。', 'Linear vesting unlocks after the start, cliff and duration. Coin-day vesting accrues until the vesting seconds are reached. Instant vesting can be withdrawn immediately. Any asset held by this account can be used.')}</p>
      <TextField label={t('接收账户', 'Owner')} value={owner} onChange={setOwner} testid="vesting-owner" />
      {held.length ? (
        <div className="picker" data-testid="vesting-held-assets">
          {held.map((a) => (
            <button key={a.id} type="button" className={`pick-row ${asset?.id === a.id ? 'on' : ''}`} onClick={() => setAsset(a)}>
              <AssetIcon symbol={a.symbol} />
              <div><div className="row-title">{a.symbol}</div><div className="row-sub">{a.id}</div></div>
            </button>
          ))}
        </div>
      ) : null}
      <AssetPickerField label={t('资产（可选择当前账户持有的任意资产）', 'Asset (any asset held by this account)')} value={asset} onChange={setAsset} testid="vesting-asset" />
      <AmountField label={t('数量', 'Amount')} value={amount} onChange={setAmount} unit={asset?.symbol} icon={asset?.symbol} testid="vesting-create-amount" />
      <CapsuleTabs value={kind} onChange={setKind} items={[['cdd', t('币天锁仓', 'Coin-day')], ['linear', t('线性锁仓', 'Linear')], ['instant', t('即时锁仓', 'Instant')]]} />
      {kind !== 'instant' ? <DateTimeField label={t('开始时间', 'Start')} value={begin} onChange={setBegin} testid="vesting-begin" /> : null}
      {kind === 'linear' ? (
        <div className="two-col">
          <AmountField label={t('悬崖期（天）', 'Cliff (days)')} value={cliffDays} onChange={setCliffDays} />
          <AmountField label={t('释放时长（天）', 'Duration (days)')} value={durationDays} onChange={setDurationDays} />
        </div>
      ) : null}
      {kind === 'cdd' ? <AmountField label={t('锁仓天数', 'Vesting days')} value={vestDays} onChange={setVestDays} /> : null}
      {err ? <div className="banner bad">{err}</div> : null}
      <div className="actions"><button type="button" className="primary" data-testid="vesting-create-go" disabled={!s.canSign || busy || !amount} onClick={() => void (async () => {
        if (!s.viewed || !asset) return;
        setBusy(true); setErr(null);
        try {
          const acc = await lookupAccount(owner.trim() || s.viewed.name);
          if (!acc) throw new Error(t('找不到接收账户', 'Owner not found'));
          const start = localInputToChainTimeOrNow(begin);
          const policy = vestingPolicy(kind, {
            begin: start, cliffSec: Math.round(Number(cliffDays) * 86400), durationSec: Math.round(Number(durationDays) * 86400),
            startClaim: start, vestingSec: Math.round(Number(vestDays) * 86400),
          });
          await s.sign([buildVestingBalanceCreate({ creator: s.viewed.id, owner: acc.id, assetId: asset.id, amount: parseAmount(amount, asset.precision), policy })]);
        } catch (e) { setErr((e as Error).message); }
        finally { setBusy(false); }
      })()}>{submitText}</button></div>
    </div>
  );
}
