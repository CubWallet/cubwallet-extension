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

/**
 * Apply a refresh result only when the user still has no local edits.
 * `dirtyNow` covers edits made while the chain request was in flight.
 */
export function shouldApplyRefreshDraft(opts: {
  dirtyAtStart: boolean;
  dirtyNow: boolean;
  accountChanged: boolean;
  assetChanged?: boolean;
  force?: boolean;
}): boolean {
  return shouldReloadDraft({
    dirty: opts.dirtyAtStart || opts.dirtyNow,
    accountChanged: opts.accountChanged,
    assetChanged: opts.assetChanged,
    force: opts.force,
  });
}
