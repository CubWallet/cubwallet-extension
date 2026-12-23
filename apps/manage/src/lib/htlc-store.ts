/**
 * HTLC preimages stay in this browser only. They are never sent to a server.
 * Redeeming is the only time a preimage leaves the page, and that write goes on chain.
 */
export interface SavedPreimage {
  hash: string;
  preimage: string;
  algo: string;
  size: number;
  savedAt: string;
}

function key(network: string, accountId: string): string {
  return `cubwallet-manage-htlc:${network}:${accountId}`;
}

export function loadSavedPreimages(network: string, accountId: string): SavedPreimage[] {
  try {
    const raw = localStorage.getItem(key(network, accountId));
    const rows = raw ? JSON.parse(raw) as SavedPreimage[] : [];
    return Array.isArray(rows) ? rows.filter((r) => r?.hash && r?.preimage) : [];
  } catch {
    return [];
  }
}

export function savePreimage(network: string, accountId: string, row: SavedPreimage): void {
  const next = [row, ...loadSavedPreimages(network, accountId).filter((r) => r.hash !== row.hash)].slice(0, 40);
  localStorage.setItem(key(network, accountId), JSON.stringify(next));
}

export function findSavedPreimage(network: string, accountId: string, hash: string): SavedPreimage | null {
  const want = hash.trim().toLowerCase();
  return loadSavedPreimages(network, accountId).find((r) => r.hash.toLowerCase() === want) ?? null;
}

/** All locally saved preimages for this browser, across accounts. Never uploaded. */
export function listSavedPreimages(network: string): Array<SavedPreimage & { accountId: string }> {
  const prefix = `cubwallet-manage-htlc:${network}:`;
  const out: Array<SavedPreimage & { accountId: string }> = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      const accountId = k.slice(prefix.length);
      for (const row of loadSavedPreimages(network, accountId)) out.push({ ...row, accountId });
    }
  } catch { /* private mode */ }
  return out;
}
