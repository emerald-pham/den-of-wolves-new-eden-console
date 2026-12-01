# PC10.5 + PC10.6 server review repair lane (srvfix) evidence

Lane `srvfix`, branch `lane/srvfix-20261201`, built on
`integration/pc10-5-6-20261201` at `7050de259`. The independent server risk
review ran at `ae8c967ec`. Its findings 1 to 12 and the station3 addendum
(findings 13 to 15) are repaired here in severity order. Every repair has a
test commit observed failing before its fix commit. Test names end in
"(server review N)".

The seams are the deployed callables (`executeCandidateAction`,
`attemptNebulaJump`, `contributeAncientStationReactor`, `advanceTurn`,
`resumeSession`, `declareWolfAttack`, `launchAegisFighterWing`), the Wolf
attack lifecycle trigger, the GM away-mission and Wolf decision components,
and the GM Wolf attack listener parser. Each test drives a seam through its
public interface. There was no owner to confirm seams with, so they follow
the review's own pointers.

## Finding 1: one fleet-settlement rule for every route

**Problem.** The Ring ending (`globallySettled`) counted only candidate
outcomes or destroyed ships. The Nebula ending (`nebulaFleetSettlement`)
counted only Nebula attempts or destroyed ships. A fleet that reached New
Eden by two routes, or had a ship that gave its Reactor to the Station, never
ended. A Ring `left-behind` ship that later reached New Eden by the Nebula
still counted as lost.

**Built.**
- `functions/src/fleetSettlement.ts`: `fleetSettlement`. A ship is settled
  when it was destroyed, holds any well-formed closure, or has a stored
  candidate outcome. The fleet succeeds when any ship reached New Eden, by a
  `reached-new-eden` closure or a Ring success outcome.
- The Ring and Nebula endings both use it.
- A settled fleet with no arrival ends as `total-fleet-loss`. Before, the
  Nebula path threw when a Ring-left-behind ship was not destroyed.
- `nebulaFleetSettlement` had no other caller and was removed.
- `aggregateSurvivorOutcome` takes `reachedNewEdenShipIds`, so a left-behind
  ship that holds a `reached-new-eden` closure is not stranded.

**Commits.** `a91f63d93` (RED: four Nebula cases and two Ring cases stayed
open), `8108d32e5`.

**Limit.** When a Ring ending closes a fleet that also used the Nebula, the
debrief explanation lists only the Ring groups. A Nebula ending lists only the
Nebula attempts. The outcome and survivor totals are correct either way
(follow-up candidate).

## Finding 2: the emergency window and ships leaving play (#607, first half)

**Built.**
- `contributeAncientStationReactor` now refuses while a pursuit emergency
  decision is open (`requirePursuitEmergencyWindowAbsent`).
- A GM offer or decline on the decision path now checks
  `pursuitThreatGroupIds`. When no threatened group remains in play, the
  window is cleared on the session, the navigation authority and the GM
  projection. The reply is an ordinary in-play advance reply, so play goes on
  with no failure.

**Already guarded.** At base, `attemptNebulaJump` already refused during the
window, through `requireActionPhase` → `requireActiveGameplayPhase` →
`requirePursuitEmergencyWindowAbsent`. Its new test passed at base and is kept
as a regression guard. The review's Nebula half was a false positive. The
stale marker that `commitTerminal` could leave behind cannot happen any more,
because neither callable can end the game while the window is open.

**Commits.** `43a86bdbd` (RED: the Reactor committed; offer and decline ended
the game or kept the window), `b0ce3553e`.

## Finding 3: groups with no ship left in play (#607, second half)

**Rules.** The `den-of-wolves-new-eden` skill says "If [pursuit] reaches 10
the fleet is surrounded and the game ends in failure", and that a split fleet
keeps one score per part. It says nothing about a part with no ships. Destroyed
ships' crews flee in escape pods.

**Assumption (recorded).** A part of the fleet with no ship left in play has
nothing to surround. This covers ships that are destroyed, ships that hold a
closure, and any mix of the two. Its pursuit is held and never fails the game.
This extends nebula7's assumption 1. It replaces nebula7's assumption 3 for
all-destroyed and mixed groups. A malformed closure still gives no relief,
even on a destroyed ship.

**Built.** `fleetGroupLeftPlay(raw, vesselIds, destroyed)` treats a ship with
no stored closure as left play when it was destroyed. The cycle advance and
`pursuitThreatGroupIds` pass the session's destroyed ships, which also covers
the after-movement decision.

**Commits.** `47d00c63c` (RED: the mixed group went 8 to 10, and an
all-destroyed group at 10 ended the game; the in-play control passed),
`12fa32c74`.

