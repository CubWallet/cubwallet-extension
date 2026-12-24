/** Decide whether an 8-second refresh may overwrite a form draft. */
export function shouldReloadDraft(opts: {
  dirty: boolean;
  accountChanged: boolean;
  assetChanged?: boolean;
  force?: boolean;
}): boolean {
  if (opts.force || opts.accountChanged || opts.assetChanged) return true;
  return !opts.dirty;
}
