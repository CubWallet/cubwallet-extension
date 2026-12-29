/**
 * Serial queue for vault / ownerVault / phraseVault / seedVault / meta read-modify-write.
 * chrome.storage writes are atomic per key, but two overlapping decrypt-mutate-encrypt
 * cycles can still drop keys: both readers see the same blob, and the later writer wins.
 */
let writeTail: Promise<void> = Promise.resolve();

export function withStorageWriteLock<T>(fn: () => Promise<T> | T): Promise<T> {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const previous = writeTail;
  writeTail = previous.then(() => held, () => held);
  return previous.then(() => fn()).finally(() => {
    release();
  });
}
