/**
 * Which dApp / manage RPC methods count as user activity for auto-lock.
 * Read-only probes and keep-alives must not postpone the idle lock.
 */
const TOUCH_METHODS = new Set([
  'bts_requestAccounts',
  'bts_signTransaction',
  'bts_signActiveTransaction',
  'bts_signAndBroadcast',
  'bts_signMessage',
  'bts_memoCrypt',
  'bts_openAccountRekey',
]);

export function dappMethodTouchesAutoLock(method: string): boolean {
  return TOUCH_METHODS.has(method);
}
