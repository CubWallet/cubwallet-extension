import React, { useEffect, useState } from 'react';
import { send } from './common';
import { useT } from './prefs';
import { AssetIcon, Modal, VerifiedBadge } from './kit';
import { formatAmount } from '../lib/amount';
import { formatPickerUsd } from '../lib/picker-usd';
import { formatFiatFixed, isFiatCurrency } from '../lib/prices';
import type { BalanceView, RankedAsset, WhitelistItem } from '../lib/messages';

export type AssetLite = { id: string; symbol: string; precision: number };
export type PriceMap = Record<string, { bts: number | null; CNY: number | null; USD: number | null; EUR: number | null }>;
type PickRow = AssetLite & { name?: string; verified?: boolean; unverified?: boolean; custom?: boolean; note?: string; warn?: string; tvl?: number; dim?: boolean };

function fmtBts(v: number): string {
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return v.toFixed(0);
}

export function fiatLine(b: BalanceView | undefined, prices: PriceMap | null, currency: string): string | null {
  if (!b || currency === 'none') return null;
  const unit = prices?.[b.asset_id];
  const amt = Number(b.amount) / 10 ** b.precision;
  if (!Number.isFinite(amt)) return null;
  if (currency === 'BTS') {
    if (b.asset_id === '1.3.0' || unit?.bts == null) return null;
    return `≈ ${formatAmount(Math.round(amt * unit.bts * 1e5).toString(), 5)} BTS`;
  }
  if (!isFiatCurrency(currency)) return null;
  const per = unit?.[currency];
  if (per == null) return null;
  return formatFiatFixed(amt * per, currency);
}

/** Picker USD uses the shared 4-decimal rule; other currencies keep the existing fiat line. */
export function pickerFiatLine(b: BalanceView | undefined, prices: PriceMap | null, currency: string): string | null {
  if (currency !== 'USD') return fiatLine(b, prices, currency);
  if (!b) return null;
  const per = prices?.[b.asset_id]?.USD;
  const amt = Number(b.amount) / 10 ** b.precision;
  if (per == null || !Number.isFinite(amt) || !Number.isFinite(per)) return null;
  const text = formatPickerUsd(amt * per);
  return text === '—' ? null : `≈ ${text}`;
}

