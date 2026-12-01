# PC10.5/PC10.6 lane `debrief` — E1 and E2 evidence

Branch `lane/debrief-20261201`, worktree `dow-worktrees/lane-debrief`, based on
`integration/pc10-5-6-20261201`. GitHub issues #235–#238 remain the authority for
each child's definition; this file records the evidence. Evidence is local
(native callable/domain tests with in-memory Firestore fakes, rules emulator,
one Auth+Firestore+Functions emulator run through the app's own client stack,
unit/UI tests and a headless rendered check). No CI, deployment or live gameplay
is claimed.

Source of the imported family: the preserved candidate
`aa9dca780bcc6a4482347143ca855181749c36c4` (`functions/src/sessionDebrief.ts`,
`sessionDebriefCallable.ts`, the closed resume branch of d9664a41 and the
`EndgameDialog` debrief summary). Only that family was imported, adapted to main's
helpers (`isLiveGmInstance`, `requireSignedInUid`, admission rows), with these
deliberate differences: no `fullGameDemo`, no GM-only `getSessionDebrief`
callable (a live GM already reads the facilitator record under its own rules),
a `success-review` source for a candidate success another lane commits to
`success`, and server-only debrief projection (see the bundle note under E1.1).

## Contract for consumers (Ring, Station, Nebula, F1/F3)

This is the closure and closed-read contract later work should rely on.

- **One terminal commit.** `commitTerminal(tx, sessionRef, session, input)` in
  `functions/src/sessionDebrief.ts` is the only writer of `phase: 'debrief'` and
  the immutable `debriefSnapshot` (version 1). Sources:
  - `candidate` — from `active`, with a server `outcome`
    (`candidate-complete` success, or the O-candidate `total-fleet-loss` failure
    with a consistent survivor ledger) **and** an explanation
    `candidate: { code, groups: [{ groupId, requirements[{id,status}],
    rolls[{id,face?,result,audience}], losses[{shipId,reason,audience}],
    humanCalls[{id,cycle,audience}], path?[{action,result,shipId?,fuelSpent?,
    capacity?,audience}] }] }`. Every roll, loss, call and path step carries
    `audience: 'members' | 'gm'`. Unknown fields (e.g. GM notes) are refused
    before any write. Patch allowlist: `candidateVesselOutcomes`.
  - `final-cycle` — called by `advanceTurn` at the configured last cycle.
  - `failure-review` / `success-review` — entered by the `beginSessionDebrief`
    callable from `failure` or from `success` with a valid `candidate-complete`
    `gameOutcome`.
  An identical replay returns `{ committed: false }` with the original snapshot;
  any different terminal result throws (`Conflicting immutable session debrief`).
  The deployed `executeCandidateAction` (Ring N / Nebula O candidate paths,
  ported by the Ring lane) is now wired to `commitTerminal` and the server
  survivor ledger, so the settling action freezes the explained debrief in its
  own transaction. Station P's own Reactor callable writes `phase: 'success'` +
  `gameOutcome` without an explanation; it reaches debrief through
  `beginSessionDebrief` as a result-only `success-review` (follow-up below).
- **Callables** (live GM instance required before any receipt replay; request
  body exactly `{ sessionId, instanceId, requestId }`; actor-bound receipts in
  `sessions/{id}/debriefActions/{requestId}`, client-denied by rules):
  - `beginSessionDebrief` → `{ phase: 'debrief', committed, cycle, result }`.
  - `closeSession` → `{ phase: 'closed', committed, cycle, result }`; only a
    `debrief` with a valid snapshot closes; `closed` has no outgoing lifecycle
    edge, so nothing reopens play.
- **Closed read.** `resumeSession` on a closed session returns a read-only
  reply for the original, never-kicked `player`/`gm` record (connected or not):
  `player.seatId/activeConsoleRoleId: null`, no presence, seat, station or
  membership write. `getCurrentMemberSession` returns the closed-history view
  `{ id, name, joinCode: '', phase: 'closed', currentTurn, turnLimit?,
  playerCount?, createdAt?, updatedAt?, gameOutcome?, debriefSnapshot? }` — no
  operational state. Members get their own group's member-audience entries for
  their own vessels with group ids and audience markers removed; the original GM
  gets the full facilitator audit with audience markers (`(GM only)` in the UI).
  Live (not closed) reads still require connected membership.
