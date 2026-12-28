import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount } from '../../../../src/lib/amount';
import { borrowerCapText, collateralPerUnitText, sameBorrowerRows, sameCollateralRows, type BorrowerEditRow, type CollateralEditRow } from '../lib/credit-lists';
import { creditBorrowPercentCap, creditBorrowSlice, creditFeeRiskTone, isHighCreditFee } from '../lib/credit-borrow';
import {
  AUTO_REPAY, chainTimePlus, collateralPriceFromPerUnit, collateralReleased, creditAcceptPlan, creditFee, creditOfferIdle, requiredCollateral, sortCreditOffers,
} from '../../../../src/lib/credit';
import { feeRatePercent } from '../../../../src/lib/defi-ops';
import { formatProposalExpiration } from '../../../../src/lib/proposal-wrap';
import {
  loadCreditDeals, loadCreditOffers, loadUnpaidOnOffer, type CreditDealView, type CreditOfferView,
} from '../../../../src/background/extra-data';
import { AccountAvatar, AmountField, AssetIcon, AssetPickerField, CapsuleTabs, ChainIdNote, CheckRow, ConnectSubmit, EmptyState, HelpTip, Pager, SubmitHint, TextField, confirmAction, useSubmitText } from '../components/ui';
import { gloss } from '../../../../src/lib/glossary';
import { ProposeToggle } from '../components/propose';
import { ActionDrawer } from '../components/ActionDrawer';
import { manageChain } from '../lib/chain-client';
import { loadMarketCreditOffers, loadOverview, lookupAccount, type AssetRef } from '../lib/data';
import { millionthsToPercent, percentToMillionths } from '../lib/feed';
import { useLang, useT } from '../lib/i18n';
import { clampPage, matchesQuery, pageCount, pageSlice } from '../lib/list';
import { useSession } from '../lib/session';
import { parseSignedAmount } from '../lib/signed-amount';
import { FEE } from '../lib/wallet';
import { buildCreditDealUpdate } from '../lib/credit-update';
import { mapCreditDealHealthBar, mapCreditHealthBar } from '../lib/health-bar';
import { HealthBar } from '../components/HealthBar';

const CREDIT_MAX_DAYS = 380;

type Tab = 'browse' | 'mine' | 'deals';

function allowZero(input: string, precision: number): bigint {
  const t = input.trim();
  if (!t || t === '0' || /^0+(\.0+)?$/.test(t)) return 0n;
  return parseAmount(t, precision);
}