export function AssetPicker({ mode, balances, reachable, prices, currency, exclude, whitelist, onPick, onClose }: {
  mode: 'from' | 'to'; balances: BalanceView[]; reachable: string[] | null; prices: PriceMap | null; currency: string;
  exclude: string | null; whitelist: WhitelistItem[]; onPick: (a: AssetLite) => void; onClose: () => void;
}) {
  const t = useT();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ results: RankedAsset[]; more: number; hidden?: number } | null>(null);
  const [searching, setSearching] = useState(false);
  const [custom, setCustom] = useState<AssetLite[]>([]);
  useEffect(() => { void send<AssetLite[]>({ type: 'getCustomAssets' }).then(setCustom, () => setCustom([])); }, []);
  useEffect(() => {
    const s = q.trim();
    if (!s) { setFound(null); return; }
    setSearching(true);
    const h = setTimeout(() => {
      void send<{ results: RankedAsset[]; more: number; hidden?: number }>({ type: 'searchAssetsRanked', query: s }).then(setFound, () => setFound({ results: [], more: 0, hidden: 0 })).finally(() => setSearching(false));
    }, 250);
    return () => clearTimeout(h);
  }, [q]);
  const toggleCustom = (id: string, add: boolean) => void send<AssetLite[]>({ type: 'setCustomAsset', id, add }).then(setCustom, () => {});

  const raw = q.trim();
  const Q = raw.toUpperCase();
  const wlIds = new Set(whitelist.map((w) => w.id));
  const reachIds = reachable ? new Set(reachable) : null;
  const held = balances.filter((b) => b.amount !== '0');
  const heldIds = new Set(held.map((b) => b.asset_id));
  const unreachable = (id: string) => mode === 'to' && reachIds != null && !reachIds.has(id) && id !== exclude;
  const wlRow = (w: WhitelistItem): PickRow => {
    const b = balances.find((x) => x.asset_id === w.id);
    const noRoute = unreachable(w.id);
    return { id: w.id, symbol: b?.symbol ?? w.symbol, precision: b?.precision ?? 5, name: w.name, verified: true, note: noRoute ? t('无兑换路径', 'no route') : undefined, dim: noRoute };
  };
  const plainRow = (a: AssetLite, extra: Partial<PickRow> = {}): PickRow => {
    const noRoute = unreachable(a.id);
    return { ...a, ...extra, note: noRoute ? t('无兑换路径', 'no route') : extra.note, dim: noRoute || extra.dim };
  };
  const matchW = (w: WhitelistItem) => !Q || w.symbol.includes(Q) || w.name.toUpperCase().includes(Q) || w.id === raw;
  const matchA = (a: AssetLite) => !Q || a.symbol.includes(Q) || a.id === raw;

  const sections: { key: string; title: string; rows: PickRow[]; foot?: React.ReactNode }[] = [];
  if (mode === 'from') {
    const heldW = whitelist.filter((w) => heldIds.has(w.id) && matchW(w)).map(wlRow);
    const heldO = held.filter((b) => !wlIds.has(b.asset_id)).map((b) => ({ id: b.asset_id, symbol: b.symbol, precision: b.precision })).filter(matchA).map((a) => plainRow(a, { unverified: true }));
    sections.push({ key: 'held', title: t('你持有的资产', 'Your assets'), rows: [...heldW, ...heldO] });
  } else {
    const ws = whitelist.filter(matchW).map(wlRow);
    sections.push({ key: 'verified', title: Q ? t('已验证资产', 'Verified assets') : t('已验证资产 · 按流动性和成交量排序', 'Verified assets · by liquidity and volume'), rows: [...ws.filter((r) => !r.dim), ...ws.filter((r) => r.dim)] });
    const heldO = held.filter((b) => !wlIds.has(b.asset_id)).map((b) => ({ id: b.asset_id, symbol: b.symbol, precision: b.precision })).filter(matchA).map((a) => plainRow(a, { unverified: true }));
    if (heldO.length) sections.push({ key: 'held', title: t('你持有的其他资产', 'Other assets you hold'), rows: heldO });
  }
  const customRows = custom.filter((c) => !wlIds.has(c.id) && !heldIds.has(c.id) && matchA(c)).map((c) => plainRow(c, { custom: true, unverified: true }));
  if (mode === 'to' && customRows.length) sections.push({ key: 'custom', title: t('自定义资产(本机)', 'Custom assets (this device)'), rows: customRows });
  if (Q) {
    const shown = new Set(sections.flatMap((x) => x.rows.map((r) => r.id)));
    const rows = (found?.results ?? []).filter((r) => !shown.has(r.id)).map((r) => plainRow({ id: r.id, symbol: r.symbol, precision: r.precision }, {
      unverified: true, tvl: r.tvl_bts, custom: custom.some((c) => c.id === r.id),
      warn: r.lookalike ? t(`名称与已验证的 ${r.lookalike} 相似,注意辨别`, `Looks like verified ${r.lookalike}, check the id`) : undefined,
    }));
    sections.push({
      key: 'unverified',
      title: t('未验证 · 按流动性排序', 'Unverified · by liquidity'),
      rows,
      foot: searching ? <li className="muted small">{t('搜索中…', 'Searching…')}</li>
        : found && (found.more > 0 || (found.hidden ?? 0) > 0) ? (
          <li className="muted small" data-testid="picker-more">
            {found.more > 0 ? t(`还有 ${found.more} 个结果。`, `${found.more} more. `) : ''}
            {(found.hidden ?? 0) > 0 ? t(`另有 ${found.hidden} 个没有流动性的资产未显示。`, `${found.hidden} assets without liquidity hidden. `) : ''}
            {t('输入完整代号或 1.3.x 可直接找到。', 'Type the full symbol or a 1.3.x id to find one.')}
          </li>
        ) : null,
    });
  }
  for (const sec of sections) sec.rows = sec.rows.filter((r) => r.id !== exclude);
  const anyRows = sections.some((x) => x.rows.length);

  const row = (a: PickRow) => {
    const bal = balances.find((b) => b.asset_id === a.id);
    const amt = bal && bal.amount !== '0' ? formatAmount(bal.amount, bal.precision) : null;
    const fiat = pickerFiatLine(bal, prices, currency);
    return (
      <li key={a.id} className={a.dim ? 'dim' : undefined}>
        <div className="picker-asset-wrap">
          <button type="button" className="picker-asset" data-testid="pick-asset" data-symbol={a.symbol} data-verified={a.verified ? '1' : '0'} onClick={() => onPick(a)}>
            <AssetIcon symbol={a.symbol} id={a.id} size={30} />
            <span className="grow left">
              <span className="pick-title"><b>{a.symbol}</b>{a.verified ? <VerifiedBadge title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}{a.unverified ? <span className="uv-tag" data-testid="unverified-tag">{a.custom ? t('自定义', 'custom') : t('未验证', 'unverified')}</span> : null}</span>
              <span className="muted small">{[a.name, a.unverified ? a.id : '', a.note, a.tvl != null ? (a.tvl > 0 ? t(`流动性 ≈ ${fmtBts(a.tvl)} BTS`, `liquidity ≈ ${fmtBts(a.tvl)} BTS`) : t('无流动性', 'no liquidity')) : ''].filter(Boolean).join(' · ')}</span>
              {a.warn ? <span className="lookalike" data-testid="lookalike-warn">⚠ {a.warn}</span> : null}
            </span>
            <span className="picker-amt">{amt ?? ''}{fiat ? <span className="fiat-value">{fiat}</span> : null}</span>
          </button>
          {a.unverified && !heldIds.has(a.id) ? (
            <button type="button" className="icon-btn star-btn" data-testid="custom-toggle" title={a.custom ? t('从自定义资产移除', 'Remove from custom assets') : t('加入自定义资产(只保存在本机)', 'Add to custom assets (this device only)')} onClick={() => toggleCustom(a.id, !a.custom)}>{a.custom ? '★' : '☆'}</button>
          ) : null}
        </div>
      </li>
    );
  };
  return (
    <Modal onClose={onClose} title={mode === 'from' ? t('选择卖出资产', 'Select asset to sell') : t('选择买入资产', 'Select asset to receive')} testid="asset-picker">
      <input autoFocus data-testid="asset-search" placeholder={t('搜索代号、名称或 1.3.x', 'Search symbol, name or 1.3.x')} value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} />
      <div className="picker-sections">
        {sections.map((sec) => (sec.rows.length || sec.foot ? (
          <div key={sec.key} className="picker-section" data-testid={`picker-sec-${sec.key}`}>
            <div className="small muted picker-sec-title">{sec.title}</div>
            {sec.key === 'unverified' && sec.rows.length ? <div className="small warn-text picker-uv-note">{t('未验证资产可能是仿冒币,请核对资产 ID 和发行方。', 'Unverified assets may be imitations; check the id and issuer.')}</div> : null}
            <ul className="picker-list">{sec.rows.slice(0, 200).map(row)}{sec.foot}</ul>
          </div>
        ) : null))}
        {!anyRows && !searching ? <div className="muted small">{t('没有匹配的资产', 'No matching assets')}</div> : null}
      </div>
    </Modal>
  );
}
