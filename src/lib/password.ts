/** Minimum length for a newly created or changed wallet password. Unlocking an existing vault is not gated by this. */
export const MIN_NEW_PASSWORD_LENGTH = 10;

/** Rough password strength (0..4) for the onboarding meter. Not a security guarantee. */
export function passwordStrength(pw: string): { score: 0 | 1 | 2 | 3 | 4; label: string; tips: string[] } {
  const tips: string[] = [];
  if (pw.length < MIN_NEW_PASSWORD_LENGTH) tips.push(`至少 ${MIN_NEW_PASSWORD_LENGTH} 位`);
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  let s = 0;
  if (pw.length >= MIN_NEW_PASSWORD_LENGTH) s++;
  if (pw.length >= 12) s++;
  if (pw.length >= 16) s++;
  if (classes >= 3) s++;
  if (classes <= 1 && pw.length < 16) s = Math.min(s, 1);
  if (/^(.)\1+$/.test(pw) || /^(?:0123|1234|2345|3456|4567|5678|6789|abcd|qwer|asdf|pass|password|bitshares)/i.test(pw)) {
    s = Math.min(s, 1);
    tips.push('避免重复字符、连续字符或常见单词');
  }
  if (pw.length >= MIN_NEW_PASSWORD_LENGTH && pw.length < 12) tips.push('建议 12 位以上');
  if (classes < 3) tips.push('混合大小写字母、数字和符号');
  if (pw.length < MIN_NEW_PASSWORD_LENGTH) s = 0;
  const score = Math.max(0, Math.min(4, s)) as 0 | 1 | 2 | 3 | 4;
  return { score, label: ['太短', '弱', '中', '强', '很强'][score]!, tips };
}
