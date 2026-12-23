import React, { useEffect, useMemo, useState } from 'react';
import { parseAmount, plainAmount } from '../../../../src/lib/amount';
import {
  NEW_ASSET_PLACEHOLDER, UIA_PERMISSION_MASK,
  buildAssetClaimFees, buildAssetClaimPool, buildAssetCreate, buildAssetFundFeePool, buildAssetIssue, buildAssetPublishFeed,
  buildAssetReserve, buildAssetUpdate, buildAssetUpdateFeedProducers, buildAssetUpdateIssuer, wholeToSat,
  type AssetOptionsInput, type BitassetOptionsInput, type Price,
} from '../../../../src/lib/asset-ops';
import { tickerMid, type TickerQuote } from '../../../../src/lib/prices';
import { chain } from '../lib/chain';
import { accountsById, assetLabel, listIssuedAssets, lookupAccount, lookupAsset, searchAssets, type AccountRef, type AssetRef } from '../lib/data';
import { descriptionForSubmit, readableDescription } from '../lib/description';
import { coreExchangeFromBtsPer, coreOneToOne, settlementPrice } from '../lib/feed';
import { useT } from '../lib/i18n';
import { useSession } from '../lib/session';
import { AmountField, AssetIcon, CapsuleTabs, TextField } from '../components/ui';

type Tab = 'create' | 'create-mpa' | 'update' | 'issue' | 'burn' | 'fees' | 'feed' | 'issuer';

