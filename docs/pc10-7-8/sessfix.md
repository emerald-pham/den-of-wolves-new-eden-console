# PC10.7 + PC10.8 lane `sessfix`: StrictMode station entry, the reselect race, session nits and L3.1

Lane branch `lane/sessfix-20261201`; worktree `../dow-worktrees/lane-sessfix`;
emulator row 3. Base: integration `90294d47d` (0.5.89 candidate), later merged
with integration `388f45459`, `25295a970` and `54d2c6dbe` (lane craft's
`src/lib/firestore.ts` member-view reopen and `scripts/proof-teardown.mjs`;
one test conflict in `jumpCallable.test.ts`, both sides' new describes kept).

Every functional change has a failing test committed before its code, in a
separate commit, and red was observed for each before its fix. Tests that pin
existing behaviour were shown to fail under a temporary mutation that was not
committed.

## #618 Station entry survives React StrictMode, and the final review's session nits

### Item 1: StrictMode-safe station entry on all three console routes

**Cause, confirmed.** Under StrictMode (`src/main.tsx`) each console route
mounts, runs its cleanup and mounts again in one commit. The unmount cancel
from client review finding 3 ran in that cleanup:

- **Ship console**: the cleanup cancelled the entry the first mount started,
  and `consoleEntryAttemptRef` stopped the remount from starting another. With
  live state not yet back at mount, the route sent **0 claims** and the
  station never opened. With live state already there, the first claim had
  left before the cancel, so it worked unless that claim came back stale: the
  story-14 retry then found its entry cancelled and stopped silently. That is
  the run 9 Quellon stall of #615 (below).
- **Shuttle and union consoles**: they have no attempt ref, so the remount
  started a second entry. With live state already there, they sent **2
  claims**.

**Fix.** `src/lib/useConsoleStationEntry.ts`, used by `ShipConsole`,
`ShuttleConsole` and `JointEngineeringConsole` in place of their own cancel
effects:

- the cleanup defers the cancel to a microtask, and a mount in the same commit
  (the StrictMode remount) withdraws it, so the first mount's entry keeps
  going;
- during that remount, a request to enter the same role whose entry is still
  current (`latestStationEntry`, a new read-only export of
  `stationEntryGeneration.ts`) starts nothing;
- a real unmount still cancels the entry, after the commit and before any of
  its retries can resume (the retry loop checks the generation at the top of
  each pass).

| Test | Code |
|---|---|
| 42beabfde (`src/routes/StationEntryStrictMode.route.test.tsx`, StrictMode-wrapped router, real session service and store): each of the three routes opens with exactly one claim when live state returns after the route opens, and when it is already there. Red: ship 0 claims (station never active), shuttle and union 2 claims. | 2feae96be |

The route test renders the console routes in a StrictMode-wrapped
`MemoryRouter`, not the whole `App`: under StrictMode the App's lazy
`import('@/lib/firestore')` runs twice concurrently, and in this test
environment the second import resolved to the unmocked module (observed with a
temporary probe, not committed), which opened the real member feed. Live state
is driven through the store, as the App's resume and listeners drive it. The
same tests pass without StrictMode on the base (checked with a temporary
wrapper swap), so they isolate the StrictMode cycle.

### Item 2: pursuit-limit survivor count

Both pursuit-limit failure ledgers recorded the jumping ship at its population
before the jump's own damage. `sessionAfterJumpHit` gives
`survivorOutcomeForSession` the population the same write leaves the ship
with, as `fleetEndingTerminalPatch` already did for a destroyed ship (srvfix3
finding 4). The failure review reads this frozen ledger.

| Test | Code |
|---|---|
| 44f2be87f (`functions/src/jumpCallable.test.ts`): `adjudicateFailedJump` at pursuit 10 with no emergency jump left, one Storage hit, 2,500 → 2,000 (red: ledger 2,500); emergency `jumpShip` with the other group at the limit, Jump Drive and Storage hits, AEGIS 2,500 → 1,500 plus Shepherd 40,000 (red: ledger 42,500) | 844339fd6 |

### Item 3: lost facilitator candidate request

A GM's unknown-outcome candidate request is kept so the same GM slot can
recover it in its fleet group (srvfix3 finding 6). Once that group is merged
away no group can recover it, but it still refused every new choice in every
group. `createCandidateAttempt` now drops it when the live session's
`shipFleetGroupIds` no longer name its group. Without a group map the group
is treated as still present (fail-closed: the request stays recoverable).

| Test | Code |
|---|---|
| 538946215 (`src/lib/candidateService.test.ts`: fleet 2 merged into fleet 1, the GM chooses again in fleet 1) | adc48f52c |

### Item 4: #597 rule gaps

| Test | Code |
|---|---|
| df0c1d7d6 (`functions/src/sessionLifecycleCallable.test.ts`, describe "#597 open-seat rule: facilitators and pending escapes"): a facilitator and a player with a pending escape never reclaim their pointer's open seat on the heartbeat or resume (existing behaviour; each fails when its predicate check, `role === 'player'` or `!playerEscapeState`, is removed); a facilitator resuming with a pointer to a missing canonical seat does not claim it (red: the repaired seat was claimed for the GM) | e9ff80eb0 |

The missing-seat branch of `reconcileReturningSeat` now requires
`role === 'player'`. A GM in that case falls through to the final branch:
pointer cleared, `stationSelectionRequired`.

### Item 5: story 8 deliberate reselect

`src/lib/stationReselect.ts` now binds the deliberate choice to the
station-loss notice it was made for:

- a new station-loss notice (a new notice object) needs a new choice;
- only a link to a station route (`/ships/`, `/shuttles/`, `/union/`,
  `/replacement/`, `/press`) marks it; Roles, Brief, GM and Escape do not;
- the same notice put back (see #615) keeps it, and so does the
  `queuedCommandNotCompleted` annotation of that notice (stories 22-23).

| Test | Code |
|---|---|
| 6121531ab (`src/lib/stationReselect.test.ts`: Roles, Brief and GM links do not mark a choice; a new notice needs a new choice). Red: all four. | e09fb1cf8 |

## #615 A reselect racing a resume never stalls, closed sessions refuse presence, a release clears the pointer

### The reselect race

Reproduced at the route seam (42beabfde, the last case in
`StationEntryStrictMode.route.test.tsx`): under StrictMode, a deliberate
reselect from the chooser while the station-loss notice is up, whose seat
claim is answered stale because a resume landed while it was in flight. Red on
the base: no second claim and the station never opened, the run 9 symptom.
The test found two further defects behind the StrictMode one; all three were
needed for the station to open:

1. the StrictMode cancel (item 1, 2feae96be);
2. the stale claim left the generic stale-revision notice in place of the
   reselect notice, even after the retry succeeded (also red without
   StrictMode). dc722eaab puts back the notice the claim replaced, only if the
   shown notice is that claim's stale-revision notice, before claiming again;
3. that interim notice changed the notice kind, which reset the deliberate
   choice, so the retry was then refused as an abandoned route.
   e09fb1cf8 (item 5) keeps the choice for the same notice.

### `refreshPresence` on a closed session

| Test | Code |
|---|---|
| 86ca928b7 (`sessionLifecycleCallable.test.ts`, describe "refreshPresence on a closed session"): a heartbeat writes nothing (red: player, membership and reconciliation writes); a station claim is refused with `terminal-session` and writes nothing (red: it was granted) | e260e8f05 |

A heartbeat on a closed session still resolves `{ sessionId }` with no
write, rather than refusing: an existing test ("does not seed Turn 0 ATC for a
closed Turn 0 session") expects the heartbeat to resolve, and a refusal would
send an older client into an offline/resume loop. An explicit station claim or
release is refused, so no client is told a station opened.

### A facilitator release clears the released holder's pointer

`releaseSeat` cleared the holder's `seatId` only for a live holder. It now
clears it whenever the holder's record exists and points at the released seat,
whatever their presence. A pointer to another seat is untouched. The default
reading in the ticket was taken (the owner can rule otherwise).

| Test | Code |
|---|---|
| eac58a628 (`functions/src/seatCallable.test.ts`, describe "a facilitator release of a stale holder") | aefe4c446 |

The returning device then has no pointer, so the #597 rule sends it to
station select; that half is already pinned by "neither path reclaims an open
seat the facilitator released, which cleared the pointer".

README "Session lifecycle" updated in 4ae824016.

## L3.1 #247 Complete the remaining role dropout checks

### Occupied non-GM role coverage

Station loss and reselect go through one path for every role (resume reply
`stationSelectionRequired`, chooser, deliberate reselect, `selectConsoleRole`);
what differs per role is the console route type and any per-tab draft. The
retained natural-lease evidence (`040e8ac2` / `b59cd84f`: eight active SDK
players plus GM, real 45,781 ms expiry, zero browsers) is kept at its source
and class and is not redone.

Per-tab drafts in the client (`sessionDraftStorage` and direct
`sessionStorage` forms) and their station-loss evidence:

| Draft | Roles | Evidence |
|---|---|---|
| Endeavour scouting request | Shepherd Scientist (craft scout) | `StationLossReconnect.route.test.tsx`; real-browser station-loss proof |
| Explorer route plan | Quellon Explorer | same route test; real-browser proof (cast member) |
| Fighter Wing exchange | Wing Commander | same route test; real-browser proof (heartbeat-first) |
| Civil Unrest grievance | every team role | queued grievance replay through a station loss (same route test); story 16 draft on expiry (session2) |
| P.D.F. news relay | Refinery 124 P.D.F. Colonel | **new**: `StationLossRoleCoverage.route.test.tsx` |
| Shuttle cargo transfer | every cargo shuttle holder (Condor shown: Quellon Engineer) | **new**: same file |
| Away mission start attempt | mission leader | a command recovery, not a draft; L2.1 #243 (closed) |
| Permissioned dismantling proposal | Philia / Macaw holders | a command recovery, not a draft; its own recovery tests |

Console route types: ship (all three proofs), shuttle (Endeavour reopened in
the Scientist case; Condor, new), union (**new**: a Quellon / Refinery union
engineer who lost the station reaches the chooser and reselects with one
claim), Press (no core seat; stale Press holder reclaim is pinned in
`sessionLifecycleCallable.test.ts`). StrictMode entry on all three console
route types: #618 item 1.

| Test (proof of existing behaviour) | Mutation that fails it |
|---|---|
| 14f8f6086 P.D.F. relay draft kept through the reload, nothing relayed, restored after reselect | relay draft read returns empty |
| 14f8f6086 Condor cargo draft (fuel, 2) kept, nothing transferred, restored after reselect | cargo draft parse returns nothing |
| 14f8f6086 union engineer reselect: one presence claim, notice cleared | union links not counted as station links |

Limits: local jsdom route tests with the real client reconnect path and a
scripted callable boundary (the fixture's class), not emulator or deployed
gameplay. No browser or emulator run was added for the P.D.F., cargo or union
cases.

### Blockers

- L1.4 #242 and T2.1 #252: decided by the repeated proofs below.
- L2.1 #243: closed (met).
- L2.2 #244: partly met (3 of 20 attack-reconnect failures, follow-up #610);
  not in this lane.
- L2.3 #245, L2.4 #246: met.

## Repeated proof runs (L1.4 #242, T2.1 #252, T2.2 #253)

Both proofs run real Chrome members against real callables on emulator row 3,
under the Vite dev server (React StrictMode), each run in its own process group
with a 15 minute watchdog and its own evidence directory (scratchpad
`sessfix-runs/`). Shortcuts are as disclosed in each proof header. Not
deployed gameplay.

Source for batches 1 and 2 and the role-reassignment batch: `1d9a15281` (lane
head with integration `388f45459`, `25295a970` and `54d2c6dbe` (lane craft's
`src/lib/firestore.ts` member-view reopen and `scripts/proof-teardown.mjs`;
one test conflict in `jumpCallable.test.ts`, both sides' new describes kept)., worktree clean in every run's evidence.

### Station loss, batch 1: 9 of 10

Runs 1-4 and 6-10 passed. Load was not recorded per run in this batch (`uptime`
read 65 at its start and 16 at its end).

- **Run 5, Wing Commander (heartbeat-first) case, queued release expired
  instead of replaying.** Timeline after the backend returned: a live server
  snapshot at 0.1 s (the connection returned), the held heartbeat answered at
  10.0 s, the resume was released at 10.1 s and answered at **15.5 s** (other
  runs: 10.2-13.3 s). The release was queued 0.4 s before the return. Under
  the age rule (story 18, client review finding 4) the action counts from the
  return only while the return is at most 15 s old; at 15.4 s it was not, so
  it expired and the reselect notice reported it. This is the documented
  rule, reached because the proof holds the resume for 10 s and the loaded
  emulator then took 5.4 s to answer it. Not the #615 stall: the other two
  cases passed.
- The Quellon reselect took the stale-claim branch in 6 runs and returned to
  the chooser as designed (a claim stale against the shown revision). No run
  hit the raced-resume branch; the route test covers it.

### Role reassignment: 10 of 10

All passed. Runs 5-8 ran with the load at about 80-117 (runs took 68-257 s).

### Station loss, batch 2 (load-gated): 9 of 10

Per the orchestrator's note, each run waited for a 1-minute load below 80 and
recorded the load at start and end (all runs started at 3-35).

- Two earlier starts of this batch were tooling aborts, kept in
  `station-loss-2-tooling-aborted/`: the first emulator start failed while
  another lane's emulator held Eventarc's default port 9299, which is not part
  of the row matrix; that start left this lane's Firestore emulator orphaned,
  so the second start found row 3's ports busy. I stopped only that orphan
  (verified by its worktree path) and restarted the batch.
- **Run 8 (load 14.9 at start), uncast Scientist case, queued release expired.**
  The first `resumeSession` failed with HTTP 500 after 16.9 s: the Firestore
  emulator aborted its transaction with "Transaction lock timeout"
  (concurrent `getCurrentMemberSession` calls took up to 11.5 s and a
  heartbeat 4.1 s). The resume retried at once and was accepted at 18.1 s,
  by then past the 15 s window, so the release expired as the rule says. An
  emulator transaction-lock failure, not a client stall; production Firestore
  transactions retry on contention instead of holding locks.
- All other cases passed, including every Wing Commander case (resume at
  10.2-12.3 s) and every Quellon reselect (stale-claim branch in 8 runs).

### Station loss, batch 3 (merged tip, load-gated)

**10 of 10.** Source `a3f84b84e` (the merged tip with integration
`54d2c6dbe`, plus this evidence file), worktree clean in every run, load
3.2-17.6 at every start and end (recorded per run).

- Every case passed in every run: Wing Commander heartbeat-first (resume
  answered at 10.2-13.1 s), uncast Scientist (resume at 0.1-11.0 s), cast
  Quellon Explorer (stale-claim branch back to the chooser in 9 runs, direct
  in 1).
- No run hit the raced-resume retry branch; the route test covers it.

### Role reassignment on the merged tip

**10 of 10**, source `a3f84b84e`, worktree clean, load 3.2-14.8 at every start and end (runs took 59-69 s).

### Lane craft's series on integration without these fixes

The orchestrator reported craft's station-loss runs on `2b5181b7f` and
`54d2c6dbe`, which predate this lane's fixes, under heavy load: L1.4 timed out
at "the deliberate reselect is answered" twice (the uncast Scientist and the
cast member), and T2.1 timed out at "a heartbeat reply after the backend
returned".

- The reselect timeout is the StrictMode stall: a deliberate reselect made
  while freshness is `cache` (a resume in flight) sent no claim, because the
  StrictMode cleanup cancelled the entry and the remount started none. The
  first `StationEntryStrictMode` case reproduces exactly that (red: 0 claims)
  and 2feae96be fixes it; the raced stale claim is the last case. None of this
  lane's 20 station-loss runs, all with the fix, timed out at that step.
- The heartbeat timeout is the proof waiting at most 15 s for a 10 s heartbeat
  to answer; it is a load symptom, and nothing in these fixes changes the
  heartbeat. Every Wing Commander heartbeat in this lane's runs answered
  (9.96-10.13 s after the backend returned, in all 20 runs of batches 1-2).

### Verdict for L1.4 #242 and T2.1 #252

- **Station loss, merged tip: 10 of 10 consecutive** (batch 3). With
  batches 1 and 2 on the earlier lane head: 28 of 30, and neither failure
  was a station-entry stall. Both were the documented 15 s queued-action
  window reached because the server's resume reply came late (load in batch
  1; a Firestore emulator lock-timeout abort in batch 2), not a client
  defect. The #615 stall (a reselect that sends no claim, or a stale claim
  with no retry) did not occur in any of the 30 runs.
- **Role reassignment (T2.2): 10 of 10** on the earlier head and 10 of 10 on
  the merged tip.
- So L1.4 #242 and T2.1 #252 meet the 10-consecutive-run bar on the merged
  tip. Evidence class: local emulator with real browsers, under the dev
  server; not deployed gameplay.


## Existing tests changed

No test from before this lane was edited, skipped or deleted. One test this
lane added was repaired after its code commit, in its own test-only commit:
`StationEntryStrictMode.route.test.tsx` lost its 200 ms real-time settle for
the integration's new lint rule (#530); it stays red against the pre-fix
routes.

## Assumptions

- #615 release: every facilitator release clears the released holder's
  pointer to that seat (the ticket's default reading).
- #615 closed session: a heartbeat resolves with no write; a station claim or
  release is refused (`terminal-session`).
- #618 item 3: without a fleet group map, a saved request's group is treated
  as still present.
- #618 item 5: a station link is a link to `/ships/`, `/shuttles/`,
  `/union/`, `/replacement/` or `/press`. The ship station overview
  (`/ships/:id/roles`) counts, because the chooser reaches a ship's stations
  through it.

## Authority and shared-state changes (for the risk review)

Server:

- `refreshPresence`: on a closed session, a heartbeat writes nothing
  (no `lastSeenAt`, `activeMemberships`, reconciliation, seat or ticker write)
  and returns `{ sessionId }`; a request carrying `activeConsoleRoleId` is
  refused `failed-precondition` / `terminal-session` with no write.
- `releaseSeat` (facilitator intervention): clears `players/{holder}.seatId`
  when the holder record exists and points at the released seat, also for a
  lapsed, disconnected or kicked holder. Previously only a live holder's
  pointer was cleared. The non-intervention self-release is unchanged.
- `resumeSession` and `joinSession` (shared `reconcileReturningSeat`): the
  missing canonical seat branch now requires `role === 'player'`; a GM there
  loses the pointer and is sent to station select instead of claiming the
  repaired seat.
- `jumpShip` (emergency) and `adjudicateFailedJump`: a pursuit-limit failure's
  frozen `survivorOutcome` counts the jumping ship after its jump damage.

Client:

- `useConsoleStationEntry`: a console route's station entry survives a
  StrictMode remount and is cancelled only on a real unmount, after the
  commit.
- `selectConsoleRoleAttempt`: a stale claim it will retry puts back the
  notice it replaced.
- `stationReselect`: the deliberate choice belongs to one notice and only
  station links make it.
- `candidateService`: a GM's saved request for a merged-away group is dropped.

Unchanged: `firestore.rules`, `security/threat-model.json`, no client write
to `seats`, `secrets` or `events`, no client-set `role`. No new callable, no
admission row change, no `package.json` script.

## Validation

Merged head `005d82494` (integration `54d2c6dbe`), before the doc commits:

- `npx tsc -p tsconfig.app.json --noEmit`, `npm run build` and
  `npm run build --prefix functions`: passed;
- `npm run lint`: 0 errors, 23 warnings, all pre-existing. The merge brought
  a new rule (#530) that refuses real-time sleeps in tests; this lane's
  StrictMode test used a 200 ms settle, removed in a test-only commit that
  is still red against the pre-fix routes in the same four cases;
- `npm run test:functions` (typecheck plus the Functions project): 5,952 tests passed;
- `npx vitest run --project unit src/lib src/routes src/App.test.tsx
  src/repositoryGuidance.test.ts`: 2,121 tests passed;
- `npm run security:threat-model` and
  `node --test scripts/deploy-firebase-surfaces.test.mjs` (25): passed;
- `git diff --check`: clean.

Not run: the whole unit project and `npm run test:ticker:browser`. No layout,
style or chrome change; the console routes' visible behaviour is unchanged
apart from the station entry, which the route tests and the real-browser
proofs exercise at phone size. Not inspected at wide desktop or short
landscape, since nothing rendered changed. `npm run test:rules` not run:
`firestore.rules` is unchanged.


## Follow-ups

- **Emulator row matrix misses Eventarc (and Cloud Tasks) ports.** Every
  row's emulators default to Eventarc 9299, so two lanes' proofs collide; a
  failed start can orphan that lane's Firestore emulator on its row. Tooling;
  cost two aborted starts here. Does not block.
- **Firestore emulator transaction lock timeout aborts `resumeSession`.**
  Concurrent `getCurrentMemberSession` reads held locks for up to 11.5 s and
  the resume failed with 500 after 16.9 s (batch 2 run 8). Worth checking
  whether `getCurrentMemberSession` needs a transaction at all, or whether the
  proof should count an emulator abort separately. Does not block the code
  changes; it is one of the two station-loss failures.
- **Wing Commander proof margin.** The heartbeat-first case holds the resume
  for 10 s, leaving about 5 s of the 15 s window for the resume to answer; a
  loaded machine can exceed it (batch 1 run 5). Either the proof's hold or
  the window could be revisited by the owner; the client follows its rule.
- **Full-App StrictMode route tests.** Under StrictMode the App's lazy
  `import('@/lib/firestore')` runs twice concurrently and, in vitest, the
  second import can resolve to the unmocked module. The new StrictMode test
  renders the console routes directly for that reason. Tooling; does not
  block.
- **`refreshPresence` admission row text** (`functions/src/actionAdmission.ts`)
  does not mention the closed-session no-op. Documentation only.

