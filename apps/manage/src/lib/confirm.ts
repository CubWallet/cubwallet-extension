export type ConfirmRequest = {
  title?: string;
  message: string;
  danger?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
  /** When set, the confirm button stays disabled until the typed text matches. */
  requireText?: string;
  requireHint?: string;
};

type PendingConfirm = {
  req: ConfirmRequest;
  resolve: (ok: boolean) => void;
};

let pending: PendingConfirm | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

export function subscribeConfirm(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function currentConfirm(): ConfirmRequest | null {
  return pending?.req ?? null;
}

export function confirmTextMatches(typed: string, required: string): boolean {
  return typed.trim().toLowerCase() === required.trim().toLowerCase();
}

export function resolveConfirm(ok: boolean) {
  const cur = pending;
  pending = null;
  cur?.resolve(ok);
  emit();
}

const DANGER_RE = /删除|撤销|不可恢复|不可撤销|黑洞|强制|清算|Delete|Cancel|cannot be undone|black hole|Force|settlement/i;

export function confirmAction(input: string | ConfirmRequest): Promise<boolean> {
  const req: ConfirmRequest = typeof input === 'string'
    ? { message: input, danger: DANGER_RE.test(input) }
    : input;
  if (pending) resolveConfirm(false);
  return new Promise((resolve) => {
    pending = { req, resolve };
    emit();
  });
}
