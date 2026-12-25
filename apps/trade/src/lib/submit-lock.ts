/** Synchronous mutex for signing entry points. React state updates are too late to stop a double click. */
export function createSubmitLock() {
  let locked = false;
  return {
    tryAcquire(): boolean {
      if (locked) return false;
      locked = true;
      return true;
    },
    release(): void {
      locked = false;
    },
    get locked(): boolean {
      return locked;
    },
  };
}

export type SubmitLock = ReturnType<typeof createSubmitLock>;