- **Client.** `GameSession.debriefSnapshot` is passed through by `sessionFrom`
  and validated by `parseSessionDebrief` (`src/lib/sessionDebriefParser.ts`)
  in `EndgameDialog` before display, on every path including raw resume replies.
  The app starts no live listeners for a closed session and drops any stored GM
  claim on a closed resume.

## E1.1 #235

**Built.** Immutable debrief snapshot with candidate explanation (path,
met/unmet requirements, server rolls, losses, recorded GM calls) and audience
projection; server reader attaches the member's projection; endgame dialog
renders the explanation (and the survivor ledger) with GM-only markers.

**Commits.** RED decfa1b6d → GREEN d91830607 (domain/reader); RED 4c3d0ea71 →
GREEN 7b4bbd53f (client/dialog); RED d955fbe03 → GREEN 2825b58be (server-only
attach + dialog validation; also fixes a real gap where a raw resume reply could
display an unvalidated debrief); RED a1d28160a → GREEN 3e27158cb
(removed a fail-open path that treated unmarked stored entries as member-audience).

**Focused checks.** `functions/src/sessionDebrief.test.ts`,
`memberSession.test.ts`, `memberSessionCallable.test.ts`,
`src/lib/firestore.test.ts`, `src/components/EndgameDialog.debrief.test.tsx` —
all pass.

**Producer wiring.** After merging the Ring lane, `executeCandidateAction` in
`functions/src/index.ts` passes `commitTerminal` and `survivorOutcomeForSession`
(RED 50eeee201 → GREEN b05a3880b). A
`candidatePathsCallable.test.ts` case runs the real Ring settlement through the
real `commitTerminal`: phase `debrief`, sanitized `gameOutcome`, member
projection shows `N-requirements`, the left-behind loss and the recorded
far-side sabotage call; the foreign group sees no group.

**Proof limits.** The explanation is proven at the domain, producer-contract,
reader and UI seams; no played Ring/Nebula ending reached debrief on the
emulator in this lane (V1/V2 own that). Station's ending has no explanation. Accepted Ring explanation and Pursuit debrief observations on the
preserved candidate are retained there, not re-run here.

**Bundle note.** Projecting the debrief inside the shared `memberSession.ts`
pulled the server parser into the client `session-runtime` chunk (526,593 B
against the 512,000 B limit; integration tip was 509,167 B). The projection now
runs only in the server reader and the dialog validates; final chunk 509,992 B,
`check-bundle-size` passes. Headroom on integration is about 2 KB.

## E1.2 #236

**Built.** `beginSessionDebrief` callable (live GM, actor-bound receipts,
competing requests commit one snapshot, exact retries replay); final-cycle
`advanceTurn` commits through `commitTerminal`; a committed candidate success
(`phase: 'success'`) can also be frozen (`success-review`); dialog freeze control
for a live GM and a "Next actor" line for everyone else.

**Commits.** RED b4d514ca6 (+ test fix 7b2715f56) → GREEN f8e73fb69;
RED 8bacea5a7 → GREEN 6a2054607 (success entry).

**Focused checks.** `functions/src/sessionDebriefCallable.test.ts` (race of two
live GMs → one `committed: true`, one `false`, two receipts; contended
transaction retry; unsigned/malformed/non-GM/stale/borrowed denial; malformed
outcome refused), `maintenanceCallable.test.ts` (final cycle writes the
`final-cycle` snapshot), `terminalFreezePolicy.test.ts`, `actionAdmission.test.ts`,
`actorAdoption.test.ts`, dialog tests. Emulator: the L2.4 run's real final
`advanceTurn` now produces the frozen `final-cycle` snapshot read in the E2 case.

