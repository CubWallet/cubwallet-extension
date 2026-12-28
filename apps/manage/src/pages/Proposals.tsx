import React, { useEffect, useMemo, useRef, useState } from 'react';
import { parseAmount } from '../../../../src/lib/amount';
import { canonicalAuthority, cloneAuthority, PROPOSAL_AUTHORITY_REVIEW, sameAuthority, validateAuthority, type Authority } from '../../../../src/lib/authority';
import { expirationFromHead, formatProposalExpiration } from '../../../../src/lib/proposal-wrap';
import { AuthEditor } from '../components/auth';
import { AccountAvatar, AmountField, AssetIcon, AssetPickerField, CapsuleTabs, EmptyState, HelpTip, Pager, SubmitHint, TextField, confirmAction, useSubmitText } from '../components/ui';
import { gloss } from '../../../../src/lib/glossary';
import { PROPOSABLE_OPS } from '../../../../src/lib/defi-ops';
import { OPS_BY_NAME } from '../../../../src/lib/ops';
import { loadVestingBalances, type VestingRowView } from '../../../../src/background/extra-data';
import { manageChain } from '../lib/chain-client';
import { loadAccountObject, lookupAccount, lookupAsset, type AssetRef } from '../lib/data';
import { formatAmount } from '../../../../src/lib/amount';
import { useLang, useT } from '../lib/i18n';
import { clampPage, matchesQuery, pageCount, pageSlice } from '../lib/list';
import { loadProposalBoard, loadProposalParams, type ManageProposal } from '../lib/proposal-data';
import {
  filterProposalList, PROPOSAL_LIST_FILTERS, proposalFailLabel, proposalStatusLabel,
  type ProposalListFilter,
} from '../lib/proposal-status';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { nextGeneration, sameAsyncScope } from '../lib/async-guard';
import { parseVestingWithdrawAmount } from '../lib/vesting-ui';

