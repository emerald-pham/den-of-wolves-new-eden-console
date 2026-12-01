# PC10.7 + PC10.8 lane `infra`: #530 and #522 evidence

Lane branch `lane/infra-20261201`, built on `integration/pc10-7-8-20261201`
(started at `90294d47d`; merged with the integration tip `388f45459` before the final runs and `8c5041f43` before handback).
Both tickets are engineering candidates with no player-facing change: no
version bump, no changelog entry.

## #530 A full npm test passes under load

### Reproduction and slowest cases

How the load was produced, on this 11-core machine, with other lanes' emulator
proofs and browser checks running at the same time:

| Run | Load source | 1-minute load average | Result |
| --- | --- | --- | --- |
| Baseline, base tree `90294d47d` | other lanes only | 17 to 72 | 10,289 of 10,289 passed, 156 s |
| Two full suites at once, base tree | other lanes plus a second full suite | 22 to 108 | both 10,298 of 10,298 passed, 240 s each |
| `taskpolicy -b` on the 5 suspect files, base tree | macOS background QoS (efficiency cores) | about 30 | 3 load-only failures: both AEGIS stale-read cases and the Scientist fieldwork reload case (5 s timeout) |
| `taskpolicy -b` full suite, base tree (stopped after about 15 min) | background QoS | 36 to 85 | 344 failures, 252 of them 5 s timeouts: about 10 to 20 times slower than normal, too severe to be a target, used only to rank sensitive tests |
| Run A: `npm test` plus a concurrent second full suite, after the first fixes | other lanes' full-game proofs plus the second suite | 14 to 198 (median 165) | 16 failed: GmConsole 8, App 4 (1.1 to 1.3 s findBy), AppHeader history 1 (23 s of 15 s), ExplorerFieldwork 2, RoleBrief 1 |
| Run B: the same | as above | 78 to 139 (median 118) | 19 failed: GmConsole 16, App 2, AppHeader history 1 |
| Final 1: `npm test` alone, after the App and AppHeader fixes | other lanes only | 29 to 85 (median 55) | 1 failed: GmConsole "renders structured stale and replayed start dispositions…" at 5.5 s of 5 s |

The orchestrator asked for no synthetic load and for realistic load of about
40 to 60, so runs A and B count only as reproduction: they reproduced the
GmConsole, App and AppHeader failures the earlier batches reported.

At ordinary load (up to about 108) this tip did not reproduce the earlier
failures. The slowest cases, worst of the three loaded full runs, against the
timeout that governs them:

| Test | Worst (s) | Limit (s) | Cause |
| --- | --- | --- | --- |
| GmConsole: records a formal crisis outcome… | 4.59 | 5 | CPU: whole-console re-render per keystroke plus screen-wide role queries |
| GmConsole: announces Press availability… | 4.39 | 5 | CPU: screen-wide role queries |
| GmConsole: 23 more tests | 2.5 to 3.8 | 5 | as above |
| playerCopyContract: approved vocabulary | 3.64 | 5 | long synchronous TypeScript scan |
| AppHeader: retained repair history | 6.52 (23 in run A) | 15 | 40 heading role queries, each naming every changelog heading |
| App: four lazy-route cases | 1.1 to 2.3 in runs A and B | 1 s findBy | first import of a React.lazy route chunk inside the findBy window |
| CandidatePreparationPanel.readRecovery: retry budget | 3.28 (any load) | 5, with 4 s findBy | real retry timers raced by wall-clock waits |
| AegisCommandAndControlPanel.staleRead: bounded reads | 2.13 (any load) | 1 s findBy against 0.6 s of retries | real retry timers raced by wall-clock waits |
| ScientistFieldwork: committed research choice after reload | 0.3 (6.8 under background QoS) | 5 | asserted the research list as soon as its region appeared, while the read could still be loading |
| emulatorResourceRegistry: validation outside the lock | under 0.1 | 0.5 s wall-clock race | fs lock reservation raced a 500 ms timer |

A CPU profile of the whole GmConsole file (64 s) puts 31.6 s in
`queryAllByRole`: accessible-name computation for every element of a role
over a console of about 1,500 nodes, where jsdom's `labels` getter walks the
whole tree for each control (about 2 ms per control) and `getComputedStyle`
takes another 14 s. User-event keyboard input is 3 s. No test in the file
waits on a real timer.

### What was fixed

- `ef2924ff4` tooling: an ESLint guard flags an awaited real-time sleep of
  100 ms or more in unit and Functions tests. It reported the three sleeps
  below, plus the emulator registry's 500 ms race, before the fixes.
