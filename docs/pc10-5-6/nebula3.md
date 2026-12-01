# PC10.6 Nebula follow-up lane (nebula3) evidence

Lane `nebula3`, branch `lane/nebula3-20261201`, built on
`integration/pc10-5-6-20261201` at `cf8606804` and re-merged with the
integration tip before reporting. Tickets #589, #588 and #587, in that order.

## #589 The candidate panel carries no unreachable Nebula code

- Built: `CandidatePreparationPanel` no longer renders a Deep Nebula long-jump
  control or the Deep Nebula copy and status lines. `candidateService` drops
  `'O'` from `CandidateCode` and `nebula-jump` from its actions, and its parser
  now refuses a workspace or GM calculation that carries an O path ("could not
  be verified"), because the server never sends one. The edition selector copy
  that names the Nebula reach mark stays: it describes a real setting.
- Commits: `7b4271593` (test fixtures moved to Ring and Station paths),
  `d8f9ca06c` (test RED: an O workspace was accepted), `41738779e` (code).
- Test changes, in their own commit before the code:
  - Retired "retains a lost Nebula result while omitting the ship action". Its
    intent survives in `NebulaJumpPanel.test.tsx` "recovers each ship's
    committed result after reconnect without offering another attempt".
  - "explains the three distinct costs" lost its Nebula `6 fuel` and Home
    `one d6 … nine … earlier losses` lines. They survive in `NebulaJumpPanel`
    "lets the crew attempt its own ship's long jump" (6-fuel control) and
    "names the home edition's reach-New-Eden mark".
  - "renders Deluxe far-side sabotage" lost its Deluxe Nebula line, which
    survives in `NebulaJumpPanel` "names the deluxe edition's reach-New-Eden mark".
  - The GM-grant test now checks that the Ring materials control is disabled
    before the grant, instead of the Nebula long jump. The terminal-recovery
    test now uses a pending Ring passage, and the late-read and edition-lock
    tests use Ring paths. Their assertions are otherwise unchanged.
  - `candidateWorkspaceAuthority.test.ts` fixtures moved from the Nebula to the
    Ring path. The released-console receipt test now uses a Ring crossing.
- Checks: `npx vitest run --project unit src/components/CandidatePreparationPanel.test.tsx
  src/lib/candidateWorkspaceAuthority.test.ts src/lib/candidateService.test.ts
  src/components/CandidateRevealPanel*` (63 pass).
- Bundle: `CandidatePreparationPanel` chunk 20,168 B → 19,374 B.
  `node scripts/check-bundle-size.mjs` passes.
- Partly met: **the session-runtime chunk did not get smaller** (510,742 B
  before and after this ticket). The candidate panel and service were already
  in their own lazy chunk, and the session-runtime chunk carried no candidate
  Nebula code, so the ticket's premise about bundle space does not hold. #587
  later adds 80 B (510,822 B of 512,000 B).

## #588 Escape screens have a route back to Roles and fit a phone at 200% text

- Built: every escape screen (destroyed ship, total fleet loss, lost in the
  Deep Nebula) starts with a "Back to role selection" link to `/console`
  (Roles). The `App.tsx` escape lock now lets an escaping player read Roles
  only. Every other route still shows the escape screen, including the lost
  ship's consoles, Press, shuttles, briefs and replacement routes, and choosing
  a console from Roles returns the player to it. The server still refuses an
  escaping actor's ship actions (`not-escaping` admission and the candidate
  `alive` check), so nothing the Roles page offers acts for the lost ship.
- Layout: the escape screen's gutters stop at their default-text size and its
  title stops at 10vw. In the AEGIS console, the jump drive title, its
  coordinate readout (`min-width` and value size) and the Commissar purge
  panel padding and action text stop growing where their longest word still
  fits. Default text is unchanged. `docs/AESTHETICS.md` records the pattern.
