/** Roles that can be written into the main vault without the wallet password. */
export type ImportKeyRole = 'owner' | 'active' | 'memo';

export const OWNER_ONLY_NEEDS_WALLET_PASSWORD = '仅匹配到 owner 私钥时必须填写钱包密码';
export const NO_WRITABLE_IMPORT_KEYS = '没有可保存的私钥,已拒绝导入';

/**
 * Non-watch imports must persist at least one private key.
 * Owner keys are stored only when the wallet password is provided; active/memo keys do not need it.
 * An owner-only match with an empty wallet password would otherwise create a watchOnly:false account with no keys.
 */
export function assertWritableImportKeys(
  keys: { role: ImportKeyRole }[],
  watchOnly: boolean,
  walletPassword?: string,
): void {
  if (watchOnly) return;
  const hasMain = keys.some((k) => k.role === 'active' || k.role === 'memo');
  if (hasMain) return;
  const hasOwner = keys.some((k) => k.role === 'owner');
  if (hasOwner && walletPassword) return;
  if (hasOwner) throw new Error(OWNER_ONLY_NEEDS_WALLET_PASSWORD);
  throw new Error(NO_WRITABLE_IMPORT_KEYS);
}
