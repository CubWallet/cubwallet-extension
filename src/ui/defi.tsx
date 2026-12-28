import React, { useEffect, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { HelpTip, Icon, PageHeader, TxSuccess } from './kit';
import { gloss } from '../lib/glossary';
import { formatAmount, parseAmount, shownError } from '../lib/amount';
import { NETWORKS } from '../lib/networks';
import { TICKET_TYPES, buildFlashLoanPair, feeRatePercent, fundFeeAmount } from '../lib/defi-ops';
import type { BalanceView, LifetimeStatus, WalletState } from '../lib/messages';
import type { FundChoice, TicketChoice } from '../lib/pickers';
import type { Nav } from './nav';
import { parseDefiTarget, type DefiSection } from './route';
import { openManage } from '../lib/manage-link';
import { SmartcoinScreen } from './smartcoin';
import { PoolLpScreen } from './pool-lp';
import { PoolCreateScreen } from './pool-create';
import { OrdersScreen } from './orders';
import { VotingScreen } from './voting';
import { WitnessScreen } from './witness';
import { ProposalsScreen } from './proposals';
import { SecurityScreen } from './security';
import { CreditScreen } from './credit';
import { VestingScreen } from './vesting';
import { HtlcScreen } from './htlc';
import { ObjectPicker } from './id-picker';
import { ConfirmOps, useOpsFlow } from './ops-flow';
import { usePropose } from './propose';

type Section = DefiSection;
type FlashKind = 'borrow' | 'create' | 'update' | 'delete';

export function DefiScreen({ state, nav, initial }: { state: WalletState; nav: Nav; initial?: string }) {
  const t = useT();
  const account = state.accounts.find((a) => a.id === state.selectedAccountId) ?? null;
  const target = parseDefiTarget(initial);
  const section = target.section;
  const open = (name: Section) => {
    if (name === 'menu') nav.back();
    else nav.tab('defi', name);
  };
  if (!account) {
    return (
      <div className="home empty-home" data-testid="defi-empty">
        <div className="hero-card">
          <h2>{t('还没有账户', 'No account yet')}</h2>
          <p className="muted">{t('添加账户后即可使用智能币、流动池、挂单、投票、锁仓和闪电贷。', 'Add an account to use smartcoins, pools, orders, voting, lock and flash loans.')}</p>
          <button className="primary big" onClick={() => nav.go('add-account')}>{t('添加账户', 'Add account')}</button>
        </div>
      </div>
    );
  }
  if (section === 'lock') return <LockForm state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => open('menu')} />;
  if (section === 'flash') return <FlashForm state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => open('menu')} />;
  if (section === 'ltm') return <LtmForm state={state} account={account} watchOnly={account.watchOnly} onBack={() => open('menu')} />;
  if (section === 'smartcoin') return <SmartcoinScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => open('menu')} />;
  if (section === 'pool') return <PoolLpScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => open('menu')} initialPoolId={target.poolId} onCreate={() => open('pool-create')} />;
  if (section === 'pool-create') return <PoolCreateScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => open('menu')} onOpenPool={(id) => nav.tab('defi', `pool/${id}`)} onUpgrade={() => open('ltm')} />;
  if (section === 'orders') return <OrdersScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => open('menu')} focusOrderId={target.orderId} allowCreate={false} />;
  if (section === 'proposals') return <ProposalsScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => open('menu')} />;
  if (section === 'security') return <SecurityScreen state={state} accountId={account.id} onBack={() => open('menu')} />;
  if (section === 'voting') return <VotingScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => open('menu')} />;
  if (section === 'witness') return <WitnessScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => open('menu')} />;
  if (section === 'credit') return <CreditScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => open('menu')} />;
  if (section === 'vesting') return <VestingScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => open('menu')} />;
  if (section === 'htlc') return <HtlcScreen state={state} accountId={account.id} watchOnly={account.watchOnly} onBack={() => open('menu')} />;
  return (
    <div className="defi" data-testid="defi">
      <div className="screen-body">
        <h2 className="defi-title">{t('去中心化金融', 'DeFi')}</h2>
        <button type="button" className="small-btn" data-testid="defi-open-manage" onClick={() => openManage({ account: account.name, network: state.network, section: 'overview' })}>{t('在网页中打开', 'Open on the web')}</button>
        <section className="defi-group" data-testid="defi-group-trade">
          <h3 className="defi-group-title">{t('交易', 'Trading')}</h3>
          <button type="button" className="defi-card" data-testid="defi-smartcoin" onClick={() => openManage({ account: account.name, network: state.network, section: 'stablecoin' })}>
            <span className="action-icon"><Icon name="shield" /></span>
            <span className="grow left"><b>{t('智能币', 'Smartcoins')}</b></span>
            <Icon name="right" size={16} />
          </button>
          <button type="button" className="defi-card" data-testid="defi-pool" onClick={() => openManage({ account: account.name, network: state.network, section: 'pools' })}>
            <span className="action-icon"><Icon name="swap" /></span>
            <span className="grow left"><b>{t('流动池注资 / 撤资', 'Pool deposit / withdraw')}</b></span>
            <Icon name="right" size={16} />
          </button>
          <button type="button" className="defi-card" data-testid="defi-pool-create" onClick={() => openManage({ account: account.name, network: state.network, section: 'pools', mode: 'create' })}>
            <span className="action-icon"><Icon name="plus" /></span>
            <span className="grow left"><b>{t('创建流动池', 'Create liquidity pool')}</b></span>
            <Icon name="right" size={16} />
          </button>
          <button type="button" className="defi-card" data-testid="defi-assets" onClick={() => openManage({ account: account.name, network: state.network, section: 'assets', mode: 'create' })}>
            <span className="action-icon"><Icon name="plus" /></span>
            <span className="grow left"><b>{t('创建资产', 'Create asset')}</b></span>
            <Icon name="right" size={16} />
          </button>
          <button type="button" className="defi-card" data-testid="defi-credit" onClick={() => openManage({ account: account.name, network: state.network, section: 'credit' })}>
            <span className="action-icon"><Icon name="handshake" /></span>
            <span className="grow left"><b>{t('借贷', 'Credit')}</b></span>
            <Icon name="right" size={16} />
          </button>
          <button type="button" className="defi-card" data-testid="defi-htlc" onClick={() => open('htlc')}>
            <span className="action-icon"><Icon name="hourglass" /></span>
            <span className="grow left"><b>{t('哈希时间锁', 'Hash time lock')}</b></span>
            <Icon name="right" size={16} />
          </button>
        </section>
        <section className="defi-group" data-testid="defi-group-gov">
          <h3 className="defi-group-title">{t('治理', 'Governance')}</h3>
          <button type="button" className="defi-card" data-testid="defi-lock" onClick={() => openManage({ account: account.name, network: state.network, section: 'governance', mode: 'tickets' })}>
            <span className="action-icon"><Icon name="lock" /></span>
            <span className="grow left"><b>{t('锁仓 (投票票)', 'Lock (voting ticket)')}</b></span>
            <Icon name="right" size={16} />
          </button>
          <button type="button" className="defi-card" data-testid="defi-voting" onClick={() => openManage({ account: account.name, network: state.network, section: 'governance', mode: 'voting' })}>
            <span className="action-icon"><Icon name="check" /></span>
            <span className="grow left"><b>{t('投票', 'Voting')}</b></span>
            <Icon name="right" size={16} />
          </button>
          <button type="button" className="defi-card" data-testid="defi-witness" onClick={() => openManage({ account: account.name, network: state.network, section: 'governance', mode: 'witness' })}>
            <span className="action-icon"><Icon name="badge" /></span>
            <span className="grow left"><b>{t('见证人', 'Witness')}</b></span>
            <Icon name="right" size={16} />
          </button>
          <button type="button" className="defi-card" data-testid="defi-proposals" onClick={() => openManage({ account: account.name, network: state.network, section: 'proposals' })}>
            <span className="action-icon"><Icon name="contacts" /></span>
            <span className="grow left"><b>{t('提案 / 多签', 'Proposals / multi-sig')}</b></span>
            <Icon name="right" size={16} />
          </button>
        </section>
        <section className="defi-group" data-testid="defi-group-advanced">
          <h3 className="defi-group-title">{t('账户与高级', 'Account and advanced')}</h3>
          <button type="button" className="defi-card" data-testid="defi-security" onClick={() => openManage({ account: account.name, network: state.network, section: 'permissions' })}>
            <span className="action-icon"><Icon name="key" /></span>
            <span className="grow left"><b>{t('账户权限', 'Account permissions')}</b></span>
            <Icon name="right" size={16} />
          </button>
          <button type="button" className="defi-card" data-testid="defi-ltm" onClick={() => openManage({ account: account.name, network: state.network, section: 'overview', mode: 'ltm' })}>
            <span className="action-icon"><Icon name="shield" /></span>
            <span className="grow left"><b>{t('升级终身会员', 'Upgrade to lifetime member')}</b><span className="menu-sub">{t('手续费返还 80%，推荐用户也可带来返现', '80% fee cashback, plus referral cashback')}</span></span>
            <Icon name="right" size={16} />
          </button>
          <button type="button" className="defi-card" data-testid="defi-vesting" onClick={() => open('vesting')}>
            <span className="action-icon"><Icon name="hourglass" /></span>
            <span className="grow left"><b>{t('锁仓余额', 'Vesting balances')}</b></span>
            <Icon name="right" size={16} />
          </button>
          <button type="button" className="defi-card" data-testid="defi-flash" onClick={() => openManage({ account: account.name, network: state.network, section: 'flash' })}>
            <span className="action-icon"><Icon name="defi" /></span>
            <span className="grow left"><b>{t('闪电贷', 'Flash loan')}</b></span>
            <Icon name="right" size={16} />
          </button>
        </section>
        {account.watchOnly ? <div className="small muted">{t('观察账户不能签名这些操作。', 'Watch-only accounts cannot sign these operations.')}</div> : null}
      </div>
    </div>
  );
}

