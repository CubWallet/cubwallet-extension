/** Count serial RPC rounds: a new round starts when a request begins with none in flight. */
export function createRpcRoundCounter() {
  let inflight = 0;
  let rounds = 0;
  let total = 0;
  return {
    async track<T>(fn: () => Promise<T>): Promise<T> {
      if (inflight === 0) rounds += 1;
      inflight += 1;
      total += 1;
      try {
        return await fn();
      } finally {
        inflight -= 1;
      }
    },
    get rounds() { return rounds; },
    get total() { return total; },
    get inflight() { return inflight; },
  };
}

export type RpcRoundCounter = ReturnType<typeof createRpcRoundCounter>;
