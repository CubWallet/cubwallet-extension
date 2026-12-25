import type { BalanceView } from '../lib/messages';
import type { HomeDefiView } from '../lib/home-defi';

export function homeCacheKey(network: string, accountId: string): string {
  return `${network}:${accountId}`;
}

const balances = new Map<string, BalanceView[]>();
const defi = new Map<string, HomeDefiView>();

export function readHomeBalances(network: string, accountId: string): BalanceView[] | null {
  return balances.get(homeCacheKey(network, accountId)) ?? null;
}

export function writeHomeBalances(network: string, accountId: string, rows: BalanceView[]): void {
  balances.set(homeCacheKey(network, accountId), rows);
}

export function readHomeDefi(network: string, accountId: string): HomeDefiView | null {
  return defi.get(homeCacheKey(network, accountId)) ?? null;
}

export function writeHomeDefi(network: string, accountId: string, view: HomeDefiView): void {
  defi.set(homeCacheKey(network, accountId), view);
}

/** Test helper: drop every cached home snapshot. */
export function resetHomeCache(): void {
  balances.clear();
  defi.clear();
}