function fmtDur(sec: number, zh: boolean): string {
  if (!Number.isFinite(sec) || sec < 0) return '—';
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

export function CreditPage() {
  const t = useT();
  const { lang } = useLang();
  const s = useSession();
  const zh = lang !== 'en';
  const initialTab: Tab = s.route.mode === 'mine' || s.route.mode === 'offers' ? 'mine' : s.route.mode === 'deals' ? 'deals' : 'browse';
  const [tab, setTab] = useState<Tab>(initialTab);
  const [asset, setAsset] = useState<AssetRef | null>(null);
  const [creating, setCreating] = useState(false);
  const [offers, setOffers] = useState<CreditOfferView[]>([]);
  const [mine, setMine] = useState<CreditOfferView[]>([]);
  const [deals, setDeals] = useState<CreditDealView[]>([]);
  const [dealRole, setDealRole] = useState<'borrower' | 'lender'>('borrower');
  const [note, setNote] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [showIdle, setShowIdle] = useState(false);
  const [offer, setOffer] = useState<CreditOfferView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (s.route.mode === 'mine' || s.route.mode === 'offers') setTab('mine');
    else if (s.route.mode === 'deals') setTab('deals');
    else if (s.route.mode === 'browse' || s.route.mode === 'borrow') setTab('browse');
  }, [s.route.mode]);

  const reload = () => {
    setErr(null);
    if (tab === 'browse') {
      void loadMarketCreditOffers(asset?.id).then((r) => {
        setOffers(r.offers);
        setNote(r.note.unsupported ? t('当前节点不支持借贷报价查询。', 'This node does not support credit-offer queries.') : (r.note.error ?? null));
      }, (e) => setErr((e as Error).message));
    }
    if (tab === 'mine' && s.viewed) {
      void loadCreditOffers(manageChain, { ownerId: s.viewed.id }).then((r) => {
        setMine(r.offers);
        setNote(r.note.unsupported ? t('当前节点不支持借贷报价查询。', 'This node does not support credit-offer queries.') : (r.note.error ?? null));
      }, (e) => setErr((e as Error).message));
    }
    if (tab === 'deals' && s.viewed) {
      void loadCreditDeals(manageChain, s.viewed.id, dealRole).then((r) => {
        setDeals(r.deals);
        setNote(r.note.unsupported ? t('当前节点不支持借贷合约查询。', 'This node does not support credit-deal queries.') : (r.note.error ?? null));
      }, (e) => setErr((e as Error).message));
    }
  };
  useEffect(() => { reload(); }, [tab, asset?.id, dealRole, s.viewed?.id, s.network, s.refreshKey]);

  const browse = useMemo(() => {
    const rows = sortCreditOffers(offers.filter((o) => o.owner !== s.viewed?.id)).filter((o) => showIdle || !creditOfferIdle(o));
    return rows.filter((o) => matchesQuery(query, o.id, o.owner, o.ownerName, o.symbol, o.assetId));
  }, [offers, query, showIdle, s.viewed?.id]);
  const mineShown = useMemo(() => mine.filter((o) => matchesQuery(query, o.id, o.symbol, o.assetId)), [mine, query]);
  const dealsShown = useMemo(() => deals.filter((d) => matchesQuery(query, d.id, d.borrower, d.borrowerName, d.offerOwner, d.offerOwnerName, d.debtSymbol)), [deals, query]);

  const sign = async (ops: Array<[string, Record<string, unknown>]>) => {
    setBusy(true); setErr(null);
    try { await s.sign(ops); reload(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="stack" data-testid="page-credit">
      <section className="card">
        <div className="page-head"><h2 className="page-title-row">{t('借贷', 'Credit')}<HelpTip text={gloss(t, 'creditFee')} /></h2></div>
        <CapsuleTabs value={tab} onChange={(v) => { setTab(v); setPage(0); setQuery(''); setCreating(false); }} items={[['browse', t('市场借款', 'Market borrow')], ['mine', t('我的报价', 'My offers')], ['deals', t('合约', 'Deals')]]} testid="credit-tabs" />
      </section>
      {tab === 'browse' ? (
        <section className="card">
          <AssetPickerField label={t('按资产筛选（默认全部资产）', 'Filter by asset (all assets by default)')} value={asset} onChange={setAsset} testid="credit-asset" />
          {asset ? <div className="actions"><button type="button" className="ghost" data-testid="credit-all-assets" onClick={() => setAsset(null)}>{t('全部资产', 'All assets')}</button></div> : <p className="small muted">{t('当前显示全部资产的报价。', 'Showing offers for every asset.')}</p>}
        </section>
      ) : null}
      {note ? <div className="banner">{note}</div> : null}
      {tab === 'browse' ? (
        <>
          <section className="card">
            <TextField label={t('搜索报价', 'Search offers')} value={query} onChange={(v) => { setQuery(v); setPage(0); }} />
            <CheckRow checked={showIdle} onChange={() => setShowIdle((v) => !v)} title={t('显示已关闭或余额为 0 的报价', 'Show disabled or empty offers')} testid="credit-show-idle" />
            <div className="picker" data-testid="credit-offers" style={{ maxHeight: 'none', marginTop: 12 }}>
              {pageSlice(browse, clampPage(page, browse.length)).length === 0 ? <p className="muted">{t('没有进行中的报价', 'No open offers')}</p> : pageSlice(browse, clampPage(page, browse.length)).map((o) => (
                <React.Fragment key={o.id}>
                <div className={`pick-row ${offer?.id === o.id ? 'on' : ''}`} data-testid="credit-offer" onClick={() => { if (o.enabled) setOffer(o); }}>
                  <AssetIcon symbol={o.symbol || 'BTS'} />
                  <div>
                    <div className="row-title">{formatAmount(o.currentBalance, o.precision)} {o.symbol || o.assetId}{isHighCreditFee(o.feeRate) ? <span className={`fee-risk ${creditFeeRiskTone(o.feeRate) ?? 'warn'}`} data-testid="credit-high-fee">{t('高费率', 'High fee')} {feeRatePercent(o.feeRate)}</span> : null}</div>
                    <div className="row-sub">{o.ownerName || o.owner} · {t('费率', 'Fee')} {feeRatePercent(o.feeRate)} · {t('最长', 'Max')} {fmtDur(o.maxDurationSeconds, zh)} · {t('抵押', 'Collateral')} {o.collateral.map((c) => c.symbol || c.assetId).join(', ') || '—'}</div>
                  </div>
                  <button type="button" className="row-action" disabled={!o.enabled} onClick={(e) => { e.stopPropagation(); setOffer(o); }}>{t('借入', 'Borrow')}</button>
                </div>
                </React.Fragment>
              ))}
            </div>
            <Pager page={clampPage(page, browse.length)} pages={pageCount(browse.length)} onChange={setPage} />
          </section>
          <ActionDrawer open={!!offer && tab === 'browse'} title={t('借入', 'Borrow')} onClose={() => setOffer(null)} testid="credit-borrow-drawer">
            {offer ? <BorrowForm offers={offers.filter((row) => row.owner !== s.viewed?.id && !creditOfferIdle(row))} offer={offer} setOffer={setOffer} busy={busy} onSign={sign} compact /> : null}
          </ActionDrawer>
        </>
      ) : null}
      {tab === 'mine' ? (
        <>
          <section className="card">
            <div className="page-head">
              <h3>{t('我的报价', 'My offers')}</h3>
              <button type="button" className="primary" data-testid="credit-create-open" onClick={() => setCreating((v) => !v)}>{creating ? t('收起创建', 'Hide create') : t('创建报价', 'Create an offer')}</button>
            </div>
            {mineShown.length === 0 ? <EmptyState text={t('你还没有借贷报价。', 'You have no credit offers.')} action={t('去创建', 'Create one')} onAction={() => setCreating(true)} testid="credit-empty" /> : null}
          </section>
          {creating ? <CreateOffer asset={asset} busy={busy} onSign={sign} /> : null}
          <MineOffers offers={mineShown} query={query} setQuery={setQuery} page={page} setPage={setPage} busy={busy} onSign={sign} />
        </>
      ) : null}
      {tab === 'deals' ? (
        <Deals deals={dealsShown} role={dealRole} setRole={setDealRole} query={query} setQuery={setQuery} page={page} setPage={setPage} busy={busy} onSign={sign} />
      ) : null}
      {err ? <div className="banner bad">{err}</div> : null}
    </div>
  );
}

function CreateOffer({ asset, busy, onSign }: { asset: AssetRef | null; busy: boolean; onSign: (ops: Array<[string, Record<string, unknown>]>) => Promise<void> }) {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [lend, setLend] = useState<AssetRef | null>(asset);
  const [amount, setAmount] = useState('');
  const [feeRate, setFeeRate] = useState('1');
  const [days, setDays] = useState('30');
  const [minDeal, setMinDeal] = useState('0');
  const [enabled, setEnabled] = useState(true);
  const [disableDays, setDisableDays] = useState('60');
  const [cols, setCols] = useState<Array<{ asset: AssetRef | null; perUnit: string }>>([{ asset: null, perUnit: '' }]);
  const [borrowers, setBorrowers] = useState<Array<{ name: string; max: string }>>([{ name: '', max: '' }]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (asset) setLend(asset); }, [asset?.id]);

  const submit = async () => {
    if (!s.viewed || !lend) return;
    setErr(null);
    try {
      const maxDur = Math.round(Number(days) * 86400);
      const off = Math.round(Number(disableDays) * 86400);
      if (!Number.isFinite(maxDur) || maxDur <= 0) throw new Error(t('期限无效', 'Duration is invalid'));
      if (Number(days) > CREDIT_MAX_DAYS) throw new Error(t(`最长期限不能超过 ${CREDIT_MAX_DAYS} 天`, `Max duration cannot exceed ${CREDIT_MAX_DAYS} days`));
      if (!Number.isFinite(off) || off <= 0) throw new Error(t('自动关闭天数必须大于 0', 'Auto-disable days must be greater than 0'));
      if (Number(disableDays) > CREDIT_MAX_DAYS) throw new Error(t(`自动关闭不能超过 ${CREDIT_MAX_DAYS} 天`, `Auto-disable cannot exceed ${CREDIT_MAX_DAYS} days`));
      const collateral: [string, { base: { amount: string; asset_id: string }; quote: { amount: string; asset_id: string } }][] = [];
      for (const row of cols) {
        if (!row.asset && !row.perUnit.trim()) continue;
        if (row.asset && !row.perUnit.trim()) throw new Error(t('已选择抵押资产，请填写每单位借款需要的抵押数量', 'A collateral asset is selected. Enter the collateral required per unit borrowed.'));
        if (!row.asset && row.perUnit.trim()) throw new Error(t('请选择抵押资产', 'Choose a collateral asset'));
        if (row.asset) {
          const price = collateralPriceFromPerUnit(lend.id, lend.precision, row.asset.id, row.asset.precision, parseAmount(row.perUnit, row.asset.precision));
          collateral.push([row.asset.id, price]);
        }
      }
      if (!collateral.length) throw new Error(t('至少需要一种可接受抵押', 'At least one acceptable collateral is required'));
      const allowed: [string, string][] = [];
      for (const row of borrowers) {
        if (!row.name.trim()) continue;
        const acc = await lookupAccount(row.name);
        if (!acc) throw new Error(t('找不到借款人', 'Borrower not found'));
        allowed.push([acc.id, (row.max.trim() ? parseAmount(row.max, lend.precision) : parseAmount(amount, lend.precision)).toString()]);
      }
      await onSign([['credit_offer_create', {
        fee: FEE, owner_account: s.viewed.id, asset_type: lend.id,
        balance: parseAmount(amount, lend.precision).toString(),
        fee_rate: percentToMillionths(feeRate), max_duration_seconds: maxDur, min_deal_amount: allowZero(minDeal, lend.precision).toString(),
        enabled, auto_disable_time: chainTimePlus(off),
        acceptable_collateral: collateral, acceptable_borrowers: allowed, extensions: [],
      }]]);
    } catch (e) { setErr((e as Error).message); }
  };

  return (
    <section className="card stack" data-testid="credit-create">
      <h3>{t('创建报价', 'Create an offer')}</h3>
      <AssetPickerField label={t('借出资产', 'Asset to lend')} value={lend} onChange={setLend} />
      <AmountField label={t('数量', 'Amount')} value={amount} onChange={setAmount} unit={lend?.symbol} icon={lend?.symbol} testid="credit-create-amount" />
      <div className="two-col">
        <AmountField label={t('费率（%）', 'Fee rate (%)')} value={feeRate} onChange={setFeeRate} testid="credit-fee-rate" hint={t('例如 1 表示 1%。', 'For example, 1 means 1%.')} tip={gloss(t, 'creditFee')} />
        <AmountField label={t('最长期限（天）', 'Max duration (days)')} value={days} onChange={setDays} testid="credit-days" hint={t(`最多 ${CREDIT_MAX_DAYS} 天`, `At most ${CREDIT_MAX_DAYS} days`)} tip={gloss(t, 'creditDuration')} />
      </div>
      <AmountField label={t('最小成交（可 0）', 'Minimum deal (0 allowed)')} value={minDeal} onChange={setMinDeal} />
      <CheckRow checked={enabled} onChange={() => setEnabled((v) => !v)} title={t('立即启用', 'Enabled now')} />
      <AmountField label={t('自动关闭（天后）', 'Auto-disable after (days)')} value={disableDays} onChange={setDisableDays} hint={t(`须大于 0，最多 ${CREDIT_MAX_DAYS} 天`, `Must be greater than 0, at most ${CREDIT_MAX_DAYS} days`)} />
      {cols.map((row, i) => (
        <div key={i} className="stack">
          <AssetPickerField label={t('可接受抵押（必填）', 'Acceptable collateral (required)')} value={row.asset} onChange={(a) => setCols((cur) => cur.map((x, j) => j === i ? { ...x, asset: a } : x))} exclude={lend?.id} />
          {row.asset ? <AmountField label={t('每 1 单位借款需要的抵押', 'Collateral required per 1 borrowed')} value={row.perUnit} onChange={(v) => setCols((cur) => cur.map((x, j) => j === i ? { ...x, perUnit: v } : x))} unit={row.asset.symbol} icon={row.asset.symbol} testid={i === 0 ? 'credit-per-unit' : undefined} tip={gloss(t, 'creditCollateral')} /> : null}
        </div>
      ))}
      <div className="actions"><button type="button" className="ghost" onClick={() => setCols((cur) => [...cur, { asset: null, perUnit: '' }])}>{t('添加抵押', 'Add collateral')}</button></div>
      {borrowers.map((row, i) => (
        <div key={i} className="two-col">
          <TextField label={t('指定借款人（空则任何人）', 'Allowed borrower (empty = anyone)')} value={row.name} onChange={(v) => setBorrowers((cur) => cur.map((x, j) => j === i ? { ...x, name: v } : x))} />
          {row.name ? <AmountField label={t('该借款人上限', 'Cap for that borrower')} value={row.max} onChange={(v) => setBorrowers((cur) => cur.map((x, j) => j === i ? { ...x, max: v } : x))} /> : null}
        </div>
      ))}
      <div className="actions"><button type="button" className="ghost" onClick={() => setBorrowers((cur) => [...cur, { name: '', max: '' }])}>{t('添加借款人', 'Add borrower')}</button></div>
      {err ? <div className="banner bad">{err}</div> : null}
      <ProposeToggle />
      <div className="actions"><button type="button" className="primary" data-testid="credit-create-go" disabled={!s.canSign || busy || !amount} onClick={() => void submit()}>{submitText}</button></div>
      <SubmitHint hint={!s.canSign ? s.signHint : !amount ? t('请填写借出数量。', 'Enter the amount to lend.') : null} />
    </section>
  );
}

