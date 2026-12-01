# PC10.5 + PC10.6 lane `ring3` evidence

Lane branch `lane/ring3-20261201`, cut from `integration/pc10-5-6-20261201` at
`26f9edfa3`. The integration tip `3f0b80460` (nebula3: #587, #588, #589) was
merged at `a6e9648bd`. Later tips were merged at `9a6b76333`, `7b5fe6bb7` and
`60fed9ee1` (integration `e6d85b596`, which includes station2 and the bundle split). Tickets: #590, #591 and #592, the three follow-ups from
`ring2.md`.

Seams tested: the pure client reconciliation (`reconcileSession` as an ordered
event list), the airspace-closure task handler and the Wolf-attack declaration
and cycle-advance callables through their existing Firestore doubles, the pure
survivor ledger (`aggregateSurvivorOutcome`), and the V1 native runner.

Functions tests run with `npx vitest run --project functions …` from the
repository root. Running them from `functions/` uses the wrong project, so
`node:crypto` is not mocked and the dice tests fail at random. An early local
reading that blamed the integration tip for those failures was wrong. Run
with the project flag, every suite passes.

## #590 A candidate reveal reaches an open player page without a reload

**Cause (found with a store trace in a diagnostic native run):** a member's
session header comes from a polled read (`getCurrentMemberSession`, every 5 s),
while the `playerDiscoveries` projection is a live listener. In the V1 run the
Ring discovery arrived while the shown header still said `casting`. Candidate
names are only accepted in the active phase, so `applyPendingPlayerDiscovery`
used up the projection without showing it. When the header reached `active`,
nothing applied it again. A later player snapshot then blanked
`playerDiscovery.candidateReveals`. The trace showed
`ph: casting, pd.cr: 1, cg: null` → `ph: active, cg: null` → `pd.cr: 0`.

**Built:** an entitled projection that carries candidate names stays pending
while the shown header is not active. `receiveHeader` applies a pending
projection after it composes the new header, so the header that reaches the
active phase shows the reveal. Freshness loss, a group change and the
non-entitled paths still clear it, as before (`src/lib/sessionReconciliation.ts`).

**Commits:** `f0ead84ce` (RED), `805931f7e`. Runner: `dcce674d2`, `685d6194b`.

**RED observed:** "shows the reveal on the open page once the header catches
up…": `expected undefined to deeply equal { groupId: 'fleet-1', … }`. The three
guard cases (another group, the header moving to debrief, freshness lost in
between) passed before and after. They stop the fix from showing names it must
not show. A reload is still covered by the existing "connect" case.

**Focused results:** `src/lib`, `src/store`, the candidate panels and
`App.test.tsx`: 137 files, 1507 pass. Three `App.test.tsx` cases timed out at
about 1 s under the full parallel load and passed when run alone.

**Bundle:** `node scripts/check-bundle-size.mjs` passed on `9a6b76333`
(`session-runtime` 511,407 B of 512,000 B). After the merge of `7f01121a6` it
**fails**: `session-runtime` is 514,755 B. The integration tip alone, without
this lane's client change, builds it at 514,683 B, so it is already over the
limit before this lane. This lane adds 72 B. Not fixed here; the integration
owner needs to resolve it. After the merge of `e6d85b596`, which includes the
bundle lane's split (#593), the check passes again: `session-runtime` is
203,073 B on `60fed9ee1`.

**Native V1 rerun with no reload step.** The `showRing` reload is removed. The
runner now waits for the mounted panel and records `ringPanelShownWithoutReload`.

- Diagnostic run (`ring3-diag1`), before the fix and with the reload still in
  place: the Engineer needed the reload. That run supplied the trace above.
- Run 1 (`ring3-v1-run1`), commit `dcce674d2`: both panels appeared without a
  reload. The run then failed: the Engineer committed Black Sheep within
  200 ms of the Scientist's research, against the earlier revision it was
  showing, and was refused with "Candidate revision changed". That is the
  existing concurrency refusal, not a reload. The runner now waits up to 15 s
  for the panel to show the server's current revision. Only if it does not
  does it press the visible "Refresh candidate operations" control, and it
  records that as `panelRefreshedForRevision`.
- Run 2 (`ring3-v1-run2`), commit `685d6194b`: passed. No reload, no refresh.
- **Accepted run 3** (`ring3-v1-run3`), clean merged commit `a6e9648bd`,
  session `RNVR8VDChtVZ44o9XtTu`, 1 test passed in 54 s.
  `ringPanelShownWithoutReload: [shepherd-scientist, shepherd-engineer]`, no
  `panelRefreshedForRevision`, ending debrief/success/candidate-complete with
  path ring-repair, ring-passage, sabotage-ring. There were no page errors and
  no heartbeat failures. One callable was refused:
  `readFleetGroupNavigation` → "Gameplay actions are unavailable during
  endgame evaluation" (a read after the ending, expected). In run 2 the same
  read got one HTTP 429.
- **Final run 4** (`ring3-v1-run4`), clean commit `9a6b76333`, after the merge of
  integration tip `746332b38` (nebula4 #594), session `gWi6mcuDRuNDsb033ZYM`:
  passed in 75 s. Results match run 3: no reload, no refresh, survivor ledger
  30,000 final and 92,500 lost, the four left-behind ships listed, and only the
  same post-ending navigation read refused.
- **Final run 5** (`ring3-v1-run5`), clean commit `7b5fe6bb7`, after the merge of
  integration tip `7f01121a6` (the session lane's #461 and others), session
  `XR9Fhn6yhDJ1h7kNzG8w`: passed in 66 s. No reload, no refresh, and the same
  survivor ledger. Each browser had two `readFleetGroupNavigation` reads
  refused as stale ("Navigation changed; refresh before reading the fleet
  plot.") around the facilitator move. Those were stale-read refusals, and the
  run went on.
- **Final run 6** (`ring3-v1-run6`), clean commit `60fed9ee1`, after the merge of
  integration tip `e6d85b596` (station2, nebula5 and the bundle lane #593), session
  `ykqzJkFLX1knGWRJ4PYo`: passed in 56 s. No reload, no refresh, and the same
  survivor ledger. One `readFleetGroupNavigation` got HTTP 429 (a rate limit
  on a read). There were no page errors and no heartbeat failures.

**Cohort (each run):** emulator row 4 (Auth, Functions and Firestore emulators
with a real Vite app); two Playwright Chromium contexts in one headless
browser (Shepherd Scientist, Shepherd Engineer) joined through the ordinary
landing page; one authenticated HTTP GM; seven HTTP crew of the 9-player
printed roster. Prepared inputs are unchanged from `ring2.md`: the Team Phase
deadline and the Endeavour research. Evidence JSON and screenshots are in the
session scratchpad, `ring3-v1-run{1,2,3}/` and `ring3-diag1/`.

**Limits:** these were local emulator runs, not deployed. The GM acted over
HTTP. Nothing in the runner checked how long the reveal took to appear on a
long-open page beyond the header's 5 s poll.

**Finding (not fixed, follow-up):** the candidate panel re-reads when the
session header's `updatedAt` changes. A research contribution changes only
`serverState/candidates`, so another crew member's open panel can keep an older
revision until the header changes for another reason or the player presses
Refresh. Their next choice is then refused with "Candidate revision changed".

## #591 Airspace closure and Wolf-attack parking survive a shuttle consumed by the Ring

**Reproduced.** Both paths refused a multi-group game after the Ring consumed
Philia with "Every represented shuttle must have exactly one parking source."
The next cycle advance refused with "Every enabled shuttle must be docked or
validly retained from a destroyed host before the next Team Phase."

**Built:**

- `shuttleDockingsMatchRoleOwnedCraft` takes optional `consumedShuttleIds`. A
  consumed shuttle is not expected, and a docking row for one fails closed.
- `resolveAirspaceClosureShuttleParking` takes `consumedShuttleIds`. A consumed
  shuttle is not parked, a docking or transit for it fails closed, and its
  earlier visits stay valid in the log. The closure task handler reads them
  from `candidateCraftReservations`, and a malformed record fails closed. That
  includes the replay check.
- `requireWolfAttackParking` leaves consumed shuttles out of the expected
  parking set, the parked-craft list and the battle table. It keeps their
  earlier visit-log entries. A malformed reservation record refuses the
  declaration.
- `requireShuttlesDockedAtTeamBoundary` expects no docking for a consumed
  shuttle (assumption A1).

**Commits:** `4807fb75f` (RED for closure and Wolf attack), `5182dc7b5`;
`c8db3bd0f` (RED for the Team boundary), `a474408e0`.

**Tests added:** closure handler (multi-group, Philia consumed: dockings and
visit log unchanged, one closure event with 0 parked); Wolf-attack declaration
(two groups, fleet-2 targeted: commits, Philia not parked or on the battle
table, every other docking unchanged); cycle advance (18-player roster, Black
Sheep consumed: the turn advances to 3 with the remaining dockings unchanged).
**Test changed:** `maintenanceCallable.test.ts` session double now carries
`candidateCraftReservations` (reset to undefined), so the new case can set it;
no assertion changed.

**Focused results:** closure handler, closure parking, Wolf-attack parking and
declaration, maintenance/cycle advance, candidate paths, terminal freeze,
member session and session debrief: 15 files, 475 pass. Every other shuttle
still parks exactly as before, because the existing closure and declaration
cases are unchanged and pass.

**Limits:** callable doubles only. No native run reached airspace closure
after a Ring repair.

## #592 Ships left behind by the Ring are not counted as survivors

**Rules:** the `den-of-wolves-new-eden` skill (N — Ancient Jump Ring;
Endgame) says each ship that passes pays five fuel, and the Ring can then be
sabotaged from the far side to stop the Wolf Fleet following. It says nothing
about the people on a ship that stays behind, and the game has no scoring.
**Assumption A2 (fail-closed):** a left-behind ship did not reach New Eden.
Its population counts as lost with no escape pods, the same treatment the
Deep Nebula gives a lost ship. It is never counted as a survivor.

**Built:** `aggregateSurvivorOutcome` takes the stored `candidateVesselOutcomes`.
A ship with outcome `left-behind` that was not destroyed moves into
`lostOrDestroyedShipIds`, and its population moves into `lostPopulation`. A
destroyed ship keeps its pod evacuation, and a malformed ledger fails the
aggregation. `survivorOutcomeForSession` passes
`session.get('candidateVesselOutcomes')`, so every terminal path uses the same
rule. The snapshot shape is unchanged, so the member projection, the client
parser and the debrief need no change, and member and GM readers get the same
frozen totals.

**Commits:** `29f1b05cb` (RED: three cases failed: left-behind counted as
surviving, destroyed left-behind ship, malformed ledger), `de6f5f19f`. Runner:
`15adb0335`.

**Native proof (accepted run 3):** the frozen `debriefSnapshot.survivorOutcome`
has `survivingShipIds: [shepherd]`, 30,000 surviving and final survivors,
92,500 lost, and `lostOrDestroyedShipIds: [aegis, icebreaker, quellon,
refinery-124]` (the V1 run in `ring2.md` showed 122,500 and 0 lost). Both
member browsers showed "Final survivors 30,000" and "Lost population 92,500",
matching the facilitator record read through Admin. The GM's own browser
debrief was not rendered (the GM is HTTP-only).

## Checks run at the end (final head `60fed9ee1`)

On `60fed9ee1`: `npm run lint` (0 errors, 23 existing warnings); `npm run build`;
`node scripts/check-bundle-size.mjs` (passes); `npm run build --prefix functions`;
`npm run typecheck:functions-tests`;
`git diff --check origin/integration/pc10-5-6-20261201`; the focused unit and
Functions suites above; the V1 native runner (runs 3 to 6; run 6 on `60fed9ee1`);
`npm run test:ticker:browser` passed on `a6e9648bd` and again on `7b5fe6bb7` (session projection changed; not rerun after the last merge, which changed no file this lane touches on the client): every smoke viewport, the lifecycle proof and the reduced-motion lifecycle proof.

## Assumptions

- **A1:** #591 names airspace closure and Wolf-attack parking. The cycle
  advance's Team-boundary shuttle check runs right after them and failed the
  same way. I treated it as directly blocking "continued play after a Ring
  repair" and fixed it in this ticket, with its own RED.
- **A2:** see #592.
