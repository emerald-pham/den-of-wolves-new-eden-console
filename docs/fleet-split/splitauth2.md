# Lane splitauth2: role consoles outside the choke points (#647)

## #647 Commands that name another ship, player or craft stay inside the actor's part of the fleet

This lane finishes the gap that [lane splitauth](splitauth.md#unresolved-acceptance-partly-met)
left open. Branch `lane/splitauth2-20261202`, based on `integration/fleet-split-20261202` at
`a63b04755`, and merged with the tip `a84428297` before the final checks.

### Sweep: player console callables that bypass the three choke points

The sweep covered every exported callable in `functions/src/index.ts` and in the callable modules.
For each one, it worked out whether the callable reaches `requireShipCrewAuthority`,
`requireShipCounterAuthority`, `requireConsoleAuthority` or the shared rule. Each callable whose
`ACTION_ADMISSION` row admits a player through a role console or a named ship role was then read
by hand.

**Bypassed the check, now fixed.** The console's ship was never checked against the player's
part:

| Callable | Console ship |
|---|---|
| `repairConsolesFromPhilia` | Dione |
| `repairConsolesFromMacaw` | Capybara (its Scrap is spent) |
| `repairConsolesFromChacau` | Refinery 124 |
| `repairMaliades` (`maliadesCallable.ts`) | Dione |
| `upgradeEndeavourFieldTargets` | Shepherd |
| `recycleWithBoa` | Capybara |
| `chooseBoaMissionReclamationOpportunity` (`boaMissionReclamationCallable.ts`) | Capybara |
| `rollHummingbirdHarvest` and `allocateHummingbirdHarvest` (one shared authority) | Quellon |
| `requestScout` | The entitlement's anchor ship |
| `respondToWolfAmnesty` | The offered ship |
| `relayPdfColonelNews` | Refinery 124 |
| `grantPdfFighterAcePermission` | AEGIS, or Refinery 124 for the P.D.F. wing |

**Already checked by an equivalent rule.** These stay unchanged:

- The Fighter Ace grant's berth check already refused the realistic cross-part grant. Its test
  pins the shared refusal, which now runs first.
- `activateEndeavourEcmDevice`, `advanceEndeavourResearchTrack` and `buildEndeavourScienceDevice`
  check through `requireShepherdGroupMember`.
- The permissioned dismantling commands require Capybara in the holder's group.

**Belongs to another lane.**

- The Wolf attack defence actions belong to splitwolf (#648): AEGIS command and control,
  warheads, every launch and range, escort, support, force-field and boarding choice, the
  Maliades resolution, `commitPdfFighterAceCombat` and its views, and the attack aftermath.
- The Press dispatches belong to the ticker lane (#644).

**Not a role console.** The holder-only craft commands (Blacksmith, Highwall, recharge, cargo,
departure and transit) and the Ally (Union roles have no ship) already require the docked host to
be in the holder's part.

### What was built

- Each fixed command reads `readFleetParts` (or `readFleetPartsWith` in the Boa mission module).
  It then calls `requireFleetPartAdmitted` with the acting player as the anchor and the console
  ship as the target, giving the console refusal.
- The check runs in the same stage as each command's existing role check. It runs in
  `authorize` for console-holder rows. It runs in `authorizeAfterReceipt` for Chacau, the
  Endeavour upgrade and Boa recycling, whose role rule runs after the receipt. In the Boa mission
  choice it runs in the deferred Recycler rule, so a retry still replays first.
- A fleet that never split reads nothing more.
- `functions/src/actionAdmission.ts`: 45 rows now carry a call-site sentence that begins "While the
  fleet is split (#647)". They are this lane's 13 rows, splitauth's 13 direct-target rows and the
  19 choke-point rows that have a player path. The header note now points to those sentences.
  `applyShipCounterSteps`, `setFighterWingCount`, `dismissPopulationAlert`, `dismissUnrestAlert`,
  `rollbackMaintenance` and `selectCandidateEdition` are facilitator-only today, so they have no
  sentence. Splitauth's account listed them among the choke points.
- Nothing changed in `firestore.rules`, the threat model, client code or the copy. No callable
  was added.

### Commits (test before code)

- `7d52d5256` test: 12 refused cross-part attempts. Each fake Firestore gained a fleet-group
  collection read; that is an extension, and no existing test changed.
- `024b0e8b5` feat: the shared check in `index.ts`, `maliadesCallable.ts` and
  `boaMissionReclamationCallable.ts`.
- `0203f7b4e` docs: the admission rows' call-site sentences.
- `59c971879` test: drops an unused binding from the new Fighter Ace test, which the lint flagged.

### Tests and results

- I watched every new test fail before the code was written. Eleven failed because the command
  committed or resolved. The Fighter Ace test failed because the refusal had the wrong message
  ("…must be aboard the fighter source host").
- Unsplit control: `maintenanceCallable` "keeps the same role console working in a fleet that
  never split", plus every existing unsplit success test in the 12 files. Scout-taxi success:
  `scoutTaxiCommunicationCallable` "commits one legal passenger taxi…" still passes.
- `npm run test:functions` passed after the merge: 307 files and 6,084 tests, including the
  Functions test type-check.
- `npm run lint` showed 0 errors and 23 warnings, none of them in files this lane touched.
- `npm run build`, `npm run build --prefix functions` and `git diff --check` all passed.
- No emulator or browser run: this is unit-callable proof with in-memory Firestore doubles.

### Follow-up candidates (not filed)

- **Small-craft captain consoles.** `runSmallShipMaintenance`, `runVulcanAdditionalLabour`,
  `repairGorgoneionWithDrones`, `repairWarriorWithDrones`, `transferBaseCapybaraCargo` and
  `jumpSmallShip` check the docked host but not the captain's part. A fix needs a ruling on
  where a craft captain stands: their berth or their craft's host. It does not block #647's
  core-ship scope.
- **Console reads.** `getCommissarPurgeAuthority`, `getGorgoneionMissionSupportProjection`,
  `readBoaMissionReclamationWorkspace` and `getSmallShipJumpWorkspace` can still show a console
  ship from another part. They are read-only.
- **Ship-role extras.** `popShipConfetti` (cosmetic) and `submitCivilUnrestGrievance` (ship
  team) do not check the part.

### Assumptions (fail-closed readings)

- A Capybara Recycler's or Boa holder's console is Capybara's, even though the Boa may be docked
  elsewhere.
- An amnesty answer is a captain's console action on the offered ship.
- A scout request uses the entitlement's anchor ship as its console ship.
