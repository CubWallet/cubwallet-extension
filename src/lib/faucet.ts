/** Body of the faucet registration request (bitshares-ui / XBTS faucet protocol: POST /api/v1/accounts). */
export const FAUCET_REFERRER = 'clone';

/** Resolve a network faucet setting (origin or full path) to the accounts endpoint. */
export function faucetRegisterUrl(faucet: string): string {
  const u = faucet.trim().replace(/\/+$/, '');
  if (!u) return '';
  return /\/api\/v1\/accounts$/i.test(u) ? u : `${u}/api/v1/accounts`;
}

export function faucetRequestBody(name: string, keys: { owner: string; active: string; memo: string }) {
  return { account: { name, owner_key: keys.owner, active_key: keys.active, memo_key: keys.memo, refcode: null, referrer: FAUCET_REFERRER } };
}
