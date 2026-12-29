/**
 * HD account discovery. Scans SLIP-0048 account indexes, not legacy brain-key sequences.
 * Stops after 5 consecutive empty indexes, and never scans past index 49 (hard cap 50).
 */
export const HD_SCAN_GAP = 5;
export const HD_SCAN_CAP = 50;
export const HD_KEY_SCAN_MAX = 4;

export type HdRole = 'owner' | 'active' | 'memo';

export interface HdScanHit {
  accountIndex: number;
  name: string;
  roles: HdRole[];
  keyIndex: { owner: number; active: number; memo: number };
}

export interface HdScanResult {
  hits: HdScanHit[];
  scannedTo: number;
  stopReason: 'gap' | 'cap';
  canContinue: boolean;
}

export interface HdScanAccount {
  id: string;
  name: string;
  owner: string[];
  active: string[];
  memo: string | null;
}

export async function scanHdAccounts(opts: {
  startIndex?: number;
  cap?: number;
  gap?: number;
  derivePubs: (accountIndex: number, keyIndex: number) => Promise<{ owner: string; active: string; memo: string }>;
  lookup: (pubs: string[]) => Promise<string[][]>;
  loadAccounts: (ids: string[]) => Promise<HdScanAccount[]>;
}): Promise<HdScanResult> {
  const cap = opts.cap ?? HD_SCAN_CAP;
  const gap = opts.gap ?? HD_SCAN_GAP;
  let index = Math.max(0, opts.startIndex ?? 0);
  const hits: HdScanHit[] = [];
  let empty = 0;
  let scannedTo = index;
  if (index >= cap) return { hits, scannedTo: cap, stopReason: 'cap', canContinue: false };

  while (index < cap) {
    const hit = await scanOneIndex(index, opts);
    scannedTo = index + 1;
    if (hit) {
      hits.push(hit);
      empty = 0;
    } else {
      empty += 1;
      if (empty >= gap) {
        return { hits, scannedTo, stopReason: 'gap', canContinue: scannedTo < cap };
      }
    }
    index += 1;
  }
  return { hits, scannedTo: cap, stopReason: 'cap', canContinue: false };
}

/**
 * Look up key indexes 0..4 together. A fully rotated account would otherwise look empty
 * if only key index 0 were queried. One batched lookup of 15 public keys stays within
 * the existing 20-key request batch, so the extra work is local derivation only.
 */
async function scanOneIndex(
  accountIndex: number,
  opts: {
    derivePubs: (accountIndex: number, keyIndex: number) => Promise<{ owner: string; active: string; memo: string }>;
    lookup: (pubs: string[]) => Promise<string[][]>;
    loadAccounts: (ids: string[]) => Promise<HdScanAccount[]>;
  },
): Promise<HdScanHit | null> {
  const derived: { keyIndex: number; pubs: { owner: string; active: string; memo: string } }[] = [];
  for (let keyIndex = 0; keyIndex <= HD_KEY_SCAN_MAX; keyIndex++) {
    derived.push({ keyIndex, pubs: await opts.derivePubs(accountIndex, keyIndex) });
  }
  const refs = await opts.lookup(derived.flatMap((row) => [row.pubs.owner, row.pubs.active, row.pubs.memo]));
  const ids = [...new Set(refs.flat().filter(Boolean))];
  if (!ids.length) return null;
  const accounts = await opts.loadAccounts(ids);
  for (const acc of accounts) {
    const keyIndex = { owner: -1, active: -1, memo: -1 };
    for (const row of derived) {
      if (keyIndex.owner < 0 && acc.owner.includes(row.pubs.owner)) keyIndex.owner = row.keyIndex;
      if (keyIndex.active < 0 && acc.active.includes(row.pubs.active)) keyIndex.active = row.keyIndex;
      if (keyIndex.memo < 0 && acc.memo === row.pubs.memo) keyIndex.memo = row.keyIndex;
    }
    const roles: HdRole[] = [];
    if (keyIndex.owner >= 0) roles.push('owner');
    if (keyIndex.active >= 0) roles.push('active');
    if (keyIndex.memo >= 0) roles.push('memo');
    if (!roles.length) continue;
    return {
      accountIndex,
      name: acc.name,
      roles,
      keyIndex: {
        owner: Math.max(0, keyIndex.owner),
        active: Math.max(0, keyIndex.active),
        memo: Math.max(0, keyIndex.memo),
      },
    };
  }
  return null;
}

export function hdAccountStatus(
  matched: { owner: boolean; active: boolean },
  keyIndex: { owner: number; active: number; memo: number },
): 'ok' | 'rotated' | 'active-changed' | 'uncontrolled' {
  if (!matched.owner) return 'uncontrolled';
  if (!matched.active) return 'active-changed';
  if (keyIndex.owner > 0 || keyIndex.active > 0 || keyIndex.memo > 0) return 'rotated';
  return 'ok';
}