function MineOffers({ offers, query, setQuery, page, setPage, busy, onSign }: {
  offers: CreditOfferView[]; query: string; setQuery: (v: string) => void; page: number; setPage: (n: number) => void; busy: boolean;
  onSign: (ops: Array<[string, Record<string, unknown>]>) => Promise<void>;
}) {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const [edit, setEdit] = useState('');
  const [delta, setDelta] = useState('');
  const [feeRate, setFeeRate] = useState('');
  const [days, setDays] = useState('');
  const [minDeal, setMinDeal] = useState('');
  const [disableDays, setDisableDays] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [cols, setCols] = useState<CollateralEditRow[]>([{ asset: null, perUnit: '' }]);
  const [borrowers, setBorrowers] = useState<BorrowerEditRow[]>([{ name: '', max: '' }]);
  const [loadedCols, setLoadedCols] = useState<CollateralEditRow[]>([]);
  const [loadedBorrowers, setLoadedBorrowers] = useState<BorrowerEditRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const shown = pageSlice(offers, clampPage(page, offers.length));
  return (
    <section className="card">
      <TextField label={t('搜索我的报价', 'Search my offers')} value={query} onChange={(v) => { setQuery(v); setPage(0); }} />
      <div className="stack" data-testid="credit-mine" style={{ marginTop: 12 }}>
        {shown.length === 0 ? <p className="muted">{t('你还没有借贷报价', 'You have no credit offers')}</p> : shown.map((o) => (
          <div key={o.id} className="subcard" data-testid="credit-mine-row">
            <div className="hero-id">
              <AssetIcon symbol={o.symbol || 'BTS'} />
              <div>
                <div className="row-title">{formatAmount(o.currentBalance, o.precision)} {o.symbol || o.assetId}</div>
                <div className="row-sub">{o.enabled ? t('启用', 'on') : t('关闭', 'off')} · {feeRatePercent(o.feeRate)} · {t('最长', 'Max')} {Math.round(o.maxDurationSeconds / 86400)} {t('天', 'days')} · {t('抵押', 'Collateral')} {o.collateral.map((c) => c.symbol || c.assetId).join(', ') || '—'}</div>
              </div>
            </div>
            {BigInt(o.balance) !== BigInt(o.currentBalance) ? <p className="warn">{t('该报价仍有未还借款，须等全部还清后才能删除。', 'This offer still has unpaid loans. It can be deleted only after every deal is repaid.')}</p> : null}
            <div className="actions">
              <button type="button" className="ghost" data-testid="credit-edit" onClick={() => {
                setEdit(o.id); setFeeRate(millionthsToPercent(o.feeRate)); setEnabled(o.enabled); setDays(String(Math.round(o.maxDurationSeconds / 86400))); setMinDeal(formatAmount(o.minDealAmount, o.precision).replace(/,/g, '')); setDisableDays('');
                const nextCols = o.collateral.length ? o.collateral.map((c) => ({
                  asset: { id: c.assetId, symbol: c.symbol || c.assetId, precision: c.precision },
                  perUnit: collateralPerUnitText(c.baseAmount, c.quoteAmount, o.precision, c.precision),
                })) : [{ asset: null, perUnit: '' }];
                const nextBorrowers = o.borrowers.length ? o.borrowers.map((b) => ({
                  name: b.name || b.accountId,
                  max: borrowerCapText(b.max, o.precision),
                })) : [{ name: '', max: '' }];
                setCols(nextCols); setLoadedCols(nextCols);
                setBorrowers(nextBorrowers); setLoadedBorrowers(nextBorrowers);
              }}>{t('修改', 'Edit')}</button>
              <button type="button" className="danger" data-testid="credit-delete" disabled={!s.canSign || busy || BigInt(o.balance) !== BigInt(o.currentBalance)} onClick={() => {
                void (async () => {
                  if (!(await confirmAction(t('确认删除这个借贷报价？', 'Delete this credit offer?'), { danger: true }))) return;
                  void onSign([['credit_offer_delete', { fee: FEE, owner_account: s.viewed!.id, offer_id: o.id, extensions: [] }]]);
                })();
              }}>{t('删除', 'Delete')}</button>
            </div>
            {edit === o.id ? (
              <div className="stack">
                <AmountField label={t('数量变化（正数增加，可用负号减少）', 'Delta (positive adds, minus withdraws)')} value={delta} onChange={setDelta} testid="credit-delta" />
                <AmountField label={t('新费率（%，可空）', 'New fee rate (%, optional)')} value={feeRate} onChange={setFeeRate} />
                <AmountField label={t('最长期限（天，可空）', 'Max duration (days, optional)')} value={days} onChange={setDays} />
                <AmountField label={t('最小成交（可空）', 'Minimum deal (optional)')} value={minDeal} onChange={setMinDeal} />
                <AmountField label={t('自动关闭（天后，可空）', 'Auto-disable after days (optional)')} value={disableDays} onChange={setDisableDays} />
                <CheckRow checked={enabled} onChange={() => setEnabled((v) => !v)} title={t('启用', 'Enabled')} />
                <div data-testid="credit-collateral-list">
                  {cols.map((row, i) => (
                    <div key={i} className="stack">
                      <AssetPickerField label={t('可接受抵押', 'Acceptable collateral')} value={row.asset} onChange={(a) => setCols((cur) => cur.map((x, j) => j === i ? { ...x, asset: a } : x))} exclude={o.assetId} />
                      {row.asset ? <AmountField label={t('每 1 单位借款需要的抵押', 'Collateral required per 1 borrowed')} value={row.perUnit} onChange={(v) => setCols((cur) => cur.map((x, j) => j === i ? { ...x, perUnit: v } : x))} unit={row.asset.symbol} icon={row.asset.symbol} /> : null}
                      <div className="actions"><button type="button" className="ghost" onClick={() => setCols((cur) => cur.length <= 1 ? [{ asset: null, perUnit: '' }] : cur.filter((_, j) => j !== i))}>{t('删除这行抵押', 'Remove this collateral')}</button></div>
                    </div>
                  ))}
                  <div className="actions"><button type="button" className="ghost" onClick={() => setCols((cur) => [...cur, { asset: null, perUnit: '' }])}>{t('添加抵押', 'Add collateral')}</button></div>
                </div>
                <p className="small muted">{t('可接受抵押不能为空。名单未改动时不会提交该字段，避免误清空。', 'Acceptable collateral cannot be empty. An unchanged list is not submitted, so it cannot be cleared by accident.')}</p>
                <div data-testid="credit-borrower-list">
                  {borrowers.map((row, i) => (
                    <div key={i} className="two-col">
                      <TextField label={t('指定借款人（空则任何人）', 'Allowed borrower (empty = anyone)')} value={row.name} onChange={(v) => setBorrowers((cur) => cur.map((x, j) => j === i ? { ...x, name: v } : x))} />
                      {row.name ? <AmountField label={t('该借款人上限', 'Cap for that borrower')} value={row.max} onChange={(v) => setBorrowers((cur) => cur.map((x, j) => j === i ? { ...x, max: v } : x))} /> : null}
                      <div className="actions"><button type="button" className="ghost" onClick={() => setBorrowers((cur) => cur.length <= 1 ? [{ name: '', max: '' }] : cur.filter((_, j) => j !== i))}>{t('删除这行借款人', 'Remove this borrower')}</button></div>
                    </div>
                  ))}
                  <div className="actions"><button type="button" className="ghost" onClick={() => setBorrowers((cur) => [...cur, { name: '', max: '' }])}>{t('添加借款人', 'Add borrower')}</button></div>
                </div>
                <ProposeToggle />
                <div className="actions"><button type="button" className="primary" data-testid="credit-update-go" disabled={!s.canSign || busy} onClick={() => {
                  void (async () => {
                    try {
                      const body: Record<string, unknown> = { fee: FEE, owner_account: s.viewed!.id, offer_id: o.id, extensions: [] };
                      if (delta) body.delta_amount = { amount: parseSignedAmount(delta, o.precision).toString(), asset_id: o.assetId };
                      if (feeRate.trim() && percentToMillionths(feeRate) !== o.feeRate) body.fee_rate = percentToMillionths(feeRate);
                      if (days.trim()) {
                        const sec = Math.round(Number(days) * 86400);
                        if (!Number.isFinite(sec) || sec <= 0 || Number(days) > CREDIT_MAX_DAYS) throw new Error(t(`最长期限须在 1–${CREDIT_MAX_DAYS} 天`, `Max duration must be 1–${CREDIT_MAX_DAYS} days`));
                        if (sec !== o.maxDurationSeconds) body.max_duration_seconds = sec;
                      }
                      if (minDeal.trim()) {
                        const raw = allowZero(minDeal, o.precision).toString();
                        if (raw !== o.minDealAmount) body.min_deal_amount = raw;
                      }
                      if (disableDays.trim()) {
                        const off = Math.round(Number(disableDays) * 86400);
                        if (!Number.isFinite(off) || off <= 0 || Number(disableDays) > CREDIT_MAX_DAYS) throw new Error(t(`自动关闭须在 1–${CREDIT_MAX_DAYS} 天`, `Auto-disable must be 1–${CREDIT_MAX_DAYS} days`));
                        body.auto_disable_time = chainTimePlus(off);
                      }
                      if (enabled !== o.enabled) body.enabled = enabled;
                      if (!sameCollateralRows(cols, loadedCols)) {
                        const collateral: [string, { base: { amount: string; asset_id: string }; quote: { amount: string; asset_id: string } }][] = [];
                        for (const row of cols) {
                          if (!row.asset && !row.perUnit.trim()) continue;
                          if (row.asset && !row.perUnit.trim()) throw new Error(t('已选择抵押资产，请填写每单位借款需要的抵押数量', 'A collateral asset is selected. Enter the collateral required per unit borrowed.'));
                          if (!row.asset && row.perUnit.trim()) throw new Error(t('请选择抵押资产', 'Choose a collateral asset'));
                          if (row.asset) {
                            const price = collateralPriceFromPerUnit(o.assetId, o.precision, row.asset.id, row.asset.precision, parseAmount(row.perUnit, row.asset.precision));
                            collateral.push([row.asset.id, price]);
                          }
                        }
                        if (!collateral.length) throw new Error(t('可接受抵押不能为空', 'Acceptable collateral cannot be empty'));
                        body.acceptable_collateral = collateral;
                      }
                      if (!sameBorrowerRows(borrowers, loadedBorrowers)) {
                        const allowed: [string, string][] = [];
                        for (const row of borrowers) {
                          if (!row.name.trim()) continue;
                          const acc = await lookupAccount(row.name);
                          if (!acc) throw new Error(t(`找不到借款人 ${row.name}`, `Borrower ${row.name} not found`));
                          allowed.push([acc.id, (row.max.trim() ? parseAmount(row.max, o.precision) : 0n).toString()]);
                        }
                        body.acceptable_borrowers = allowed;
                      }
                      if (!body.delta_amount && body.fee_rate == null && body.max_duration_seconds == null && body.min_deal_amount == null && !body.auto_disable_time && body.enabled == null && !body.acceptable_collateral && !body.acceptable_borrowers) {
                        throw new Error(t('没有要修改的内容', 'Nothing to update'));
                      }
                      setErr(null);
                      await onSign([['credit_offer_update', body]]);
                    } catch (e) { setErr((e as Error).message); }
                  })();
                }}>{submitText}</button></div>
              </div>
            ) : null}
          </div>
        ))}
      </div>
      {err ? <div className="banner bad">{err}</div> : null}
      <Pager page={clampPage(page, offers.length)} pages={pageCount(offers.length)} onChange={setPage} />
    </section>
  );
}

