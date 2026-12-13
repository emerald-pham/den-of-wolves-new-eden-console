# PC10.6 Nebula follow-up lane (nebula2) evidence

Lane `nebula2`, branch `lane/nebula2-20261201`, built on
`integration/pc10-5-6-20261201` from `ac646dd33` and re-merged with
`70a78236b` (Ring), `e26c6acf5` (debrief) and `8fa7c46c9`. Tickets #580 and
#581, then the orchestrator's scope additions: #586, the edition selector, the
candidate module's unreachable Nebula branches and the Nebula debrief routing.

## Shared closure guard (for #578 and later reasons)

- Server: `functions/src/shipActionClosures.ts` holds one row per reason in
  `SHIP_ACTION_CLOSURE_REASONS` (`reached-new-eden`, `lost-in-nebula`) with its
  refusal. Closures live on the session root at `shipActionClosures.{shipId}`
  and only server transactions write them.
- Enforcement: `requireUsableShip(session, shipId, exempt?)` in
  `functions/src/index.ts`, the per-vessel admission beside the mutiny check.
  It runs in every ship action's preconditions or crew authority (jump, move,
  maintenance, consoles, combat launches and choices, scouting) and in
  `requireShipCrewAuthority`, `requireShipCounterAuthority` and
  `requireConsoleAuthority`. Same-table trade checks the table's ship through
  `shipActionClosureRefusal` in `sameTableTradeCallable.ts`.
- Client: `src/lib/shipActionClosures.ts` parses the map (it is in the session
  runtime chunk); the crew copy per reason is in
  `src/lib/shipActionClosureStatus.ts`. Adding a reason such as "Reactor given
  to the Station" is one row in each file plus the reason type in
  `src/types/game.ts`.
- Member projection: `shipActionClosures` is a member vessel map (own group's
  ships only) parsed in `parsedMemberSessionDetails`.

## #580 A ship that reaches New Eden stops taking fleet actions

- Built: a Nebula success writes `shipActionClosures.{ship}: { reason:
  'reached-new-eden', cycle }`. The shared admission refuses that ship's further
  actions with "This ship has reached New Eden. Its fleet actions are closed
  while the rest of the fleet plays on."; same-table trade at its table is
  refused on create and accept. The Nebula attempt exempts its own reasons so a
  repeat still gets the retained result. The ship console shows "AEGIS reached
  New Eden in Cycle N // Its fleet actions are closed while the rest of the
  fleet plays on.", disables its ship controls (`effectiveWritable`), hides
  table trade and keeps "View ship consoles" back to the ship's Roles.
- Commits: `9d8462cf2` (test RED: the arrived AEGIS jumped next cycle; trade
  created and accepted; member session had no closure), `f6bf2ec1e` (server),
  `3444a387c` (UI test RED), `348cd5b94` (UI), `d9573732a` (copy moved out of
  the session runtime chunk).
- Checks: `npx vitest run --project functions functions/src/nebulaJumpCallable.test.ts
  functions/src/sameTableTradeCallable.test.ts functions/src/memberSession.test.ts`;
  `npx vitest run --project unit src/routes/ShipConsoleNavigation.test.tsx src/lib/firestore.test.ts`.
  An unarrived ship (DIONE) still jumps in the same test.
- Rendered: Playwright Chromium against a throwaway Vite harness (not
  committed) mounting the real `ShipConsole` with an injected store at 320×740,
  740×360 and 1440×900, reduced motion: no horizontal overflow at 100%, mono
  stack, the status line at 16 px, "View ship consoles" is the first Tab stop.
  At 200% text on a phone the console is 329 px wide in a 320 px viewport, a
  layout already present before this lane.
- Limits: no authenticated browser or deployed proof. Facilitator paths that
  skip the mutiny check (GM counter adjustments, GM crew grant paths) also skip
  the closure (assumption 2). Wolf attacks can still target an arrived ship
  (follow-up).

## #581 A ship lost in the Nebula is counted and explained truthfully

