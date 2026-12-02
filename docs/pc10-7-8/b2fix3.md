# PC10.7 + PC10.8 lane `b2fix3`

Repairs for the late bounded review of `99a1df047..103c868c4` (five findings,
no blocker). Branch `lane/b2fix3-20261201`, worktree
`../dow-worktrees/lane-b2fix3`, cut from `integration/pc10-7-8-20261201` at
`eecd5087b`. The integration tip was re-fetched before reporting and had not
moved, so there was nothing new to merge. No emulator row was claimed: every
check here is a Functions unit test.

Every functional change has its failing test committed first, in its own
commit, and the red was seen each time. Seams: the Wolf lifecycle trigger and
`transferShuttleControlCommand` (`wolfBoardingCallable.test.ts`), the
destruction callables (`shipDamageCallable`, `jumpCallable`,
`maintenanceCallable`), `transferShuttleControlCommand`
(`shuttleControlCallable.test.ts`), and `readFacilitatorDropOffShips`
(`awayMissionCallable.test.ts`). The reviewer's probe tests were adapted into
the repository's test file with real assertions.

## Finding 1: the held boarding draw was re-rolled during ordinary play

**Status: met.**

Built: the held-draw fingerprint in `reconcileWolfAttackBoarding`
(functions/src/index.ts) now covers only what `finalizeWolfAttack` reads:
attack, turn, `phase.turn`, ring, targeting, roster, ranges, boarding defence,
force field, Fighter Ace, Commander adjustments, carried damage and
`fleetState` (the ring targets' own damage and population). It no longer
covers the whole `phase` record (the deadlines), the whole-session
`shipDamage`/`shipSurvivors` maps or `shipResources`. `activeVesselIds` and
`currentTurn` were also dropped: the draw does not read them, ring membership
is already in `targetRing`, and `phase.turn` equals the current turn at this
point.

Commits: `ee5f5d652` (RED), `03536d7b5` (test-only correction, below),
`1dfda47c8` (fix).

RED observed: Dione's stores changing and the deadlines moving during the
hold both redrew, and the fixed custody then resolved with AEGIS surviving
(`expected { destroyed: false } to match { destroyed: true }`). Green: both
keep the held destroying draw. Two guard tests, a change to AEGIS's own
population and to its own damage, still redraw; they passed before the fix.
To show they can fail, I briefly removed `fleetState` from the fingerprint
locally and both failed.

Test correction: the first stores test also changed Dione's population. In
this fixture every active ship is in the ring, so Dione's population is a
draw input and a redraw is correct. `03536d7b5` changes only Dione's stores
(the reviewer's probe); the red was seen again before the fix.

Limit: a held record written by the previous fingerprint will not match after
deploy, so an attack held across the deploy draws once more. That is the
behaviour before this fix, and it happens at most once.

## Finding 2: the facilitator's Team-phase transfer was wider than the remedy

**Status: met.**

Built: `transferShuttleControlCommand` reads which ships the held draw
destroys (`shipsDestroyedByHeldWolfDraw`: `heldFinalization.receipt.fleetDamage`
entries with `state.destroyed`, for the current `attackId`). The Team-phase
exception applies only when the actor is the facilitator and the craft is
docked at one of those ships. Any other craft, handoff or reclaim, stays
Coordination-only. The re-check after a committed transfer is unchanged. The
admission record (`actionAdmission.ts`, `1be10a088`) states the limit.

Commits: `be581302c` (RED), `98ce3d76e` (fix), `1be10a088` (admission prose).

RED observed: during a custody hold, the facilitator's Team-phase handoff of
the Shepherd Scientist's Endeavour (docked at Shepherd, which the draw does
not destroy) committed. Green: it is refused with "transfer is only available
during Coordination Phase", and the control, dockings and attack state are
unchanged. Guard: the facilitator's handoff of the held SNN Press shuttle to
its printed owner still clears the hold and resolves with AEGIS destroyed. It
passed before and after.

Test note: the reviewer's probe used the Pallas, which is docked at AEGIS,
the destroyed ship, so the narrowed rule rightly admits it. Moving the Pallas
changed the boarding inputs and there was no hold, so the test uses
Endeavour, a park-only craft with no boarding role.

## Finding 3: audit document IDs could collide in `shuttleControlAudit`

**Status: met.**

Built: `writeUnheldCraftDestructionAudit` stores the record at
`shuttleControlAudit/unheld.<event id>`. A transfer stores its audit under its
request id, and the request-id pattern `^[\w-]{1,128}$` cannot contain `.`,
so the two can never collide. The rules are unchanged, because the collection
match already covers any id and stays GM-only. The fields are unchanged (the
record still carries `eventId`). The native craft proof
(`scripts/test-pc10-7-craft.emulator.mjs`) finds the record by `type` and
`shipId`, so it does not depend on the id.

Commits: `c39496d35` (RED and repin), `b50691601` (fix).

Test changes, with reasons: four existing pins of the old path
(`shipDamageCallable` x2, `jumpCallable`, `maintenanceCallable`) move to
`unheld.damage-destroyed-<ship>`. The old id is the defect, and their content
assertions are unchanged. New guard: a transfer whose requestId is
`unheld.damage-destroyed-dione` is refused `invalid-argument` before any
write. It passes against the existing validator and protects the pattern from
being widened. The rules test fixture at `damage-destroyed-dione` is left
as it is: it proves the collection is GM-only for any id.

RED observed: the four repinned tests failed (no write at the new path).

## Finding 4: the remedy text did not match the UI

**Status: met (text only; the Shuttle control UI is unchanged).**

Built: both custody texts now name the transfer that Shuttle control always
offers the facilitator:

- The refusal used by every destruction path
  (`retainedShuttleTransitionForDestruction`), which also becomes the Wolf
  hold message, ends: "Have the facilitator use Hand off control in Shuttle
  control to give it to its owner or a connected player in their fleet group,
  then try again."
- The Wolf boarding remedy now reads: "Fix the craft custody named above: in
  Shuttle control, the facilitator uses Hand off control to give it to its
  printed owner or a connected player in their fleet group, which is allowed
  while this hold stands. The attack finishes as soon as that is done."

Reclaim control is hidden while the holder is the stored owner, and only the
facilitator can transfer in Team phase. A handoff rewrites the stored owner to
the printed owner, which clears the custody refusal. The server still admits
a facilitator reclaim.

Commits: `06cdde611` (RED: new test plus two Wolf remedy repins),
`e0b6010a4` (RED: the facilitator-damage refusal pin, missed in the first test
commit; its red was seen with the fix stashed), `f780375a5` (fix).

Test changes, with reasons: three existing pins named a reclaim
(`/reclaim/i` twice, `/facilitator reclaims it for its printed owner/` once).
They now pin the Hand off control wording. The reclaim test's server action is
unchanged and still resolves the attack.

Copy: `npm run test:copy-consistency` passed. The lexicon's terms (fleet
group, facilitator, Shuttle control) are used, and no "turn" was added. Since
the UI did not change, there was no rendered inspection.