- Commits: `34a4b42cd` (tests RED), `bd41ee5ca` (route), `cb9d90e4d` (layout).
- RED observed:
  - Route level (`src/App.test.tsx` #588): no "Back to role selection" link on
    the escape screen.
  - Rendered (`scripts/console-large-text.browser.test.mjs` #588, built app in
    Chromium at 320x844 with a 32px root): the destroyed-ship screen scrolled
    149 px sideways, the Nebula-lost screen 31 px and the AEGIS Admiral console
    9 px. The jump drive controls and the Captain consent panel were clipped.
- Passing:
  - The route test activates the link from the keyboard (Enter), reaches
    "Stations and consoles" at `#/console`, then shows that a Shepherd console
    link lands back on the escape screen.
  - `node --test scripts/console-large-text.browser.test.mjs`: 19/19.
  - `npm run test:font-consistency`: 63 pass.
  - `npm run test:typography:browser` passed (56 PC01 cases, 4 viewports,
    normal and reduced motion).
- Rendered inspection used a throwaway Playwright script against the built
  app, removed afterwards, on the Nebula-lost escape screen.
  - Sizes: 320x844, 844x390 and 1440x900, in both reduced and normal motion.
  - No horizontal scroll. The link is 44 px tall, in the CIC mono stack at
    11.52 px like the other back links, in cyan. The title is 32 px at 320 px
    with default text.
  - Tab order: Settings, then Back to role selection, then the release button.
    Enter goes to `#/console`, and browser Back returns to `#/escape`.
  - Screenshots are in the session scratchpad `nebula3-render/`.
- Limits: no authenticated or deployed proof. The 200% check covers the AEGIS
  Admiral console beside the existing Shepherd and shuttle pages, not every
  ship console.

## #587 A ship that reached New Eden by the Ring or the Nebula is out of play

- Rules: the rules source describes how a ship reaches New Eden (Ring passage
  for five fuel; a Nebula long jump scoring 9 or more), but says nothing about
  what an arrived ship may still do while others play on. The fail-closed
  reading is taken: it leaves play (assumption 1).
- Built:
  - **One guard row for both routes.** `reached-new-eden` gains an optional
    `via: 'ring' | 'nebula'`. Ring passage writes `{ reason:
    'reached-new-eden', via: 'ring', cycle }` in the passage transaction (the
    candidate callable). A Nebula arrival writes `via: 'nebula'`.
  - **Parsers.** The server, member projection and client parsers accept only
    those two routes. A record without `via` still reads as before. The crew
    status reads "AEGIS reached New Eden through the Ancient Jump Ring in Cycle
    N // …" or "… through the Deep Nebula …".
  - **Fleet actions.** The shared `requireUsableShip` already refuses every
    ship action for a closed ship. That now includes Ring-crossed ships, so
    their jumps, consoles and maintenance (with its unrest check and riot) are
    refused. The candidate callable also refuses any candidate action for a
    closed ship, even through the GM, so a Nebula-arrived ship cannot cross the
    Ring or contribute.
  - **Wolves.** `configuredWolfTargetRingForSession` leaves every closed ship
    out of the target ring, so it is never rolled, targeted or boarded. Dice
    use the smaller ring. A group with no ships still in play is refused "no
    valid combat targets".
  - **Changes from other ships.** A Presidential visit to a closed ship, and a
    shuttle evacuation onto or off one, are refused through the new
    `requireShipInPlay`.
- Commits: `37fc78f42` (tests RED), `e50c84746` (implementation).
- RED observed, each for the Ring and the Nebula route where it applies:
  - Ring passage wrote no closure.
  - A Nebula-arrived ship crossed the Ring, both as a player and as the GM.
  - Wolf targeting kept the arrived Shepherd in its 6-ship ring.
  - A Presidential visit and an evacuation committed onto an arrived ship.
  - Maintenance refused only as a "malformed" record once a route was stored.
  - The Nebula row carried no route, and the member projection and client
    parser dropped a routed closure.
  - The console had no route copy.
- Checks, all passing:
  - Functions: `candidatePathsCallable.test.ts`,
    `wolfAttackDeclarationCallable.test.ts`, `maintenanceCallable.test.ts`,
    `nebulaJumpCallable.test.ts`, `presidentWorkspaceCallable.test.ts`,
    `shuttleEvacuationCallable.test.ts`, `memberSession.test.ts` and
    `sameTableTradeCallable.test.ts` (402).
  - Unit: `ShipConsoleNavigation.test.tsx`, `firestore.test.ts` and
    `EscapeState.test.tsx`.
- Ships still in play are unaffected:
  - The Shepherd keeps waiting at the Ring with no closure.
  - The other five ships stay in the Wolf ring.
  - The existing visit, evacuation, maintenance and Nebula tests pass
    unchanged.
- Test mocks: the maintenance and Presidential mocks gained a
  `shipActionClosures` session field (default undefined). No existing
  assertion changed.
- Limits: no emulator, authenticated or deployed proof. The following remain
  unchanged (assumption 2, follow-ups):
  - Facilitator corrections (GM counter adjustments, GM crew grants).
  - A Commissar purge consent recorded before arrival.
  - Mission and crisis deliveries to a specific ship.
  - An attack already declared before the ship arrived.

## Shared checks

- `npm run lint`: 0 errors, with 23 existing warnings.
- These pass: `npm run typecheck` (with functions tests),
  `npm run build --prefix functions`, `npm run build`,
  `node scripts/check-bundle-size.mjs` and
  `npm run test:copy-consistency`.
- `npm test` before the final merge: 710 files, 10,025 pass. The 5
  failures are all in `src/config/implementationProgress.test.ts` (changelog
  and ledger counts from the tracker refresh). They are inherited, and this
  lane changes none of their inputs.
- The final merge with the integration tip (ring2's shared receipts) had
  conflicts in `candidatePathsCallable.ts` and its test. They were resolved
  onto ring2's `runCommandReceipt` step, with this lane's closure refusal and
  Ring closure write placed inside it. Ring2's #585 refusal still wins for a
  crossed ship.
- After that merge:
  - The 9 focused server files pass (480 tests).
  - Final `npm test`: 714 files, 10,043 pass. The same 5 inherited failures
    remain. `WolfCommanderRangeTargetDialPanel.test.tsx` also failed once under
    full-suite load and passed 3/3 when run alone. That client test is
    untouched by this lane.
  - Session runtime is 511,335 B of 512,000 B, after ring2's additions.
- These also pass: `npm run test:ticker:browser` (smoke shards and the normal
  and reduced lifecycle proofs), `src/repositoryGuidance.test.ts` (44),
  `node scripts/validate-repository-guidance.mjs` and `git diff --check`.
- Unchanged, so the rules suite was not rerun: `firestore.rules`,
  `security/threat-model.json` and deployment manifests.

## Assumptions (fail-closed)

1. A ship that reached New Eden by either route is out of the fleet's play:
   - It takes no fleet or candidate action.
   - It is no Wolf target.
   - It takes no maintenance, unrest check or riot.
   - No other player's action may change it (Presidential visit, survivor
     evacuation).
   Its crew keeps the read-only console.
2. Facilitator corrections stay available on an arrived ship, as in nebula2
   assumption 2: these are explicit human calls, not game effects.
3. Any stored closure (Nebula loss, a future Station Reactor row, or a
   malformed record) also removes the ship from the Wolf target ring.
4. An escaping player may read Roles but nothing else. The escape screen stays
   their home route until a facilitator reassigns them.
