# PC10.7 + PC10.8 lane `endings` evidence

Lane `endings`, branch `lane/endings-20261201`, cut from
`integration/pc10-7-8-20261201` at `90294d47d` and merged with its tip
`309d8d27e` before the final checks. Tickets: #609, #613 and #605. Each
functional change has a test commit observed failing before its fix commit.

The seams are the deployed callables and trigger the tickets name:
`attemptNebulaJump`, `executeCandidateAction`, `addShipDamage`,
`contributeAncientStationReactor`, `advanceTurn`, `declareWolfAttack`,
`commitAwayMissionLifecycleCommand`, plus the facilitator and leader
away-mission workspaces. There was no owner to confirm seams with, so they
follow the tickets and the srvfix lanes' own seams.

## Behaviour changes for the independent review

These touch terminal shared state (the immutable debrief snapshot and the
survivor ledger), the Wolf attack declaration and a facilitator callable.

1. **One explanation for every fleet ending** (`fleetDebriefExplanation` in
   `functions/src/fleetSettlement.ts`). The Ring ending
   (`executeCandidateAction`), the Nebula ending (`attemptNebulaJump`) and the
   settled-fleet ending (`settledFleetTerminalPatch`: Wolf finalization,
   damage, maintenance, a Reactor below 18, the `advanceTurn` backstop) now
   freeze the same explanation. It holds every group's Ring repair, passages
   with fuel and far-side sabotage; Nebula long jumps with the crew's result
   and the facilitator-only die; Reactor steps; and every destroyed, lost,
   left-behind or stranded ship.
2. **Group attribution.** Each entry goes to the current fleet group of the
   ship it names (the fleet-group documents, which the member projection
   filters by). Fallbacks: the group the route record stored, then the
   candidate outcome's group, then `fleet-1`. Ring repair and sabotage go to
   every current group holding one of the site's crossed ships.
3. **The success code is the route of the fleet's earliest arrival** at every
   site, including the Ring and Nebula callables (ties go to fleet order).
   Before, the Ring callable always named N and the Nebula callable named O
   whenever any Nebula arrival existed.
4. **New reads in the ending transaction.** A settled-fleet success now also
   reads `serverState/candidates` and `serverState/nebulaJumps`, only when the
   fleet settled in success, before any write. A malformed record refuses the
   ending (fail closed). The Wolf finalization trigger reads them before its
   first write. `fleetEndingTerminalPatch` is now async and takes the
   transaction.
5. **A Reactor ship whose Station never activates is stranded** (#609 second
   item). `survivorOutcomeForSession` counts a `reactor-given-to-station` ship
   as lost (no pods, unless destroyed) at every ending except the Station's
   own activation, which passes `stationActivated`. This includes the
   final-cycle debrief and pursuit-limit and total-fleet-loss ledgers.
   Consequence: a Nebula fleet loss beside a Reactor ship now freezes the
   explained candidate O fleet loss (`phase: 'debrief'`), instead of the
   ordinary `phase: 'failure'`.
