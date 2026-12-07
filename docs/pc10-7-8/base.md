# PC10.7 lane `base`: one full Base game (G1.1–G2.4)

Lane branch `lane/base-20261201`, built on `integration/pc10-7-8-20261201`
(0.5.89 candidate `90294d47d`) and reconciled with its tip twice (`f0dd44ad6`,
`4995d729e`). This lane adds one native runner and no product change:
[`scripts/test-pc10-7-base-game.emulator.mjs`](../../scripts/test-pc10-7-base-game.emulator.mjs).
No version, changelog, tracker, workflow, rules, Functions, store, threat-model
or package script is touched. With no functional change there is no RED/GREEN
pair; no product defect was repaired in this lane (two are reported below as
follow-ups).

Runner commits: `926836db6` (runner), `75337feaa` (GM debrief read; the
post-ending route), `175f14441` (an attack that opens on a later range).

## The accepted run

| | |
|---|---|
| Session | `0h3iyp7PS4tMU8lxjsRB`, created by `createSession` in this run, closed by `closeSession` in this run |
| Source | `4995d729e`, worktree clean; compiled Functions tree 240 `.js` files, sha256 `6a769a8c…19de1` |
| Runtime | Auth/Functions/Firestore emulators via `emulators:exec`, emulator row 4 (Auth 9139, Functions 5041, Firestore 8120, Eventarc 9339, Tasks 9539, Vite 5177), Vite dev server, installed Chrome 158 headless |
| Clock | Real. Started 21:12:56Z, ended 22:01:56Z; each Team Phase ran out on its own; no clock write |
| Result | `passed`, evidence kind `normal-authenticated-local-emulator-browser-full-base-game` |
| Log / evidence | `final2.log` and `final2/evidence.json` (+ 5 screenshots) under `/private/tmp/claude-501/-Users-emeraldpham-Documents-Minimal-Viable-Product-den-of-wolves-new-eden-console/f5ca5068-a774-4010-8b67-c5cc8914fcdd/scratchpad/base/` (temporary scratch; not committed) |
| Ordered actions | 698 callable calls in the evidence (607 HTTP, 91 through the two browsers' own Firebase SDK); 674 accepted, 24 expected refusals (20 "boarding not open" polls, 2 unaffordable Hydroponics skipped as at the table, 1 foreign scout read, 1 action on a just-destroyed ship) |
| Return | Wrapper exited; no listener on any row-4 port afterwards; browser errors 0; heartbeat failures 0 |

Cohort, reported separately:

| | Count |
|---|---|
| Auth accounts | 14 (13 players + 1 facilitator) |
| Active players | 13 |
| Facilitators | 1 (authenticated HTTP actor with the local GM access grant) |
| Real browsers | 2 Chrome contexts, joined through the ordinary landing page: Admiral, Shepherd Scientist |
| HTTP actors | 12 (facilitator + 11 crew) |
| Humans / physical devices | 0 / 1 |

Disclosed shortcuts, nothing else: the local GM access grant; the browsers'
setup seat claim and console open over HTTP with their own token (PC07 helper);
HTTP actors refresh their own emulator ID tokens through the Auth emulator
(the run passed one hour). The facilitator uses only ordinary controls: the
advance override, alert acknowledgements, mutiny recovery, failed-jump
adjudication, attack staging/declaration, election and crisis transitions.

Roster (assumption, recorded): six core ships need Dione, used from 12. At 12
there is no Executive Officer, and the product deliberately marks the AEGIS
Battle Sheet weapons unavailable without one (`weaponUnavailable` in the range
automation; `docs/PC07_TEST_INVENTORY.md`). A 12-player diagnostic confirmed the
printed Turn 1 attack then has no fleet choice at any range. 13 is the smallest
printed table where every battle-table choice has an owner (one Wolf agent).

Prerequisite checks (run before allocating, and again on the reconciled
source): `npm run test:proof-preflight` pass; `npm run test:pc10-base-proofs`
19/19; `npm run test:pc10-base-proofs:browser` 6/6 (election GM return and
ballot-delayed mount, maintenance readiness, research readiness);
`npm run test:proof-population-alert` 5/5; `npm run test:proof-redalert-browser` 1/1.

## G1.1 #322 Start the authentic Base full table

**Met.** `createSession` → `confirmSetup` (13 players, chart A locked, base,
`turnLimit` 6, Dione on) → ordinary joins (two through the landing page) →
GM casting → seat claims → `startGame` → Cycle 1. Every one of the 13 roles
resumed into its own role and console (`checks.g11Setup.roleEntry`, asserted);
`activeVesselIds` are the six core ships. Loyalties were the server's automatic
production default (12 Fleet Loyalists, 1 Wolf agent).

## G1.2 #323 Complete Base maintenance in that session

**Met.** Every usable ship ran its full printed lane (begin, storage, rations,
unrest, riot, reactor, production, bays, end) in all six cycles through its own
crew (the Admiral's AEGIS lane through the browser SDK). Rations and charges are
the crew's choices; dice, costs, production and riot damage are the server's.
Committed stock carried forward (e.g. Refinery 15 fuel after refining its 12 ore)
and interruptions were handed forward: 7 population alerts and 5 unrest alerts
acknowledged by the facilitator (including one raised mid-lane, which blocks the
next step until acknowledged), 5 mutinies resolved with an acting captain from
the ship's own seated officers ("if in doubt, reduce by 2"), and 6 crew fled
destroyed ships. Retained earlier evidence (six paid sequences at `aa1ff968`) is
not relied on; this run re-covers it in-session.

## G1.3 #324 Complete the Base jump in that session

**Met.** Cycle 1: all six crews jumped 0000 → 1413 with charged drives, paying
the printed short-jump fuel (AEGIS 4→2, Dione 3→1, Icebreaker 4→1, Shepherd
4→1, Quellon 3→1, Refinery 15→13); exact retries replayed. Cycle 2: engineering
shuttles fetched Refinery fuel (real 60 s transits, cargo load/unload). Cycle 3:
five ships jumped to the scouted 6837; the Icebreaker's damaged drive failed and
the facilitator adjudicated "nothing happens"; Cycle 4: the Icebreaker rejoined.
One fleet group throughout.

## G1.4 #325 Complete Base scouting in that session

**Met.** The Shepherd Scientist, from her browser, sent the Endeavour's
long-range scan to 6837; the server resolved it automatically to her private
result (D, Abandoned Explorer Outpost); the exact retry replayed; the Quellon
Explorer's read of it was denied (`PERMISSION_DENIED`). The fleet later used
that result as its Cycle 3 destination.

## G1.5 #326 Complete the Base mission in that session

**Met.** The arrival at 1413 created the server's opportunity; the facilitator
dealt it (Wing Commander leading, Icebreaker Miner and Quellon Explorer); each
participant read only its own hand (foreign hand read 403, through the
emulator REST API with that actor's own token), requested extra cards, the
leader distributed one per player per opportunity, the facilitator opened
discards, each discarded its lowest card and placed the rest. The last
placement resolved it on the server: A-1 31 vs 17 success (food 8), A-2 6 vs 24
failure. The leader dropped the reward at the AEGIS; mission `complete`.

## G2.1 #327 Complete Base combat in that session

**Met.** Cycle 1, the printed first-cycle attack (5 Assault Transports with 10 Wolf
Fighter Wings), staged, declared (exact retry replayed) and fought: launch owners
held their fighters, the Executive Officer passed Command and Control and fired
every eligible AEGIS weapon at long, medium and short range with server-locked
hits; the targeted crews committed their security teams at boarding. 9 Wolves
survived; damage landed on all six ships. Cycle 4, one later attack of 16+
capacity (the six surviving Fighter Wings, which the server requires to return,
plus 2 Cruisers, 2 Destroyers, 1 Assault Transport): long and medium fired,
short had nothing eligible and the server resolved it; Icebreaker and Shepherd
were destroyed.

## G2.2 #328 Complete Base deduction in that session

**Met.** Each crew member read only its own loyalty card (a foreign read was
denied). The Wolf agent (this run: the Wing Commander) committed Provide Intel;
the exact retry replayed. The server rolled the suspicion clue (increment 3, d6
3, total 6, tier "none", instruction "Nothing.") into the facilitator-only
disclosure; a crew member's and the Wolf agent's reads of it were denied (403).
With tier "none" the facilitator has nothing to pass on this time.

## G2.3 #329 Complete the Base crisis in that session

**Met.** Cycle 2: the facilitator fixed a presidential election policy (one
voter per ship, plurality, ship-population weighting) after acknowledging the
source alerts; six secret ballots were cast in the Team Phase (two from the
browsers; the exact retry replayed; voters see no ballot contents). After
Coordination opened the server tallied it (6 votes; Dione President re-elected,
Admiral Vice President); the member projection exposed no ballots or
identity-mapped votes. The election crisis went draft → delivered → debated →
resolved (exact retry replayed; capital 0 → 1, server-applied) → announced →
closed.

## G2.4 #330 Finish that Base game through debrief

**Met.** Advancing Cycle 6 committed the final-cycle ending (`source`
final-cycle, `result` completed). The frozen ledger: fleet population 139,750,
surviving ships 88,750 (AEGIS, Dione, Quellon), evacuated 23,100, lost 27,900,
final survivors 111,850. Both browsers displayed the Endgame evaluation with the
same final survivors; the Admiral pressed Continue by keyboard, landed on
Stations and consoles (`#/console`) with a visible "Review endgame evaluation"
control, and reopened the ending with it. The facilitator closed the session;
the facilitator and a member read the closed debrief (no group ids in the
member's), and after a reload the Admiral saw "Session closed after Cycle".

## Attempts (all in fresh sessions; none stitched)

| Run | Kind | Stopped at | Cause |
|---|---|---|---|
| diag1–diag2 | diagnostic, 12 players | planned stops | — |
| diag3 | diagnostic fast clock, 12 players | Cycle 2 election | AEGIS weapons unavailable without an EO (product policy); runner placed no mission cards; a stranded voter |
| diag4–diag9 | diagnostic fast clock, 13 players | various | runner only: mid-lane alert/mutiny, voter selection, returning-wing rule, a range closed by the server, a launch source eligible only after another decided; one launch blocked by another lane's process on port 5175 |
| diag10–diag11 | diagnostic fast clock | after the debrief | runner only: the post-ending route; the GM debrief read sent an extra field |
| final1 | real clock, `75337feaa` | Cycle 4 attack | runner: the attack opened at medium range (nothing at long) and the runner waited for long range. Session `g2nf5RggkCuGHNAZ70BN`, row 2; earns no credit |
| final2 | real clock, `4995d729e` | **passed** | session `0h3iyp7PS4tMU8lxjsRB`, row 4 |

Diagnostic fast-clock runs move only the Team Phase deadline (the earlier
runners' Admin write) and are labelled diagnostic in their evidence.

## Limits and unresolved acceptance

- The facilitator and 11 crew are HTTP actors; only the Admiral and Scientist
  are browsers. Their in-browser actions are SDK calls (AEGIS maintenance,
  scout, ballots) plus the ending, Continue, review and closed debrief through
  the UI. This is the existing two-browser testing boundary, not a GM-UI run.
- Vite dev server (React StrictMode), local emulators, no App Check: not
  production or deployment proof.
- The Wolf clue rolled tier "none", so no clue was delivered to a player.
- G3 (extra GMs, dropout/recovery, sparse roster) is not attempted.

## Assumptions

- 13 players (above).
- Ration, charge, cargo and ballot choices are a simple runner policy standing in
  for the players; the facilitator's attack sizes follow the guide (Turn 1
  printed attack; one later attack of 15–24 capacity).
- Failed jumps are ruled "nothing happens"; mutinies reduce unrest by 2.

## Follow-up candidates (not filed)

1. **Pursuit is reduced once per moving ship, cumulatively.** Rules: pursuit is
   +2 per turn and −1 per system the fleet is away from 0000, recalculated. The
   product subtracts the destination depth for every ship that jumps (six ships
   to depth 1 took 2 → 0; at Cycle 3, 4 → 2 → 0 instead of 6 − 2 = 4). Pursuit
   stayed at 0–2 all game. Non-blocking for these tickets; affects attack
   pressure and the failure ending. Shared session state: needs review.
2. **Command and Control "unavailable" after targeting always reports
   `no-current-executive-officer`**, even when an EO is present and C&C was only
   uncharged (decision summary projection). GM-facing label only.
3. **Owner rules decision: who holds the AEGIS Battle Sheet at 8–12, 14 and 16
   players.** The product's fail-closed reading leaves the fleet no weapons in
   the printed Turn 1 attack at those counts.
