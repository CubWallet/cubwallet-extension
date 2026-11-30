/** Loads the swap whitelist once per popup and registers its logos for <AssetIcon>. */
import { useEffect, useState } from 'react';
import { send } from './common';
import { registerAssetLogos } from '../lib/asset-icons';
import type { WhitelistView } from '../lib/messages';

let current: { network: string; p: Promise<WhitelistView | null> } | null = null;
const listeners = new Set<(v: WhitelistView | null) => void>();
let latest: WhitelistView | null = null;

export function loadWhitelist(network: string, force = false): Promise<WhitelistView | null> {
  if (!force && current && current.network === network) return current.p;
  const p = send<WhitelistView>({ type: 'getWhitelist', force }).then((v) => {
    registerAssetLogos(v.assets);
    latest = v;
    listeners.forEach((l) => l(v));
    return v;
  }, () => null);
  current = { network, p };
  return p;
}

export function useWhitelist(network: string): WhitelistView | null {
  const [v, setV] = useState<WhitelistView | null>(latest && latest.network === network ? latest : null);
  useEffect(() => {
    listeners.add(setV);
    void loadWhitelist(network).then((x) => setV(x));
    return () => { listeners.delete(setV); };
  }, [network]);
  return v && v.network === network ? v : null;
}
