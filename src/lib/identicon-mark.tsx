import React, { useId } from 'react';
import { identiconDomId, identiconInnerMarkup } from './identicon';

export function IdenticonMark({
  name,
  size = 28,
  testid,
  className = 'avatar',
}: {
  name: string;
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
      data-name={name}
      dangerouslySetInnerHTML={{ __html: identiconInnerMarkup(name, uid) }}
    />
  );
}
