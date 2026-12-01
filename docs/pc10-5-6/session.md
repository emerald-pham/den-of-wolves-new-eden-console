# PC10.5 + PC10.6 lane `session`: candidate #461 and the PC10.3 leftovers

Lane branch `lane/session-20261201`; worktree `../dow-worktrees/lane-session`;
emulator row 7. Candidate #461, "Returning players can still be dropped,
stranded or shown stale private data after PC10.3", with its three owner
decisions at their fail-closed defaults. Worker branches merged into the lane:
`lane/session-roll-20261201` (Q3.2), `lane/session-attack-20261201` (L2.2),
`lane/session-listeners-20261201` (listener audit, through
`lane/session-b-20261201`). The listener inventory is
[session-listeners.md](session-listeners.md).

Every functional change below has its failing test committed before the code,
in a separate commit. Red was observed for each test before its fix.

## #461 already met on `main` before this lane

Checked against `main` since 0.5.77 (PC10.3 merges, #504, #524, #556, #566,
#567). Already met, not redone:

- Queued receipt-backed actions are kept until live state returns and replayed
  once with their original request ID; a refused replay is reported inside the
  reselect notice (PC10.3, merge 330b5c61e): stories 22, 23.
- Presence renewal continues while a resume is outstanding (PC10.3 review
  repair): story 26 for an outstanding resume. Facilitator release of a seat is
  unchanged: story 27.
- The crisis report and its grievance reopen after a reconnect (a96aca79c):
  story 29.
- Member projections of card K carry no thresholds; a legacy pointer is still
  accepted (PC10.3 Q3.2): stories 35, 36.
- Single-flight outbox flush, ambiguous-outcome rule, account-change purge and
  cleanup handling (PC10.3, #487 in #524): unchanged here.
- Session reconciliation and the facilitator feed (#504) and the command
  transport (#524) changed no behaviour; #504 recorded three further #461 items
  (see Follow-ups).
- Row 6 is never chosen automatically by `emulators:configure -- auto`:
  story 57.
- The debrief replacing a stored summary on return (story 44) is proved by the
  `terminal` lane (L2.4) on the integration branch, not here.

## #461 built in this lane

| Stories | Change | Test commit | Code commit |
|---|---|---|---|
| 1-5 | One anonymous identity: `src/lib/anonymousSignIn.ts` is the console page's only sign-in starter and is single-flight; the session service and the local GM access button use it. Firebase signs up a new account for every sign-in started while no user exists, so a join during the startup sign-in got one identity and the next resume another. | 5185ba41f | 167392622 |
| 6-13 | Station entry (`selectConsoleRole`, used by the ship, shuttle and union console routes) waits for server-fresh state and retries within 30 s and 4 attempts; a seat won by an earlier attempt is not claimed again; a newer entry or a release supersedes a waiting one; when the budget ends the player sees "Your station did not open because the live session has not come back. Choose it again from station select, or ask the facilitator." The reselect notice is never replaced. | f21d4b5aa, e1f2281ca | fa41609b8, 941544637 |
| 14 | A claim answered stale only because a newer snapshot landed while it was in flight is claimed again (new request ID; the stale request keeps its own receipt) instead of stranding the player on a console that never activates. A stale claim against the shown revision still returns the player to the chooser. | 81aaf4048 | 169a2d0e6 |
| 15, 18 | A queued action's 15 s age limit counts until the connection returned (the first server answer after a transient failure, for the same shown session), not until the resume that replays it. The Wing Commander case (heartbeat before a delayed resume) no longer depends on which reply arrives first. | 8d337100e | 477e31f57 |
| 17 | An expired queued action's notice names it ("Your queued Civil Unrest grievance expired before the connection returned and was not sent. ..."). | e6a2fe3c1 | 5361774eb |
| 19-21 | Once a flush pass holds a queued action for live state, the rest of that pass waits behind it, so a queued GM-access logout cannot overtake it. The immediate check on arming a deferred replay is not needed: with the pass stopped at the first held command the replay is armed synchronously in the same state. | 8e3f7f111 | ff57be465 |
| 24-26 | Every automatic reconnect for a remembered session uses the 6 s pace, including a listener stuck on cached data after accepted resumes (31 attempts a minute before, at most 11 after); online and tab-visible still reconnect at once; presence renewal continues while the live view recovers. | 3e6d03646 | ba40d4a3e |
| 28-33 | Listener reopen audit: 44 member listeners inventoried, 21 already reopened, 23 fixed to reopen on the next accepted resume (mission workspace, attack views, fleet-level, private and facilitator panels); a listener the member is not entitled to is retried at most once per accepted resume (513d1469d proves it under mutation). See [session-listeners.md](session-listeners.md). | c8fea5942, 98f4cd2af, 8b3f6f854, d43061c37, a4ec98390, 513d1469d | de0c70876, ea60a8e81, 2e1bdfc42, 93132dd6e |

Proof change: adca51635 updates the station-loss proof's stale-claim branch
for story 14 (it assumed every stale claim returns the player to the chooser).
It accepts the automatic claim only after asserting the stale request wrote
nothing and the retry is a new request. Its unit test (81aaf4048) preceded the
code; the proof edit follows it.

Existing tests changed, with reasons:

- `src/lib/sessionService.test.ts`, "does not call %s from a cache-backed
  session": the `console-role claim` row moved to its own test (e1f2281ca),
  because station entry now waits for live state instead of refusing at once.
  The new test still asserts nothing is sent from cache and the player is told.
- `src/lib/sessionService.test.ts`, "expires offline commands after the
  fifteen-second reconnect window": the expected notice text is the named one
  (e6a2fe3c1).
- `scripts/test-pc10-3-station-loss.emulator.mjs`: the stale-claim branch
  (adca51635), above.
- Listener worker: `d43061c37` corrects a ShipConsole fixture that listed a
  crew member not aboard (still red before its fix).

Focused unit checks on the lane head: `src/lib/` (1303 tests), the console
routes, `StationLossReconnect`, `RosterChangeReconnect`, `ResumeHeartbeat`,
`App`. Results of the final validation are under "Validation".

## L1.4 #242

Station loss with a safe draft. Built by the #461 station-entry, outbox and
pacing changes above. Proof: `scripts/test-pc10-3-station-loss.emulator.mjs`
(real Chrome members, real callables, row 7). Run counts are under
"Repeated proof runs". Limits: the proof's own disclosed shortcuts (local GM
grant, in-page `releaseSeat` service call, HTTP seat claim for the uncast
member); not deployed gameplay.

## T2.1 #252

Stale action after station loss: the same proof's queued-release replay and
refusal for each member, including the Wing Commander case where the presence
heartbeat answers before a held resume (story 18).

## T2.2 #253

Stale action after a roster change: `scripts/test-pc10-3-role-reassignment.emulator.mjs`
(real browsers, real callables, row 7). Run counts below.

## Repeated proof runs

- Baseline before lane changes (integration tip, 1 run): station loss 1/1.
- Lane head ba40d4a3e (sign-in, station entry, outbox order, pacing), 10 runs
  each: role reassignment 10/10; station loss 7/10. Failures: 2 x Wing
  Commander queued release expired before a delayed resume (queued 2.2-3.4 s
  before heal, resume reply 12.8-13.3 s after heal, over the 15 s window);
  1 x quellon-explorer stale claim with no redirect (a newer snapshot landed
  while the claim was in flight).
- Fixed after that: story 14 (169a2d0e6) and the connection-returned age
  reference (477e31f57, f5dd9ff47). A first rerun on 477e31f57 still failed the
  Wing Commander case (a held resume sent before the heartbeat answered was
  dropped afterwards and reset the outage end), which f5dd9ff47 fixes.
- Rerun on the final head (10 station loss, then 10 role reassignment) was
  started at hand-back and was still running; results land in the scratchpad
  `session-lane/runs3/summary.txt`. Not yet reported here.

## L2.2 #244

Worker branch `lane/session-attack-20261201`.

- `scripts/wolf-attack-driver.mjs`: the reusable Wolf attack driver extracted
  from the PC07 complete-attack proof (423b6fd3f), then taught the attack gates
  the PC07 proof predates (0e5dc672d: Dione and Refinery 124 cycle-2
  maintenance, explicit fighter-launch passes, boarding special choices). Used
  by `test-pc07-full-attack-http.mjs` and the new proof.
- `scripts/test-pc10-3-attack-reconnect.emulator.mjs`
  (`npm run test:pc10-3:attack-reconnect`, 82c910107): two real Chrome members
  (Executive Officer, Wing Commander) through a real attack on production
  callables. Story 41: the EO drops and reloads, the current stage and locked
  dice come back from the server; the Wing Commander's cached stage is withdrawn
  while away and the resolved attack replaces it. Story 42: the EO's locked
  Long Range dice stay locked, the exact retry returns the original reply, a new
  request is refused, state and audit unchanged. Story 43: the peer is refused
  the EO's private dice by the callable and by the rules (REST 403), and the
  public audience document carries no dice.
- Defect found and fixed: an attack-choice read raced by a newer session
  snapshot stayed on its discard error until a manual Refresh, holding the
  attack at targeting. 6e38b64b9 (test, red observed), 5982743d3 (fix in
  `src/lib/wolfAttackChoiceController.ts`: re-read at most twice per attack
  step, 200/400 ms backoff, only when a newer snapshot was accepted during the
  read).
- Runs: 6 of 6 consecutive passes on 46c5f5f32 and 1 on the merged worker head.
  Mutation checks M1-M7 (cached snapshot passthrough, stage label, lock state,
  fingerprint nonce, already-committed check, callable EO check, rules) each
  failed the matching assertion; none committed.
- Shortcuts are disclosed in the proof header (ten, including in-page SDK calls
  for some EO and Wing Commander commands, REST reads with the peer's own
  token, every security team committed at boarding).
- Unresolved: an attack can stall at boarding for good when the boarding
  reconciliation trigger throws ("The authoritative shuttle custody state
  cannot preserve craft during destruction"), seen when Dione (host of the SNN
  Press shuttle, no Press Officer seated) is a boarding target. Not fixed here;
  both attack proofs are exposed to it (the PC07 proof at its one-team
  default). One setup flake: random Gorgoneion maintenance can refuse charging
  after population loss. The EO's boarding rerolls are not driven through its
  console.

## Q3.2 #270


Specified by candidate #461, stories 34 to 40 and the decisions "Entitled reader
for the secret roll" and "Old stored values".

**What was built**

- `readAwayMissionSecretRoll`, a new callable in the away-mission lifecycle
  factory (`functions/src/awayMissionLifecycleCallable.ts`, exported from
  `functions/src/index.ts`). It takes `{ sessionId, missionId, instanceId }`,
  checks the caller with the same `requireActiveGm` dependency that the
  facilitator lifecycle commands use (`requireFacilitatorInstance` in
  production), and reads the server-only mission record. It returns
  `{ sessionId, missionId, siteCode, status, rolls }`, where `rolls` lists
  `{ opportunityId, roll, difficulty, criticalThreshold }`. X is recovered as
  difficulty / 5 and checked against the printed critical offset. The list is
  empty until resolution commits the roll, or when no card reached K-1. Missions
  without a secret roll are refused with `failed-precondition`.
- Old stored values: in the same transaction, the read rewrites any
  participant pointer of that mission whose `lifecyclePublicState` exactly
  matches the pre-0.5.77 form, replacing it with the redacted projection. It
  writes nothing else, so a repeat has no effect. The compatibility branch that
  accepts the legacy form in `requireStoredLifecycleRecord` stays.
- GM surface: on each resolved or complete K mission, the facilitator away-mission
  workspace shows a "Secret roll // facilitator only" block. It stays hidden
  until the facilitator presses "Show secret roll", then shows
  `K-1 // d6 roll X // difficulty 5X // critical 5X+10`
  (`src/components/GmAwayMissionLifecycleWorkspace.tsx`,
  `src/lib/awayMissionSecretRoll.ts`, plus a `children` slot in
  `AwayMissionLifecyclePanel`).
- Registries: an admission row in `functions/src/actionAdmission.ts`, and a
  terminal-freeze exemption, because the read and its redaction must keep
  working after the game ends. The assumption record PC10.3-Q3.2 now points to
  the GM reader.

**Why the cleanup runs inside the GM read**

This is the smaller safe choice. It is bounded to one mission's participant
pointers, needs no query and no new callable, and shares the GM authority check.
The facilitator workspace lists every mission pointer in the session, complete
ones included, so every legacy K mission can be reached from it. A resolved
mission that has not been dropped off is also cleaned by the next lifecycle
command, which already rewrites all pointers.

**Commits** (test, then code)

- `90532f4dc` test, then `71412eb48` code: GM read and denials.
- `d5f2447e0` test, then `fc42e9f53` test repair (a replay returns the current
  state), then `2c514dee2` code: legacy pointer cleanup.
- `239f4d00e` test, then `d6fd182d4` code: GM display.
- `abb70e164`: emulator proof.

**Focused results**

- Functions callable tests: `npx vitest run --project functions
  functions/src/awayMissionLifecycleCallable.test.ts` passed 20 tests.
  - The entitled GM succeeds.
  - These are refused with `permission-denied`, with no roll in the error and
    no write: the Mission Leader, the other participant, a non-participant
    member, a stranger, another session's GM, a former GM, and a GM without a
    live instance.
  - A request with no sign-in is refused as unauthenticated.
  - Before resolution the GM gets an empty `rolls` list; a non-K mission is
    refused.
  - For legacy pointers on a resolved and on a complete mission, the cleanup
    writes exactly the two pointer updates inside the read transaction. The
    pointers then equal what a post-redaction command wrote, a repeat writes
    nothing, the resolution replays, and drop-off commits or replays.
- The full functions project passed: 299 files, 5603 tests.
- Client test: `src/components/GmAwayMissionSecretRoll.test.tsx` passed 3 tests.
  - The value is hidden until the button is pressed, then the exact payload is
    sent.
  - A refused read shows normalised copy without the server text.
  - There is no control before resolution or for a non-K mission.
- Rules: no new readable path, so there is no new rules file. The server-only
  `serverState/**` record stays denied to every client, which the emulator proof
  asserts.
- `npm run test:copy-consistency` passed.

**Emulator proof**

`node scripts/test-pc10-3-mission-privacy.emulator.mjs` passed 4 of 4 tests,
including the new
`Q3.2: only the current GM reads the committed K roll, and that read redacts a pre-0.5.77 pointer once`.

- It uses compiled production callables against native Firestore, with the real
  `firestore.rules` for client reads.
- It covers: the GM read; the five refused actors; client reads of the mission
  record denied; a legacy pointer that the participant could read and that is
  redacted after the GM read; a repeat that leaves the pointer's update time
  unchanged; a replay; drop-off.
- Under a temporary mutation that disabled the cleanup write, the proof failed
  at the cleaned-pointer assertion (`difficulty: 5` against `null`).
- Limits, as in the prior art: authentication and initial state are local
  fixtures; the d6 is unseeded; it is not two-browser and not deployed gameplay.

**Rendered UI**

- The GM workspace was rendered through a temporary Vite harness that used an
  in-memory read; the harness was deleted afterward.
- Sizes checked: 360x780 phone, 1440x900 desktop, and 740x360 landscape with
  reduced motion.
- Results at every size: no horizontal overflow; 16px CIC mono text; the button
  can be reached and pressed from the keyboard; no page errors.
- No new route, so the GM console's existing return controls apply.
- Browser: Playwright Chromium, because the Claude in Chrome extension was not
  connected.

**Unresolved acceptance**

- Story 39 (the owner's ruling) is still provisional; the default is fail-closed.
- If a facilitator never opens the roll of a mission that was complete before
  0.5.77, that mission's pointer keeps the legacy thresholds. Only that
  participant can read it, and they already received the value before 0.5.77.
- The two-browser seam was not run for this slice.

**Assumptions**

- Fail-closed (owner decision 1): players never learn X after resolution.
- Story 40: a successful mission still reveals X through its reward amounts.
  This is unchanged and recorded in PC10.3-Q3.2.
- The value stays hidden until requested, because a facilitator screen may be
  visible to players.
- Only a pointer that exactly matches the legacy form is rewritten. A pointer
  that disagrees with the record is left alone, and the lifecycle command still
  refuses it.

## Unresolved #461 stories

- 8: the reselect notice still has to be dismissed before choosing again; it is
  not kept until the station is active. Keeping it while choosing conflicts
  with the abandoned-route guard (a stale route must not reclaim the old
  station while the notice shows) and with App's redirect to the chooser.
- 16: an expired queued action is named but its typed input is not returned to
  a draft. Only the fighter exchange, shuttle cargo, scout request and news
  relay have draft families, and none of them is an outbox command; the queued
  commands with typed text (grievance, census note, rule call, Wolf Cult
  intelligence, Arbour vision) have no draft family to return to.
- 45-47: seat check parity between resume, rejoin by code and the heartbeat is
  not changed. The README lifecycle says reconnect may reclaim an open seat,
  while the heartbeat treats a released seat as lost; which reading wins is an
  authority decision for an owner or reviewer, and needs callable tests.
- 48-49: reselect notice wording against queue timing, and short-landscape
  placement, not changed.
- 50-51: classifying the 28 generic stale-error actions and reconciling the
  owning prompts: not done (owner decision 2 default is classify and record
  only; the PC10.3 inventory still needs attaching to #102).
- 55-56: the CI verify headroom needs a workflow change (moving the browser
  ticker smoke out of verify); not done here because lanes do not edit
  `.github/workflows/`.
- 58: no command releases an emulator row whose worktree still exists; rows 5,
  7, 8 and 9 stay reserved to this lane's worktrees until they are removed.
- 39: owner decision 1 is still provisional (fail-closed default stands).

## Assumptions

- Owner decision 1: players never learn the secret roll after resolution.
- Owner decision 2: no new stale-reply envelopes.
- Owner decision 3: fleet-split jump-log behaviour unchanged.
- A queued action waited through an outage is judged at the moment the server
  answered again (first answer after a transient failure, same shown session),
  matching the notice's own words "expired before the connection returned".
- A station entry keeps trying for 30 s and 4 attempts; after that the player
  is told and must choose again.

## Authority and shared-state changes (for the risk review)

- Client: `src/lib/anonymousSignIn.ts` (new), `selectConsoleRole` (now
  resumable), the outbox flush order and expiry reference, App reconnect pacing
  and heartbeat condition (`src/App.tsx`), 23 listener effects,
  `src/lib/wolfAttackChoiceController.ts` re-read.
- Server: one new callable, `readAwayMissionSecretRoll` (current-GM only; its
  transaction rewrites only exact pre-0.5.77 K pointers of that mission), with
  an admission row in `functions/src/actionAdmission.ts` and a terminal-freeze
  exemption. No other callable changed.
- `firestore.rules`: unchanged. `security/threat-model.json`: unchanged.
- No client write to `seats`, `secrets` or `events`; no client-set `role`.

## Validation

- Focused unit: `npx vitest run --project unit src/lib/` 1308 passed on the
  lane head; console routes, StationLossReconnect, RosterChangeReconnect,
  ResumeHeartbeat and App suites passed after each change.
- Worker branches: see their sections (functions project 5603 passed on the
  roll branch; listener branch unit suite 4304 passed, 5 failures in
  `src/config/implementationProgress.test.ts` that also fail on the base).
- Not yet run on the final merged head at hand-back: full `npm run lint`,
  `npm run build`, `npm run build --prefix functions`, the full unit suite and
  `npm run test:ticker:browser` (needed: App reconnect and joined-route
  listeners changed; the listener worker ran it on its branch and it passed).