export { ConfirmOps, useOpsFlow } from './ops-flow';

function LockForm({ state, accountId, watchOnly, onBack }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const net = NETWORKS[state.network];
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const [mode, setMode] = useState<'create' | 'update'>('create');
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [assetId, setAssetId] = useState('1.3.0');
  const [amount, setAmount] = useState('');
  const [target, setTarget] = useState(1);
  const [ticketId, setTicketId] = useState('');
  const [tickets, setTickets] = useState<TicketChoice[]>([]);
  useEffect(() => { void send<BalanceView[]>({ type: 'getBalances', accountId }).then(setBalances, () => setBalances([])); }, [accountId]);
  useEffect(() => { void send<{ tickets: TicketChoice[] }>({ type: 'getAccountTickets', accountId }).then((r) => setTickets(r.tickets), () => setTickets([])); }, [accountId]);
  const asset = balances.find((b) => b.asset_id === assetId) ?? { asset_id: '1.3.0', symbol: net.coreSymbol, precision: 5, amount: '0' };
  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('锁仓已提交', 'Lock submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={onBack} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认锁仓', 'Confirm lock')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} />;
  }
  const submit = async () => {
    const ops = mode === 'create'
      ? [['ticket_create', {
        fee: { amount: 0, asset_id: '1.3.0' }, account: accountId, target_type: target,
        amount: { amount: parseAmount(amount, asset.precision).toString(), asset_id: asset.asset_id }, extensions: [],
      }]]
      : [['ticket_update', {
        fee: { amount: 0, asset_id: '1.3.0' }, ticket: ticketId.trim(), account: accountId, target_type: target,
        amount_for_new_target: amount.trim() ? { amount: parseAmount(amount, asset.precision).toString(), asset_id: asset.asset_id } : undefined,
        extensions: [],
      }]];
    const packed = await propose.wrap(ops);
    void flow.runPreview(packed.operations, packed.signer);
  };
  return (
    <div className="screen" data-testid="defi-lock-form">
      <PageHeader title={t('锁仓', 'Lock')} hint={gloss(t, 'lockTickets')} onBack={onBack} />
      <div className="screen-body">
        <div className="seg-tabs" data-testid="lock-mode">
          <button type="button" className={`seg ${mode === 'create' ? 'active' : ''}`} data-testid="lock-create-tab" onClick={() => setMode('create')}>{t('新建锁仓', 'New lock')}</button>
          <button type="button" className={`seg ${mode === 'update' ? 'active' : ''}`} data-testid="lock-update-tab" onClick={() => setMode('update')}>{t('修改票', 'Update ticket')}</button>
        </div>
        {mode === 'update' ? (
          <ObjectPicker
            testId="lock-tickets"
            manualTestId="lock-ticket-id"
            value={ticketId}
            onPick={setTicketId}
            placeholder={t('搜索我的投票票', 'Search your tickets')}
            manualPlaceholder="1.18.…"
            choices={tickets.map((tk) => ({
              id: tk.id,
              title: `${t(TICKET_TYPES.find((x) => x.id === tk.currentType)?.zh ?? '票', TICKET_TYPES.find((x) => x.id === tk.currentType)?.en ?? 'Ticket')} · ${formatAmount(tk.amount, 5)}`,
              sub: undefined,
            }))}
          />
        ) : null}
        <label className="field"><span className="field-label">{t('锁仓类型', 'Lock type')}</span>
          <select data-testid="lock-type" value={target} onChange={(e) => setTarget(Number(e.target.value))}>
            {TICKET_TYPES.filter((x) => mode === 'update' || x.id !== 0).map((x) => <option key={x.id} value={x.id}>{t(x.zh, x.en)}</option>)}
          </select>
        </label>
        <label className="field"><span className="field-label">{t('资产', 'Asset')}</span>
          <select data-testid="lock-asset" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
            {(balances.length ? balances : [asset]).map((b) => <option key={b.asset_id} value={b.asset_id}>{b.symbol}</option>)}
          </select>
        </label>
        <label className="field"><span className="field-label">{mode === 'update' && !amount ? t('数量(可选,转入新目标)', 'Amount (optional, move to new target)') : t('数量', 'Amount')}</span>
          <input data-testid="lock-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0" />
          <span className="hint">{t('可用', 'Available')} {formatAmount(asset.amount, asset.precision)} {asset.symbol}</span>
        </label>
        <p className="small muted page-title-row">{t('解锁说明', 'Unlock notes')}<HelpTip text={t('提前将锁仓改为活期需要等待解锁期。永久锁定无法再解锁。', 'Changing a lock back to liquid requires a waiting period. A forever lock cannot be unlocked.')} /></p>
        {propose.bar}
        <ErrorBox error={flow.previewRun.error} />
        <button className="primary big" data-testid="lock-continue" disabled={watchOnly || flow.previewRun.busy || (mode === 'create' && !amount) || (mode === 'update' && !ticketId.trim())} onClick={() => void submit().catch((e) => flow.previewRun.setError(shownError(e, t)))}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button>
      </div>
    </div>
  );
}

