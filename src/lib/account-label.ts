/**
 * Local account labels, MetaMask-style.
 *
 * Stored on AccountMeta.label in chrome.storage.local (the public `meta` record),
 * scoped by AccountMeta.network: mainnet and testnet each number their own
 * "Account 1", "Account 2", … The chain account name stays in `name` and is what
 * dApps, signing, and transfers use. The default text is literally "Account N"
 * in both UI languages. A custom label does not occupy a number; the next new
 * account takes the lowest positive integer that no current default label uses.
 */

export const DEFAULT_ACCOUNT_LABEL = /^Account (\d+)$/;

export function defaultLabelNumber(label: string | undefined): number | null {
  const m = DEFAULT_ACCOUNT_LABEL.exec((label ?? '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isInteger(n) || n < 1) return null;
  return n;
}

/** Lowest "Account N" whose N is not already used by a default label. */
export function nextDefaultAccountLabel(labels: readonly (string | undefined)[]): string {
  const used = new Set<number>();
  for (const label of labels) {
    const n = defaultLabelNumber(label);
    if (n != null) used.add(n);
  }
  let n = 1;
  while (used.has(n)) n += 1;
  return `Account ${n}`;
}

export interface LabelAccount {
  network: string;
  label?: string;
}

/**
 * Fill blank labels in stored order, one sequence per network.
 * Custom labels and existing "Account N" labels are kept. Input is not mutated.
 */
export function assignMissingAccountLabels<T extends LabelAccount>(accounts: readonly T[]): { accounts: T[]; changed: boolean } {
  const kept = new Map<string, string[]>();
  for (const a of accounts) {
    const label = a.label?.trim();
    if (!label) continue;
    const list = kept.get(a.network) ?? [];
    list.push(label);
    kept.set(a.network, list);
  }
  let changed = false;
  const out = accounts.map((a) => {
    const label = a.label?.trim();
    if (label) {
      if (label === a.label) return a;
      changed = true;
      return { ...a, label };
    }
    const labels = kept.get(a.network) ?? [];
    const next = nextDefaultAccountLabel(labels);
    labels.push(next);
    kept.set(a.network, labels);
    changed = true;
    return { ...a, label: next };
  });
  return { accounts: out, changed };
}

/**
 * Save a rename. Blank or whitespace falls back to the next default label
 * among the other accounts (this account's previous label does not count).
 */
export function resolveAccountLabel(raw: string, otherLabels: readonly (string | undefined)[]): string {
  const trimmed = String(raw ?? '').trim();
  if (trimmed.length > 40) throw new Error('名称最多 40 个字符');
  return trimmed || nextDefaultAccountLabel(otherLabels);
}
