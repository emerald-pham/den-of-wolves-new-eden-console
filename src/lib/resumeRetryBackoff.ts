/** The ordinary pace of the app's retry for an outstanding resume (#461). */
export const OUTSTANDING_RESUME_RETRY_MS = 6_000;

const FIRST_UNANSWERED_RETRY_MS = 16_000;
const MAX_UNANSWERED_RETRY_MS = 64_000;

/**
 * How long after the start of the last resume attempt the app waits before the
 * next one, given how many resumes went unanswered since the last accepted one
 * (#666 bounded-resume review S1). An unanswered resume may still be queued on
 * the shared session document, so each one doubles the pace from 16 s up to a
 * 64 s cap, spread by a quarter either way (`random` in [0, 1)) so a table that
 * came back at once does not retry in step. Before any resume went unanswered
 * the ordinary 6 s pace applies.
 */
export function outstandingResumeRetryDelayMs(unansweredStreak: number, random: number): number {
  if (unansweredStreak < 1) return OUTSTANDING_RESUME_RETRY_MS;
  const pace = FIRST_UNANSWERED_RETRY_MS * 2 ** Math.min(unansweredStreak - 1, 2);
  return Math.min(MAX_UNANSWERED_RETRY_MS, Math.round(pace * (0.75 + 0.5 * random)));
}
