# Lane battlesheet: the Admiral operates the AEGIS Battle Sheet (#628)

PC10.7 + PC10.8 batch, release 0.5.90. Branch `lane/battlesheet-20261201`,
worktree `../dow-worktrees/lane-battlesheet`, from
`origin/integration/pc10-7-8-20261201` at `f11b7f658`.

## #628 The Admiral operates the AEGIS Battle Sheet when no Executive Officer is seated

**Status: met** (callable, lifecycle trigger, client and rendered seams; one
12-player native attack, see below).

**Owner decision, 2026-12-01.** Option 1 of #628: the Admiral operates the
AEGIS Battle Sheet whenever no Executive Officer is seated (8–10, 12, 14 and
16 players, and any table where the Executive Officer seat is vacant; the
11-player preset seats an Executive Officer). Recorded as `PC10.7-628` in
`docs/PRODUCT_MILESTONE_ASSUMPTIONS.md`.

Later corrections by lane `bsfix` (independent risk review R1–R3) are in
`docs/pc10-7-8/bsfix.md`: a replacement role now ends Battle Sheet operation
and ownership, the Admiral's console follows the operator the server
publishes rather than the seat list, and the locked-range hold below has no
in-app recovery yet.

### What was built

- **Server (one authority path).** A new operator rule in
  `functions/src/index.ts`: `aegisBattleSheetOperatorRoleId` returns
  `executive-officer` while that seat is filled, otherwise `admiral`.
  `readAegisBattleSheetOperator` reads `sessions/{id}/seats/executive-officer`
  inside the caller's transaction, beside the players it already reads.
  Every Battle Sheet read and commit uses it, and the role is recorded on each
  committed marker (`actorRoleId` is `executive-officer` or `admiral`).
- **Lifecycle trigger.** Enriched warheads, Command and Control and range
  automation now wait for the operator (the Admiral at 12 players) instead of
  auto-recording "unavailable". The facilitator's decision summary gains
  `battleSheetOperator`. New reasons `no-configured-admiral`,
  `no-current-admiral` and `admiral-disconnected` apply when the Admiral
  operates. The facilitator's Long Range recovery warhead gate uses the same
  rule.
- **Copy fix found by the new test.** The automatic "weapons unavailable"
  result read "AEGIS long Range…" (lower-case range). It now reads "AEGIS Long
  Range weapons unavailable; …", and names the Admiral when the Admiral
  operates.
