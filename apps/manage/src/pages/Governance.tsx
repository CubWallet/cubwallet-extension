import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { TICKET_TYPES } from '../../../../src/lib/defi-ops';
import { buildVotingOptions, diffVotes, isSelfVoting, PROXY_TO_SELF, type VoteKind } from '../../../../src/lib/voting';
import { existingWorkerVotes } from '../../../../src/lib/workers';
import { buildWitnessCreate, buildWitnessUpdate } from '../../../../src/lib/witness-ops';
import { VESTING_KIND_LABEL } from '../../../../src/lib/vesting';
import { loadAccountTickets, loadVestingBalances, type VestingRowView } from '../../../../src/background/extra-data';
import { loadVotingInfo, loadWitnessAccount, lookupWitnessOrCommittee } from '../../../../src/background/defi-data';
import type { VoteCandidate, VotingInfo, WitnessAccountView } from '../../../../src/lib/messages';
import type { TicketChoice } from '../../../../src/lib/pickers';
import { AmountField, AssetIcon, CapsuleTabs, CheckRow, Pager, SubmitHint, TextField } from '../components/ui';
import { manageChain } from '../lib/chain-client';
import { lookupAccount, lookupAsset, type AssetRef } from '../lib/data';
import { formatProposalExpiration } from '../../../../src/lib/proposal-wrap';
import { useT } from '../lib/i18n';
import { clampPage, matchesQuery, pageCount, pageSlice } from '../lib/list';
import { useSession } from '../lib/session';
import { FEE } from '../lib/wallet';
import { buildCommitteeMemberCreate, buildVestingBalanceCreate, buildWorkerCreate, toChainTime, vestingPolicy, workerInitializer, type VestingPolicyKind, type WorkerInitKind } from '../lib/ops-build';

type Tab = 'voting' | 'tickets' | 'witness' | 'vesting' | 'committee' | 'worker';

export function GovernancePage() {
  const t = useT();
  const s = useSession();
  const modes: Tab[] = ['tickets', 'witness', 'vesting', 'voting', 'committee', 'worker'];
  const initial: Tab = modes.includes(s.route.mode as Tab) ? s.route.mode as Tab : 'voting';
  const [tab, setTab] = useState<Tab>(initial);
  useEffect(() => {
    if (modes.includes(s.route.mode as Tab)) setTab(s.route.mode as Tab);
  }, [s.route.mode]);
  return (
    <div className="stack" data-testid="page-governance">
      <section className="card">
        <div className="page-head"><h2>{t('治理', 'Governance')}</h2></div>
        <CapsuleTabs value={tab} onChange={setTab} items={[['voting', t('投票', 'Voting')], ['tickets', t('锁仓票', 'Lock tickets')], ['witness', t('见证人', 'Witness')], ['vesting', t('锁仓余额', 'Vesting balances')], ['committee', t('理事会', 'Committee')], ['worker', t('预算项目', 'Workers')]]} testid="gov-tabs" />
      </section>
      {tab === 'voting' ? <VotingPanel /> : null}
      {tab === 'tickets' ? <TicketsPanel /> : null}
      {tab === 'witness' ? <WitnessPanel /> : null}
      {tab === 'vesting' ? <VestingPanel /> : null}
      {tab === 'committee' ? <CommitteePanel /> : null}
      {tab === 'worker' ? <WorkerPanel /> : null}
    </div>
  );
}

