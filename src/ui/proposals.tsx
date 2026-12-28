import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { ChainIdNote, HelpTip, PageHeader, Tabs, TxSuccess, shortId } from './kit';
import { gloss } from '../lib/glossary';
import { parseAmount, shownError } from '../lib/amount';
import { localizeError } from '../lib/error-en';
import { canonicalAuthority, cloneAuthority, PROPOSAL_AUTHORITY_REVIEW, sameAuthority, type Authority } from '../lib/authority';
import type { AccountSecurityView, AssetRef, ProposalParams, ProposalView, WalletState } from '../lib/messages';
import { ConfirmOps, useOpsFlow } from './ops-flow';
import { formatProposalExpiration } from '../lib/proposal-wrap';
import { AuthorityEditor } from './authority-editor';

const FEE0 = { amount: 0, asset_id: '1.3.0' };

function chainPlus(head: string, seconds: number): string {
  const base = Date.parse(/Z$/.test(head) ? head : head + 'Z');
  const ms = Number.isFinite(base) ? base : Date.now();
  return new Date(ms + seconds * 1000).toISOString().slice(0, 19);
}

function localTime(chain: string): string {
  return formatProposalExpiration(chain).local;
}

export function ProposalsScreen({ state, accountId, watchOnly, onBack }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const account = state.accounts.find((a) => a.id === accountId)!;
  const flow = useOpsFlow(accountId);
  const [tab, setTab] = useState<'list' | 'create'>('list');
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState<React.ReactNode>(null);
  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('提案交易已提交', 'Proposal transaction submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={() => { flow.setStep('form'); setTab('list'); }} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={title} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={account.name} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} details={details} headline={title} />;
  }
  const run = (ttl: string, ops: unknown[], d?: React.ReactNode) => { setTitle(ttl); setDetails(d ?? null); void flow.runPreview(ops); };
  return (
    <div className="screen" data-testid="defi-proposals">
      <PageHeader title={t('提案 / 多签', 'Proposals / multi-sig')} hint={tab === 'list' ? t('列出需要当前账户(或它参与控制的多签账户)批准的提案。批准只用当前账户签名。', 'Proposals that need this account, or a multi-sig account it helps control. Approvals are signed by this account only.') : t('把操作包装成提案,由多签账户的成员分别批准;批准足够后链上自动执行。当前账户支付手续费。', 'Wrap an operation in a proposal for the members of a multi-sig account to approve; it executes on chain once approvals are enough. This account pays the fee.')} onBack={onBack} />
      <div className="screen-body">
        <Tabs value={tab} onChange={setTab} testid="proposal-tabs" items={[['list', t('待处理提案', 'Proposals')], ['create', t('发起提案', 'New proposal')]]} />
        {tab === 'list'
          ? <ProposalList accountId={accountId} account={account} watchOnly={watchOnly} busy={flow.previewRun.busy} onRun={run} />
          : <ProposalCreate accountId={accountId} account={account} watchOnly={watchOnly} busy={flow.previewRun.busy} onRun={run} />}
        <ErrorBox error={flow.previewRun.error} />
      </div>
    </div>
  );
}

