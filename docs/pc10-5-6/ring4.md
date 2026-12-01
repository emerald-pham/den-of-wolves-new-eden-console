# PC10.5 + PC10.6 lane `ring4` evidence

Lane branch `lane/ring4-20261201`, cut from `integration/pc10-5-6-20261201` at
`1ed68da12`. Integration tip `b07e26d09` (nebula6) was merged at `4230fcc56`.
Tickets: #602 and #603, the two follow-ups from `ring3.md`.

Seams tested: the candidate callable adapter (`createCandidateCallables` with the
in-memory transaction fake), the GM security-team location callable
(`createBoardingSecurityTeamCallable` with its fixture), the Wolf boarding
callables in `index.ts` through their existing Firestore double, and the V1
native runner.

Functions tests run from the repository root with `--project functions`.

## #602 An open candidate panel shows another crew member's contribution without a Refresh

**Cause:** the candidate panel reads its workspace again when the session
header's `updatedAt` changes. `executeCandidateAction` wrote the session
document only when the action changed a session field (materials, fuel, the
consumed shuttle, a ship outcome). A research contribution changes only
`serverState/candidates`, so the header stayed the same. Another member's open
panel kept the older revision, and their next choice was refused with
"Candidate revision changed".

**Built:** every committed candidate action now writes the session header's
`updatedAt` in the same transaction (`functions/src/candidatePathsCallable.ts`).
Members get the new header through their usual 5 s header read, and the panel
reads its own group's workspace again. The write adds only the timestamp: no
candidate content goes on the header. A player in another group re-reads only
its own group's workspace, and the existing "keeps the Ring result out of
another fleet group's workspace" case still passes. An exact retry replays the
stored receipt and writes nothing.

**Commits:** `7ebc3d558` (RED), `28b5cc147`. Runner: `4339a9926`.

**RED observed:** "moves only the session header timestamp when a research
contribution commits": `updatedAt` stayed `before-research`, expected
`server-time`. The session document is otherwise unchanged. The replay guard
case ("leaves the session header alone when an exact retry replays") passed
before and after.

**Runner change:** `scripts/test-pc10-6-ring-v1.emulator.mjs` no longer has a
Refresh fallback. `awaitCurrentRevision` waits up to 45 s for the open panel to
show the server's current revision and fails the run if it does not. It now
checks three points: the Engineer's open panel at the materials revision (1),
the same open panel after the Scientist's research (2), and the Scientist's
panel after the Engineer's shuttle (3). Each is recorded with its wait in
`panelShownCurrentRevisionWithoutRefresh`. `panelRefreshedForRevision` no longer
exists.

**Native V1 runs (no reload, no Refresh):**