function VotingPanel() {
  const t = useT();
  const s = useSession();
  const [info, setInfo] = useState<VotingInfo | null>(null);
  const [votes, setVotes] = useState<string[]>([]);
  const [useProxy, setUseProxy] = useState(false);
  const [proxy, setProxy] = useState('');
  const [qW, setQW] = useState('');
  const [qC, setQC] = useState('');
  const [qWorker, setQWorker] = useState('');
  const [pageW, setPageW] = useState(0);
  const [pageC, setPageC] = useState(0);
  const [pageK, setPageK] = useState(0);
  const [extraW, setExtraW] = useState<VoteCandidate[]>([]);
  const [extraC, setExtraC] = useState<VoteCandidate[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!s.viewed) return;
    void loadVotingInfo(manageChain, s.viewed.id).then((v) => {
      setInfo(v);
      setVotes([...(v.options.votes ?? [])]);
      const self = isSelfVoting(v.options.voting_account, s.viewed!.id);
      setUseProxy(!self);
      setProxy(self ? '' : (v.proxyName || v.options.voting_account));
    }, (e) => setErr((e as Error).message));
  }, [s.viewed?.id, s.network, s.refreshKey]);

  const toggle = (id: string) => setVotes((v) => v.includes(id) ? v.filter((x) => x !== id) : [...v, id]);
  const search = (kind: 'witness' | 'committee', q: string) => void lookupWitnessOrCommittee(manageChain, kind, q).then((r) => kind === 'witness' ? setExtraW(r) : setExtraC(r), () => {});

  const witnesses = useMemo(() => {
    const seen = new Set<string>();
    return [...(info?.witnesses ?? []), ...extraW].filter((x) => { if (seen.has(x.voteId)) return false; seen.add(x.voteId); return matchesQuery(qW, x.name, x.voteId, x.accountId); });
  }, [info, extraW, qW]);
  const committee = useMemo(() => {
    const seen = new Set<string>();
    return [...(info?.committee ?? []), ...extraC].filter((x) => { if (seen.has(x.voteId)) return false; seen.add(x.voteId); return matchesQuery(qC, x.name, x.voteId, x.accountId); });
  }, [info, extraC, qC]);
  const workers = useMemo(() => (info?.workers ?? []).filter((w) => matchesQuery(qWorker, w.name, w.accountName, w.url, w.voteFor, w.id)), [info, qWorker]);

  const submit = async () => {
    if (!s.viewed || !info) return;
    setBusy(true); setErr(null);
    try {
      let votingAccount = PROXY_TO_SELF;
      if (useProxy) {
        const acc = await lookupAccount(proxy);
        if (!acc) throw new Error(t('找不到该代理账户', 'Proxy account not found'));
        votingAccount = acc.id;
      }
      const opts = buildVotingOptions(info.options, { votingAccount, votes });
      await s.sign([['account_update', { fee: FEE, account: s.viewed.id, new_options: opts, extensions: [] }]]);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const names: Record<string, { name: string; kind: VoteKind }> = {};
  for (const x of [...(info?.witnesses ?? []), ...extraW]) names[x.voteId] = { name: x.name, kind: 'witness' };
  for (const x of [...(info?.committee ?? []), ...extraC]) names[x.voteId] = { name: x.name, kind: 'committee' };
  for (const w of info?.workers ?? []) if (w.voteFor) names[w.voteFor] = { name: w.name || w.accountName || w.id, kind: 'worker' };
  const diff = info ? diffVotes(info.options.votes ?? [], votes, names) : null;

  return (
    <section className="card stack" data-testid="gov-voting">
      {info ? (
        <>
          <dl className="kv" data-testid="vote-power">
            <dt>{t('投票权（含锁仓票）', 'Voting power (incl. tickets)')}</dt><dd>{formatAmount(info.power.total, 5)} BTS</dd>
            <dt>{t('余额 / 挂单中 / 锁仓票', 'Balance / in orders / tickets')}</dt>
            <dd>{formatAmount(info.power.balance, 5)} / {formatAmount(info.power.inOrders, 5)} / {formatAmount(info.power.tickets, 5)}</dd>
          </dl>
          <CheckRow checked={useProxy} onChange={() => setUseProxy((v) => !v)} title={t('将投票权委托给代理', 'Delegate voting to a proxy')} testid="vote-use-proxy" />
          {useProxy ? <TextField label={t('代理账户', 'Proxy account')} value={proxy} onChange={setProxy} testid="vote-proxy" /> : (
            <>
              <h3>{t('见证人', 'Witnesses')}</h3>
              <TextField label={t('搜索见证人', 'Search witnesses')} value={qW} onChange={(v) => { setQW(v); setPageW(0); }} testid="vote-search-witness" />
              <div className="actions"><button type="button" className="ghost" onClick={() => search('witness', qW)}>{t('搜索链上见证人', 'Search chain witnesses')}</button></div>
              <div className="picker" data-testid="vote-list-witness" style={{ maxHeight: 'none' }}>
                {pageSlice(witnesses, clampPage(pageW, witnesses.length)).map((x) => (
                  <CheckRow key={x.voteId} checked={votes.includes(x.voteId)} onChange={() => toggle(x.voteId)} title={x.name} sub={`${x.accountId} · ${x.voteId} · ${t('得票', 'votes')} ${formatAmount(x.totalVotes, 5)}`} tag={x.active ? t('在任', 'active') : undefined} testid="vote-witness" />
                ))}
              </div>
              <Pager page={clampPage(pageW, witnesses.length)} pages={pageCount(witnesses.length)} onChange={setPageW} />
              <h3>{t('理事会', 'Committee')}</h3>
              <TextField label={t('搜索理事', 'Search committee')} value={qC} onChange={(v) => { setQC(v); setPageC(0); }} testid="vote-search-committee" />
              <div className="actions"><button type="button" className="ghost" onClick={() => search('committee', qC)}>{t('搜索链上理事', 'Search chain committee')}</button></div>
              <div className="picker" data-testid="vote-list-committee" style={{ maxHeight: 'none' }}>
                {pageSlice(committee, clampPage(pageC, committee.length)).map((x) => (
                  <CheckRow key={x.voteId} checked={votes.includes(x.voteId)} onChange={() => toggle(x.voteId)} title={x.name} sub={`${x.accountId} · ${x.voteId} · ${t('得票', 'votes')} ${formatAmount(x.totalVotes, 5)}`} tag={x.active ? t('在任', 'active') : undefined} testid="vote-committee" />
                ))}
              </div>
              <Pager page={clampPage(pageC, committee.length)} pages={pageCount(committee.length)} onChange={setPageC} />
              <h3>{t('预算项目', 'Workers')}</h3>
              <p className="small muted">{t('本期剩余预算', 'Budget left this period')} {formatAmount(info.workerBudget || '0', 5)} BTS</p>
              {info.workersNote ? <div className="banner">{info.workersNote}</div> : null}
              <TextField label={t('搜索预算项目', 'Search workers')} value={qWorker} onChange={(v) => { setQWorker(v); setPageK(0); }} testid="vote-search-worker" />
              <div className="picker" data-testid="vote-list-worker" style={{ maxHeight: 'none' }}>
                {pageSlice(workers, clampPage(pageK, workers.length)).map((w) => (
                  <CheckRow key={w.id} checked={votes.includes(w.voteFor)} onChange={() => toggle(w.voteFor)} title={w.name || w.accountName || w.id} sub={`${t('日薪', 'Daily')} ${formatAmount(w.dailyPay, 5)} BTS · ${w.voteFor}`} tag={w.funded ? t('拨款中', 'funded') : undefined} testid="vote-worker" />
                ))}
                {existingWorkerVotes(votes).filter((id) => !info.workers.some((w) => w.voteFor === id)).map((id) => (
                  <CheckRow key={id} checked={votes.includes(id)} onChange={() => toggle(id)} title={t('已有预算项目票', 'Existing worker vote')} sub={id} />
                ))}
              </div>
              <Pager page={clampPage(pageK, workers.length)} pages={pageCount(workers.length)} onChange={setPageK} />
            </>
          )}
          {diff ? <p className="small muted">{t('新增', 'Added')} {diff.added.map((r) => r.name).join(', ') || t('无', 'none')} · {t('移除', 'Removed')} {diff.removed.map((r) => r.name).join(', ') || t('无', 'none')}</p> : null}
        </>
      ) : <p className="muted">{t('正在读取投票数据…', 'Loading voting data…')}</p>}
      {err ? <div className="banner bad">{err}</div> : null}
      <div className="actions"><button type="button" className="primary" data-testid="vote-continue" disabled={!s.canSign || busy || !info} onClick={() => void submit()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
    </section>
  );
}

function TicketsPanel() {
  const t = useT();
  const s = useSession();
  const [mode, setMode] = useState<'create' | 'update'>('create');
  const [tickets, setTickets] = useState<TicketChoice[]>([]);
  const [ticketId, setTicketId] = useState('');
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [amount, setAmount] = useState('');
  const [target, setTarget] = useState('1');
  const selected = tickets.find((tk) => tk.id === ticketId) ?? null;
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void lookupAsset('BTS').then((a) => { if (a) setAsset({ id: a.id, symbol: a.symbol, precision: a.precision }); }).catch(() => {});
  }, [s.network]);
  useEffect(() => {
    if (!s.viewed) { setTickets([]); return; }
    void loadAccountTickets(manageChain, s.viewed.id).then((r) => setTickets(r.tickets), () => setTickets([]));
  }, [s.viewed?.id, s.network, s.refreshKey]);

  const shown = tickets.filter((tk) => matchesQuery(query, tk.id, tk.assetId, String(tk.currentType)));
  useEffect(() => {
    if (mode !== 'update' || !selected) return;
    const next = TICKET_TYPES.find((x) => x.id !== selected.targetType && x.id !== 4)?.id
      ?? TICKET_TYPES.find((x) => x.id !== selected.targetType)?.id
      ?? 0;
    setTarget(String(next));
  }, [mode, selected?.id, selected?.currentType]);
  const submit = async () => {
    if (!s.viewed || !asset) return;
    setBusy(true); setErr(null);
    try {
      if (asset.id !== '1.3.0') throw new Error(t('锁仓票只能使用 BTS', 'Lock tickets can only use BTS'));
      if (mode === 'create') {
        await s.sign([['ticket_create', {
          fee: FEE, account: s.viewed.id, target_type: Number(target),
          amount: { amount: parseAmount(amount, asset.precision).toString(), asset_id: '1.3.0' }, extensions: [],
        }]]);
      } else {
        if (!selected) throw new Error(t('请选择一张锁仓票', 'Choose a ticket'));
        if (selected.currentType === 4) throw new Error(t('永久锁定的票不能修改', 'A forever-locked ticket cannot be updated'));
        if (Number(target) === selected.targetType) throw new Error(t('目标类型必须与当前目标不同', 'The target type must change'));
        await s.sign([['ticket_update', {
          fee: FEE, ticket: ticketId.trim(), account: s.viewed.id, target_type: Number(target),
          amount_for_new_target: amount.trim() ? { amount: parseAmount(amount, asset.precision).toString(), asset_id: '1.3.0' } : undefined,
          extensions: [],
        }]]);
      }
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <section className="card stack" data-testid="gov-tickets">
      <CapsuleTabs value={mode} onChange={setMode} items={[['create', t('新建锁仓', 'New lock')], ['update', t('修改票', 'Update ticket')]]} />
      {mode === 'update' ? (
        <>
          <TextField label={t('搜索我的投票票', 'Search your tickets')} value={query} onChange={(v) => { setQuery(v); setPage(0); }} />
          <div className="picker" data-testid="lock-tickets" style={{ maxHeight: 'none' }}>
            {pageSlice(shown, clampPage(page, shown.length)).map((tk) => (
              <button key={tk.id} type="button" className={`pick-row ${ticketId === tk.id ? 'on' : ''} ${tk.currentType === 4 ? 'disabled' : ''}`} disabled={tk.currentType === 4} onClick={() => setTicketId(tk.id)}>
                <AssetIcon symbol="BTS" />
                <div>
                  <div className="row-title">{t(TICKET_TYPES.find((x) => x.id === tk.currentType)?.zh ?? '票', TICKET_TYPES.find((x) => x.id === tk.currentType)?.en ?? 'Ticket')} · {formatAmount(tk.amount, 5)}</div>
                  <div className="row-sub">{tk.id} · {tk.status || t('状态未知', 'Unknown status')}{tk.currentType !== tk.targetType ? ` · ${t('目标', 'Target')} ${t(TICKET_TYPES.find((x) => x.id === tk.targetType)?.zh ?? '', TICKET_TYPES.find((x) => x.id === tk.targetType)?.en ?? '')}` : ''}{tk.nextTypeDowngradeTime ? ` · ${t('下次变更', 'Next change')} ${formatProposalExpiration(tk.nextTypeDowngradeTime).local}` : ''}{tk.currentType === 4 ? ` · ${t('永久锁定，不能修改', 'Locked forever, cannot update')}` : ''}</div>
                </div>
              </button>
            ))}
          </div>
          <Pager page={clampPage(page, shown.length)} pages={pageCount(shown.length)} onChange={setPage} />
        </>
      ) : null}
      <CapsuleTabs value={target} onChange={setTarget} items={TICKET_TYPES.filter((x) => (mode === 'update' || x.id !== 0) && (mode !== 'update' || !selected || x.id !== selected.targetType)).map((x) => [String(x.id), t(x.zh, x.en)])} />
      <p className="small muted">{t('锁仓票资产固定为 BTS。', 'Lock tickets always use BTS.')} {asset ? `${asset.symbol} ${asset.id}` : ''}</p>
      <AmountField label={mode === 'update' && !amount ? t('数量（可选，转入新目标）', 'Amount (optional, move to new target)') : t('数量', 'Amount')} value={amount} onChange={setAmount} unit="BTS" icon="BTS" testid="lock-amount" />
      <p className="small muted">{t('提前将锁仓改为活期需要等待解锁期。永久锁定无法再解锁。', 'Changing a lock back to liquid requires a waiting period. A forever lock cannot be unlocked.')}</p>
      {err ? <div className="banner bad">{err}</div> : null}
      <div className="actions"><button type="button" className="primary" data-testid="lock-continue" disabled={!s.canSign || busy || (mode === 'create' && !amount) || (mode === 'update' && (!ticketId || selected?.currentType === 4))} onClick={() => void submit()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
      <SubmitHint hint={!s.canSign ? s.signHint : mode === 'create' && !amount ? t('请填写锁仓数量。', 'Enter the lock amount.') : mode === 'update' && !ticketId ? t('请选择一张可修改的锁仓票。', 'Choose a ticket that can be updated.') : null} />
    </section>
  );
}

function WitnessPanel() {
  const t = useT();
  const s = useSession();
  const prefix = s.network === 'testnet' ? 'TEST' : 'BTS';
  const [view, setView] = useState<WitnessAccountView | null>(null);
  const [url, setUrl] = useState('');
  const [signingKey, setSigningKey] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const reload = () => {
    if (!s.viewed) { setView(null); setLoading(false); return; }
    setLoading(true); setErr(null);
    void loadWitnessAccount(manageChain, s.viewed.id).then((v) => {
      setView(v);
      setUrl(v.witness?.url ?? '');
      setSigningKey(v.witness?.signingKey ?? '');
    }, (e) => { setView(null); setErr((e as Error).message); }).finally(() => setLoading(false));
  };
  useEffect(() => { reload(); }, [s.viewed?.id, s.network, s.refreshKey]);
  const witness = view?.witness ?? null;
  const submit = async () => {
    if (!s.viewed || !view) return;
    setBusy(true); setErr(null);
    try {
      const op = witness
        ? buildWitnessUpdate({ accountId: s.viewed.id, witnessId: witness.id, currentUrl: witness.url, currentSigningKey: witness.signingKey, url, signingKey, prefix })
        : buildWitnessCreate({ accountId: s.viewed.id, url, signingKey, prefix });
      await s.sign([op]);
      reload();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <section className="card stack" data-testid="gov-witness">
      {loading ? <p className="muted">{t('正在读取见证人信息…', 'Loading witness information…')}</p> : null}
      {!loading && err && !view ? <div className="banner bad">{err}</div> : null}
      {view && !witness && !view.isLifetime ? (
        <div data-testid="witness-need-ltm">
          <p>{t('创建见证人需要终身会员。请先到账户权限页完成升级。', 'Creating a witness requires a lifetime membership. Upgrade on the permissions page first.')}</p>
          <div className="actions"><button type="button" className="ghost" onClick={() => s.go('permissions', { mode: 'ltm' })}>{t('去升级终身会员', 'Upgrade to lifetime member')}</button></div>
        </div>
      ) : null}
      {view && (witness || view.isLifetime) ? (
        <>
          {witness ? (
            <dl className="kv" data-testid="witness-current">
              <dt>{t('见证人', 'Witness')}</dt><dd>{witness.id}</dd>
              <dt>{t('当前网址', 'Current URL')}</dt><dd>{witness.url || t('（空）', '(empty)')}</dd>
              <dt>{t('当前出块签名公钥', 'Current block-signing key')}</dt><dd className="mono-secret">{witness.signingKey}</dd>
            </dl>
          ) : <p className="muted">{t('这个账户还不是见证人。填写网址和出块签名公钥即可创建。', 'This account is not a witness yet. Enter a URL and the block-signing public key to create one.')}</p>}
          <TextField label={t('网址', 'URL')} value={url} onChange={setUrl} testid="witness-url" placeholder="https://" />
          <TextField label={t('出块签名公钥', 'Block-signing public key')} value={signingKey} onChange={setSigningKey} testid="witness-key" placeholder={`${prefix}…`} />
          {err ? <div className="banner bad">{err}</div> : null}
          <div className="actions"><button type="button" className="primary" data-testid="witness-continue" disabled={!s.canSign || busy} onClick={() => void submit()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
        </>
      ) : null}
    </section>
  );
}

function VestingPanel() {
  const t = useT();
  const s = useSession();
  const [rows, setRows] = useState<VestingRowView[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [pick, setPick] = useState('');
  const [amount, setAmount] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showZero, setShowZero] = useState(false);
  const reload = () => {
    if (!s.viewed) { setRows([]); return; }
    void loadVestingBalances(manageChain, s.viewed.id).then((book) => {
      setRows(book.rows);
      setNote(book.note.unsupported ? t('当前节点没有锁仓余额接口。', 'This node has no vesting-balance API.') : (book.note.error ?? null));
    }, (e) => setErr((e as Error).message));
  };
  useEffect(() => { reload(); }, [s.viewed?.id, s.network, s.refreshKey]);
  const shown = rows.filter((r) => (showZero || BigInt(r.total) > 0n) && matchesQuery(query, r.id, r.symbol, r.kind, r.assetId));
  const row = rows.find((r) => r.id === pick) ?? null;
  const submit = async () => {
    if (!s.viewed || !row) return;
    setBusy(true); setErr(null);
    try {
      const raw = parseAmount(amount, row.precision);
      if (raw > BigInt(row.withdrawable)) throw new Error(t('超过当前可提取数量', 'Above the amount withdrawable now'));
      await s.sign([['vesting_balance_withdraw', { fee: FEE, vesting_balance: row.id, owner: s.viewed.id, amount: { amount: raw.toString(), asset_id: row.assetId } }]]);
      reload();
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <section className="card stack" data-testid="gov-vesting">
      <p className="muted">{t('可提取数量按链上规则用当前时间计算。', 'Withdrawable amounts use chain time.')}</p>
      {note ? <div className="banner">{note}</div> : null}
      <TextField label={t('搜索锁仓余额', 'Search vesting balances')} value={query} onChange={(v) => { setQuery(v); setPage(0); }} />
      <CheckRow checked={showZero} onChange={() => setShowZero((v) => !v)} title={t('显示余额为 0 的记录', 'Show zero-balance records')} testid="vesting-show-zero" />
      <div className="picker" data-testid="vesting-list" style={{ maxHeight: 'none' }}>
        {pageSlice(shown, clampPage(page, shown.length)).length === 0 ? <p className="muted">{t('没有锁仓余额', 'No vesting balances')}</p> : pageSlice(shown, clampPage(page, shown.length)).map((r) => {
          const lab = VESTING_KIND_LABEL[r.kind];
          return (
            <button key={r.id} type="button" className={`pick-row ${pick === r.id ? 'on' : ''}`} data-testid="vesting-row" onClick={() => { setPick(r.id); setAmount(formatAmount(r.withdrawable, r.precision).replace(/,/g, '')); }}>
              <AssetIcon symbol={r.symbol} />
              <div>
                <div className="row-title">{lab ? t(lab.zh, lab.en) : r.kind} · {r.symbol}</div>
                <div className="row-sub">{r.id} · {t('总额', 'Total')} {formatAmount(r.total, r.precision)} · {t('现在可取', 'Withdrawable now')} {formatAmount(r.withdrawable, r.precision)}</div>
              </div>
            </button>
          );
        })}
      </div>
      <Pager page={clampPage(page, shown.length)} pages={pageCount(shown.length)} onChange={setPage} />
      {row && BigInt(row.withdrawable) > 0n ? <AmountField label={t('提取数量', 'Amount to withdraw')} value={amount} onChange={setAmount} unit={row.symbol} icon={row.symbol} testid="vesting-amount" /> : null}
      {err ? <div className="banner bad">{err}</div> : null}
      <div className="actions"><button type="button" className="primary" data-testid="vesting-continue" disabled={!s.canSign || busy || !row || BigInt(row?.withdrawable ?? '0') <= 0n || !amount} onClick={() => void submit()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
      <VestingCreateForm />
    </section>
  );
}

function VestingCreateForm() {
  const t = useT();
  const s = useSession();
  const [owner, setOwner] = useState('');
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<VestingPolicyKind>('cdd');
  const [begin, setBegin] = useState('');
  const [cliffDays, setCliffDays] = useState('0');
  const [durationDays, setDurationDays] = useState('30');
  const [vestDays, setVestDays] = useState('180');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void lookupAsset('BTS').then((a) => { if (a) setAsset({ id: a.id, symbol: a.symbol, precision: a.precision }); }).catch(() => {}); }, [s.network]);
  useEffect(() => { if (s.viewed && !owner) setOwner(s.viewed.name); }, [s.viewed?.name]);
  return (
    <div className="subcard" data-testid="vesting-create">
      <h3>{t('创建锁仓余额', 'Create vesting balance')}</h3>
      <p className="small muted">{t('线性释放按开始时间、悬崖期和总时长解锁。CDD 按币天累积，达到锁仓秒数后可领取。即时策略创建后即可提取。', 'Linear vesting unlocks after the start, cliff and duration. CDD vesting accrues coin-days until the vesting seconds are reached. Instant vesting can be withdrawn immediately.')}</p>
      <TextField label={t('接收账户', 'Owner')} value={owner} onChange={setOwner} testid="vesting-owner" />
      <AmountField label={t('数量', 'Amount')} value={amount} onChange={setAmount} unit={asset?.symbol} icon={asset?.symbol} testid="vesting-create-amount" />
      <CapsuleTabs value={kind} onChange={setKind} items={[['cdd', t('CDD 币天', 'CDD')], ['linear', t('线性释放', 'Linear')], ['instant', t('即时', 'Instant')]]} />
      {kind !== 'instant' ? <TextField label={t('开始时间（UTC，可空则现在）', 'Start (UTC, empty = now)')} value={begin} onChange={setBegin} placeholder="YYYY-MM-DDTHH:mm:ss" /> : null}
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
          const start = begin.trim() ? toChainTime(begin) : new Date().toISOString().slice(0, 19);
          const policy = vestingPolicy(kind, {
            begin: start, cliffSec: Math.round(Number(cliffDays) * 86400), durationSec: Math.round(Number(durationDays) * 86400),
            startClaim: start, vestingSec: Math.round(Number(vestDays) * 86400),
          });
          await s.sign([buildVestingBalanceCreate({ creator: s.viewed.id, owner: acc.id, assetId: asset.id, amount: parseAmount(amount, asset.precision), policy })]);
        } catch (e) { setErr((e as Error).message); }
        finally { setBusy(false); }
      })()}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
    </div>
  );
}

