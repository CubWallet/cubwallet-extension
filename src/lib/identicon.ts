/**
 * BitSharesScan account identicon (https://bitsharescan.deed.page account page).
 * Custom 5×5 grid: djb2-style hash of the account name, not jdenticon.
 * Source: xiao93/bitsharescan `Identicon` in src/pages/Account.tsx.
 */
export function identiconHash(name: string): number {
  let hash = 0;
  for (const char of name) hash = (hash * 33 + char.charCodeAt(0)) >>> 0;
  return hash;
}

export function identiconColor(name: string): string {
  return `hsl(${identiconHash(name) % 360} 58% 42%)`;
}

/** 25 cells, row-major; true = lit (white/90), false = dim (black/10).
 * Uses JS arithmetic `>>` (int32). Names whose hash has bit 31 set (e.g. starfish) depend on this. */
export function identiconCells(name: string): boolean[] {
  const hash = identiconHash(name);
  return Array.from({ length: 25 }, (_, index) => ((hash >> (index % 24)) ^ index) % 3 !== 0);
}
