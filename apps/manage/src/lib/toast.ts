export type ToastKind = 'info' | 'ok' | 'bad' | 'pending';

export type ToastItem = {
  id: string;
  kind: ToastKind;
  title: string;
  detail?: string;
  txid?: string;
  href?: string | null;
  sticky?: boolean;
};

export function nextToastId(seq: number): string {
  return `toast-${seq}`;
}

export function txToastPhase(opts: {
  pending: boolean;
  note: string | null;
  error: string | null;
}): 'idle' | 'confirm' | 'ok' | 'error' {
  if (opts.error) return 'error';
  if (opts.pending && !opts.note) return 'confirm';
  if (opts.note) return 'ok';
  return 'idle';
}
