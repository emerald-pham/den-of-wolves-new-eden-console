# PC10.8 lane `capy2`: the same Capybara session to the Deep Nebula ending, recovery, GM races and isolation

Lane branch `lane/capy2-20261201`, built on `integration/pc10-7-8-20261201`.
Tickets: H1 #125, H2 #126, V2 #117, H3.1–H3.3 #334–#336 (parent H3 #127)
and C5.1–C5.5 #315–#319 (parent C5 #88). Owning prompts P642 (H1–H3),
P648 (V2) and P585 (C5). The C4A, C4B and C4 tickets (#303–#314) were met by
lane `capy` (`docs/pc10-7-8/capy.md`); this lane replays them as the prefix of
one longer session and does not re-claim them.

Accepted readings carried from lane `capy` (orchestrator, 2026-12-01), recorded
here as assumptions: C4A.4's "one real Fighter Bay path" is the charged Fighter
Bays launching at the combat table; C4.2's "its ordinary paid jump" is met by
the ordinary paid jumps of the ships that can jump.

## How the proof runs

Two runners, both on this worktree's emulator row 9 (Auth, Functions and
Firestore emulators, with the row's own Eventarc 9389 and Cloud Tasks 9589
ports), the ordinary Vite app and installed Chrome.

1. `scripts/test-pc10-8-capybara.emulator.mjs` (lane `capy`'s runner,
   extended). One fresh session plays C4A → C4B → C4 (cycles 1–2) exactly as
   before, then continues the **same session** through H1/H2/V2 and H3.3:
   - Cycle 3: maintenance, then every ship's own crew long-jumps it to the Deep
     Nebula at 0408 (chart A, site O). Two scanners scan it (two marks).
   - Cycle 4: the facilitator and the additional facilitator race the cycle
     advance. The Capybara Recycler, in real Chrome, makes the first attempt
     through the crew panel's own button: with two marks and no earlier loss a
     d6 cannot reach 9, so the Capybara is lost. The Recycler reloads and its
     exact retry replays the loss; a fresh request is refused. Every scanner
     still in play scans again.
   - Cycle 5 (6 if the bonus is not yet certain): every scanner scans; once
     the hidden bonus plus the loss makes 9 certain, each remaining ship's own
     crew attempts. The last attempt settles the fleet and freezes the debrief.
   - Entitled debrief reads (crew and facilitator), both facilitators race
     `closeSession`, then closed-history reads.
2. `scripts/test-pc10-8-capybara-sparse.emulator.mjs` (new). H3.1 and H3.2 in
   the smallest legitimate cohorts: a four-player Capybara table (two Chrome
   members, two HTTP crew, one facilitator, no Press, no extra GM) through an
   all-player outage, then a zero-occupied Capybara table.

Shared helper change: `scripts/pc07-authenticated-session.mjs` gains
`occupiedRoleIds` (a sparse table: the confirmed roster keeps every configured
role, only the listed roles are cast). No package script was added.

Disclosed shortcuts of the long runner, beyond lane `capy`'s four (local GM
access grant; setup seat claim and console open over HTTP; consoles by deep
link; the runner reads a mission hand with the admin SDK to choose cards):

- **Facilitator provisioning** for the Nebula continuation, through the GM
  console's ordinary controls only: `applyShipCounterSteps` (at most twelve
  clicks per batch) tops each live ship up to full (level 2) rations before
  maintenance and to one long jump of fuel in Coordination, and holds unrest at
  5 if it is above 5; `repairAllShipDamage` repairs a ship whose Jump Drive or
  Reactor is damaged (before maintenance, or after its riot step). The printed
  fleet cannot carry ~190 fuel of long jumps; this is the preserved candidate's
  documented approach ("ordinary visible GM resource buttons"). Every use is
  in the evidence (`provisioning`).
- HTTP actors' ID tokens are refreshed through the Auth emulator's ordinary
  refresh endpoint (browsers through their own SDK) after 25 minutes.
- The runner reads `serverState/nebulaJumps`, `deepNebulaScans` and the
  session's stored `debriefSnapshot` with the admin SDK to check the private
  calculation against what each audience was shown. It writes nothing.

## Accepted runs

**Long runner, run r2** (accepted): session `wzVK6YfBKnk4xdUamEEz` (local
project `demo-dow-pc10-3-reconnect`), source `2b8ccd956` (clean tree; the
lane merged with integration tip `eecd5087b`), `devClock: false`, row 9,
installed Chrome 158 (2 contexts). Cohort: 23 Auth accounts (20 core roles,
1 optional Press Officer, the facilitator and 1 additional facilitator); 20
active players; 2 browsers (Capybara Captain, Capybara Recycler); 0 humans;
1 physical device. Started 22:48:54Z, finished 23:28:53Z; every Team Phase
ran on the real clock (10 minutes in cycle 1, 5 minutes after). 0
outcome-unknown resends, 0 heartbeat failures before the close, 0 browser page
errors. The runner closed both contexts, Chrome and Vite, and the wrapper
stopped the emulators; no listener remained on any row-9 port. Run log,
evidence JSON and screenshots: lane scratchpad `capy2-r2/` (`run.log`,
`evidence.json`, `c4b*`/`c43*` console shots, `v2-capybara-loss.png`,
`v2-capybara-after-reload.png`, `v2-captain-debrief.png`,
`v2-recycler-debrief.png`).

**Sparse runner, run s1** (accepted): see H3.1 below.

