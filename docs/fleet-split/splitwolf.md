# Lane splitwolf: Wolf attacks stay inside the attacked part (#648)

Fleet-split batch after 0.5.90. Branch `lane/splitwolf-20261202`, worktree
`../dow-worktrees/lane-splitwolf`, from `origin/integration/fleet-split-20261202`
at `a40c7c471`. Emulator row 8.

## #648 Wolf attacks stay inside the attacked part of a split fleet

**Status: met** (callable, trigger, projection and rules seams). No gameplay run;
see the limits below.

### Blocking defect found first: a split part's attack could not progress

The inventory read the code but did not run a split attack. The first split test
showed that every split attack stalled at targeting. The declaration stores the
part's own ring (for example `icebreaker, quellon, shepherd`), but
`parseWolfTargetingReceipt` accepted only the five-, six- and seven-ship tables,
and `finalizeWolfAttack` and `calculateWolfAttack` refused any other ring. So the
range, boarding, Commander and Ace reads all refused the receipt as "malformed or
stale", and the lifecycle trigger returned without progress.

Repair, kept inside the attack code:

- `isPrintedOrderWolfTargetRing` (`wolfCombatMath.ts`): a ring is valid when it
  is the printed order restricted to the targeted ships. Finalization and the
  full calculation use it.
- `parseWolfTargetingReceipt(value, configuredRing?)`: a ring other than the
  three tables is accepted only when it equals the attack's own configured ring
  (`configuredWolfTargetRingForAttack`). Without that ring the parser still
  refuses every other subset, so the existing test "denying arbitrary subsets"
  is unchanged and still passes.

### What was built

**Defenders come only from the attacked part.** One predicate,
`wolfAttackDefends(attack, shipId)` (`functions/src/index.ts`): true when the
attack has no stored part (as before) or its `targetGroupVesselIds` holds the
ship; a malformed part defends with no ship.

- Owner predicates `currentWolfRoleOwners` and
  `currentWolfAegisBattleSheetOperators` take the attack and return no owner for
  a ship outside the part. Every owner gate follows: Battle Sheet operator,
  warheads, Command and Control, range waits, fighter and escort range owners,
  Ace source commander and the facilitator's decision summary.
- Sources outside the part are not considered at all, so they record no
  automatic choice: AEGIS fighter bays, the P.D.F. escort wing (Refinery 124),
  Maliades (Dione), the Highwall and Boa (by their docking host) and the
  Gorgoneion missile array (by its host).
- AEGIS outside the part has no range weapons (`requireWolfRangeState` returns
  no AEGIS actions and skips the AEGIS authority reads), buys no warheads, and
  its Command and Control is recorded unavailable.
- Boarding: support craft docked outside the part neither relocate nor reroll.
  The AEGIS reroll already applies only when AEGIS itself is boarded.
