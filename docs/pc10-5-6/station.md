# PC10.5 lane `station`: PT2C.1, A1.1–A1.2, A2.1–A2.3 evidence

Lane branch `lane/station-20261201`, built on `integration/pc10-5-6-20261201`
(started at `945363059`). Parent briefs: [PT2C](../pc10-tickets/56c-pt2c.md) (#134),
[A1](../pc10-tickets/20-a1.md) (#95), [A2](../pc10-tickets/21-a2.md) (#96).
Lane `station-recovery` owns PT2C.2–PT2C.4 in parallel.

## Starting point

On the integration branch:

- The Station attack lifecycle already existed. A jump to the chart's P
  coordinate schedules one immediate, group-bound arrival source
  (`arrivalPressure.ts`, 1 Battlestation and 20 other-ship damage). The
  facilitator's window, preparation and declaration bind to that source in its
  arrival cycle. The finalizer restages surviving Wolf ships as a same-cycle
  repeat (`pStationSequence`/`pStationRepeat`) and stops when none survive.
- The proof tooling (`scripts/pc10-combat-choice-readiness.mjs`,
  `scripts/pc10-two-browser-gameplay.mjs`) was the preserved candidate's
  version from before its authenticated-read repair chain (`ea378c944` ..
  `0fd09f51`). Neither of its tests existed on main.
- Nothing recorded a liberation, accepted a Reactor contribution or ended the
  game on Station activation. A stopped sequence left its arrival source live.

Rule source: the `den-of-wolves-new-eden` skill, P — Ancient Space Station.
Surviving Wolves attack again immediately until all are destroyed. Liberation
needs every Wolf force defeated. Powering it needs cannibalised Reactor
consoles worth at least 18, after which it becomes "New Eden Station".

## PT2C.1 #229

**Status: met for the source and consumer boundary.** No native Station
allocation was run (see limits).

What was built: the preserved candidate's authenticated-read repair, brought
onto the integration tip as four test-first pairs. The three proof scripts now
match `c8591ac7` byte for byte (`git diff c8591ac7 HEAD --` on
`scripts/pc10-combat-choice-readiness.mjs`, `scripts/pc10-two-browser-gameplay.mjs`
and `scripts/pc10-combat-single-document-browser.mjs` is empty). The installed
public `firebase/firestore/lite` adapter is unchanged.

| Pair | Test commit (observed RED) | Fix commit | Candidate source |
|---|---|---|---|
| Closed-boarding strong, bounded reinspection | `dbb7e4cee`: 30 of 36 failed, for example `getDocFromServer` used (1 !== 0), "Use the transaction batch read", "must finish or reject within its original deadline" | `fb200710a` | `ea378c944`, `f04b2f3cf`, `8fcf0c9f4` |
| Newer Station source during readiness | `fbb7a1a7d`: "Normal current actor source revision is required. 5 !== 4" | `f727cbb83` | `49936be63` |
| Single-document read without a verify commit | `4cc59b44f`: postread movement failed with `failed-precondition` ("Authenticated browser Firestore read failed.") | `e5f8875c3` | `1dd13b141` |
| Original authority context with the reinspection | `dd9e36c4d`: `expectedAuthorityAtRead` was undefined | `ec5955f45` | `0fd09f51` |

Test adaptation, recorded per the test rules:
- `scripts/test-pc10-combat-single-server-reinspection.mjs` is the candidate
  suite without its four Base original-GM wrapper tests. Those compile
  `pc10-base-combat-deduction-ui-proof.mjs` and import
  `pc10-base-combat-deduction-contracts.mjs`, which exist only on the candidate
  and belong to the Base family (PT2A).
- `scripts/test-pc10-combat-choice-readiness.mjs` is a main-native subset: the
  candidate's helpers, its baseline delayed-paint test and the three
  newer-source tests. The rest of the candidate file needs candidate-only
  `pc10-live-wolf-attack-ui-proof.mjs` and its dependency tree.

Commands (all passing at the lane head):
- `node --experimental-vm-modules --test scripts/test-pc10-combat-single-server-reinspection.mjs`: 38 passed.
- `node --test scripts/test-pc10-combat-choice-readiness.mjs`: 4 passed.
- `npm run test:proof-preflight`: passed. `npm run test:pc10-base-proofs`: 19 passed.

Current-cycle eligibility and closed boarding were rechecked with the existing
callable suites: `wolfAttackWindowCallable`, `wolfAttackPreparationCallable` and
`wolfAttackDeclarationCallable` all pass. The window read offers a P source only
in its arrival cycle.

Limits: these are Node fixture checks of the real proof modules. No browser
App/Auth/App Check run, emulator allocation or Station attempt was made. The
cancelled attempt 7 earns nothing, and a later Station run needs a fresh plan.
Neither new test file is wired into an npm entry point yet; PT2 owns that.

## A1.1 #230

**Status: partly met.** The accepted mechanics are retained. Native arrival
proof is still missing.

No source change was needed. A paid arrival schedules exactly one group-bound
P source. A second operational arrival is not duplicated. The source is
offered, selected and declared only in its arrival cycle with the printed
composition. The private threat stays on GM-only documents. This is retained
evidence in `arrivalPressure.test.ts`, `jumpCallable.test.ts`,
`wolfAttackWindowCallable.test.ts`, `wolfAttackPreparationCallable.test.ts` and
`wolfAttackDeclarationCallable.test.ts`, all passing at the lane head.

One gap in "starts the attack once" was real: after a sequence stopped, its
arrival source stayed operational and could be selected again in the same
cycle. A2.1 closes it (the source is cleared on liberation) rather than adding
a second guard here.

Unresolved: the preserved paid-arrival and declaration prefixes are candidate
native evidence. No new native or emulator arrival was run in this lane.

## A1.2 #231

**Status: met for the callable boundary.** No native proof.

Retained: survivors are restaged from the immutable finalization roster as the
next same-cycle attack, which persists through retry and replay. See
`wolfAttackRangeCallable.test.ts` ("automatically opens and restages…") and
`wolfAttackDeclarationCallable.test.ts` ("declares a fourth same-cycle P Station
attack…").

Gap repaired: between a finalized Station attack and its restaged repeat, the
attack reads `resolved`. `advanceTurn`'s movement hold therefore let the cycle
advance, which stranded the repeat outside its arrival cycle forever.
- `e98e85e35`: test, RED. `advanceTurn` resolved to `currentTurn: 2`. The test
  fixture's `FieldValue` mock gained `delete()`, so the ordinary advance in the
  stopped control can complete. No existing assertion changed.
- `b7b2e6b5d`: fix. `wolfPStationRepeatPending` (in
  `wolfAttackDeclaration.ts`). `advanceTurn` reads the current attack and
  refuses with `invalid-phase` while `pStationRepeat.status === 'repeat'`. The
  movement hold and every other action are unchanged.

Command: `npx vitest run --project functions` on the five `advanceTurn`
suites: 473 passed.

Two tests in `wolfAttackDeclarationCallable.test.ts` fail only when run from
inside `functions/` (`npx vitest` there). They also fail there on the
untouched base. The repository command (`--project functions` from the root)
passes them.

## A2.1 #232

**Status: met for the callable/finalizer boundary.**

- `465a72e77`: test, RED. The finalizer of a sequence with no surviving Wolf
  ships wrote no liberation, and its arrival source stayed operational. The
  survivor-restage test also asserts that no liberation is written.
- `a8471416a`: fix. New `functions/src/ancientStation.ts` (pure). The stopping
  finalizer writes server-only `sessions/{id}/serverState/ancientStation`
  (chart, coordinate, liberating group, sequence, source attack and transition,
  cycle, time) in the same transaction. It clears the operational P entry
  (`status: 'cleared'`, `endedBy: 'allWolfForcesDestroyed'`, new parser value)
  and the arrival schedule (`status: 'cleared'`). A Station already liberated is
  left unchanged, and rerunning the lifecycle writes nothing. Malformed Station
  authority keeps the lifecycle pending.
- `0e5ddb748`: test, RED. A return jump to the cleared coordinate scheduled a
  new immediate attack.
- `04ef79982`: fix. A cleared Station entry suppresses re-arming for that group.

Missions at the Station unblock through the existing
`wolfArrivalPressureBlocksMissions`, which only counts operational entries.

Commands: `wolfAttackRangeCallable`, `arrivalPressure` and `jumpCallable`
suites pass. Functions `tsc --noEmit` is clean.

Assumptions (fail-closed):
- Liberation is visible only on server state and through the A2.2 crew view.
  No member-wide event or session-root field announces it. The Station's
  location is chart information.
- Liberation belongs to the fleet group whose sequence destroyed the last Wolf.

## A2.2 #233

**Status: met for the callable and mounted-control boundary.** Rendered,
responsive and native proof are missing.

- `5359bbd28`: test, RED. `contributeAncientStationReactor` did not exist.
- `13d74b9c8`: a test-only correction of my own new test, made before any code.
  Reusing the request id for AEGIS is refused by the pre-receipt crew check
  (`permission-denied`), not by the receipt comparison. It was over-specified.
- `e7381514c`: `contributeAncientStationReactor`
  (`functions/src/ancientStationReactorCallable.ts`, admission row in
  `actionAdmission.ts`). The actor must be an unreplaced, non-escaping, current
  core-console crew member of the named ship. The ship and the caller must be in
  the liberating group, and the ship at the Station and not destroyed. Each
  Reactor is committed once. Capacity is derived on the server: printed Reactor,
  +1 with the Reactor upgrade, less the printed damage penalty, so a damaged
  Icebreaker gives 1. A client-supplied capacity is refused. The shared command
  receipt (create-only) replays the exact committed result after a lost
  acknowledgement. A changed or foreign reuse is refused, as is a stale Station
  revision. The Wolf-attack hold applies.
- `1766ac164`, then `0d089e16e`: `getAncientStationReactorView`, a private read.
  Only that crew sees the Station charge, the required 18 and their own ship's
  Reactor. Everyone else, including the GM, and everyone before liberation,
  reads one identical `unavailable` view.
- `4ede9f29d`, then `2f6c9bc4a`: `AncientStationReactorPanel` with
  `src/lib/ancientStationReactorService.ts`. It shows the charge and the
  Cannibalise control. After an unknown outcome it offers "Retry the same
  Reactor commitment" with the same request id. It renders nothing when the
  view is unavailable.
- `64ee96393`, then `2e88ec296`: mounted on the crew ship console for a
  non-observer in active gameplay.
- `d25018c1e`, after merging lane `station-recovery`: a test
  (RED: a fresh client after an unknown outcome minted `reactor-request-2`),
  then `c8341e111`, which opts the action into `survivesReload: true`. A
  reloaded console resends the exact request id, and the receipt replays the
  original result.

Commands: `functions/src/ancientStationReactorCallable.test.ts` (7),
`src/components/AncientStationReactorPanel.test.tsx` (6), `src/routes/ShipConsole.test.tsx` (123) and
`actionAdmission.test.ts` pass. `npm run test:copy-consistency` and
`npm run security:threat-model` pass.

Unresolved:
- Rendered inspection at phone, desktop and short-landscape sizes, the ticker
  browser smoke and native or emulator lost-ack/reload proof were not run. The
  panel reuses existing `console-workspace__section`/`cic-action-button`
  classes and adds no CSS or fonts.
- A cannibalised ship is recorded only on the Station. Its other actions are
  not closed before activation; see follow-ups.

## A2.3 #234

**Status: met for the callable boundary.** Native ending proof is missing.

- `564b2eb21`: test, RED. The contribution reaching 19 returned
  `activated: false` and left the session active. The below-18 guard already
  passed.
- `af76b477b`: fix. The contribution whose committed charge reaches 18 records
  `activation` on the Station once. In the same transaction it sets session
  `phase: 'success'` and
  `gameOutcome { type: 'game-outcome', result: 'success', cause: 'candidate-complete', candidateCode: 'P', groupId, cycle, occurredAt, requestId, actorUid }`.
  That is the shape lane `station-recovery`'s member reader projects (it strips
  group, request and actor). It writes the ordinary terminal `survivorOutcome`
  through the same helper as every other ending, and clears the turn phase,
  turn state and pending announcements. A replay returns the identical
  activation, and later contributions are refused.

Candidate-specific display: `station-recovery` (PT2C.3) renders "Candidate P
completed in Cycle N". A follow-up asks for the player-facing name, New Eden
Station.

## Shared resources and validation

- Emulator row: none claimed, and none was started.
- Final validation after merging integration `8cc5bc060` (which includes lane
  `station-recovery`): `npm run test:functions` (typecheck plus 300 files,
  5613 tests) passed. The unit project passed 4198 of 4199. The one failure was
  `playerCopyContract.test.ts`, which timed out at 5 s under load and passes
  alone (2/2); `npm run test:copy-consistency` also passes. Focused UI suites
  (ShipConsole, Reactor panel, EndgameDialog: 133) passed after the merge.
  `npm run lint` has 0 errors and none of its warnings are in lane files.
  `npm run build`, `npm run build --prefix functions`,
  `node scripts/check-bundle-size.mjs`, `npm run security:threat-model`,
  `npm run coordination:docs`, `npm run test:proof-preflight`,
  `npm run test:pc10-base-proofs`, the `repositoryGuidance` test and
  `git diff --check` all pass.
- `npm run test:ticker:browser` passed. It ran on the lane tree with the
  Reactor panel mounted, before the final merge, which brought in only lane
  `station-recovery` and tracker changes.
- Not run: `npm run test:rules` (no rules change), the typography browser gate
  (no style or font change), and any rendered phone, desktop or short-landscape
  inspection of the Reactor panel in a live session.
