/**
 * Keeps only the answer to the most recent request: a slow response that arrives after a newer one is stale and must not
 * overwrite it (polling and a manual reload can overlap). `next()` starts a request; `isLatest(id)` says whether it still counts.
 */
export function createSequencer() {
  let last = 0;
  return {
    next: (): number => ++last,
    isLatest: (id: number): boolean => id === last,
  };
}

/** Polling pauses while the tab is hidden and catches up when it is shown again. */
export function shouldPoll(hidden: boolean): boolean {
  return !hidden;
}
