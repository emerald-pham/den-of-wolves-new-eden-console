# PC10.5 + PC10.6 lane `session2`: story 18 in the browser, #597 and the #461 remainder

Lane branch `lane/session2-20261201`; worktree `../dow-worktrees/lane-session2`;
emulator row 1, then row 11 for the final runs (another task's browser test
held row 1's Vite port). Built on the `session` lane's #461 work
([session.md](session.md), [session-listeners.md](session-listeners.md)),
merged at integration tip 7f01121a6, then b07e26d09 (after the `bundle`
lane's #593 split), then 7050de259, then f4285a5fb, then 7735e2026, then 3c62c549f (srvfix3, server only; focused
checks rerun, proofs not rerun).

Every functional change has a failing test committed before its code, in a
separate commit. Red was observed for each before its fix. Proofs of existing
behaviour were shown to fail under a temporary mutation that was not committed.

## Story 18 in the real browser: Wing Commander queued release (#461, gates L1.4 #242 and T2.1 #252)

**Diagnosis.** The failing run (`session-lane/runs3/sl-1`, head f1add7719) has
this timeline:

- The release was queued at 14:57:49.957.
- The facilitator release and the rival claim took 10 s, so the station was
  taken at 14:58:00.128.
- The backend returned at 14:58:00.917.
- The session listener had a live server snapshot 0.24 s after the heal.
- The first presence heartbeat answered 9.98 s after the heal. The resume was
  held behind that heartbeat.

The `session` lane measured "the connection returned" from the first callable
answer (477e31f57, f5dd9ff47), here the heartbeat, 21 s after the action was
queued. The action therefore expired correctly under that rule, although the
member was back 11.2 s after queuing it. Those runs passed whenever queue,
facilitator step and heartbeat phase added up to less than 15 s, which is why
3 of 12 runs failed.

**Fix.** A transition to a live, server-fresh snapshot of the shown session
also counts as the server answering again (`noteServerAnswered`). The rest of
the age rule is unchanged:

- An action queued more than 15 s before any server contact still expires.
- A held request sent before the return still does not start a new outage.

| Test | Code |
|---|---|
| 25d3faa64 (`outboxExpiry.test.ts`, the Wing Commander timeline at the session-service seam) | e999bec45 |
| 1e9dbd1e2 (`outboxExpiryAfterReload.test.ts`: the action persisted by the previous page, the reloaded page first hears the server through the listener, and the resume comes 13 s later) | 3b2968abd |

The second fix comes from the proof batch on fad905ead. Wing Commander runs 1
and 4 still failed with 0 replays: the action was queued 15.7 s and 15.5 s
before the delayed resume, but only 2.7 s before the listener heard the
server. The reloaded page had recorded no outage, because only a transient
callable failure started one, and its module state starts empty. Now a
freshly loaded page, or a newly shown session, starts as "not yet heard from
the server", so its first server answer is when the connection returned for
anything queued before it.

Real-browser counts are under "Repeated proof runs".

## #597 Resume, rejoin and heartbeat agree on an open seat

**The shared rule** (README "Session lifecycle", default contract). One
server predicate, `reclaimsOpenOwnSeat` in `functions/src/index.ts`, decides
for `resumeSession`, `joinSession` (rejoin by code) and `refreshPresence`. A
seat is reclaimed only when all of these hold:

- it is the seat the player's own `seatId` pointer names;
- it is open with no holder;
- that pointer binds the player's console (`boundCoreConsoleRole`);
- the player is an ordinary `player`, not awaiting re-role and not escaping a
  destroyed ship.

Presence expiry opens the seat but keeps the pointer, so the member reclaims
it. A facilitator release of a live member clears the pointer, so it is not
reclaimed. A seat anyone holds is never taken.

**Disagreement before.** For a connected member whose own pointer names an
open seat:

- resume and rejoin reclaimed it and kept the console;
- the heartbeat cleared the console, kept the pointer and returned
  `stationSelectionRequired`;
- a heartbeat station entry for that seat was refused.

The red tests show both heartbeat cases.

| Test | Code |
|---|---|
| 5769b093e (`sessionLifecycleCallable.test.ts`, describe "#597 one open-seat rule"): heartbeat reclaims, heartbeat station entry reclaims (red); resume reclaims; taken seat on both paths; facilitator-released seat on both paths; lapsed presence; awaiting re-role (pinned, already shared) | cec9722a1 |
| c40d9777c: the heartbeat refuses a console request for an open seat the member is not bound to and writes nothing (proof of existing behaviour) | none |
| README rule | f7ed32c64 |

- Rejoin parity is already pinned by `joinSessionCallable.test.ts`
  ("reconciles returning join intent for open / claimed / taken / locked"),
  which goes through the same predicate.
- Client denial is already pinned by the rules suite:
  - `tests/rules/firestore.rules.test.ts` "seats ... cannot be claimed by
    writing directly";
  - "denies every client write to authority-only collections";
  - "allows only a display-name change on the caller own connected player
    record", which covers `seatId` and `activeConsoleRoleId`.
- No rules change, so no new rules file.

**Mutation checks**, each failing at least one #597 test:

- the replacement guard removed;
- the open/no-holder check reduced to "exists";
- any open seat treated as the caller's.

A pointer check inside the predicate was redundant, because the caller always
passes the pointer's own seat, so the predicate now reads the pointer itself.

**Authority change (for the risk review).** `refreshPresence` now writes
`seats/{pointer}` `{ status: 'claimed', holderUid: uid, claimedAt }` in its
transaction when the predicate holds. It then skips the cheap-heartbeat path,
and the write lands after all reads. `reconcileReturningSeat`
(resume and rejoin) now also requires `role === 'player'` before reclaiming an
open seat. Before, a GM with a seat pointer would have reclaimed it; now that
GM's pointer and console are cleared instead. That is the fail-closed reading.

## #461 remainder

### Story 8: the reselect notice stays until the station is active

Design (`src/lib/stationReselect.ts`):

- The problem being avoided: a console route that was showing when the
  station was lost can finish mounting while App redirects to the chooser.
  Before, the only way to keep that abandoned route from reclaiming the seat
  was to refuse every station entry while the notice was up, so the player
  had to dismiss the notice first.
- Only a choice made on the chooser is deliberate. A click on a link inside
  the station chooser (`FleetRoster` in `SessionMode.tsx`) or a ship's
  station overview (`ShipRoleSelect.tsx`) marks a deliberate choice while the
  notice is up. Returning to `/console`, or a new notice, resets it.
- A console route reached any other way while the notice is pending is
  treated as the abandoned one, as before: App sends the player to the
  chooser and station entry sends nothing. This covers the route that was
  showing, the address bar and browser history.
- A deliberate choice goes ahead under the notice.
- The notice clears only when that entry makes the station active (the
  presence reply grants the console), and only if it is still the same
  notice. A new refusal raised by the entry itself still ends the entry.
- Dismissing the notice still works as before.

| Test | Code |
|---|---|
| 18f7fc795 (`StationLossReconnect.route.test.tsx`: choose on the chooser without dismissing, station active, notice gone, one presence claim) | fad4380a3 |
| 08854fc89 (same file: reopening the abandoned route by address after the chooser was shown sends nothing and returns to the chooser) | 8089c78c6 |

Regression found by the real-browser proof: the first design (fad4380a3)
treated every console route opened after the chooser had been shown as
deliberate. The station-loss proof's T2.1 step reopens the abandoned route by
address while the notice is pending, and it timed out in every run of the
first batch, which was on a mixed head. 08854fc89 reproduces this at the route
seam and was red on fad4380a3; 8089c78c6 fixes it with the click-based design
above.

### Story 16: expired queued text returns to its draft

- The only queued text command with a natural form draft is the player's Civil
  Unrest grievance: one text field and one visibility choice in
  `CivilUnrestGrievancePanel`.
- When it expires, its text and visibility go to the per-tab draft
  `civil-unrest-grievance-draft` for the same session, member, crisis and
  ship. The panel refills an empty form from that draft once, clears it, and
  sends nothing.
- The notice ends: "Its text is back in the grievance form; review the live
  state and send it again if it is still needed."
- `npm run test:copy-consistency` passed.

| Test | Code |
|---|---|
| 6c0180779 (`outboxExpiry.test.ts` draft written and notice wording; `CivilUnrestGrievancePanel.render.test.tsx` form refilled, draft consumed, nothing sent) | 954180a99 |

Not done, with reasons: the census note, rule call, Wolf Cult intelligence and
Arbour vision. These are facilitator commands written in `GmConsole`. Their
text fields are part of larger facilitator forms with no per-command draft
scope. See Follow-ups.

### Session listener `permission-denied` / `not-found` (2026-11-18 comment, item 1)

Already met on the integration tip:

- A listener error marks the view offline (`receiveListenerError` → offline).
- The paced retry in `App.tsx` (the `session` lane's ba40d4a3e) then sends one
  resume.
- That resume decides: a terminal refusal disconnects and clears the session,
  and an acceptance restores it.

b2a41c99b proves this in `ResumeHeartbeat.route.test.tsx`:

- denied and missing both clear the session within 6.5 s, before the next
  heartbeat could fail;
- an accepted resume restores the session and asks again at most once.

Each case failed under a mutation that stopped the retry for an offline view.
The README now states the listener path.

### `applyTurnAdvanceReply` order and the reply basis

- **Order.** The reply is projected after the skipped announcement and the
  old `turnState` are removed. Test 8ad478baf (two `sessionService.test.ts`
  cases: skipped announcement still shown; previous cycle entity carried
  forward). Code 1faf76d6b.
- **Reply basis captured before the await.** Every session-module reply
  passes, as its reconciliation `basis`, the session shown when its request
  left:
  - the 16 command functions use their pre-await `store.session`;
  - `sendCommissarPurgeCommand` uses `before.session`;
  - `applyCommandResult` and `applyTurnAdvanceReply` take it from their
    callers;
  - the direct send and the outbox capture it right before each
    `executeCommand`;
  - `airspaceService`, `arrestCaseDispositionService` and
    `turnInterstitialService` pass their pre-send session.

  Reconciliation then drops a reply whenever another session landed while it
  was in flight, including one that did not advance the snapshot authority
  version. Decisions and return values still read the current session; only
  the local patch is dropped, and the listener brings the committed state.
  `startGame`'s second patch builds on its own first one.
- Test 4435ddba8 (red: a console-lock reply regressed a newer revision from 4
  to 2). Code 93d46755a.

### Session-wide cleanup of pre-0.5.77 K pointers

- New callable `redactLegacyAwayMissionPointers({ sessionId, instanceId })`:
  - same `requireActiveGm` check as the secret-roll read;
  - lists the session's away-mission records in its transaction, skips active
    and malformed ones;
  - for each mission, rewrites only pointers that exactly match the
    pre-0.5.77 projection, using the per-mission helper the secret-roll read
    now shares;
  - returns `{ sessionId, redactedPointers }`; a repeat writes nothing.
- Registered with an admission row and a terminal-freeze exemption.
- `LegacyMissionPointerRedaction` (mounted for GMs beside the facilitator
  mission workspace) runs it once per session and facilitator instance on a
  live console, so no mission's roll has to be opened first.

| Test | Code |
|---|---|
| 2a091743a: resolved and complete missions redacted in one pass, refused for the Mission Leader, another participant, a non-participant member and a stranger with no writes, repeat writes nothing; active K mission and non-K mission untouched | 1804c0550 |
| de9ff67d6: the console asks once per session and instance with the exact payload, never for a player | 6e01b0064 |

### Empty-roster flash on listener reopen

- `subscribeConnectedPlayers` keeps the last server roster per viewer
  entitlement (session, uid, role, fleet group).
- A listener reopened for the same entitlement (each accepted resume reopens
  it, through the generation key) shows that roster until its own server
  snapshot replaces it.
- A denied listener and an entitlement change still clear and forget it.

| Test | Code |
|---|---|
| 185815fe8 (`firestore.test.ts`: reopen keeps the roster; denial clears and is not inherited; another group never sees it) | 51b892853 |

### Lint error in the mission-privacy proof

6a677cd1c: `seedMission` became a `const` arrow function, which clears
`no-inner-declarations`. Tooling only, with no behaviour change.

## Client review finding 2: closed history stops the reconnect timers (BLOCKER)

Before, in `src/App.tsx`, a shown closed session still ran:

- presence heartbeats;
- the 6 s resume retry;
- the 5 s GM reconcile.

An expired member reloading the debrief looped every 6 s: a closed resume,
then a refused heartbeat, then offline, then another resume. A connected
member kept renewing presence on a closed session. A GM who saw the close
live kept the facilitator claim.

Now, while `session.phase === 'closed'`:

- the heartbeat sends nothing;
- GM reconcile sends nothing;
- the retry stops once the server has returned the closed session
  (`sessionSnapshotFreshness === 'server'`);
- a store subscription drops the facilitator claim however the close
  arrives, not only through `applySession`.

| Test | Code |
|---|---|
| 4459c44af, repaired by 6ab7f3b71 (`ResumeHeartbeat.route.test.tsx`: closed session over 60 s resumes once with no heartbeats, for a lapsed and a connected member; a live close drops `gmInstance` and stops heartbeats) | 0a7f4e779 |

- The repair commit gave the closed cases their own session id. The shared
  authority cursor of `s1` held later replies from the file's earlier tests,
  which left the closed resume unaccepted.
- It also answered the facilitator case's resumes with the closed session.
- It was still red without the fix: 7 resumes and 6 heartbeats, and the GM
  claim kept.
- The server-side refusal of `refreshPresence` on a closed session is not
  done; see Follow-ups.

## Client review finding 3: a station entry ends with its console route

- `src/lib/stationEntryGeneration.ts` now owns the entry generation, with
  `cancelStationEntry(roleId)`.
- `ShipConsole`, `ShuttleConsole` and `JointEngineeringConsole` cancel their
  own entry on unmount. They cancel only if it is still the entry for their
  role.
- The retry loop now checks the identity and generation at the top of each
  pass.

| Test | Code |
|---|---|
| 638cef345 (`stationEntry.test.ts`: cancelled entry sends nothing when live state returns; identity change after a stale claim stops retrying) | edfaa75bc |

## Client review finding 4: a queued action's age bound after the return

`queuedCommandWaitEnd` uses the connection-returned moment only while
`now - outageEndedAt <= 15 s`; after that, the age counts to now.

| Test | Code |
|---|---|
| 82e644168 (`outboxExpiry.test.ts`: held 30 s after the heartbeat got through, the action expires) | 187c18413 |

## Client review finding 5: station entry restores only its own refusal

After its own freshness refusal, the entry puts back the earlier notice only
when the notice shown is that refusal's. It no longer erases an outbox-expiry,
rate-limit or reselect notice raised while the claim was in flight.

| Test | Code |
|---|---|
| 6e60abdd1 (`stationEntry.test.ts`) | 57b425941 |

## Client review finding 6: a heartbeat sent before an accepted resume

A heartbeat refusal marks the view offline only if the heartbeat was sent at
or after the latest accepted resume.

| Test | Code |
|---|---|
| cc36db47d (`ResumeHeartbeat.route.test.tsx`: heartbeat sent during a 12 s resume and refused after it, one resume only, still live) | e2bf89f92 |

## L1.4 #242, T2.1 #252, T2.2 #253

Proofs, both with real Chrome members, real callables and emulator row 1:

- `scripts/test-pc10-3-station-loss.emulator.mjs` covers L1.4 and T2.1;
- `scripts/test-pc10-3-role-reassignment.emulator.mjs` covers T2.2.

Shortcuts are as disclosed in each proof header. This is not deployed
gameplay.

## Repeated proof runs

Final head 2bf055945, which contains integration 7735e2026, on row 11. Each
proof was run 10 times in a row, with a watchdog that kills a run hung in
teardown and counts it as a tooling failure (#610).

- **Station loss: 9 of 10 runs passed.**
  - T2.1 heartbeat-first (Wing Commander) case: **10 of 10**, so 0
    heartbeat-first failures.
  - Uncast Scientist case: 10 of 10.
  - Cast Quellon Explorer case: 9 of 10.
  - The one failure, run 9, is in the Quellon case, at "a retried claim or
    the chooser". A resume started as the player reselected, so the
    generation went from 3 to 4. The claim was answered stale. The player saw
    the generic stale-revision notice, and the automatic story-14 retry sent
    no second claim. Evidence is in the scratchpad
    `session2/runs/sl-9/pc10-3-station-loss.json` (`storeLogTail`). This is
    unresolved; see Follow-ups.
  - No teardown hangs in this batch.
- **Role reassignment: 10 of 10.**

Earlier batches, kept for the record:

- **Mixed head**, while findings 2 to 6 were being edited: T2.1 failed in
  every run because of the first story-8 design (fixed, above). Wing
  Commander passed 8 of 10; runs 9 and 10 overlapped live source edits.
- **fad905ead: station loss 7 of 10.**
  - 2 Wing Commander failures, the reload case, fixed by 3b2968abd.
  - 1 Scientist and 1 Quellon reselect timeout.
  - Role reassignment was stopped to merge.
- **3b2968abd: station loss 6 of 8, plus 2 teardown hangs.**
  - 1 Wing Commander failure.
  - 3 Scientist "deliberate reselect is answered" timeouts.
  - 2 Quellon failures that cascaded from a slow facilitator step (queued 17
    s before the return, so expiry was correct).
- **3b2968abd: role reassignment 8 of 8**, plus 2 tooling failures: another
  task's `scripts/test-typography-browser.mjs` held row 1's Vite port 5174.


## Existing tests changed

No test from before this lane was edited, skipped or deleted. One test this
lane added was repaired before its code commit, in its own commit:
6ab7f3b71, finding 2, for the reason given there.

## Assumptions

- #597, fail-closed:
  - only the player's own pointer makes an open seat theirs;
  - a facilitator release of a live member (pointer cleared) is not undone by
    the member's next heartbeat or resume;
  - a GM never reclaims a player seat.
- Story 18: a live server snapshot of the shown session is "the connection
  returned", as much as a callable answer is.
- Story 16: "natural draft" means a player form whose single free-text field
  maps one-to-one to the queued command.
- Reply basis: dropping a reply's local patch while live is safe, because a
  command needs live server authority to send and the listener delivers its
  commit.

## Authority and shared-state changes (for the risk review)

Server:

- `refreshPresence` can now write a seat claim, for the member's own pointer
  seat when it is open, unheld and bound.
- `reconcileReturningSeat` (resume and rejoin) now requires `role === 'player'`
  before it reclaims a seat.
- New callable `redactLegacyAwayMissionPointers`:
  - current GM with a live facilitator instance only;
  - transactional;
  - writes only `lifecyclePublicState` on exact legacy pointers.
- `functions/src/actionAdmission.ts` has a new admission row, and
  `terminalFreezePolicy.test.ts` a new exemption.

Client:

- The outbox age reference now includes the listener's server snapshot.
- Every session-module reply now uses the basis captured before its request.
- `App.tsx` redirect and station-entry guard (`stationReselect.ts`).
- Notice clearing on station activation.
- The roster cache in `subscribeConnectedPlayers`.
- The grievance draft.
- The GM redaction trigger.
- Closed-history timer guards and the GM claim drop (finding 2).
- Station entry cancellation (finding 3).
- The age bound (finding 4).
- The notice restore (finding 5).
- The heartbeat-before-resume filter (finding 6).

Unchanged:

- `firestore.rules` and `security/threat-model.json` (anchors untouched).
- No client write to `seats`, `secrets` or `events`, and no client-set `role`.

## Validation

- Unit suite, `npx vitest run --project unit`: 4369 passed and 8 failed at
  d94972be4, before the last merge. The 8 failures are not from this lane:
  `ShipConsoleNavigation.test.tsx` (3) and `implementationProgress.test.ts`
  (5).
- The `src/lib`, `src/routes` and `App` suites were rerun after each later
  change, with the same 3 navigation failures only.
- Functions project: 305 files, 5836 tests passed.
- Final head 2bf055945:
  - `npm run build`: passed;
  - `node scripts/check-bundle-size.mjs`: passed;
  - `npm run build --prefix functions`: passed;
  - `npm run lint`: 0 errors and 23 warnings, all pre-existing;
  - `npm run test:copy-consistency`: passed;
  - `src/repositoryGuidance.test.ts`: 44 passed;
  - `npm run security:threat-model`: passed;
  - `node --test scripts/deploy-firebase-surfaces.test.mjs`: 25 passed;
  - `node scripts/verify-functions-artifact.mjs functions`: passed;
  - `git diff --check`: clean.
- `npm run test:ticker:browser`: passed at 2bf055945 (24 viewport smokes plus the normal and reduced lifecycle proofs).
- Rendered UI:
  - No layout or style change. The notice, the chooser, the grievance form
    and the GM workspace render as before.
  - The changed behaviour is shown through visible controls in the route
    tests, and in the real-browser proofs at 390x844 phone size (chooser and
    draft screenshots in each run's evidence directory).
  - Not separately inspected at wide desktop or short landscape, because no
    layout changed. That is a gap if a reviewer wants it.
- No `package.json` script was added.


## Follow-ups

- **Station entry stalls when a resume runs at the moment of a deliberate
  reselect.** This blocks a clean 10 of 10 for L1.4 and T2.1.
  - The 3b2968abd batch had three Scientist timeouts at "the deliberate
    reselect is answered": a resume began 22 to 70 ms after the click, and no
    claim followed.
  - The final batch had one Quellon run: a resume began, the claim was
    answered stale, the generic notice showed, and no retry was sent.
  - Not reproduced at the route seam. A scratch test with a resume held
    across the click passed.
  - Suspects: the story-14 retry path under a concurrent resume (a 'retry'
    that never sends again), and the finding 3 identity and generation checks
    in that path.
  - 2bf055945 records the tail of the store log for each case to narrow it
    down.
- **`refreshPresence` on a closed session.** Finding 2 option, not done here
  because the client now sends none. The server could refuse it without
  writing `lastSeenAt` or `activeMemberships`, which would cover older
  clients during a staggered deploy.
- **Queued facilitator text commands with no draft** (census note, rule call,
  Wolf Cult intelligence, Arbour vision). Their forms in `GmConsole` have no
  per-command draft scope. Story 16 covers only the player's grievance.
- **A facilitator release of a stale holder keeps that holder's seat
  pointer.** `releaseSeat` clears the pointer only for a live holder. Under
  the #597 rule, the returning device then reclaims the seat if it is still
  open. An owner may want every facilitator release to clear the pointer.
- **Pre-existing unit failures on the integration tip.** These are not from
  this lane:
  - `src/routes/ShipConsoleNavigation.test.tsx`: 3 tests, multiple "AEGIS
    reached New Eden" elements, red since the station2 and nebula merges;
  - `src/config/implementationProgress.test.ts`: 5 tests, red on the base.
- **Flaky under full-suite load:**
  `src/components/WolfCommanderRangeTargetDialPanel.test.tsx` ("shows only
  the current group ring...") passes alone.
- **Emulator rows** (story 58).
  - `emulators:configure -- auto` does not prune rows whose worktree was
    removed. Only an unrelated registry write, such as `coordination:begin`,
    does.
  - Row 1's Vite port 5174 is also used by `scripts/test-typography-browser.mjs`
    outside the row registry, which cost two role-reassignment runs.
- **Deploy consumer map** (orchestrator):
  - new callable `redactLegacyAwayMissionPointers`;
  - changed `refreshPresence`, `resumeSession` and `joinSession` (seat rule).
