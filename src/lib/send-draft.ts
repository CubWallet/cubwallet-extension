/** Unfinished transfer form. Never stores keys, passwords, or other secrets. */
export interface SendDraft {
  to: string;
  assetId: string;
  amount: string;
  memo: string;
}

export const SEND_DRAFT_PREFIX = 'sendDraft:';

export function sendDraftKey(accountId: string): string {
  return `${SEND_DRAFT_PREFIX}${accountId}`;
}

export function isSendDraftEmpty(d: SendDraft): boolean {
  return !d.to.trim() && !d.amount.trim() && !d.memo.trim();
}

/** Accept only the four public form fields; drop anything else. */
export function parseSendDraft(raw: unknown): SendDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const draft: SendDraft = {
    to: typeof r.to === 'string' ? r.to : '',
    assetId: typeof r.assetId === 'string' ? r.assetId : '',
    amount: typeof r.amount === 'string' ? r.amount : '',
    memo: typeof r.memo === 'string' ? r.memo : '',
  };
  if (isSendDraftEmpty(draft) && !draft.assetId) return null;
  return draft;
}

function sessionStore(): chrome.storage.StorageArea | null {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.session) return chrome.storage.session;
  } catch { /* tests or pages without chrome.storage.session */ }
  return null;
}

export async function readSendDraft(accountId: string): Promise<SendDraft | null> {
  const store = sessionStore();
  if (!store || !accountId) return null;
  try {
    const key = sendDraftKey(accountId);
    const r = await store.get(key);
    return parseSendDraft(r[key]);
  } catch {
    return null;
  }
}

export async function writeSendDraft(accountId: string, draft: SendDraft): Promise<void> {
  const store = sessionStore();
  if (!store || !accountId) return;
  const clean = parseSendDraft(draft);
  try {
    if (!clean || isSendDraftEmpty(clean)) await store.remove(sendDraftKey(accountId));
    else await store.set({ [sendDraftKey(accountId)]: { to: clean.to, assetId: clean.assetId, amount: clean.amount, memo: clean.memo } });
  } catch { /* session storage is best-effort */ }
}

export async function clearSendDraft(accountId: string): Promise<void> {
  const store = sessionStore();
  if (!store || !accountId) return;
  try { await store.remove(sendDraftKey(accountId)); } catch { /* */ }
}
