import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLang, useT } from '../lib/i18n';
import { TokenIcon, Verified } from './ui';
import {
  SWAP_QUICK_SYMBOLS, filterAndSortPickerAssets, pickerBalanceView, swapPickerSubtitle,
  type PickerAsset,
} from '../lib/swap-picker';

export function TokenPicker({
  assets, connected, mode = 'to', onPick, onClose,
}: {
  assets: PickerAsset[];
  connected: boolean;
  mode?: 'from' | 'to';
  onPick: (asset: PickerAsset) => void;
  onClose: () => void;
}) {
  const t = useT();
  const { lang } = useLang();
  const [search, setSearch] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listed = useMemo(() => filterAndSortPickerAssets(assets, search), [assets, search]);
  const quick = useMemo(() => SWAP_QUICK_SYMBOLS.map((sym) => assets.find((a) => a.symbol === sym)).filter(Boolean) as PickerAsset[], [assets]);
  const q = search.trim();

  const sections = useMemo(() => {
    const held = listed.filter((a) => a.balanceRaw > 0n);
    const verified = listed.filter((a) => a.verified);
    const unverified = listed.filter((a) => !a.verified);
    if (mode === 'from') {
      const heldIds = new Set(held.map((a) => a.id));
      const rest = listed.filter((a) => !heldIds.has(a.id));
      const out: { key: string; title: string; rows: PickerAsset[] }[] = [];
      if (held.length) out.push({ key: 'held', title: t('你持有的资产', 'Your assets'), rows: held });
      if (rest.length) out.push({ key: 'verified', title: q ? t('已验证资产', 'Verified assets') : t('已验证资产 · 按流动性和成交量排序', 'Verified assets · by liquidity and volume'), rows: rest.filter((a) => a.verified) });
      const restUv = rest.filter((a) => !a.verified);
      if (restUv.length) out.push({ key: 'unverified', title: t('未验证 · 按流动性排序', 'Unverified · by liquidity'), rows: restUv });
      return out.filter((s) => s.rows.length);
    }
    const heldOther = held.filter((a) => !a.verified);
    const out: { key: string; title: string; rows: PickerAsset[] }[] = [];
    if (verified.length) out.push({ key: 'verified', title: q ? t('已验证资产', 'Verified assets') : t('已验证资产 · 按流动性和成交量排序', 'Verified assets · by liquidity and volume'), rows: verified });
    if (heldOther.length) out.push({ key: 'held', title: t('你持有的其他资产', 'Other assets you hold'), rows: heldOther });
    const uv = unverified.filter((a) => a.balanceRaw <= 0n);
    if (uv.length) out.push({ key: 'unverified', title: t('未验证 · 按流动性排序', 'Unverified · by liquidity'), rows: uv });
    return out.filter((s) => s.rows.length);
  }, [listed, mode, q, t]);

  useEffect(() => {
    searchRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [search]);

  const title = mode === 'from' ? t('选择卖出资产', 'Select asset to sell') : t('选择买入资产', 'Select asset to receive');

  return (
    <div className="agg-picker" data-testid="agg-picker" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="agg-picker-card" role="dialog" aria-modal="true" aria-label={title}>
        <div className="picker-head">
          <b>{title}</b>
          <button type="button" className="picker-close" onClick={onClose} data-testid="agg-picker-close">{t('关闭', 'Close')}</button>
        </div>
        <input
          ref={searchRef}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('搜索代号、名称或 1.3.x', 'Search symbol, name or 1.3.x')}
          data-testid="agg-asset-search"
        />
        {quick.length ? (
          <div className="picker-quick" data-testid="agg-quick-assets">
            {quick.map((a) => (
              <button key={a.id} type="button" className="picker-quick-btn" data-testid={`agg-quick-${a.symbol}`} onClick={() => onPick(a)}>
                <TokenIcon id={a.id} symbol={a.symbol} size={20} />{a.symbol}{a.verified ? <Verified title={t('已验证(白名单)', 'Verified (whitelist)')} /> : null}
              </button>
            ))}
          </div>
        ) : null}
        <div className="picker-list" data-testid="agg-asset-list" ref={listRef}>
          {sections.map((sec) => (
            <div key={sec.key} className="picker-section" data-testid={`agg-picker-sec-${sec.key}`}>
              <div className="muted small picker-sec-title">{sec.title}</div>
              {sec.key === 'unverified' ? <div className="small warn-t picker-uv-note">{t('未验证资产可能是仿冒币，请核对资产 ID 和发行方。', 'Unverified assets may be imitations; check the id and issuer.')}</div> : null}
              {sec.rows.map((a) => {
                const bal = pickerBalanceView(connected, a.balanceRaw, a.precision, a.usd);
                return (
                  <button
                    key={a.id}
                    type="button"
                    className="picker-row"
                    data-testid={`agg-asset-${a.id}`}
                    data-verified={a.verified ? '1' : '0'}
                    onClick={() => onPick(a)}
                  >
                    <TokenIcon id={a.id} symbol={a.symbol} size={30} />
                    <span className="picker-meta">
                      <span className="pick-title">
                        <b>{a.symbol}</b>
                        {a.verified ? <Verified title={t('已验证(白名单)', 'Verified (whitelist)')} /> : <span className="tag-unverified" data-testid="unverified-tag">{t('未验证', 'unverified')}</span>}
                      </span>
                      <span className="muted small picker-name">{swapPickerSubtitle({ verified: a.verified, whitelistName: a.name, id: a.id, tvlBts: a.tvlBts, searching: !!q, lang })}</span>
                    </span>
                    {bal ? (
                      <span className="picker-bal" data-testid={`agg-asset-bal-${a.id}`}>
                        <b>{bal.usdText}</b>
                        <span className="muted small">{bal.amountText}</span>
                      </span>
                    ) : <span className="picker-bal" />}
                  </button>
                );
              })}
            </div>
          ))}
          {!listed.length ? <div className="empty-state small muted" data-testid="agg-asset-empty">{t('没有匹配的资产', 'No matching assets')}</div> : null}
        </div>
      </div>
    </div>
  );
}
