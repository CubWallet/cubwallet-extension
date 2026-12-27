/** True when the recipient input is a BitShares account id (`1.2.x`). */
export function isAccountIdQuery(raw: string): boolean {
  return /^1\.2\.\d+$/.test(raw.trim());
}

/** Normalize a recipient query for lookup: trim, and lowercase account names. */
export function normalizeAccountQuery(raw: string): string {
  const q = raw.trim();
  return isAccountIdQuery(q) ? q : q.toLowerCase();
}

/** Keep only the lookup that still matches the current recipient input. */
export function acceptAccountLookup<T extends { name: string; id: string }>(
  currentQuery: string,
  requestQuery: string,
  requestGen: number,
  currentGen: number,
  row: T | null,
): T | 'missing' | 'stale' {
  if (requestGen !== currentGen) return 'stale';
  const current = normalizeAccountQuery(currentQuery);
  const requested = normalizeAccountQuery(requestQuery);
  if (!current || current !== requested) return 'stale';
  if (!row) return 'missing';
  if (isAccountIdQuery(requested)) return row.id === requested ? row : 'missing';
  if (row.name === requested) return row;
  return 'missing';
}
