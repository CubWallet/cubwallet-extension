import { parseAssetDescription } from '../../../../src/lib/asset-info';

/** Readable description text. JSON descriptions prefer the main field. */
export function readableDescription(raw: string): string {
  const parsed = parseAssetDescription(raw);
  if (parsed.raw.trim().startsWith('{')) return parsed.main;
  return parsed.main || raw;
}

/**
 * Keep the original on-chain description when the user did not edit the readable text.
 * If the original is JSON and the user changed the text, update only main.
 */
export function descriptionForSubmit(original: string, edited: string, loadedReadable: string): string {
  if (edited === loadedReadable) return original;
  const trimmed = original.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return JSON.stringify({ ...(parsed as Record<string, unknown>), main: edited });
      }
    } catch { /* plain text fallback */ }
  }
  return edited;
}