function CommitteePanel() {
  const t = useT();
  const s = useSession();
  const [url, setUrl] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <section className="card stack" data-testid="gov-committee">
      <p className="muted">{t('注册成为理事会成员后，账户会出现在理事会投票名单中。', 'After registering, the account appears on the committee ballot.')}</p>
      <TextField label={t('网址', 'URL')} value={url} onChange={setUrl} testid="committee-url" placeholder="https://" />
      {err ? <div className="banner bad">{err}</div> : null}
      <div className="actions"><button type="button" className="primary" data-testid="committee-go" disabled={!s.canSign || busy} onClick={() => void (async () => {
        if (!s.viewed) return;
        setBusy(true); setErr(null);
        try { await s.sign([buildCommitteeMemberCreate(s.viewed.id, url)]); }
        catch (e) { setErr((e as Error).message); }
        finally { setBusy(false); }
      })()}>{t('注册理事会成员', 'Register as committee member')}</button></div>
    </section>
  );
}

function WorkerPanel() {
  const t = useT();
  const s = useSession();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [pay, setPay] = useState('');
  const [begin, setBegin] = useState('');
  const [end, setEnd] = useState('');
  const [kind, setKind] = useState<WorkerInitKind>('vesting');
  const [vestDays, setVestDays] = useState('7');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <section className="card stack" data-testid="gov-worker">
      <p className="muted">{t('预算项目按日薪从工人预算支付。锁仓发放会把日薪先放入锁仓余额。', 'A worker is paid daily from the worker budget. Vesting pay is placed in a vesting balance first.')}</p>
      <TextField label={t('名称', 'Name')} value={name} onChange={setName} testid="worker-name" />
      <TextField label={t('网址', 'URL')} value={url} onChange={setUrl} />
      <AmountField label={t('日薪（BTS）', 'Daily pay (BTS)')} value={pay} onChange={setPay} unit="BTS" icon="BTS" />
      <TextField label={t('开始时间 UTC', 'Begin UTC')} value={begin} onChange={setBegin} placeholder="YYYY-MM-DDTHH:mm:ss" />
      <TextField label={t('结束时间 UTC', 'End UTC')} value={end} onChange={setEnd} placeholder="YYYY-MM-DDTHH:mm:ss" />
      <CapsuleTabs value={kind} onChange={setKind} items={[['vesting', t('锁仓发放', 'Vesting')], ['refund', t('退款', 'Refund')], ['burn', t('销毁', 'Burn')]]} />
      {kind === 'vesting' ? <AmountField label={t('锁仓天数', 'Vesting days')} value={vestDays} onChange={setVestDays} /> : null}
      {err ? <div className="banner bad">{err}</div> : null}
      <div className="actions"><button type="button" className="primary" data-testid="worker-go" disabled={!s.canSign || busy} onClick={() => void (async () => {
        if (!s.viewed) return;
        setBusy(true); setErr(null);
        try {
          await s.sign([buildWorkerCreate({
            owner: s.viewed.id, begin: toChainTime(begin), end: toChainTime(end),
            dailyPay: parseAmount(pay, 5), name, url, initializer: workerInitializer(kind, Number(vestDays)),
          })]);
        } catch (e) { setErr((e as Error).message); }
        finally { setBusy(false); }
      })()}>{t('创建预算项目', 'Create worker')}</button></div>
    </section>
  );
}
