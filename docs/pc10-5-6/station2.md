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

**Status: met.** Callable, consumer and native (r6 step 2).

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

**Status: met.** Callable, consumer and native (r6 step 5), after a liberation
prepared as disclosed below.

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

**Status: met.** Callable, consumer and native (r6 step 8), after a prepared
liberation. No functional change was needed beyond the A2.3 debrief routing.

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

## Native proof: Station arrival to the closed debrief

**Script:** `scripts/test-pc10-5-station.emulator.mjs` (reuses
`pc10-3-reconnect-harness.mjs` and `pc07-authenticated-session.mjs`).
**Accepted run:** r6, 2026-12-01 14:32:40Z to 14:44:02Z, result `passed`.

| Binding | Value |
|---|---|
| Source | `c861b8f57`; Functions built from it at launch. Only this evidence file was being edited when the run recorded `worktreeClean: false` |
| Emulator row | 14 (Auth 9239, Functions 5141, Firestore 8220, Vite 5187), fresh `emulators:exec --only auth,functions,firestore`, project `demo-dow-pc10-3-reconnect` |
| Browsers | installed Chrome 158.0.8127.88, headless, two contexts at 390×844 with reduced motion |
| Accounts | 12 Auth accounts: the facilitator and the printed 11-player roles (no Dione). Real browser members: Shepherd Scientist and Admiral, joined through the ordinary landing page. HTTP actors (own tokens): GM, Executive Officer, Wing Commander, Icebreaker, Quellon and Refinery 124 Engineers |
| Calls | 84 recorded callable calls; no browser page errors; no heartbeat failures |
| Evidence | outside the repository: `…/scratchpad/station-run-r6/evidence.json` and 8 screenshots |
| Return | wrapper exited 0; every row port free afterwards; no owned process left. The row stays configured to this worktree until the worktree is removed |

Disclosed shortcuts: the local GM access grant; browser setup seat claim and
console open over HTTP with the browser's own token; ship consoles opened by
deep link; the lost acknowledgement is a network fault injected after the
server replied; exact replays use the browser account's own token over the
callable protocol. Between attacks the facilitator used the ordinary
`repairAllShipDamage` and `extendAirspaceWindow` controls.

