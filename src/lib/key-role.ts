export type KeyRoleName = 'owner' | 'active' | 'memo' | string;

/** User-facing labels for key roles. Internal role ids stay unchanged. */
export function keyRoleLabel(role: KeyRoleName, lang: 'zh' | 'en' = 'zh'): string {
  if (role === 'owner') return lang === 'en' ? 'Owner authority' : '所有者权限';
  if (role === 'active') return lang === 'en' ? 'Active authority' : '日常权限';
  if (role === 'memo') return lang === 'en' ? 'Memo key' : '备注密钥';
  return role;
}
