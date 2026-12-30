import type { ApprovalView } from './messages';

/** Confirm is allowed only after the sign view has been fully computed from the transaction bytes. */
export function signApprovalReady(view: Pick<ApprovalView, 'kind' | 'loading' | 'loadError' | 'txHex' | 'simulation'>): boolean {
  if (view.kind !== 'sign') return true;
  if (view.loading || view.loadError) return false;
  return !!view.txHex && !!view.simulation;
}

export function signApprovalConfirmBlocked(view: Pick<ApprovalView, 'kind' | 'loading' | 'loadError' | 'txHex' | 'simulation'>): boolean {
  return view.kind === 'sign' && !signApprovalReady(view);
}