## Finding 4: the Station Reactor runs the shared ship guard

`contributeAncientStationReactor` now calls the injected `requireUsableShip`
(the index.ts per-vessel admission) in its preconditions. It is exempt only
for `reactor-given-to-station`, so an exact retry still replays and a second
contribution hears the Station's own refusal. A mutinous ship, or one already
out of play, is refused and nothing changes.

**Commits.** `8245ed0dd` (RED: both committed), `fc8c49524`.

## Finding 5: after the ending, only a stored receipt replays a crossing

The Ring planner refuses to recover a committed crossing for a fresh request
id once the phase is not `active`. An exact stored receipt still replays
through the shared command receipt, which Y1.3 covers.

**Commits.** `4aad14dbc` (RED: the fresh request resolved and stored a new
receipt), `8f6981076`.

## Finding 6: research and shuttle candidate actions check the closure guard

`executeCandidateAction` now also checks the Shepherd for
`contribute-research`. For `commit-engineering-shuttle` it checks the
shuttle's docked host ship.

**Commits.** `0d38aff9a` (RED: both committed), `af7d606e5`.

## Finding 7: the Nebula exemption covers only the ship's own result

After the retained-attempt reply, `attemptNebulaJump` refuses any ship that
holds a closure but has no prior attempt (for example, one that crossed the
Ring). It rolls no die, spends no fuel and writes no second closure.

**Commits.** `af58657e3` (RED: a Ring-crossed ship rolled and reached New Eden
a second time), `b01ccb735`.

## Finding 8: rate-limit before the closed-history read

The closed branch of `resumeSession` now runs
`enforceExpensiveCallableRateLimit` before `currentMemberSessionReader`.

**Commits.** `566bf4789` (RED: the 11th, throttled call still read the member
history), `fb0b9a915`.

**Coordination.** session2 works on `resumeSession` seat parity. This change
moves only two lines in the closed branch.

## Finding 9: calculation audits are read only for the GM read

The candidate authority no longer reads `candidateCalculationAudits`. The
`read` callable loads them only for a verified GM. `players` is still read,
because `execute` writes crew dispositions.

**Commits.** `77b38e6b1` (RED: a member read and an action read the audits;
the GM control passed), `41d58bf09`, `68cf223d3` (keeps the read's return type
optional for existing typed tests).

## Finding 10: the facilitator drop-off lists the mission's group first

**Where the order lives.** The server's facilitator drop-off list is a
membership check whose order is never shown. The order the GM sees, and the
default selection, come from `GmAwayMissionLifecycleWorkspace`, so the fix is
there. Ships in the mission's own fleet group (from `shipFleetGroupIds`) come
first, then every other in-play ship. Cross-group delivery is unchanged
(owner policy question 2).

**Commits.** `49f0022fc` (RED: the order was DIONE, ICEBREAKER, QUELLON),
`d27eb0602`.

## Finding 11: a pending Station repeat for a group that left play

`advanceTurn` still refuses while a Station repeat is pending and its target
group has a ship in play. When the target group has left play (by the
finding 3 rule), the repeat is settled. Once per attack, it records
`sessions/{id}/wolfAttackState/current/audit/p-station-repeat-settled-{attackId}`
with these fields:

- `type: wolf-p-station-repeat-settlement`
- `reason: target-group-left-play`
- attack, sequence, group, vessel ids, cycle and time

The cycle then advances. Only the GM can read this audit path; it is
server-write-only under the existing rules. A group record that is missing or
malformed keeps the refusal.

