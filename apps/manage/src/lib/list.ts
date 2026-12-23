export const PAGE_SIZE = 8;

export function matchesQuery(query: string, ...parts: Array<string | number | undefined | null>): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return parts.some((p) => String(p ?? '').toLowerCase().includes(q));
}

export function pageCount(total: number, size = PAGE_SIZE): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / size));
}

export function pageSlice<T>(rows: T[], page: number, size = PAGE_SIZE): T[] {
  const pages = pageCount(rows.length, size);
  const safe = Math.min(Math.max(0, page), pages - 1);
  return rows.slice(safe * size, safe * size + size);
}

export function clampPage(page: number, total: number, size = PAGE_SIZE): number {
  return Math.min(Math.max(0, page), pageCount(total, size) - 1);
}
