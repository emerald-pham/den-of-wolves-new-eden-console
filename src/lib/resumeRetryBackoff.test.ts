// #666 bounded-resume review S1: while resumes go unresolved, the app's paced retry backs off instead of
// starting a new resume every 16 s, because each abandoned call may still be queued on the shared session
// document. The pace doubles from 16 s to a 64 s cap, with jitter so a table that returned at once spreads
// out, and the ordinary 6 s pace applies until an attempt goes unresolved.
import { expect, it } from 'vitest';
import { outstandingResumeRetryDelayMs } from './resumeRetryBackoff';

it('keeps the ordinary 6 s pace before any attempt went unresolved', () => {
  expect(outstandingResumeRetryDelayMs(0, 0.5)).toBe(6_000);
  expect(outstandingResumeRetryDelayMs(0, 0)).toBe(6_000);
});

it('backs off to 16, 32 and then 64 s after consecutive unresolved attempts, capped at 64 s', () => {
  expect([1, 2, 3, 4, 10].map(streak => outstandingResumeRetryDelayMs(streak, 0.5)))
    .toEqual([16_000, 32_000, 64_000, 64_000, 64_000]);
});

it('spreads each step by a quarter either way, never above the 64 s cap', () => {
  expect([1, 2, 3].map(streak => outstandingResumeRetryDelayMs(streak, 0))).toEqual([12_000, 24_000, 48_000]);
  expect([1, 2, 3].map(streak => outstandingResumeRetryDelayMs(streak, 0.999_999)))
    .toEqual([20_000, 40_000, 64_000]);
});