function ProposalList({ accountId, account, watchOnly, busy, onRun }: { accountId: string; account: { name: string; hasOwnerKey?: boolean }; watchOnly: boolean; busy: boolean; onRun: (title: string, ops: unknown[], details?: React.ReactNode) => void }) {
  const t = useT();
  const { lang } = usePrefs();
  const load = useAsync();
  const [items, setItems] = useState<ProposalView[] | null>(null);
  const [warn, setWarn] = useState<string | undefined>();
  const reload = () => load.run(async () => {
    const r = await send<{ items: ProposalView[]; error?: string }>({ type: 'getProposals', accountId });
    setItems(r.items);
    setWarn(r.error);
  });
  useEffect(() => { void reload(); }, [accountId]);
  const summary = (p: ProposalView, action: string) => (
    <>
      <div className="diff-title">{action} · {p.id}</div>
      <ol className="proposal-ops">{p.ops.map((o, i) => <li key={i}><b>{lang === 'en' ? (o.labelEn || o.name) : (o.label || o.name)}</b> {lang === 'en' ? o.summaryEn : o.summaryZh}</li>)}</ol>
      <div className="small muted">{t('过期', 'Expires')} {localTime(p.expiration)}</div>
    </>
  );
  const upd = (p: ProposalView, change: Record<string, string[]>, ttl: string) => onRun(ttl, [['proposal_update', {
    fee: FEE0, fee_paying_account: accountId, proposal: p.id,
    active_approvals_to_add: [], active_approvals_to_remove: [], owner_approvals_to_add: [], owner_approvals_to_remove: [],
    key_approvals_to_add: [], key_approvals_to_remove: [], extensions: [], ...change,
  }]], summary(p, ttl));
  const name = (p: ProposalView, id: string) => p.names[id] ?? id;
  return (
    <>
      <ErrorBox error={load.error} />
      {warn && !items?.length ? <div className="warn small">{t('节点未能返回提案列表:', 'The node could not list proposals: ')}{localizeError(warn, lang)}</div> : null}
      {items && items.length === 0 ? <div className="empty-card small muted" data-testid="proposals-empty">{t('没有与该账户相关的提案。', 'No proposals for this account.')}</div> : null}
      {load.busy && !items ? <p className="small muted">{t('正在读取提案…', 'Loading proposals…')}</p> : null}
      {(items ?? []).map((p) => {
        const canAddActive = p.canApproveActive && !p.approvedActive && !p.inReview;
        const keysToAdd = p.inReview ? [] : p.approvableKeys;
        return (
          <div className="proposal-card" key={p.id} data-testid="proposal-card">
            <div className="proposal-head">
              <b>{p.ops[0] ? (lang === 'en' ? (p.ops[0].labelEn || p.ops[0].name) : (p.ops[0].label || p.ops[0].name)) : t('提案', 'Proposal')}</b>
              <span className={`tag ${p.inReview ? 'warn-tag' : ''}`}>{p.inReview ? t('审核期', 'In review') : t('待批准', 'Open')}</span>
              <span className="grow" />
              <span className="small muted">{t('过期', 'Expires')} {localTime(p.expiration)}</span>
            </div>
            <div className="small muted">{t('发起人', 'Proposer')} {name(p, p.proposer)}{p.reviewPeriodTime ? ` · ${t('审核期开始', 'Review from')} ${localTime(p.reviewPeriodTime)}` : ''}</div>
            <ol className="proposal-ops">
              {p.ops.map((o, i) => <li key={i} className={o.risk === 'high' ? 'bad-text' : undefined}><b>{lang === 'en' ? (o.labelEn || o.name) : (o.label || o.name)}</b> {lang === 'en' ? o.summaryEn : o.summaryZh}</li>)}
            </ol>
            <div className="proposal-approvals">
              {p.status.map((s) => (
                <span key={s.accountId + s.role} className={`appr ${s.satisfied ? 'appr-ok' : ''}`} data-testid="proposal-status">
                  {s.satisfied ? '✓' : '○'} {name(p, s.accountId)} · {s.role}
                </span>
              ))}
            </div>
            {p.availableActive.length || p.availableOwner.length || p.availableKeys.length ? (
              <div className="small muted">{t('已批准', 'Approved by')}: {[...p.availableActive.map((a) => name(p, a)), ...p.availableOwner.map((a) => `${name(p, a)} (owner)`), ...p.availableKeys.map((k) => shortId(k, 8, 4))].join(', ')}</div>
            ) : null}
            {p.ownerKeyMissing ? <div className="small warn-text" data-testid="owner-approve-disabled">{t('需要 owner 批准,但本钱包没有该账户的 owner 私钥。', 'Owner approval is needed, but this wallet has no owner key for the account.')}</div> : null}
            {p.inReview ? <div className="small muted">{t('审核期内不能再添加批准,只能撤销。', 'No new approvals during the review period; you can only revoke.')}</div> : null}
            <ChainIdNote id={p.id} />
            <div className="proposal-actions">
              {canAddActive || keysToAdd.length ? (
                <button type="button" className="primary small-btn" data-testid="proposal-approve" disabled={watchOnly || busy}
                  onClick={() => upd(p, { ...(canAddActive ? { active_approvals_to_add: [accountId] } : {}), ...(keysToAdd.length && !canAddActive ? { key_approvals_to_add: keysToAdd } : {}) }, t('确认批准提案', 'Confirm approval'))}>{t('批准', 'Approve')}</button>
              ) : null}
              {p.requiredOwner.includes(accountId) && !p.approvedOwner && !p.inReview ? (
                <button type="button" className="small-btn" data-testid="proposal-approve-owner" disabled={watchOnly || busy || !p.canApproveOwner} title={p.canApproveOwner ? '' : t('本钱包没有 owner 私钥', 'No owner key in this wallet')}
                  onClick={() => upd(p, { owner_approvals_to_add: [accountId] }, t('确认以 owner 批准', 'Confirm owner approval'))}>{t('以 owner 批准', 'Approve as owner')}</button>
              ) : null}
              {p.approvedActive || p.approvedKeys.length ? (
                <button type="button" className="small-btn" data-testid="proposal-revoke" disabled={watchOnly || busy}
                  onClick={() => upd(p, { ...(p.approvedActive ? { active_approvals_to_remove: [accountId] } : {}), ...(p.approvedKeys.length ? { key_approvals_to_remove: p.approvedKeys } : {}) }, t('确认撤销批准', 'Confirm revoke'))}>{t('撤销批准', 'Revoke')}</button>
              ) : null}
              {p.approvedOwner ? (
                <button type="button" className="small-btn" data-testid="proposal-revoke-owner" disabled={watchOnly || busy || !p.canApproveOwner}
                  onClick={() => upd(p, { owner_approvals_to_remove: [accountId] }, t('确认撤销 owner 批准', 'Confirm revoke owner approval'))}>{t('撤销 owner 批准', 'Revoke owner')}</button>
              ) : null}
              {p.canDelete ? (
                <button type="button" className="small-btn danger-text" data-testid="proposal-delete" disabled={watchOnly || busy}
                  onClick={() => onRun(t('确认删除提案', 'Confirm delete proposal'), [['proposal_delete', { fee: FEE0, fee_paying_account: accountId, using_owner_authority: false, proposal: p.id, extensions: [] }]], summary(p, t('删除提案', 'Delete proposal')))}>{t('删除', 'Delete')}</button>
              ) : null}
            </div>
          </div>
        );
      })}
      <button type="button" className="small-btn" onClick={() => void reload()} disabled={load.busy}>{t('刷新', 'Refresh')}</button>
    </>
  );
}