function FlashForm({ state, accountId, watchOnly, onBack }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const net = NETWORKS[state.network];
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const [kind, setKind] = useState<FlashKind>('borrow');
  const [fundId, setFundId] = useState('');
  const [amount, setAmount] = useState('');
  const [feeRate, setFeeRate] = useState('10000');
  const [fund, setFund] = useState<any>(null);
  const [fundErr, setFundErr] = useState<string | null>(null);
  const [assetId, setAssetId] = useState('1.3.0');
  const [precision, setPrecision] = useState(5);
  const [symbol, setSymbol] = useState(net.coreSymbol);
  const [funds, setFunds] = useState<FundChoice[]>([]);
  useEffect(() => { void send<{ funds: FundChoice[] }>({ type: 'listSametFunds' }).then((r) => setFunds(r.funds), () => setFunds([])); }, []);
  useEffect(() => {
    const id = fundId.trim();
    if (!/^1\.20\.\d+$/.test(id) || kind === 'create') { setFund(null); setFundErr(null); return; }
    let alive = true;
    send<any>({ type: 'getChainObject', id }).then((o) => {
      if (!alive) return;
      setFund(o); setFundErr(null);
      if (o.asset_type) setAssetId(String(o.asset_type));
      if (typeof o.fee_rate === 'number') setFeeRate(String(o.fee_rate));
    }, (e) => { if (alive) { setFund(null); setFundErr(shownError(e, t)); } });
    return () => { alive = false; };
  }, [fundId, kind]);
  useEffect(() => {
    if (!assetId) return;
    void send<{ id: string; symbol: string; precision: number }[] | any>({ type: 'searchAssets', query: assetId }).then((rows) => {
      const a = Array.isArray(rows) ? rows.find((x: any) => x.id === assetId) : null;
      if (a) { setPrecision(a.precision); setSymbol(a.symbol); }
    }, () => {});
  }, [assetId]);
  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('闪电贷交易已提交', 'Flash-loan transaction submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={onBack} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认闪电贷', 'Confirm flash loan')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} />;
  }
  const rate = Number(feeRate || '0');
  const submit = async () => {
    let ops: unknown[];
    if (kind === 'borrow') {
      const raw = parseAmount(amount, precision);
      const pair = buildFlashLoanPair({ accountId, fundId: fundId.trim(), assetId, amount: raw, feeRate: Number.isFinite(rate) ? rate : 0 });
      ops = [['samet_fund_borrow', pair[0][1]], ['samet_fund_repay', pair[1][1]]];
    } else if (kind === 'create') {
      const raw = parseAmount(amount, precision);
      ops = [['samet_fund_create', {
        fee: { amount: 0, asset_id: '1.3.0' }, owner_account: accountId,
        balance: raw.toString(), asset_type: assetId, fee_rate: rate, extensions: [],
      }]];
    } else if (kind === 'delete') {
      ops = [['samet_fund_delete', {
        fee: { amount: 0, asset_id: '1.3.0' }, owner_account: accountId, fund_id: fundId.trim(), extensions: [],
      }]];
    } else {
      ops = [['samet_fund_update', {
        fee: { amount: 0, asset_id: '1.3.0' }, owner_account: accountId, fund_id: fundId.trim(),
        delta_amount: amount.trim() ? { amount: parseAmount(amount, precision).toString(), asset_id: assetId } : undefined,
        new_fee_rate: feeRate.trim() ? rate : undefined,
        extensions: [],
      }]];
    }
    const packed = await propose.wrap(ops);
    void flow.runPreview(packed.operations, packed.signer);
  };
  const borrowFee = (() => {
    try {
      if (kind !== 'borrow' || !amount) return null;
      return fundFeeAmount(parseAmount(amount, precision), Number.isFinite(rate) ? rate : 0);
    } catch { return null; }
  })();
  return (
    <div className="screen" data-testid="defi-flash-form">
      <PageHeader title={t('闪电贷', 'Flash loan')} hint={gloss(t, 'flashLoan')} onBack={onBack} />
      <div className="screen-body">
        <div className="seg-tabs wrap" data-testid="flash-kind">
          {([['borrow', t('借款并还款', 'Borrow and repay')], ['create', t('创建资金池', 'Create fund')], ['update', t('修改资金池', 'Update fund')], ['delete', t('删除资金池', 'Delete fund')]] as const).map(([k, lab]) => (
            <button type="button" key={k} className={`seg ${kind === k ? 'active' : ''}`} data-testid={`flash-tab-${k}`} onClick={() => setKind(k)}>{lab}</button>
          ))}
        </div>
        {kind === 'borrow' ? <p className="note">{t('借款和还款会放在同一笔交易里。如果漏掉还款,整笔交易会失败,不会留下未还的债。', 'Borrow and repay are placed in the same transaction. If repay is missing the whole transaction fails and no loan is left outstanding.')}</p> : null}
        {kind !== 'create' ? (
          <>
            <ObjectPicker
              testId="flash-funds"
              manualTestId="flash-fund-id"
              value={fundId}
              onPick={setFundId}
              placeholder={t('搜索闪电贷资金池', 'Search flash-loan funds')}
              manualPlaceholder="1.20.…"
              choices={funds.map((f) => {
                const prec = f.precision ?? 0;
                return { id: f.id, title: `${f.symbol || f.assetId} · ${formatAmount(f.balance, prec)}`, sub: `${t('费率', 'Fee')} ${feeRatePercent(f.feeRate)}` };
              })}
            />
            {fund ? <span className="hint" data-testid="flash-fund-hint">{t('余额', 'Balance')} {formatAmount(fund.balance ?? 0, precision)} {symbol} · {t('费率', 'Fee rate')} {feeRatePercent(Number(fund.fee_rate))}</span> : null}
            {fundErr ? <span className="hint bad">{fundErr}</span> : null}
          </>
        ) : null}
        {kind === 'create' || kind === 'update' || kind === 'borrow' ? (
          <label className="field"><span className="field-label">{kind === 'update' ? t('数量变化(可选)', 'Delta amount (optional)') : t('数量', 'Amount')}</span>
            <input data-testid="flash-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0" />
            <span className="hint">{symbol}</span>
          </label>
        ) : null}
        {kind === 'create' || kind === 'update' || kind === 'borrow' ? (
          <label className="field"><span className="field-label">{t('费率(百万分比)', 'Fee rate (millionths)')}</span>
            <input data-testid="flash-fee-rate" value={feeRate} onChange={(e) => setFeeRate(e.target.value)} inputMode="numeric" />
            <span className="hint page-title-row">{t('费率单位', 'Fee units')}<HelpTip text={gloss(t, 'flashFee')} /></span>
          </label>
        ) : null}
        {borrowFee != null ? <div className="small" data-testid="flash-fee-preview">{t('预计资金池费用', 'Estimated fund fee')} {formatAmount(borrowFee.toString(), precision)} {symbol}</div> : null}
        {propose.bar}
        <ErrorBox error={flow.previewRun.error} />
        <button className="primary big" data-testid="flash-continue" disabled={watchOnly || flow.previewRun.busy || (kind !== 'create' && !fundId.trim()) || ((kind === 'borrow' || kind === 'create') && !amount)} onClick={() => void submit().catch((e) => flow.previewRun.setError(shownError(e, t)))}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button>
      </div>
    </div>
  );
}