- **Client.** `src/lib/aegisBattleSheet.ts` reads the seat list.
  `FleetConsoleWorkspace` gives the Admiral's console an "AEGIS Battle Sheet"
  notice ("No Executive Officer is seated, so you fire the AEGIS weapons and
  use Command and Control."), plus the enriched warhead, Command and Control
  and range panels, but only while no Executive Officer seat is claimed. It
  shows nothing before the seat list loads. The panels take an `operator`
  prop, and `useWolfAttackChoiceAuthority` accepts `admiral`. The GM summary
  shows an "AEGIS Battle Sheet" row ("Admiral // no Executive Officer is
  seated") and labels the warhead, Command and Control and range rows with
  the operator. The parser accepts the new field and reasons. The boarding
  special-choice panel was already on the Admiral's console and needed no
  change.
- **Docs and release.** Owner ruling `PC10.7-628`; one player line in the top
  0.5.90 entry of `src/changelog.ts`, with the progress line still last.

### Changed authority checks (for the independent review)

All in `functions/src/index.ts` unless noted. The "operator" is computed per
transaction by `aegisBattleSheetOperatorRoleId(seat, players)`. It is
`executive-officer` if the seat record is `claimed` or has a `holderUid`, or
if any player record has `role: 'player'`, is not kicked, has
`replacementStatus == null` and is bound (`boundCoreConsoleRole`) to
`executive-officer`. Otherwise it is `admiral`.

| Callable or path | Before | Now |
|---|---|---|
| `getAegisCommandAndControl` | `requireAegisExecutiveOfficerPlayer` (XO console, bound XO) | `requireAegisBattleSheetOperatorPlayer(player, uid, operator)`; adds a seat read. Berth check unchanged. |
| `applyAegisCommandAndControl`, `passAegisCommandAndControl` | admission `coreConsoleActor(uid, player, 'executive-officer')` | `coreConsoleActor(uid, player, operator)`; refusal wording `aegisBattleSheetConsoleRefusal(operator)`; marker and audit `actorRoleId: operator`. |
| `getAegisEnrichedWarheadChoice` | XO player check | operator player check; now also reads `players` and the seat. |
| `commitAegisEnrichedWarheadChoice` | XO console admission | operator console admission; now reads `players` and the seat; marker `actorRoleId: operator`. |
| `getWolfRangeActionChoice` | XO player check | operator player check. |
| `commitWolfRangeActionChoice`, `assignWolfRangeTargets` | `aegisWolfRangeConsoleAdmission(..., 'executive-officer')` | `aegisWolfRangeConsoleAdmission(..., operator)`; decision and audit `actorRoleId: operator`. The locked-dice owner check (`decision.actorUid === uid`) is unchanged. |
| `getWolfBoardingSpecialChoice` (AEGIS reroll) | XO player check | operator player check; snapshot computed with the operator. |
| `commitWolfBoardingSpecialChoice` (AEGIS reroll) | `boardingSpecialConsoleHolderUid` on XO console; XO player check before the receipt and in the step | console holder, both player checks and the refusal use the operator. |
| `getWolfBoardingDefenceChoice`, `commitWolfBoardingDefenceChoice` | snapshot names the XO as `aegisRerollActorUid` | snapshot names the operator, so the boarding stage order matches the special-choice callables. |
| `wolfBoardingProtocolSnapshot` | AEGIS reroll actor = current XO aboard AEGIS | the current operator aboard AEGIS (no replacement role); new required `battleSheetOperator` argument. |
| `reconcileWolfAttackProgress` (trigger) | warhead, C&C and range gates on the XO; summary actors are XOs | the same gates on the operator; one extra seat read before any write. |
| `advanceWolfAttackToLongRange` (facilitator recovery) | refuses while an XO owes the warhead choice | refuses while the operator owes it. |
| Stored-marker parsers (`aegisCommandAndControlUse`, `aegisCommandAndControlPass`, `currentAegisEnrichedWarheads`) | `actorRoleId === 'executive-officer'` | `executive-officer` or `admiral`. |
| `functions/src/actionAdmission.ts` | rows describe "AEGIS Executive Officer console" | the nine affected rows now describe the Battle Sheet operator console. These are declarations only; actor paths are unchanged. |

Unchanged: the Wing Commander's fighter bays and fighter range choices, the
Pallas and its reroll (the Executive Officer's shuttle, not the Battle
Sheet), Firestore rules, and every client write rule. No new client writes.
No callable or trigger was added or renamed. No threat-model change.

### Seat changes mid-attack (fail closed, recorded)

The rules skill (wolf-attacks: the attack steps and the Battle Sheet) has
nothing on a seat filling or emptying mid-attack, so it is a facilitator call.
Chosen reading, also in `PC10.7-628`:

- The operator is read again in every Battle Sheet read and commit.
- A committed choice stands and records its role.
- An uncommitted choice belongs to whoever operates the sheet at commit time.
  A former operator is refused, even on an exact retry, because admission
  runs before the receipt replay.
- Locked range dice stay bound to the player who locked them. If the operator
  changes before their targets are assigned, the former operator is refused
  by the console check and the new one by the lock owner check. The range
  then holds; it is never handed to someone else. There is no in-app
  recovery for that hold yet: the facilitator's attack progress recovery
  (`advanceWolfAttackToLongRange`) only moves targeting to Long Range, so
  the attack stays held. Follow-up: candidate #635.

### Commits

| Commit | Kind |
|---|---|
| `69ac4cab1` | test: callable, lifecycle and boarding tests (red observed: 9 range-file and 3 C&C-file failures) |
| `1824d7487` | test: the existing R2 boarding test expects `no-current-admiral` for a removed or kicked Executive Officer (red on the pre-change code: 4 failures, checked by running it against that commit's `index.ts`) |
| `67b58be19` | feat: server |
| `b92e37b2e` | test: the terminal-freeze detector string follows the new snapshot call (see test notes) |
| `d9c62839b` | test: client tests (red observed: 4 failures) |
| `9d19d9c61` | feat: client |
| `cfeba8585` | docs: owner ruling and changelog line |
| `bcac712d7` | refactor: the notice is its own component |
| (this file) | docs: evidence and the native proof script |

### Test notes (nontechnical)

- **Added:** callable tests for the Admiral at 12 players (range lock and
  assign, warheads, Command and Control redirect and pass, AEGIS boarding
  reroll), and refusals (the Admiral while an Executive Officer is seated,
  even one who is disconnected or away from the console; the Wing Commander
  while the Admiral operates; a claimed seat record with no bound player
  record). Also added: mid-attack seat changes in both directions, the
  lifecycle waiting for the Admiral, and the summary naming the operator
  either way. On the client: the Admiral's console with and without a seated
  Executive Officer and before seats load, the GM summary, and the summary
  parser.
- Three of the refusal tests and two client "keep off" tests already passed
  before the change. They guard the rule that the Admiral never operates
  while an Executive Officer is seated, which the change could have broken.
- **Changed:** one existing boarding test (R2). A removed or kicked Executive
  Officer now leaves the AEGIS reroll to the Admiral, so with no Admiral
  aboard the recorded reason names the Admiral. The replaced and wrong-berth
  cases still expect the Executive Officer reason. Also changed: the
  terminal-freeze detector string, because the boarding snapshot call gained
  an argument. The detector still requires that delegation and the snapshot's
  `requireActiveGameplayPhase`. This test-only commit followed the server
  commit, because the full suite revealed it. It is not a test-first change.
- No test was skipped, weakened or deleted.

### Focused commands and results

- `npm run test:functions` (includes `typecheck:functions-tests`): see the
  final run at the end of this section.
- Touched Functions files: `wolfAttackRangeCallable`,
  `wolfCommandAndControlCallable` and `wolfBoardingCallable`: 290/290.
  `terminalFreezePolicy`: 15/15.
- Unit: `FleetConsoleWorkspace.battleSheet`, `GmWolfDecisionSummary`,
  `firestore`, the Aegis/Wolf panels, `GmConsole`, `ShipConsole` and
  `PC07AttackChoicesReview`: 28 files, 482 tests passed.
- `npm run test:copy-consistency`: passed. `src/changelog.test.ts` and
  `src/repositoryGuidance.test.ts`: 44 passed.
- `npm run build --prefix functions`, `npx tsc -b`: clean.

### Rendered UI inspection

Claude in Chrome was not connected (two attempts), so the repo's locked
Playwright Chromium was used. A scratch review page, not committed, rendered
the real notice, the warhead, Command and Control and range panel
presenters, and the GM summary with the Admiral as operator.

- Sizes: 375×812 phone, 1440×900 desktop, 812×375 landscape.
- No horizontal overflow at any size, or at 200% root font size.
- Font: the shared `ui-monospace` stack, 14px body and 16px heading.
  Contrast is light text on the existing CIC panel background.
- The first Tab reaches the page's back link (a stand-in in the scratch page).
- The notice and panels reuse the existing `aegis-cnc-panel cic-frame`
  styles. No CSS changed.
- In the app the panels sit inside the ship console, which keeps its existing
  route back to Roles. No new route.

### 12-player native attack

`node scripts/test-pc10-7-battlesheet-admiral.emulator.mjs` (new; no
`package.json` script added), on emulator row 3 (`npm run emulators:configure
-- auto`). The run used local Functions built from this branch and Base at 12
players, with roles admiral, wing-commander, dione-engineer, dione-president,
icebreaker-engineer, icebreaker-miner, shepherd-engineer, shepherd-scientist,
quellon-engineer, quellon-explorer, refinery-124-engineer and
refinery-124-pdf-colonel. There is no Executive Officer. Every actor is an
authenticated HTTP actor on the production callables. The run covered
ordinary AEGIS maintenance in cycles 1 and 2, the deferred cycle 1 attack,
the cycle 2 printed attack (5 Assault Transports with 10 Wolf Fighter Wings)
and real dice. Result **pass** (session `tQdnfNX9mYAOjRxL8lxP`):

- The facilitator summary at targeting carried `battleSheetOperator: 'admiral'`.
- The Wing Commander's Command and Control read was refused: "The active
  AEGIS Admiral console is required while no Executive Officer is seated."
- The Admiral passed Command and Control (`actorRoleId: 'admiral'`; the exact
  retry replayed).
- The Admiral fired at every range with `actorRoleId: 'admiral'`:
  - Long Range: missile launchers;
  - Medium Range: missile launchers and point-defence lasers;
  - Short Range: point-defence lasers.
  Every range assigned its hits.
- At boarding, the Admiral took the AEGIS reroll
  (`boardingRerollAvailability.aegis: committed`), and the attack resolved.

Limits: enriched warheads were unavailable in this attack, so the Admiral's
warhead purchase is proven only by the callable test. The fighter launch
sources were uncharged, and no browser member took part. The console is
covered by the rendered check above and the component test. This is a
focused attack proof, not a full-game rerun. Shortcuts: the local GM access
grant, the driver's Team Phase clock acceleration and read-only Admin SDK
state reads. Evidence JSON was written to the scratchpad and not retained in
the repository. The row's ports were free after the run.

### Unresolved acceptance and assumptions

- Assumption (recorded): what counts as "seated", and the mid-attack
  handling above.
- The Admiral's console reads the seat list to decide whether to show the
  controls. The server can be stricter: a player record still bound to the
  Executive Officer seat with the seat open. There, the Admiral sees the
  controls but the server refuses them, so the panels show the refusal.
  Fail closed.
