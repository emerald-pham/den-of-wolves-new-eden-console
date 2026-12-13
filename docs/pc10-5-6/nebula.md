# PC10.6 Nebula lane evidence

Lane `nebula`, branch `lane/nebula-20261201`, built on
`integration/pc10-5-6-20261201`. Tickets N1.1–N1.3 (#224–#226), N2.1–N2.2
(#227–#228) and Y2.1–Y2.2 (#258–#259). The full Capybara same-session Nebula
ending (V2, H2) is out of scope.

## Shape and source

- Rule: Away Mission booklet v1.1, O — Deep Nebula (print-and-play edition), read
  through the rules skill. Each ship makes a long jump and rolls 1d6, plus one
  per scouting mission at the Nebula, plus one per ship already lost there.
  A total of 9 or more brings the ship to New Eden; anything lower loses it. The facilitator does
  not tell players the accrued bonus.
- Preserved candidate `aa9dca78`: its Nebula path lived inside the shared
  `candidatePaths.ts`/`candidatePathsCallable.ts` (N/O/P together, with
  editions, terminal debrief and reservations) and its acceptance matrix rows
  550–554 and 619 were still `pending`. Nothing was imported. The lane builds
  its own helpers: `functions/src/nebulaJump.ts` (pure rule), two callables in
  `functions/src/index.ts` on the shared command-receipt module, and a crew
  panel. Retained from main: the per-request `deepNebulaScans` marker written
  once by the scout result transaction (PC01-A2), with its client denial.
- Server state: `serverState/nebulaJumps` holds one attempt per ship with the
  private calculation (die, scouting, earlier losses, total, threshold). It is
  denied to every client by the existing default rules.
- Callables: `getNebulaJumpWorkspace` (read; fleet-group members get outcomes
  and paid fuel, a live GM instance also gets `private`) and
  `attemptNebulaJump` (receipt-bound, `wolfAttack: holds`, revision
  `required` on the ship's `vesselActionRevisions` entry, crew authority after
  the receipt).

## N1.1 #224

- Built: `nebulaScoutModifier` counts one per committed Deep Nebula marker at
  this coordinate, keyed by its own request id, up to the current cycle; other
  coordinates, sessions, future cycles and mismatched ids do not count. The GM
  workspace shows the modifier; the member workspace carries no private field.
- Commits: `8747e6b4` (test, RED: callable missing), `b9bf08fd` (fixture
  presence repair, test-only), `2be7af4d` (implementation).
- Checks: `npx vitest run --project functions functions/src/nebulaJumpCallable.test.ts`.
  Admission, terminal-freeze and receipt-adoption governance suites pass.
- Native proof: `npm run test:pc10-6:nebula` (see Y2.2) reads the GM modifier
  0 then 8, and a member view with no private field.
- Limits: scout markers in the native proof are labelled fixture inputs; the
  producer (real scout resolution writing one marker) is retained main
  evidence in `scoutResultCallable.test.ts`, not re-run here.

## N1.2 #225

- Built: a legal attempt needs Coordination Phase, a usable ship of a group
  that discovered the Nebula, the ship at the Nebula, not jumped this cycle, a
  charged undamaged Jump Drive and its printed long-jump fuel. The server
  rolls once (`randomInt(1, 7)`, kept across transaction retries), spends the
  fuel and charge, sets `lastJumpTurn`, bumps the ship revision and replies
  only outcome, fuel spent/remaining and cycle. Crew panel
  `NebulaJumpPanel` (mounted in `ShipConsole`) offers the own-ship attempt.
- Commits: `641fe489` (test RED: callable missing), `89db5b69` (server),
  `e20fd2fa` + `9a0c2f47` (UI tests RED: module missing / region absent),
  `83b23c81` (UI).
- Checks: refusals for another ship's crew, Team Phase, away from the
  Nebula, uncharged or damaged drive, short fuel and same-cycle jump each
  leave the session unchanged and never roll.
- Rendered: Playwright Chromium (Claude in Chrome was unreachable twice) at
  375×812, 1440×900 and 812×375 with reduced motion, against a throwaway
  harness (not committed) mounting the real panel with the in-memory
  transport: no horizontal overflow, CIC mono stack, smallest text is the
  existing 9.28px eyebrow shared with the candidate panel, Roles return link
  visible. Not an authenticated browser session.

## N1.3 #226

- Built: a lost ship is destroyed, its survivor ledger set to 0, its crew
  given the existing destroyed-ship escape state with `activeConsoleRoleId`
  cleared (closing its actions), and the loss counts once for every later
  attempt at that coordinate.
- Commits: `debda201` (test RED), `2e38cc48` (implementation).
- Native proof: AEGIS with no scouting is lost (a d6 cannot reach 9), ship
  destroyed, survivors 0, crew console closed, phase still active.

## N2.1 #227

- Built: `nebulaFleetSettlement` applies the recorded fleet-success policy:
  play closes only when every active vessel has a Nebula result or was
  already destroyed; success if any ship reached, otherwise the existing
  total-fleet-loss outcome. Success commits `phase: success`, a public
  `gameOutcome` `{type, result, cause: candidate-complete, candidateCode: O,
  cycle, occurredAt}`, the survivor outcome, and clears the phase clock. The
  client parses that outcome and the endgame dialog and ship console say
  "New Eden reached through the Deep Nebula in Cycle N".
- Commits: `682883f7` (test RED; the split-group case was green before and
  guards premature success), `c9206db9` (implementation), UI as N1.2.
- Native proof: DIONE with 8 scouts + 1 loss reaches, session `success` with
  the six-field outcome and `survivingShipIds: [dione]`.

## N2.2 #228

- Built: any new request for a ship that already attempted returns its
  original result (`status: recovered`) with no roll, loss, fuel or revision
  change; a request against an older revision gets the stale reply.
- Commits: `2f102538` (test RED), `4d9a9dfe` (implementation).
- Native proof: two different concurrent DIONE requests commit one roll and
  one fuel payment; on real Firestore the loser's retry saw the closed game
  and was refused (`failed-precondition`) without rolling.

## Y2.1 #258

- Proof-only: the receipt module already replays an exact retry before the
  after-receipt crew check, so a former crew member whose console closed
  still reads back their loss. No functional change, so no RED commit; a
  local mutation (crew check before the receipt) made the test fail as
  intended and was discarded.
- Commit: `bf709ac1` (tests), panel retry test in `e20fd2fa`.
- Native proof: after a reconnect, two concurrent exact retries replay the
  identical loss with no state change; the same request id from another crew
  is refused; the later ship still gets exactly one loss bonus.

## Y2.2 #259

- Proof-only, as Y2.1: after the game closed, the original request replays the
  same success; a fresh request is refused without a roll; the workspace
  still shows both results with no attempt offered.
- Commit: `bf709ac1`.
- Native proof: `npm run test:pc10-6:nebula` (Firestore emulator row 11,
  compiled handlers, real server die): 1/1 pass, run twice.

## Rules and shared checks

- `79ae9ac2`: the private-audit rules matrix also denies client read/write of
  `serverState/nebulaJumps` (`npm run test:rules`: 5 files, 178 tests pass).
- After merging integration tip `8cdf3e49`: `npm test` 697 files / 9820
  tests pass; `npm run lint` 0 errors (23 existing warnings, after test-only
  fix `b57e9dd6`); `npm run build`, `npm run build --prefix functions`,
  `npm run typecheck:functions-tests`, `npm run test:copy-consistency` and
  `git diff --check` pass. `npm run test:ticker:browser` passed (smoke
  shards plus normal and reduced lifecycle proofs).
- Re-merged integration tip `675342f5` (Station lanes; conflicts in the
  shared candidate-success outcome type/parser and `ShipConsole` resolved by
  keeping the Station definitions and both panels; the Nebula endgame copy is
  ordered before the generic candidate line). Then: unit and functions suites
  699 files, 9841 pass and 5 fail, all in `src/config/implementationProgress.test.ts`
  ("changelog 0.5.88 ... completed count is 703, but the ledger has 704"),
  inherited from the tip's P630 tracker refresh; this lane changes none of its
  inputs. Lint 0 errors, both builds, Functions test typecheck, copy contract
  and `git diff --check` pass.
- Emulator row 11 (Firestore only, through the reservation wrapper); no
  process remains. The row configuration stays with this worktree until it is
  removed.

## Assumptions (fail-closed)

1. Home edition only (threshold 9 with earlier losses). The preserved
   candidate's Home/Deluxe selector is not built; Deluxe (8, no loss bonus)
   remains an edition rebind follow-up.
2. A damaged Jump Drive cannot attempt the Nebula long jump (the ordinary
   jump's damaged-drive integrity roll is not applied).
3. A lost ship's survivor ledger becomes 0 and no escape pods count, as the
   preserved candidate recorded. The terminal survivor outcome therefore shows
   no lost population for Nebula losses.
4. The lost ship's players take the existing destroyed-ship escape route
   (pending escape, console cleared), which leads to GM reassignment.
5. A facilitator may attempt for a ship only with the scoped GM ship write
   grant, as for ordinary jumps.
6. Ships that reached New Eden are barred only from another Nebula attempt;
   other actions are not yet closed for settled vessels.

## Unresolved acceptance

- No authenticated browser or deployed-build proof; the native proof calls
  compiled handlers in-process against the Firestore emulator (no Auth or
  Functions emulator).
- No immutable debrief record or candidate path steps (E1/E2 lane owns the
  debrief); the success writes the public outcome and survivor outcome only.
- Independent risk review is required (new callables, shared session state,
  terminal transition) and is the orchestrator's.
