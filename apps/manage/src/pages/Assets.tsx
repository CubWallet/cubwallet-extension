import React, { useEffect, useMemo, useState } from 'react';
import { formatAmount, parseAmount, plainAmount } from '../../../../src/lib/amount';
import {
  NEW_ASSET_PLACEHOLDER,
  buildAssetClaimFees, buildAssetClaimPool, buildAssetCreate, buildAssetFundFeePool, buildAssetIssue, buildAssetPublishFeed,
  buildAssetReserve, buildAssetUpdate, buildAssetUpdateBitasset, buildAssetUpdateFeedProducers, buildAssetUpdateIssuer, wholeToSat,
  type AssetOptionsInput, type BitassetOptionsInput, type Price,
} from '../../../../src/lib/asset-ops';
import { ASSET_FLAG_BITS } from '../../../../src/lib/asset-info';
import { NULL_ACCOUNT_ID, NULL_ACCOUNT_NAME } from '../../../../src/lib/account-control';
import { buildBlackholeTransfer } from '../../../../src/lib/holder-ops';
import { tickerMid, type TickerQuote } from '../../../../src/lib/prices';
import { chain } from '../lib/chain';
import { accountsById, assetLabel, assetsById, listIssuedAssets, loadFull, loadOverview, lookupAccount, lookupAsset, resolveAccountInputs, resolveAssetInputs, searchAssets, type AccountRef, type AssetRef, type BalanceRow } from '../lib/data';
import { displayResolvedList } from '../lib/ops-build';
import { descriptionForSubmit, readableDescription } from '../lib/description';
import { coreExchangeFromBtsPer, coreOneToOne, settlementPrice } from '../lib/feed';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { AmountField, AssetIcon, CapsuleTabs, EmptyState, HelpTip, TextField, confirmAction, useSubmitText } from '../components/ui';
import { gloss } from '../../../../src/lib/glossary';
import { AssetBitBoxes } from '../components/asset-bits';
import { buildAssetGlobalSettle, buildOverrideTransfer, chainIds } from '../lib/ops-build';
import { shouldReloadDraft } from '../lib/draft-guard';
import { formatGroupedNumber } from '../lib/display';
import { assetFormDirty, assetPreviousFromChain } from '../lib/asset-draft';
import { nextGeneration, pageScope, sameAsyncScope } from '../lib/async-guard';

type Tab = 'mine' | 'create' | 'create-mpa' | 'holder';
type IssuerTab = 'update' | 'issue' | 'fees' | 'feed' | 'advanced' | 'issuer';
type HolderTab = 'burn' | 'blackhole';