All twelve C4 children were met again inside r2 (per-ticket statuses in the
evidence); their acceptance stays with lane `capy`'s r6. In r2 attack 1
destroyed the Quellon (8 damage) and the Capybara took 5 and survived; the
cycle-2 jump to 6837 was made by the AEGIS, Refinery 124 and Capybara, and the
other ships stayed at 1413 (fuel or a damaged drive).

## Defect found and fixed: a ship lost in the Nebula stranded its docked craft

Dev attempt a5 (dev clock, same flow) preserved the exact failure: after the
Capybara was lost in the Nebula in cycle 4, the facilitator's cycle advance was
refused with "Every enabled shuttle must be docked or validly retained from a
destroyed host before the next Team Phase." The Macaw and Boa (and any craft
docked there) stayed in `shuttleDockings` at the lost ship: the Nebula loss set
`destroyed: true` but, unlike every other destruction path, never applied the
#611 destroyed-host craft route. The lost ship's crew cannot fly them (their
consoles closed), so the game could not reach another Team Phase. Evidence kept
in the scratchpad (`capy2-dev-a5-preserved-shuttle-failure/`).

- `04db2ad16` test only, RED: `nebulaJumpCallable.test.ts`, "A ship lost in
  the Nebula hands its docked craft to the destroyed-host route > keeps a held
  shuttle with its holder, off the lost ship's dockings". Observed failing: the
  docking `{ pallas, aegis }` was still there.
- `1d30da6e3` fix: `attemptNebulaJump` (`functions/src/index.ts`) computes
  `retainedShuttleTransitionForDestruction` for a lost ship (living hosts of its
  fleet group, closed ships excluded), writes `destroyedHostShuttlePatch`,
  deletes the retained craft's departure and transit-chain records and writes
  the GM-only unheld-craft audit, exactly as `addShipDamage` does. A reached
  ship is not destroyed and is unchanged.
- Seam: the existing mocked-Firestore callable fixture for `attemptNebulaJump`
  (catches the missing craft transition in the committed write; misses real
  Firestore and the cycle advance, which the native runs a6–a8 and the
  acceptance run cover). Chosen without an owner round trip, as the brief
  directs.
- Checks: the suite file 42/42; with `retainedShuttles`, `shipDamageCallable`
  and `candidatePathsCallable` 4 files / 177; `npm run test:functions` 306 files / 5991 tests on the final tip.
- Changed callable (deploy surface): `attemptNebulaJump`. Shared session
  state (shuttle dockings, control, retained craft). Needs the orchestrator's
  independent risk review.
- Rules reading: the rules skill (O — Deep Nebula) says a failed ship is gone
  for good and is silent on craft docked aboard. Fail-closed reading
  (assumption below): the craft take the route every destroyed ship's craft
  takes (held craft stay with their holder as retained, unheld craft park on a
  living ship of the group), rather than vanishing.

## H1 #125

**Status: met** (r2, cycles 1–2, the same session as H2/V2).

- The actual full table: 20 core Capybara roles on 20 accounts (base ships'
  roles plus the Capybara Captain and Recycler) started with the expansion;
  the optional Press Officer was claimed by its own account and stayed outside
  `activeRoleIds` and the counted roster (`playerCount` 20, Wolf count 2 by the
  20-player rule); the additional facilitator did not change roster or Wolf
  math. Base and expansion identities stayed separate (the expansion
  `capybara` vessel and its Macaw/Boa; no `capybara-small`).
- One facilitator ran every procedure (the additional facilitator acted only in
  the H3.3 races): maintenance of all seven ships by their own crews,
  production with Scrap, Macaw dismantling with distinct consent, the Boa
  reclamation choice, the arrival mission (deal, cards, resolve, delivery with
  the Boa Scrap), the first attack with the Scrap pickup and Macaw repair, the
  partitioned jump and the reconnect — the C4A/C4B/C4 stages, all `met` again.
- The real session and its ordered action evidence carry into H2 unbroken:
  `evidence.steps` (ordered stage records) and `evidence.calls` (every
  callable, actor role, path and status) of r2; nothing synthesized.

## H2 #126

**Status: met** (r2, cycles 1–6, one session).

- d8 targeting and combat: attack 1 rolled the expansion ring (receipt ring of
  seven ships, only 8s rerolled; C4.1 checks), with the charged Fighter Bays
  launched.
- Jump: cycle 1 every ship to 1413, cycle 2 the able ships to 6837 with a
  facilitator partition, cycle 3 every surviving ship's own crew paid one long
  jump to the Deep Nebula at 0408 (AEGIS 6 from 6837, Dione 8 and Icebreaker 12
  and Shepherd 12 from 1413, Refinery 124 8 and Capybara 12 from 6837). The two
  fleet groups both arrived and kept their groups.
