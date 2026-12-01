# PC10.5 + PC10.6 follow-up review repair lane (srvfix2) evidence

Lane `srvfix2`, branch `lane/srvfix2-20261201`, cut from
`integration/pc10-5-6-20261201` at `3c08442eb`. The integration tip
`17b2f9c2b` (the execution record, docs only) was merged before the final
checks. The bounded follow-up risk review ran at `f4285a5fb`. Its findings 1
to 7 are repaired here, in order. Each functional repair has a test commit
that was observed failing before its fix commit. Test names end in
"(follow-up review N)".

The seams are the deployed callables and the trigger the review names:
`contributeAncientStationReactor`, `addShipDamage`, the Wolf attack lifecycle
trigger (`advanceWolfAttackLifecycle`), `advanceTurn`, `attemptNebulaJump`
and `executeCandidateAction`. On the client the seam is the public
`candidateService` functions (`createCandidateAttempt`,
`executeCandidateAttempt`, `recoverCandidateAttempt`). There was no owner to
confirm seams with, so they follow the review's own pointers, as srvfix did.

## Finding 1: a fully settled fleet ends wherever its last ship settles

**Problem.** `fleetSettlement` ran only for a Ring group outcome and a Nebula
attempt. A Wolf attack, damage, maintenance or a Reactor below 18 could settle
the last ship in play and commit nothing. Pursuit was held for every group and
`closeSession` refuses live play, so the GM could only advance to the turn
limit and got a neutral final-cycle debrief.

**Built.**
- `functions/src/fleetSettlement.ts`:
  - `fleetEnding` adds the candidate code to `fleetSettlement`. A success
    names the route of the fleet's earliest arrival: a Ring crossing is N, a
    Nebula arrival is O. Ties go to the first ship in fleet order.
  - `settledFleetExplanation` builds the debrief explanation from the
    session's own per-ship records. Each group gets its arrivals, its Nebula
    and Reactor steps and every ship it lost. It carries no dice.
- `functions/src/index.ts`, `settledFleetTerminalPatch`: the one shared
  ending.
  - A success commits the explained candidate debrief through
    `commitTerminal`, with the shared survivor ledger.
  - A settled fleet that reached nowhere ends as the ordinary
    `total-fleet-loss` (`phase: 'failure'`). The facilitator freezes it
    through `failure-review`. See assumption 2.
- Where it applies:
  - `fleetEndingTerminalPatch` replaces `totalFleetLossTerminalPatch`. It
    keeps the all-destroyed rule first, then the settled ending. This covers
    jump damage, `addShipDamage` and maintenance.
  - Wolf attack finalization, when the attack is not a total fleet loss.
  - `contributeAncientStationReactor` below 18, through a new injected
    `settledFleetEnding` dependency.
  - `advanceTurn` (the backstop). It runs before the Station repeat, pursuit
    and final-cycle rules and replies `{ phase: 'debrief' }` or
    `{ phase: 'failure', gameOutcome }`. `isTurnAdvanceResult` now also
    accepts a `total-fleet-loss` failure reply.
- The Nebula path no longer throws when its last ship is lost while a ship
  that gave its Reactor is still crewed. Before, `commitTerminal` refused the
  candidate O failure (the survivor ledger had survivors) and the attempt
  could never commit. It now writes the ordinary total fleet loss.