**Prepared liberation (the one prepared scene).** Wolf damage resets with each
restaged attack (the roster is rebuilt with `damageTaken: 0`), and the AEGIS
can put at most 4 damage on the 6-capacity Battlestation in one attack (Long 2,
one Medium missile hit, one Medium laser hit; Battlestations take no Short
damage). An AEGIS-only cohort can therefore never destroy it, and both native
attacks ended with all five Wolf ships surviving. After attack 2 the run wrote
exactly what the finalizer writes on liberation (the Station record bound to
attack 2's sequence, the cleared arrival entry and schedule) and left the
restaged repeat as it was. Liberation by combat is not natively proven.

Ordered result (r6):
1. Five fleet ships moved to Chart A 4888; one group-bound P arrival entry and
   one schedule.
2. Attack 1 (declared revision 1, final 13) and the restaged same-cycle repeat
   (declared revision 14 > 13). The GM's exact declaration retry returned the
   same declaration; no third attack. Each attack: Command and Control and both
   fighter bays passed, the Executive Officer fired every AEGIS weapon at each
   range and assigned the server-locked hits.
3. Prepared liberation (above).
4. Icebreaker committed 4 over HTTP. The GM's move of the cannibalised
   Icebreaker was refused with the Station closure copy.
5. Shepherd (browser) committed 3; the reply was dropped after the server
   committed; the panel showed "may already be committed" and the tab kept the
   request id in session storage. After a cold reload the panel showed "Station
   charge 7 of 18", the committed line, the cannibalised line and the crew
   closure status, with no button. The same account's exact replay with the
   stored id returned the original result as `replayed`, and the Station
   revision did not move.
6. A stale contribution (Refinery, old revision) was refused "The Station
   changed; refresh before committing a Reactor." Quellon reusing Shepherd's
   request id was refused `PERMISSION_DENIED`. The Station did not change.
7. Quellon and Refinery committed (14 of 18). The Admiral's browser pressed
   "Cannibalise this ship's Reactor (5 charge)": phase `debrief`, candidate P
   debrief with the seven-step path. Screenshots at 390×844, 1440×900 and
   740×360.
8. The Admiral reloaded: the same ending returned, no Reactor control. The
   exact activation replay returned `replayed`, `activated: true`; the outcome
   and debrief snapshot were unchanged.
9. The Shepherd's browser read the private ending, pressed Continue with the
   keyboard, the dialog closed, and "View ship consoles" reached
   `#/ships/shepherd/roles`.
10. V3: the GM closed the session. The GM's closed read held the whole
    seven-step Station route; the Shepherd's reload showed "Session closed
    after Cycle 1" with the route, and its own closed read held the route with
    no group id.

Attempts on this row, all kept: d1 (tooling: GM ship grant is one ship at a
time), d2 (diagnostic; found the Battlestation limit), r1 (tooling: a stale
fighter read raced the server's automatic PDF choice), r2 (product defect: the
reloaded panel never read the Station; fixed test-first, Y3.2), r3 (aborted
during the Functions build before any session, worktree not clean), r4
(tooling: in-page SDK replay returned an undecodable `internal`), r5 (tooling:
token read before the reloaded page restored Auth; also showed the frozen
console copy defect, fixed test-first, A2.3), r6 passed.

### Ticket coverage by the native run

| Ticket | Covered by step | Limit |
|---|---|---|
| PT2C.1 #229 | 2: authenticated current-cycle Station choice reads and commits at every range, including a refreshed stale read | HTTP actors, not the proof's browser choice readers; this composition has no boarding |
| PT2C.2 #261 | 5, 6: lost acknowledgement, reload, exact replay, stale and foreign denials | — |
| PT2C.3 #299 | 7, 9: an entitled crew member reads the committed private ending | — |
| PT2C.4 #300 | 9: Continue, then the ship's Roles route | Short-landscape Continue visibility, see follow-ups |
| A1.1 #230 | 1, 2: one arrival attack in its arrival cycle with the printed composition | — |
| A1.2 #231 | 2: survivors restaged as a same-cycle repeat; Y3.1 revision continuity | Only one repeat |
| A2.1 #232 | 3 | Liberation is prepared, not produced by combat |
| A2.2 #233 | 4–7: five Reactors, capacities 4/3/3/4/5 | After a prepared liberation |
| A2.3 #234 | 7, 8, 10: activation at 19, the explained debrief, New Eden Station copy | After a prepared liberation |
| Y3.1 #260 | 2 | — |
| Y3.2 #262 | 5 | — |
| Y3.3 #263 | 8 | — |
| #578 | 4, 5 | — |

## V3 #118 Station arrival-to-debrief proof

**Status: partly met.** The same native run reaches the closed debrief read by
an entitled member and the GM (step 10), with committed contribution and
ending results surviving their recovery paths (steps 5, 8). The first
acceptance, "the ordinary sequence reaches legal 18-Reactor activation
without manual state injection", is not met: liberation was prepared (see
above). It needs either an owner ruling on whether Wolf damage persists across
restaged Station attacks, or a stronger combat cohort (fighter wings,
upgrades, enriched warheads, other ships' weapons) and its tooling.

## Assumptions

- #578: a cannibalised ship can no longer move, jump or use its consoles;
  its crew and survivors stay. Fail-closed reading of a silent rule.
- #577: a malformed Station record does not block movement.
- Station debrief path steps are member-audience for every ship in the
  liberating group; no rolls or human calls are recorded for P.
- The Battlestation limit is reported as an owner question, not changed:
  whether damage persists across a Station repeat is not settled by the rules
  source.
