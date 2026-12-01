# PC10.5 lane `station2`: Y3, #577, #578, Station ending copy and native proof

Lane branch `lane/station2-20261201`, built on `integration/pc10-5-6-20261201`
(started at `675342f59`, which contains lanes `station` and `station-recovery`;
the Nebula merge `ac646dd33` was merged in at `9d408cae2`). Parent brief:
[Y3](../pc10-tickets/31-y3.md) (#106). Retained evidence from
[station.md](station.md) and [station-recovery.md](station-recovery.md) is not
rebuilt here.

Seams tested, chosen from the existing focused boundaries:

| Seam | Catches | Misses |
|---|---|---|
| `declareWolfAttack` callable fixture | Revision collision between same-cycle attacks; a lost declaration acknowledgement declaring twice | The combat choice callables themselves |
| `contributeAncientStationReactor` callable fixture | Replay after the Station and cycle moved; foreign reuse; the cannibalisation record | Firestore wiring |
| Movement callables (`jumpCallable.test.ts`) | Movement ignoring the liberation record or the cannibalisation | Other movement families beyond the shared read |
| Rendered `GmConsole`, `AncientStationReactorPanel`, `ShipConsole`, `EndgameDialog`, `primaryStatusModel` | Wrong recovered state or copy after a fresh mount | The full App shell (covered by the native run) |
| Native emulator run (`scripts/test-pc10-5-station.emulator.mjs`) | The whole sequence with real Auth, Functions, Firestore and Chrome | Production deployment and App Check |

## Y3.1 #260

**Status: met at the callable and consumer boundary; native proof in the
native-proof section.**

Defect found and fixed. Every combat choice callable binds only the cycle
and the attack revision (`expectedTurn`, `expectedRevision`). Every
declaration started its attack at revision 1. A same-cycle Station repeat
therefore reused the revisions the earlier attack had used, so a choice
composed against attack 1 (for example from a reconnecting console's stale
view) could commit into attack 2 at the same step.

- `18e7a97d0`: test, RED. The repeat was declared at revision 1, not 15.
- `5ddc28e80`: fix. `wolfAttackDeclarationRevision` (in
  `functions/src/wolfAttackDeclaration.ts`): a declaration in the same cycle
  as the resolved attack it follows starts at that attack's revision plus one.
  `declareWolfAttack` uses it for the stored state, the reply and the Force
  Field choice record, and refuses as stale if it changed between preflight
  and transaction. Attacks in a new cycle still start at 1.
- The same test proves the GM's lost declaration acknowledgement replays the
  same declaration, with no write and no further attack.
- `6fb01739a`: consumer proof (passed on first run). A freshly mounted GM
  console in the same cycle as the resolved Station attack shows the
  restaged survivor draft and declares it once against the restaged revision.

Commands: `npx vitest run --project functions` on the `wolf*`, `pdfEscort*`,
`ancientStation*`, `arrivalPressure*` and `advanceTurn*` suites: 41 files,
814 passed. `src/routes/GmConsole.test.tsx` passes.

## Y3.2 #262

**Status: met at the callable and consumer boundary; native proof in the
native-proof section.**

Defect found by native run r2 and fixed: after a cold reload the Station
panel mounted on the cached session, read the Station while reads were still
refused as stale, and never read again, so the reloaded crew console never
showed its committed Reactor.
- `82cf1b726`: test, RED. The panel never appeared after live authority returned.
- `970589336`: fix. The panel re-reads when the live server snapshot returns
  (`selectHasLiveServerSnapshot` in its effect dependencies).

`613c15721` (proof, passed on first run):
- Callable: Shepherd's contribution is committed, its acknowledgement lost;
  the Icebreaker then commits and the cycle advances. The exact retry returns
  the original result as `replayed`, with no set, update or create. Another
  crew account cannot reuse the request id.
- Panel: when the lost acknowledgement had committed, the reloaded console
  shows the committed Reactor and charge and offers no button, so no second
  commitment can be sent.

Retained: A2.2's exact replay and `survivesReload` request id, PT2C.2's
command-receipt negatives.

## Y3.3 #263

**Status: met at the callable and consumer boundary; native proof in the
native-proof section.** No functional change was needed.

- Retained: A2.3's activation replay returns the identical activation and
  writes nothing; later contributions are refused.
- `8dd16a738` (proof, passed on first run): a reloaded crew ship console in
  the success ending keeps its return route and mounts no Reactor control.

## #577 A liberated Station stays liberated for every fleet group

**Status: met.**

- `e7b1fc224`: test, RED. A fleet-1 move to a Station that fleet-2 liberated
  scheduled a new arrival attack. The unliberated control still schedules.
- `254b1f323`: fix. `readWolfArrivalPressureForMovement`, which every arrival
  path already uses (`moveShipToLocation`, both `jumpShip` paths and
  `adjudicateFailedJump`), now
  also reads `serverState/ancientStation` in the same transaction. A valid
  liberation at the destination suppresses the arrival for any group
  (`liberatedStation` input to `wolfArrivalPressureForMovement`).

Assumption: a malformed Station record is ignored for movement, so the
ordinary arrival rule applies. Refusing all movement on a malformed record
would be stricter, but it would block the fleet for a fault in a record
movement does not own; the Reactor callable already refuses that record.

## #578 A ship that gave its Reactor to the Station stops acting

**Status: met.**

Rule source: the `den-of-wolves-new-eden` skill says powering the Station
"requires cannibalising ships with Reactor consoles". It is silent on what
such a ship can still do. Fail-closed reading, recorded as an assumption: the
ship is cannibalised and can no longer move, jump or use its consoles. Its
crew and survivors are not removed.

- `78230ff9b`, then `872394445` (test-only correction of my own new panel
  test before any code: keep the existing committed line): tests, RED. The
  contribution recorded nothing; a cannibalised AEGIS still jumped and moved;
  the panel did not explain.
- `b48bd00a2`: first fix, a Station-only `shipCannibalisations` field read by
  `requireUsableShip`.
- `7cd5f0242` (tests) then `42769c2a8` (fix): an interim move onto the Ring
  path's `candidateVesselOutcomes` disposition record.
- `e7238f1bd` (tests, RED, 5 failures) then `d938adb9e` (fix), after
  #580 (lane `nebula2`) merged the shared per-ship closure: per the
  orchestrator's direction there is now one mechanism. The contribution
  writes `shipActionClosures.<ship> = { reason: 'reactor-given-to-station',
  cycle }` in its transaction (the activating one beside the terminal
  debrief). It is one row in each of the three places:
  `SHIP_ACTION_CLOSURE_REASONS` (server refusal, enforced by
  `requireUsableShip`, which every ship action and movement passes, and by
  same-table trade), the client parser `src/lib/shipActionClosures.ts`, and the
  lazily loaded crew status line `src/lib/shipActionClosureStatus.ts`:
  "Shepherd gave its Reactor to the Ancient Space Station in Cycle 1 // Its
  fleet actions are closed." The server refusal reads "This ship's Reactor
  powers the Ancient Space Station. A cannibalised ship can no longer move,
  jump or use its consoles." Both interim fields are gone.
- The crew's Station panel also says: "The ship was cannibalised for its
  Reactor and can no longer move, jump or use its consoles."

Players never read the session root (rules allow only the GM), so the record
is not exposed beyond the facilitator.

## A2.3: Station activation commits the explained debrief

The debrief lane's contract makes `commitTerminal` the one terminal writer.
`7cd5f0242` (tests, RED: the activation still wrote `phase: 'success'` with no
explanation; this changes the station lane's existing activation expectation,
by direction, in a test-only commit) then `42769c2a8`: the activating
contribution calls `commitTerminal` (source `candidate`) through a buffered
writer inside its command-receipt transaction. The session enters `debrief`
with the safe outcome (no group, request or actor binding), the survivor
ledger, every cannibalised ship's disposition, and the frozen explanation:
requirements `P-liberation` and `P-reactor-charge-18` met, and the path
`station-liberation`, one `contribute-reactor` per ship with its capacity in
commit order, then `station-activation`. The turn phase fields are still
cleared. A replay returns the same activation and writes nothing.

## A2.3 polish: the ending names New Eden Station

- `a7fe2f239`: tests, RED (changed expectation, recorded here): the dialog,
  status line and the compiled Continue harness expect New Eden Station.
- `111ebf509`: the dialog reads "New Eden Station came online in Cycle N //
  Endgame evaluation active. Gameplay controls are frozen." and the status
  line "GAME COMPLETE // NEW EDEN STATION // CYCLE N". Other candidates keep
  their copy; the Nebula lane's O copy was kept in the merge.

With the debrief lane merged, the dialog shows "New Eden Station came online
in Cycle N // Server calculations and the committed route are frozen." above
the frozen route. `ee1e75719` (test, RED, seen behind the dialog in native run
r5) then `69e58df55`: the frozen ship console status also names New Eden
Station instead of "Final cycle complete".

`npm run test:copy-consistency` and `npm run test:proof-endgame-continue`
pass.

NATIVE_PLACEHOLDER
