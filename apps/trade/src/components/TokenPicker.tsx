import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../lib/i18n';
import { TokenIcon } from './ui';
import {
  PICKER_ROW_HEIGHT, SWAP_QUICK_SYMBOLS, filterAndSortPickerAssets, pickerBalanceView, visiblePickerRange,
  type PickerAsset,
} from '../lib/swap-picker';

export function TokenPicker({
  assets, connected, onPick, onClose,
}: {
  assets: PickerAsset[];
  connected: boolean;
  onPick: (asset: PickerAsset) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [search, setSearch] = useState('');
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(360);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listed = useMemo(() => filterAndSortPickerAssets(assets, search), [assets, search]);
  const quick = useMemo(() => SWAP_QUICK_SYMBOLS.map((sym) => assets.find((a) => a.symbol === sym)).filter(Boolean) as PickerAsset[], [assets]);
  const range = visiblePickerRange(scrollTop, viewH, listed.length);

  useEffect(() => {
    searchRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const sync = () => setViewH(el.clientHeight || 360);
    sync();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  useEffect(() => {
    setScrollTop(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [search]);

  return (
    <div className="agg-picker" data-testid="agg-picker" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="agg-picker-card" role="dialog" aria-modal="true" aria-label={t('选择代币', 'Select a token')}>
        <div className="picker-head">
          <b>{t('选择代币', 'Select a token')}</b>
          <button type="button" className="picker-close" onClick={onClose} data-testid="agg-picker-close">{t('关闭', 'Close')}</button>
        </div>
        <input
          ref={searchRef}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('搜索名称、缩写或 1.3.x', 'Search name, symbol or 1.3.x')}
          data-testid="agg-asset-search"
        />
        {quick.length ? (
          <div className="picker-quick" data-testid="agg-quick-assets">
            {quick.map((a) => (
              <button key={a.id} type="button" className="picker-quick-btn" data-testid={`agg-quick-${a.symbol}`} onClick={() => onPick(a)}>
                <TokenIcon id={a.id} symbol={a.symbol} size={20} />{a.symbol}
              </button>
            ))}
          </div>
        ) : null}
        <div
          className="picker-list"
          data-testid="agg-asset-list"
          ref={listRef}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        >
          <div className="picker-list-inner" style={{ height: listed.length * PICKER_ROW_HEIGHT }}>
            {listed.slice(range.start, range.end).map((a, i) => {
              const bal = pickerBalanceView(connected, a.balanceRaw, a.precision, a.usd);
              return (
                <button
                  key={a.id}
                  type="button"
                  className="picker-row"
                  style={{ top: (range.start + i) * PICKER_ROW_HEIGHT, height: PICKER_ROW_HEIGHT }}
                  data-testid={`agg-asset-${a.id}`}
                  onClick={() => onPick(a)}
                >
                  <TokenIcon id={a.id} symbol={a.symbol} size={36} />
                  <span className="picker-meta">
                    <b className="picker-name">{a.name}</b>
                    <span className="muted small">{a.symbol}</span>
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
          {!listed.length ? <div className="empty-state small muted" data-testid="agg-asset-empty">{t('没有匹配的资产', 'No matching assets')}</div> : null}
        </div>
      </div>
    </div>
  );
}
