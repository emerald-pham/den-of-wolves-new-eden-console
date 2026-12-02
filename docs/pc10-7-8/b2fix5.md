# PC10.7 + PC10.8 lane `b2fix5`

Repairs for the independent verification of lane `b2fix4`
(`2301659ae..f11b7f658`): R1, R2, R3 and R6 repaired, R4 recorded as owner
calls, R5 filed as a candidate. No blocker. Branch `lane/b2fix5-20261201`,
worktree `../dow-worktrees/lane-b2fix5`, cut from
`integration/pc10-7-8-20261201` at `f11b7f658`. The integration tip was
fetched after R1 (unchanged) and again before reporting; it then held the
`typofix3` UI repairs, merged at `51fd5e75f` (no Functions change). No
emulator row was claimed: every check here is a Functions unit test.

Every functional change has its failing test committed first, in its own
commit, and the red was seen each time. Seams: the Wolf lifecycle trigger,
`transferShuttleControlCommand` and the boarding read and commit callables
(`wolfBoardingCallable.test.ts`), `adjudicateFailedJump` and
`moveShipToLocation` (`jumpCallable.test.ts`). The reviewer's probes were
rebuilt as tests. No version, changelog or `scripts/local-ci-handoff.mjs`
change; no package script added.

## R1: a remedy handoff that moved an unpinned Pallas re-drew the held attack

**Status: met.**

Built: in `transferShuttleControlCommand`, a facilitator transfer admitted as
a Wolf custody hold's remedy (craft aboard a ship the held draw destroys)
changes custody only. The craft keeps its current dock and no visit is
written. `resolveHolderBasedDocking` still runs, so the recipient must have a
ship the craft could dock at (fail closed), but its move is discarded. Outside
a hold the handoff still docks the craft at the recipient's ship, with visits
(b2fix4 finding 1).

Texts: the Wolf hold message now ends "The craft stays docked where it is."
and the hold remedy says "The craft stays docked where it is, and the attack
finishes as soon as that is done." The Coordination-phase refusal used by the
other destruction paths keeps "It docks at that player's ship."
`npm run test:copy-consistency` passed.

Commits: `d5c4bbd8f` (RED), `577a2433f` (fix).

RED observed: the reviewer's probe (Pallas unpinned: relocation declined, 0
defence teams, so no Pallas reroll; Press shuttle custody broken; held draw
destroys AEGIS; dice switched to surviving values after the hold). The
facilitator's handoff of the Pallas to the Shepherd Scientist docked it at
Shepherd; with the dock assertions removed locally, the attack then resolved
straight away on a fresh draw with AEGIS intact while the Press custody was
still broken, as the reviewer found. Green: the Pallas stays at AEGIS with its
visits `docked aegis` only, the hold stands until the Press shuttle is handed
to the Press Officer, then the attack resolves with AEGIS destroyed and no new
draw (`randomInt` not called).

Test changes, with reasons (in the RED commit): two b2fix4 pins described the
behaviour R1 overturns. "keeps boarding readable after the facilitator moves a
support craft off the held ship" is now "keeps a support craft docked on the
held ship when the facilitator hands it off, and finishes the attack": the
Pallas stays at AEGIS and no visit is written; the boarding read and the
attack's resolution are unchanged. The hold-text pin now expects "The craft
stays docked where it is" and asserts the old "docks at that player's ship"
is gone; its Hand off control and no-reclaim assertions are unchanged.

