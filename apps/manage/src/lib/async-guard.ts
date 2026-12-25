/** Scope and generation helpers so a slow chain response cannot overwrite a newer page. */

export function pageScope(accountId: string, network: string): string {
  return `${accountId}:${network}`;
}

export function nextGeneration(current: number): number {
  return current + 1;
}

export function sameAsyncScope(opts: {
  viewedId: string;
  network: string;
  generation: number;
  liveViewedId: string;
  liveNetwork: string;
  liveGeneration: number;
}): boolean {
  return opts.viewedId === opts.liveViewedId
    && opts.network === opts.liveNetwork
    && opts.generation === opts.liveGeneration;
}

export function networkChanged(prev: string, next: string): boolean {
  return prev !== next;
}
