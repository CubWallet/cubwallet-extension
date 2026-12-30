/** Right-axis gutter wide enough for the longest formatted chart price label. */
export function chartAxisPad(labels: readonly string[], compact = false): number {
  const fontPx = compact ? 10 : 11;
  const minPad = compact ? 54 : 64;
  const longest = labels.reduce((n, s) => Math.max(n, s && s !== '—' ? s.length : 0), 4);
  return Math.max(minPad, Math.ceil(longest * fontPx * 0.64) + 16);
}
