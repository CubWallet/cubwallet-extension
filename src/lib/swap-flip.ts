/** Flip pay/receive sides. If receive is empty, the current pay asset moves to receive. */
export function flipSwapPair(fromId: string, toId: string | null, heldIds: string[] = []): { fromId: string; toId: string | null } {
  if (toId) return { fromId: toId, toId: fromId || null };
  const other = heldIds.find((id) => id && id !== fromId) ?? '';
  return { fromId: other, toId: fromId || null };
}
