# PC10.8 lane `capy`: Capybara vertical C4A, C4B and C4

Lane branch `lane/capy-20261201`, built on `integration/pc10-7-8-20261201`.
Parent briefs: [C4A](../pc10-tickets/12a-c4a.md) (#86),
[C4B](../pc10-tickets/12b-c4b.md) (#87) and [C4](../pc10-tickets/12-c4.md)
(#85); owning prompt P584. The whole sequence ran in one fresh authenticated
session per attempt. Nothing was stitched from another session.

## How the proof runs

`scripts/test-pc10-8-capybara.emulator.mjs` (new). Claim a row with
`npm run emulators:configure -- auto`, then run
`node scripts/test-pc10-8-capybara.emulator.mjs`. The outer process builds
Functions, reserves the row and re-enters inside
`firebase emulators:exec --only auth,functions,firestore`; it serves the
ordinary app with Vite and launches installed Chrome. Evidence JSON and
screenshots go to `PC10_8_CAPY_EVIDENCE_DIR`.

Cohort, all separate Auth accounts: 20 core Capybara roles, one optional Press
Officer, the facilitator and one additional facilitator (23 accounts, 0 humans,
1 physical device). Two core accounts are real Chrome members that join
through the landing page: the Capybara Captain (Macaw holder) and the Capybara
Recycler (Boa holder). Their game commands go through their own page Firebase
SDK; the other 21 actors call the production callables over HTTP with their
own tokens.

Disclosed shortcuts, and nothing else: the local GM access grant; setup seat
claim and console open over HTTP with each account's own token (browsers
included); consoles opened by deep link; the runner reads a mission
participant's own hand document with the admin SDK to choose which card to
play. No session, attack, mission, resource or player document is written by
the runner. Dice, targeting, damage and card deals are the server's own. The
runner treats an INTERNAL reply as outcome-unknown and resends the same request
id at most twice, as the app's command client does; every such resend is
listed in the evidence (`outcomeUnknownRetries`). `CAPY_DEV_CLOCK=1` (moving the
Team Phase deadline into the past) exists only for development attempts; the
acceptance run does not use it and its evidence says `devClock: false`.

Shared helper change: `scripts/pc07-authenticated-session.mjs` gains
`additionalGmCount`, which joins extra facilitator accounts, grants local GM
access and claims extra instances before the start, with their own heartbeat.

Order of play in game time:

| Cycle / phase | Stages |
|---|---|
| 1 Team | C4A.1 start receipt; C4A.2 seven-ship maintenance by each ship's own crew; C4A.3 production at the Reactor step |
| 1 Coordination | every crew jumps its ship to 1413 (Lichen-Covered Asteroids, A); C4B.1 Macaw dismantling; C4B.2 Boa choice; C4B.4 arrival mission; the first Wolf attack (C4.1, C4A.4 launches); Macaw first aid on the Capybara; C4B.3 if the attack left a Scrap pickup |
| 2 Team | maintenance again |
| 2 Coordination | a second attack only if no pickup yet; C4B.3; C4.2 Chacau fuel ferry and paid jump to 6837; facilitator partition; C4.3 reconnect and sparse roster |

The Fighter Bay path (C4A.4) is therefore at the combat table in cycle 1:
cycle-1 maintenance charges the AEGIS, Dione and Refinery 124 Fighter Bays, and
the Wing Commander, PDF Colonel and Dione Engineer launch from them. Both AEGIS
wings start at full 4/4 strength, so a Construction Bay rebuild was not
available before any loss (`buildFighter` refuses at capacity).

## Accepted run r6

Fresh native run r6, session `gOdGVzePtr1vyqwLE8oW` (local emulator project
`demo-dow-pc10-3-reconnect`), source `7c939e1c9` (clean tree, the merged
integration tip), `devClock: false`, row 12 with its own Eventarc 9419 and Cloud
Tasks 9619 ports, installed Chrome 158 (2 contexts), 23 Auth accounts (20 core,
1 Press, 2 facilitators), 2 browsers, 0 humans, 1 physical device. Started
21:08:29Z, finished 21:26:15Z; the Team Phases ran on the real clock (10 and 5
minutes). The runner closed both browser contexts, Chrome and Vite and the
wrapper stopped the emulators; afterwards no process of this worktree and no
listener on any row-12 port remained. Evidence JSON, run log and the four
console screenshots stay in the lane's scratchpad (`capy-r6/`).

In r6 the Capybara made the cycle-1 paid jump; its Jump Drive was damaged in
the attack and the Macaw had only one repair slot left on the Capybara that
cycle (the dismantled console used the other), so the cycle-2 jump was made
by the AEGIS and Refinery 124. The earlier passing fresh run r2 (session
`N6oI3CL4WW5BKosRDs9R`, `ad640d439`) shows the Capybara's own cycle-2 jump after
the Refinery 124 Engineer's Chacau ferried 3 fuel to it.

## C4A.1 #303

**Status: met** (accepted run r6, cycle 1).

Twenty core roles on twenty accounts started through `confirmSetup` and `startGame` with the Capybara expansion; the claimed optional Press Officer is not in `activeRoleIds` or the roster, and two facilitator instances were live at the start. The server start receipt: `playerCount` 20, `wolfCount` 2, rule `two-wolves-at-14-20`, 21 eligible roles (the claimed Press included by the server rule), `excludedGmCount` 2, `loyaltySource` automatic-default. Both Chrome members reached their own Capybara role live with server freshness. The additional facilitator and Press did not change the roster or the Wolf count.

## C4A.2 #304

**Status: met** (cycle 1). Each ship's own crew ran its whole lane (`runMaintenance`, begin to end, plus production steps):

| Ship | Crew role | Via | Steps | Charged |
|---|---|---|---|---|
| aegis | executive-officer | http | 9 | jump-drive, fighter-bay-alpha, fighter-bay-bravo, missile-launchers, point-defence-lasers |
| dione | dione-engineer | http | 10 | jump-drive, hydroponics, water-reclamation, fighter-bay |
| icebreaker | icebreaker-engineer | http | 11 | jump-drive, hydroponics, water-reclamation, mining-drone-control |
| shepherd | shepherd-engineer | http | 10 | jump-drive, advanced-hydroponics, water-reclamation |
| quellon | quellon-engineer | http | 10 | jump-drive, water-production, hydroponics |
| refinery-124 | refinery-124-engineer | http | 10 | jump-drive, fuel-refinery, fighter-bay, hydroponics |
| capybara | capybara-recycler | browser-sdk | 10 | jump-drive, scrap-refinery, water-production |

The facilitator acknowledged every population or unrest alert the lanes raised (4 in the run). Cycle 2 maintenance ran the same way after combat, skipping damaged consoles and lost ships: [{"shipId":"aegis","charged":["jump-drive","fighter-bay-alpha","fighter-bay-bravo","missile-launchers","point-defence-lasers"],"skippedDamaged":[]},{"shipId":"dione","charged":["jump-drive","fighter-bay","hydroponics","water-reclamation"],"skippedDamaged":[]},{"shipId":"icebreaker","charged":["jump-drive","mining-drone-control"],"skippedDamaged":["hydroponics","water-reclamation"]},{"shipId":"shepherd","charged":[],"skippedDamaged":["jump-drive","advanced-hydroponics","water-reclamation"]},{"shipId":"quellon","charged":["water-production"],"skippedDamaged":["jump-drive"]},{"shipId":"refinery-124","charged":["jump-drive","fighter-bay","fuel-refinery","hydroponics"],"skippedDamaged":[]},{"shipId":"capybara","charged":["water-production"],"skippedDamaged":["jump-drive","scrap-refinery"]}].

## C4A.3 #305

**Status: met** (cycle 1). Production ran at the Reactor step on every charged production console; the committed stock carried into later stages:

| Ship | Consoles | Before (food/water/materials/fuel/ore/scrap) | After |
|---|---|---|---|
| dione | hydroponics, water-reclamation | 13/14/0/3/0/- | 4/4/0/3/0/- |
| icebreaker | hydroponics, water-reclamation, mining-drone-control | 11/9/3/4/0/- | 5/3/6/4/0/- |
| shepherd | advanced-hydroponics, water-reclamation | 10/8/0/4/0/- | 14/2/0/4/0/- |
| quellon | water-production, hydroponics | 10/8/0/3/0/- | 5/13/0/3/0/- |
| refinery-124 | fuel-refinery (10 ore), hydroponics | 9/4/0/5/12/- | 9/1/0/15/2/- |
| capybara | scrap-refinery, water-production (Scrap) | 9/4/0/3/0/3 | 6/14/0/3/0/3 |

Stock before includes the ration spend of the same lane. The Capybara Scrap Refinery generated one Scrap and its Water Production spent one Scrap for its Scrap yield.

## C4A.4 #306

**Status: met** (cycle 1). The charged Fighter Bays launched at the combat table: [{"cycle":1,"alpha":"committed","bravo":"committed","pdf":"committed","maliades":"committed"}]. AEGIS Alpha: `committed`, launched, wing revision 1; each launch was resent and replayed. Ranges: [{"range":"long-range","alpha":"A current Wolf fighter range and wing are required.","bravo":"A current Wolf fighter range and wing are required.","pdf":"Choose a current escort source and range.","maliades":"Choose a current escort source and range."},{"range":"medium-range","alpha":4,"bravo":4,"pdf":4,"maliades":"committed"},{"range":"short-range","alpha":4,"bravo":4,"pdf":4,"maliades":"committed"}]. At Long Range the fighter and escort reads answered that no fighter range is open, which is the printed order (fighters act at Medium and Short Range).

## C4B.1 #307

**Status: met** (cycle 1). The Capybara Captain (Chrome, page SDK) proposed dismantling advanced-hydroponics on the capybara with the docked Macaw; its own consent was refused ("Only a different active player currently assigned to the target ship may consent. [403]"); the Capybara Recycler, a different player aboard the target ship, consented; the Captain applied it. Scrap 3 → 4 (gain 1), console damaged afterwards: true. Proposal, consent and apply each replayed on an exact resend. Stale-target recoveries: [{"attempt":1,"at":"apply","expected":0,"current":1}] (follow-up F1).

## C4B.2 #308

**Status: met** (cycle 1). The Recycler (Chrome) chose the arrival mission's task A-2 for Boa reclamation before the deal: `committed`, exact resend `replayed`; the Captain's attempt was refused ("Only the current active Boa Recycler may select a mission task for their fleet group. [403]"). Boa recycling was refused truthfully ("Fuel the Boa during the Team Phase before recycling. [400]"): the fleet spent its fuel on the jump (follow-up F4). The reward is under C4B.4.

## C4B.3 #309

**Status: met** (cycle 1). Attack Scrap pickup on the capybara (4 damage in cycle 1). Collection by the Macaw: `committed`, exact resend `replayed`, Macaw cargo Scrap 0 → 1; the Boa's later attempt was refused ("This attack’s Scrap opportunity has already been collected. [400]").

Macaw repairs spending Capybara Scrap: first aid on the Capybara [{"afterAttack":1,"host":"capybara","systemIds":["reactor"],"scrapBefore":4,"scrapRemaining":3,"replay":"replayed","stillDamaged":["advanced-hydroponics","scrap-refinery","shuttle-bay","jump-drive"]}]; pickup host null; next cycle null.

## C4B.4 #310

**Status: met** (cycle 1). Every crew jumped its own ship one short jump to 1413 (fuel paid: ["aegis 2","dione 2","icebreaker 3","shepherd 3","quellon 2","refinery-124 2","capybara 3"]); the arrival recorded mission opportunity `arrival-fleet-1-A-1413`. The facilitator dealt it (`committed`, resend `replayed`) to the Wing Commander (leader) and the Recycler; the Boa choice was bound at the deal ({"task":"A-2","printed":24,"effective":12,"rounding":"up"}). Each asked for two extra cards, the leader gave one per task, each discarded one card and placed one card per task: [{"role":"wing-commander","held":3,"discarded":-5,"placed":["A-1:10","A-2:4"]},{"role":"capybara-recycler","held":3,"discarded":-5,"placed":["A-2:9","A-1:-5"]}]. Outcomes [{"task":"A-1","total":18,"difficulty":17,"outcome":"success"},{"task":"A-2","total":23,"difficulty":12,"outcome":"success"}]; rewards [{"opportunityId":"A-1","branch":"success","resources":{"food":8}},{"opportunityId":"A-2","branch":"success","resources":{"scrap":1}}]. Drop-off to the AEGIS `committed` (resend `replayed`): AEGIS food 3 → 11, Boa Scrap 0 → 1; mission `complete`.

## C4.1 #311

**Status: met** (cycles 1). The facilitator made the first Wolf window due, staged the printed first attack (ten fighter wings, five assault transports) with server-rolled targeting and declared it. Receipt ring ["aegis","dione","icebreaker","quellon","shepherd","refinery-124","capybara"]; die values seen [1,2,3,4,5,7,8], eights rerolled 3, targets ["aegis","capybara","dione","icebreaker","quellon","shepherd"]; every final die maps to the seven-ship ring and only an 8 rerolls.

Attack 1 (cycle 1): targeting ["3>icebreaker","5(8)>shepherd","1>aegis","7>capybara","1>aegis","2>dione","3>icebreaker","5>shepherd","7>capybara","4>quellon","7>capybara","4(8,8)>quellon","1>aegis","3>icebreaker","5>shepherd"]; fleet damage [{"target":"dione","amount":1,"destroyed":false},{"target":"icebreaker","amount":4,"destroyed":false},{"target":"quellon","amount":4,"destroyed":false},{"target":"shepherd","amount":5,"destroyed":false},{"target":"capybara","amount":4,"destroyed":false}]; destroyed []; boarding [{"defence":"aegis","role":"admiral"},{"defence":"icebreaker","role":"icebreaker-captain"},{"defence":"quellon","role":"quellon-captain"},{"defence":"shepherd","role":"shepherd-captain"},{"defence":"capybara","role":"capybara-captain"},{"special":"reroll","role":"executive-officer"},{"special":"reroll","role":"executive-officer"}]; surviving Wolves 8.

## C4.2 #312

**Status: met** (cycle 2). Fuel: {"skipped":"the Capybara Jump Drive is damaged or uncharged this cycle"}. Paid jumps to 6837: [{"shipId":"aegis","roleId":"executive-officer","fuelBefore":2,"fuelAfter":0},{"shipId":"refinery-124","roleId":"refinery-124-engineer","fuelBefore":15,"fuelAfter":13}]; each was resent and replayed with no second charge. Ships that stayed: [{"shipId":"dione","reason":"fuel-short","fuel":1,"cost":2},{"shipId":"icebreaker","reason":"fuel-short","fuel":1,"cost":3},{"shipId":"shepherd","reason":"jump-drive-damaged","fuel":1,"cost":3},{"shipId":"quellon","reason":"jump-drive-damaged","fuel":1,"cost":2},{"shipId":"capybara","reason":"jump-drive-damaged","fuel":0,"cost":3}]. The facilitator confirmed the partition ({"status":"committed","replay":"committed"}); groups after: [{"id":"fleet-1","vesselIds":["aegis","refinery-124"]},{"id":"fleet-2","vesselIds":["dione","icebreaker","shepherd","quellon","capybara"]}]. Capybara jumped: false.

## C4.3 #313

**Status: met** (cycle 2). The Recycler's Chrome lost its backend, reloaded its cached view (cached session matches: true), and recovered the same game live with the committed Boa cargo ({"boaScrap":1,"expected":1}). Two crew of live ships disconnected; the table kept acting; then the same accounts resumed their own seats and consoles: [{"role":"quellon-engineer","connected":true,"console":"quellon-engineer"},{"role":"shepherd-engineer","connected":true,"console":"shepherd-engineer"}]. Presence after: {"connectedPlayers":23}; unchanged state: {"capybaraScrap":true,"currentTurn":true,"phase":"active"}.

## C4.4 #314

**Status: met.** One session (`gOdGVzePtr1vyqwLE8oW`), final cycle 2, phase `active`. Per ticket: {"C4A.1 #303":"met","C4A.2 #304":"met","C4A.3 #305":"met","C4B.1 #307":"met","C4B.2 #308":"met","C4B.4 #310":"met","C4B.3 #309":"met","C4.1 #311":"met","C4A.4 #306":"met","C4.2 #312":"met","C4.3 #313":"met"}. Heartbeat failures 0; browser page errors []; outcome-unknown resends [].


## Defect found and fixed: Maliades exact retry after targeting

Dev attempt a1 (dev clock, same session flow) preserved the exact failure: the
Dione Engineer's Maliades pass was the last targeting choice, the server moved
the attack to Long Range, and the exact retry of that committed pass was
refused with "The active Wolf attack cannot authorize the Maliades launch."
The AEGIS and PDF sources replayed in the same state. The Maliades launch view
threw whenever the attack was past targeting, so the retry was refused before
its receipt was found and the Dione Engineer's console read failed too.

- `5a8709051` test only, RED: `replays a committed Maliades pass|launch after
  the attack leaves targeting` in `functions/src/wolfAttackDeclarationCallable.test.ts`
  (both cases failed with the production message).
- `332a1f5e7` fix: `dioneMaliadesLaunchView` (`functions/src/index.ts`) keeps
  its shape checks but, once the attack has left targeting or its airspace
  lock, returns a closed view (`eligible: false`, `reason: 'waiting'`), as the
  AEGIS wing view already does. A fresh pass or launch in that state is still
  refused by the existing step check; malformed state still refuses.
- Seam: the existing mocked-Firestore callable fixture for the launch
  callables (catches the replay refusal and the read failure; misses Firestore
  wiring, which the native runs cover). I chose the seam without an owner
  round trip, as the batch brief directs.
- Checks: the suite file 133/133; Wolf, Maliades, PDF, fighter and
  command-receipt suites 52 files / 1166 tests; `npm run test:functions`
  305 files / 5890 tests; `npm run build --prefix functions`.
- Changed callables (deploy surface): `passWolfFighterLaunchChoice`,
  `launchDioneMaliades`, `getDioneMaliadesLaunch`; the shared
  `reconcileWolfAttackProgress` gate reads the same view only during targeting,
  where behaviour is unchanged. This is callable behaviour and needs the
  orchestrator's independent risk review.

## Attempts

Development attempts (`CAPY_DEV_CLOCK=1`, against a long-lived emulator on row
12; diagnostic evidence only, never acceptance). Each failure was preserved in
the scratchpad (`capy-dev-aN-*.log`) before the next change:

| Attempt | Stopped at | Cause | Change |
|---|---|---|---|
| setup | extra GM claim, Boa recycling, Capybara jump, mission cards, first attack | runner construction errors (join before claim; Boa unfuelled; fuel; extra-card flow; printed 10+5 first attack; first window due in cycle 1) | runner only |
| a1 | Maliades pass replay | product defect above | `5a8709051`, `332a1f5e7` |
| a2 | GM deal INTERNAL | Firestore emulator "Transaction lock timeout" | none; rerun |
| a3 | Capybara destroyed in attack 1 | an undefended fleet (no weapons charged) | charge AEGIS weapons, launch every bay |
| a4 | boarding defence INTERNAL | emulator lock timeout again | resend the same request id, as the app does |
| a5 | Macaw transit never docked | arrival is the holder's `completeShuttleArrival` | runner only |
| a6 | maintenance on a destroyed ship | Dione destroyed; its crew must flee first | skip lost ships |
| a7 | Reactor capacity exceeded | a damaged Reactor loses its printed penalty | respect capacity |
| a8 | maintenance alert gate | a riot raised a population alert mid-lane | facilitator acknowledges before each step |
| a9 | Capybara destroyed in attack 2 | second attack run although a pickup existed | collect any surviving pickup |
| a10 | dismantling consent refused | "The target ship changed after the proposal" (follow-up F1) | decline and re-propose |
| a11 | complete | group not partitioned after a partial jump | facilitator `confirmFleetPartition` |
| a12 | second jump | Capybara Jump Drive damaged | Macaw repairs it first |
| a13 | Macaw repair | a second host in one cycle needs a fuelled Macaw | defer to the next cycle |
| a14 | complete | none | none |

Fresh acceptance attempts (real clock, `devClock: false`, clean tree, one
fresh emulator per attempt, row 12):

| Run | Source | Session | Result |
|---|---|---|---|
| r1 | `d5bd25147` | `vyY9G7DZVjr8cdvXHX5y` | Failed at C4.2: the Capybara Reactor was damaged in attack 1, so cycle 2 charged nothing and it could not jump. Runner: Macaw first aid on the Capybara right after each attack. |
| r2 | `ad640d439` | `N6oI3CL4WW5BKosRDs9R` | Passed every stage (Capybara jumped twice; Chacau fuel ferry). Later runner changes followed, so r6 is the accepted run. |
| r3 | `5ac4dc979` | `0BMXnFBA3peH5FDnb0W1` | Failed in cycle-2 maintenance: the runner ran Shepherd hydroponics without the water to pay for it. Runner: skip unaffordable hydroponics. |
| r4 | `cbc7be3f5` | `DJTL3G7u2Lue9ZT8CDdQ` | Stopped by me in the cycle-1 Team Phase to merge the new integration tip; no failure. Its leftover Vite was stopped by pid. |
| r5 | `44608232e` | `s0BkneTHYyG845Tjeq6q` | Failed: the runner asked the Macaw for a third console on the Capybara in one cycle. Runner: respect two consoles per ship per cycle. |
| r6 | `7c939e1c9` | `gOdGVzePtr1vyqwLE8oW` | **Passed; accepted.** |

r1 to r5 ran before the #622 port isolation: their Eventarc and Cloud Tasks
emulators started on fallback ports 9300/9500 (r4: 9301/9501), with no
collision failure. r6 used the row's own ports.

## Follow-up candidates (not filed)

- **F1 Permissioned dismantling consent goes stale on any session write.** The
  target revision also tracks the session-wide `updatedAt`
  (`readCurrentTargetState` in `functions/src/permissionedDismantlingCallable.ts`),
  so any unrelated write between proposal and consent or apply forces a fresh
  proposal. A full table writes the session constantly; dev attempt a10 and the
  fresh runs r2 (stale at consent) and r6 (stale at apply) needed the ordinary
  decline or revoke, then re-propose, recovery. Bounded repair: replace
  the session-wide version with a target-ship-scoped revision that every damage
  or resource write to that ship advances, keeping the existing A→B→A
  invalidation test. Not blocking (the ordinary recovery works).
- **F2 Member fleet position panel showed a stale or missing sample.** In r2
  the Captain's Fleet group panel still showed the start-of-game sample (all
  ships at 0000, sampled ten minutes earlier) after the fleet jumped to 1413;
  in r2 and r6 the Recycler's panel said "Current group positions are
  unavailable" at the screenshots. Each browser made about 240 to 265
  `readFleetGroupNavigation` calls per run, with one 429 RESOURCE_EXHAUSTED and
  one 400 FAILED_PRECONDITION. Owner: the fleet-group navigation hook
  (`src/lib/useFleetGroupNavigation.ts`, `src/lib/fleetGroupService.ts`). Not
  blocking the Capybara mechanics.
- **F3 Firestore lock timeouts under a 23-account table.** Twice in dev runs a
  long transaction (mission deal, boarding defence) exhausted its retries with
  "Transaction lock timeout" while every heartbeat also ran
  `refreshWolfAttackDecisionSummaryOnPlayerChange`. The app's outcome-unknown
  resend recovers it; worth a capacity look at presence-triggered attack
  transactions. Not blocking.
- **F4 Boa recycling needs Team Phase fuel the fleet rarely has.** With the
  printed starting fuel a full fleet cannot both fuel the Boa and make its first
  jump, so recycling was refused in every run (truthfully). Rule/UX question,
  not a defect.

## Assumptions

- C4A.4's "one real Fighter Bay path" is read as the charged Fighter Bays
  launching their craft at the combat table (both AEGIS wings, the PDF Escort
  Wing and the Maliades). A Construction Bay rebuild needs a lost fighter and
  was not available before combat.
- C4B.3's "permitted Scrap path" is the one-time attack Scrap pickup (its C3.2
  dependency) collected by the Macaw, then Scrap spent by a Macaw repair; Scrap
  production (C4A.3) and the dismantling gain (C4B.1) are recorded as well.