**Proof limits.** Competition is proven with a serialized in-memory transaction
fake (Firestore's serializable outcome) plus a forced callback retry, not with
two real browser GMs racing on the emulator.

## E2.1 #237

**Built.** `closeSession` callable and `closeSessionInTransaction`; closing
requires a validated frozen debrief, is idempotent, preserves the snapshot byte
for byte, and nothing can begin or re-commit afterwards. Dialog close control for
a live GM in debrief and closed copy afterwards.

**Commits.** RED 6ff6924fe → GREEN 78575dd40.

**Focused checks.** `sessionDebrief.test.ts` closure block,
`sessionDebriefCallable.test.ts` close block (two-GM race, replay, early close,
non-GM/borrowed denial, begin receipt not replayable as close, late begin
refused), `tests/rules/sessionClosure.rules.test.ts` (no client — GM included —
writes `phase`, `debriefSnapshot` or `debriefActions`; receipts unreadable;
session root GM-only) — `npm run test:rules` 180/180 on the rules row.
Emulator (row with Functions port 5121): member `closeSession` →
`PERMISSION_DENIED`; GM close commits once; exact retry returns the identical
reply; stored snapshot unchanged.

## E2.2 #238

**Built.** Closed-history `getCurrentMemberSession` and read-only closed
`resumeSession` branch; original GM keeps the facilitator audit; client keeps
the closed history without listeners or a GM claim.

**Commits.** RED fb03b724b (+ typing 640086ef7) → GREEN aaf093fe3.

**Focused checks.** `memberSessionCallable.test.ts` (disconnected original
member reads only own group; stranger, kicked and non-player roles denied; live
sessions still require connection; GM audit), `sessionResumeCallable.test.ts`
(no update/set/delete besides the rate-limit marker; kicked/unknown refused),
`src/lib/sessionService.closedHistory.test.ts`, `src/App.deferredLoading.test.tsx`
(closed session renders the retained debrief and starts no listener).
Emulator `tests/reconnect/debriefProjectionReconnect.emulator.test.ts` via
`node scripts/test-pc10-3-projection-reconnect.emulator.mjs`: 2/2 pass — the
returning member's real client reload gets `phase: 'closed'`, blank join code,
the frozen snapshot and none of `shipResources`, `shuttleControl`,
`shuttleDockings`, `turnPhase`, `activeRoleIds`; `requestScout`,
`setDebriefMode` and `beginSessionDebrief` stay refused.

**Changed existing test.** The emulator case "rejects resuming a closed session
(closed-history reads are E2, not on main)" asserted the pre-E2 behaviour its
own name assigned to this ticket; it was replaced (test-only commit fb03b724b)
by the E2 close-and-reload proof above.

**Proof limits.** The closed read is proven for a final-cycle debrief; a
candidate-explained closed read is proven only at the reader seam.

## Shared checks

`npm test` (unit + functions), `npm run lint` (0 errors; no new warnings in
touched files), `npm run build`, `npm run build --prefix functions`,
`node scripts/verify-functions-artifact.mjs functions`,
`node scripts/check-bundle-size.mjs`, `npm run security:threat-model` (passes,
no anchors changed), `npm run test:copy-consistency`,
`npm run test:font-consistency`, `npm run test:ticker:browser`,
`npm run test:typography:browser`, `git diff --check`. Final results are in the
lane report. `npm run coordination:docs` reports changelog/ledger count
mismatches introduced by the integration tracker refresh (8cc5bc060), not by this
lane.

Rendered inspection: Claude in Chrome was not connected, so a headless Chromium
script (scratch only, not committed) rendered the dialog against the Vite dev
server at 320×740, 844×390 and 1440×900 with reduced motion, for a live GM in
debrief and a member after closure: no horizontal overflow, no clipped text,
console mono throughout, the debrief body scrolls inside the dialog, Escape
returns focus to "Review endgame evaluation". Smallest text is the existing
10.4 px overline/label size. The render fixture injected store state, so it is
layout evidence only.

## Assumptions (fail-closed choices)

1. The original GM (server-set `role: 'gm'`, not kicked) keeps the full
   facilitator audit after closure; members never see group ids, other groups,
   other groups' vessels or GM-audience entries.
2. A stale or expired GM instance cannot read back even its own receipt (the
   live-instance check precedes replay).
3. A closed session cannot be rejoined by code and grants no seat, station,
   presence or membership; only reads remain.
4. `success-review` freezes a committed candidate success without inventing an
   explanation; a full explanation needs the producer to use the `candidate`
   source.
5. Closing does not disconnect players or clear active memberships; presence
   expiry releases them as before.

## Follow-ups (not filed)

- Station P activation (`ancientStationReactorCallable`) should commit through
  `commitTerminal({ source: 'candidate', … })` with its liberation/Reactor
  explanation; today it yields a result-only `success-review` debrief. Does not
  block this lane's seams.
- The Deep Nebula long-jump path (`attemptNebulaJump`) settles the fleet to
  `success`/`failure` outside `executeCandidateAction`; it reaches debrief as a
  result-only `success-review`/`failure-review`. Committing its per-ship rolls
  through `commitTerminal({ source: 'candidate' })` would give the explanation.
- `session-runtime` chunk headroom is about 2 KB under the 512,000 B limit;
  parallel lanes adding client code will likely exceed it.
- `npm run coordination:docs` changelog/ledger mismatch from the integration
  tracker refresh.