export function AssetsPage() {
  const t = useT();
  const s = useSession();
  const submitText = useSubmitText();
  const initial: Tab = s.route.mode === 'create-mpa' ? 'create-mpa' : s.route.asset === 'create' || s.route.mode === 'create' ? 'create' : s.route.mode === 'holder' || s.route.mode === 'burn' || s.route.mode === 'blackhole' ? 'holder' : 'mine';
  const [tab, setTab] = useState<Tab>(initial);
  const [issuerTab, setIssuerTab] = useState<IssuerTab>('update');
  const [holderTab, setHolderTab] = useState<HolderTab>(s.route.mode === 'blackhole' ? 'blackhole' : 'burn');
  const [symbol, setSymbol] = useState('');
  const [precision, setPrecision] = useState('4');
  const [supply, setSupply] = useState('1000000');
  const [desc, setDesc] = useState('');
  const [marketFee, setMarketFee] = useState('0');
  const [maxMarketFee, setMaxMarketFee] = useState('');
  const [createPerms, setCreatePerms] = useState(0x01);
  const [createFlags, setCreateFlags] = useState(0);
  const [editFee, setEditFee] = useState('0');
  const [editMaxFee, setEditMaxFee] = useState('');
  const [editPerms, setEditPerms] = useState(0);
  const [editFlags, setEditFlags] = useState(0);
  const [loadedPerms, setLoadedPerms] = useState(0);
  const [loadedFlags, setLoadedFlags] = useState(0);
  const [loadedFee, setLoadedFee] = useState('0');
  const [loadedMaxFee, setLoadedMaxFee] = useState('');
  const [wlAuth, setWlAuth] = useState('');
  const [blAuth, setBlAuth] = useState('');
  const [wlMkt, setWlMkt] = useState('');
  const [blMkt, setBlMkt] = useState('');
  const [loadedWlAuth, setLoadedWlAuth] = useState('');
  const [loadedBlAuth, setLoadedBlAuth] = useState('');
  const [loadedWlMkt, setLoadedWlMkt] = useState('');
  const [loadedBlMkt, setLoadedBlMkt] = useState('');
  const [holderBal, setHolderBal] = useState('0');
  const [confirmSym, setConfirmSym] = useState('');
  const [feedLife, setFeedLife] = useState('86400');
  const [minFeeds, setMinFeeds] = useState('1');
  const [settleDelay, setSettleDelay] = useState('86400');
  const [settleOffset, setSettleOffset] = useState('0');
  const [settleVol, setSettleVol] = useState('2000');
  const [gsBase, setGsBase] = useState('1');
  const [gsQuote, setGsQuote] = useState('1');
  const [ovFrom, setOvFrom] = useState('');
  const [ovTo, setOvTo] = useState('');
  const [ovAmt, setOvAmt] = useState('');
  const [issued, setIssued] = useState<Array<AssetRef & { issuer: string; bitasset: boolean }>>([]);
  const [held, setHeld] = useState<BalanceRow[]>([]);
  const [assetQ, setAssetQ] = useState('');
  const [searchHits, setSearchHits] = useState<AssetRef[]>([]);
  const [selectedId, setSelectedId] = useState(s.route.asset && s.route.asset !== 'create' ? s.route.asset : '');
  const [info, setInfo] = useState<Record<string, unknown> | null>(null);
  const [issuer, setIssuer] = useState<AccountRef | null>(null);
  const [editDesc, setEditDesc] = useState('');
  const [editSupply, setEditSupply] = useState('');
  const [loadedDesc, setLoadedDesc] = useState('');
  const [loadedRawDesc, setLoadedRawDesc] = useState('');
  const [loadedSupply, setLoadedSupply] = useState('');
  const [amount, setAmount] = useState('');
  const [claimFees, setClaimFees] = useState('');
  const [fundPool, setFundPool] = useState('');
  const [claimPool, setClaimPool] = useState('');
  const [accumFees, setAccumFees] = useState('0');
  const [feePool, setFeePool] = useState('0');
  const [to, setTo] = useState('');
  const [feedPx, setFeedPx] = useState('');
  const [mcr, setMcr] = useState('');
  const [mssr, setMssr] = useState('');
  const [backing, setBacking] = useState<AssetRef | null>(null);
  const [coreRate, setCoreRate] = useState<Price | null>(null);
  const [producers, setProducers] = useState('');
  const [newIssuer, setNewIssuer] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(true);
  const [loadedMcr, setLoadedMcr] = useState('');
  const [loadedMssr, setLoadedMssr] = useState('');
  const [loadedProducers, setLoadedProducers] = useState('');
  const [loadedFeedLife, setLoadedFeedLife] = useState('86400');
  const [loadedMinFeeds, setLoadedMinFeeds] = useState('1');
  const [loadedSettleDelay, setLoadedSettleDelay] = useState('86400');
  const [loadedSettleOffset, setLoadedSettleOffset] = useState('0');
  const [loadedSettleVol, setLoadedSettleVol] = useState('2000');
  const dirtyRef = React.useRef(false);
  const assetRef = React.useRef('');
  const scopeRef = React.useRef('');
  const forceReloadRef = React.useRef(true);
  const genRef = React.useRef(0);
  const liveRef = React.useRef({ viewedId: '', network: s.network, generation: 0 });
  const loadedNetworkRef = React.useRef(s.network);
  const bootScopeRef = React.useRef<string | null>(null);
  liveRef.current = { viewedId: s.viewed?.id ?? '', network: s.network, generation: genRef.current };

  useEffect(() => {
    if (s.route.mode === 'create-mpa') setTab('create-mpa');
    else if (s.route.asset === 'create' || s.route.mode === 'create') setTab('create');
    else if (s.route.mode === 'holder' || s.route.mode === 'burn' || s.route.mode === 'blackhole') {
      setTab('holder');
      if (s.route.mode === 'blackhole') setHolderTab('blackhole');
    } else if (s.route.asset) { setSelectedId(s.route.asset); setTab('mine'); }
  }, [s.route.asset, s.route.mode]);
  useEffect(() => { setAmount(''); setClaimFees(''); setFundPool(''); setClaimPool(''); setConfirmSym(''); }, [tab, issuerTab, holderTab, selectedId]);
  useEffect(() => {
    if (tab === 'create-mpa') { setCreatePerms(0x01 | 0x10 | 0x20 | 0x80); setCreateFlags(0); }
    else if (tab === 'create') { setCreatePerms(0x01); setCreateFlags(0); }
  }, [tab]);

  useEffect(() => {
    if (!s.viewed) { setIssued([]); setHeld([]); return; }
    void listIssuedAssets(s.viewed.id).then(setIssued).catch(() => setIssued([]));
    void loadOverview(s.viewed).then((d) => setHeld(d.balances.filter((b) => BigInt(b.amount) > 0n))).catch(() => setHeld([]));
  }, [s.viewed?.id, s.network, s.refreshKey]);

  useEffect(() => {
    if (!assetQ.trim()) { setSearchHits([]); return; }
    const timer = setTimeout(() => { void searchAssets(assetQ).then(setSearchHits).catch(() => setSearchHits([])); }, 180);
    return () => clearTimeout(timer);
  }, [assetQ]);

  useEffect(() => {
    if (tab !== 'mine' || selectedId || issued.length !== 1) return;
    setSelectedId(issued[0]!.id);
    setPickerOpen(false);
  }, [tab, issued, selectedId]);

  const managing = tab === 'mine' || tab === 'holder';
  const creating = tab === 'create' || tab === 'create-mpa';
  const defaultCreatePerms = tab === 'create-mpa' ? (0x01 | 0x10 | 0x20 | 0x80) : 0x01;
  const dirtyNow = assetFormDirty({
    editDesc, loadedDesc, editSupply, loadedSupply, editFee, loadedFee, editMaxFee, loadedMaxFee,
    wlAuth, loadedWlAuth, blAuth, loadedBlAuth, wlMkt, loadedWlMkt, blMkt, loadedBlMkt,
    mcr, loadedMcr, mssr, loadedMssr, producers, loadedProducers, feedPx,
    feedLife, loadedFeedLife, minFeeds, loadedMinFeeds, settleDelay, loadedSettleDelay,
    settleOffset, loadedSettleOffset, settleVol, loadedSettleVol,
    editPerms, loadedPerms, editFlags, loadedFlags,
    createPerms: creating ? createPerms : undefined,
    defaultCreatePerms: creating ? defaultCreatePerms : undefined,
    createFlags: creating ? createFlags : undefined,
    defaultCreateFlags: creating ? 0 : undefined,
  });
  dirtyRef.current = dirtyNow;
  useEffect(() => {
    const scope = pageScope(s.viewed?.id ?? '', s.network);
    const prev = bootScopeRef.current;
    bootScopeRef.current = scope;
    if (prev == null || prev === scope) return;
    const prevAccount = prev.split(':')[0] ?? '';
    const prevNetwork = prev.split(':')[1] ?? '';
    if (prevNetwork === s.network && !prevAccount && s.viewed?.id) return;
    setSelectedId('');
    setInfo(null);
    setIssuer(null);
    assetRef.current = '';
    scopeRef.current = '';
    forceReloadRef.current = true;
    dirtyRef.current = false;
  }, [s.network, s.viewed?.id]);
  useEffect(() => {
    if (!selectedId || !managing) {
      genRef.current = nextGeneration(genRef.current);
      liveRef.current = { viewedId: s.viewed?.id ?? '', network: s.network, generation: genRef.current };
      setInfo(null); setIssuer(null); return;
    }
    const assetChanged = assetRef.current !== selectedId;
    const scope = pageScope(s.viewed?.id ?? '', s.network);
    const accountChanged = scopeRef.current !== '' && scopeRef.current !== scope;
    assetRef.current = selectedId;
    scopeRef.current = scope;
    if (!shouldReloadDraft({ dirty: dirtyRef.current, accountChanged, assetChanged, force: forceReloadRef.current })) return;
    forceReloadRef.current = false;
    const generation = nextGeneration(genRef.current);
    genRef.current = generation;
    liveRef.current = { viewedId: s.viewed?.id ?? '', network: s.network, generation };
    const viewedId = s.viewed?.id ?? '';
    const network = s.network;
    const stillLive = () => sameAsyncScope({ viewedId, network, generation, liveViewedId: liveRef.current.viewedId, liveNetwork: liveRef.current.network, liveGeneration: liveRef.current.generation });
    void lookupAsset(selectedId).then(async (a) => {
      if (!stillLive()) return;
      if (!a) { setInfo(null); setIssuer(null); return; }
      const [full] = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [a.id]);
      if (!stillLive()) return;
      const row = full ?? a.raw;
      loadedNetworkRef.current = network;
      setInfo(row);
      const opts = (row.options ?? {}) as Record<string, unknown>;
      const prec = Number(row.precision);
      const dynId = row.dynamic_asset_data_id ? String(row.dynamic_asset_data_id) : '';
      if (dynId) {
        const [dyn] = await chain.db<Array<Record<string, unknown> | null>>('get_objects', [dynId]);
        if (!stillLive()) return;
        setAccumFees(plainAmount(String(dyn?.accumulated_fees ?? 0), prec));
        setFeePool(plainAmount(String(dyn?.fee_pool ?? 0), 5));
      } else { setAccumFees('0'); setFeePool('0'); }
      const maxWhole = plainAmount(String(opts.max_supply ?? 0), prec);
      const description = String(opts.description ?? '');
      const readable = readableDescription(description);
      setEditDesc(readable);
      setEditSupply(maxWhole);
      setLoadedDesc(readable);
      setLoadedRawDesc(description);
      setLoadedSupply(maxWhole);
      const feePct = String(Number(opts.market_fee_percent ?? 0) / 100);
      const maxFeeWhole = plainAmount(String(opts.max_market_fee ?? opts.max_supply ?? 0), prec);
      setEditFee(feePct); setLoadedFee(feePct);
      setEditMaxFee(maxFeeWhole); setLoadedMaxFee(maxFeeWhole);
      setEditPerms(Number(opts.issuer_permissions ?? 0));
      setEditFlags(Number(opts.flags ?? 0));
      setLoadedPerms(Number(opts.issuer_permissions ?? 0));
      setLoadedFlags(Number(opts.flags ?? 0));
      const waIds = chainIds(opts.whitelist_authorities);
      const baIds = chainIds(opts.blacklist_authorities);
      const wmIds = chainIds(opts.whitelist_markets);
      const bmIds = chainIds(opts.blacklist_markets);
      const accLabels = await accountsById([...waIds, ...baIds]).catch(() => ({} as Record<string, AccountRef>));
      if (!stillLive()) return;
      const assetLabels = await assetsById([...wmIds, ...bmIds]).catch(() => ({} as Record<string, AssetRef>));
      if (!stillLive()) return;
      const wa = displayResolvedList(waIds, Object.fromEntries(Object.entries(accLabels).map(([id, acc]) => [id, acc.name])));
      const ba = displayResolvedList(baIds, Object.fromEntries(Object.entries(accLabels).map(([id, acc]) => [id, acc.name])));
      const wm = displayResolvedList(wmIds, Object.fromEntries(Object.entries(assetLabels).map(([id, ast]) => [id, ast.symbol])));
      const bm = displayResolvedList(bmIds, Object.fromEntries(Object.entries(assetLabels).map(([id, ast]) => [id, ast.symbol])));
      setWlAuth(wa); setLoadedWlAuth(wa); setBlAuth(ba); setLoadedBlAuth(ba);
      setWlMkt(wm); setLoadedWlMkt(wm); setBlMkt(bm); setLoadedBlMkt(bm);
      if (s.viewed) {
        const fullAcc = await loadFull(s.viewed.id).catch(() => ({} as Record<string, unknown>));
        if (!stillLive()) return;
        const bals = (fullAcc.balances as Array<{ asset_type?: string; balance?: string }>) ?? [];
        setHolderBal(plainAmount(String(bals.find((b) => b.asset_type === a.id)?.balance ?? 0), prec));
      }
      const names = await accountsById([String(row.issuer ?? '')]);
      if (!stillLive()) return;
      setIssuer(names[String(row.issuer ?? '')] ?? null);
      if (row.bitasset_data_id) {
        const [baObj] = await chain.db<Array<Record<string, unknown> | null>>('get_objects', [row.bitasset_data_id]);
        if (!stillLive()) return;
        const backingId = String((baObj?.options as { short_backing_asset?: string } | undefined)?.short_backing_asset ?? '1.3.0');
        const [back] = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [backingId]);
        if (!stillLive()) return;
        const backRef = back?.id ? { id: String(back.id), symbol: String(back.symbol), precision: Number(back.precision) } : { id: backingId, symbol: backingId, precision: 5 };
        setBacking(backRef);
        const bao = (baObj?.options ?? {}) as Record<string, unknown>;
        const bae = bao.extensions && !Array.isArray(bao.extensions) ? bao.extensions as Record<string, unknown> : {};
        const nextFeedLife = String(bao.feed_lifetime_sec ?? 86400);
        const nextMinFeeds = String(bao.minimum_feeds ?? 1);
        const nextDelay = String(bao.force_settlement_delay_sec ?? 86400);
        const nextOffset = String(bao.force_settlement_offset_percent ?? 0);
        const nextVol = String(bao.maximum_force_settlement_volume ?? 2000);
        setFeedLife(nextFeedLife); setLoadedFeedLife(nextFeedLife);
        setMinFeeds(nextMinFeeds); setLoadedMinFeeds(nextMinFeeds);
        setSettleDelay(nextDelay); setLoadedSettleDelay(nextDelay);
        setSettleOffset(nextOffset); setLoadedSettleOffset(nextOffset);
        setSettleVol(nextVol); setLoadedSettleVol(nextVol);
        const feed = (baObj?.current_feed ?? {}) as { maintenance_collateral_ratio?: number; maximum_short_squeeze_ratio?: number; core_exchange_rate?: Price };
        const nextMcr = String(feed.maintenance_collateral_ratio ?? bae.maintenance_collateral_ratio ?? 1750);
        const nextMssr = String(feed.maximum_short_squeeze_ratio ?? bae.maximum_short_squeeze_ratio ?? 1500);
        setMcr(nextMcr); setLoadedMcr(nextMcr);
        setMssr(nextMssr); setLoadedMssr(nextMssr);
        if (backRef.id === '1.3.0') setCoreRate(coreOneToOne());
        else {
          const ticker = await chain.db<TickerQuote>('get_ticker', 'BTS', backRef.symbol).catch(() => null);
          if (!stillLive()) return;
          const mid = tickerMid(ticker);
          if (mid && mid > 0) setCoreRate(coreExchangeFromBtsPer(backRef.id, backRef.precision, mid));
          else if (feed.core_exchange_rate?.base?.amount && feed.core_exchange_rate?.quote?.amount) setCoreRate(feed.core_exchange_rate);
          else setCoreRate(null);
        }
        const producersIds = Array.isArray(baObj?.feeds) ? (baObj!.feeds as unknown[]).map((f) => Array.isArray(f) ? String(f[0]) : '').filter(Boolean) : [];
        if (producersIds.length) {
          const prodNames = await accountsById(producersIds);
          if (!stillLive()) return;
          const nextProducers = producersIds.map((id) => prodNames[id]?.name ?? id).join(', ');
          setProducers(nextProducers);
          setLoadedProducers(nextProducers);
        } else {
          setProducers('');
          setLoadedProducers('');
        }
      } else {
        setBacking(null);
        setCoreRate(null);
      }
    }).catch(() => {
      if (!stillLive()) return;
      setInfo(null); setIssuer(null);
    });
  }, [selectedId, managing, s.refreshKey, s.network, s.viewed?.id]);

  const shownIssued = useMemo(() => {
    const q = assetQ.trim().toUpperCase();
    const base = issued.map((a) => ({ id: a.id, symbol: a.symbol, precision: a.precision }));
    const extra = searchHits.filter((a) => !base.some((b) => b.id === a.id));
    const rows = [...base, ...extra];
    if (!q) return base;
    return rows.filter((a) => a.symbol.includes(q) || a.id.includes(q));
  }, [issued, searchHits, assetQ]);

  const shownHeld = useMemo(() => {
    const q = assetQ.trim().toUpperCase();
    const extra = searchHits.filter((a) => !held.some((b) => b.id === a.id)).map((a) => ({ ...a, amount: held.find((h) => h.id === a.id)?.amount ?? '0' }));
    const rows = q ? [...held, ...extra] : held;
    if (!q) return held;
    return rows.filter((a) => a.symbol.toUpperCase().includes(q) || a.id.includes(q));
  }, [held, searchHits, assetQ]);

  const isIssuer = !!(s.viewed && info && String(info.issuer) === s.viewed.id);
  const issuerOnly = tab === 'mine';

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null);
    try {
      await fn();
      forceReloadRef.current = true;
      setFeedPx('');
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const create = (mpa: boolean) => run(async () => {
    if (!s.viewed) return;
    const prec = Number(precision);
    const maxSupply = wholeToSat(supply, prec);
    const maxFee = maxMarketFee.trim() ? wholeToSat(maxMarketFee, prec) : maxSupply;
    const options: AssetOptionsInput = {
      maxSupply, marketFeePercent: Math.round(Number(marketFee) * 100) || 0, maxMarketFee: maxFee,
      issuerPermissions: createPerms, flags: createFlags, description: desc.trim(),
      coreExchangeRate: { base: { amount: (10n ** BigInt(prec)).toString(), asset_id: NEW_ASSET_PLACEHOLDER }, quote: { amount: '100000', asset_id: '1.3.0' } },
    };
    const bitasset: BitassetOptionsInput | null = mpa ? {
      feedLifetimeSec: 86400, minimumFeeds: 1, forceSettlementDelaySec: 86400,
      forceSettlementOffsetPercent: 0, maximumForceSettlementVolume: 2000, shortBackingAsset: '1.3.0',
      maintenanceCollateralRatio: 1750, maximumShortSqueezeRatio: 1500, initialCollateralRatio: 1750,
    } : null;
    const built = buildAssetCreate({ issuer: s.viewed.id, symbol, precision: prec, options, bitasset, predictionMarket: false });
    await s.sign([built]);
  });

  const needAsset = () => {
    if (!info?.id) throw new Error(t('请先选择要管理的资产', 'Choose the asset to manage'));
    return info;
  };

  return (
    <div className="stack" data-testid="page-assets">
      <section className="card">
        <div className="page-head"><h2 className="page-title-row">{t('资产发行', 'Asset issuance')}<HelpTip text={gloss(t, 'issuerPerms')} /></h2></div>
        <CapsuleTabs value={tab} onChange={(v) => { setTab(v); setAssetQ(''); setPickerOpen(true); if (v !== 'mine' && v !== 'holder') setSelectedId(''); }} items={[
          ['mine', t('我发行的资产', 'My issued assets')],
          ['create', t('创建资产', 'Create asset')],
          ['create-mpa', t('创建智能资产', 'Create smart asset')],
          ['holder', t('销毁 / 转入黑洞', 'Burn / black hole')],
        ]} testid="asset-tabs" />
      </section>
      {creating ? (
        <div className="create-grid">
          <section className="card stack">
            <div className="subcard">
              <h3>{t('基本信息', 'Basics')}</h3>
              <div className="two-col">
                <TextField label={t('符号', 'Symbol')} value={symbol} onChange={(v) => setSymbol(v.toUpperCase())} testid="asset-symbol" />
                <AmountField label={t('精度', 'Precision')} value={precision} onChange={setPrecision} tip={gloss(t, 'precision')} />
              </div>
            </div>
            <div className="subcard">
              <h3>{t('供应', 'Supply')}</h3>
              <div className="two-col">
                <AmountField label={t('最大供应量', 'Max supply')} value={supply} onChange={setSupply} hint={supply ? formatGroupedNumber(supply) : undefined} tip={gloss(t, 'maxSupply')} />
                <AmountField label={t('市场手续费 %', 'Market fee %')} value={marketFee} onChange={setMarketFee} tip={gloss(t, 'marketFee')} />
              </div>
              <AmountField label={t('最大市场手续费（空则等于最大供应量）', 'Max market fee (blank = max supply)')} value={maxMarketFee} onChange={setMaxMarketFee} />
              <TextField label={t('描述', 'Description')} value={desc} onChange={setDesc} />
            </div>
            <div className="subcard">
              <h3 className="page-title-row">{t('发行人权限和标志', 'Issuer permissions and flags')}<HelpTip text={gloss(t, 'issuerPerms')} /></h3>
              <AssetBitBoxes mpa={tab === 'create-mpa'} perms={createPerms} flags={createFlags} locked={new Set()} onPerm={(bit, on) => { setCreatePerms(on ? createPerms | bit : createPerms & ~bit); if (!on) setCreateFlags((f) => f & ~bit); }} onFlag={(bit, on) => setCreateFlags(on ? createFlags | bit : createFlags & ~bit)} />
            </div>
            {tab === 'create-mpa' ? (
              <div className="subcard">
                <h3 className="page-title-row">{t('智能资产', 'Smart asset')}<HelpTip text={gloss(t, 'smartcoin')} /></h3>
                <p className="muted">{t('创建时背书资产为 BTS，维护抵押率 175%，最大挤压比例 150%。之后可在喂价页按链上当前值发布。', 'Creation uses BTS as backing, a 175% maintenance ratio and a 150% short-squeeze ratio. Later feeds use the current on-chain values.')}</p>
              </div>
            ) : null}
            <div className="actions"><button type="button" className="primary" data-testid="asset-create-submit" disabled={!s.canSign || busy} onClick={() => void create(tab === 'create-mpa')}>{submitText}</button></div>
            {err ? <div className="banner bad">{err}</div> : null}
          </section>
          <aside className="preview-card" data-testid="asset-preview">
            <div className="hero-id">
              <AssetIcon symbol={symbol || 'NEW'} size={48} />
              <div>
                <div className="row-title">{symbol || t('新资产', 'New asset')}</div>
                <div className="muted">{tab === 'create-mpa' ? t('智能资产', 'Smart asset') : t('用户发行资产', 'User-issued asset')}</div>
              </div>
            </div>
            <p style={{ marginTop: 18 }}>{t('精度', 'Precision')} {precision || '—'}</p>
            <p data-testid="asset-preview-supply">{t('最大供应量', 'Max supply')} {supply ? formatGroupedNumber(supply) : '—'}</p>
            <p className="muted">{desc || t('还没有描述', 'No description yet')}</p>
          </aside>
        </div>
      ) : (
        <section className="card">
          <div className="stack">
            <h3>{tab === 'holder' ? t('我持有的资产', 'Assets I hold') : t('我发行的资产', 'Assets I issued')}</h3>
            {tab === 'holder' ? <p className="muted">{t('销毁和转入黑洞是持有人操作。默认列出当前账户持有的资产和可用余额，也可以搜索其他资产。', 'Burn and black-hole are holder actions. This list shows assets held by this account and the available balance. You can still search.')}</p> : null}
            <label className="amount-field">
              <span className="amount-label">{t('搜索资产', 'Search assets')}</span>
              <span className="amount-box">
                <input data-testid="asset-manage-id" value={assetQ} onChange={(e) => { setAssetQ(e.target.value); setPickerOpen(true); }} onFocus={() => setPickerOpen(true)} placeholder={tab === 'holder' ? t('当前账户持有的资产，或搜索其他资产', 'Assets held by this account, or search others') : t('当前账户发行的资产，或搜索其他资产', 'Assets issued by this account, or search others')} spellCheck={false} />
              </span>
            </label>
            {pickerOpen || !selectedId ? (
            <div className="picker" data-testid="issued-assets">
              {tab === 'mine' && shownIssued.length === 0 ? (
                <EmptyState text={t('当前账户还没有发行资产。可以搜索其他资产，或去创建。', 'This account has not issued assets yet. Search for another asset, or create one.')} action={t('去创建', 'Create one')} onAction={() => setTab('create')} testid="assets-empty" />
              ) : tab === 'holder' && shownHeld.length === 0 ? (
                <p className="muted">{t('当前账户没有可显示的持仓。可以搜索其他资产。', 'This account has no holdings to show. Search for another asset.')}</p>
              ) : (tab === 'holder' ? shownHeld : shownIssued).map((a) => (
                <button key={a.id} type="button" className={`pick-row ${selectedId === a.id ? 'on' : ''}`} onClick={() => { setSelectedId(a.id); setPickerOpen(false); }}>
                  <AssetIcon symbol={assetLabel(a.symbol, a.id)} />
                  <div>
                    <div className="row-title">{assetLabel(a.symbol, a.id)}</div>
                    {tab === 'holder' && 'amount' in a ? <div className="row-sub">{t('可用余额', 'Available')} {formatAmount(String((a as BalanceRow).amount), a.precision)}</div> : null}
                  </div>
                </button>
              ))}
            </div>
            ) : null}
            {info ? <div className="hero-id"><AssetIcon symbol={assetLabel(info.symbol, String(info.id))} /><div><div className="row-title">{assetLabel(info.symbol, String(info.id))}</div><div className="row-sub">{t('发行人', 'Issuer')} {issuer?.name ?? t('正在读取…', 'Loading…')} · {t('可用余额', 'Available')} {holderBal}</div></div></div> : null}
            {tab === 'mine' && info && !isIssuer ? <div className="banner" data-testid="asset-not-issuer">{t('当前账户不是该资产的发行人。下面的发行人操作会失败，只能查看。', 'This account is not the issuer of this asset. Issuer actions below will fail; you can only view.')}</div> : null}
            {tab === 'mine' && selectedId ? (
              <CapsuleTabs value={issuerTab} onChange={setIssuerTab} items={[
                ['update', t('参数', 'Parameters')], ['issue', t('发行', 'Issue')], ['fees', t('手续费池', 'Fee pool')],
                ['feed', t('喂价', 'Feed')], ['advanced', t('发行人高级', 'Issuer advanced')], ['issuer', t('转让发行人', 'Transfer issuer')],
              ]} testid="asset-issuer-tabs" />
            ) : null}
            {tab === 'holder' && selectedId ? (
              <CapsuleTabs value={holderTab} onChange={setHolderTab} items={[['burn', t('销毁', 'Burn')], ['blackhole', t('转入黑洞', 'Black hole')]]} />
            ) : null}
            {issuerOnly && issuerTab === 'update' && selectedId ? (
              <>
                <TextField label={t('描述', 'Description')} value={editDesc} onChange={setEditDesc} />
                <AmountField label={t('最大供应量', 'Max supply')} value={editSupply} onChange={setEditSupply} hint={editSupply ? formatGroupedNumber(editSupply) : undefined} tip={gloss(t, 'maxSupply')} />
                <div className="two-col">
                  <AmountField label={t('市场手续费 %', 'Market fee %')} value={editFee} onChange={setEditFee} testid="asset-update-fee" tip={gloss(t, 'marketFee')} />
                  <AmountField label={t('最大市场手续费', 'Max market fee')} value={editMaxFee} onChange={setEditMaxFee} testid="asset-update-max-fee" />
                </div>
                <AssetBitBoxes
                  mpa={!!info?.bitasset_data_id}
                  perms={editPerms}
                  flags={editFlags}
                  locked={new Set(ASSET_FLAG_BITS.filter((b) => (Number((info?.options as { issuer_permissions?: number } | undefined)?.issuer_permissions ?? 0) & b.bit) === 0).map((b) => b.bit))}
                  onPerm={(bit, on) => { setEditPerms(on ? editPerms | bit : editPerms & ~bit); if (!on) setEditFlags((f) => f & ~bit); }}
                  onFlag={(bit, on) => setEditFlags(on ? editFlags | bit : editFlags & ~bit)}
                />
                <div className="actions"><button type="button" className="primary" data-testid="asset-update-go" disabled={!s.canSign || busy || !isIssuer} onClick={() => void run(async () => {
                  const a = needAsset();
                  const [fresh] = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [String(a.id)]);
                  const previous = assetPreviousFromChain({
                    loadedId: String(a.id), loadedSymbol: String(a.symbol ?? ''),
                    loadedNetwork: loadedNetworkRef.current, liveNetwork: s.network, fresh,
                  });
                  const opts = ((fresh ?? a).options ?? {}) as Record<string, unknown>;
                  const prec = Number((fresh ?? a).precision ?? a.precision);
                  if (editFlags !== previous.previousFlags || editPerms !== previous.previousPermissions) {
                    if (!(await confirmAction(t('确认修改该资产的发行人权限或标志？', 'Change this asset’s issuer permissions or flags?'), {
                      danger: true, requireText: String(a.symbol ?? ''), requireHint: t('输入资产符号以确认', 'Type the asset symbol to confirm'),
                    }))) return;
                  }
                  const unchangedSupply = editSupply.trim() === loadedSupply;
                  const options: AssetOptionsInput = {
                    maxSupply: unchangedSupply || !editSupply.trim() ? BigInt(String(opts.max_supply ?? 0)) : wholeToSat(editSupply, prec),
                    marketFeePercent: editFee.trim() === loadedFee ? Number(opts.market_fee_percent ?? 0) : Math.round(Number(editFee) * 100),
                    maxMarketFee: editMaxFee.trim() === loadedMaxFee || !editMaxFee.trim() ? BigInt(String(opts.max_market_fee ?? opts.max_supply ?? 0)) : wholeToSat(editMaxFee, prec),
                    issuerPermissions: editPerms,
                    flags: editFlags,
                    description: descriptionForSubmit(loadedRawDesc || String(opts.description ?? ''), editDesc, loadedDesc),
                    coreExchangeRate: opts.core_exchange_rate as AssetOptionsInput['coreExchangeRate'],
                    whitelistAuthorities: wlAuth.trim() === loadedWlAuth.trim() ? chainIds(opts.whitelist_authorities) : await resolveAccountInputs(wlAuth),
                    blacklistAuthorities: blAuth.trim() === loadedBlAuth.trim() ? chainIds(opts.blacklist_authorities) : await resolveAccountInputs(blAuth),
                    whitelistMarkets: wlMkt.trim() === loadedWlMkt.trim() ? chainIds(opts.whitelist_markets) : await resolveAssetInputs(wlMkt),
                    blacklistMarkets: blMkt.trim() === loadedBlMkt.trim() ? chainIds(opts.blacklist_markets) : await resolveAssetInputs(blMkt),
                    extensions: opts.extensions && !Array.isArray(opts.extensions) ? opts.extensions as Record<string, unknown> : {},
                  };
                  await s.sign([buildAssetUpdate({ issuer: String((fresh ?? a).issuer ?? a.issuer), assetId: String(a.id), previousPermissions: previous.previousPermissions, previousFlags: previous.previousFlags, options, mpa: !!(fresh ?? a).bitasset_data_id })]);
                })}>{submitText}</button></div>
              </>
            ) : null}
            {issuerOnly && issuerTab === 'issue' && selectedId ? (
              <>
                <AmountField label={t('发行数量', 'Issue amount')} value={amount} onChange={setAmount} unit={info ? String(info.symbol) : undefined} icon={info ? String(info.symbol) : undefined} />
                <TextField label={t('接收账户', 'Recipient')} value={to} onChange={setTo} />
                <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy || !isIssuer} onClick={() => void run(async () => {
                  const a = needAsset();
                  const recv = await lookupAccount(to);
                  if (!recv) throw new Error(t('找不到接收账户', 'Recipient not found'));
                  await s.sign([buildAssetIssue(String(a.issuer), String(a.id), parseAmount(amount, Number(a.precision)), recv.id, Number(a.precision))]);
                })}>{submitText}</button></div>
              </>
            ) : null}
            {tab === 'holder' && holderTab === 'burn' && selectedId ? (
              <>
                <p className="muted page-title-row">{t('销毁', 'Burn')}<HelpTip text={gloss(t, 'burn')} /></p>
                <p className="muted">{t('智能币不能用销毁取回，请到智能币页清算。', 'Smartcoins cannot be burned this way. Use Settle on the smartcoin page.')}</p>
                <p className="small muted">{t('可用余额', 'Available')} {holderBal} {info ? String(info.symbol) : ''}</p>
                <AmountField label={t('销毁数量', 'Burn amount')} value={amount} onChange={setAmount} unit={info ? String(info.symbol) : undefined} icon={info ? String(info.symbol) : undefined} />
                <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  if (a.bitasset_data_id) throw new Error(t('智能币不能销毁', 'Smartcoins cannot be burned'));
                  if (!(await confirmAction(t('确认销毁这些资产？此操作不可恢复。', 'Burn these tokens? This cannot be undone.'), { danger: true }))) return;
                  await s.sign([buildAssetReserve(s.viewed!.id, String(a.id), parseAmount(amount, Number(a.precision)))]);
                })}>{submitText}</button></div>
              </>
            ) : null}
            {tab === 'holder' && holderTab === 'blackhole' && selectedId ? (
              <>
                <p className="warn page-title-row" data-testid="blackhole-warn">{t(`转入黑洞是转到 ${NULL_ACCOUNT_NAME} (${NULL_ACCOUNT_ID}) 的普通转账。此操作不可恢复，不会减少资产供应量。`, `Sending to the black hole is a normal transfer to ${NULL_ACCOUNT_NAME} (${NULL_ACCOUNT_ID}). It cannot be undone and does not reduce supply.`)}<HelpTip text={gloss(t, 'blackhole')} /></p>
                {info?.bitasset_data_id ? <p className="warn" data-testid="blackhole-debt">{t('若转入智能币，对应债务不会因为这次转账而减少。', 'If a smartcoin is sent, the matching debt is not reduced by this transfer.')}</p> : null}
                <p className="small muted">{t('可用余额', 'Available')} {holderBal} {info ? String(info.symbol) : ''}</p>
                <AmountField label={t('转入数量', 'Amount')} value={amount} onChange={setAmount} unit={info ? String(info.symbol) : undefined} icon={info ? String(info.symbol) : undefined} testid="blackhole-amount" />
                <TextField label={t('输入资产符号以确认', 'Type the asset symbol to confirm')} value={confirmSym} onChange={setConfirmSym} testid="blackhole-confirm" />
                <div className="actions"><button type="button" className="danger" data-testid="blackhole-go" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  if (confirmSym.trim().toUpperCase() !== String(a.symbol).toUpperCase()) throw new Error(t('请输入资产符号确认。此操作不可恢复。', 'Type the asset symbol to confirm. This cannot be undone.'));
                  if (!(await confirmAction(t('确认将这些资产转入黑洞？此操作不可恢复。', 'Send these tokens to the black hole? This cannot be undone.'), { danger: true }))) return;
                  await s.sign([buildBlackholeTransfer(s.viewed!.id, String(a.id), parseAmount(amount, Number(a.precision)))]);
                })}>{s.propose.on ? submitText : t('转入黑洞', 'Send to black hole')}</button></div>
              </>
            ) : null}
            {issuerOnly && issuerTab === 'fees' && selectedId ? (
              <>
                <p className="muted page-title-row">{t('可提取的市场手续费', 'Claimable market fees')} {accumFees} {info ? String(info.symbol) : ''}<HelpTip text={gloss(t, 'marketFee')} /></p>
                <p className="muted page-title-row">{t('手续费池余额', 'Fee pool balance')} {feePool} BTS<HelpTip text={gloss(t, 'feePool')} /></p>
                {info && s.viewed && String(info.issuer) !== s.viewed.id ? <p className="warn">{t('当前账户不是该资产的发行人，提取会失败。', 'This account is not the issuer, so claiming will fail.')}</p> : null}
                <AmountField label={t('提取市场手续费', 'Claim market fees')} value={claimFees} onChange={setClaimFees} unit={info ? String(info.symbol) : undefined} icon={info ? String(info.symbol) : undefined} testid="asset-claim-fees-amount" />
                <div className="actions">
                  <button type="button" className="primary" data-testid="asset-claim-fees-go" disabled={!s.canSign || busy || !claimFees || claimFees === '0' || !isIssuer} onClick={() => void run(async () => {
                    const a = needAsset();
                    if (s.viewed && String(a.issuer) !== s.viewed.id) throw new Error(t('只有发行人可以提取市场手续费', 'Only the issuer can claim market fees'));
                    await s.sign([buildAssetClaimFees(String(a.issuer), String(a.id), parseAmount(claimFees, Number(a.precision)))]);
                  })}>{s.propose.on ? submitText : t('提取市场手续费', 'Claim market fees')}</button>
                </div>
                <AmountField label={t('向手续费池注入核心资产', 'Fund the fee pool with core asset')} value={fundPool} onChange={setFundPool} unit="BTS" icon="BTS" />
                <div className="actions">
                  <button type="button" className="primary" disabled={!s.canSign || busy || !fundPool || fundPool === '0'} onClick={() => void run(async () => {
                    const a = needAsset();
                    await s.sign([buildAssetFundFeePool(s.viewed!.id, String(a.id), parseAmount(fundPool, 5))]);
                  })}>{s.propose.on ? submitText : t('注资手续费池', 'Fund fee pool')}</button>
                </div>
                <AmountField label={t('提取手续费池', 'Claim fee pool')} value={claimPool} onChange={setClaimPool} unit="BTS" icon="BTS" />
                <div className="actions">
                  <button type="button" className="ghost" disabled={!s.canSign || busy || !claimPool || claimPool === '0' || !isIssuer} onClick={() => void run(async () => {
                    const a = needAsset();
                    if (s.viewed && String(a.issuer) !== s.viewed.id) throw new Error(t('只有发行人可以提取手续费池', 'Only the issuer can claim the fee pool'));
                    await s.sign([buildAssetClaimPool(String(a.issuer), String(a.id), parseAmount(claimPool, 5))]);
                  })}>{s.propose.on ? submitText : t('提取手续费池', 'Claim fee pool')}</button>
                </div>
              </>
            ) : null}
            {issuerOnly && issuerTab === 'feed' && selectedId ? (
              <>
                <AmountField label={backing ? t(`喂价：1 ${String(info?.symbol ?? '')} 等于多少 ${backing.symbol}`, `Feed: ${backing.symbol} per 1 ${String(info?.symbol ?? '')}`) : t('喂价', 'Feed')} value={feedPx} onChange={setFeedPx} unit={backing?.symbol} icon={backing?.symbol} tip={gloss(t, 'feed')} />
                <div className="two-col">
                  <AmountField label={t('维护抵押率', 'Maintenance collateral ratio')} value={mcr} onChange={setMcr} hint={t('链上当前值，例如 1750 表示 175%', 'Current on-chain value, for example 1750 means 175%')} tip={gloss(t, 'mcr')} />
                  <AmountField label={t('最大挤压比例', 'Maximum short squeeze ratio')} value={mssr} onChange={setMssr} tip={gloss(t, 'mssr')} />
                </div>
                {backing ? <p className="small muted page-title-row">{t('背书资产', 'Backing asset')} {backing.symbol} · {t('精度', 'precision')} {backing.precision}{coreRate ? ` · ${t('核心汇率按背书资产相对 BTS', 'Core rate is the backing asset versus BTS')}` : ''}<HelpTip text={gloss(t, 'backing')} /></p> : null}
                <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  if (!a.bitasset_data_id) throw new Error(t('只有智能资产需要喂价', 'Only smart assets need a feed'));
                  if (!backing) throw new Error(t('找不到背书资产', 'Backing asset not found'));
                  if (!coreRate) throw new Error(t('读不到背书资产相对 BTS 的价格', 'Could not read the backing asset price versus BTS'));
                  const settlement = settlementPrice(String(a.id), Number(a.precision), backing.id, backing.precision, feedPx);
                  await s.sign([buildAssetPublishFeed({
                    publisher: s.viewed!.id, assetId: String(a.id), settlement, coreExchange: coreRate,
                    maintenanceCollateralRatio: Number(mcr), maximumShortSqueezeRatio: Number(mssr),
                  })]);
                })}>{s.propose.on ? submitText : t('发布喂价', 'Publish feed')}</button></div>
                <TextField label={t('喂价人账户，逗号分隔', 'Feed producers, comma-separated')} value={producers} onChange={setProducers} tip={gloss(t, 'feedProducers')} />
                <div className="actions"><button type="button" className="ghost" disabled={!s.canSign || busy || !isIssuer} onClick={() => void run(async () => {
                  const a = needAsset();
                  const ids: string[] = [];
                  for (const part of producers.split(/[\s,]+/).filter(Boolean)) {
                    const acc = await lookupAccount(part);
                    if (!acc) throw new Error(t(`找不到账户 ${part}`, `Account ${part} not found`));
                    ids.push(acc.id);
                  }
                  await s.sign([buildAssetUpdateFeedProducers(String(a.issuer), String(a.id), ids)]);
                })}>{s.propose.on ? submitText : t('更新喂价人', 'Update feed producers')}</button></div>
                {info?.bitasset_data_id ? (
                  <div className="subcard" data-testid="bitasset-edit">
                    <h3 className="page-title-row">{t('智能币参数', 'Smartcoin options')}<HelpTip text={gloss(t, 'smartcoin')} /></h3>
                    <p className="small muted">{t('以下为链上当前值，修改后提交 asset_update_bitasset。', 'These are the current on-chain values. Submitting sends asset_update_bitasset.')}</p>
                    <div className="two-col">
                      <AmountField label={t('喂价有效期（秒）', 'Feed lifetime (seconds)')} value={feedLife} onChange={setFeedLife} testid="bitasset-feed-life" tip={gloss(t, 'feedLifetime')} />
                      <AmountField label={t('最少喂价数', 'Minimum feeds')} value={minFeeds} onChange={setMinFeeds} testid="bitasset-min-feeds" tip={gloss(t, 'minFeeds')} />
                    </div>
                    <div className="two-col">
                      <AmountField label={t('强制清算延迟（秒）', 'Force settlement delay (seconds)')} value={settleDelay} onChange={setSettleDelay} testid="bitasset-delay" tip={gloss(t, 'forceSettleDelay')} />
                      <AmountField label={t('强制清算偏移', 'Force settlement offset')} value={settleOffset} onChange={setSettleOffset} hint={t('10000 = 100%', '10000 = 100%')} testid="bitasset-offset" tip={gloss(t, 'forceSettleOffset')} />
                    </div>
                    <AmountField label={t('最大强制清算比例', 'Maximum force settlement volume')} value={settleVol} onChange={setSettleVol} hint={t('10000 = 100%', '10000 = 100%')} testid="bitasset-volume" tip={gloss(t, 'forceSettleVolume')} />
                    <div className="actions"><button type="button" className="primary" data-testid="bitasset-update-go" disabled={!s.canSign || busy || !isIssuer} onClick={() => void run(async () => {
                      const a = needAsset();
                      if (!backing) throw new Error(t('找不到背书资产', 'Backing asset not found'));
                      await s.sign([buildAssetUpdateBitasset(String(a.issuer), String(a.id), {
                        feedLifetimeSec: Number(feedLife), minimumFeeds: Number(minFeeds),
                        forceSettlementDelaySec: Number(settleDelay), forceSettlementOffsetPercent: Number(settleOffset),
                        maximumForceSettlementVolume: Number(settleVol), shortBackingAsset: backing.id,
                        maintenanceCollateralRatio: Number(mcr), maximumShortSqueezeRatio: Number(mssr),
                      })]);
                    })}>{s.propose.on ? submitText : t('提交智能币参数', 'Submit smartcoin options')}</button></div>
                  </div>
                ) : null}
              </>
            ) : null}
            {issuerOnly && issuerTab === 'advanced' && selectedId ? (
              <>
                <div className="subcard">
                  <h3 className="page-title-row">{t('白名单与黑名单', 'Whitelist and blacklist')}<HelpTip text={gloss(t, 'assetWhitelist')} /></h3>
                  <TextField label={t('白名单账户（账户名，逗号分隔）', 'Whitelist accounts (names, comma-separated)')} value={wlAuth} onChange={setWlAuth} testid="asset-wl-auth" />
                  <TextField label={t('黑名单账户（账户名，逗号分隔）', 'Blacklist accounts (names, comma-separated)')} value={blAuth} onChange={setBlAuth} testid="asset-bl-auth" />
                  <TextField label={t('白名单市场（资产名称，逗号分隔）', 'Whitelist markets (asset names, comma-separated)')} value={wlMkt} onChange={setWlMkt} testid="asset-wl-mkt" />
                  <TextField label={t('黑名单市场（资产名称，逗号分隔）', 'Blacklist markets (asset names, comma-separated)')} value={blMkt} onChange={setBlMkt} testid="asset-bl-mkt" />
                  <p className="small muted">{t('可填写账户名或资产符号。保存前会解析成链上 ID；找不到时会提示具体名称。', 'Enter account names or asset symbols. They are resolved to chain ids before submit.')}</p>
                  <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy || !isIssuer} onClick={() => void run(async () => {
                    const a = needAsset();
                    const opts = a.options as Record<string, unknown>;
                    const [fresh] = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [String(a.id)]);
                    const previous = assetPreviousFromChain({
                      loadedId: String(a.id), loadedSymbol: String(a.symbol ?? ''),
                      loadedNetwork: loadedNetworkRef.current, liveNetwork: s.network, fresh,
                    });
                    const liveOpts = ((fresh ?? a).options ?? opts) as Record<string, unknown>;
                    const options: AssetOptionsInput = {
                      maxSupply: BigInt(String(liveOpts.max_supply ?? 0)),
                      marketFeePercent: Number(liveOpts.market_fee_percent ?? 0),
                      maxMarketFee: BigInt(String(liveOpts.max_market_fee ?? liveOpts.max_supply ?? 0)),
                      issuerPermissions: previous.previousPermissions,
                      flags: previous.previousFlags,
                      description: String(liveOpts.description ?? ''),
                      coreExchangeRate: liveOpts.core_exchange_rate as AssetOptionsInput['coreExchangeRate'],
                      whitelistAuthorities: await resolveAccountInputs(wlAuth),
                      blacklistAuthorities: await resolveAccountInputs(blAuth),
                      whitelistMarkets: await resolveAssetInputs(wlMkt),
                      blacklistMarkets: await resolveAssetInputs(blMkt),
                      extensions: liveOpts.extensions && !Array.isArray(liveOpts.extensions) ? liveOpts.extensions as Record<string, unknown> : {},
                    };
                    await s.sign([buildAssetUpdate({ issuer: String((fresh ?? a).issuer ?? a.issuer), assetId: String(a.id), previousPermissions: previous.previousPermissions, previousFlags: previous.previousFlags, options, mpa: !!(fresh ?? a).bitasset_data_id })]);
                  })}>{s.propose.on ? submitText : t('保存名单', 'Save lists')}</button></div>
                </div>
                <p className="small muted">{t('账户白名单管理已移到「账户权限」页，不再挂在所选资产下面。', 'Account whitelist management now lives on the Permissions page, not under the selected asset.')} <button type="button" className="ghost" onClick={() => s.go('permissions', { mode: 'whitelist' })}>{t('去账户权限', 'Open permissions')}</button></p>
                <div className="subcard">
                  <h3 className="page-title-row">{t('发行人强制转移', 'Override transfer')}<HelpTip text={gloss(t, 'overrideTransfer')} /></h3>
                  <p className="warn">{t('这会强制转移他人持有的该资产，需要发行人覆盖权限。', 'This force-moves tokens held by someone else and needs override authority.')}</p>
                  <TextField label={t('从账户', 'From')} value={ovFrom} onChange={setOvFrom} />
                  <TextField label={t('到账户', 'To')} value={ovTo} onChange={setOvTo} />
                  <AmountField label={t('数量', 'Amount')} value={ovAmt} onChange={setOvAmt} unit={info ? String(info.symbol) : undefined} />
                  <div className="actions"><button type="button" className="danger" data-testid="override-go" disabled={!s.canSign || busy || !isIssuer} onClick={() => void run(async () => {
                    const a = needAsset();
                    const from = await lookupAccount(ovFrom);
                    const toAcc = await lookupAccount(ovTo);
                    if (!from || !toAcc) throw new Error(t('找不到账户', 'Account not found'));
                    if (!(await confirmAction(t('确认强制转移他人资产？', 'Force-transfer someone else’s tokens?'), { danger: true }))) return;
                    await s.sign([buildOverrideTransfer(String(a.issuer), from.id, toAcc.id, String(a.id), parseAmount(ovAmt, Number(a.precision)))]);
                  })}>{s.propose.on ? submitText : t('强制转移', 'Override transfer')}</button></div>
                </div>
                {info?.bitasset_data_id ? (
                  <div className="subcard">
                    <h3 className="page-title-row">{t('全局清算', 'Global settlement')}<HelpTip text={gloss(t, 'globalSettle')} /></h3>
                    <p className="warn">{t('全局清算会关闭该智能币的所有债仓，不可恢复。', 'Global settlement closes every debt position of this smartcoin and cannot be undone.')}</p>
                    <AmountField label={t('清算价：1 资产对应的背书数量', 'Settle price: backing per 1 asset')} value={gsQuote} onChange={setGsQuote} />
                    <AmountField label={t('清算价基数（通常为 1）', 'Settle price base (usually 1)')} value={gsBase} onChange={setGsBase} />
                    <TextField label={t('输入资产符号以确认', 'Type the asset symbol to confirm')} value={confirmSym} onChange={setConfirmSym} />
                    <div className="actions"><button type="button" className="danger" data-testid="global-settle-go" disabled={!s.canSign || busy || !isIssuer} onClick={() => void run(async () => {
                      const a = needAsset();
                      if (!backing) throw new Error(t('找不到背书资产', 'Backing asset not found'));
                      if (confirmSym.trim().toUpperCase() !== String(a.symbol).toUpperCase()) throw new Error(t('请输入资产符号确认', 'Type the asset symbol to confirm'));
                      if (!(await confirmAction(t('确认全局清算？', 'Confirm global settlement?'), { danger: true }))) return;
                      const price = settlementPrice(String(a.id), Number(a.precision), backing.id, backing.precision, gsQuote);
                      if (gsBase.trim() && gsBase.trim() !== '1') {
                        price.base.amount = parseAmount(gsBase, Number(a.precision)).toString();
                      }
                      await s.sign([buildAssetGlobalSettle(String(a.issuer), String(a.id), price)]);
                    })}>{s.propose.on ? submitText : t('全局清算', 'Global settle')}</button></div>
                  </div>
                ) : null}
              </>
            ) : null}
            {issuerOnly && issuerTab === 'issuer' && selectedId ? (
              <>
                <p className="warn">{t('转让发行人需要 owner 权限。扩展会要求再次输入钱包密码。', 'Transferring the issuer needs owner authority. The extension will ask for the wallet password again.')}</p>
                <TextField label={t('新发行人', 'New issuer')} value={newIssuer} onChange={setNewIssuer} />
                <div className="actions"><button type="button" className="danger" disabled={!s.canSign || busy || !isIssuer} onClick={() => void run(async () => {
                  const a = needAsset();
                  const acc = await lookupAccount(newIssuer);
                  if (!acc) throw new Error(t('找不到账户', 'Account not found'));
                  if (!(await confirmAction(t('确认转让该资产的发行人？', 'Transfer this asset’s issuer?'), {
                    danger: true, requireText: String(a.symbol ?? ''), requireHint: t('输入资产符号以确认', 'Type the asset symbol to confirm'),
                  }))) return;
                  await s.sign([buildAssetUpdateIssuer(String(a.issuer), String(a.id), acc.id)]);
                })}>{submitText}</button></div>
              </>
            ) : null}
          </div>
          {err ? <div className="banner bad">{err}</div> : null}
        </section>
      )}
    </div>
  );
}
