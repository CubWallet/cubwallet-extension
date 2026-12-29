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

async function scanOneIndex(
  accountIndex: number,
  opts: {
    derivePubs: (accountIndex: number, keyIndex: number) => Promise<{ owner: string; active: string; memo: string }>;
    lookup: (pubs: string[]) => Promise<string[][]>;
    loadAccounts: (ids: string[]) => Promise<HdScanAccount[]>;
  },
): Promise<HdScanHit | null> {
  const base = await opts.derivePubs(accountIndex, 0);
  const refs = await opts.lookup([base.owner, base.active, base.memo]);
  const ids = [...new Set(refs.flat().filter(Boolean))];
  if (!ids.length) return null;
  const accounts = await opts.loadAccounts(ids);
  for (const acc of accounts) {
    const roles: HdRole[] = [];
    if (acc.owner.includes(base.owner)) roles.push('owner');
    if (acc.active.includes(base.active)) roles.push('active');
    if (acc.memo === base.memo) roles.push('memo');
    if (!roles.length) continue;
    const keyIndex = { owner: 0, active: 0, memo: 0 };
    for (const role of ['owner', 'active', 'memo'] as const) {
      if (roles.includes(role)) continue;
      for (let k = 1; k <= HD_KEY_SCAN_MAX; k++) {
        const pubs = await opts.derivePubs(accountIndex, k);
        const pub = pubs[role];
        const matched = role === 'memo' ? acc.memo === pub : acc[role].includes(pub);
        if (matched) {
          roles.push(role);
          keyIndex[role] = k;
          break;
        }
      }
    }
    return { accountIndex, name: acc.name, roles, keyIndex };
  }
  return null;
}
