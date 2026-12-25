/** Dirty-state and save-time checks for the manage asset parameter form. */

export function assetFormDirty(opts: {
  editDesc: string;
  loadedDesc: string;
  editSupply: string;
  loadedSupply: string;
  editFee: string;
  loadedFee: string;
  editMaxFee: string;
  loadedMaxFee: string;
  wlAuth: string;
  loadedWlAuth: string;
  blAuth: string;
  loadedBlAuth: string;
  wlMkt: string;
  loadedWlMkt: string;
  blMkt: string;
  loadedBlMkt: string;
  mcr: string;
  loadedMcr: string;
  mssr: string;
  loadedMssr: string;
  producers: string;
  loadedProducers: string;
  feedPx: string;
  feedLife: string;
  loadedFeedLife: string;
  minFeeds: string;
  loadedMinFeeds: string;
  settleDelay: string;
  loadedSettleDelay: string;
  settleOffset: string;
  loadedSettleOffset: string;
  settleVol: string;
  loadedSettleVol: string;
  editPerms: number;
  loadedPerms: number;
  editFlags: number;
  loadedFlags: number;
  createPerms?: number;
  defaultCreatePerms?: number;
  createFlags?: number;
  defaultCreateFlags?: number;
}): boolean {
  if (opts.editDesc !== opts.loadedDesc) return true;
  if (opts.editSupply !== opts.loadedSupply) return true;
  if (opts.editFee !== opts.loadedFee) return true;
  if (opts.editMaxFee !== opts.loadedMaxFee) return true;
  if (opts.wlAuth !== opts.loadedWlAuth || opts.blAuth !== opts.loadedBlAuth) return true;
  if (opts.wlMkt !== opts.loadedWlMkt || opts.blMkt !== opts.loadedBlMkt) return true;
  if (opts.mcr !== opts.loadedMcr || opts.mssr !== opts.loadedMssr) return true;
  if (opts.producers !== opts.loadedProducers || !!opts.feedPx.trim()) return true;
  if (opts.feedLife !== opts.loadedFeedLife || opts.minFeeds !== opts.loadedMinFeeds) return true;
  if (opts.settleDelay !== opts.loadedSettleDelay || opts.settleOffset !== opts.loadedSettleOffset) return true;
  if (opts.settleVol !== opts.loadedSettleVol) return true;
  if (opts.editPerms !== opts.loadedPerms || opts.editFlags !== opts.loadedFlags) return true;
  if (opts.createPerms != null && opts.defaultCreatePerms != null && opts.createPerms !== opts.defaultCreatePerms) return true;
  if (opts.createFlags != null && opts.defaultCreateFlags != null && opts.createFlags !== opts.defaultCreateFlags) return true;
  return false;
}

export function assetPreviousFromChain(opts: {
  loadedId: string;
  loadedSymbol: string;
  loadedNetwork: string;
  liveNetwork: string;
  fresh: { id?: unknown; symbol?: unknown; options?: { issuer_permissions?: unknown; flags?: unknown } } | null | undefined;
}): { previousPermissions: number; previousFlags: number } {
  if (opts.loadedNetwork !== opts.liveNetwork) {
    throw new Error('网络已切换，请重新加载资产参数后再保存');
  }
  if (!opts.fresh?.id) throw new Error('读不到链上最新资产参数，请刷新后再保存');
  if (String(opts.fresh.id) !== opts.loadedId || String(opts.fresh.symbol ?? '') !== opts.loadedSymbol) {
    throw new Error('切网后资产对象已变化，请重新加载后再保存');
  }
  return {
    previousPermissions: Number(opts.fresh.options?.issuer_permissions ?? 0),
    previousFlags: Number(opts.fresh.options?.flags ?? 0),
  };
}
