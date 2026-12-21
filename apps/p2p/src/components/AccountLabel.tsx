import React from 'react';
import { displayAccountName } from '../lib/account-names';
import { useResolveAccountNames } from '../lib/account-names-ctx';

export function AccountLabel({ id, href, className }: { id: string | null | undefined; href?: string; className?: string }) {
  useResolveAccountNames(id ? [id] : []);
  if (!id) return <span className={className}>—</span>;
  const name = displayAccountName(id);
  const title = name !== id ? id : undefined;
  if (href) return <a className={className} href={href} title={title}>{name}</a>;
  return <span className={className} title={title}>{name}</span>;
}

export function AccountNameList({ ids, sep = ' / ' }: { ids: readonly (string | null | undefined)[]; sep?: string }) {
  const wanted = ids.filter((id): id is string => typeof id === 'string' && id.length > 0);
  useResolveAccountNames(wanted);
  if (!wanted.length) return <>—</>;
  return (
    <>
      {wanted.map((id, index) => (
        <React.Fragment key={`${id}-${index}`}>
          {index ? sep : null}
          <AccountLabel id={id} />
        </React.Fragment>
      ))}
    </>
  );
}
