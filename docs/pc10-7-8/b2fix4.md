# PC10.7 + PC10.8 lane `b2fix4`

Repairs for the final bounded review of `103c868c4..536a53901` (seven
findings, no blocker). Branch `lane/b2fix4-20261201`, worktree
`../dow-worktrees/lane-b2fix4`, cut from `integration/pc10-7-8-20261201` at
`2301659ae` (the 0.5.90 release metadata). The integration tip was fetched
again before reporting and had not moved. Emulator row 1 (Auth 9109,
Functions 5011, Firestore 8090, Vite 5174): every row was still configured to
a removed worktree, so a coordination entry was begun to retire them (the
documented trigger) and row 1 was then claimed with
`npm run emulators:configure -- auto`.

Every functional change has its failing test committed first, in its own
commit, and the red was seen each time. Seams: `transferShuttleControlCommand`
and the Wolf boarding read and commit callables plus the lifecycle trigger
(`wolfBoardingCallable.test.ts`), `attemptNebulaJump`
(`nebulaJumpCallable.test.ts`), `jumpShip`, `moveShipToLocation` and
`adjudicateFailedJump` (`jumpCallable.test.ts`), the pure
`adjustPursuitForMovement` (`navigationProjection.test.ts`), `addShipDamage`
(`shipDamageCallable.test.ts`) and the maintenance riot
(`maintenanceCallable.test.ts`). No version, changelog or
`scripts/local-ci-handoff.mjs` change; no package script added.

## Finding 1: a handoff that re-docked a craft wrote no visits, wedging boarding

**Status: met.**

Root cause: `transferShuttleControlCommand` moves the craft to the new
holder's ship (`resolveHolderBasedDocking`) but wrote no visit entry, so from
then on the boarding support read
(`wolfBoardingSupport.ts`, `validateSupportVisitHistory`) refused the craft:
"Current boarding support location does not match its visit history". This
hit an ordinary Coordination-phase handoff as well as the b2fix3 remedy
handoff during a custody hold.

Built: when a handoff or reclaim moves the craft to another ship and a visit
history is stored, the same session write appends
`shuttle-control-<requestId>-departed` at the old host and
`shuttle-control-<requestId>-docked` at the new one, as every other move does.
A request whose visit ids are already present without a receipt is refused.
With no stored history the readers still derive it from the current dockings,
so nothing is written then. A handoff that keeps the craft where it is writes
no visits.

Custody hold: the review offered two options. The visit fix makes host
changes safe, and the test proves it: during the hold the facilitator moves
the Pallas from AEGIS (which the held draw destroys) to the Shepherd
Scientist; boarding reads stay readable, and the Press shuttle handoff then
finishes the attack with AEGIS destroyed. So the remedy transfer still moves
the craft to the recipient's ship.

Remedy texts (shared refusal and the Wolf hold remedy) now name exactly whom
the handoff may reach and where the craft goes: "give it to a connected player
in its printed owner's fleet group. It docks at that player's ship." The
transfer requires a connected recipient in the printed owner's fleet group.

Commits: `0ebb375b3` (RED), `802705414` (fix); wording `907355095` (RED,
test-only change below), `c84d9c1e5` (fix).