**Commits.** `2defe124b` (RED: refused with "attack again this cycle"),
`d0f594e71` (fixture: the second group's pursuit authority), `d94fe6131`.

**Limit.** The next cycle's ordinary declaration was checked by reading the
code, not by a test. `pStationRepeatPlanFromFinalization` needs the same
turn, so a stale repeat takes the ordinary path.

## Finding 12: the Wolf Agent Detector callable's runtime options

**Built.** `runWolfAgentDetectorTest` passes `CALLABLE_RUNTIME_OPTIONS`
explicitly, as the other callables built at module load do.

**New test.** "builds every deployed callable endpoint with the instance cap
and App Check enforced" (`functions/src/runtimeOptions.test.ts`) imports the
real Functions index. It asserts that each of the 200+ exported callables:

- has `__endpoint.maxInstances === 10`;
- answers a tokenless POST with the SDK's own 401 `Unauthenticated` before
  its handler runs, which proves App Check is enforced.

RED: both checks named exactly `runWolfAgentDetectorTest`. The App Check
probe was also observed alone.

**Commits.** `d08a77641` (RED), `93f2bcbb0` (the detector test fixture's
`onCall` mock takes options before the handler; it passed at base),
`95ae6e6bc`.

**Threat model (governance change), commit `41efb082f`.**
- `security/threat-model.json`: the new test name was added to the
  `functions/src/runtimeOptions.test.ts` `testChecks` of `CALLABLE_APPCHECK`
  and `CALLABLE_INSTANCE_CAP`. No source anchor, control id or mode changed.
- `scripts/validate-threat-model.mjs`: `CONTROL_EVIDENCE_CONTRACT_SHA256`
  changed from `41d5d35abe2814d3b11a5a8feb60f0aa671ccafe810922ad200f5acc795b8d7c`
  to `01a653b2d46c8d8ea025133f25a48d8a33a4dd2667aeb25ab020a34d6fd90a31`.
- Why: the controls claimed App Check and the cap for every deployed
  callable, but were bound only to the options-factory test. They are now
  also bound to the built-endpoint test.
- `npm run security:threat-model` passes: 8 threats mapped to 12 controls.

## Finding 13: a Station repeat finalized before carried damage existed

A repeat plan with no `carriedDamage` now matches the declaration and
carries no damage. Its survivors start undamaged, which is the earlier
release's behaviour. Before, the declaration refused it and
`wolfPStationRepeatPending` blocked `advanceTurn`. A plan that records damage
must still match the finalized roster.

**Commits.** `2c202c802` (RED: "exact surviving force" refusal),
`4a5e864ad`.

## Finding 14: automatic launch records and stale fighter choices

`wolfLaunchRevisionAcrossAutomaticChoices` skips only automatic records with
`status: 'unavailable'`. An automatic `launched` record (a recovered real
launch) makes an earlier fighter choice stale again.

**Commits.** `bd894eb41` (RED: an Alpha launch composed at revision 4 was
accepted after an automatic Bravo launch), `574f60d5b`.

## Finding 15: the GM summary names a malformed boarding roster

When the boarding roster cannot be built (for example, carried damage that
does not fit), the server summary is
`boarding: { status: 'pending', reason: 'malformed-combat-roster', targets: [] }`
instead of an undamaged roster. The client changes:

- the GM listener parser accepts the optional reason;
- the type gains it;
- `GmWolfDecisionSummary` shows "The Wolf combat roster is malformed //
  review the attack record" in the Boarding group.

**Commits.** `02dfa8ecb` (RED: server, parser and component), `c91124c20`,
`d4a18cedb` (test fixture lint).

**Not done.** No rendered viewport inspection was done for findings 10 and
15. Component tests prove the option order and the new line. The new line
reuses the Boarding group's existing reason paragraph.

## Checks

| Command | Result |
| --- | --- |
| `npx vitest run --project functions` (whole project, before the last two lint and type commits) | 305 files, 5,852 pass |
| Focused files after the last commits (`wolfBoardingCallable`, `candidatePathsCallable`) | Pass |
| `npx vitest run --project unit` on `GmAwayMissionLifecycleWorkspace.test.tsx`, `GmWolfDecisionSummary.test.tsx`, `src/lib/firestore.test.ts` | Pass |
| `npm run test:rules` (emulator row 10) | 7 files, 185 pass |
| `npm run security:threat-model` | Pass |
| `npm run lint` | 0 errors, the existing 23 warnings |
| `npm run build`, `npm run build --prefix functions`, `npm run typecheck:functions-tests` | Pass |
| `node scripts/check-bundle-size.mjs` | Pass |
| `npm run test:copy-consistency` | Pass |
| `git diff --check` against the integration branch | Pass |

**Not run.**
- `npm run test:ticker:browser`: no app chrome, joined route, session
  projection or global style changed. The parser change is the GM-only Wolf
  attack listener.
- Emulator or gameplay proof: the callable-level tests are the proof.

## Assumptions (fail-closed)

1. **A group with no ship in play holds its pursuit.** This covers destroyed
   ships, closed ships, or both (finding 3, #607).
2. **An all-destroyed or left-play target group never gets its Station
   repeat.** The repeat is settled with a recorded reason rather than blocking
   the cycles (finding 11).
3. **A ship that gave its Reactor counts as settled, not as an arrival.** If
   the Station never activates, the fleet succeeds only through another
   route's arrival (finding 1).

## Owner policy questions (recorded only; behaviour unchanged)

1. Station activation ends the game for every fleet group at once. The Ring
   and Nebula endings wait for every vessel to settle.
2. The facilitator drop-off may deliver to a ship in another fleet group.
   This lane only orders the mission's own group first.