export function AssetsPage() {
  const t = useT();
  const s = useSession();
  const initial: Tab = s.route.mode === 'create-mpa' ? 'create-mpa' : s.route.asset && s.route.asset !== 'create' ? 'update' : 'create';
  const [tab, setTab] = useState<Tab>(initial);
  const [symbol, setSymbol] = useState('');
  const [precision, setPrecision] = useState('4');
  const [supply, setSupply] = useState('1000000');
  const [desc, setDesc] = useState('');
  const [marketFee, setMarketFee] = useState('0');
  const [issued, setIssued] = useState<Array<AssetRef & { issuer: string; bitasset: boolean }>>([]);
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

  useEffect(() => {
    if (s.route.mode === 'create-mpa') setTab('create-mpa');
    else if (s.route.asset === 'create' || s.route.mode === 'create') setTab('create');
    else if (s.route.asset) { setSelectedId(s.route.asset); setTab('update'); }
  }, [s.route.asset, s.route.mode]);
  useEffect(() => { setAmount(''); setClaimFees(''); setFundPool(''); setClaimPool(''); }, [tab, selectedId]);

  useEffect(() => {
    if (!s.viewed) { setIssued([]); return; }
    void listIssuedAssets(s.viewed.id).then(setIssued).catch(() => setIssued([]));
  }, [s.viewed?.id, s.network, s.refreshKey]);

  useEffect(() => {
    if (!assetQ.trim()) { setSearchHits([]); return; }
    const timer = setTimeout(() => { void searchAssets(assetQ).then(setSearchHits).catch(() => setSearchHits([])); }, 180);
    return () => clearTimeout(timer);
  }, [assetQ]);

  useEffect(() => {
    if (!selectedId || tab === 'create' || tab === 'create-mpa') { setInfo(null); setIssuer(null); return; }
    void lookupAsset(selectedId).then(async (a) => {
      if (!a) { setInfo(null); setIssuer(null); return; }
      const [full] = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [a.id]);
      const row = full ?? a.raw;
      setInfo(row);
      const opts = (row.options ?? {}) as Record<string, unknown>;
      const prec = Number(row.precision);
      const dynId = row.dynamic_asset_data_id ? String(row.dynamic_asset_data_id) : '';
      if (dynId) {
        const [dyn] = await chain.db<Array<Record<string, unknown> | null>>('get_objects', [dynId]);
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
      const names = await accountsById([String(row.issuer ?? '')]);
      setIssuer(names[String(row.issuer ?? '')] ?? null);
      if (row.bitasset_data_id) {
        const [ba] = await chain.db<Array<Record<string, unknown> | null>>('get_objects', [row.bitasset_data_id]);
        const backingId = String((ba?.options as { short_backing_asset?: string } | undefined)?.short_backing_asset ?? '1.3.0');
        const [back] = await chain.db<Array<Record<string, unknown> | null>>('get_assets', [backingId]);
        const backRef = back?.id ? { id: String(back.id), symbol: String(back.symbol), precision: Number(back.precision) } : { id: backingId, symbol: backingId, precision: 5 };
        setBacking(backRef);
        const feed = (ba?.current_feed ?? {}) as { maintenance_collateral_ratio?: number; maximum_short_squeeze_ratio?: number; core_exchange_rate?: Price };
        setMcr(String(feed.maintenance_collateral_ratio ?? (ba?.options as { maintenance_collateral_ratio?: number } | undefined)?.maintenance_collateral_ratio ?? 1750));
        setMssr(String(feed.maximum_short_squeeze_ratio ?? (ba?.options as { maximum_short_squeeze_ratio?: number } | undefined)?.maximum_short_squeeze_ratio ?? 1500));
        if (backRef.id === '1.3.0') setCoreRate(coreOneToOne());
        else {
          const ticker = await chain.db<TickerQuote>('get_ticker', 'BTS', backRef.symbol).catch(() => null);
          const mid = tickerMid(ticker);
          if (mid && mid > 0) setCoreRate(coreExchangeFromBtsPer(backRef.id, backRef.precision, mid));
          else if (feed.core_exchange_rate?.base?.amount && feed.core_exchange_rate?.quote?.amount) setCoreRate(feed.core_exchange_rate);
          else setCoreRate(null);
        }
        const producersIds = Array.isArray(ba?.feeds) ? (ba!.feeds as unknown[]).map((f) => Array.isArray(f) ? String(f[0]) : '').filter(Boolean) : [];
        if (producersIds.length) {
          const prodNames = await accountsById(producersIds);
          setProducers(producersIds.map((id) => prodNames[id]?.name ?? id).join(', '));
        }
      } else {
        setBacking(null);
        setCoreRate(null);
      }
    }).catch(() => { setInfo(null); setIssuer(null); });
  }, [selectedId, tab, s.refreshKey]);

  const shownAssets = useMemo(() => {
    const q = assetQ.trim().toUpperCase();
    const base = issued.map((a) => ({ id: a.id, symbol: a.symbol, precision: a.precision }));
    const extra = searchHits.filter((a) => !base.some((b) => b.id === a.id));
    const rows = [...base, ...extra];
    if (!q) return base;
    return rows.filter((a) => a.symbol.includes(q) || a.id.includes(q));
  }, [issued, searchHits, assetQ]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };

  const create = (mpa: boolean) => run(async () => {
    if (!s.viewed) return;
    const prec = Number(precision);
    const maxSupply = wholeToSat(supply, prec);
    const options: AssetOptionsInput = {
      maxSupply, marketFeePercent: Math.round(Number(marketFee) * 100) || 0, maxMarketFee: maxSupply,
      issuerPermissions: mpa ? 0x01 | 0x10 | 0x20 | 0x80 : 0x01, flags: 0, description: desc.trim(),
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

  const creating = tab === 'create' || tab === 'create-mpa';

  return (
    <div className="stack" data-testid="page-assets">
      <section className="card">
        <div className="page-head"><h2>{t('资产发行', 'Asset issuance')}</h2></div>
        <CapsuleTabs value={tab} onChange={setTab} items={[
          ['create', t('创建资产', 'Create asset')], ['create-mpa', t('创建智能资产', 'Create smart asset')],
          ['update', t('参数', 'Parameters')], ['issue', t('发行', 'Issue')], ['burn', t('销毁', 'Burn')],
          ['fees', t('手续费池', 'Fee pool')], ['feed', t('喂价', 'Feed')], ['issuer', t('转让发行人', 'Transfer issuer')],
        ]} />
      </section>
      {creating ? (
        <div className="create-grid">
          <section className="card stack">
            <div className="subcard">
              <h3>{t('基本信息', 'Basics')}</h3>
              <div className="two-col">
                <TextField label={t('符号', 'Symbol')} value={symbol} onChange={(v) => setSymbol(v.toUpperCase())} testid="asset-symbol" />
                <AmountField label={t('精度', 'Precision')} value={precision} onChange={setPrecision} />
              </div>
            </div>
            <div className="subcard">
              <h3>{t('供应', 'Supply')}</h3>
              <div className="two-col">
                <AmountField label={t('最大供应量', 'Max supply')} value={supply} onChange={setSupply} />
                <AmountField label={t('市场手续费 %', 'Market fee %')} value={marketFee} onChange={setMarketFee} />
              </div>
              <TextField label={t('描述', 'Description')} value={desc} onChange={setDesc} />
            </div>
            {tab === 'create-mpa' ? (
              <div className="subcard">
                <h3>{t('智能资产', 'Smart asset')}</h3>
                <p className="muted">{t('创建时背书资产为 BTS，维护抵押率 175%，最大挤压比例 150%。之后可在喂价页按链上当前值发布。', 'Creation uses BTS as backing, a 175% maintenance ratio and a 150% short-squeeze ratio. Later feeds use the current on-chain values.')}</p>
              </div>
            ) : null}
            <div className="actions"><button type="button" className="primary" data-testid="asset-create-submit" disabled={!s.canSign || busy} onClick={() => void create(tab === 'create-mpa')}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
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
            <p>{t('最大供应量', 'Max supply')} {supply || '—'}</p>
            <p className="muted">{desc || t('还没有描述', 'No description yet')}</p>
          </aside>
        </div>
      ) : (
        <section className="card">
          <div className="stack">
            <h3>{t('选择资产', 'Choose an asset')}</h3>
            <TextField label={t('搜索资产', 'Search assets')} value={assetQ} onChange={setAssetQ} testid="asset-manage-id" placeholder={t('当前账户发行的资产，或搜索其他资产', 'Assets issued by this account, or search others')} />
            <div className="picker" data-testid="issued-assets">
              {shownAssets.length === 0 ? <p className="muted">{t('当前账户还没有发行资产。可以搜索其他资产。', 'This account has not issued assets yet. Search for another asset.')}</p> : shownAssets.map((a) => (
                <button key={a.id} type="button" className={`pick-row ${selectedId === a.id ? 'on' : ''}`} onClick={() => setSelectedId(a.id)}>
                  <AssetIcon symbol={assetLabel(a.symbol, a.id)} />
                  <div><div className="row-title">{assetLabel(a.symbol, a.id)}</div><div className="row-sub">{a.id}</div></div>
                </button>
              ))}
            </div>
            {info ? <div className="hero-id"><AssetIcon symbol={assetLabel(info.symbol, String(info.id))} /><div><div className="row-title">{assetLabel(info.symbol, String(info.id))}</div><div className="row-sub">{String(info.id)} · {t('发行人', 'Issuer')} {issuer?.name ?? t('正在读取…', 'Loading…')}</div></div></div> : null}
            {tab === 'update' ? (
              <>
                <TextField label={t('描述', 'Description')} value={editDesc} onChange={setEditDesc} />
                <AmountField label={t('最大供应量', 'Max supply')} value={editSupply} onChange={setEditSupply} />
                <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  const opts = a.options as Record<string, unknown>;
                  const prec = Number(a.precision);
                  const unchangedSupply = editSupply.trim() === loadedSupply;
                  const unchangedDesc = editDesc === loadedDesc;
                  const options: AssetOptionsInput = {
                    maxSupply: unchangedSupply || !editSupply.trim() ? BigInt(String(opts.max_supply ?? 0)) : wholeToSat(editSupply, prec),
                    marketFeePercent: Number(opts.market_fee_percent ?? 0),
                    maxMarketFee: BigInt(String(opts.max_market_fee ?? opts.max_supply ?? 0)),
                    issuerPermissions: Number(opts.issuer_permissions ?? UIA_PERMISSION_MASK),
                    flags: Number(opts.flags ?? 0),
                    description: descriptionForSubmit(loadedRawDesc || String(opts.description ?? ''), editDesc, loadedDesc),
                    coreExchangeRate: opts.core_exchange_rate as AssetOptionsInput['coreExchangeRate'],
                  };
                  await s.sign([buildAssetUpdate({ issuer: String(a.issuer), assetId: String(a.id), previousPermissions: Number(opts.issuer_permissions ?? 0), previousFlags: Number(opts.flags ?? 0), options, mpa: !!a.bitasset_data_id })]);
                })}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
              </>
            ) : null}
            {tab === 'issue' ? (
              <>
                <AmountField label={t('发行数量', 'Issue amount')} value={amount} onChange={setAmount} unit={info ? String(info.symbol) : undefined} icon={info ? String(info.symbol) : undefined} />
                <TextField label={t('接收账户', 'Recipient')} value={to} onChange={setTo} />
                <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  const recv = await lookupAccount(to);
                  if (!recv) throw new Error(t('找不到接收账户', 'Recipient not found'));
                  await s.sign([buildAssetIssue(String(a.issuer), String(a.id), parseAmount(amount, Number(a.precision)), recv.id, Number(a.precision))]);
                })}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
              </>
            ) : null}
            {tab === 'burn' ? (
              <>
                <p className="muted">{t('智能币不能用销毁取回，请到稳定币页清算。', 'Smartcoins cannot be burned this way. Use Settle on the stablecoin page.')}</p>
                <AmountField label={t('销毁数量', 'Burn amount')} value={amount} onChange={setAmount} unit={info ? String(info.symbol) : undefined} icon={info ? String(info.symbol) : undefined} />
                <div className="actions"><button type="button" className="primary" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  if (a.bitasset_data_id) throw new Error(t('智能币不能销毁', 'Smartcoins cannot be burned'));
                  await s.sign([buildAssetReserve(s.viewed!.id, String(a.id), parseAmount(amount, Number(a.precision)))]);
                })}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
              </>
            ) : null}
            {tab === 'fees' ? (
              <>
                <p className="muted">{t('可提取的市场手续费', 'Claimable market fees')} {accumFees} {info ? String(info.symbol) : ''}</p>
                <p className="muted">{t('手续费池余额', 'Fee pool balance')} {feePool} BTS</p>
                {info && s.viewed && String(info.issuer) !== s.viewed.id ? <p className="warn">{t('当前账户不是该资产的发行人，提取会失败。', 'This account is not the issuer, so claiming will fail.')}</p> : null}
                <AmountField label={t('提取市场手续费', 'Claim market fees')} value={claimFees} onChange={setClaimFees} unit={info ? String(info.symbol) : undefined} icon={info ? String(info.symbol) : undefined} testid="asset-claim-fees-amount" />
                <div className="actions">
                  <button type="button" className="primary" data-testid="asset-claim-fees-go" disabled={!s.canSign || busy || !claimFees || claimFees === '0'} onClick={() => void run(async () => {
                    const a = needAsset();
                    if (s.viewed && String(a.issuer) !== s.viewed.id) throw new Error(t('只有发行人可以提取市场手续费', 'Only the issuer can claim market fees'));
                    await s.sign([buildAssetClaimFees(String(a.issuer), String(a.id), parseAmount(claimFees, Number(a.precision)))]);
                  })}>{t('提取市场手续费', 'Claim market fees')}</button>
                </div>
                <AmountField label={t('向手续费池注入核心资产', 'Fund the fee pool with core asset')} value={fundPool} onChange={setFundPool} unit="BTS" icon="BTS" />
                <div className="actions">
                  <button type="button" className="primary" disabled={!s.canSign || busy || !fundPool || fundPool === '0'} onClick={() => void run(async () => {
                    const a = needAsset();
                    await s.sign([buildAssetFundFeePool(s.viewed!.id, String(a.id), parseAmount(fundPool, 5))]);
                  })}>{t('注资手续费池', 'Fund fee pool')}</button>
                </div>
                <AmountField label={t('提取手续费池', 'Claim fee pool')} value={claimPool} onChange={setClaimPool} unit="BTS" icon="BTS" />
                <div className="actions">
                  <button type="button" className="ghost" disabled={!s.canSign || busy || !claimPool || claimPool === '0'} onClick={() => void run(async () => {
                    const a = needAsset();
                    if (s.viewed && String(a.issuer) !== s.viewed.id) throw new Error(t('只有发行人可以提取手续费池', 'Only the issuer can claim the fee pool'));
                    await s.sign([buildAssetClaimPool(String(a.issuer), String(a.id), parseAmount(claimPool, 5))]);
                  })}>{t('提取手续费池', 'Claim fee pool')}</button>
                </div>
              </>
            ) : null}
            {tab === 'feed' ? (
              <>
                <AmountField label={backing ? t(`喂价：1 ${String(info?.symbol ?? '')} 等于多少 ${backing.symbol}`, `Feed: ${backing.symbol} per 1 ${String(info?.symbol ?? '')}`) : t('喂价', 'Feed')} value={feedPx} onChange={setFeedPx} unit={backing?.symbol} icon={backing?.symbol} />
                <div className="two-col">
                  <AmountField label={t('维护抵押率', 'Maintenance collateral ratio')} value={mcr} onChange={setMcr} hint={t('链上当前值，例如 1750 表示 175%', 'Current on-chain value, for example 1750 means 175%')} />
                  <AmountField label={t('最大挤压比例', 'Maximum short squeeze ratio')} value={mssr} onChange={setMssr} />
                </div>
                {backing ? <p className="small muted">{t('背书资产', 'Backing asset')} {backing.symbol} · {t('精度', 'precision')} {backing.precision}{coreRate ? ` · ${t('核心汇率按背书资产相对 BTS', 'Core rate is the backing asset versus BTS')}` : ''}</p> : null}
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
                })}>{t('发布喂价', 'Publish feed')}</button></div>
                <TextField label={t('喂价人账户，逗号分隔', 'Feed producers, comma-separated')} value={producers} onChange={setProducers} />
                <div className="actions"><button type="button" className="ghost" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  const ids: string[] = [];
                  for (const part of producers.split(/[\s,]+/).filter(Boolean)) {
                    const acc = await lookupAccount(part);
                    if (!acc) throw new Error(t(`找不到账户 ${part}`, `Account ${part} not found`));
                    ids.push(acc.id);
                  }
                  await s.sign([buildAssetUpdateFeedProducers(String(a.issuer), String(a.id), ids)]);
                })}>{t('更新喂价人', 'Update feed producers')}</button></div>
              </>
            ) : null}
            {tab === 'issuer' ? (
              <>
                <p className="warn">{t('转让发行人需要 owner 权限。扩展会要求再次输入钱包密码。', 'Transferring the issuer needs owner authority. The extension will ask for the wallet password again.')}</p>
                <TextField label={t('新发行人', 'New issuer')} value={newIssuer} onChange={setNewIssuer} />
                <div className="actions"><button type="button" className="danger" disabled={!s.canSign || busy} onClick={() => void run(async () => {
                  const a = needAsset();
                  const acc = await lookupAccount(newIssuer);
                  if (!acc) throw new Error(t('找不到账户', 'Account not found'));
                  await s.sign([buildAssetUpdateIssuer(String(a.issuer), String(a.id), acc.id)]);
                })}>{t('提交到钱包确认', 'Submit for wallet confirmation')}</button></div>
              </>
            ) : null}
          </div>
          {err ? <div className="banner bad">{err}</div> : null}
        </section>
      )}
    </div>
  );
}