- C4.3's sparse-roster policy is the approved unfilled-roster rule: two crew of
  live ships disconnect, the table and facilitator continue, and the same
  accounts resume their own seats and consoles.
- The Press Officer is eligible for the Wolf draw once claimed (server rule);
  the Wolf count stays the 20-player count.

## Commits, commands and limits (all twelve tickets)

Commits: `5a8709051` (test, RED), `332a1f5e7` (fix), runner and helper
`2fca3b1e6`, `d5bd25147`, `ad640d439`, `5ac4dc979`, `cbc7be3f5`, `10bdf4946`,
integration merges `86846f707`, `44608232e`, `7c939e1c9`.

Commands on the final merged tip: `npm run test:functions` 305 files / 5954
tests; the Maliades suite file 136/136; `npm run lint` (0 errors, existing
warnings); `npm run build`; `npm run build --prefix functions`;
`git diff --check` against the integration branch; the native proof r6 above.
No UI, copy, rules, threat-model or package script changed, so no responsive,
copy-consistency, rules or ticker run was needed.

Evidence class and limits: authenticated local emulator gameplay (Auth,
Functions, Firestore, the ordinary Vite app and installed Chrome), not
production, App Check or deployment. Two of 23 accounts are real browsers; the
other actors are authenticated HTTP clients on the same callables, and every
listed shortcut applies. The browser screenshots are evidence that each
member's console rendered its live session; no rendered UI acceptance (phone,
desktop and landscape inspection) is claimed, because no UI changed. The game
was run to the end of cycle 2 Coordination, not to an ending (C5/H1–H3 own the
Nebula ending). The order of play differs from the ticket numbering (combat
precedes the Scrap pickup that C4B.3 needs); all stages are in the one session.

Unresolved acceptance: none of the twelve children is left open by this run,
subject to the orchestrator's independent risk review of the Maliades fix and
the reading of C4A.4 and C4.2 recorded above. P584's production deployment and
CI evidence stay with the orchestrator.
