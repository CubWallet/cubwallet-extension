import React, { useEffect, useMemo, useState } from 'react';
import { send, useAsync, ErrorBox } from './common';
import { useT, useExplorer, usePrefs } from './prefs';
import { ChainIdNote, HelpTip, PageHeader, TxSuccess } from './kit';
import { gloss } from '../lib/glossary';
import { formatAmount, parseAmount } from '../lib/amount';
import {
  AUTO_REPAY, chainTimePlus, collateralPriceFromPerUnit, collateralReleased, creditAcceptPlan, creditCreateTerms, creditFee, creditOfferIdle, sortCreditOffers,
} from '../lib/credit';
import { formatProposalExpiration } from '../lib/proposal-wrap';
import { biError, shownError, type BiError } from '../lib/amount';
import { localizeError } from '../lib/error-en';
import type { CreditDealView, CreditOfferView } from '../background/extra-data';
import type { BalanceView, WalletState } from '../lib/messages';
import { ConfirmOps, useOpsFlow } from './ops-flow';
import { usePropose } from './propose';

type Tab = 'browse' | 'mine' | 'borrow' | 'deals';

const FEE = { amount: 0, asset_id: '1.3.0' };

function allowZero(input: string, precision: number): bigint {
  const t = input.trim();
  if (!t || t === '0' || /^0+(\.0+)?$/.test(t)) return 0n;
  return parseAmount(t, precision);
}

function fmtDur(sec: number, zh: boolean): string {
  if (!Number.isFinite(sec) || sec < 0) return zh ? '—' : '—';
  if (sec % 86400 === 0) {
    const n = sec / 86400;
    return zh ? `${n} 天` : `${n} ${n === 1 ? 'day' : 'days'}`;
  }
  if (sec % 3600 === 0) {
    const n = sec / 3600;
    return zh ? `${n} 小时` : `${n} ${n === 1 ? 'hour' : 'hours'}`;
  }
  return zh ? `${sec} 秒` : `${sec} ${sec === 1 ? 'second' : 'seconds'}`;
}

function errText(e: unknown, langEn: boolean): string {
  return shownError(e, (zh, en) => (langEn ? en : zh));
}

function failText(e: unknown, tr: (zh: string, en: string) => string): string {
  return shownError(e, tr);
}