- Authority: `requireAegisExecutiveOfficerCurrentBerth`, `requireAegisAttackBerth`,
  `aegisWolfRangeConsoleAdmission` and `requireWolfFighterLaunchCurrentBerth`
  take the attack and refuse a ship outside the part (`permission-denied`, "Only
  ships in the attacked part of the fleet can defend this attack."). The P.D.F.
  and Maliades launch reads and launches check the same.

**The member attack view reaches only the attacked part.** At declaration, when
the part does not hold every active ship, the attack records
`audienceGroupId` (the target group). `projectWolfAttackMemberView` copies it to
`wolfAttackAudience/current`, refusing a malformed value, and
`isWolfAttackMemberView` (shared with the client listener) accepts it. The
Firestore rule lets a member read a view with `audienceGroupId` only as a
facilitator or a current member of that group or its merged lineage
(`isCurrentFleetGroupHistoryReader`). A denied member's listener already reopens
with backoff and shows no attack. An unsplit attack records no part and reads as
before.

**DRADIS contact.** `triggerDradisContact` takes an optional `viewerShipId`, the
facilitator's DRADIS perspective ship. While the fleet is split it records the
group holding that ship as `dradisContactGroupId` and refuses a contact with no
perspective ship in a part (`invalid-argument`). With one fleet it records no
part and clears a part left from an earlier split. The GM's expanded DRADIS
(`ShipPlot` and the GM console) sends its perspective ship. No visible UI
change.

**Pursuit emergency marker.** The root marker carries no part, so
`getCurrentMemberSession`'s reader reads the protected navigation authority
(only while a marker exists) and passes its `groupIds`. A split fleet whose
authority is unreadable shows the marker to no part. `memberSessionProjection`
drops the contact time and the marker for a member outside their part; the part
fields are never copied to the member DTO.

### Commits

| Commit | Kind |
|---|---|
| `0f31ec993` | test: split ring parser and finalization (red: parser and finalize refused the split ring; the reversed-ring control passed) |
| `9310a8c31` | fix: printed-order ring and configured-ring parsing |
| `f68d62879` | test: five callable/trigger tests (red: every cross-part read and command was accepted, and the attack waited) |
| `82bc129bc` | fix: type narrowing in the parser (found by `typecheck:functions-tests`) |
| `f5485919a` | fix: defenders only from the attacked part |
| `6ede1a189` | test: projection, declaration and rules (red: 3 Functions tests; rules 1 of 189 failed) |
| `d16c53fd3` | fix: attack view audience part and rule |
| `31178cc48` | test: DRADIS and pursuit projection, reader, callable and client (all red) |
| `7182fe285` | fix: DRADIS and pursuit parts |
| `26548ec7f` | test-only: lint in the reader test; assertions unchanged |

### Test notes (nontechnical)

- **Added:** `functions/src/wolfAttackSplitDefenders.test.ts` (new): AEGIS weapons
  (with an unsplit control that still waits), AEGIS fighter bays, warheads and
  Command and Control, the P.D.F. escort and Maliades, support craft (the
  attacked part's Highwall still holds the range; the other part's Boa and
  Gorgoneion do not) and a Pallas relocation from the other part. Ring tests in
  `wolfCommanderRerolls.test.ts` and `wolfCombatMath.test.ts`. Audience tests in
  `wolfAttackAudience.test.ts` and `wolfAttackDeclarationCallable.test.ts` (the
  unsplit declaration test passed before the change; it guards "as before").
  One rules test: the attacked part and the facilitator read, the other part and
  the Press Officer in it are denied, an unsplit view stays readable, a malformed
  part is denied. Alarm tests in `memberSession.test.ts`,
  `memberSessionCallable.test.ts`, `dradisContactCallable.test.ts`,
  `src/lib/sessionService.test.ts` and `src/components/ShipPlot.test.tsx`.
- **Changed:** the DRADIS callable test harness now answers the fleet-group read
  and provides `FieldValue.delete`. Its three existing assertions are unchanged.
- No test was skipped, weakened or deleted.

### Focused commands and results

After merging the integration tip `5676164ae` (splitauth, splitauth3, splitlife and
ticker; both merges clean):

- `npm run test:functions` (type-check included): 311 files, 6141 tests passed.
- `npm run test:rules` on row 8: 8 files, 193 passed.
- Unit: `ShipPlot`, `ShipPlotLocalAuthority`, `sessionService`, `firestore`,
  `GmConsole`, `App`, `FleetConsoleWorkspace.battleSheet`: 7 files, 786 passed.
- `npm run lint`: 0 errors, 24 warnings (none in files this lane touched).
  `npm run build` and `npm run build --prefix functions`: clean.
  `npm run test:copy-consistency`: passed. `git diff --check`: clean.
- `npm run test:ticker:browser` (the session projection changed): passed, all 24
  smoke cases and both lifecycle proofs. Earlier runs on pre-merge trees also
  passed (one was stopped part-way when a merge landed; it had failed nothing).

### Changed deployment surface (for the independent risk review)

- Callables whose authority changed: `getAegisCommandAndControl`,
  `applyAegisCommandAndControl`, `passAegisCommandAndControl`,
  `getAegisEnrichedWarheadChoice`, `commitAegisEnrichedWarheadChoice`,
  `getAegisFighterWingLaunch`, `launchAegisFighterWing`,
  `getWolfRangeActionChoice`, `commitWolfRangeActionChoice`,
  `assignWolfRangeTargets`, `getWolfFighterRangeActionChoice`,
  `commitWolfFighterRangeActionChoice`, `getWolfRangeSupportActionChoice`,
  `commitWolfRangeSupportActionChoice`, `getWolfEscortRangeActionChoice`,
  `commitWolfEscortRangeActionChoice`, `getPdfEscortWingLaunch`,
  `launchPdfEscortWing`, `getDioneMaliadesLaunch`, `launchDioneMaliades`,
  `passWolfFighterLaunchChoice`, `getWolfBoardingDefenceChoice`,
  `commitWolfBoardingDefenceChoice`, `getWolfBoardingSpecialChoice`,
  `commitWolfBoardingSpecialChoice`, `grantPdfFighterAcePermission`,
  `getPdfFighterAceCombatView`, `commitPdfFighterAceCombat`,
  `triggerDradisContact` (new optional `viewerShipId`).
- Callables whose reads changed (split ring parsing): the Commander targeting
  callables and `advanceWolfAttackToLongRange`.
- Declaration: `declareWolfAttack` writes `audienceGroupId` on a split attack.
- Trigger: `advanceWolfAttackLifecycle` (defender gates, split ring, boarding).
- Projection: `getCurrentMemberSession` (one extra read of
  `sessions/{id}/serverState/navigation` while a pursuit emergency marker exists).
- Rules: `sessions/{id}/wolfAttackAudience/{projectionId}` admits
  `audienceGroupId` and restricts its readers.
- Client: `isWolfAttackMemberView` (shared parser), `triggerDradisContact`
  payload, `DradisEffectControls`, `ShipPlot`, `GmConsole`.
- No callable or trigger was added or renamed. No new client write. No
  threat-model change.

### Limits

- No gameplay or emulator attack run: the proof is the callable, trigger,
  projection and rules seams on modelled production data
  (`sessions/{id}/fleetGroups`). A split attack had never progressed before this
  change, so a native split attack run is the strongest next proof.
- Rendered UI: no visible change (the DRADIS button sends the perspective ship it
  already shows), so no screen inspection was done.

### Assumptions (fail-closed readings)

- **No part recorded means as before.** An attack declared before this change
  (no `targetGroupVesselIds`) is defended by every active ship.
- **Reasons.** AEGIS outside the part is recorded with the existing "no current
  operator" reason in the facilitator's summary and Command and Control record,
  not a new reason. Members see nothing about it.
- **DRADIS during a split** reaches the part holding the facilitator's DRADIS
  perspective ship. The rules are silent; the contact is an alarm at one part's
  table.
- **The pursuit marker** reaches the parts the protected authority lists; an
  unreadable authority on a split fleet reaches no part.

### Follow-up candidates (not filed)

- **Pursuit emergency pause blocks the unaffected part.** Commands in the other
  part still refuse with the "Gameplay is paused…" message, which now names a
  pause that part cannot see. Not blocking.
- **Facilitator summary reason for an out-of-part AEGIS** ("no current
  operator" rather than "in the other part"). Not blocking.
- **GM DRADIS effect names the part it reaches** while the fleet is split. Not
  blocking.
- **Native split-attack run** through declaration, ranges and boarding on the
  emulator. Not blocking.

### Player note (for the release changelog)

While the fleet is split, a Wolf attack is fought and seen only by the part it
attacks, and DRADIS and pursuit alarms sound only in the part they concern.
