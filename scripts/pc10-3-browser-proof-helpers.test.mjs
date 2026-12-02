// #622: the Wing Commander (heartbeat-first) station-loss case must leave the
// resume most of the 15 s queued-action window. The app's first presence
// heartbeat after a reload fires 10 s after the page mounts; healing right
// after the reload held the resume for that whole 10 s and left about 5 s,
// which a loaded machine exhausted (PC10.7 sessfix batch 1 run 5).
// Run: node --test scripts/pc10-3-browser-proof-helpers.test.mjs
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { heartbeatFirstHealDelayMs } from './pc10-3-browser-proof-helpers.mjs';

it('heals 4 s before the reloaded page’s first heartbeat tick, so the heartbeat answers soon after the return', () => {
  // Page loaded at t=1000 ms, proof ready to heal at t=1600 ms: the first tick
  // is at t≥11000, so the heal waits until t=7000.
  assert.equal(heartbeatFirstHealDelayMs({ pageLoadedAt: 1_000, now: 1_600 }), 5_400);
});

it('heals at once when the harness is already past that point, never waiting for a later tick', () => {
  assert.equal(heartbeatFirstHealDelayMs({ pageLoadedAt: 1_000, now: 7_500 }), 0);
  assert.equal(heartbeatFirstHealDelayMs({ pageLoadedAt: 1_000, now: 12_000 }), 0);
});
