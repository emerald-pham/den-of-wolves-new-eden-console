/**
 * Whether the server answered this browser, for the app's resume retry
 * (#666 bounded-resume re-check BF1). A presence heartbeat reports an answer
 * (an acceptance or any refusal, "Reconnect to the session first." included)
 * or a failure that carried none; a denied session listener reports an answer.
 * The retry uses the first answer after the server could not be reached to
 * start one resume without waiting out its backed-off pace.
 */
type ReachabilityListener = (answered: boolean) => void;

const listeners = new Set<ReachabilityListener>();

export function reportServerReachability(answered: boolean): void {
  for (const listener of [...listeners]) listener(answered);
}

export function onServerReachability(listener: ReachabilityListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
