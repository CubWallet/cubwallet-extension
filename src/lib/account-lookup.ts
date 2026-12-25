/** Keep only the lookup that still matches the current recipient input. */
export function acceptAccountLookup<T extends { name: string; id: string }>(
  currentQuery: string,
  requestQuery: string,
  requestGen: number,
  currentGen: number,
  row: T | null,
): T | 'missing' | 'stale' {
  if (requestGen !== currentGen) return 'stale';
  const current = currentQuery.trim().toLowerCase();
  const requested = requestQuery.trim().toLowerCase();
  if (!current || current !== requested) return 'stale';
  if (row && row.name === requested) return row;
  return 'missing';
}