**Commits.** `171a5b185` (RED: the Reactor, damage and Wolf cases stayed
`active`; the advance moved to cycle 2; the Nebula attempt threw "A candidate
terminal result must include its authoritative explanation"), `a4b0bcdf3`.

**Tests added.**
- `ancientStationReactorCallable.test.ts`: a Ring success and a total fleet
  loss below 18.
- `shipDamageCallable.test.ts`: a Nebula success.
- `wolfBoardingCallable.test.ts`: a Nebula success at Wolf finalization.
- `wolfAttackDeclarationCallable.test.ts`: the `advanceTurn` backstop.
- `nebulaJumpCallable.test.ts`: the Reactor-crewed Nebula fleet loss.

**Test fixtures changed (test commit only).**
- `shipDamageCallable.test.ts`: the session double gains
  `mock.sessionFields` (reset to `{}`), so a case can add closures.
- `wolfBoardingCallable.test.ts`: the Firestore double gains
  `FieldValue.delete`. Before, no case reached a terminal patch there.

No existing assertion changed.

**Limits.**
- The settled explanation has no dice, because those stay in each path's
  private records.
- The survivor ledger for damage and maintenance uses the destroyed ship's
  stored population, as the existing total-fleet-loss path does. The Wolf
  site overlays the attack's new populations.

## Finding 2: a cannibalised Reactor is not an arrival

`fleetSettlement` no longer counts a stored `cannibalised` outcome as
reaching New Eden. The ship stays settled. `settled` still counts: only an
activated Station writes it, for every ship of its group. The dead P branch
in `candidatePaths.ts` is left in place.

**Commits.** `1b181f0f3` (RED: a seeded `cannibalised` ship made two Nebula
losses a success), `c17318d57`.

## Finding 3: a settled Station repeat stays settled

`settlePStationRepeatForLeftPlayGroup` now reads the
`p-station-repeat-settled-{attackId}` audit first. A recorded settlement is
final, even after the target group takes a ship in play back (a merge).

**Commits.** `86732f5b7` (RED: after a merge, the next advance was refused
with "Surviving Ancient Station Wolves attack again this cycle"),
`98e78d7c3`.

**Test fixture.** The Firestore double stores a field delete as the string
`'field-delete'`. Between the two advances, the test removes those fields as
Firestore would. This change is in the test commit.

## Finding 4: Ring sabotage leaves behind only ships still in play

`CandidateAuthority` gains an optional `closedShipIds`: the group's ships
that hold a well-formed closure. Sabotage leaves none of them behind. The
callable's group-outcome loop skips them, unless they crossed. So such a ship
gets no `left-behind` outcome, no crew disposition and no debrief loss.

**Commits.** `e9b00f519` (RED: a Nebula-arrived Shepherd was listed in
`leftBehindShipIds`), `facfa5a88`.

## Finding 5: a saved request that can't be recovered here doesn't block new choices

`createCandidateAttempt` now refuses only when
`recoverCandidateAttempt(choice.expectedGroupId)` returns the saved attempt.
Any other saved attempt is dropped: one for another fleet group or another GM
slot can never be recovered here. Its outcome stays on the server, and the
revision check refuses anything it already changed. Only
`src/lib/candidateService.ts` changed. `sessionService.ts`, `App.tsx` and
`resumeSession` were not touched.

**Commits.** `330ece30b` (RED: both new cases were refused with "Recover the
original candidate request…"), `885f5689f`.

**Existing test changed (test commit `330ece30b`).** "does not overwrite an
interrupted original request after the player changes fleet group" asserted
that `createCandidateAttempt` for fleet 2 throws. That is the behaviour the
review identifies as the defect, so that one line was removed. The test still
asserts that a mismatched `executeCandidateAttempt` is refused and that the
fleet-1 request stays recoverable when nothing new was created. The new
behaviour is asserted by the two added tests.

## Finding 6: the Reactor admission record

The `contributeAncientStationReactor` `callSite` in
`functions/src/actionAdmission.ts` now names:
- the pursuit-window refusal;
- the shared ship guard (mutiny, closed actions, the Station's own refusal
  for a ship that already gave its Reactor);
- the settled-fleet ending.

This changes only the record's text. `actionAdmission.test.ts` passes.

**Commit.** `a6acdafb3`.

## Finding 7: the built-endpoint check runs in the deployed environment

"builds every deployed callable endpoint with the instance cap and App Check
enforced" now stubs `FUNCTIONS_EMULATOR`, resets modules, imports the index
fresh and unstubs afterwards. Before, the stub ran after the static import
had already computed `CALLABLE_RUNTIME_OPTIONS`.

**RED observed.** Run with `FUNCTIONS_EMULATOR=true` in the shell, the old
test failed, with 239 callables listed as unenforced. With the fix it passes
in both environments.

**Commit.** `e93eb7eee` (test only).

**Threat model.** The test name is unchanged. `security/threat-model.json`,
its anchors and `CONTROL_EVIDENCE_CONTRACT_SHA256` are unchanged, and
`npm run security:threat-model` passes. The digest covers anchor names, not
test bodies.

## Checks

| Command | Result |
| --- | --- |
| Focused Functions files for findings 1 to 4 and 6 | Pass |
| `npx vitest run --project functions` after finding 1 | 305 files, 5,862 pass |
| Final full Functions project, lint, builds, bundle, threat model | See the lane report |
| `FUNCTIONS_EMULATOR=true npx vitest run --project functions functions/src/runtimeOptions.test.ts` | Pass (failed before finding 7) |
| `npx vitest run --project unit` on `candidateService.test.ts` and the four `CandidatePreparationPanel` files | Pass |

**Not run.**
- Rules: `firestore.rules` did not change, and no client write was added.
- The ticker browser gate: no app chrome, route, projection or style
  changed.
- Emulator or native gameplay: the callable-level tests are the proof.

## Assumptions (fail-closed)

1. **A success names the route of the fleet's earliest arrival** (the Ring
   is N, the Nebula is O; ties go to fleet order). If no arrival records a
   route, the fleet stays open and keeps its earlier behaviour.
2. **A settled fleet that reached nowhere ends as the ordinary total fleet
   loss**, even when a ship that gave its Reactor is still crewed. The rules
   skill only says the game fails when pursuit reaches 10; ending a partly
   settled fleet is a facilitator call. This follows srvfix's assumption 3
   and its `total-fleet-loss` cause.
3. **The backstop runs after the ordinary advance checks** (Coordination, or
   the timer override) and before the Station repeat, pursuit and final-cycle
   rules.

## Owner policy questions (recorded only; behaviour unchanged)

1. The survivor ledger counts a ship that gave its Reactor to a Station that
   never activated as surviving. A Ring `left-behind` ship counts as lost
   (ring3 A2). Should the stranded Reactor ship count the same way?
