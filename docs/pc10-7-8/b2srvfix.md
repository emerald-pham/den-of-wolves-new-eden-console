# PC10.7 + PC10.8 lane `b2srvfix`

Repairs for the batch-2 independent server risk review (reviewed at
`99a1df047`). Branch `lane/b2srvfix-20261201`, worktree
`../dow-worktrees/lane-b2srvfix`, cut from `integration/pc10-7-8-20261201` at
`676d654e8`; the integration tip was merged at `ff09f1b34` (`79e5b522f`) and
again at `36f28583c` (`00d19e567`).
Emulator row 2 (claimed with `npm run emulators:configure -- auto`), used only
for `npm run test:rules`.

Every functional change has its failing test committed before the code, in a
separate commit, and red was observed for each. Seams: the callable and
trigger fixtures (`shipDamageCallable`, `maintenanceCallable`, `jumpCallable`,
`wolfBoardingCallable`), a new pure-function test for
`fleetDebriefExplanation` that freezes through the real `commitTerminal`, the
admission record test, and the Firestore rules suite.

## Finding 1 (blocker, privacy): unheld-craft parking left the member-readable damage draw

**Status: met.**

Built: `writeUnheldCraftDestructionAudit` (functions/src/index.ts) replaces
the `unheldCraftAtDestroyedHosts` field on `damageDraws/{eventId}`. The parked
and stranded craft are now written to
`sessions/{id}/shuttleControlAudit/{destruction eventId}` with
`type: 'unheld-craft-at-destroyed-host'`, `shipId`, `eventId`. That collection
is already GM-only (`allow get, list: if isGm(sessionId)`), so
`firestore.rules` is unchanged. All three destruction paths changed: jump
damage (`adjudicateFailedJump`/jump writer), facilitator `addShipDamage`, the
maintenance riot. No client read the field. The Wolf-attack path already kept
it in the GM-only `wolfAttackState/current/audit`.

Commits: `739b71931` (RED: the facilitator, jump and riot #611 tests assert
the field is absent from `damageDraws` and present on the GM-only audit; the
review's pin in `shipDamageCallable.test.ts` was flipped, as it asked; the
native craft proof `scripts/test-pc10-7-craft.emulator.mjs` now reads the
audit; a new rules test), `3026a0d2b` (fix).

RED observed: 3 tests failed with `expected { type: 'ship-destroyed', … } to
not have property "unheldCraftAtDestroyedHosts"`.

Rules: `npm run test:rules` on row 2, 186 passed, including the new
"keeps the record of unheld craft parked off a destroyed ship from members"
(member `get` and `list` denied, GM allowed). It passes against the existing
rule; it protects the record's chosen home, the functions tests carry the red.