- `37514c18d` test: the AEGIS stale-read and candidate read-recovery tests run
  on fake timers and advance the same budgets they allowed before (1 s, 3 s,
  4 s, 1.5 s, 0.6 s). Mutation checks: no retry, or retrying without bound,
  still fails them. The emulator registry test asserts no lock file exists
  while validation runs instead of racing a 500 ms timer; holding the lock
  around the runner fails it at once. The Scientist fieldwork test waits for
  the research list its read fills; with 20 ms of injected server latency the
  old step fails exactly as the 2026-11-24 #530 comment recorded ("Research
  progress" not found while the panel is busy) and the new one passes.
- `9c9ba32f0` tooling: the copy-contract scan shares one ancestor stack and
  skips unused parent pointers. Inside vitest it runs in about 1.1 s instead
  of about 2.0 s. Over 14,250 literal classifications of the production
  sources (a contract whose one rule matches every literal) it reports exactly
  what the old scan reported.

- `db38a3184` test: App imports its ten React.lazy chunks while the file is
  collected, so each findBy waits only for the render it asserts; React.lazy
  still suspends on first render and every loading-state assertion still
  sees its fallback. The AppHeader history test names the changelog's
  accessible headings once and still requires exactly one heading per
  version: about 0.5 to 1.1 s, from 2.4 s.
- `292b911c3` test: the 29 GmConsole tests that open Setup find the toggle
  through the Setup region, their Setup buttons inside that region (about
  2 ms per lookup instead of about 70 ms screen-wide) and confirmation buttons
  inside the open alert dialog. Every absence check stays screen-wide. The
  eight slowest Setup tests take about half as long in interleaved runs.

No assertion was removed and no timeout was raised. Narrowing a positive
lookup to its region makes it stricter about where the control is, and
slightly less strict about duplicates elsewhere on the console.

### Two consecutive full runs under load

Both runs are plain `npm test` with nothing added by this lane, each started
only once the 1-minute load average was at or below 80, sampled every 15 s:

| Run | Tree | Start | Load (min / median / max) | Result |
| --- | --- | --- | --- | --- |
| Final 3 | `292b911c3` plus `388f45459` | 15:00:45 | 10.4 / 30.8 / 40.4 | 725 files, 10,330 of 10,330 passed, 199 s |
| Final 4 | the same | 15:04:16 | 19.5 / 27.8 / 40.0 | 725 files, 10,330 of 10,330 passed, 193 s |

These two clean runs were at a lower load than the 40 to 60 the orchestrator
named: the other lanes' full-game proofs had finished, and this lane added no
synthetic load. The last run inside that band, Final 1 (median 55), failed one
GmConsole Setup test at 5.5 s; that test is one of the 29 the `292b911c3`
change narrowed, but no run at a median of 40 to 60 has passed since.

### Unresolved acceptance and limits

- GmConsole stays the most load-sensitive file. Outside Setup its tests
  still use about 280 screen-wide role lookups; the crisis, DRADIS and typing
  tests are next (0.7 to 1 s alone). Removing user-event's keystroke delays
  made no measurable difference and was not kept. Narrowing the rest, or
  cheaper label markup in the console itself (jsdom walks the whole tree for
  every control's labels), is a follow-up.
- The issue's third criterion (a guard against long synchronous JavaScript
  without yielding) is still only partly met: #535 covers synchronous
  subprocesses, and this lane's guard covers real-time sleeps.
- `WolfCommanderRangeTargetDialPanel` and `App.test.tsx` did not fail in any
  ordinary loaded run. Injected latency did not break the dial test.
- The `branch-cleanup` timeout tests run under `node --test`, not `npm test`,
  and were not examined.

## #522 Shared server abilities and Scientist checks are defined once

### What was built

- Scientist checks (`abae9367f` tests, `af1dd3754` code): the ECM Device's
  read and activation callables now call `requireEndeavourScientist` with
  their own six refusal texts and the fleet-N group id form
  (`fleetGroupIdPattern`). The shared check now returns the group id and the
  active vessel list the ECM Device uses, and its group membership read is
  `requireShepherdGroupMember`. The Wolf Agent Detector uses
  `endeavourScientistAdmissionWording` and `requireShepherdGroupMember`; it
  keeps its own admission (see assumptions).
- Service shuttle repairs (`b52a262bd` tests, `5cdf7c30f` code):
  `serviceShuttleRepair.ts` holds the ledger parser and resolver;
  `philiaRepair.ts` and `blacksmithRepair.ts` define each shuttle's id, owner
  role and name and keep their exported names.