## Finding 5: the drop-off ship read used a read-write transaction

**Status: met.**

Built: `readFacilitatorDropOffShips` passes `{ readOnly: true }`. The injected
database interface's `runTransaction` accepts that option. The read path
(`requireFacilitatorInstance`, `deriveContext`) only reads.

Commits: `f58b11a2a` (RED; the `awayMissionCallable` Firestore mock records
transaction options and, when it sees `readOnly`, gives a transaction whose
writes throw), `753284eeb` (fix).

RED observed: `expected [ undefined ] to deeply equal [ { readOnly: true } ]`.
Green: the read returns the same ship list in a read-only transaction.

## Commands run

- Focused, after each fix: `npx vitest run --project functions` on
  `wolfBoardingCallable`, `shuttleControlCallable`, `shipDamageCallable`,
  `jumpCallable`, `maintenanceCallable`, `awayMission*`. All green.
- Final, on `753284eeb` (the integration tip `eecd5087b` was already merged):
  `npm run test:functions` (typecheck plus vitest), 306 files, 5981 tests
  passed; `npm run lint`, 0 errors (23 warnings, none on lines this lane
  changed); `npm run build`; `npm run build --prefix functions`;
  `git diff --check`; `npm run test:copy-consistency`. All passed.
- Not run: `npm run test:rules`, because the rules are unchanged; the native
  craft emulator proof, because it is id-agnostic for this change.

## Assumptions

- B2FIX3-A1: "destroyed by the held draw" means a `fleetDamage` result whose
  `state.destroyed` is true in the stored `heldFinalization` for the current
  attack. A ship already destroyed before the attack would also count, but no
  craft can be docked at it.
- B2FIX3-A2: with no stored held draw (a boarding hold for another reason),
  the facilitator gets no Team-phase transfer. This is the fail-closed
  reading.
