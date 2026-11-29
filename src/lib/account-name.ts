/** Graphene account-name rules (chain/protocol/account.cpp is_valid_name) + bitshares-ui "cheap name" rule. */
export function accountNameError(name: string): string | null {
  if (name.length < 3) return 'too_short';
  if (name.length > 63) return 'too_long';
  for (const label of name.split('.')) {
    if (!label.length) return 'bad_dot';
    if (!/^[a-z]/.test(label)) return 'start_letter';
    if (!/[a-z0-9]$/.test(label)) return 'end_alnum';
    if (!/^[a-z0-9-]+$/.test(label)) return 'bad_chars';
  }
  return null;
}
/** Names without a digit, '-', '.' and with a vowel are "premium" (expensive); public faucets only register cheap names. */
export function isCheapName(name: string): boolean {
  return /[0-9\-.]/.test(name) || !/[aeiouy]/.test(name);
}
export const NAME_ERRORS: Record<string, [string, string]> = {
  too_short: ['至少 3 个字符', 'At least 3 characters'],
  too_long: ['最多 63 个字符', 'At most 63 characters'],
  bad_dot: ['不能有连续的点或以点开头/结尾', 'No empty segments around "."'],
  start_letter: ['必须以小写字母开头', 'Must start with a lowercase letter'],
  end_alnum: ['必须以字母或数字结尾', 'Must end with a letter or digit'],
  bad_chars: ['只能包含小写字母、数字和连字符 -', 'Only a-z, 0-9 and "-"'],
};
