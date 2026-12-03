# Lane splitauth: authority follows the part (#647)

## #647 Commands that name another ship, player or craft stay inside the actor's part of the fleet

Slice 2 of the [fleet split inventory](inventory.md#recommended-slices). Branch
`lane/splitauth-20261202`, based on `integration/fleet-split-20261202` at `a40c7c471`.

### What was built

- **One shared check.** `functions/src/fleetPartAdmission.ts` holds the rule.
  `admitFleetPart(parts, anchor, targets)` takes the parsed fleet groups, an anchor (the
  acting player, or a ship) and the named ships and players. A target outside the anchor's
  part is refused, and so is an anchor that belongs to no part (fail closed).
  `readFleetParts` reads `sessions/{id}/fleetGroups` only when the session has a
  `fleetPartitionRevision`, meaning the facilitator has confirmed a split at least once.
  A fleet that has never split reads nothing more. A fleet with one group admits every
  target. `requireFleetPartAdmitted` raises `permission-denied`.
- **Where the check runs.** It is applied to every command the inventory lists for this
  slice:

  | Command | Anchor | Target |
  |---|---|---|
  | Role consoles after a scout taxi (`requireShipCrewAuthority`, `requireShipCounterAuthority` and `requireConsoleAuthority`, players only) | Acting player | The console's ship |
  | `assignReplacementRole` | Target player | The role's ship (for a small craft, its host) |
  | `transferShuttleControlCommand`, reclaim and hand-off | Owner | The craft's current dock, its new dock and the new holder |
  | `transferVipCard` | Giver | Recipient |
  | `recordPresidentialVisit` | President | Visited ship |
  | `consentCommissarPurge` | Captain | Own ship (console refusal) |
  | `applyCommissarPurge` | Commissar | Purged ship |
  | `runWolfAgentDetectorTest` | Scientist | Tested player |
  | `startWolfConsoleVisit` and `resolveWolfConsoleSabotage` | The Wolf | Sabotaged ship |
  | `resolveArrestPosse` | Arrest target | Every posse member |
  | `attestVipHostVisit` | VIP Host | Visited ship |
  | `setSmallShipDocking` (re-dock of an attached craft) | Current host | New host |
  | `applyGorgoneionMissionSupport` | Gorgoneion's host | Every ship (the shared deck reaches every part) |

- **What did not change.** Facilitator direct edits stay exempt, because the GM path
  returns before the check. Facilitator commands that record a player's physical action
  check that player's part instead. `sendScoutTaxiTransfer` is unchanged and is still the
  only path between parts. Wolf attack defence (#648), the Press and ticker (#644), and the
  jump and partition lifecycle (#646) were not touched. No change was made to
  `firestore.rules`, the threat model or client code.
- **Wording.** There are three refusals. "That ship or player is with another part of the
  fleet. Choose one in the same part; only a scout taxi crosses between parts." is the
  default. "Your console's ship is with another part of the fleet. Take a scout taxi back
  aboard to use it." is for remote consoles and captain consent. "Gorgoneion mission
  support waits while the fleet is split: the one mission deck serves every part." is for
  Gorgoneion support.

### Changed callables (for the independent risk review)

**Direct edits:** `transferShuttleControlCommand`, `transferVipCard`,
`recordPresidentialVisit`, `consentCommissarPurge`, `applyCommissarPurge`,
`runWolfAgentDetectorTest`, `startWolfConsoleVisit`, `resolveWolfConsoleSabotage`,
`resolveArrestPosse`, `attestVipHostVisit`, `setSmallShipDocking`,
`applyGorgoneionMissionSupport` and `assignReplacementRole`.

**Through the console choke points, players only:** `runMaintenance`,
`rollbackMaintenance`, `runVoyage33Maintenance`, `applyShipCounterSteps`, `jumpShip`,
`attemptNebulaJump`, `jumpVoyage33`, `dockVoyage33`, `drawVipCard`, `rerollVipUnrest`,
`rerollHostedShipMaintenance`, `dismissPopulationAlert`, `dismissUnrestAlert`,
`buildFighter`, `setFighterWingCount`, `exchangeAegisFighterWings`, `setShipConsoleLock`,
`setFleetRedAlert`, `unlockPressAirspace`, `publishAdmiralDirectiveCommand`,
`recordPresidentActionCommand`, `updatePoliticalCapital`, `executeCandidateAction`,
`readCandidateWorkspace` and `selectCandidateEdition`. The maintenance commands' Joint
Engineering and Dione VIP Host branches skip the ship-crew choke point, so
`requireMaintenanceRoleAuthority` checks their ship's part directly (risk review S2). The facilitator-only
`adjustShip*`, `addShipDamage`, `repairAllShipDamage` and `moveShipToLocation` reach a
choke point only through the GM path, which is exempt. No new callable or trigger was
added.

### Commits (test before code)

- `8357d11bc` test, then `87c896193` code: the shared rule.
- `3e39ff808` test, then `7b7d2e11a` code: shuttle reclaim and holder docking.
- `40e4e6fc2` test, then `b8750d972` code: VIP card, Presidential Visit and Commissar
  purge.
- `13a01eae6`: refactor. The reader moved into the module so sibling callable modules can
  use it.
- `f965a36a9` test, then `717f3206e` code: the detector, console sabotage, posse, VIP Host
  visit, small-ship docking, Gorgoneion support, replacement roles and remote consoles.
- `5df43f6ea`: a comment in `actionAdmission.ts` that points to the rule.

### Tests and results

- One refused cross-part attempt per command, in the existing callable test files:
  `shuttleControlCallable` (reclaim, and a hand-off to a taxied holder),
  `vipCardsCallable`, `presidentWorkspaceCallable`, `commissarPurgeCallable` (purge, and
  consent from a remote console), `wolfAgentDetectorCallable`, `wolfConsoleSabotageCallable`
  (start, and resolve after a taxi), `arrestPosseResolutionCallable`,
  `pc09VipHostHandlersCallable`, `smallShipCallable`, `gorgoneionMissionSupportCallable`,
  `replacementCallable` and `maintenanceCallable` (remote console). Each was observed
  failing before its code: the promise resolved or committed instead of rejecting.
- **Unsplit control.** `maintenanceCallable` "keeps the same role console working in a
  fleet that never split" runs the same command without a partition marker and commits.
  Every existing unsplit test in the suite still passes.
- **Taxi success.** The existing `scoutTaxiCommunicationCallable` test "commits one legal
  passenger taxi…" runs with `fleetPartitionRevision: 1` and still commits. The module test
  shows that a taxied player is admitted for the part they arrived in.
- **Test mocks.** Each test file's fake Firestore gained a `fleetGroups` collection read
  (an extension, not a weakening). This was done in the test-only commits.
- **Commands run.** `npm run test:functions` passed: 307 files and 6,064 tests, including
  the Functions test type-check. `npm run lint` showed 0 errors; its 23 warnings are all in
  files this lane did not touch. `npm run build` and `npm run build --prefix functions`
  passed. `npm run test:copy-consistency` passed. `git diff --check` was clean. The rules
  tests were not run, because `firestore.rules` did not change.

### Gameplay and emulator proof, and its limits

There is no emulator or browser run. The proof is from unit callables with in-memory
Firestore doubles. No UI changed: member projections and the rules already limit what
each part sees, so the client does not offer cross-part targets in normal play. These
refusals stop forged or stale requests.

### Unresolved acceptance (partly met)

The remote-console check covers the three ship-console choke points. Console actions that
admit through `coreConsoleActor` or `requireConsoleCrewSettled` without those helpers do
not get the new check. Those are Philia and Macaw console repair, the Fighter Ace
permission, and the Maliades and P.D.F. escort launches. The inventory already marks them
as group-checked through their docked host or berth, and the launches belong to #648. A
complete sweep would route those through the same rule.

### Assumptions (fail-closed readings)

- **Split marker.** `fleetPartitionRevision` marks a fleet that has ever split. Only then
  are the groups read. Groups are created only by a confirmed partition, so before the
  first one the fleet is one part.
- **Anchors that belong to no part.** During a split, an actor or anchor ship with no part
  is refused.
- **Gorgoneion support** is refused during a split, because the one mission deck reaches
  every part.
- **Small craft.** An attached craft re-docks only within its current host's part. A
  detached craft keeps its existing coordinate rule and is not checked here; the
  facilitator places it.
- **Replacement roles for a detached small craft** are refused during a split, because the
  craft is in no part.
- **Facilitator custody remedies** (shuttle hand-off by a facilitator) stay exempt as
  direct edits.

### Player-facing changelog line (for the orchestrator)

While the fleet is split, consoles, VIP cards, visits, purges, detector tests, posses and
shuttle reclaims work only inside your own part of the fleet; a scout taxi is the only way
across.
