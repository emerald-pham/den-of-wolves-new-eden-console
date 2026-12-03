# PC10.7 + PC10.8 lane `craft`

Lane branch `lane/craft-20261201`, worktree `../dow-worktrees/lane-craft`, cut
from `integration/pc10-7-8-20261201` at `90294d47d`; the integration tip
`309d8d27e` was merged at `2a77f62f7`. Emulator row 1 (Auth 9109, Functions
5011, Firestore 8090, Vite 5174). Tickets #611, #610, #606, #608, all follow-ups
from the PC10.5 + PC10.6 batch.

Every functional change has its failing test committed before the code, in a
separate commit, and red was observed for each. Seams tested were the existing
focused boundaries: the callable fixtures (`shipDamageCallable`,
`maintenanceCallable`, `jumpCallable`, `wolfBoardingCallable`,
`wolfCommandAndControlCallable`, `candidatePathsCallable`), the task handler
fixture (`airspaceClosureTaskHandlers`), the GM state parser
(`subscribeGmWolfAttackState`), the rendered `GmConsole`, a `node --test` seam
for the new proof teardown helper, and native emulator runs.

## #611 Every ship destruction path handles unheld craft and shows the facilitator any blocker

**Status: met** (callable/trigger seams, rendered GM console, native facilitator destruction).

Built:
- `retainedShuttleTransitionForDestruction` (functions/src/index.ts) now applies the #596 rule on every path: a craft with no custody, or whose holder has left the session, parks without custody on the nearest living legal host; a craft held by a rostered player leaves with that holder even when its printed owner has left (orphaned craft). A custody record naming a uid with no player record, or the wrong printed owner, still fails closed, now with a refusal naming the craft and the fix (owner reclaims it in Shuttle control).
- Facilitator `addShipDamage` and the maintenance riot read the destroyed ship's fleet group; jump damage parks only on a living ship in the destination system (coordinates after the jump). Each path appends `departed`/`docked` visit-log entries and lists `unheldCraftAtDestroyedHosts` on the `ship-destroyed` damage-draw record. The riot's undo entry marks `shuttleVisitLog` immutable with the other custody fields.
- Holds: `recordWolfAttackHold` writes `resolutionBlocker { revision, turn, step, message, remedy }` once per revision (no trigger loop) when the targeting launch gates throw (for example a malformed Dione maintenance record; remedy: correct it or use Attack progress recovery) and when boarding finalization cannot preserve a destroyed ship's craft (remedy: fix custody in Shuttle control). The GM state parser carries the hold and the Wolf attack preparation panel shows it (`section aria-label="Wolf attack hold"`, existing `gm-event-alert--critical` style) while it is the current revision.

