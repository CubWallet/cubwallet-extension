import type { BalanceView } from '../lib/messages';

export function homeCacheKey(network: string, accountId: string): string {
  return `${network}:${accountId}`;
}

const balances = new Map<string, BalanceView[]>();

export function readHomeBalances(network: string, accountId: string): BalanceView[] | null {
  return balances.get(homeCacheKey(network, accountId)) ?? null;
}

export function writeHomeBalances(network: string, accountId: string, rows: BalanceView[]): void {
  balances.set(homeCacheKey(network, accountId), rows);
}

/** Test helper: drop every cached home snapshot. */
export function resetHomeCache(): void {
  balances.clear();
}