Limits: the native craft proof was updated but not re-run (it needs a full
emulator session; the craft lane's earlier pass was on the old field).

## Finding 2: a boarding hold threw away the server's damage draws

**Status: met.**

Built: when finalization's destroyed-ship custody check fails after the draws,
the hold now stores the drawn receipt on the private attack state as
`heldFinalization { attackId, drawFingerprint, resolvedAt, receipt }`. Every
later run reuses it while the draw inputs are unchanged (attack, turn, phase,
ring, targeting, roster, ranges, boarding defence, force field, Fighter Ace,
Commander adjustments, carried damage, current turn, active ships, damage,
survivors, resources; deliberately not revision or craft custody). The hold
records once per draw (no trigger loop); the resolution deletes the field.
`wolfAttackState/current` is GM-only and the member projection is
allowlisted.

Approach change during the lane: a first test (`30379b95b`) demanded the
custody check before any draw for every ring target. That fix broke the
existing R2 tests (a removed Executive Officer still holding the Pallas must
resolve when AEGIS survives), so it was reverted unpushed and the test was
replaced (`f8503d280`, reason in its message). No existing test changed.

Commits: `30379b95b` (superseded test), `f8503d280` (RED), `2ac8ab02e` (fix);
lint-only follow-ups with no assertion or behaviour change: `f7e21f1dc`
(test binding) and `e63f2ab5e` (resolved-state filter).

RED observed: AEGIS with one Armoured Hull card and Storage left; destroying
dice held the boarding, then the re-run with surviving dice resolved the
attack (`expected { …(28) } to deeply equal { …(22) }`). Green: the re-run
draws nothing new and stays held; after the custody is fixed the attack
resolves with AEGIS destroyed, the first draw.

## Finding 3: a duplicated Ring-sabotage call made the frozen debrief unparseable

**Status: met.**

Built: `fleetDebriefExplanation` (functions/src/fleetSettlement.ts) names
`ring-far-side-sabotage` once per group, keeping the earliest cycle. Path
steps stay per site (the parser allows repeats).

Commits: `af92f03e8` (RED, new `functions/src/fleetSettlement.test.ts`: two
groups each repaired and sabotaged their own site, then merged), `b66a73438`.

RED observed: two calls in the merged group, and `commitTerminal` threw
"Candidate debrief details are malformed." Green: one call and the session
reaches `debrief`.

## Finding 4: admission record text out of date

**Status: met.** Prose in a source registry, pinned by a test as asked.

Built: `commitAwayMissionLifecycleCommand` names when `facilitatorDropOff` is
allowed (the mission froze no ship at resolution, or every frozen ship is out
of play or no longer at the mission's system; otherwise refused).
`refreshPresence` names the closed-session rule (#615): no
`activeConsoleRoleId` is a no-op that renews nothing; sending one, even null,
is refused as `terminal-session`.

Commits: `6dcad552e` (RED: admission test matches the cases), `6b4703d3e`.

## Finding 5 (history only): production code deleted in a test-only commit

**Status: recorded, nothing to fix.** `ddd464ae8` ("test: the resolver
fixture carries no Station liberation authority (#613)") deleted
`functions/src/candidateStationLiberation.ts` (41 lines) along with a
one-line fixture change. The tip has no reference to the module, so the
history is wrong but the code is clean.

## Finding 6: holds were not re-checked after the remedy

**Status: partly met.** Craft-custody hold: met. Targeting hold after a
corrected maintenance record: not re-checked (gap below).

Found while testing: Shuttle control transfer is a Coordination action
(`ACTION_METADATA.transfer`), but a Wolf attack runs only in Team phase
(restricted airspace). The documented custody remedy could never be made
while the hold stood, so re-checking after it was moot.

Built:
- `transferShuttleControlCommand` reads `wolfAttackState/current` in its
  transaction. A verified facilitator's transfer is admitted outside
  Coordination only while that attack is declared and held at boarding at its
  current revision (`wolfAttackHeldOnCraftCustody`). Players are unchanged.
- After such a transfer commits, `recheckHeldWolfAttack` re-runs
  `reconcileWolfAttackProgress` (the lifecycle watches only the attack and
  player documents). A failure is logged and leaves the hold; the transfer
  stays committed.
- The boarding hold's remedy names the facilitator's reclaim for the printed
  owner. The admission record states the exception.

Commits: `94804e283` (RED; the fixture transaction gains `create`, which the
shuttle-control receipt uses), `c74ace139`.

RED observed: the remedy named the owner's reclaim; the GM reclaim was refused
with "transfer is only available during Coordination Phase." Green: the GM
reclaims the SNN Press shuttle for its rostered Press Officer and the attack
resolves with no further attack-document write.

Remedy naming the real cause: manifest and custody-state errors never reach
the boarding hold. Three attempts (a duplicated docking row, an empty
`dockedAt`, a malformed `retainedShuttles`) all stopped earlier in the
boarding snapshot, silently, with no hold. So the boarding remedy only ever
follows a custody-record refusal, whose message already names the craft. The
silent stall is listed as a follow-up.

Gap: the targeting hold (malformed Dione maintenance record) is still
re-checked only on an attack or player write. Its other remedy, Attack
progress recovery, writes the attack document and so re-runs the lifecycle.
I found no callable that corrects a malformed charge ledger. A re-check on any
session write would need a session-document trigger, a new deploy surface on
the hottest document; listed as a follow-up, not built.

Assumption B2SRVFIX-A1: admitting the facilitator's transfer during a held
boarding is the narrowest reading that makes the hold's own remedy reachable.
It is an authorization change to a callable and needs the independent risk
review.

## Finding 7: an unheld craft could park on a ship that had left play

**Status: met.**

Built: `livingFleetGroupHostIds` takes the session's `shipActionClosures` and
excludes closed ships (facilitator damage, riot, Wolf attack); jump damage's
destination hosts exclude them too.

Commits: `942753da4` (RED: facilitator damage and jump damage, with AEGIS
reached New Eden), `e79e9ffc5`.

RED observed: both tests parked the Press shuttle on the closed AEGIS. Green:
it stays at the wreck and is listed stranded.

## Finding 8: a Ring total loss passes code N

**Status: checked, not reachable; no change.**

`executeCandidateAction` commits an ending only when the plan has a
`groupOutcome`, which only `sabotage-ring` creates (functions/src/candidatePaths.ts),
and sabotage requires at least one ship of the group to have crossed. Each
crossing already stored `candidateVesselOutcomes[ship].outcome = 'crossed'` (a
reached outcome) and a `reached-new-eden` closure, and the ending's
`candidateOutcomes` start from the stored outcomes. So `fleetEnding` is always
`success` there, and the failure branch that passes `command.code` cannot run.
The Ring plan never sets `destroyed` on a ship patch either.

## Commands run

- Focused: functions suites for each finding (shipDamage, maintenance, jump,
  wolfBoarding, wolfCommandAndControl, all `wolf*` files 817 tests,
  shuttleControl, candidatePaths, nebulaJump, fleetSettlement, actionAdmission,
  commandReceiptAdoption), all green after each fix.
- `npm run test:rules` (row 2): 186 passed.
- Final, on the merged tree `36f28583c`: `npm run test:functions` (typecheck
  plus 306 files, 5963 tests, all passed; the load average was about 23),
  `npm run lint` (0 errors, 23 existing warnings), `npm run build`,
  `npm run build --prefix functions`, `git diff --check`,
  `npm run security:threat-model`, `npm run test:copy-consistency`,
  `npm run coordination:docs`. The rules suite ran before the final merge;
  `firestore.rules` and the rules test were unchanged by it.
- Not run: `npm run test:ticker:browser` (no app chrome, route, projection or
  style change), the native emulator proofs.

## Not done

- The native craft proof was not re-run.
- No browser or UI work: the GM console already renders `resolutionBlocker.remedy`.
