/** Body of the faucet registration request (bitshares-ui / XBTS faucet protocol: POST /api/v1/accounts). */
export const FAUCET_REFERRER = 'clone';
export function faucetRequestBody(name: string, keys: { owner: string; active: string; memo: string }) {
  return { account: { name, owner_key: keys.owner, active_key: keys.active, memo_key: keys.memo, refcode: null, referrer: FAUCET_REFERRER } };
}
