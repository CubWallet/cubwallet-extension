/** Adapter so manage-page loaders can reuse the wallet's read-only chain helpers. */
import type { ChainClient } from '../../../../src/lib/chain';
import { chain } from './chain';

export const manageChain = {
  call<T>(api: string, method: string, params: unknown[]) {
    return chain.call<T>(api, method, params);
  },
  getObjects(ids: string[]) {
    return chain.db('get_objects', ids, false);
  },
  getAccountBalances(accountId: string) {
    return chain.db('get_account_balances', accountId, []);
  },
  getDynamicGlobalProperties() {
    return chain.db('get_dynamic_global_properties');
  },
  getRequiredFees(ops: unknown[], assetId: string) {
    return chain.db('get_required_fees', ops, assetId);
  },
} as unknown as ChainClient;