RED observed: both new tests failed; with the visit assertions removed they
failed with the reviewer's exact refusal ("Current boarding support location
does not match its visit history", from `getWolfBoardingSpecialChoice` in the
hold and from the boarding read after a Coordination handoff).
Green: the hold test's Pallas visits are `docked aegis, departed aegis,
docked shepherd`; the attack resolves. Ordinary Coordination handoff: the
Executive Officer hands the Pallas to the Shepherd Scientist in Coordination;
in Team Phase the boarding view offers the Scientist the Pallas relocation
from Shepherd at control revision 1, and the relocation to Dione commits with
visits `... docked shepherd, departed shepherd, docked dione`.

Test change, with reason: the b2fix3 pin "tells the facilitator to clear a
custody hold with Hand off control" matched the old wording ("its owner or a
connected player in their fleet group"), which the review asked to make
precise. It now pins the new wording; its Hand off and no-reclaim assertions
are unchanged.

## Finding 2: a lost Nebula roll that hit a custody refusal was re-rolled

**Status: met.**

Built: `attemptNebulaJump` computes the destroyed-host craft route
(`retainedShuttleTransitionForDestruction`) before `die ??=`, on every
attempt. A custody refusal therefore happens before any roll, whatever the die
would be, so it never discards a die or reveals a loss. The route is used only
if the ship is lost.

Behaviour change: a ship whose docked craft has a broken custody record is now
refused before a reaching roll too (before, a reaching ship skipped the check).
The refusal names the craft and the fix.

Commits: `163668fdd` (RED), `2f3c656ee` (fix).

RED observed: with die 2 (lost) the die was rolled and then refused
(`randomInt` called once); with die 5 (reached) the jump committed. Green:
both refuse with "Pallas custody record does not match", no die is rolled and
nothing is written.

## Finding 3: a mid-cycle rise to 10 ended the game when the other ships had jumped

**Status: met.**

Rules reading (the `den-of-wolves-new-eden` skill, core rules, Faster-than-light
jumps and Emergency jump; facilitation, Emergency jump): an ordinary jump is
allowed to each ship once a cycle; the emergency jump is allowed to each ship
a single time in the game and needs no fuel or charge, offered when pursuit hits 10 or after a
jump failure. The rules put no per-turn limit on the emergency jump, so an
earlier jump that cycle does not prevent it. Recorded as B2FIX4-A1.

Built: `pursuitEmergencyEligibleVessels` no longer leaves out ships that
jumped this cycle, nor the ship that just moved by an ordinary jump, a failed
jump adjudication or a facilitator move. It still leaves out the ship whose
own emergency jump this movement was (the session read predates that write),
ships that spent theirs, destroyed, closed and mutinous ships.
`resolveEmergencyJump` no longer refuses a ship that jumped this cycle; the
ordinary jump keeps its once-per-cycle refusal.

Commits: `de58df6b3` (RED, including the test change below), `827ab8e25`
(test-only correction: the reply carries the public window, which has no group
ids; still red), `967042bcd` (fix).

RED observed: with every other ship of the group already jumped this cycle, the
AEGIS's jump back to 0000 (pursuit 9 to 10) returned a pursuit-limit
`gameOutcome`; with only the AEGIS's emergency jump left, the same. The
offered emergency jump was refused "already jumped this cycle". Green: both
movements open the facilitator's decision; the offered emergency jump commits.

Test change, with reason: "keeps an emergency jump subject to the ship
one-jump-per-cycle guard" pinned the reading this finding overturns. It now
pins the rule ("lets a ship that already jumped this cycle take the offered
pursuit-10 emergency jump"), and a new test keeps the ordinary jump's
once-per-cycle refusal pinned.

`docs/pc10-7-8/pursuit.md` behaviour change 4 is corrected in place (its
claim that a movement rise always opens the window or records the failure as a
cycle rise would).

## Finding 4: the Level 5 Planet was handled asymmetrically

**Status: met.**

Rules reading (skill, core rules Pursuit track; exploration, G): arriving at G
earns no Pursuit Track reduction. So a jump into G withholds a reduction; it
does not freeze the track against a rise.

Built: `adjustPursuitForMovement` applies `Math.max(0, change)` on arrival at
the chart's G, so a retreat into G raises pursuit and a round trip out of a
deeper system through G gains nothing.

Remaining out-and-back behaviour (recorded, unchanged): a jump from a
shallower system into G earns no reduction, and the jump back out is measured
from G's real depth, so 4454 → G → 4454 ends 1 higher than it began. That is
the withheld reduction, the cost of the G jump the rule describes.

Clamp at 0 (decided, unchanged, B2FIX4-A2): the score stays clamped at 0, so a
retreat from a group whose formula value is below 0 rises from 0. The rules
give the track as a calculation and say nothing of values below its start;
storing an unclamped value would change cycle rises, ECM, splits and attack
sizing (shared session state) beyond this finding. Clamping is the
fail-closed reading (a fleet far ahead keeps no hidden buffer). Listed as a
follow-up for an owner decision.

Commits: `6bad5208e` (RED), `ef1d12ccf` (fix).

RED observed: 0853 (depth 5) → G 6964 (depth 4) at pursuit 5 stayed 5
(expected 6); the round trip ended at 4 (expected 5). Guard: 4454 → G still
withholds the reduction (5 stays 5), and the existing G tests pass.

## Finding 5: a facilitator move could raise a group to 10 with no decision

**Status: met.**

Built: `moveShipToLocation` runs `pursuitEmergencyDecisionAfterMovement` as
the jump paths do: it opens the facilitator's window (protected navigation,
GM projection, public session marker, reply), or records the pursuit-limit
failure (phase, outcome, survivor outcome, cleared clocks) when no ship can
take an emergency jump. An open window is carried forward (it was dropped
from the GM projection before); a window whose groups are no longer at 10 is
cleared.

Commits: `cb4b27906` (RED), `9da48a89f` (test-only correction: the reply's
`phase` is its action envelope's, as on the jump path, so the failure is read
from `gameOutcome` and the session; still red), `7b5da8042` (fix).

RED observed: the move to 0000 raised the group to 10 and returned no window
and no outcome. Green: the window is written and returned; with every
emergency jump spent the session commits `phase: 'failure'` with a
pursuit-limit outcome.

## Finding 6: adjudicateFailedJump read the left-play rule before the jump's damage

**Status: met.**

Built: the after-movement decision in `adjudicateFailedJump` reads the session
with the jump's damage and population hit applied (`shipDamage[ship]` and the
survivors from `sessionAfterJumpHit`).

Commits: `68cea2515` (RED), `ca50e0e1d` (fix).

RED observed: a wrong-location adjudication of the AEGIS (its group's only
ship) back to 0000 raised the group to 10 and its damage destroyed the AEGIS;
the reply carried a pursuit-limit `gameOutcome`. Green: no outcome, no window,
AEGIS destroyed, play continues for the other group.

## Finding 7: the shared custody refusal did not name the phase of its remedy

**Status: met.**

Built: `retainedShuttleTransitionForDestruction` takes the remedy timing. Every
path outside a Wolf attack (facilitator damage, riot, jump damage, Nebula
loss) now says "In the Coordination Phase, have the facilitator use Hand off
control in Shuttle control ... Then try again." The Wolf attack finalization
passes `wolf-attack-hold`: the hold admits the facilitator's handoff at once,
so its message has no phase and no "try again" (the remedy says the attack
finishes by itself).

Commits: `bd94d98ba` (RED), `ecbb5bce4` (fix).

RED observed: facilitator damage and the riot refusal lacked the phase. The
Wolf hold guard passed before and after; it keeps the phase off the hold.

## Commands run

- Focused after each fix: the Functions suites above, all green.
- `npm run test:copy-consistency` after each copy change: passed.
- Final, on the tip after the integration fetch (no new commits to merge):
  `npm run test:functions` (typecheck plus vitest): 306 files, 6007 tests
  passed. `npm run lint`: 0 errors (23 existing warnings). `git diff --check`:
  clean. `npm run build` and `npm run build --prefix functions`: passed.
  `npm run coordination:docs`: passed.
- Emulator (row 1, Node 22.12.0): the terminal F1 proof
  `node scripts/test-pc10-3-projection-reconnect.emulator.mjs
  tests/reconnect/terminalLossReconnect.emulator.test.ts`: 3/3 passed, first
  attempt, including the Pursuit 10 terminal authority.
  `npm run test:pc10-6:nebula`: 1/1 passed, first attempt. Both stopped their
  emulators.
- Proof limits: the handoff-then-boarding proof is at the callable seam with
  the mocked Firestore fixture, not a native emulator run; no full game was
  replayed.
- Not run: `npm run test:rules` (rules unchanged), `npm run test:ticker:browser`
  (no app chrome, route, projection shape or style change).

## Assumptions

- B2FIX4-A1: the emergency jump is limited only once per game per ship; an
  ordinary jump earlier the same cycle does not prevent it, and the ship that
  just made an ordinary move may be offered it.
- B2FIX4-A2: pursuit stays clamped at 0 (fail-closed); the unclamped reading
  is an owner decision (follow-up).
- B2FIX4-A3: a handoff writes visits only when a visit history is stored;
  with none, the readers derive one from the current dockings (unchanged
  convention, as the destroyed-host parking does).

## Shared hotspots and deploy surfaces

Changed callables: `transferShuttleControlCommand`, `attemptNebulaJump`,
`jumpShip`, `moveShipToLocation`, `adjudicateFailedJump`, `addShipDamage`,
`runMaintenance` (riot refusal text); trigger `advanceWolfAttackLifecycle`
(hold message text); `advanceTurn` shares the changed emergency eligibility.
Shared session state: `shuttleVisitLog`, pursuit groups and the emergency
window. No rules, threat-model, authorization or client change.

## Pre-existing, filed as a candidate

An unheld craft with no living legal host in its group strands at the lost
ship and blocks the next Team Phase: filed as candidate issue #630.