6. **Dead Station P authority removed from the candidate path** (#613). The
   candidate callable no longer reads `serverState/candidateStationLiberations`
   or the Wolf finalization audit behind it. `CandidateAuthority.station`,
   `candidateDebriefPath` (with its P steps) and
   `functions/src/candidateStationLiberation.ts` are deleted. The workspace
   wire shape is unchanged (`liberated` is now always false).
7. **Facilitator drop-off** (#605). `facilitatorDropOff` is allowed when the
   mission froze no drop-off ship, or when every frozen ship has left play or
   is no longer at the mission's system. The second case reads navigation in
   the same transaction. The leader's own `dropOff` route is unchanged.
8. **Battle table** (#605). The Wolf declaration registers battle-table actions
   only for parked craft whose host is in play. That means a shuttle's docking
   host, or a fighter wing's printed host. The craft stays parked and stays in
   `parkedCraftIds`.

No `firestore.rules` change, no client write, no new callable or trigger, no
threat-model change.

## #609 A mixed-route ending explains every route, and Reactor ships are counted by a recorded rule

**Built.** Behaviour changes 1 to 5 above. srvfix3's unfiled follow-up is
covered: a fleet whose first arrival crossed the Ring and that later settles
with Nebula arrivals now commits N, explaining both routes.

**Rules reading.** The `den-of-wolves-new-eden` skill (New Eden candidates,
P) says the Station needs Reactors worth 18 consoles, "after which the
defences come online". It is silent on a cannibalised ship whose Station never
activates. The fail-closed reading (assumption 2) treats it as a ship the Ring
left behind (ring3 A2). This answers srvfix2's owner question 1.

**Commits.**
- `d5c6dbb07`: test (RED). Nebula: code O instead of N. Ring: code N instead
  of O, and no Nebula group. Damage-settled: no Nebula die.
- `f3af59f0a`: test fixture only (the jump double serves the route records as
  absent).
- `b6ba85c65`: fix.
- `a009247f4`: test (RED). The Reactor ship survived, with no Station
  requirements or loss.
- `502c1ab21`: fix.

**Existing tests changed (test commits only, with their reasons).**
- `candidatePathsCallable.test.ts`, server review 1 `it.each`: the case with
  an earlier Nebula arrival now expects code O, by the one earliest-arrival
  rule (`d5c6dbb07`).
- `shipDamageCallable.test.ts`: the double serves `serverState/candidates` and
  `nebulaJumps` from a new `mock.routeRecords`, absent by default
  (`d5c6dbb07`).
- `ancientStationReactorCallable.test.ts`, "ends the game as a Ring success
  when a Reactor below 18…": now expects the P requirements, the Dione's
  stranded loss and only the AEGIS surviving (`a009247f4`).
- `nebulaJumpCallable.test.ts`, the Reactor-ship fleet loss: renamed. It now
  expects the explained O fleet loss with no survivors (`a009247f4`).
- `wolfAttackDeclarationCallable.test.ts`, the `advanceTurn` backstop: now
  expects the Station requirements, three stranded losses and the survivor
  ledger (`a009247f4`).

**Tests added.**
- Nebula: Ring first, then Nebula arrivals. Expects N, fleet 2 reading its
  whole Ring route, fleet 1 its long jumps, and the GM the dice.
- Ring: an earlier Nebula arrival in another group. Expects O, the Nebula
  group with its fuel, and the die for the GM only.
- Damage: a settled fleet shows the Nebula die to the GM and the result to
  the crew (shared with #613).
- Station: a control, passing at base, that every contributor survives when
  the Station activates.

**Gameplay proof.** Callable-level tests with production-shaped fleet-group
documents, route records and the real `commitTerminal` and member
projection. No emulator or played mixed-route ending.

## #613 Settled-fleet debriefs show their rolls, loss ledgers use current population, and dead Station path code goes

**Built.**
- Dice in the settled-fleet debrief: behaviour change 1. The rolls that lead to
  a settled ending are the Nebula dice. Ring passages and Reactors have no
  dice. Crews read each ship's result; only the GM reads the face.
  Superseded on 2026-12-03 by
  [613-A-parity](../PRODUCT_MILESTONE_ASSUMPTIONS.md#613-a-parity--each-ships-deep-nebula-die-is-rolled-in-the-open-only-the-scouting-bonus-stays-hidden):
  each ship rolls in the open, so its fleet group reads the face too; only
  the scouting bonus stays hidden.
- Current population: already done by srvfix3 finding 4 (retained, not re-run
  separately; covered by the full Functions run).
- Dead P code: behaviour change 6. srvfix3 deleted the resolver branch.

**Commits.**
- `d5c6dbb07` / `b6ba85c65` (dice; see #609).
- `0d8e7029f`: test (RED). Every candidate read and action read the Station
  liberations.
- `ddd464ae8`: fixture only (the resolver fixture's unused `station`).
- `41f15080c`: removal.

**Not done (partly met).** The client `CandidateCode` `'P'`, the P workspace
wire fields (`liberated`, `chargeCapacity`, `requiredCapacity`,
`reactorShipIds`, `activated`, `reactorCapacity`) and the panel's P branches
stay. Removing them is not safe in one release. The deployed client's parser
requires those fields, so the server must keep sending them until clients that
no longer read them are live. Removing the client P UI also retires two
`CandidatePreparationPanel.test.tsx` cases that use a P path. This is a
two-release follow-up.

## #605 Every resolved mission can finish its drop-off, and the battle table follows the rules for arrived ships

**Built.** Behaviour changes 7 and 8. On the client:
- `GmAwayMissionLifecycleWorkspace` offers the facilitator delivery when the
  leader's projection is empty.
- The leader sees the existing "A facilitator delivers these rewards" line
  whenever no drop-off ship is left.

**Rules readings.**
- The facilitation reference hands rewards to the Mission Leader, who may
  leave them with one ship of the leader's picking. It does not cover a leader
  with no ship.
- The Wolf-attack reference sends every shuttle and console marked with the
  Wolf Attack icon over to the Battle Table. It says nothing of craft left with a ship that
  has left the fleet.

Both are assumptions 3 and 4.

**Commits.**
- `84783c63c`: tests (RED). Callable: "not valid for its current state" for
  both cases. Consoles: no delivery list and no leader line.
- `389d2c9a6`: repairs this lane's own empty-list case. It now empties the
  stored `lifecycleRecord` and the leader's pointer, and was re-observed RED.
- `c9be5a9e7`: server fix.
- `b74d055fb`: client fix.
- `e0b99eca2`: battle-table tests (RED). The Highwall at an arrived Icebreaker,
  and an arrived AEGIS's fighter wings, were registered.
- `59f9805b0`: fix.

**Controls retained.** The #598 refusals still pass:
- while the leader has a ship in play;
- toward an arrived ship;
- from the leader.

The console still offers no delivery while the leader has a choice.

**Limits.**
- The moved-away case is server-only. The GM console has no mission
  coordinate, so it shows the delivery list only for the empty-list and
  all-closed cases. The server still accepts a facilitator delivery for the
  moved-away case, but the GM console shows no button for it (follow-up).
- No rendered viewport inspection was done. The change shows the #598
  elements, rendered and inspected by nebula6, under one more condition, and
  adds no markup or style. Component tests prove the list and the line.

## Checks (after merging `309d8d27e`)

| Command | Result |
| --- | --- |
| `npm run test:functions` (typecheck plus the whole project) | 305 files, 5,888 pass |
| `npx vitest run --project unit`: the two away-mission workspaces, `AwayMissionLifecyclePanel`, `EndgameDialog.debrief`, `candidateService`, `CandidatePreparationPanel` | 6 files, 84 pass |
| `npm run lint` | 0 errors, the existing 23 warnings |
| `npm run build`, `npm run build --prefix functions` | Pass |
| `node scripts/check-bundle-size.mjs` | Pass |
| `npm run security:threat-model` | Pass (8 threats, 12 controls) |
| `npm run test:copy-consistency` | Pass |
| `git diff --check` against the integration branch | Pass |

**Not run.**
- Rules: `firestore.rules` is unchanged and no client write was added.
- The ticker browser gate: no app chrome, joined route, session projection or
  global style changed.
- Emulator: no row was claimed.

## Assumptions (fail-closed)

1. **The earliest arrival names the success** at every ending, with ties going
   to fleet order. This extends srvfix2's assumption 1 to the Ring and Nebula
   callables and replaces srvfix3's assumption 2.
2. **A ship whose Reactor powers a Station that never activates is stranded.**
   Its people count as lost (unless destroyed: then pods apply) at every
   ending but the Station's own activation.
3. **The facilitator may deliver** when the mission froze no ship, or when
   every frozen ship is closed or no longer at the mission's system. A
   destroyed frozen ship still at the system keeps the leader's route, as
   before.
4. **A craft whose ship left the fleet's play is not at the battle.** This
   covers a shuttle docked at a closed ship and a fighter wing whose printed
   host is closed. It stays parked where it is. A malformed closure counts as
   closed.
5. **A malformed route record refuses the ending** rather than freezing an
   immutable debrief that leaves a route out.

## Follow-up candidates

- **Remove the client P candidate code and then the P wire fields** (two
  releases: client first, server after).
- **Show the GM the moved-away facilitator delivery.** The mission's public
  state would need its coordinate, or a server-computed flag.