function LtmForm({ state, account, watchOnly, onBack }: { state: WalletState; account: { id: string; name: string }; watchOnly: boolean; onBack: () => void }) {
  const t = useT();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(account.id);
  const propose = usePropose(account.id, state.accounts.filter((a) => a.network === state.network));
  const [status, setStatus] = useState<LifetimeStatus | null>(null);
  const load = useAsync();
  useEffect(() => { void load.run(async () => setStatus(await send({ type: 'getLifetimeStatus', accountId: account.id }))); }, [account.id]);
  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('升级已提交', 'Upgrade submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={onBack} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    return <ConfirmOps title={t('确认升级终身会员', 'Confirm lifetime upgrade')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={account.name} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} headline={t('升级终身会员', 'Upgrade to lifetime member')} />;
  }
  return (
    <div className="screen" data-testid="defi-ltm-form">
      <PageHeader title={t('升级终身会员', 'Upgrade to lifetime member')} hint={gloss(t, 'ltm')} onBack={onBack} />
      <div className="screen-body">
        {load.busy && !status ? <div className="small muted">{t('正在读取会费…', 'Loading fee…')}</div> : null}
        <ErrorBox error={load.error} />
        {status?.isLifetime ? (
          <>
            <div className="ok" data-testid="ltm-already">{t('该账户已经是终身会员。', 'This account is already a lifetime member.')}</div>
            <p className="small muted" data-testid="ltm-benefits">{gloss(t, 'ltmAlready')}</p>
          </>
        ) : status ? (
          <>
            <p className="page-title-row">{t('升级为终身会员需要支付一次性会费,之后不必再缴年费。', 'Upgrading to a lifetime member requires a one-time fee; no annual fee afterwards.')}<HelpTip text={gloss(t, 'ltmUpgrade')} /></p>
            <div className="info-note" data-testid="ltm-cashback">{gloss(t, 'ltmUpgrade')}</div>
            <dl className="kv-list">
              <dt>{t('终身会费', 'Lifetime fee')}</dt>
              <dd data-testid="ltm-fee">{formatAmount(status.fee, status.feePrecision)} {status.feeSymbol}</dd>
            </dl>
          </>
        ) : null}
        {propose.bar}
        <ErrorBox error={flow.previewRun.error} />
        <button className="primary big" data-testid="ltm-continue" disabled={watchOnly || flow.previewRun.busy || !status || status.isLifetime} onClick={() => void propose.wrap([['account_upgrade', {
          fee: { amount: 0, asset_id: '1.3.0' }, account_to_upgrade: account.id, upgrade_to_lifetime_member: true, extensions: [],
        }]]).then((packed) => flow.runPreview(packed.operations, packed.signer)).catch((e) => flow.previewRun.setError(shownError(e, t)))}>{flow.previewRun.busy ? t('准备中…', 'Preparing…') : t('继续', 'Continue')}</button>
      </div>
    </div>
  );
}