- Repair Drones (`2ce1e931b` tests, `09e1f8035` code): `repairDrones.ts` holds
  the Coordination, craft state, charged maintenance, host inventory, host
  damage and once-per-cycle ledger steps. Warrior and Gorgoneion keep their
  actor and admission rules, console count, cost, ledger shape and wording.
- Boa choice store (`2a033ca15`, test only): the shared
  `testing/memoryFirestore.ts` gains collection reads and a delete-field
  stand-in, and the Boa test retires its local fake. Each step runs in its own
  transaction with reads before writes; before the fake was extended, its two
  collection-read cases failed.

### Changed authority checks, for the independent review

1. `readEndeavourEcmDeviceWorkspace` and `activateEndeavourEcmDevice`: the
   handler's Scientist check is now `requireEndeavourScientist`. Same order
   and codes: actor (active, player role, no replacement role, seat-bound
   Shepherd Scientist), escape, roster, Endeavour holder, fleet state with the
   fleet-N id form (failed-precondition), group membership.
2. `runWolfAgentDetectorTest`: the receipt's actor denial wording now comes
   from `endeavourScientistAdmissionWording` (same six entries), and the
   Shepherd group membership check is `requireShepherdGroupMember` (same
   read, same condition, same text).
3. `requireEndeavourScientist` (used by `advanceEndeavourResearchTrack` and
   `buildEndeavourScienceDevice`): an optional group id pattern and a richer
   return value; neither caller passes the pattern, so their decisions are
   unchanged.
4. `repairConsolesFromBlacksmith` and `repairConsolesFromPhilia` resolve
   through the shared resolver; the holder, owner role and shuttle id checks
   are each vessel's own values.
5. `repairWarriorWithDrones` and `repairGorgoneionWithDrones`: the domain
   resolver's shared steps; the Warrior Captain uid/holder and admission
   checks and the Gorgoneion Captain check are unchanged in each vessel file.

No Firestore rule, client write, callable name or export changed. The
callables' own files and `functions/src/index.ts` are not edited.

### Focused proof

- Before each move, pin tests on the base tree passed: every ECM and detector
  refusal's code and exact text on both ECM callables, each service shuttle's
  identity, and each repair-drone vessel's exact wording for every shared
  step. They pass unchanged after it.
- Mutation checks: dropping the ECM fleet-N pattern admits a `shepherd-group`
  Scientist and fails the pin; giving Gorgoneion Warrior-style ledger wording
  fails four pins.
- `npm run typecheck:functions-tests` and `npm run build --prefix functions`
  passed; the Functions project (all its test files) passed inside Final 3 and
  Final 4. Focused files after the last merge: see the handback.

### Unresolved acceptance

- The two repair-drone callables and the two console-repair callables in
  `functions/src/index.ts` remain separate. Their authorization differs
  (Blacksmith admits any connected holder and checks the holder after the
  receipt; Philia requires the active Dione Engineer console and the role on
  the roster; Warrior adds extra-ship admission), so a merge would change who
  may act unless every difference becomes a parameter. That needs its own
  ticket and independent review.

### Assumptions

- The lane brief asks for identical behaviour. The Wolf Agent Detector's
  admission differs from the shared check on purpose and is recorded as an
  open question in `actionAdmission.ts`: no escape or roster check, no seat
  binding, a raw Endeavour holder read (its own tests use a control entry the
  shared parser rejects), and it requires the selected console and no pending
  replacement. Moving it fully onto `requireEndeavourScientist` would refuse
  callers it admits today, so it keeps that admission and shares only the
  identical parts.
- `serviceShuttleRepair` keeps Philia's empty-console-id refusal for both
  shuttles. Blacksmith's callable already refused such ids in request
  validation, so no callable decision changes; only a direct resolver call
  gets the earlier refusal text.

## Shared resources

- Emulator row: none claimed or started.
- Hotspots: no Functions index, export, rules, session store, presence or
  threat model change. `.eslintrc.cjs` gains one selector.
- Deployment surfaces: no new callable or trigger. Changed modules are
  imported by `readEndeavourEcmDeviceWorkspace`, `activateEndeavourEcmDevice`,
  `runWolfAgentDetectorTest`, `advanceEndeavourResearchTrack`,
  `buildEndeavourScienceDevice`, `repairConsolesFromBlacksmith`,
  `repairConsolesFromPhilia`, `repairWarriorWithDrones` and
  `repairGorgoneionWithDrones`.
