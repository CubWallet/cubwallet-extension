/**
 * When the import field looks like several words but is not a 12-word backup phrase,
 * return the current word count so the UI can hint. Otherwise null.
 */
export function backupPhraseWordHint(secret: string): number | null {
  if (!/\s/.test(secret)) return null;
  const words = secret.trim().split(/\s+/).filter(Boolean);
  if (words.length === 12) return null;
  return words.length;
}