function ProposalCreate({ accountId, account, watchOnly, busy, onRun }: { accountId: string; account: { name: string }; watchOnly: boolean; busy: boolean; onRun: (title: string, ops: unknown[], details?: React.ReactNode) => void }) {
  const t = useT();
  const [kind, setKind] = useState<'transfer' | 'authority'>('transfer');
  const [params, setParams] = useState<ProposalParams | null>(null);
  const [from, setFrom] = useState(account.name);
  const [to, setTo] = useState('');
  const [assetQ, setAssetQ] = useState('BTS');
  const [amount, setAmount] = useState('');
  const [days, setDays] = useState('3');
  const [review, setReview] = useState('');
  const [reviewTouched, setReviewTouched] = useState(false);
  const [target, setTarget] = useState('');
  const [sec, setSec] = useState<AccountSecurityView | null>(null);
  const [owner, setOwner] = useState<Authority | null>(null);
  const [active, setActive] = useState<Authority | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const loadT = useAsync();
  useEffect(() => { void send<ProposalParams>({ type: 'getProposalParams' }).then(setParams, () => {}); }, []);
  const committeeTarget = kind === 'authority' ? sec?.accountId === '1.2.0' || sec?.name === 'committee-account' : ['committee-account', '1.2.0'].includes(from.trim().toLowerCase());
  useEffect(() => {
    if (reviewTouched) return;
    if (committeeTarget && params) setReview(String(params.committeeReview));
    else setReview(kind === 'authority' ? String(PROPOSAL_AUTHORITY_REVIEW) : '');
  }, [kind, committeeTarget, params, reviewTouched]);

  const loadTarget = () => void loadT.run(async () => {
    const v = await send<AccountSecurityView>({ type: 'getAccountSecurity', accountId, target: target.trim() || account.name });
    setSec(v); setOwner(cloneAuthority(v.owner)); setActive(cloneAuthority(v.active)); setNames(v.names);
  });
  const walletPubs = new Set((sec?.walletPubs ?? []).map((p) => p.pub));

  const submit = async () => {
    setErr(null);
    try {
      if (!params) throw new Error(t('正在读取链上参数,请稍候', 'Loading chain parameters, try again'));
      const d = Number(days);
      if (!Number.isFinite(d) || d <= 0) throw new Error(t('有效期必须大于 0 天', 'Lifetime must be > 0 days'));
      const life = Math.round(d * 86400);
      if (life > params.maxLifetime) throw new Error(t(`有效期最长 ${Math.floor(params.maxLifetime / 86400)} 天`, `Max lifetime ${Math.floor(params.maxLifetime / 86400)} days`));
      const rv = review.trim() === '' ? null : Number(review);
      if (rv != null && (!Number.isInteger(rv) || rv < 0)) throw new Error(t('审核期必须是非负整数(秒)', 'Review period must be a non-negative integer (seconds)'));
      if (rv != null && rv >= life) throw new Error(t('审核期必须短于有效期', 'Review period must be shorter than the lifetime'));
      let inner: unknown;
      let what: React.ReactNode = null;
      if (kind === 'transfer') {
        const f = await send<{ name: string; id: string } | null>({ type: 'resolveAccount', name: from.trim().toLowerCase() });
        if (!f) throw new Error(t('找不到付款账户', 'Payer account not found'));
        const r = await send<{ name: string; id: string } | null>({ type: 'resolveAccount', name: to.trim().toLowerCase() });
        if (!r) throw new Error(t('找不到收款账户', 'Recipient not found'));
        const assets = await send<AssetRef[]>({ type: 'searchAssets', query: assetQ.trim() });
        const a = assets.find((x) => x.symbol === assetQ.trim().toUpperCase() || x.id === assetQ.trim()) ?? assets[0];
        if (!a) throw new Error(t('找不到资产', 'Asset not found'));
        const amt = parseAmount(amount, a.precision);
        if (amt <= 0n) throw new Error(t('数量必须大于 0', 'Amount must be greater than 0'));
        inner = ['transfer', { fee: FEE0, from: f.id, to: r.id, amount: { amount: amt.toString(), asset_id: a.id }, extensions: [] }];
        what = <div>{t('转账', 'Transfer')} <b>{amount} {a.symbol}</b>: {f.name} → {r.name}</div>;
      } else {
        if (!sec || !owner || !active) throw new Error(t('请先读取要修改的账户', 'Load the account first'));
        const op: Record<string, unknown> = { fee: FEE0, account: sec.accountId, extensions: [] };
        if (!sameAuthority(owner, sec.owner)) op.owner = canonicalAuthority(owner);
        if (!sameAuthority(active, sec.active)) op.active = canonicalAuthority(active);
        if (!op.owner && !op.active) throw new Error(t('权限没有任何修改', 'No authority changes'));
        inner = ['account_update', op];
        what = <div>{t('修改账户权限', 'Change permissions of')} <b>{sec.name}</b>{op.active ? ` · active ${t('阈值', 'threshold')} ${active.weight_threshold} / ${active.key_auths.length + active.account_auths.length} ${t('成员', 'members')}` : ''}{op.owner ? ` · owner ${t('阈值', 'threshold')} ${owner.weight_threshold} / ${owner.key_auths.length + owner.account_auths.length} ${t('成员', 'members')}` : ''}</div>;
      }
      const data: Record<string, unknown> = {
        fee: FEE0, fee_paying_account: accountId, expiration_time: chainPlus(params.headTime, life),
        proposed_ops: [{ op: inner }], extensions: [],
      };
      if (rv != null) data.review_period_seconds = rv;
      onRun(t('确认发起提案', 'Confirm new proposal'), [['proposal_create', data]], (
        <>
          <div className="diff-title">{t('提案内容', 'Proposed operation')}</div>
          {what}
          <div className="small muted">{t('过期', 'Expires')} {localTime(String(data.expiration_time))}{rv != null ? ` · ${t('审核期', 'review')} ${rv}s` : ''} · {t('需要多签成员在链上批准后才会执行', 'Executes only after the required approvals are given on chain')}</div>
        </>
      ));
    } catch (e) {
      setErr(shownError(e, t));
    }
  };

  return (
    <>
      <div className="seg-pills" data-testid="proposal-kind">
        <button type="button" className={kind === 'transfer' ? 'pill on' : 'pill'} data-testid="proposal-kind-transfer" onClick={() => setKind('transfer')}>{t('转账', 'Transfer')}</button>
        <button type="button" className={kind === 'authority' ? 'pill on' : 'pill'} data-testid="proposal-kind-authority" onClick={() => setKind('authority')}>{t('修改账户权限', 'Change permissions')}</button>
      </div>
      {kind === 'transfer' ? (
        <div className="form-card">
          <label className="field"><span className="field-label">{t('付款账户(通常是多签账户)', 'From (usually the multi-sig account)')}</span>
            <input data-testid="proposal-from" value={from} onChange={(e) => setFrom(e.target.value)} spellCheck={false} /></label>
          <label className="field"><span className="field-label">{t('收款账户', 'To')}</span>
            <input data-testid="proposal-to" value={to} onChange={(e) => setTo(e.target.value)} placeholder="account-name" spellCheck={false} /></label>
          <div className="field-row">
            <label className="field grow"><span className="field-label">{t('数量', 'Amount')}</span>
              <input data-testid="proposal-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0" /></label>
            <label className="field w-96"><span className="field-label">{t('资产', 'Asset')}</span>
              <input data-testid="proposal-asset" value={assetQ} onChange={(e) => setAssetQ(e.target.value)} spellCheck={false} /></label>
          </div>
        </div>
      ) : (
        <div className="form-card">
          <div className="field-row end">
            <label className="field grow"><span className="field-label">{t('要修改的账户', 'Account to change')}</span>
              <input data-testid="proposal-target" value={target} onChange={(e) => setTarget(e.target.value)} placeholder={account.name} spellCheck={false} /></label>
            <button type="button" className="small-btn load-btn" data-testid="proposal-target-load" onClick={loadTarget}>{loadT.busy ? t('读取中…', 'Loading…') : t('读取', 'Load')}</button>
          </div>
          <ErrorBox error={loadT.error} />
          {sec && owner && active ? (
            <>
              <div className="small muted">{sec.name}</div>
              <ChainIdNote id={sec.accountId} />
              <div className="defi-sub tight">Active</div>
              <AuthorityEditor role="active" value={active} onChange={setActive} names={names} onName={(id, n) => setNames((x) => ({ ...x, [id]: n }))} walletPubs={walletPubs} maxMembership={sec.maxMembership} />
              <div className="defi-sub tight">Owner</div>
              <AuthorityEditor role="owner" value={owner} onChange={setOwner} names={names} onName={(id, n) => setNames((x) => ({ ...x, [id]: n }))} walletPubs={walletPubs} maxMembership={sec.maxMembership} />
            </>
          ) : null}
        </div>
      )}
      <div className="form-card">
        <div className="field-row">
          <label className="field grow"><span className="field-label page-title-row">{t('有效期(天)', 'Lifetime (days)')}<HelpTip text={gloss(t, 'proposalLifetime')} /></span>
            <input data-testid="proposal-days" value={days} onChange={(e) => setDays(e.target.value)} inputMode="decimal" /></label>
          <label className="field grow"><span className="field-label page-title-row">{t('审核期(秒,可选)', 'Review (s, optional)')}<HelpTip text={gloss(t, 'reviewPeriod')} /></span>
            <input data-testid="proposal-review" value={review} onChange={(e) => { setReview(e.target.value); setReviewTouched(true); }} inputMode="numeric" placeholder={t('不设置', 'none')} /></label>
        </div>
        <span className="hint">{committeeTarget
          ? t(`涉及理事会账户,审核期至少 ${params?.committeeReview ?? '…'} 秒。`, `Committee account: review period of at least ${params?.committeeReview ?? '…'} s is required.`)
          : t('设置审核期后,提案在过期时间前的这段时间内不能再添加批准,并在过期时执行。修改权限默认 1 小时。', 'With a review period, no approvals can be added in that final window and the proposal executes at expiration. Permission changes default to 1 hour.')}</span>
      </div>
      {err ? <div className="error">{err}</div> : null}
      {watchOnly ? <p className="small muted">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</p> : null}
      <button className="primary big" data-testid="proposal-continue" disabled={watchOnly || busy} onClick={() => void submit()}>{busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button>
    </>
  );
}
