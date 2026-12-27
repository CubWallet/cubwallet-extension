/** Remaining cooldown seconds from the wallet password limiter message (zh or en). */
export function parsePasswordCooldownSeconds(message: string | null | undefined): number | null {
  if (!message) return null;
  const zh = /请\s*(\d+)\s*秒后再试/.exec(message);
  if (zh) {
    const n = Number(zh[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  const en = /try again in (\d+) seconds?/i.exec(message);
  if (en) {
    const n = Number(en[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

export function passwordCooldownLabel(seconds: number, lang: 'zh' | 'en'): string {
  const n = Math.max(0, Math.floor(seconds));
  return lang === 'en'
    ? `Too many password attempts; try again in ${n} seconds`
    : `密码尝试过于频繁,请 ${n} 秒后再试`;
}