- Run 1 (`ring4-v1-run1`), clean commit `4339a9926` (includes the fix, before the
  #603 change and the merge), session `4FanISDboN6L2cWUNN8O`: passed in 55 s.
  `panelShownCurrentRevisionWithoutRefresh`: Engineer revision 1 after 4.3 s,
  Engineer revision 2 after 1.8 s (the research contribution), Scientist
  revision 3 after 3.8 s. Both panels appeared without a reload. The ending was
  debrief/success/candidate-complete with path ring-repair, ring-passage,
  sabotage-ring, and the survivor ledger matched `ring3.md` (30,000 final,
  92,500 lost, four ships left behind). No page errors, no heartbeat failures.
  One callable was refused: `readFleetGroupNavigation` after the ending
  ("Gameplay actions are unavailable during endgame evaluation"), as in ring3.
- **Accepted run 2** (`ring4-v1-run2`), clean commit `3d7cfff48` (after the #603
  change and the merge of `b07e26d09`), session `GBVtxwuR3iTBEYavcHY8`: passed
  in 51 s. Engineer revision 1 after 3.8 s, Engineer revision 2 after 4.8 s
  (the research contribution), Scientist revision 3 after 2.8 s. No reload, no
  Refresh, the same ending and survivor ledger as run 1. No page errors, no
  refused callables and no heartbeat failures.

**Cohort (each run):** emulator row 3 (Auth, Functions and Firestore emulators
with a real Vite app); two Playwright Chromium contexts in one headless browser
(Shepherd Scientist, Shepherd Engineer) joined through the ordinary landing
page; one authenticated HTTP GM; seven HTTP crew of the 9-player printed roster.
Prepared inputs are unchanged from `ring2.md`. Evidence JSON and screenshots are
in the session scratchpad, `ring4-v1-run{1,2}/`.

**Limits:** local emulator runs, not deployed. The panel catches up on the
member's next header read, so it can take up to about 5 s; a member who chooses
within that window is still refused with "Candidate revision changed" and
their panel then shows the current revision. The GM acted over HTTP.

## #603 No server path expects a dock for a shuttle the Ring consumed

**Checked list.** Every caller of `shuttleDockingsMatchRoleOwnedCraft`, and every
other server path that expects each enabled shuttle to have a dock, transit or
retained custody, checked against a session where the Ring repair consumed a
shuttle (no docking row, earlier visits kept, a `candidateCraftReservations`
record):

| Path | Can it run after a Ring repair? | Result |
| --- | --- | --- |
| `confirmSetup` (two checks, `index.ts`) | No: `requireCastingWindow` needs lobby/casting and an unlocked configuration | Unreachable |
| `startGame` manifest lock (`index.ts`) | No: setup readiness needs casting, or lobby with a confirmed setup | Unreachable |
| `setUnionCraftStartingHost` (`unionCraftSetupCallable.ts`) | No: casting window and `currentTurn` 0 | Unreachable |
| Airspace closure parking and its task handler | Yes | Handled by #591 |
| Wolf-attack declaration parking (`requireWolfAttackParking`) | Yes | Handled by #591 |
| Team-boundary shuttle check (`requireShuttlesDockedAtTeamBoundary`) | Yes | Handled by #591 |
| **Wolf boarding support (`deriveWolfBoardingSupportCraft`, via `wolfBoardingCurrentAuthority`)** | Yes | **Defect, fixed here** |
| **GM security-team locations (`boardingSecurityTeamAuthority`, `getBoardingSecurityTeamLocations`)** | Yes | **Defect, fixed here** |
| Paths using `shuttleDockingsMatchActiveRoleOwnedSubset` (control and cargo transfer, recharge, the repair and recycle actions, departure, transit, retarget, arrival, evacuation, scout taxi, scout receiving ship, maintenance bays, fleet navigation read, destruction custody, away-mission card deal) | Yes | Checks only the docked rows; a consumed shuttle has none. Its own actions are refused by #582 |
| `craftStartingManifestForSetup` in `missionCraftCommitment.ts` | Yes | Used only to find fighter wings; an undocked shuttle adds nothing |
| Projections (`publicShuttleDockings`, `publicShuttleVisitLog`, `memberSession`) | Yes | Filter rows; expect nothing |

**Defects (reproduced):** the Ring commit removes the consumed shuttle's dock
and keeps its visits, so its last visit is still `docked`. Both boarding paths
then read "no dock, not retained, last visit docked" as an impossible location:

- Wolf boarding (`getWolfBoardingSpecialChoice` and every boarding callable
  through `wolfBoardingCurrentAuthority`) refused with "Current boarding support
  location does not match its visit history." Every Engineering Shuttle is a
  boarding-support craft, so any boarding after a Ring repair failed.
- The GM's security-team location read refused with "Security-team location
  authority is incomplete or malformed." It also accepted a consumed shuttle
  that still had a dock.

**Built:** both read the consumed set with `parseCandidateCraftReservations`; a
malformed record fails closed. A consumed shuttle needs its earlier visits and
no dock (a dock or retained custody for it fails closed). It is skipped in the
location check, is never a boarding-support craft, and is not listed in the GM
read's shuttle locations or its `shuttleCount`. Its stored cargo stays in its
own ledger, as before.

**Commits:** `a92f00acc` (RED), `39c6790bb`.

**RED observed:** the boarding case rejected with "Current boarding support
location does not match its visit history." The security-team read rejected
with "Security-team location authority is incomplete or malformed.", and its
fail-closed case resolved `ready` for a consumed shuttle that still had a dock.

**Tests added:** `wolfBoardingCallable.test.ts` (#603: boarding stays open with
Black Sheep consumed; a docked consumed shuttle is refused);
`boardingSecurityTeamCallable.test.ts` (#603: the remaining locations are read
and Philia is not listed; a docked consumed shuttle or a malformed record is
refused). No existing test changed.

**Limits:** callable doubles only. No native run reached a Wolf boarding after a
Ring repair.

## Checks run at the end

On the merged head (`4230fcc56` code, `3d7cfff48` with this file):

- `npx vitest run --project functions`: 305 files, 5811 pass.
- `npx vitest run --project unit` on the two `CandidatePreparationPanel` suites
  (re-read on a header change, read retry): 24 pass. No client code changed.
- `npm run lint` (0 errors, 23 existing warnings); `npm run build`;
  `npm run build --prefix functions`; `npm run typecheck:functions-tests`;
  `git diff --check origin/integration/pc10-5-6-20261201`.
- The V1 native runner, runs 1 and 2 above.
- Not run: `npm run test:ticker:browser` (no app chrome, joined route, session
  projection shape or global style changed; the server writes an existing
  header field more often) and `npm run test:copy-consistency` (no copy changed).

## Assumptions

- **A1 (#603):** the GM's security-team read leaves the consumed shuttle out of
  its shuttle list, rather than listing it as undocked. A consumed shuttle is
  out of play, and "undocked" would suggest it could return. Fail-closed reading.
- **A2 (#602):** the GM's N/O edition choice also moves the candidate revision
  without writing the session header. It is not a crew contribution, so it is
  outside #602 and listed as a follow-up.
