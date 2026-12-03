# Lane splitauth3: small-craft Captains and ship confetti (#647)

## #647 Commands that name another ship, player or craft stay inside the actor's part of the fleet

This lane closes two follow-ups that [lane splitauth2](splitauth2.md#follow-up-candidates-not-filed)
listed: the small-craft Captain consoles and `popShipConfetti`. Branch `lane/splitauth3-20261202`,
based on `integration/fleet-split-20261202` at `34f8fcc02`. It was merged with the tip `70530da7e`
before the final checks.

### Rules check

The `den-of-wolves-new-eden` skill was checked through `references/core-rules.md`,
`references/facilitation.md` and `references/ships.md`. While the fleet is split, players may not
communicate between the parts, and a scout taxi is the only crossing. The small-ship rules say a
small ship must be docked with a ship during each Team Time and Wolf Attack, and that it draws its
fuel and supplies from that ship. The rules do not say which part a craft Captain stands in. The
fail-closed reading below therefore applies.

### What was built

- **A shared small-craft rule.** `admitSmallCraftCaptain` and `requireSmallCraftCaptainAdmitted`
  in `functions/src/fleetPartAdmission.ts` work out which part the craft is in. A docked craft is
  in its host's part. An undocked craft is in the part whose ships share its chart coordinate. The
  rule then checks the Captain, and any other named ship, against `admitFleetPart`.
- **When the rule refuses.** If the craft's part cannot be determined during a split, the command
  is refused with the reason `craft-unplaced`. This covers a craft with no placement, a host that
  is in no part, and a coordinate that matches no part. A fleet that never split admits everything
  and reads nothing more. The refusal is the existing console wording: "Your console's ship is with
  another part of the fleet. Take a scout taxi back aboard to use it."
- **Craft Captain consoles.** Each callable runs the rule once the docked host is known:

  | Callable | Where the check runs | Ships checked |
  |---|---|---|
  | `runSmallShipMaintenance` (`index.ts`) | `authorize`, players only; the GM path is exempt | Docked host |
  | `runVulcanAdditionalLabour` (`index.ts`) | `authorize`, players only; the GM path is exempt | Docked host and `targetShipId` |
  | `repairGorgoneionWithDrones` | `preconditions`, after the host is verified | Docked host |
  | `repairWarriorWithDrones` | `preconditions`, after the host is verified | Docked host |
  | `transferBaseCapybaraCargo` | The fresh assessment, after the dock is matched | Docked host |
  | `jumpSmallShip` (`smallShipJump.ts`) | `preconditions`, after `requireActiveHost` | Docked host |

  `jumpSmallShip` now takes a required `readFleetParts` dependency, which `index.ts` injects.
- **Every one of the six commands already required a docked host.** The coordinate branch of the
  rule is therefore not reached by any of them today. It is unit-tested and ready for a detached
  craft command.
- **`popShipConfetti` (`index.ts`).** A player may fire only a dispenser on a ship in their current
  part of the fleet. The check runs in `authorize`, after the active-ship check. The Press shuttle
  dispenser and the GM path are unchanged.
- **Admission rows.** `functions/src/actionAdmission.ts` gained a sentence beginning "While the fleet
  is split (#647)" on all seven rows.
- **What did not change.** This lane did not touch `firestore.rules`, the threat model, client code,
  player copy, `submitCivilUnrestGrievance` or the read-only projections (those belong to #649),
  including `getSmallShipJumpWorkspace`. No callable was added.

### Changed callables (for the independent risk review)

`runSmallShipMaintenance`, `runVulcanAdditionalLabour`, `repairGorgoneionWithDrones`,
`repairWarriorWithDrones`, `transferBaseCapybaraCargo`, `jumpSmallShip` and `popShipConfetti`.
No trigger changed.

### Commits (test before code)

- `b6d91637e` test, then `714441d08` feat: the small-craft rule and the six craft commands.
- `8bce22cb2` test, then `54c2b78ac` feat: `popShipConfetti`.
- `11c966f84` docs: the admission rows' call-site sentences.
- `f0eca8345` is the merge of the integration tip `70530da7e`.

### Tests and results

- **Observed failing before the code.**
  - The five module cases in `fleetPartAdmission.test.ts` failed because `admitSmallCraftCaptain`
    did not exist yet.
  - There is one refused cross-part attempt per callable, and every one of them committed or
    resolved instead of rejecting:
    - `smallShipCallable.test.ts`: maintenance, Vulcan with the Captain away, and Vulcan with the
      target ship in another part.
    - `smallShipJump.test.ts`: the jump.
    - `gorgoneionRepairDronesCallable.test.ts` and `warriorRepairDronesCallable.test.ts`: the drone
      repairs.
    - `baseCapybaraCargoTransferCallable.test.ts`: the cargo transfer.
    - `consoleConfettiCallable.test.ts`: the confetti.
- **Same-part controls during a split.** Maintenance and the jump still commit when the Captain is
  in the craft's own part. Those tests passed both before and after the code.
- **Unsplit and taxi controls.** Every existing unsplit test in the seven files still passes.
  `scoutTaxiCommunicationCallable` "commits one legal passenger taxi…" also still passes.
- **Test fixtures.**
  - The drone-test fakes gained a collection read.
  - The jump test seed takes an optional third argument for the fleet's parts and injects
    `readFleetParts`.
  - These fixture changes are extensions, made in the test commit. No existing assertion changed.
- **Commands run after the merge.**
  - `npm run test:functions` passed: 310 files and 6,122 tests, including the Functions test
    type-check.
  - `npm run lint` showed 0 errors. Its 24 warnings are all in files this lane did not touch; the
    one new warning is in the ticker lane's `broadcastSplitCallable.test.ts`.
  - `npm run build`, `npm run build --prefix functions` and `git diff --check` all passed.
- **Not run.** The rules tests and the browser checks were not run, because `firestore.rules` and
  the client did not change.

### Gameplay and emulator proof, and its limits

There was no emulator or browser run. The proof is from unit callables with in-memory Firestore
doubles. No emulator row was claimed.

### Unresolved acceptance

None for this slice. The read-only console projections stay with #649.

### Assumptions (fail-closed readings)

- **Where a craft Captain stands.** A craft Captain belongs to the part of the ship their craft is
  docked at. For an undocked craft, it is the part whose ships share the craft's coordinate. If
  neither can be determined, the command is refused during a split. The rules are silent on this
  point.
- **Vulcan's target.** Vulcan Additional Labour's target ship must be in the same part as Vulcan and
  its Captain.
- **Confetti.** A ship dispenser belongs to its ship's part. The Press shuttle dispenser is left
  unchanged, because the Press is the ticker lane's (#644) concern and the Press shuttle is not a
  fleet-group vessel. After the risk review (N2), a member also reads only the `shipConfetti`
  documents of their own part's ships; the SNN dispenser document stays readable by members.
- **Facilitators.** Facilitators stay exempt wherever a GM path exists: maintenance, Vulcan and
  confetti. The other four commands have no GM path.

### Player-facing changelog line (for the orchestrator)

While the fleet is split, small-craft Captains run their craft, and players fire a ship's confetti,
only from that craft's or ship's own part of the fleet.
