import React, { useId } from 'react';
import { assetIdenticonInnerMarkup, identiconDomId } from './asset-identicon';

export function AssetIdenticonMark({
  symbol,
  size = 28,
  testid,
  className = 'asset-badge',
}: {
  symbol: string;
  size?: number;
  testid?: string;
  className?: string;
}) {
  const uid = identiconDomId(useId());
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      data-testid={testid}
      data-symbol={symbol}
      dangerouslySetInnerHTML={{ __html: assetIdenticonInnerMarkup(symbol, uid) }}
    />
  );
}