**Current behaviour (updated by #630 and #624, batch C, 2026-12-03).** The
lines above record what this lane built; these supersede them where they differ.

- Where craft went is recorded only where the facilitator can read it: the
  `unheldCraftAtDestroyedHosts { parked, lost }` record in the GM-only
  `shuttleControlAudit` collection (no longer on the member-readable damage
  draw), and `lostShuttles` on the GM-only session document. Players see
  only the craft's new dock.
- An unheld craft with no living legal host is no longer left stranded at the
  wreck (A2 above): it is lost with the ship, removed from the dockings and
  from custody, and recorded in `lostShuttles` (assumption 630-A1). It never
  blocks the next Team Phase.
- The remedy for a custody record that fails closed is the facilitator's, in
  Shuttle control. Hand off control gives the craft to a connected player in
  its printed owner's fleet group. If nobody holds the printed owner's role,
  Reclaim control leaves the craft with no holder, as such a craft starts.
  During a Wolf attack hold either action changes custody only, the craft
  stays docked where it is, and the recipient needs no ship it could dock at.
  The refusal and the hold name whichever action applies.
- The boarding hold now clears on the Shuttle control fix itself, and a
  malformed craft record or a wrong printed owner stops boarding with a
  visible hold instead of silently (the Limits line below no longer applies).

Commits: `2bfc7310d` (RED: addShipDamage x4, riot, jump), `70e5264e4`; `fa0cbc9c5` (RED: targeting hold, boarding hold, parser, GM render), `25d59e52f`; `ccccf643a` test-only fixture repair (destruction-escape fixture now answers the fleet-group collection read with a query snapshot, as production does; no assertion changed); native script `bec12c054`.

RED observed: every new #611 case refused with "The authoritative shuttle custody state cannot preserve craft during destruction." or held silently; the parser dropped `resolutionBlocker`; the GM console showed no hold.

Checks: `npm run test:functions` (305 files, 5890 tests; the one failure, the fixture shape above, repaired in `ccccf643a`); focused suites shipDamage/maintenance/jump/wolfBoarding/wolfCommandAndControl 101+449 pass; unit project 420 files, 4400 tests pass; GmConsole/firestore suites pass.

Native (row 1, `scripts/test-pc10-7-craft.emulator.mjs`, run craft-r1 at `2a77f62f7`, Node 22.12.0, worktree dirty only in the unrelated Station script): 18-player HTTP session with no Press Officer; nine ordinary `addShipDamage` draws destroyed Dione; the Press shuttle parked on AEGIS with no custody; visit log `docked dione, departed dione, docked aegis`; the damage-draw record lists the parking. Passed first attempt. No browser.

Rendered check of the hold notice (compiled app stylesheets, Chrome, reduced motion) at 360x740, 1440x900, 740x360: no horizontal overflow, text wraps, 11.5 px mono uppercase (the existing critical-alert pattern). It is not an in-app GM render; the RTL test proves the consumer.

Assumptions:
- PC10.7-611-A1: a custody record naming a uid with no player record is corruption, not a departure, and fails closed on every path (Wolf finalization now records a hold instead of parking it, which #596 did). A holder who left (kicked) is unheld; an owner who left leaves the craft with its rostered holder.
- PC10.7-611-A2: an unheld craft destroyed by jump damage travelled with the jumping ship, so it parks only on a living ship now in the destination system; otherwise it stays at the wreck and is listed stranded.

Limits: a boarding hold clears on the next lifecycle trigger (an attack write or a relevant player change), not directly on the Shuttle control fix.

## #610 A reconnected Executive Officer always sees the locked hit slots, and proof teardown is bounded

**Status: partly met.** Teardown: met. 10 consecutive attack-reconnect runs: met (10/10 on `209e8686b`). Missing hit slots: the failure was not reproduced locally in 16 runs; a fix for the most likely mechanism is test-first.

Diagnosis: the attack-reconnect proof now records every EO `getWolfRangeActionChoice` reply and dumps the panel if legends are missing (`76f3d253d`). In all 16 local runs every server reply for the locked revision carried the hit slot. A missing legend list with the locked notice already seen means the panel disappeared afterwards (run accept-r4 showed this transiently: one empty read 1.9 s after the heal, then recovery). The panel hangs off `subscribeWolfAttackMemberView`; Firestore ends a listener whose read is denied (the audience rule requires `players/{uid}.connected == true`, which a returning member restores during resume) and the view never reopened, so the panel stayed empty until the next attack revision.

Built: `subscribeWolfAttackMemberView` reopens an ended listener while still subscribed (1 s doubling to 30 s) and shows the reopened listener's server snapshot even at the same revision (RED `a8eb26297`, fix `2b5181b7f`). Teardown: `scripts/proof-teardown.mjs` (`boundedTeardown`, `stopProcessGroup`: SIGTERM then SIGKILL of the Vite group); station-loss and attack-reconnect after() hooks use it and write `teardown.json`.

Commits: `76f3d253d` tooling; `0b2b7d9db` (RED, node --test: a never-settling step hung the old sequential teardown; a SIGTERM-ignoring child stayed alive), `ce4ef1fe0`; `a8eb26297` (RED: the ended listener was never reopened), `2b5181b7f`.

Native: attack-reconnect 10/10 consecutive on `209e8686b` (row 1, clean tree, Node 22.12.0, installed Chrome 158 headless, EO and Wing Commander as real browser members, GM and 16 crew as HTTP actors; runs 100-183 s; every teardown step `ok`, Vite stopped in 21-513 ms). Plus 5/5 valid diagnostic runs earlier (one diag run failed to build mid-edit, not counted). The member-view fix (`2b5181b7f`) landed after that series; it was not re-run natively.
Station-loss on `2b5181b7f`: series in progress at handback: accept r1 exit=1 secs=169 viteListeners=0 2b5181b7f. Every completed run stopped its Vite (0 listeners) with every teardown step ok; r1 failed product subtest L1.4 ("the deliberate reselect is answered" timed out), not teardown.

## #606 An edition change reaches open panels, and boarding after a Ring repair is proven natively

**Status: met.**

- `selectEdition` (functions/src/candidatePathsCallable.ts) writes the session header `updatedAt` in the same transaction when the edition changes; an unchanged edition and an exact replay write nothing. Commits `84696d5d0` (RED: header stayed `before-edition`), `5e9047e51`.
- Native (craft-r1, as above): Ring repair through ordinary `executeCandidateAction` (Scientist materials and research, Engineer commits the Black Sheep) during cycle 1 Coordination via a new optional driver hook; the Black Sheep has no dock and a `candidateCraftReservations` record; the full driver attack reached boarding (commander special choice, AEGIS and Icebreaker defences, two AEGIS rerolls) and resolved with no hold. First attempt. Prepared inputs: Endeavour research at four crosses (Admin write, as V1), the GM's ordinary movement and materials counter.

## #608 Early Cloud Task deliveries retry quietly, and Station fighter launches are proven natively

**Status: met.**

- `parkShuttlesAtAirspaceClosure`: a delivery up to 30 s early waits for the deadline in the same invocation and parks; an earlier one throws `HttpsError('unavailable')` (retryable, not logged as an unhandled error). Commits `49a08543f` (RED), `960bab536`. Native: the two diag runs built before the fix logged 2 "Unhandled error ... wake time" each; every later run on this row (4 attack, 10 attack, craft, Station) logged none. Earliness of individual deliveries was not measured.
- Station proof lint-clean (`f6780ba0b`); launches added (`5cde66e76`, `482bb3ac7`, fixes through `209e8686b`, including a proof-assertion repair: a repeat with no carried-damage record is read as undamaged on both sides).
- Native Station run r4 (row 1, `209e8686b`, Node 22.12.0, Chrome 158, 11-player printed roster, Shepherd Scientist and Admiral as browsers, 172 calls, no page errors or heartbeat failures, 12.9 min): Refinery 124 charged its Fighter Bay; Fighter Wing Alpha launched in attack 1 and flew Medium and Short; the P.D.F. Escort Wing launched in all four attacks and flew both ranges each time (10 committed flights, all 200); liberation by combat in attack 4, then the full Station ending as station3. Runs r1-r3 failed on proof-script defects fixed above (ration cost, launched-wing detection, carried-damage comparison). One emulator "Transaction lock timeout" was logged in r4 and did not affect the run.

## Commands run at the end

`npm run lint` (0 errors, 23 existing warnings), `npm run build`, `npm run build --prefix functions`, `git diff --check`, `npm run test:copy-consistency`, `src/repositoryGuidance.test.ts` (44), unit project (4400), `npm run test:functions` (5890 after the fixture repair). Not run: `npm run test:ticker:browser` (no app chrome, joined route, session projection shape or global style changed; the GM panel gains one notice) and `npm run test:rules` (no rules change).
