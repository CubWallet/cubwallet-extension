import React from 'react';
import { ASSET_FLAG_BITS } from '../../../../src/lib/asset-info';
import { ALL_PERMISSION_MASK, UIA_PERMISSION_MASK } from '../../../../src/lib/asset-ops';
import { flagGloss } from '../../../../src/lib/glossary';
import { HelpTip } from './ui';
import { useT } from '../lib/i18n';

export function showAssetFlagControl(perms: number, flags: number, bit: number): boolean {
  return (perms & bit) !== 0 || (flags & bit) !== 0;
}

export function AssetBitBoxes({
  mpa, perms, flags, locked, onPerm, onFlag,
}: {
  mpa: boolean;
  perms: number;
  flags: number;
  locked: Set<number>;
  onPerm: (bit: number, on: boolean) => void;
  onFlag: (bit: number, on: boolean) => void;
}) {
  const t = useT();
  const bits = ASSET_FLAG_BITS.filter((b) => (b.bit & (mpa ? ALL_PERMISSION_MASK : UIA_PERMISSION_MASK)) !== 0);
  return (
    <div data-testid="asset-bits">
      <p className="warn" data-testid="perm-lock-warn">{t('发行人权限一旦取消就不能再打开。下面未勾选且已锁定的权限不能重新开启。', 'Issuer permissions can only be removed, never turned back on. Locked permissions below cannot be enabled again.')}</p>
      {bits.map((b) => {
        const permOn = (perms & b.bit) !== 0;
        const flagOn = (flags & b.bit) !== 0;
        return (
          <div key={b.bit} className="perm-row" data-testid={`asset-bit-${b.bit}`}>
            <span className="perm-name page-title-row">{t(b.zh, b.en)}<HelpTip text={flagGloss(t, b.bit)} /></span>
            <label><input type="checkbox" data-testid={`perm-${b.bit}`} checked={permOn} disabled={locked.has(b.bit)} onChange={(e) => onPerm(b.bit, e.target.checked)} /> {t('允许以后修改', 'Can change later')}</label>
            {showAssetFlagControl(perms, flags, b.bit) ? (
              <label><input type="checkbox" data-testid={`flag-${b.bit}`} checked={flagOn} onChange={(e) => onFlag(b.bit, e.target.checked)} /> {t('当前开启', 'Enabled now')}</label>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