export function CreditScreen({ state, accountId, watchOnly, onBack }: { state: WalletState; accountId: string; watchOnly: boolean; onBack: () => void }) {
  const t = useT();
  const { lang } = usePrefs();
  const explorer = useExplorer(state.network);
  const flow = useOpsFlow(accountId);
  const propose = usePropose(accountId, state.accounts.filter((a) => a.network === state.network));
  const load = useAsync();
  const [tab, setTab] = useState<Tab>('browse');
  const [balances, setBalances] = useState<BalanceView[]>([]);
  const [assetId, setAssetId] = useState('1.3.0');
  const [assetQ, setAssetQ] = useState('');
  const [foundAsset, setFoundAsset] = useState<{ id: string; symbol: string } | null>(null);
  const [showIdle, setShowIdle] = useState(false);
  const [offers, setOffers] = useState<CreditOfferView[]>([]);
  const [mine, setMine] = useState<CreditOfferView[]>([]);
  const [deals, setDeals] = useState<CreditDealView[]>([]);
  const [dealRole, setDealRole] = useState<'borrower' | 'lender'>('borrower');
  const [note, setNote] = useState<string | null>(null);
  const [offer, setOffer] = useState<CreditOfferView | null>(null);
  const [colIdx, setColIdx] = useState(0);
  const [colAmt, setColAmt] = useState('');
  const [borrowAmt, setBorrowAmt] = useState('');
  const [minHours, setMinHours] = useState('');
  const [autoRepay, setAutoRepay] = useState(0);
  const [repayId, setRepayId] = useState('');
  const [repayAmt, setRepayAmt] = useState('');

  const asset = balances.find((b) => b.asset_id === assetId) ?? { asset_id: '1.3.0', symbol: 'BTS', precision: 5, amount: '0' };

  const reloadOffers = (id = assetId) => load.run(async () => {
    const r = await send<{ offers: CreditOfferView[]; note: { unsupported: boolean; error?: string } }>({ type: 'getCreditOffers', assetId: id });
    setOffers(r.offers);
    setNote(r.note.unsupported ? t('当前节点不支持借贷报价查询。', 'This node does not support credit-offer queries.') : (r.note.error ? localizeError(r.note.error, lang) : null));
  });
  const reloadMine = () => load.run(async () => {
    const r = await send<{ offers: CreditOfferView[]; note: { unsupported: boolean; error?: string } }>({ type: 'getCreditOffers', ownerId: accountId });
    setMine(r.offers);
    setNote(r.note.unsupported ? t('当前节点不支持借贷报价查询。', 'This node does not support credit-offer queries.') : (r.note.error ? localizeError(r.note.error, lang) : null));
  });
  const reloadDeals = (role = dealRole) => load.run(async () => {
    const r = await send<{ deals: CreditDealView[]; note: { unsupported: boolean; error?: string } }>({ type: 'getCreditDeals', accountId, role });
    setDeals(r.deals);
    setNote(r.note.unsupported ? t('当前节点不支持借贷合约查询。', 'This node does not support credit-deal queries.') : (r.note.error ? localizeError(r.note.error, lang) : null));
  });

  useEffect(() => { void send<BalanceView[]>({ type: 'getBalances', accountId }).then(setBalances, () => setBalances([])); }, [accountId]);
  useEffect(() => {
    if (tab === 'browse' || tab === 'borrow') void reloadOffers();
    if (tab === 'mine') void reloadMine();
    if (tab === 'deals') void reloadDeals();
  }, [tab, accountId, assetId, dealRole]);

  if (flow.step === 'success' && flow.txid) {
    return <TxSuccess title={t('借贷交易已提交', 'Credit transaction submitted')} message={t('交易已提交。可在区块浏览器查看。', 'Submitted. View it in the explorer.')} txid={flow.txid} txUrl={explorer('tx', flow.txid)} pendingLabel={t('处理中', 'Pending')} doneLabel={t('完成', 'Done')} onBack={onBack} onDone={() => { flow.setStep('form'); if (tab === 'mine') void reloadMine(); else if (tab === 'deals') void reloadDeals(); else void reloadOffers(); }} pageTestId="defi-success" cardTestId="defi-success-card" txidTestId="defi-txid" doneTestId="defi-done" />;
  }
  if (flow.step === 'confirm' && flow.preview) {
    const terms = creditCreateTerms(flow.ops);
    const details = terms ? (
      <dl className="kv-list" data-testid="credit-create-terms">
        <dt>{t('费率', 'Fee rate')}</dt><dd>{(terms.feeRate / 10000).toFixed(2)}%</dd>
        <dt>{t('最长期限', 'Maximum duration')}</dt><dd>{fmtDur(terms.maxDurationSeconds, lang !== 'en')}</dd>
      </dl>
    ) : undefined;
    return <ConfirmOps title={t('确认借贷操作', 'Confirm credit operation')} preview={flow.preview} operations={flow.ops} busy={flow.submit.busy} error={flow.submit.error} txError={flow.preview.txError} accountName={state.accounts.find((a) => a.id === accountId)?.name ?? ''} requiresOwner={flow.preview.requiresOwner} onBack={flow.backToForm} onSubmit={flow.runExecute} details={details} />;
  }

  return (
    <div className="screen" data-testid="defi-credit">
      <PageHeader title={t('借贷', 'Credit')} hint={gloss(t, 'creditFee')} onBack={onBack} />
      <div className="screen-body">
        <div className="seg-tabs wrap" data-testid="credit-tabs">
          {([['browse', t('报价', 'Offers')], ['mine', t('我的报价', 'My offers')], ['borrow', t('借款', 'Borrow')], ['deals', t('合约', 'Deals')]] as const).map(([k, lab]) => (
            <button type="button" key={k} className={`seg ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{lab}</button>
          ))}
        </div>
        <ErrorBox error={load.error} />
        {note ? <div className="warn" data-testid="credit-note">{note}</div> : null}
        {tab === 'browse' || tab === 'borrow' ? (
          <>
            <label className="field"><span className="field-label">{t('按资产筛选', 'Filter by asset')}</span>
              <select data-testid="credit-asset" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
                {(foundAsset && !balances.some((b) => b.asset_id === foundAsset.id) ? [{ asset_id: foundAsset.id, symbol: foundAsset.symbol, precision: 5, amount: '0' }] : []).concat(balances.length ? balances : [asset]).map((b) => <option key={b.asset_id} value={b.asset_id}>{b.symbol}</option>)}
              </select>
            </label>
            <div className="field-row">
              <label className="field grow"><span className="field-label">{t('搜索任意资产', 'Search any asset')}</span>
                <input data-testid="credit-asset-q" value={assetQ} onChange={(e) => setAssetQ(e.target.value)} placeholder="USD" spellCheck={false} /></label>
              <button type="button" className="small-btn inline-btn" data-testid="credit-asset-search" onClick={() => void send<{ id: string; symbol: string }[]>({ type: 'searchAssets', query: assetQ.trim() }).then((rows) => {
                const hit = rows.find((a) => a.symbol.toLowerCase() === assetQ.trim().toLowerCase()) ?? rows[0];
                if (!hit) { flow.previewRun.setError(t('找不到该资产', 'Asset not found')); return; }
                setFoundAsset(hit); setAssetId(hit.id);
              }, (e) => flow.previewRun.setError(errText(e, lang === 'en')))}>{t('搜索', 'Search')}</button>
            </div>
          </>
        ) : null}
        {tab === 'browse' ? (
          <>
            <label className="check-line"><input type="checkbox" data-testid="credit-show-idle" checked={showIdle} onChange={(e) => setShowIdle(e.target.checked)} /> {t('显示已关闭或余额为 0 的报价', 'Show disabled or empty offers')}</label>
            <OfferList offers={sortCreditOffers(offers.filter((o) => o.owner !== accountId)).filter((o) => showIdle || !creditOfferIdle(o))} onBorrow={(o) => { setOffer(o); setTab('borrow'); setColIdx(0); }} zh={lang !== 'en'} />
          </>
        ) : null}
        {tab === 'mine' ? <MineOffers accountId={accountId} watchOnly={watchOnly} offers={mine} propose={propose} flow={flow} /> : null}
        {tab === 'borrow' ? (
          <BorrowForm
            accountId={accountId} watchOnly={watchOnly} balances={balances} offers={offers.filter((o) => o.enabled && o.owner !== accountId)}
            offer={offer} setOffer={setOffer} colIdx={colIdx} setColIdx={setColIdx} colAmt={colAmt} setColAmt={setColAmt}
            borrowAmt={borrowAmt} setBorrowAmt={setBorrowAmt} minHours={minHours} setMinHours={setMinHours} autoRepay={autoRepay} setAutoRepay={setAutoRepay}
            propose={propose} flow={flow} langZh={lang !== 'en'}
          />
        ) : null}
        {tab === 'deals' ? (
          <Deals
            accountId={accountId} watchOnly={watchOnly} deals={deals} role={dealRole} setRole={setDealRole}
            repayId={repayId} setRepayId={setRepayId} repayAmt={repayAmt} setRepayAmt={setRepayAmt}
            propose={propose} flow={flow}
          />
        ) : null}
        {tab === 'browse' ? (
          <CreateOffer accountId={accountId} watchOnly={watchOnly} balances={balances.length ? balances : [asset]} propose={propose} flow={flow} />
        ) : null}
      </div>
    </div>
  );
}

function OfferList({ offers, onBorrow, zh }: { offers: CreditOfferView[]; onBorrow: (o: CreditOfferView) => void; zh: boolean }) {
  const t = useT();
  if (!offers.length) return <div className="empty">{t('没有进行中的报价', 'No open offers')}</div>;
  return (
    <ul className="card-list" data-testid="credit-offers">
      {offers.map((o) => (
        <li key={o.id} data-testid="credit-offer">
          <span className="grow">
            <b>{formatAmount(o.currentBalance, o.precision)} {o.symbol || o.assetId}</b>
            <span className="menu-sub">{o.ownerName || o.owner} · {t('费率', 'Fee')} {(o.feeRate / 10000).toFixed(2)}% · {t('最长', 'Max')} {fmtDur(o.maxDurationSeconds, zh)}</span>
            {o.enabled ? null : <span className="menu-sub">{t('已关闭', 'disabled')}</span>}
          </span>
          <button type="button" className="small-btn" disabled={!o.enabled} onClick={() => onBorrow(o)}>{t('借入', 'Borrow')}</button>
        </li>
      ))}
    </ul>
  );
}

function CreateOffer({ accountId, watchOnly, balances, propose, flow }: {
  accountId: string; watchOnly: boolean; balances: BalanceView[];
  propose: ReturnType<typeof usePropose>; flow: ReturnType<typeof useOpsFlow>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [assetId, setAssetId] = useState(balances[0]?.asset_id ?? '1.3.0');
  const asset = balances.find((b) => b.asset_id === assetId) ?? balances[0]!;
  const [amount, setAmount] = useState('');
  const [feeRate, setFeeRate] = useState('10000');
  const [days, setDays] = useState('30');
  const [minDeal, setMinDeal] = useState('0');
  const [enabled, setEnabled] = useState(true);
  const [disableDays, setDisableDays] = useState('60');
  const [colAsset, setColAsset] = useState('');
  const [perUnit, setPerUnit] = useState('');
  const [borrower, setBorrower] = useState('');
  const [borrowerMax, setBorrowerMax] = useState('');
  if (!open) return <button type="button" data-testid="credit-create-open" onClick={() => setOpen(true)}>{t('创建报价', 'Create an offer')}</button>;
  const submit = async () => {
    const rate = Number(feeRate);
    const maxDur = Math.round(Number(days) * 86400);
    const off = Math.round(Number(disableDays) * 86400);
    if (!Number.isFinite(maxDur) || maxDur <= 0) throw new Error(t('期限无效', 'Duration is invalid'));
    const collateral: [string, { base: { amount: string; asset_id: string }; quote: { amount: string; asset_id: string } }][] = [];
    if (colAsset && perUnit) {
      const col = balances.find((b) => b.asset_id === colAsset);
      const prec = col?.precision ?? 5;
      const price = collateralPriceFromPerUnit(asset.asset_id, asset.precision, colAsset, prec, parseAmount(perUnit, prec));
      collateral.push([colAsset, price]);
    }
    const borrowers: [string, string][] = [];
    if (borrower.trim()) {
      const name = borrower.trim().toLowerCase();
      const rows = await send<{ name: string; id: string }[]>({ type: 'lookupAccounts', prefix: name, limit: 5 });
      const acc = rows.find((a) => a.name.toLowerCase() === name);
      if (!acc) throw new Error(t('找不到借款人', 'Borrower not found'));
      borrowers.push([acc.id, (borrowerMax.trim() ? parseAmount(borrowerMax, asset.precision) : parseAmount(amount, asset.precision)).toString()]);
    }
    const packed = await propose.wrap([['credit_offer_create', {
      fee: FEE, owner_account: accountId, asset_type: asset.asset_id,
      balance: parseAmount(amount, asset.precision).toString(),
      fee_rate: rate, max_duration_seconds: maxDur, min_deal_amount: allowZero(minDeal, asset.precision).toString(),
      enabled, auto_disable_time: chainTimePlus(off),
      acceptable_collateral: collateral, acceptable_borrowers: borrowers, extensions: [],
    }]]);
    void flow.runPreview(packed.operations, packed.signer);
  };
  return (
    <div className="form-card" data-testid="credit-create">
      <h3 className="defi-sub tight">{t('创建报价', 'Create an offer')}</h3>
      <label className="field"><span className="field-label">{t('借出资产', 'Asset to lend')}</span>
        <select value={assetId} onChange={(e) => setAssetId(e.target.value)}>{balances.map((b) => <option key={b.asset_id} value={b.asset_id}>{b.symbol}</option>)}</select></label>
      <label className="field"><span className="field-label">{t('数量', 'Amount')}</span>
        <input data-testid="credit-create-amount" value={amount} onChange={(e) => setAmount(e.target.value.trim())} inputMode="decimal" /></label>
      <div className="field-row">
        <label className="field grow"><span className="field-label page-title-row">{t('费率(百万分比)', 'Fee rate (millionths)')}<HelpTip text={gloss(t, 'creditFee')} /></span>
          <input data-testid="credit-fee-rate" value={feeRate} onChange={(e) => setFeeRate(e.target.value.trim())} inputMode="numeric" /></label>
        <label className="field grow"><span className="field-label page-title-row">{t('最长期限(天)', 'Max duration (days)')}<HelpTip text={gloss(t, 'creditDuration')} /></span>
          <input data-testid="credit-days" value={days} onChange={(e) => setDays(e.target.value.trim())} inputMode="decimal" /></label>
      </div>
      <label className="field"><span className="field-label">{t('最小成交(可 0)', 'Minimum deal (0 allowed)')}</span>
        <input value={minDeal} onChange={(e) => setMinDeal(e.target.value.trim())} inputMode="decimal" /></label>
      <label className="check-line"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> {t('立即启用', 'Enabled now')}</label>
      <label className="field"><span className="field-label">{t('自动关闭(天后)', 'Auto-disable after (days)')}</span>
        <input value={disableDays} onChange={(e) => setDisableDays(e.target.value.trim())} inputMode="decimal" /></label>
      <label className="field"><span className="field-label page-title-row">{t('可接受抵押(可选)', 'Acceptable collateral (optional)')}<HelpTip text={gloss(t, 'creditCollateral')} /></span>
        <select value={colAsset} onChange={(e) => setColAsset(e.target.value)}>
          <option value="">{t('暂不限制抵押物', 'No collateral type yet')}</option>
          {balances.filter((b) => b.asset_id !== asset.asset_id).map((b) => <option key={b.asset_id} value={b.asset_id}>{b.symbol}</option>)}
        </select></label>
      {colAsset ? <label className="field"><span className="field-label page-title-row">{t('每 1 单位借款需要的抵押', 'Collateral required per 1 borrowed')}<HelpTip text={gloss(t, 'creditCollateral')} /></span>
        <input data-testid="credit-per-unit" value={perUnit} onChange={(e) => setPerUnit(e.target.value.trim())} inputMode="decimal" /></label> : null}
      <label className="field"><span className="field-label">{t('指定借款人(空则任何人)', 'Allowed borrower (empty = anyone)')}</span>
        <input value={borrower} onChange={(e) => setBorrower(e.target.value)} spellCheck={false} placeholder="account-name" /></label>
      {borrower ? <label className="field"><span className="field-label">{t('该借款人上限', 'Cap for that borrower')}</span>
        <input value={borrowerMax} onChange={(e) => setBorrowerMax(e.target.value.trim())} inputMode="decimal" /></label> : null}
      <p className="small muted page-title-row">{t('费率说明', 'Fee notes')}<HelpTip text={gloss(t, 'creditFee')} /></p>
      {propose.bar}
      <ErrorBox error={flow.previewRun.error} />
      <button type="button" className="primary" data-testid="credit-create-go" disabled={watchOnly || !amount} onClick={() => void submit().catch((e) => flow.previewRun.setError(failText(e, t)))}>{t('继续', 'Continue')}</button>
    </div>
  );
}

function MineOffers({ accountId, watchOnly, offers, propose, flow }: {
  accountId: string; watchOnly: boolean; offers: CreditOfferView[];
  propose: ReturnType<typeof usePropose>; flow: ReturnType<typeof useOpsFlow>;
}) {
  const t = useT();
  const [edit, setEdit] = useState<string>('');
  const [delta, setDelta] = useState('');
  const [feeRate, setFeeRate] = useState('');
  const [enabled, setEnabled] = useState(true);
  if (!offers.length) return <div className="empty">{t('你还没有借贷报价', 'You have no credit offers')}</div>;
  const run = async (ops: unknown[]) => {
    const packed = await propose.wrap(ops);
    void flow.runPreview(packed.operations, packed.signer);
  };
  return (
    <>
      <ul className="card-list" data-testid="credit-mine">
        {offers.map((o) => (
          <li key={o.id} className="order-li" data-testid="credit-mine-row">
            <span className="grow"><b>{formatAmount(o.currentBalance, o.precision)} {o.symbol || o.assetId}</b><span className="menu-sub">{o.enabled ? t('启用', 'on') : t('关闭', 'off')}</span></span>
            <button type="button" className="small-btn" onClick={() => { setEdit(o.id); setFeeRate(String(o.feeRate)); setEnabled(o.enabled); }}>{t('修改', 'Edit')}</button>
            <button type="button" className="small-btn danger" data-testid="credit-delete" disabled={watchOnly} onClick={() => void run([['credit_offer_delete', { fee: FEE, owner_account: accountId, offer_id: o.id, extensions: [] }]]).catch((e) => flow.previewRun.setError(failText(e, t)))}>{t('删除', 'Delete')}</button>
            {edit === o.id ? (
              <div className="order-edit">
                <ChainIdNote id={o.id} />
                <label className="field"><span className="field-label">{t('数量变化(正数增加)', 'Delta (positive adds)')}</span>
                  <input data-testid="credit-delta" value={delta} onChange={(e) => setDelta(e.target.value.trim())} inputMode="decimal" /></label>
                <label className="field"><span className="field-label">{t('新费率(可空)', 'New fee rate (optional)')}</span>
                  <input value={feeRate} onChange={(e) => setFeeRate(e.target.value.trim())} inputMode="numeric" /></label>
                <label className="check-line"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> {t('启用', 'Enabled')}</label>
                <button type="button" className="primary" data-testid="credit-update-go" disabled={watchOnly} onClick={() => {
                  const prec = o.precision;
                  const body: Record<string, unknown> = { fee: FEE, owner_account: accountId, offer_id: o.id, enabled, extensions: [] };
                  if (delta) {
                    const neg = delta.startsWith('-');
                    const raw = parseAmount(neg ? delta.slice(1) : delta, prec);
                    body.delta_amount = { amount: (neg ? -raw : raw).toString(), asset_id: o.assetId };
                  }
                  if (feeRate) body.fee_rate = Number(feeRate);
                  void run([['credit_offer_update', body]]).catch((e) => flow.previewRun.setError(failText(e, t)));
                }}>{t('继续', 'Continue')}</button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {propose.bar}
      <ErrorBox error={flow.previewRun.error} />
    </>
  );
}

function BorrowForm(props: {
  accountId: string; watchOnly: boolean; balances: BalanceView[]; offers: CreditOfferView[];
  offer: CreditOfferView | null; setOffer: (o: CreditOfferView | null) => void;
  colIdx: number; setColIdx: (n: number) => void; colAmt: string; setColAmt: (s: string) => void;
  borrowAmt: string; setBorrowAmt: (s: string) => void; minHours: string; setMinHours: (s: string) => void;
  autoRepay: number; setAutoRepay: (n: number) => void;
  propose: ReturnType<typeof usePropose>; flow: ReturnType<typeof useOpsFlow>; langZh: boolean;
}) {
  const t = useT();
  const { offer } = props;
  const col = offer?.collateral[props.colIdx];
  const bal = props.balances.find((b) => b.asset_id === col?.assetId);
  const [unpaid, setUnpaid] = useState<{ known: boolean; amount: bigint; error?: string }>({ known: false, amount: 0n });
  useEffect(() => {
    if (!offer) return;
    let stop = false;
    setUnpaid({ known: false, amount: 0n });
    void send<{ unpaid: string; known: boolean; note: { error?: string } }>({ type: 'getCreditUnpaid', offerId: offer.id, accountId: props.accountId }).then((r) => {
      if (stop) return;
      setUnpaid({ known: r.known, amount: BigInt(r.unpaid || '0'), error: r.known ? undefined : (r.note.error || t('无法读取已借未还', 'Could not load unpaid debt')) });
    }, (e) => { if (!stop) setUnpaid({ known: false, amount: 0n, error: shownError(e, t) }); });
    return () => { stop = true; };
  }, [offer?.id, props.accountId]);
  const plan = useMemo(() => {
    if (!offer || !col) return null;
    const loose = (input: string, precision: number) => {
      const raw = input.trim();
      if (!raw || /^0+(\.0+)?$/.test(raw)) return 0n;
      return parseAmount(raw, precision);
    };
    try {
      const collateral = loose(props.colAmt, col.precision);
      const borrow = loose(props.borrowAmt, offer.precision);
      const minSec = props.minHours.trim() === '' ? offer.maxDurationSeconds : Math.round(Number(props.minHours) * 3600);
      return creditAcceptPlan({
        collateral, priceBase: BigInt(col.baseAmount), priceQuote: BigInt(col.quoteAmount),
        offerBalance: BigInt(offer.currentBalance), minDeal: BigInt(offer.minDealAmount),
        whitelist: offer.borrowers.length ? offer.borrowers.map((b) => ({ accountId: b.accountId, limit: BigInt(b.max) })) : null,
        borrower: props.accountId,
        alreadyBorrowed: unpaid.amount,
        unpaidKnown: unpaid.known || offer.borrowers.length === 0,
        borrow, feeRate: offer.feeRate, minDurationSeconds: minSec, maxDurationSeconds: offer.maxDurationSeconds,
      });
    } catch (e) {
      const err = e as BiError;
      return { error: err.message, errorEn: err.en || err.message } as const;
    }
  }, [offer, col, props.colAmt, props.borrowAmt, props.minHours, props.accountId, unpaid]);

  const submit = async () => {
    if (!offer || !col || !plan || 'error' in plan) return;
    if (plan.problems.length) throw biError(plan.problems[0]!.zh, plan.problems[0]!.en);
    const minSec = props.minHours.trim() === '' ? offer.maxDurationSeconds : Math.round(Number(props.minHours) * 3600);
    const packed = await props.propose.wrap([['credit_offer_accept', {
      fee: FEE, borrower: props.accountId, offer_id: offer.id,
      borrow_amount: { amount: parseAmount(props.borrowAmt, offer.precision).toString(), asset_id: offer.assetId },
      collateral: { amount: parseAmount(props.colAmt, col.precision).toString(), asset_id: col.assetId },
      max_fee_rate: offer.feeRate,
      min_duration_seconds: minSec,
      extensions: props.autoRepay ? { auto_repay: props.autoRepay } : [],
    }]]);
    void props.flow.runPreview(packed.operations, packed.signer);
  };

  return (
    <div data-testid="credit-borrow">
      <label className="field"><span className="field-label">{t('选择报价', 'Offer')}</span>
        <select data-testid="credit-offer-pick" value={offer?.id ?? ''} onChange={(e) => props.setOffer(props.offers.find((o) => o.id === e.target.value) ?? null)}>
          <option value="">{t('请选择', 'Choose')}</option>
          {props.offers.map((o) => <option key={o.id} value={o.id}>{o.symbol} {formatAmount(o.currentBalance, o.precision)} · {o.ownerName || o.owner}</option>)}
        </select></label>
      {offer && !offer.collateral.length ? <div className="warn">{t('该报价没有可接受的抵押。', 'This offer accepts no collateral.')}</div> : null}
      {offer && col ? (
        <>
          <label className="field"><span className="field-label">{t('抵押资产', 'Collateral')}</span>
            <select data-testid="credit-collateral" value={props.colIdx} onChange={(e) => props.setColIdx(Number(e.target.value))}>
              {offer.collateral.map((c, i) => <option key={c.assetId} value={i}>{c.symbol || c.assetId}</option>)}
            </select></label>
          <label className="field"><span className="field-label">{t('抵押数量', 'Collateral amount')}</span>
            <div className="field-row">
              <input className="grow" data-testid="credit-col-amt" value={props.colAmt} onChange={(e) => props.setColAmt(e.target.value.trim())} inputMode="decimal" />
              {bal ? <button type="button" onClick={() => props.setColAmt(formatAmount(bal.amount, bal.precision).replace(/,/g, ''))}>{t('最大', 'Max')}</button> : null}
            </div></label>
          {plan && !('error' in plan) ? (
            <dl className="kv-list" data-testid="credit-plan">
              <dt>{t('已借未还', 'Unpaid on this offer')}</dt>
              <dd data-testid="credit-unpaid">{unpaid.known ? `${formatAmount(plan.alreadyBorrowed.toString(), offer.precision)} ${offer.symbol}` : (unpaid.error || t('读取中…', 'Loading…'))}</dd>
              <dt>{t('名单剩余额度', 'Remaining allowance')}</dt>
              <dd data-testid="credit-allowance">{offer.borrowers.length && !unpaid.known
                ? (unpaid.error || t('读取中…', 'Loading…'))
                : plan.remainingAllowance == null
                  ? t('不限制借款人', 'No borrower cap')
                  : `${formatAmount(plan.remainingAllowance.toString(), offer.precision)} ${offer.symbol}`}</dd>
              <dt>{t('报价余额', 'Offer balance')}</dt><dd>{formatAmount(offer.currentBalance, offer.precision)} {offer.symbol}</dd>
              <dt>{t('最小成交', 'Minimum deal')}</dt><dd>{formatAmount(offer.minDealAmount, offer.precision)} {offer.symbol}</dd>
              <dt>{t('最多可借', 'Max borrow')}</dt><dd data-testid="credit-max">{formatAmount(plan.maxBorrow.toString(), offer.precision)} {offer.symbol}</dd>
              <dt>{t('借款费用(一次)', 'Fee (one time)')}</dt><dd>{props.borrowAmt ? formatAmount(plan.fee.toString(), offer.precision) : '—'} {offer.symbol}</dd>
              <dt>{t('合约期限', 'Deal length')}</dt><dd>{fmtDur(plan.loanSeconds, props.langZh)}</dd>
            </dl>
          ) : null}
          {plan && 'error' in plan ? <div className="error">{props.langZh ? plan.error : plan.errorEn}</div> : null}
          {plan && !('error' in plan) && plan.problems.length ? <div className="warn" data-testid="credit-problems">{plan.problems.map((p) => t(p.zh, p.en)).join(' · ')}</div> : null}
          <label className="field"><span className="field-label">{t('借款数量', 'Amount to borrow')}</span>
            <div className="field-row">
              <input className="grow" data-testid="credit-borrow-amt" value={props.borrowAmt} onChange={(e) => props.setBorrowAmt(e.target.value.trim())} inputMode="decimal" />
              <button type="button" data-testid="credit-borrow-max" disabled={!(plan && !('error' in plan) && plan.maxBorrow > 0n)} onClick={() => { if (plan && !('error' in plan) && plan.maxBorrow > 0n) props.setBorrowAmt(formatAmount(plan.maxBorrow.toString(), offer.precision).replace(/,/g, '')); }}>{t('最大', 'Max')}</button>
            </div>
            {plan && !('error' in plan) && plan.maxBorrow === 0n ? <span className="hint bad" data-testid="credit-max-reason">{plan.problems[0] ? t(plan.problems[0].zh, plan.problems[0].en) : t('当前不能借入', 'Nothing can be borrowed')}</span> : null}
          </label>
          <label className="field"><span className="field-label">{t('可接受的最短期限(小时,默认为报价最长)', 'Minimum duration you accept (hours, default is the offer max)')}</span>
            <input data-testid="credit-min-hours" value={props.minHours} onChange={(e) => props.setMinHours(e.target.value.trim())} inputMode="decimal" placeholder={String(offer.maxDurationSeconds / 3600)} /></label>
          <label className="field"><span className="field-label page-title-row">{t('自动还款', 'Auto-repay')}<HelpTip text={gloss(t, 'autoRepay')} /></span>
            <select data-testid="credit-auto" value={props.autoRepay} onChange={(e) => props.setAutoRepay(Number(e.target.value))}>
              {AUTO_REPAY.map((a) => <option key={a.id} value={a.id}>{t(a.zh, a.en)}</option>)}
            </select></label>
          {props.propose.bar}
          <ErrorBox error={props.flow.previewRun.error} />
          <button type="button" className="primary big" data-testid="credit-borrow-go" disabled={props.watchOnly || props.flow.previewRun.busy} onClick={() => void submit().catch((e) => props.flow.previewRun.setError(failText(e, t)))}>{t('继续', 'Continue')}</button>
        </>
      ) : null}
    </div>
  );
}

function Deals(props: {
  accountId: string; watchOnly: boolean; deals: CreditDealView[]; role: 'borrower' | 'lender'; setRole: (r: 'borrower' | 'lender') => void;
  repayId: string; setRepayId: (s: string) => void; repayAmt: string; setRepayAmt: (s: string) => void;
  propose: ReturnType<typeof usePropose>; flow: ReturnType<typeof useOpsFlow>;
}) {
  const t = useT();
  const deal = props.deals.find((d) => d.id === props.repayId) ?? null;
  const fee = deal && props.repayAmt ? (() => { try { return creditFee(parseAmount(props.repayAmt, deal.debtPrecision), deal.feeRate); } catch { return null; } })() : null;
  const released = deal && props.repayAmt ? (() => { try { return collateralReleased(parseAmount(props.repayAmt, deal.debtPrecision), BigInt(deal.debtAmount), BigInt(deal.collateralAmount)); } catch { return null; } })() : null;
  const run = async (ops: unknown[]) => {
    const packed = await props.propose.wrap(ops);
    void props.flow.runPreview(packed.operations, packed.signer);
  };
  return (
    <div data-testid="credit-deals">
      <div className="seg-pills">
        <button type="button" className={props.role === 'borrower' ? 'pill on' : 'pill'} onClick={() => props.setRole('borrower')}>{t('我借入的', 'Borrowed')}</button>
        <button type="button" className={props.role === 'lender' ? 'pill on' : 'pill'} onClick={() => props.setRole('lender')}>{t('我借出的', 'Lent')}</button>
      </div>
      <ul className="card-list">
        {props.deals.length === 0 ? <li className="empty-card">{t('没有合约', 'No deals')}</li> : null}
        {props.deals.map((d) => {
          const when = d.latestRepayTime ? formatProposalExpiration(d.latestRepayTime) : null;
          return (
          <li key={d.id} data-testid="credit-deal" className={props.repayId === d.id ? 'selected' : undefined}>
            <button type="button" className="card-hit" onClick={() => { props.setRepayId(d.id); props.setRepayAmt(formatAmount(d.debtAmount, d.debtPrecision).replace(/,/g, '')); }}>
              <b>{formatAmount(d.debtAmount, d.debtPrecision)} {d.debtSymbol || d.debtAsset}</b>
              <span className="menu-sub">{props.role === 'borrower' ? (d.offerOwnerName || d.offerOwner) : (d.borrowerName || d.borrower)}</span>
              <span className="menu-sub">{t('抵押', 'Collateral')} {formatAmount(d.collateralAmount, d.collateralPrecision)} {d.collateralSymbol || d.collateralAsset} · {t('最晚还', 'Repay by')} {when ? `${when.local}` : d.latestRepayTime}</span>
            </button>
          </li>
          );
        })}
      </ul>
      {props.role === 'borrower' && deal ? (
        <>
          <ChainIdNote id={deal.id} />
          <label className="field"><span className="field-label">{t('还款数量', 'Repay amount')}</span>
            <div className="field-row">
              <input className="grow" data-testid="credit-repay-amt" value={props.repayAmt} onChange={(e) => props.setRepayAmt(e.target.value.trim())} inputMode="decimal" />
              <button type="button" onClick={() => props.setRepayAmt(formatAmount(deal.debtAmount, deal.debtPrecision).replace(/,/g, ''))}>{t('全部', 'All')}</button>
            </div></label>
          {fee != null ? <p className="small" data-testid="credit-repay-fee">{t('借贷费', 'Credit fee')} {formatAmount(fee.toString(), deal.debtPrecision)} {deal.debtSymbol}{released != null ? ` · ${t('退回抵押', 'Collateral back')} ${formatAmount(released.toString(), deal.collateralPrecision)} ${deal.collateralSymbol}` : ''}</p> : null}
          <label className="field"><span className="field-label page-title-row">{t('自动还款', 'Auto-repay')}<HelpTip text={gloss(t, 'autoRepay')} /></span>
            <select data-testid="credit-deal-auto" defaultValue={deal.autoRepay} id="credit-deal-auto">
              {AUTO_REPAY.map((a) => <option key={a.id} value={a.id}>{t(a.zh, a.en)}</option>)}
            </select></label>
          {props.propose.bar}
          <ErrorBox error={props.flow.previewRun.error} />
          <div className="row wrap">
            <button type="button" className="primary" data-testid="credit-repay-go" disabled={props.watchOnly} onClick={() => {
              if (fee == null) return;
              void run([['credit_deal_repay', {
                fee: FEE, account: props.accountId, deal_id: deal.id,
                repay_amount: { amount: parseAmount(props.repayAmt, deal.debtPrecision).toString(), asset_id: deal.debtAsset },
                credit_fee: { amount: fee.toString(), asset_id: deal.debtAsset },
                extensions: [],
              }]]).catch((e) => props.flow.previewRun.setError(failText(e, t)));
            }}>{t('还款', 'Repay')}</button>
            <button type="button" data-testid="credit-autorepay-go" disabled={props.watchOnly} onClick={() => {
              const sel = document.getElementById('credit-deal-auto') as HTMLSelectElement | null;
              const n = Number(sel?.value ?? deal.autoRepay);
              void run([['credit_deal_update', { fee: FEE, account: props.accountId, deal_id: deal.id, auto_repay: n, extensions: [] }]]).catch((e) => props.flow.previewRun.setError(failText(e, t)));
            }}>{t('设置自动还款', 'Set auto-repay')}</button>
          </div>
        </>
      ) : null}
    </div>
  );
}