function BorrowForm({ offers, offer, setOffer, busy, onSign, compact }: {
  offers: CreditOfferView[]; offer: CreditOfferView | null; setOffer: (o: CreditOfferView | null) => void; busy: boolean;
  onSign: (ops: Array<[string, Record<string, unknown>]>) => Promise<void>; compact?: boolean;
}) {
  const t = useT();
  const { lang } = useLang();
  const s = useSession();
  const submitText = useSubmitText();
  const zh = lang !== 'en';
  const [colIdx, setColIdx] = useState(0);
  const [colAmt, setColAmt] = useState('');
  const [borrowAmt, setBorrowAmt] = useState('');
  const [minHours, setMinHours] = useState('');
  const [autoRepay, setAutoRepay] = useState(0);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [unpaid, setUnpaid] = useState<{ known: boolean; amount: bigint; error?: string }>({ known: false, amount: 0n });
  const [balances, setBalances] = useState<Record<string, { amount: string; precision: number }>>({});
  const [err, setErr] = useState<string | null>(null);
  const shown = offers.filter((o) => matchesQuery(query, o.id, o.owner, o.ownerName, o.symbol));
  const col = offer?.collateral[colIdx];

  useEffect(() => {
    if (!s.viewed) return;
    void loadOverview(s.viewed).then((d) => {
      const map: Record<string, { amount: string; precision: number }> = {};
      for (const b of d.balances) map[b.id] = { amount: b.amount, precision: b.precision };
      setBalances(map);
    }).catch(() => setBalances({}));
  }, [s.viewed?.id, s.refreshKey]);

  useEffect(() => {
    if (!offer || !s.viewed) return;
    let stop = false;
    setUnpaid({ known: false, amount: 0n });
    void loadUnpaidOnOffer(manageChain, offer.id, s.viewed.id).then((r) => {
      if (stop) return;
      setUnpaid({ known: r.known, amount: BigInt(r.unpaid || '0'), error: r.known ? undefined : (r.note.error || t('无法读取已借未还', 'Could not load unpaid debt')) });
    }, (e) => { if (!stop) setUnpaid({ known: false, amount: 0n, error: (e as Error).message }); });
    return () => { stop = true; };
  }, [offer?.id, s.viewed?.id]);

  const plan = useMemo(() => {
    if (!offer || !col || !s.viewed) return null;
    const loose = (input: string, precision: number) => {
      const raw = input.trim();
      if (!raw || /^0+(\.0+)?$/.test(raw)) return 0n;
      return parseAmount(raw, precision);
    };
    try {
      return creditAcceptPlan({
        collateral: loose(colAmt, col.precision), priceBase: BigInt(col.baseAmount), priceQuote: BigInt(col.quoteAmount),
        offerBalance: BigInt(offer.currentBalance), minDeal: BigInt(offer.minDealAmount),
        whitelist: offer.borrowers.length ? offer.borrowers.map((b) => ({ accountId: b.accountId, limit: BigInt(b.max) })) : null,
        borrower: s.viewed.id, alreadyBorrowed: unpaid.amount, unpaidKnown: unpaid.known || offer.borrowers.length === 0,
        borrow: loose(borrowAmt, offer.precision), feeRate: offer.feeRate,
        minDurationSeconds: minHours.trim() === '' ? offer.maxDurationSeconds : Math.round(Number(minHours) * 3600),
        maxDurationSeconds: offer.maxDurationSeconds,
      });
    } catch (e) { return { error: (e as Error).message } as const; }
  }, [offer, col, colAmt, borrowAmt, minHours, s.viewed, unpaid]);

  useEffect(() => {
    if (!offer || !compact) return;
    document.getElementById(`credit-borrow-${offer.id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [offer?.id, compact]);

  const fillBorrowPct = (pct: number) => {
    if (!offer || !col || !s.viewed) return;
    const loose = (input: string, precision: number) => {
      const raw = input.trim();
      if (!raw || /^0+(\.0+)?$/.test(raw)) return 0n;
      try { return parseAmount(raw, precision); } catch { return 0n; }
    };
    const posted = loose(colAmt, col.precision);
    const available = balances[col.assetId] ? BigInt(balances[col.assetId]!.amount || '0') : 0n;
    const collateralForCap = posted > 0n ? posted : available > 0n ? available : (1n << 62n);
    let cap = 0n;
    try {
      const capPlan = creditAcceptPlan({
        collateral: collateralForCap, priceBase: BigInt(col.baseAmount), priceQuote: BigInt(col.quoteAmount),
        offerBalance: BigInt(offer.currentBalance), minDeal: BigInt(offer.minDealAmount),
        whitelist: offer.borrowers.length ? offer.borrowers.map((b) => ({ accountId: b.accountId, limit: BigInt(b.max) })) : null,
        borrower: s.viewed.id, alreadyBorrowed: unpaid.amount, unpaidKnown: unpaid.known || offer.borrowers.length === 0,
        borrow: 0n, feeRate: offer.feeRate,
        minDurationSeconds: minHours.trim() === '' ? offer.maxDurationSeconds : Math.round(Number(minHours) * 3600),
        maxDurationSeconds: offer.maxDurationSeconds,
      });
      cap = creditBorrowPercentCap(capPlan.maxBorrow);
    } catch { cap = 0n; }
    const slice = creditBorrowSlice(cap, pct);
    const text = formatAmount(slice.toString(), offer.precision).replace(/,/g, '');
    setBorrowAmt(text);
    try {
      const need = requiredCollateral(slice, BigInt(col.baseAmount), BigInt(col.quoteAmount));
      setColAmt(formatAmount(need.toString(), col.precision).replace(/,/g, ''));
    } catch { /* keep collateral */ }
  };

  const submit = async () => {
    if (!s.viewed || !offer || !col || !plan || 'error' in plan) return;
    setErr(null);
    try {
      if (plan.problems.length) throw new Error(plan.problems[0]!.zh);
      const minSec = minHours.trim() === '' ? offer.maxDurationSeconds : Math.round(Number(minHours) * 3600);
      await onSign([['credit_offer_accept', {
        fee: FEE, borrower: s.viewed.id, offer_id: offer.id,
        borrow_amount: { amount: parseAmount(borrowAmt, offer.precision).toString(), asset_id: offer.assetId },
        collateral: { amount: parseAmount(colAmt, col.precision).toString(), asset_id: col.assetId },
        max_fee_rate: offer.feeRate, min_duration_seconds: minSec,
        extensions: autoRepay ? { auto_repay: autoRepay } : [],
      }]]);
    } catch (e) { setErr((e as Error).message); }
  };

  return (
    <section className="stack" data-testid="credit-borrow" id={offer ? `credit-borrow-${offer.id}` : undefined}>
      {compact ? <h3>{offer ? `${offer.symbol} · ${offer.ownerName || t('报价', 'Offer')}` : t('填写抵押和借入数量', 'Enter collateral and borrow amount')}{offer && isHighCreditFee(offer.feeRate) ? <span className={`fee-risk ${creditFeeRiskTone(offer.feeRate) ?? 'warn'}`} data-testid="credit-high-fee">{t('高费率风险', 'High fee risk')} {feeRatePercent(offer.feeRate)}</span> : null}</h3> : (
        <>
          <TextField label={t('搜索报价', 'Search offers')} value={query} onChange={(v) => { setQuery(v); setPage(0); }} />
          <div className="picker" style={{ maxHeight: 'none' }}>
            {shown.length === 0 ? <p className="muted">{t('没有可借的报价。余额为 0 或已关闭的报价不会列出。', 'No borrowable offers. Disabled or empty offers are hidden.')}</p> : null}
            {pageSlice(shown, clampPage(page, shown.length)).map((o) => (
              <button key={o.id} type="button" className={`pick-row ${offer?.id === o.id ? 'on' : ''}`} onClick={() => { setOffer(o); setColIdx(0); }}>
                <AssetIcon symbol={o.symbol || 'BTS'} />
                <div><div className="row-title">{o.symbol} {formatAmount(o.currentBalance, o.precision)}</div><div className="row-sub">{o.ownerName || o.owner} · {t('费率', 'Fee')} {feeRatePercent(o.feeRate)} · {t('最长', 'Max')} {fmtDur(o.maxDurationSeconds, zh)} · {t('抵押', 'Collateral')} {o.collateral.map((c) => c.symbol || c.assetId).join(', ') || '—'}</div></div>
              </button>
            ))}
          </div>
          <Pager page={clampPage(page, shown.length)} pages={pageCount(shown.length)} onChange={setPage} />
        </>
      )}
      {offer && !offer.collateral.length ? <div className="banner">{t('该报价没有可接受的抵押。', 'This offer accepts no collateral.')}</div> : null}
      {offer && col ? (
        <>
          <CapsuleTabs value={String(colIdx)} onChange={(v) => setColIdx(Number(v))} items={offer.collateral.map((c, i) => [String(i), c.symbol || c.assetId])} />
          <AmountField label={t('抵押数量', 'Collateral amount')} value={colAmt} onChange={setColAmt} unit={col.symbol} icon={col.symbol} testid="credit-col-amt" hint={balances[col.assetId] ? `${t('可用', 'Available')} ${formatAmount(balances[col.assetId]!.amount, balances[col.assetId]!.precision)}` : undefined} />
          {plan && !('error' in plan) ? (
            <dl className="kv" data-testid="credit-plan">
              <dt>{t('已借未还', 'Unpaid on this offer')}</dt><dd>{unpaid.known ? `${formatAmount(plan.alreadyBorrowed.toString(), offer.precision)} ${offer.symbol}` : (unpaid.error || t('读取中…', 'Loading…'))}</dd>
              <dt>{t('最多可借', 'Max borrow')}</dt><dd>{formatAmount(plan.maxBorrow.toString(), offer.precision)} {offer.symbol}</dd>
              <dt>{t('借款费用（一次）', 'Fee (one time)')}</dt><dd>{borrowAmt ? formatAmount(plan.fee.toString(), offer.precision) : '—'} {offer.symbol}</dd>
              <dt>{t('合约期限', 'Deal length')}</dt><dd>{fmtDur(plan.loanSeconds, zh)}</dd>
            </dl>
          ) : null}
          {plan && 'error' in plan ? <div className="banner bad">{plan.error}</div> : null}
          {plan && !('error' in plan) && plan.problems.length ? <div className="banner">{plan.problems.map((p) => zh ? p.zh : p.en).join(' · ')}</div> : null}
          <AmountField label={t('借款数量', 'Amount to borrow')} value={borrowAmt} onChange={setBorrowAmt} unit={offer.symbol} icon={offer.symbol} testid="credit-borrow-amt" />
          <div className="pct-row" data-testid="credit-borrow-pct">{[25, 50, 75, 100].map((n) => <button key={n} type="button" className="ghost" data-testid={`credit-borrow-pct-${n}`} onClick={() => fillBorrowPct(n)}>{n === 100 ? t('全部', 'Max') : `${n}%`}</button>)}</div>
          {plan && !('error' in plan) && borrowAmt ? (
            <p className="small" data-testid="credit-borrow-preview">{t('预计抵押', 'Estimated collateral')} {formatAmount(plan.requiredCollateral.toString(), col.precision)} {col.symbol} · {t('利息费用', 'Fee')} {formatAmount(plan.fee.toString(), offer.precision)} {offer.symbol}</p>
          ) : null}
          {plan && !('error' in plan) && borrowAmt && colAmt ? (
            <HealthBar
              model={mapCreditHealthBar({
                posted: (() => { try { return parseAmount(colAmt, col.precision); } catch { return 0n; } })(),
                required: plan.requiredCollateral,
              })}
              zh={zh}
              kind="coverage"
              caption={`${t('已填抵押', 'Posted')} ${colAmt} ${col.symbol} · ${t('最低需要', 'Required')} ${formatAmount(plan.requiredCollateral.toString(), col.precision)} ${col.symbol}`}
              testid="credit-health"
            />
          ) : null}
          <AmountField label={t('可接受的最短期限（小时，默认为报价最长）', 'Minimum duration you accept (hours)')} value={minHours} onChange={setMinHours} testid="credit-min-hours" />
          <CapsuleTabs value={String(autoRepay)} onChange={(v) => setAutoRepay(Number(v))} items={AUTO_REPAY.map((a) => [String(a.id), zh ? a.zh : a.en])} />
          {err ? <div className="banner bad">{err}</div> : null}
          <ProposeToggle />
          <ConnectSubmit testid="credit-borrow-go" disabled={busy} busy={busy} onClick={() => void submit()}>{submitText}</ConnectSubmit>
          {offer ? <ChainIdNote id={offer.id} /> : null}
        </>
      ) : null}
    </section>
  );
}

function Deals({ deals, role, setRole, query, setQuery, page, setPage, busy, onSign }: {
  deals: CreditDealView[]; role: 'borrower' | 'lender'; setRole: (r: 'borrower' | 'lender') => void;
  query: string; setQuery: (v: string) => void; page: number; setPage: (n: number) => void; busy: boolean;
  onSign: (ops: Array<[string, Record<string, unknown>]>) => Promise<void>;
}) {
  const t = useT();
  const { lang } = useLang();
  const s = useSession();
  const submitText = useSubmitText();
  const [repayId, setRepayId] = useState('');
  const [repayAmt, setRepayAmt] = useState('');
  const [autoRepay, setAutoRepay] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const deal = deals.find((d) => d.id === repayId) ?? null;
  const fee = deal && repayAmt ? (() => { try { return creditFee(parseAmount(repayAmt, deal.debtPrecision), deal.feeRate); } catch { return null; } })() : null;
  const released = deal && repayAmt ? (() => { try { return collateralReleased(parseAmount(repayAmt, deal.debtPrecision), BigInt(deal.debtAmount), BigInt(deal.collateralAmount)); } catch { return null; } })() : null;
  const shown = pageSlice(deals, clampPage(page, deals.length));
  return (
    <section className="card stack" data-testid="credit-deals">
      <CapsuleTabs value={role} onChange={setRole} items={[['borrower', t('我借入的', 'Borrowed')], ['lender', t('我借出的', 'Lent')]]} />
      <TextField label={t('搜索合约', 'Search deals')} value={query} onChange={(v) => { setQuery(v); setPage(0); }} />
      <div className="picker" style={{ maxHeight: 'none' }}>
        {shown.length === 0 ? <p className="muted">{t('没有合约', 'No deals')}</p> : shown.map((d) => {
          const when = d.latestRepayTime ? formatProposalExpiration(d.latestRepayTime) : null;
          return (
            <div key={d.id} className={`pick-row ${repayId === d.id ? 'on' : ''}`} data-testid="credit-deal">
              <button type="button" className="credit-deal-main" onClick={() => { setRepayId(d.id); setRepayAmt(formatAmount(d.debtAmount, d.debtPrecision).replace(/,/g, '')); setAutoRepay(d.autoRepay); }}>
                <AssetIcon symbol={d.debtSymbol || 'BTS'} />
                <div>
                  <div className="row-title">{formatAmount(d.debtAmount, d.debtPrecision)} {d.debtSymbol || d.debtAsset}</div>
                  <div className="row-sub">{role === 'borrower' ? (d.offerOwnerName || d.offerOwner) : (d.borrowerName || d.borrower)} · {t('抵押', 'Collateral')} {formatAmount(d.collateralAmount, d.collateralPrecision)} {d.collateralSymbol || d.collateralAsset} · {t('最晚还', 'Repay by')} {when ? when.local : d.latestRepayTime}</div>
                  <HealthBar
                    model={mapCreditDealHealthBar(d.latestRepayTime)}
                    zh={lang !== 'en'}
                    kind="term"
                    caption={`${t('抵押', 'Collateral')} ${formatAmount(d.collateralAmount, d.collateralPrecision)} ${d.collateralSymbol || d.collateralAsset}`}
                    testid="credit-deal-health"
                  />
                </div>
              </button>
              {role === 'borrower' ? (
                <div className="credit-auto-inline" data-testid="credit-auto-inline">
                  <span className="small muted page-title-row">{t('自动还款', 'Auto-repay')}<HelpTip text={gloss(t, 'autoRepay')} />: {(AUTO_REPAY.find((a) => a.id === d.autoRepay) ?? AUTO_REPAY[0])![lang === 'en' ? 'en' : 'zh']}</span>
                  <select data-testid={`credit-auto-${d.id}`} value={d.autoRepay} disabled={!s.canSign || busy} onChange={(e) => {
                    const next = Number(e.target.value);
                    void onSign([buildCreditDealUpdate(s.viewed!.id, d.id, next)]).catch((err) => setErr((err as Error).message));
                  }}>
                    {AUTO_REPAY.map((a) => <option key={a.id} value={a.id}>{lang === 'en' ? a.en : a.zh}</option>)}
                  </select>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <Pager page={clampPage(page, deals.length)} pages={pageCount(deals.length)} onChange={setPage} />
      <ActionDrawer
        open={role === 'borrower' && !!deal}
        title={t('还款', 'Repay')}
        onClose={() => setRepayId('')}
        testid="credit-repay-drawer"
        footer={deal ? (
          <>
            <ConnectSubmit testid="credit-repay-go" disabled={busy || fee == null} busy={busy} onClick={() => {
              if (fee == null) return;
              void onSign([['credit_deal_repay', {
                fee: FEE, account: s.viewed!.id, deal_id: deal.id,
                repay_amount: { amount: parseAmount(repayAmt, deal.debtPrecision).toString(), asset_id: deal.debtAsset },
                credit_fee: { amount: fee.toString(), asset_id: deal.debtAsset }, extensions: [],
              }]]).catch((e) => setErr((e as Error).message));
            }}>{s.propose.on ? submitText : t('还款', 'Repay')}</ConnectSubmit>
            <button type="button" className="ghost" data-testid="credit-autorepay-go" disabled={!s.canSign || busy} onClick={() => void onSign([buildCreditDealUpdate(s.viewed!.id, deal.id, autoRepay)])}>{s.propose.on ? submitText : t('设置自动还款', 'Set auto-repay')}</button>
          </>
        ) : null}
      >
        {deal ? (
          <>
            <AmountField label={t('还款数量', 'Repay amount')} value={repayAmt} onChange={setRepayAmt} unit={deal.debtSymbol} icon={deal.debtSymbol} testid="credit-repay-amt" />
            {fee != null ? <p className="small">{t('借贷费', 'Credit fee')} {formatAmount(fee.toString(), deal.debtPrecision)} {deal.debtSymbol}{released != null ? ` · ${t('退回抵押', 'Collateral back')} ${formatAmount(released.toString(), deal.collateralPrecision)} ${deal.collateralSymbol}` : ''}</p> : null}
            <CapsuleTabs value={String(autoRepay)} onChange={(v) => setAutoRepay(Number(v))} items={AUTO_REPAY.map((a) => [String(a.id), lang === 'en' ? a.en : a.zh])} />
            {err ? <div className="banner bad">{err}</div> : null}
            <ProposeToggle />
            <ChainIdNote id={deal.id} />
          </>
        ) : null}
      </ActionDrawer>
    </section>
  );
}
