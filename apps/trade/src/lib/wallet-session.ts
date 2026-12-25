/** Pure wallet-session helpers for the trade page (event sync, network gate, load generation). */

export interface SessionAccount { id: string; name: string }

export function accountFromEventList(list: unknown): SessionAccount | null {
  if (!Array.isArray(list) || list.length === 0) return null;
  const first = list[0];
  if (!first || typeof first !== 'object') return null;
  const id = (first as { id?: unknown }).id;
  const name = (first as { name?: unknown }).name;
  if (typeof id !== 'string' || !id) return null;
  return { id, name: typeof name === 'string' && name ? name : id };
}

/** Silent reconnect and unlock both follow the wallet's current account (`bts_accounts[0]`). */
export function pickSilentAccount(accounts: SessionAccount[]): SessionAccount | null {
  return accounts[0] ?? null;
}

export function applyNetworkRead(
  prevWrong: string | null,
  result: { ok: true; mainnet: boolean; network: string } | { ok: false },
): { wrongNetwork: string | null; networkUnknown: boolean } {
  if (!result.ok) return { wrongNetwork: prevWrong, networkUnknown: true };
  if (result.mainnet) return { wrongNetwork: null, networkUnknown: false };
  return { wrongNetwork: result.network || 'unknown', networkUnknown: false };
}

export function signingBlocked(wrongNetwork: string | null, networkUnknown: boolean): boolean {
  return !!wrongNetwork || networkUnknown;
}

export function isLiveAccountLoad(gen: number, currentGen: number, snapshotId: string | null, currentId: string | null): boolean {
  return gen === currentGen && snapshotId === currentId;
}

export function nextLoadGeneration(current: number): number {
  return current + 1;
}
