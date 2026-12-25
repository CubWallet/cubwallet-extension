import { cloneAuthority, type Authority } from '../../../../src/lib/authority';
import { sameAuthDraft } from './permissions';

export function permissionChainDrifted(opts: {
  loadedOwner: Authority | null;
  loadedActive: Authority | null;
  loadedMemo: string;
  liveOwner: Authority;
  liveActive: Authority;
  liveMemo: string;
}): boolean {
  if (!opts.loadedOwner || !opts.loadedActive) return true;
  if (!sameAuthDraft(cloneAuthority(opts.liveOwner), opts.loadedOwner)) return true;
  if (!sameAuthDraft(cloneAuthority(opts.liveActive), opts.loadedActive)) return true;
  return opts.liveMemo.trim() !== opts.loadedMemo.trim();
}