export function ProposalsPage() {
  const t = useT();
  const { lang } = useLang();
  const s = useSession();
  const [tab, setTab] = useState<'list' | 'create'>(s.route.mode === 'create' ? 'create' : 'list');
  const [filter, setFilter] = useState<ProposalListFilter>('all');
  const [items, setItems] = useState<ManageProposal[]>([]);
  const [warn, setWarn] = useState<string | null>(null);
  const [historyNote, setHistoryNote] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const genRef = useRef(0);
  const liveRef = useRef({ viewedId: '', network: s.network, generation: 0 });
  liveRef.current = { viewedId: s.viewed?.id ?? '', network: s.network, generation: genRef.current };

  const reload = () => {
    if (!s.viewed) { setItems([]); setLoading(false); return; }
    const generation = nextGeneration(genRef.current);
    genRef.current = generation;
    liveRef.current = { viewedId: s.viewed.id, network: s.network, generation };
    const viewedId = s.viewed.id;
    const network = s.network;
    if (!items.length) setLoading(true);
    void loadProposalBoard(viewedId, network).then((r) => {
      if (!sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) return;
      setItems(r.items);
      setWarn(r.error ?? null);
      setHistoryNote(r.historyNote ?? null);
    }, (e) => {
      if (!sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) return;
      setErr((e as Error).message);
    }).finally(() => {
      if (sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation })) setLoading(false);
    });
  };
  useEffect(() => { reload(); }, [s.viewed?.id, s.network, s.refreshKey]);
  useEffect(() => {
    if (s.route.mode === 'create') setTab('create');
    else if (s.route.mode === 'list') setTab('list');
  }, [s.route.mode]);

  const shown = useMemo(() => filterProposalList(items, filter).filter((p) => matchesQuery(query, p.id, p.proposer, p.proposerName, ...p.ops.map((o) => `${o.label} ${o.summaryZh} ${o.summaryEn}`))), [items, query, filter]);
  const pages = pageCount(shown.length);
  const safePage = clampPage(page, shown.length);
  const rows = pageSlice(shown, safePage);

  const run = async (ops: Array<[string, Record<string, unknown>]>) => {
    setBusy(true); setErr(null);
    try { await s.sign(ops); reload(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const update = (p: ManageProposal, change: Record<string, string[]>) => {
    if (!s.viewed) return;
    void run([['proposal_update', {
      fee: FEE, fee_paying_account: s.viewed.id, proposal: p.id,
      active_approvals_to_add: [], active_approvals_to_remove: [], owner_approvals_to_add: [], owner_approvals_to_remove: [],
      key_approvals_to_add: [], key_approvals_to_remove: [], extensions: [], ...change,
    }]]);
  };

  return (
    <div className="stack" data-testid="page-proposals">
      <section className="card">
        <div className="page-head"><h2 className="page-title-row">{t('多签', 'Multi-sig')}<HelpTip text={gloss(t, 'reviewPeriod')} /></h2></div>
        <CapsuleTabs value={tab} onChange={(next) => { setTab(next); s.go('proposals', { mode: next === 'create' ? 'create' : 'list' }); }} items={[['list', t('多签交易列表', 'Multi-sig list')], ['create', t('发起多签交易', 'New multi-sig')]]} testid="proposal-tabs" />
        <p className="muted">{t('批准只用当前账户签名。需要 owner 时，扩展会要求再次输入钱包密码。', 'Approvals are signed by the current account. Owner approvals make the extension ask for the wallet password again.')}</p>
      </section>
      {tab === 'list' ? (
        <section className="card">
          <CapsuleTabs value={filter} onChange={(next) => { setFilter(next); setPage(0); }} items={PROPOSAL_LIST_FILTERS.map((f) => [f.id, t(f.zh, f.en)])} testid="proposal-status-tabs" />
          <TextField label={t('搜索多签交易', 'Search multi-sig')} value={query} onChange={(v) => { setQuery(v); setPage(0); }} placeholder={t('提案 ID、发起人或操作', 'Proposal id, proposer or operation')} />
          {loading ? <p className="muted">{t('正在读取多签交易…', 'Loading multi-sig transactions…')}</p> : null}
          {warn && !items.length ? <div className="banner">{t('节点未能返回提案列表：', 'The node could not list proposals: ')}{warn}</div> : null}
          {historyNote ? <p className="small muted" data-testid="proposal-history-note">{t('历史记录暂时无法读取，仍显示链上未结束的多签交易。', 'History is unavailable; open multi-sig transactions are still listed.')}</p> : null}
          {!loading && shown.length === 0 ? <p className="muted" data-testid="proposals-empty">{t('没有符合筛选条件的多签交易。', 'No multi-sig transactions match this filter.')}</p> : null}
          <div className="stack" style={{ marginTop: 12 }}>
            {rows.map((p) => (
              <div key={p.id} className="subcard" data-testid="proposal-card">
                <div className="hero-id">
                  <AccountAvatar name={p.proposerName} size={40} />
                  <div>
                    <div className="row-title">{p.id}</div>
                    <div className="row-sub">{t('发起人', 'Proposer')} {p.proposerName} · {t('过期', 'Expires')} {formatProposalExpiration(p.expiration).local}</div>
                  </div>
                  <span className="weight-pill" data-testid={`proposal-status-${p.listStatus}`}>{p.listStatus === 'failed' ? proposalFailLabel(p.failReason, lang !== 'en') : proposalStatusLabel(p.listStatus, lang !== 'en')}{p.open && p.inReview ? ` · ${t('审核期', 'In review')}` : ''}</span>
                </div>
                <ol>
                  {p.ops.map((o, i) => <li key={i} className={o.risk === 'high' ? 'bad' : undefined}><b>{lang === 'en' ? o.labelEn : o.label}</b> {lang === 'en' ? o.summaryEn : o.summaryZh}</li>)}
                </ol>
                <div className="auth-meta">
                  {p.status.map((st) => (
                    <span key={st.accountId + st.role} className="weight-pill">{st.satisfied ? '✓' : '○'} {p.names[st.accountId] ?? st.accountId} · {st.role === 'owner' ? t('所有者', 'Owner') : t('活跃', 'Active')}</span>
                  ))}
                </div>
                {p.open && p.inReview ? <p className="small muted">{t('审核期内不能再添加批准，只能撤销。', 'No new approvals during the review period; you can only revoke.')}</p> : null}
                {p.open ? (
                <div className="actions">
                  {p.canApproveActive && !p.approvedActive && !p.inReview ? <button type="button" className="primary" data-testid="proposal-approve" disabled={!s.canSign || busy} onClick={() => update(p, { active_approvals_to_add: [s.viewed!.id] })}>{t('批准', 'Approve')}</button> : null}
                  {p.canApproveOwner && !p.approvedOwner && !p.inReview ? <button type="button" className="ghost" data-testid="proposal-approve-owner" disabled={!s.canSign || busy} onClick={() => update(p, { owner_approvals_to_add: [s.viewed!.id] })}>{t('以 owner 批准', 'Approve as owner')}</button> : null}
                  {p.approvedActive ? <button type="button" className="ghost" data-testid="proposal-revoke" disabled={!s.canSign || busy} onClick={() => {
                    void (async () => {
                      if (!(await confirmAction(t('确认撤销对该提案的批准？', 'Revoke approval of this proposal?'), { danger: true }))) return;
                      update(p, { active_approvals_to_remove: [s.viewed!.id] });
                    })();
                  }}>{t('撤销批准', 'Revoke')}</button> : null}
                  {p.approvedOwner ? <button type="button" className="ghost" data-testid="proposal-revoke-owner" disabled={!s.canSign || busy} onClick={() => {
                    void (async () => {
                      if (!(await confirmAction(t('确认撤销 owner 批准？', 'Revoke owner approval?'), { danger: true }))) return;
                      update(p, { owner_approvals_to_remove: [s.viewed!.id] });
                    })();
                  }}>{t('撤销 owner 批准', 'Revoke owner')}</button> : null}
                  {p.canDelete ? <button type="button" className="danger" data-testid="proposal-delete" disabled={!s.canSign || busy} onClick={() => {
                    void (async () => {
                      if (!(await confirmAction(t('确认删除提案？', 'Delete this proposal?'), { danger: true }))) return;
                      void run([['proposal_delete', { fee: FEE, fee_paying_account: s.viewed!.id, using_owner_authority: false, proposal: p.id, extensions: [] }]]);
                    })();
                  }}>{t('删除', 'Delete')}</button> : null}
                  {p.canDeleteOwner ? <button type="button" className="danger" data-testid="proposal-delete-owner" disabled={!s.canSign || busy} onClick={() => {
                    void (async () => {
                      if (!(await confirmAction(t('确认以所有者权限删除提案？', 'Delete this proposal with owner authority?'), { danger: true }))) return;
                      void run([['proposal_delete', { fee: FEE, fee_paying_account: s.viewed!.id, using_owner_authority: true, proposal: p.id, extensions: [] }]]);
                    })();
                  }}>{t('以所有者删除', 'Delete as owner')}</button> : null}
                </div>
                ) : null}
              </div>
            ))}
          </div>
          <Pager page={safePage} pages={pages} onChange={setPage} />
          {err ? <div className="banner bad">{err}</div> : null}
        </section>
      ) : <ProposalCreate busy={busy} setBusy={setBusy} err={err} setErr={setErr} />}
    </div>
  );
}

function ProposalCreate({ busy, setBusy, err, setErr }: { busy: boolean; setBusy: (v: boolean) => void; err: string | null; setErr: (v: string | null) => void }) {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [kind, setKind] = useState<'transfer' | 'authority' | 'issue' | 'reserve' | 'override' | 'settle' | 'vesting' | 'committee' | 'other'>('transfer');
  const [issueTo, setIssueTo] = useState('');
  const [ovFrom, setOvFrom] = useState('');
  const [vestingId, setVestingId] = useState('');
  const [vestingRows, setVestingRows] = useState<VestingRowView[]>([]);
  const [committeeUrl, setCommitteeUrl] = useState('');
  const [otherName, setOtherName] = useState('limit_order_cancel');
  const [otherJson, setOtherJson] = useState('{\n  "fee_paying_account": "",\n  "order": "1.7.0",\n  "extensions": []\n}');
  const [from, setFrom] = useState(s.viewed?.name ?? '');
  const [to, setTo] = useState('');
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [amount, setAmount] = useState('');
  const [days, setDays] = useState('3');
  const [review, setReview] = useState('');
  const [reviewTouched, setReviewTouched] = useState(false);
  const [target, setTarget] = useState('');
  const [owner, setOwner] = useState<Authority | null>(null);
  const [active, setActive] = useState<Authority | null>(null);
  const [loaded, setLoaded] = useState<{ id: string; name: string; owner: Authority; active: Authority } | null>(null);
  const [params, setParams] = useState<{ maxLifetime: number; committeeReview: number; headTime: string } | null>(null);

  useEffect(() => { void loadProposalParams().then(setParams).catch(() => setParams(null)); }, [s.network]);
  useEffect(() => { if (s.viewed && !from) setFrom(s.viewed.name); }, [s.viewed?.name]);
  useEffect(() => {
    if (!s.viewed || kind !== 'vesting') { setVestingRows([]); return; }
    void loadVestingBalances(manageChain, s.viewed.id).then((book) => setVestingRows(book.rows.filter((r) => BigInt(r.total) > 0n)), () => setVestingRows([]));
  }, [s.viewed?.id, s.network, s.refreshKey, kind]);
  const committeeTarget = kind === 'authority'
    ? loaded?.id === '1.2.0' || loaded?.name === 'committee-account'
    : ['committee-account', '1.2.0'].includes(from.trim().toLowerCase());
  useEffect(() => {
    if (reviewTouched) return;
    if (committeeTarget && params) setReview(String(params.committeeReview));
    else setReview(kind === 'authority' ? String(PROPOSAL_AUTHORITY_REVIEW) : '');
  }, [kind, committeeTarget, params, reviewTouched]);

  const loadTarget = async () => {
    setErr(null);
    try {
      const acc = await lookupAccount(target.trim() || s.viewed?.name || '');
      if (!acc) throw new Error(t('找不到账户', 'Account not found'));
      const obj = await loadAccountObject(acc.id);
      const nextOwner = cloneAuthority(obj.owner as Authority);
      const nextActive = cloneAuthority(obj.active as Authority);
      setLoaded({ id: acc.id, name: acc.name, owner: nextOwner, active: nextActive });
      setOwner(cloneAuthority(nextOwner));
      setActive(cloneAuthority(nextActive));
    } catch (e) { setErr((e as Error).message); }
  };

  const submit = async () => {
    if (!s.viewed) return;
    setBusy(true); setErr(null);
    try {
      if (!params) throw new Error(t('正在读取链上参数，请稍候', 'Loading chain parameters, try again'));
      const d = Number(days);
      if (!Number.isFinite(d) || d <= 0) throw new Error(t('有效期必须大于 0 天', 'Lifetime must be > 0 days'));
      const life = Math.round(d * 86400);
      if (life > params.maxLifetime) throw new Error(t(`有效期最长 ${Math.floor(params.maxLifetime / 86400)} 天`, `Max lifetime ${Math.floor(params.maxLifetime / 86400)} days`));
      const rv = review.trim() === '' ? null : Number(review);
      if (rv != null && (!Number.isInteger(rv) || rv < 0)) throw new Error(t('审核期必须是非负整数（秒）', 'Review period must be a non-negative integer (seconds)'));
      if (rv != null && rv >= life) throw new Error(t('审核期必须短于有效期', 'Review period must be shorter than the lifetime'));
      let inner: [string, Record<string, unknown>];
      if (kind === 'transfer') {
        const f = await lookupAccount(from);
        if (!f) throw new Error(t('找不到付款账户', 'Payer account not found'));
        const r = await lookupAccount(to);
        if (!r) throw new Error(t('找不到收款账户', 'Recipient not found'));
        if (!asset) throw new Error(t('请选择资产', 'Choose an asset'));
        const amt = parseAmount(amount, asset.precision);
        if (amt <= 0n) throw new Error(t('数量必须大于 0', 'Amount must be greater than 0'));
        inner = ['transfer', { fee: FEE, from: f.id, to: r.id, amount: { amount: amt.toString(), asset_id: asset.id }, extensions: [] }];
      } else if (kind === 'authority') {
        if (!loaded || !owner || !active) throw new Error(t('请先读取要修改的账户', 'Load the account first'));
        validateAuthority(owner, { prefix: s.network === 'testnet' ? 'TEST' : 'BTS', label: 'owner', selfId: loaded.id });
        validateAuthority(active, { prefix: s.network === 'testnet' ? 'TEST' : 'BTS', label: 'active', selfId: loaded.id });
        const op: Record<string, unknown> = { fee: FEE, account: loaded.id, extensions: [] };
        if (!sameAuthority(owner, loaded.owner)) op.owner = canonicalAuthority(owner);
        if (!sameAuthority(active, loaded.active)) op.active = canonicalAuthority(active);
        if (!op.owner && !op.active) throw new Error(t('权限没有任何修改', 'No authority changes'));
        inner = ['account_update', op];
      } else if (kind === 'issue') {
        if (!asset) throw new Error(t('请选择资产', 'Choose an asset'));
        const r = await lookupAccount(issueTo);
        if (!r) throw new Error(t('找不到接收账户', 'Recipient not found'));
        inner = ['asset_issue', { fee: FEE, issuer: s.viewed.id, asset_to_issue: { amount: parseAmount(amount, asset.precision).toString(), asset_id: asset.id }, issue_to_account: r.id, extensions: [] }];
      } else if (kind === 'reserve') {
        if (!asset) throw new Error(t('请选择资产', 'Choose an asset'));
        inner = ['asset_reserve', { fee: FEE, payer: s.viewed.id, amount_to_reserve: { amount: parseAmount(amount, asset.precision).toString(), asset_id: asset.id }, extensions: [] }];
      } else if (kind === 'override') {
        if (!asset) throw new Error(t('请选择资产', 'Choose an asset'));
        const f = await lookupAccount(ovFrom);
        const r = await lookupAccount(to);
        if (!f || !r) throw new Error(t('找不到账户', 'Account not found'));
        inner = ['override_transfer', { fee: FEE, issuer: s.viewed.id, from: f.id, to: r.id, amount: { amount: parseAmount(amount, asset.precision).toString(), asset_id: asset.id }, extensions: [] }];
      } else if (kind === 'settle') {
        if (!asset) throw new Error(t('请选择资产', 'Choose an asset'));
        inner = ['asset_settle', { fee: FEE, account: s.viewed.id, amount: { amount: parseAmount(amount, asset.precision).toString(), asset_id: asset.id }, extensions: [] }];
      } else if (kind === 'vesting') {
        if (!asset) throw new Error(t('请选择资产', 'Choose an asset'));
        if (!/^1\.13\.\d+$/.test(vestingId.trim())) throw new Error(t('请从当前账户的锁仓余额中选择一条', 'Choose a vesting balance from this account'));
        const vestingRow = vestingRows.find((r) => r.id === vestingId.trim());
        if (!vestingRow) throw new Error(t('请从当前账户的锁仓余额中选择一条', 'Choose a vesting balance from this account'));
        const withdrawRaw = parseVestingWithdrawAmount(amount, asset.precision, BigInt(vestingRow.withdrawable || '0'));
        inner = ['vesting_balance_withdraw', { fee: FEE, vesting_balance: vestingId.trim(), owner: s.viewed.id, amount: { amount: withdrawRaw.toString(), asset_id: asset.id } }];
      } else if (kind === 'committee') {
        inner = ['committee_member_create', { fee: FEE, committee_member_account: s.viewed.id, url: committeeUrl.trim() }];
      } else {
        const name = otherName.trim();
        if (!(PROPOSABLE_OPS as readonly string[]).includes(name) || !OPS_BY_NAME.has(name)) throw new Error(t('该操作不能放进提案', 'This operation cannot be proposed'));
        let parsed: Record<string, unknown>;
        try { parsed = JSON.parse(otherJson) as Record<string, unknown>; } catch { throw new Error(t('操作内容不是有效的 JSON', 'Operation body is not valid JSON')); }
        inner = [name, { fee: FEE, extensions: [], ...parsed }];
      }
      const data: Record<string, unknown> = {
        fee: FEE, fee_paying_account: s.viewed.id, expiration_time: expirationFromHead(params.headTime, life),
        proposed_ops: [{ op: inner }], extensions: [],
      };
      if (rv != null) data.review_period_seconds = rv;
      await s.sign([['proposal_create', data]]);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <section className="card stack">
      <p className="muted">{t('把操作包装成提案，由多签账户的成员分别批准。当前账户支付手续费。', 'Wrap an operation in a proposal for multi-sig members to approve. This account pays the fee.')}</p>
      <CapsuleTabs value={kind} onChange={setKind} items={[
        ['transfer', t('转账', 'Transfer')], ['authority', t('修改账户权限', 'Change permissions')],
        ['issue', t('发行资产', 'Issue asset')], ['reserve', t('销毁资产', 'Reserve asset')],
        ['override', t('强制转移', 'Override transfer')], ['settle', t('强制清算', 'Settle')],
        ['vesting', t('提取锁仓', 'Withdraw vesting')], ['committee', t('注册理事会', 'Committee')],
        ['other', t('其他操作（操作名 + JSON）', 'Other (name + JSON)')],
      ]} />
      {kind === 'transfer' ? (
        <>
          <TextField label={t('付款账户（通常是多签账户）', 'From (usually the multi-sig account)')} value={from} onChange={setFrom} testid="proposal-from" />
          <TextField label={t('收款账户', 'To')} value={to} onChange={setTo} testid="proposal-to" />
          <AssetPickerField label={t('资产', 'Asset')} value={asset} onChange={setAsset} testid="proposal-asset" />
          <AmountField label={t('数量', 'Amount')} value={amount} onChange={setAmount} unit={asset?.symbol} icon={asset?.symbol} testid="proposal-amount" />
        </>
      ) : kind === 'issue' || kind === 'reserve' || kind === 'settle' ? (
        <>
          <AssetPickerField label={t('资产', 'Asset')} value={asset} onChange={setAsset} />
          <AmountField label={t('数量', 'Amount')} value={amount} onChange={setAmount} unit={asset?.symbol} icon={asset?.symbol} />
          {kind === 'issue' ? <TextField label={t('接收账户', 'Recipient')} value={issueTo} onChange={setIssueTo} /> : null}
        </>
      ) : kind === 'override' ? (
        <>
          <AssetPickerField label={t('资产', 'Asset')} value={asset} onChange={setAsset} />
          <TextField label={t('从账户', 'From')} value={ovFrom} onChange={setOvFrom} />
          <TextField label={t('到账户', 'To')} value={to} onChange={setTo} />
          <AmountField label={t('数量', 'Amount')} value={amount} onChange={setAmount} unit={asset?.symbol} icon={asset?.symbol} />
        </>
      ) : kind === 'vesting' ? (
        <>
          <p className="muted">{t('从当前账户的锁仓余额中选择，不必手填 1.13.x。', 'Choose from this account’s vesting balances. You do not need to type a 1.13.x id.')}</p>
          <div className="picker" data-testid="proposal-vesting-list">
            {vestingRows.length === 0 ? <EmptyState text={t('当前账户没有锁仓余额。', 'This account has no vesting balances.')} testid="proposal-vesting-empty" /> : vestingRows.map((r) => (
              <button key={r.id} type="button" className={`pick-row ${vestingId === r.id ? 'on' : ''}`} data-testid="proposal-vesting-row" onClick={() => {
                setVestingId(r.id);
                setAmount(formatAmount(r.withdrawable, r.precision).replace(/,/g, ''));
                void lookupAsset(r.assetId).then((a) => { if (a) setAsset({ id: a.id, symbol: a.symbol, precision: a.precision }); }).catch(() => setAsset({ id: r.assetId, symbol: r.symbol, precision: r.precision }));
              }}>
                <AssetIcon symbol={r.symbol} />
                <div>
                  <div className="row-title">{r.symbol} · {formatAmount(r.withdrawable, r.precision)}</div>
                  <div className="row-sub">{r.id} · {t('总额', 'Total')} {formatAmount(r.total, r.precision)}</div>
                </div>
              </button>
            ))}
          </div>
          <AmountField label={t('数量', 'Amount')} value={amount} onChange={(v) => {
            const row = vestingRows.find((r) => r.id === vestingId);
            if (!row || !asset || !v.trim()) { setAmount(v); return; }
            try {
              parseVestingWithdrawAmount(v, asset.precision, BigInt(row.withdrawable || '0'));
              setAmount(v);
            } catch (e) {
              if (/超过当前可提取数量/.test((e as Error).message)) {
                setAmount(formatAmount(row.withdrawable, row.precision).replace(/,/g, ''));
                return;
              }
              setAmount(v);
            }
          }} unit={asset?.symbol} icon={asset?.symbol} />
        </>
      ) : kind === 'committee' ? (
        <TextField label={t('网址', 'URL')} value={committeeUrl} onChange={setCommitteeUrl} />
      ) : kind === 'authority' ? (
        <>
          <TextField label={t('要修改的账户', 'Account to change')} value={target} onChange={setTarget} placeholder={s.viewed?.name} testid="proposal-target" />
          <div className="actions"><button type="button" className="ghost" data-testid="proposal-target-load" onClick={() => void loadTarget()}>{t('读取', 'Load')}</button></div>
          {loaded && owner && active ? (
            <>
              <div className="hero-id"><AccountAvatar name={loaded.name} size={40} /><div><div className="row-title">{loaded.name}</div><div className="row-sub">{loaded.id}</div></div></div>
              <AuthEditor label={t('活跃权限', 'Active')} value={active} onChange={setActive} />
              <AuthEditor label={t('所有者权限', 'Owner')} value={owner} onChange={setOwner} />
            </>
          ) : null}
        </>
      ) : (
        <>
          <TextField label={t('操作名称', 'Operation name')} value={otherName} onChange={setOtherName} testid="proposal-op-name" placeholder="limit_order_cancel" />
          <label className="amount-field">
            <span className="amount-label">{t('操作内容（JSON）', 'Operation body (JSON)')}</span>
            <textarea className="json-input" data-testid="proposal-op-json" value={otherJson} onChange={(e) => setOtherJson(e.target.value)} rows={8} />
          </label>
          <p className="small muted">{t('可填写链上允许放入提案的操作。手续费字段可省略，页面会补上。', 'Enter an operation the chain allows in a proposal. The fee field can be omitted.')}</p>
        </>
      )}
      <div className="two-col">
        <AmountField label={t('有效期（天）', 'Lifetime (days)')} value={days} onChange={setDays} testid="proposal-days" tip={gloss(t, 'proposalLifetime')} />
        <AmountField label={t('审核期（秒，可选）', 'Review (s, optional)')} value={review} onChange={(v) => { setReview(v); setReviewTouched(true); }} testid="proposal-review" tip={gloss(t, 'reviewPeriod')} />
      </div>
      {committeeTarget && (params?.committeeReview ?? 0) > 0 ? <p className="small muted">{t(`涉及理事会账户，审核期至少 ${params?.committeeReview} 秒。`, `Committee account: review period of at least ${params?.committeeReview} s is required.`)}</p> : null}
      {kind === 'authority' && !committeeTarget ? <p className="small muted">{t('修改权限默认审核期 1 小时。批准足够后链上自动执行。', 'Permission changes default to a 1 hour review. The proposal executes once approvals are enough.')}</p> : null}
      {kind === 'transfer' && !committeeTarget ? <p className="small muted">{t('批准足够后链上自动执行。', 'The proposal executes once approvals are enough.')}</p> : null}
      {err ? <div className="banner bad">{err}</div> : null}
      <div className="actions"><button type="button" className="primary" data-testid="proposal-continue" disabled={!s.canSign || busy} onClick={() => void submit()}>{submitText}</button></div>
      <SubmitHint hint={!s.canSign ? s.signHint : null} />
    </section>
  );
}