- One candidate path to a committed result through entitled actions: scans by
  the Shepherd Scientist (Endeavour) and the Wing Commander (Starlight) each
  cycle (the Hummingbird's Quellon was destroyed), the Capybara's loss, then
  every remaining ship's own crew attempt in cycle 6. The last attempt
  (Refinery 124) settled the fleet: `phase: 'debrief'`, `gameOutcome`
  `{ result: 'success', cause: 'candidate-complete', candidateCode: 'O', cycle: 6 }`.
- One facilitator ran the automatic procedures; no result was computed by
  hand. Its explicit provisioning (assumption 2) was 57 recorded control uses:
  104 fuel, 135 food and 111 water in counter batches and 4 full repairs (and
  the H3.3 Scrap click returned), no unrest hold needed. Each crew attempt was
  resent with the same request id and replayed.
- The expected projection waits stayed bounded (every wait has a timeout and
  names its condition; none expired).

## V2 #117

**Status: met** (r2, cycles 3–6, the same session).

- **Hidden scout bonus, protected:** after the cycle-3 scans the facilitator's
  private workspace read `scoutModifier 2, priorLosses 0, threshold 9`; the
  Recycler's own workspace read (browser SDK) had no `private` block and no die,
  total, modifier, loss or threshold field (keys: coordinate, cycle, edition,
  groupId, sessionId, ships, type). Every crew attempt reply was checked for the
  same fields.
- **Loss, original actor, reload and retry:** in cycle 4 the Recycler clicked
  the crew panel's "Attempt CAPYBARA long jump // 12 fuel" in Chrome. Server
  calculation: die 3 + 2 + 0 = 5 < 9 → `lost`, fuel 12 spent. The Capybara was
  destroyed with 0 survivors, its closure `lost-in-nebula` records the 13,000
  aboard, the fleet stayed `active`, and the Capybara crew got the
  lost-in-the-Nebula escape screen. The Recycler reloaded; its exact retry
  (the request the panel sent) replayed `lost` with no change to the attempt,
  fuel or revision; a fresh request was refused ("An active role aboard this
  ship is required.") and re-rolled nothing. The craft docked at the Capybara
  took the destroyed-host route (the fix above), so cycle 5 began.
- **Later bonus on real attempts:** two scanners per cycle raised the private
  modifier to 4, 6, then 8 in cycle 6; with the earlier loss, every remaining
  attempt was certain (8 + 1 + 1 ≥ 9). AEGIS (die 2, total 11), Dione (1, 10),
  Icebreaker (6, 15), Shepherd (3, 12) and Refinery 124 (2, 11) each `reached`;
  each crew paid its printed long-jump fuel.
- **Fleet-success policy:** the session stayed `active` after every attempt but
  the last; the last settled the fleet (Quellon destroyed in combat, Capybara
  lost, five ships reached): success O. Survivor outcome: fleet 184,000,
  surviving ships 153,500, evacuated 6,510 (Quellon's pods), lost 23,990,
  final 160,010; surviving ships AEGIS, Dione, Icebreaker, Refinery 124,
  Shepherd; lost or destroyed Capybara, Quellon.
- **Debrief agrees with committed state:** the frozen `debriefSnapshot`
  (candidate O, groups fleet-1 and fleet-2) has one `nebula-jump` step per
  attempt with the same result as `serverState/nebulaJumps`, and the Capybara's
  `lost-in-nebula` loss. Entitled reads during `debrief`: the Executive Officer
  and Shepherd Scientist read their own group's debrief with no die face. After
  the close (H3.3), the original facilitator's closed-history read carried the
  6 GM-only die faces; the Executive Officer's carried none. Both Chrome
  members rendered the endgame dialog ("Candidate O completed in Cycle 6",
  path with the Capybara lost and the reached ships; `v2-*-debrief.png`).

Retained, not redone: N1.1–N2.2 and Y2.1–Y2.2 callable and native evidence
(lane `nebula`), the debrief domain (lane `debrief`), and #609's mixed-route
explanation (lane `endings`).

## H3.1 #334

**Status: met** (sparse runner, accepted run s1: source `2b8ccd956`, clean
tree, row 10 through this lane's C5 sub-worktree checked out at that commit,
Chrome 158, 22:50:01Z to 22:53:14Z; evidence `capy2-sparse-s1/`).

Two fresh Capybara sessions, each confirmed with the full 20-role Capybara
roster on chart A, with no Press and no additional facilitator (P642: "no extra
GM or Press participant is required"):

- **Sparse real roster** (session `uTszqY56Rq4ru6g8meO9`): four occupied core
  roles (Capybara Captain and Capybara Recycler in Chrome, Executive Officer
  and Shepherd Scientist over HTTP) and one facilitator. The start receipt has
  `playerCount` 20, `wolfCount` 2 (rule `two-wolves-at-14-20`),
  `eligibleRoleIds` exactly the four occupied roles, two Wolves selected from
  them, `resultCount` 4 and loyalty source `automatic-default`: no holder or
  loyalty was invented for the sixteen open roles. The table then continued
  with the people present: the Recycler ran the Capybara's maintenance, the
  returning members opened Coordination themselves (`beginOpenAirspacePhase`
  from the Recycler's app) and the Recycler completed a Boa Scrap transfer
  (Boa Scrap 0 → 1, Capybara Scrap 3 → 2). The Wolf assignment and loyalty
  census documents were byte-identical before the outage and after the
  continuation; the absent facilitator, Executive Officer and Scientist stayed
  disconnected with their seats open.
- **Zero eligible Wolves** (session `YuhqQQLjMLbL1H09YrC4`): no occupied core
  role. `startGame` committed with `eligibleRoleIds` `[]`,
  `selectedWolfRoleIds` `[]`, `resultCount` 0 (the `wolf-assignment` secret
  holds `roleIds: []`, visible to the facilitator only); the facilitator's
  ordinary `advanceTurn` then moved the empty table to cycle 2 and assigned no
  Wolf.

Retained, not redone: L3.3's base-game sparse continuation
(`scripts/test-pc10-3-all-player-disconnect.emulator.mjs`) and lane `capy`'s
C4.3 full-table dropout (two crew leave and resume, r6).

## H3.2 #335

**Status: met** (same run s1, sparse session). Only the expansion boundaries
L3/T2 left open were covered: Capybara craft stations, a Capybara draft, a
Capybara resolved result, and the all-player clock in an expansion session.

- **All-player clock hold:** every member went silent (HTTP keep-alive
  stopped, both browsers lost the backend). After the real 45 s lease the
  compiled `expireStalePlayers` handler expired all five (facilitator
  included), released every seat and held the Team Phase with
  `timerPause.reason: 'empty-session'` and 46,519 ms remaining; the hold did
  not run while everyone was away, past the cached deadline. One `paused` event.
- **Original actor, station and clock on return:** the Recycler reloaded while
  offline (cached view), then the backend returned: it was live again at its
  own seat **and its own station** (`activeConsoleRoleId: capybara-recycler`,
  the Boa route), the hold released once and the deadline moved by the held
  time (51,845 ms; the resumed window is the held remainder, not a restart).
  The Captain's later return left the same deadline and no second `resumed`
  event.
- **Resolved result and server dice:** the exact retry of the Recycler's last
  committed maintenance step replayed (`replayed`) and wrote nothing; the
  stored results (unrest and riot dice) and charges were unchanged.
- **Safe draft:** the Boa Scrap transfer drafted before the outage (Resource
  Scrap, Amount 1, not sent) was still in the Recycler's form after the outage
  and reload, and the ordinary "Load shuttle" then committed it once.
- Screenshots: `h3-recycler-returned.png`, `h3-boa-transfer.png`.

Retained, not redone: L3.1 (lane `sessfix`, per-role drafts and station
reselect, jsdom route tests and real-browser station-loss proofs), L3.2/T2.3
(base all-player disconnect proof), T2.1/T2.2 (station loss 10/10, role
reassignment 10/10). This run adds the expansion craft route and draft that
those did not include; it does not repeat their base-game coverage.

## H3.3 #336

**Status: met** (r2, the same session; the additional facilitator is a
separate Auth account with its own claimed instance and heartbeat).

| Race (same moment, distinct request ids) | Facilitator | Additional facilitator | Committed state |
|---|---|---|---|
| Capybara Scrap counter click, same expected revision 4 (cycle 3) | committed | `stale` | Scrap 1 → 2 once (then returned with one ordinary click) |
| `advanceTurn` from cycle 3 | committed | refused: "The cycle changed. Wait for the live update and try again." | cycle 4 once |
| `closeSession` of the debriefed session | `committed: false` | `committed: true` | `closed` once; the frozen debrief unchanged |

**Reconciliation against P642.** One facilitator ran both Capybara roles,
Scrap, Macaw, Boa, d8 targeting, mission, combat, jump and one candidate path
(H1, H2: r2); the optional Press stayed independent (H1); an additional-GM race
cannot double-mutate (this ticket); the full-table scenario is kept (r2) and
continuation with the confirmed available roster, dropout and recovery across
non-GM roles are proved (C4.3 in r2; H3.1, H3.2 in s1); real-roster Wolf
assignment including zero eligible Wolves, with no extra GM or Press required
(H3.1); resolved choices and random results, safe drafts, current station
authority and all-player timer pause/resume survive reconnect without reset or
duplicate effects (H3.2; Nebula retry in V2). Gaps: production deployment, CI
and App Check (orchestrator), and the facilitator-provisioning reading
(assumption 2).

## C5 base and expansion isolation (#88, P585): how this slice was proved

Branch `lane/capy2-c5-20261201`, cut from `lane/capy2-20261201` (`79e5b522f`) and
merged with `origin/integration/pc10-7-8-20261201` at `1e8d0fc10` (pushed).
A worker sub-lane of `capy2`, merged into this lane. It ran no gameplay.

The two vessels are separate definitions: the base small ship `capybara-small`
(availability `base-small`, the `capybara-small-captain` replacement role) and
the expansion ship `capybara` (`capybara-captain`, `capybara-recycler`, Macaw,
Boa, Scrap and the d8 ring). Both display as "Capybara". A session selects one:
`expansion: 'base'` admits only the small ship, and `expansion: 'capybara'`
puts the expansion ship in `activeVesselIds`. So each child is the same
question: can one definition's roles or state load in a session that selected
the other?

Method: list the tests that already prove each child (they stay where they
are) and add tests only where a boundary had none. Each new characterisation
test was shown to fail under a local mutation, which was then discarded (named
below). One real isolation defect was found (C5.2), fixed test-first.

Commits (in order): `5aa8fe229` (test, RED), `2ab772695` (fix), `1404ed6ad`,
`8e2e25a5f`, `22b829ed8`, `8c07d232f` (tests), `1e8d0fc10` (integration merge).

Commands on the merged tip `1e8d0fc10`:
- `npm run test:functions`: 306 files, 5970 tests passed (it typechecks first).
- `npm run test:rules`: 7 files, 187 tests passed, on emulator row 10.
- `npm run lint`: 0 errors (23 existing warnings).
- `npm run build` and `npm run build --prefix functions`: both passed.
- `git diff --check` against the integration branch: clean.

Before the merge, the same suites passed (5961 functions tests, 186 rules
tests), and so did 15 cited client test files (454 tests). Row 10 was claimed
with `npm run emulators:configure -- auto`. `emulators:exec` stopped it, and
none of its ports were listening afterwards.

## C5.1 #315

**Status: met at the evidence class below (unit, callable and rules; not gameplay).**

New test: `functions/src/crewAccess.test.ts`, "never gives the base small-ship
Capybara Captain station authority on the expansion Capybara" (`1404ed6ad`).
It checks that `shipForRole('capybara-small-captain')` is undefined, that
`capybara-captain` maps to `capybara`, and that `canOperateRole` is false in
both directions. Mutation, then discarded: `shipForRole` also accepts any
`*-captain` id outside `ROLE_IDS`. The new test failed ("expected 'capybara' to
be undefined") while the 3 existing tests passed.

Existing tests that already prove the rest (kept where they are):
- `functions/src/replacementRoles.test.ts`, "keeps extra-ship availability
  separate from the canonical core roster": the base Captain role is available
  in base mode and refused in capybara mode.
- `functions/src/extraShipAdmission.test.ts`, "admits base Capybara only in
  enabled base mode" and "rejects a mixed Capybara mode in the core roster or
  small-ship state".
- `functions/src/roleBriefs.test.ts`, "keeps distinct Capybara duties and one
  shared S.A.N. objective in recipient-only briefs".
- `src/data/replacementRoles.test.ts`, "...hides base Capybara outside base mode".
- `src/data/extraShipCaptainWorkspaces.test.ts`, "never imports expansion Scrap
  or another vessel action into the base Capybara workspace".
- `src/components/ExtraShipCaptainWorkspace.test.tsx`, "keeps the expansion
  Capybara out of the base small-craft movement workspace".
- `src/routes/RoleBrief.test.tsx`, "withholds base Capybara procedures when the
  session selects the expansion Capybara".
- `src/components/AwayMissionStartPanel.test.tsx`, the two Capybara Captain
  offer tests.
- `src/routes/SessionMode.test.tsx`, "does not surface the expansion ship from a
  base roster with Capybara enabled".
- `src/data/vesselTemplates.test.ts`, "keeps the base small-ship Capybara
  separate from expansion Capybara".

Read pair: see "Authenticated read pair" below.

## C5.2 #316

**Status: met. One defect was found and fixed (it needs independent risk review).**

Defect: a base session's fleet survivor transmission counted the expansion
Capybara's printed 20,000 survivors. `fleetShipSurvivorPopulation` in
`functions/src/index.ts` adds every entry of `INITIAL_SHIP_SURVIVORS` unless
`capybaraEnabled === false`. A base session has `capybaraEnabled: true` and no
`capybara` vessel. A probe on a composed 8-player base session showed stored
`shipSurvivors` totalling 122,500 but an opening announcement of 142,542.

- RED (`5aa8fe229`): `functions/src/sessionComposition.test.ts`, "C5 base and
  expansion Capybara isolation > opens a base session with its own fleet
  survivors, never the expansion Capybara population". It was observed failing
  with 142542 where 122542 was expected. The expected value comes from the
  printed starting populations, largest first: 40,000 on Icebreaker, 30,000
  each on Shepherd and Quellon, 20,000 on Refinery 124 and 2,500 on AEGIS, which
  total 122,500, plus the fixed 42 for a round total.
- Fix (`2ab772695`): ships outside the session's stored `activeVesselIds` are
  skipped. A legacy session with no stored roster keeps its earlier
  printed-fleet total, so `maintenanceCallable.test.ts`, "commits one
  server-owned Coordination completion announcement..." (expects 242,541, a
  fixture with no stored roster) is unchanged and still passes. No existing
  test was edited.
- Behaviour change: in base and no-Capybara sessions, every
  `advanceTurnInTransaction` (start and `advanceTurn`) now announces 20,000
  fewer survivors, and `fleetSurvivorPopulationAdjustment` is computed from the
  same corrected total. This is player-facing.

Existing tests for stores and damage (kept where they are):
- `functions/src/sessionComposition.test.ts`, "denies inactive ship counters to
  a GM while allowing active expansion counters": `adjustShipResource` with
  Scrap on `capybara` is refused in a base 8 session and allowed in an
  expansion 19 session. Damage counters use the same `readShipCounterCommand`
  active-vessel gate.
- The same file, "projects create, join, and resume composition maps to the
  locked vessel set".
- `functions/src/createSessionCallable.test.ts`, "initializes the expansion
  Capybara ship and both expansion shuttles exactly once".
- `functions/src/smallShip.test.ts`, "runs only charged base Capybara production
  against the docked host ledger".
- `functions/src/baseCapybaraCargoTransfer.test.ts` (refuses expansion mode and
  a mixed expansion ship) and `baseCapybaraCargoTransferCallable.test.ts`
  (refuses wrong mode, unknown mode and mixed expansion ship).
- `functions/src/maintenance.test.ts`, the Capybara Advanced Hydroponics and
  Water Production Scrap yields (expansion only).
- `src/lib/firestore.test.ts`, "projects only a valid base Capybara cargo ledger
  for an admitted docked vessel".
- `tests/rules/firestore.rules.test.ts`: client writes to `shipResources.capybara`,
  `shipDamage.capybara` and `shipSurvivors.capybara` are denied.

## C5.3 #317

**Status: met at the callable level (not gameplay).**

New tests (`8e2e25a5f`):
- `functions/src/smallShipJump.test.ts`, "jumps the base small-ship Capybara
  only while the session selects the base variant". In a base session, the base
  Captain's short jump commits with `fuelCost: 1` and host fuel 5 to 4 (the
  craft's own 1/1/2 profile, not the expansion 3/6/12). With the same craft
  state in a session that selected the expansion Capybara, it is refused with
  `failed-precondition`, nothing is written, and host fuel stays 5. Mutation,
  then discarded: remove the `isExtraShipStateMapValid` check in
  `smallShipState`. The jump then committed, and only this test failed (16
  others passed).
- `functions/src/jumpCallable.test.ts`, "refuses to jump or move the expansion
  Capybara in a base session, without writes". The fixture is a base roster
  with Capybara enabled. `jumpShip` and `moveShipToLocation` on `capybara`
  reject with "not active in this session", with no update, set or roll.
  Mutation, then discarded: remove the active-vessel check in
  `readShipCounterCommand`. The jump then resolved (`not-charged`). This test
  failed, and so did the existing counter test above.

Existing tests: `functions/src/jumpDrive.test.ts` covers the separate fuel
bands (`capybara` 3/6/12, `capybara-small` 1/1/2). `jumpCallable.test.ts` "blocks
a core host from carrying mission-bound capybara-small through a jump" covers
committed group state. `src/components/SmallShipOperations.test.tsx` "keeps the
base Capybara Jump Drive selector unavailable when the expansion ship is
active" and `SmallShipJumpWorkspace.test.tsx` (#540) cover the UI.

Limit: the small-ship jump harness stubs `requireSmallShipMode`. The new test
proves the module's own admission-map guard, not the second production mode
guard in `index.ts`.

## C5.4 #318

**Status: met by existing evidence. No new test was needed; the read pair covers the craft-owned private record.**

Targeting:
- `functions/src/wolfAttackDeclarationCallable.test.ts`, "uses the configured
  expansion target ring when full Capybara is active" and "records
  declaration-time base mapping, expansion rerolls, and excludes the small
  Capybara".
- `functions/src/wolfAttackTargetRing.test.ts`: a ring containing
  `capybara-small` throws "unsupported target vessel".
- `functions/src/wolfCombatMath.test.ts`, "uses expansion d8 result 7 for
  Capybara and rerolls result 8".
- `functions/src/wolfCommanderRerolls.test.ts`, "...keeps printed Capybara 8
  rerolls separate".
- `src/components/GmStarmapModule.test.tsx`, "keeps an enabled toggle from
  plotting Capybara outside the canonical expansion roster".

Craft:
- `functions/src/craftOwnership.test.ts`, "adds expansion craft only when both
  Capybara roles are active".
- `functions/src/awayMissionCraftSnapshot.test.ts`, "binds the Capybara Captain
  only for the base Capybara admission" and "...keeps Capybara separate from
  carriers".
- `functions/src/awayMissionCallable.test.ts`, "admits a current base Capybara
  Captain and snapshots its participant craft separately from carriers".
- `functions/src/macawRepairCallable.test.ts`: "Capybara is disabled" and
  "Captain role is lost" both fail closed.
- `functions/src/boaRecyclingCallable.test.ts`: wrong role and lost Recycler
  role are refused.
- The base cargo transfer refusals listed under C5.2.

## C5.5 #319

**Status: met at the callable level (not gameplay).**

New test (`22b829ed8`): `functions/src/startCallable.test.ts`, "keeps a base
13-player roster at one Wolf and 13 counted players with %s Press and an extra
GM", for claimed, unclaimed and disabled Press. A base roster at 13 sits on the
Wolf-count edge, so a counted Press holder or GM would make two Wolves. The
test checks: `playerCount` 13, `wolfCount` 1, rule `one-wolf-at-8-13`,
`excludedGmCount` 2, `resultCount` 14 (claimed) or 13, a 13-role roster with no
Capybara role, 14 or 13 loyalty secrets, and none for either GM uid. The test
helper `provisionProductionRoster` now also accepts a count of 13 (test-only
widening; no existing case changed). Mutation, then discarded: the start path
passes `playerCount + claimedPressPlayerUids.length` to
`deriveRoutineWolfAssignment`. The claimed case failed and 143 others passed.

Existing tests on the expansion side, plus readiness and loyalty:
- `startCallable.test.ts`: "starts the exact 20-player matrix with a claimed
  optional Press 21st and extra GM", "casts distinct private Capybara briefs
  once at 19/20 players despite optional Press and extra GM", "keeps an
  unclaimed/disabled Press from adding a third Wolf or a core seat", "excludes a
  stale/disconnected extra GM from private setup recipients", "rejects a third
  explicit Wolf even with optional Press as the twenty-first participant" and
  "keeps a claimed Press outside core readiness but requires its own private
  loyalty beside extra GM instances".
- `functions/src/wolfAssignment.test.ts`, "never adds Press..." and "can select
  claimed Press without increasing the Wolf count at 8/13/14/19/20".
- `functions/src/gameSetup.test.ts`, "keeps an enabled Press holder and
  multiple GM instances outside core readiness and vessel math" and "excludes
  connected GM-only observers from core and Press readiness counts".
- `functions/src/gmSessionCallable.test.ts`, "adds a post-start GM to the
  existing Wolf assignment audience without replacing its secret".
- Retained gameplay evidence (capy lane accepted run r6, `docs/pc10-7-8/capy.md`):
  an expansion table with 1 Press and 2 facilitators, Wolf count at the
  20-player value.

### C5 authenticated read pair (C5.1, C5.2, C5.4 boundary)

`tests/rules/firestore.rules.test.ts`, "permissioned dismantling target inbox >
Macaw Scrap dismantling > keeps the expansion Capybara inbox from the same-name
base small-ship Captain and from a base session" (`8c07d232f`). It runs on the
Firestore emulator with authenticated contexts:
- Entitled: the expansion Capybara Recycler can read
  `permissionedDismantlingInboxes/capybara`.
- Denied: a player holding the replacement role `capybara-small-captain`
  (display name "Capybara Captain") is refused.
- Denied: once the session selects the base variant (`expansion: 'base'`, no
  `capybara` vessel or roles), the same Recycler is refused.

Mutation, then discarded: add `capybara-small-captain` to the `capybara` entry
of `permissionedDismantlingRoleOwnsShip` in `firestore.rules`. Only this test
failed (185 others passed).

Limits: two independent rule checks (active vessel and active role) both deny
the base-session read, so removing only one of them is not detected by this
assertion. The pair covers this one ship-scoped private record. It is not an
audit of every rules path. This is emulator evidence, not production.

### C5 unresolved acceptance and limits

- P585 is a [PROVE] prompt. It requires this isolation to be proved through
  normal authenticated gameplay, including a base session and an expansion
  session with Press toggles and extra GMs. The C5 tickets' own testing
  boundary (rules and projection tests plus an authenticated read pair) is met
  above; no base-versus-expansion isolation scenario was played. The gameplay
  this lane did play is expansion-only: the full-table run (an enabled,
  claimed Press and an additional facilitator; Wolf count at the 20-player
  value) and the sparse runs (no Press, no extra GM). Base gameplay belongs to
  lane `base`. A played base/expansion pair stays open for P585.
- Sparse-roster continuation and recovery (P585 text): see H3.1 and H3.2.
- The C5.2 fix changes shared session state (the turn announcement and
  `fleetSurvivorPopulationAdjustment`) in `functions/src/index.ts`. It needs the
  orchestrator's independent risk review, a player-facing changelog note and
  release metadata (not done here, per the batch rules).

### C5 assumptions

- The fleet survivor transmission is a total of the session's own vessels. The
  commit that introduced it calls it the "server-owned fleet total", and it
  already excluded Dione when Dione is disabled. The base small-ship Capybara's
  2,000 is still not counted (it is not a core ship, as before); that is
  unchanged.
- Legacy sessions without a stored `activeVesselIds` keep the earlier total, so
  no existing fixture or stored session changes.
- A claimed Press holder stays eligible for the Wolf draw and holds private
  loyalty (IMPLEMENTATION_PLAN: "normal Wolf eligibility ... non-counting
  readiness"). C5.5 is read as: Press and extra GMs never change the counted
  roster, the Wolf count, readiness or GM loyalty.
- The test-first seams were chosen from the brief's testing boundary
  (callable, projection and rules tests plus a read pair). No owner was asked.

## Attempts

Development attempts of the long runner (`CAPY_DEV_CLOCK=1`: the Team Phase
deadline is moved into the past instead of waited out; diagnostic only, never
acceptance). Each is one fresh emulator on row 9 and one fresh session; the
run log and evidence of each stay in the lane scratchpad (`capy2-dev-aN/`).

| Attempt | Stopped at | Cause | Change |
|---|---|---|---|
| a1 | cycle 3, Icebreaker long jump `fuel-shortage` | the runner topped fuel up before maintenance, and the Reactor step burns fuel | runner: fuel for the long jump is provisioned in Coordination |
| a2 | C4B.3 Macaw repair refused ("A console already repaired this cycle cannot be selected again") | the runner offered the console the Macaw had dismantled that cycle | runner: skip consoles already in the Macaw's ledger for this host and cycle |
| a3 | cycle 3 Hummingbird scan refused ("Flee the destroyed ship...") | the Quellon was destroyed in attack 1 (a genuine outcome) | runner: scan only with scanners whose ship is still in play; scan again in later cycles |
| a4 | C4A.3 assertion: no cycle-1 Scrap Refinery production | a random cycle-1 maintenance outcome left the Refinery uncharged (not diagnosed further; the assertion message now records the lane) | runner: fuller assertion message; rerun |
| a5 | cycle 4 → 5 advance refused ("Every enabled shuttle must be docked or validly retained...") | **product defect** above | `04db2ad16`, `1d30da6e3` |
| a6 | complete | none | none |
| a7 | complete (both facilitators' `closeSession` replied `closed`) | the runner checked only that one reply succeeded | runner: assert exactly one `committed: true` |
| a8 | complete, on the merged integration tip `2b8ccd956` | none | none |

The sparse runner's development attempt d1 passed first time (on a tree with
an uncommitted runner change, so it is not acceptance).

Fresh acceptance runs (real clock, `devClock: false`, clean tree, one fresh
emulator and session each):

| Run | Source | Session | Result |
|---|---|---|---|
| r1 | `2b8ccd956` | `FWQRvhnDzuUFgJQqmpaP` | Stopped in cycle 1: attack 1 destroyed the Capybara (a genuine combat outcome; the runner's existing stop). Evidence `capy2-r1/`. |
| r2 | `2b8ccd956` | `wzVK6YfBKnk4xdUamEEz` | **Passed; accepted.** |
| s1 (sparse) | `2b8ccd956` | `uTszqY56Rq4ru6g8meO9`, `YuhqQQLjMLbL1H09YrC4` | **Passed; accepted.** |

## Follow-up candidates (not filed)

- **G1 Retained craft of a Nebula-lost ship have no live holder.** After the
  fix, the Macaw and Boa of the lost Capybara are retained by the Capybara
  Captain and Recycler, whose consoles are closed by the loss (escape state).
  They come back only through the facilitator's role reassignment. Same as any
  destroyed ship's craft today, so not blocking; worth a look if a lost
  Capybara should hand its craft to the fleet instead.
- **G2 The facilitator's live debrief read carries no die faces until close.**
  During `debrief`, `getCurrentMemberSession` gives the facilitator the
  member-shaped debrief (no `face`); the GM-only dice appear only in the
  closed-history audit (7 faces after `closeSession`). The dice stay readable
  in the private Nebula workspace meanwhile. Not blocking; a GM-console
  question for the debrief owner.
- **G3 Member fleet-group panel shows "positions unavailable" and a 429.**
  The Recycler's console after its reload showed "Current group positions are
  unavailable" and a `resource-exhausted` interception notice
  (`readFleetGroupNavigation`). This is lane `capy`'s F2, already a prepared
  candidate; seen again here. Not blocking.
- Lane `capy`'s F1 (dismantling consent stale on any session write), F3
  (lock timeouts at 23 accounts) and F4 (Boa fuel) were seen again in the
  replayed prefix; nothing new to add.

## Assumptions

1. Lane `capy`'s C4A.4 and C4.2 readings, accepted by the orchestrator (top
   of this file).
2. **H2 "without manual arithmetic"** is read as: every cost, roll, damage,
   bonus and settlement is the server's; the facilitator only makes explicit,
   recorded provisioning choices with the GM console's ordinary counter and
   repair controls (fuel for long jumps, full rations, a Jump Drive/Reactor
   repair, an unrest hold at 5). The printed fleet cannot carry the long jumps
   the Nebula needs within a 6-cycle game; this follows the preserved
   candidate's continuation. A reviewer may judge this provisioning too heavy
   for H2; it is listed in the evidence (`provisioning`).
3. **Long jump of any distance.** `jumpLengthBetween` prices any distance of 3
   or more as a long jump (existing product policy; the rules give no numeric
   band), so 1413 → 0408 (distance 6) and 6837 → 0408 each cost one long jump.
4. **Craft docked at a ship lost in the Nebula** take the destroyed-host route
   (held craft retained with their holder, unheld craft parked on a living
   ship of the group). The rules skill is silent; this is the existing rule for
   every destroyed ship, chosen over making the craft vanish.
5. The **first Nebula attempt is made a certain loss** by attempting with at
   most two scan marks and no earlier loss (6 + 2 < 9), and the **later
   attempts are made when certain** (marks + losses + 1 ≥ 9). The Home edition
   (default) applies. The hidden bonus is the server's committed scan-mark
   count, read only through the facilitator's private workspace.
6. The **lost ship is the Capybara** so that the original actor of the loss is
   a real browser member (the Recycler) using the crew panel's own button.
7. **H3.3** is proved by three races between the facilitator and the
   additional facilitator on expansion-session mutations: a Capybara Scrap
   counter click with the same expected revision, the cycle advance, and the
   closure of the debriefed session.
8. **H3.1's "zero-eligible-Wolf policy"** is the server rule in
   `deriveRoutineWolfAssignment`: Wolves are drawn only from occupied core
   roles (and a claimed Press), never invented, so an empty table starts with
   none.

## Commits, commands and limits

Commits (this lane and its C5 sub-lane):
- C5: `5aa8fe229` (test, RED), `2ab772695` (fix), `1404ed6ad`, `8e2e25a5f`,
  `22b829ed8`, `8c07d232f` (tests), merged at `1e8d0fc10`.
- Nebula craft route: `04db2ad16` (test, RED), `1d30da6e3` (fix).
- Runners and helper: `a77c9d35a`, `4c74a961c`, `691b1973d`, `f875ce746`,
  `f328f2fe7`.
- Integration merges: `2b8ccd956` (accepted runs' source), `2e60c1f5c`.

Commands on the final merged tip `2e60c1f5c`: `npm run test:functions` 306
files / 5991 tests pass; `npm run lint` 0 errors (23 existing warnings);
`npm run build`; `npm run build --prefix functions`; `git diff --check`
against the integration branch. Earlier, on
`2b8ccd956`: `npm run lint` (0 errors, 23 existing warnings), `npm run build`,
`git diff --check`; before that merge, `npm run test:functions` 306 files /
5971 tests. `npm run test:proof-preflight` passed before the first long run.
C5's sub-lane ran `npm run test:rules` (187) on its tip. No UI, copy, rules,
threat-model or package script changed in this lane, so no responsive, copy,
rules or ticker run was needed; the screenshots are evidence that the members'
consoles rendered the live session, not rendered UI acceptance.

The accepted runs are on `2b8ccd956`. The final merge `2e60c1f5c` brought
other lanes' changes (base runners, a boarding-support read fix, a read-only
drop-off read, docs); the long run was not repeated on it.

Evidence class and limits: authenticated local emulator gameplay (Auth,
Functions, Firestore, the ordinary Vite app, installed headless Chrome), not
production, App Check or deployment. Two of 23 accounts in r2 and two of five
in session B of s1 are real browsers; the other actors are authenticated HTTP
clients on the same callables. The facilitator provisioning, token refresh and
admin reads listed under "How the proof runs" apply; the sparse runner's
deadline move and expiry-handler invocation are disclosed in its header. The
game ran to the Deep Nebula success and its closed debrief; V1/V3's other
endings are not in scope.

Deployment surfaces: changed callables `attemptNebulaJump` (craft route, this
lane) and every path through `advanceTurnInTransaction` (`startGame`,
`advanceTurn`; the C5.2 survivor total). No new callable or trigger, no
`firestore.rules`, threat-model or deploy-consumer change. Shared hotspots:
`functions/src/index.ts` (both fixes), `scripts/pc07-authenticated-session.mjs`
(the sparse option). Both fixes need the orchestrator's independent risk
review; the C5.2 fix is player-facing (20,000 fewer announced survivors in a
base session) and needs a changelog note from the orchestrator.

Owned resources: emulator row 9 (this worktree) and row 10 (the C5 sub-worktree
`dow-worktrees/lane-capy2-c5`, left detached at `2b8ccd956`) have no listener;
both stay reserved until their worktrees are removed.