`docs/pc10-7-8/b2fix4.md` finding 1 ("the remedy transfer still moves the
craft") is superseded by this entry; that file belongs to its lane and is not
edited.

## R2: a remedy on a support craft re-opened boarding

**Status: met.**

Built (functions/src/index.ts):

- `heldWolfBoardingDefence(state)` reads the boarding defence a held draw was
  made with, for the current attack, from the held draw's stored
  `drawFingerprint` string (JSON). Parsing and re-serialising that string
  gives it back exactly, so no new field and no key-order risk.
- `wolfBoardingProtocolSnapshot` reports the boarding stage as complete while
  a held draw stands, so no boarding choice (relocation, defence, reroll,
  ruling) is offered or accepted during the hold.
- `reconcileWolfAttackBoarding` uses the held boarding defence instead of
  rebuilding it from live craft authority, and skips the Commander-ruling
  branch (already passed before any hold). The draw fingerprint is still
  checked, so a change to a ring target's own damage or population still
  draws again (b2fix3 guard tests unchanged and passing).

Commits: `b09ad632b` (RED), `492813ac8` (fix).

RED observed: Pallas custody held by a ghost uid (so no boarding support and
no relocation stage), 0 defence teams, held draw destroys AEGIS. (1) After the
facilitator hands the Pallas to the Press Officer aboard AEGIS, the attack
stayed `declared` at boarding instead of resolving. (2) With the Press shuttle
also broken so the hold stands, the Press Officer's boarding read returned a
choice view (the Pallas relocation). Green: (1) resolves at once with AEGIS
destroyed, no relocation recorded, the Pallas never moved and no new draw;
(2) the read is unavailable, a relocation commit is refused, the Pallas stays
at AEGIS, and the Press shuttle handoff then resolves the attack on the held
draw.

## R3: the adjudicated jump's decision missed the hit's unrest and mutiny

**Status: met.**

Built: the session the after-movement decision reads in
`adjudicateFailedJump` now also overlays the jumping ship's `shipUnrest` and,
when the hit writes one, its `shipMutinies` record from
`jumpDamageConsequences`.

Commits: `caeca77f0` (RED), `4bf6b29de` (fix).

RED observed: AEGIS alone in fleet 1, pursuit 9, a wrong-location
adjudication back to 0000 (raises to 10) whose hit empties AEGIS (750 to 0).
Both cases, unrest 6 to 8 and a renewed rise 8 to 10 after a recovered
mutiny, returned an emergency window. Green: both record the pursuit-limit
failure (`phase: 'failure'`). The second case needs the mutiny overlay; the
unrest overlay alone leaves the stored resolved record in force.

## R4: recorded as owner calls

**Status: recorded, no code change.**

- The G round-trip difference: under the printed recalculate-after-every-jump
  reading, 4454 → G → 4454 nets 0 and 4454 → G → 0853 nets −2; the app's
  per-jump model gives +1 and −1. The app's behaviour is kept (fail closed),
  recorded as a known difference, not the rule:
  `docs/PRODUCT_MILESTONE_ASSUMPTIONS.md`, PC10.7-B2FIX5-A1. This corrects
  `b2fix4.md` finding 4, which called the +1 "the cost of the G jump the rule
  describes".
- The clamp at 0 (B2FIX4-A2): kept, recorded as an owner call, PC10.7-B2FIX5-A2.

Both are open owner policy questions for the batch record. Commit `b387e1e58`.

## R5: filed as candidate issue #632

"Candidate: Riot, failed-jump and Nebula destruction never roll before a
refusal that would reveal the result", in the house format
(ready-for-agent, no completion claimed). Not fixed here.

## R6: the move path's open-window carry-forward could never run

**Status: met (dead code removed).**

Built: `moveShipToLocation` no longer passes the open window to
`pursuitEmergencyDecisionAfterMovement` and no longer writes a window clear
or `pursuitEmergencyWindowCleared`, because `requireActionPhase` refuses every
move while a window is open. A move that raises a group to 10 still opens the
decision or records the pursuit-limit failure (b2fix4 finding 5 tests pass).
`b2fix4.md` behaviour note "An open window is carried forward" no longer
applies.

Commits: `5014c6c68` (guard test), `5bfac7d1c` (removal).

Not a behaviour change, so no red is possible for the removal itself. The
guard test (a move during an open window is refused, nothing written) passed
before and after; with the window refusal disabled locally it failed
("promise resolved instead of rejecting"), so it protects the precondition
the removal relies on.

## Commands run

- Focused after each fix: `npx vitest run --project functions` on
  `wolfBoardingCallable`, `shuttleControlCallable`, every `wolf*` and
  `shuttle*` file (53 files, 1104 tests), `jumpCallable` (184 tests). All
  green.
- `npm run test:copy-consistency`: passed.
- Final, on the merged tip `51fd5e75f` plus this file: `npm run test:functions`
  (typecheck plus vitest): 306 files, 6013 tests passed. `npm run lint`: 0
  errors (23 existing warnings). `npm run build` and
  `npm run build --prefix functions`: passed. `git diff --check`: clean.
- Not run: `npm run test:rules` (rules unchanged), `npm run test:ticker:browser`
  (no app chrome, route, projection shape or style change), native emulator
  proofs (callable-seam fixtures only; no full game replayed).

## Assumptions

- B2FIX5-A1: a remedy handoff during a Wolf hold still requires the recipient
  to have a ship the craft could legally dock at, though the craft does not
  move (fail closed). On destruction the held craft leaves with its holder as
  before.
- B2FIX5-A2: while a held draw stands, boarding is closed for every player;
  only a change to the draw's own inputs (a ring target's damage or
  population, the roster, ranges) re-draws, and then with the held boarding
  defence.

## Shared hotspots and deploy surfaces

Changed callables: `transferShuttleControlCommand` (remedy keeps the dock),
`adjudicateFailedJump` (pursuit decision input), `moveShipToLocation` (dead
window handling removed), and the boarding read and commit callables
(`getWolfBoardingSpecialChoice`, `commitWolfBoardingSpecialChoice`,
`getWolfBoardingDefenceChoice`, `commitWolfBoardingDefenceChoice`) through the
shared boarding snapshot; trigger `advanceWolfAttackLifecycle` (held boarding
defence, hold text). Shared session state: Wolf attack state, shuttle
dockings and visits, pursuit decision. No rules, threat-model, authorization,
client or Functions export change. Callable behaviour and shared session state
changed, so this needs the independent risk review.