- Built: a Nebula loss records `shipActionClosures.{ship}: { reason:
  'lost-in-nebula', cycle, populationLost }` with the population aboard.
  `survivorOutcomeForSession` counts that population through the same
  `aggregateSurvivorOutcome` tally as every other loss, with 0 escape-pod
  capacity for a Nebula loss, so it appears in `fleetShipPopulation` and
  `lostPopulation` (was 0 lost and 3,100 phantom pods for AEGIS). Other
  destroyed ships keep their printed pods. The escape screen, only for this
  reason, reads "AEGIS lost in the Deep Nebula", names the people lost with all
  hands and the cycle, and offers "Leave the lost ship's consoles", which uses
  the existing `fleeDestroyedShip` callable; a facilitator then assigns the
  next role. The destroyed-ship copy is unchanged.
- Commits: `292649125` (test RED: lost 0, pods 3,100), `235152040` (server),
  `fbdf2c5e8` (UI and parser test RED), `f2deb94b4` (UI).
- Checks: `nebulaJumpCallable.test.ts` (#581 block), `src/routes/EscapeState.test.tsx`
  (all five pass, the destroyed-ship tests unchanged), `src/lib/firestore.test.ts`.
- Rendered: same harness, real `EscapeState`: no overflow at 100% at all three
  sizes, smallest text 10.56 px (existing note style), the release button is the
  first Tab stop. At 200% on a phone the frame is 350 px wide; the unchanged
  destroyed-ship screen is 468 px under the same zoom, so this is the existing
  escape layout.
- Partly met: the screen has no "Back to Roles" link. An escaping player is
  locked to this screen by `App.tsx` (`escapeLocked`) on every route, so a
  Roles link would be a dead control; the route out is the release button and
  the facilitator's reassignment, as on every destroyed-ship screen. Making
  Roles reachable during escape is an app-routing change for all destroyed-ship
  screens (follow-up).

## #586 The Nebula follows the Deluxe edition when Deluxe is selected

- Rules: the rules skill and its private summaries describe only the
  print-and-play edition (9 or more, each earlier loss adds 1). The owner's Deluxe Away
  Missions booklet v1.1 (private source, paraphrased) reaches New Eden at 8 or
  more with one die plus scouting and no earlier-loss bonus, matching the
  preserved candidate's encoding.
- Built: `NEBULA_EDITION_RULES` in `functions/src/nebulaJump.ts`. The attempt
  and workspace read the edition from `serverState/candidates` on the server;
  a malformed edition fails closed; the request parser still rejects any extra
  field, so a client cannot carry an edition. The attempt records the edition's
  threshold and a zero loss bonus under Deluxe. The member workspace names the
  edition (public configuration) and never a threshold; only the facilitator's
  private block carries it. The crew panel states "Home rules // ... reaches
  New Eden on 9 or more. Each ship already lost here adds 1." or "Deluxe rules
  // ... on 8 or more. Earlier losses add nothing."
- Commits: `c51621257` (test RED), `f0c527c0c` (server), `d6ef9701b` (panel test
  RED), `1fc2eb718` (panel).
- Checks: `nebulaJumpCallable.test.ts` (#586 block: Deluxe reaches at 8; no
  loss bonus at 7; workspace edition; extra field refused);
  `src/components/NebulaJumpPanel.test.tsx`. Home tests are unchanged and pass.
- Rendered: real `NebulaJumpPanel` with the in-memory transport, both
  editions, three sizes and 200% text on a phone: no overflow; existing 9.28 px
  eyebrow is the smallest text.

## Edition selector truthfulness

- Built: a committed Nebula long jump (any attempt in `serverState/nebulaJumps`)
  locks the N/O rules edition, as Ring work does, in `selectCandidateEdition`
  and in the workspace's `editionLocked`. The refusal now reads "locked after
  Ring work or a Nebula long jump begins in any fleet group". The selector
  states what each edition changes: "Sets the Ring repair needs and the Deep
  Nebula reach mark: Home 9 with each earlier loss adding 1, Deluxe 8 with no
  loss bonus. Locks once Ring work or a Nebula long jump begins in any fleet
  group." Scouting does not lock it, because scouting counts the same in both.
- Commits: `d9b5fd292` (test RED: edition changed after a Nebula jump; selector
  copy absent), `5f37b36c9`.
- Checks: `functions/src/candidatePathsCallable.test.ts` (#586 block),
  `src/components/CandidatePreparationPanel.test.tsx`.

## Unreachable candidate Nebula code removed

- Removed (`7a6a5611c`): in `candidatePaths.ts` the planner's `nebula-jump`
  roll (now an explicit refusal), the hidden scout count, the O group
  completion and the O workspace strings (the workspace also drops any O
  discovery); in `candidatePathsCallable.ts` the `deepNebulaScans` read, the
  server die, the Nebula jump-state patch, the Nebula debrief path step and the
  lost-in-Nebula loss reason. Proof of unreachability: since `70a78236b` the
  authority skips O discoveries, so `resolveCandidateAction` refuses every O
  command at its discovery check before any of that code. The action and stored
  state parsers still accept O, so a forged request keeps its
  `failed-precondition` (the existing "Deep Nebula O stays on its own
  long-jump path" test passes unchanged).
- Retired tests (`14a15399a`), each with its surviving coverage: the planner's
  server-die/loss-bonus/privacy test (nebula N1.2, N1.3, N2.1); Deluxe eight
  (#586 block); replay and same-cycle refusal (N2.2, N1.2); group settlement
  after every ship (N2.1 split-group test); cross-group loss bonus with a
  group-scoped view and the stored private-field poison check (replacement
  tests `1af419822`, passing before retirement).
- Kept: the client `CandidatePreparationPanel` O rendering and the client
  candidate service's `nebula-jump` attempt type. The server never sends an O
  path any more, so they are unreachable, but their tests are preserved panel
  assertions; removal is listed as a follow-up rather than editing them here.

## Nebula endings through the terminal debrief

- Built: when the Nebula settles the fleet, `attemptNebulaJump` calls the
  debrief lane's `commitTerminal` in the same transaction (source `candidate`)
  instead of writing `phase: success/failure`. The explanation has one group
  per fleet group that attempted: requirement `O-requirements` met; a member
  roll per ship (success/failure); a GM-only roll per ship with the server die
  face; a `lost-in-nebula` loss per lost ship; one `nebula-jump` path step per
  ship with its result and fuel. The ending phase is now `debrief`, with
  `gameOutcome`, `survivorOutcome` and `debriefSnapshot`; the turn clocks are
  still cleared.
- Commits: `75a807f6a` (test RED; the N2.1, Y2.2 and #581 phase expectations
  change from success/failure to debrief because every candidate ending now
  enters debrief through the one terminal commit, outcome and survivor
  assertions unchanged), `756d1a1e7` (native proof expectation), `98f65bc92`.
- Checks: `nebulaJumpCallable.test.ts` E1 block: a member of fleet-1 reads its
  rolls, loss and path with no die face or private fields; another group reads
  no groups; the GM reads the die faces with audience markers. All-lost endings
  commit the explained total fleet loss.
- Native proof: `npm run test:pc10-6:nebula` (Firestore emulator slot 3,
  compiled handlers, real server die): 1/1 pass with phase `debrief` and the
  frozen path `[aegis lost, dione reached]`. The emulator exited with the run.

## Shared checks

After merging `8fa7c46c9`: `npm test` 710 files, 10,007 pass and 5 fail, all in
`src/config/implementationProgress.test.ts` (changelog/ledger counts from the
tracker refresh, inherited; this lane changes none of its inputs).
`npm run lint` 0 errors (23 existing warnings); `npm run build`,
`npm run build --prefix functions`, `npm run typecheck:functions-tests`,
`npm run test:copy-consistency`, `src/repositoryGuidance.test.ts` and
`git diff --check` pass. `node scripts/check-bundle-size.mjs` passes:
session-runtime 510,742 B of 512,000 B (was 509,992 B; the closure parser).
`npm run test:ticker:browser` passed (smoke shards plus the normal and reduced lifecycle proofs). `firestore.rules` and
`security/threat-model.json` are unchanged, so the rules suite was not rerun.

## Assumptions (fail-closed)

1. The rules are silent on what a ship that reached New Eden may still do; it
   takes no further fleet action, and its crew stay on its console (read only)
   rather than being reassigned.
2. Facilitator corrections that already skip the mutiny check (GM-only counter
   adjustments and GM grant paths in crew authority) also skip the closure, so a
   facilitator can still correct an arrived ship's records.
3. A Nebula-lost ship goes with all hands: no escape pods count, and its
   population is the ledger value at the moment of loss.
4. The edition is public configuration; showing the crew the printed reach mark
   does not reveal the hidden scouting count. Committed attempts keep the
   threshold they were rolled against.
5. Only a committed Nebula long jump locks the edition; Nebula scouting does
   not.
6. The debrief shows members their ship results and fuel, and keeps the die
   face for the facilitator.
