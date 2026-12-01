# PC10.7 + PC10.8 lane `b2clientfix`: batch-2 client risk review findings 1-4

Lane branch `lane/b2clientfix-20261201`; worktree `../dow-worktrees/lane-b2clientfix`;
emulator row 8. Base: integration `676d654e8` (includes the reviewed
`99a1df047` and the emulator port-isolation fix #622), later merged with
integration `e9af5d791` (581033db2, no conflict; it touches none of this
lane's files). This lane repairs the
four findings of the independent client review of batch 2 (reviewed at
`99a1df047`); it is not the reviewer.

Every functional change has a failing test committed before its code, in a
separate commit, and red was observed for each before its fix. Finding 4 is a
test gap: its test pins existing behaviour and was shown to fail under a
temporary mutation that was not committed.

## Finding 1: chooser links to other screens work while a station-loss notice is up

**Defect.** sessfix #618 item 5 made only station links count as a deliberate
choice (`src/lib/stationReselect.ts`), but the App guard still sent every path
other than `/console` back to the chooser unless a deliberate choice was
pending. So "Open private brief", "GM join", "Open the escape screen" and
"GM Console" bounced back to the chooser with no feedback.

**Fix.** `stationReselect` exports `isStationPath`, the same station-route
test the deliberate-choice mark already used (`/ships/`, `/shuttles/`,
`/union/`, `/replacement/`, `/press`). The App guard returns early for any
other path, so only an abandoned station route is sent back to the chooser.
#618 item 5's protection is unchanged: a Brief (or Roles, GM, Escape) click
marks no choice, so an abandoned console route reached afterwards is still
sent back and claims nothing.

| Test | Code |
|---|---|
| ebde2764d (`src/routes/StationLossChooserLinks.route.test.tsx`, full `App` on the station-loss fixture): each of the four links, activated with the keyboard (focus, Enter) while the notice is up, opens its screen (`#/brief`, `#/roles`, `#/escape`, `#/gm`) with no station claim. Red on the base: all four bounced to the chooser. A fifth case pins #618 item 5 at the route seam: after the Brief link, the address bar reopening `#/shuttles/endeavour` is sent back to `#/console` with the notice still up and no station claim. | de445ba8c |

The fifth case was red on the base only because the Brief link itself
bounced; it was also shown to fail on the fixed code under a temporary
mutation that let every chooser link mark a deliberate choice (the abandoned
route then stayed open). sessfix's unit test for item 5
(`src/lib/stationReselect.test.ts`) passes unchanged.

## Finding 2: a stale claim's put-back belongs to the same session and member

**Defect.** In `selectConsoleRoleAttempt`, a seat claim answered stale while
the authority checkpoint was no longer current put back the notice the claim
replaced (#615). `!authorityCheckpointIsCurrent(checkpoint)` is also true when
the session or member changed, so a reselect in flight in session A whose
claim came back stale after the player joined session B restored A's
station-loss notice inside B, where it also counted as a deliberate choice.

**Fix.** In the stale branch, when the shown session id or member uid differs
from the checkpoint's, return `'done'` without putting the notice back,
matching `selectConsoleRole`'s `sameIdentity()` check.

| Test | Code |
|---|---|
| 4fe79ee61 (`src/routes/StationEntryStrictMode.route.test.tsx`, StrictMode router): a deliberate reselect in A, its claim in flight while the player joins B, the claim answered stale. Red on the base: B showed A's `station-selection-required` notice. | 7e7a236d8 |

## Finding 3: leaving a console route cancels only that route's own entry

**Defect.** `useConsoleStationEntry`'s deferred unmount cancel targeted the
role, so moving between the two Press routes (`/press` and
`/shuttles/snn-press-shuttle`, two console instances for the same role in one
commit) let the unmounted console cancel the entry the newly mounted one had
just started.

**Fix.** The deferred cancel runs only while the route's own entry is still
the current one: `if (entry.current && stationEntryIsCurrent(entry.current.generation))`.

| Test | Code |
|---|---|
| ee2dbaef5 (same file): seated as the Press Officer with live state away, navigate from `/press` to `/shuttles/snn-press-shuttle` in one commit, let the deferred cancel run, then live state returns. Red on the base: no claim and the station never opened. Green: one claim and the station opens. | a911c332d |

## Finding 4: route-level test for a real unmount's deferred cancel

| Test | Code |
|---|---|
| ae1617589 (same file, ship, shuttle and union routes): render the console route with `cache` freshness, unmount, let the deferred cancel run, flip to `server`; no `refreshPresence` station claim is sent and no console is active. Passes on the current code; with the deferred cancel removed (temporary mutation, not committed) all three fail with one claim each. | none (test gap) |

## README

d1940b316 updates "Session lifecycle": leaving a console ends only its own
entry; under a station-loss notice only station routes are sent back to the
chooser and non-station screens open; the stale put-back is for the same
session and member.

## Validation

Before the second merge, on lane head `b3f8054e3`:

- `npm run lint`: 0 errors, 23 warnings (all pre-existing).
- `npm run build`: first run failed on a test-only type error (the new
  chooser-links test's GM instance lacked `claimedAt`); repaired in the
  test-only commit b3f8054e3, then `npm run build` passed.
- `npx vitest run --project unit src/lib src/routes src/App.test.tsx
  src/repositoryGuidance.test.ts`: 159 files, 2,131 tests passed.
- `git diff --check`: clean.
- `npm run test:pc10-3:station-loss` (L1.4 #242, T2.1 #252), emulator row 8,
  real Chrome members under the Vite dev server (StrictMode), each run gated
  on a 1-minute load below 80: **3 of 3 passed** (Shepherd Scientist, Wing
  Commander heartbeat-first and cast Quellon Explorer cases each time; no
  browser errors, no heartbeat failures). Runs took 118-127 s; load 17-29 at
  every start and end. The proof's `worktreeClean` reads false only because
  this evidence file was still uncommitted.
- `npm run test:ticker:browser` (App routing changed): **passed** (every
  smoke case at 390x844, 844x390 and 1440x900, normal and reduced motion, and
  both lifecycle proofs including Stand Down twice); 769 s, load 29 at start
  and 16 at end.

Rendered check: the proof's chooser screenshot at 390x844 shows the
station-loss notice over the chooser as before; nothing was restyled. The
four non-station screens each keep their visible "Back to stations" return
link. No separate wide or landscape inspection: no layout, style or copy
changed, and the ticker gate covered all three sizes after the routing
change.

After merging integration `e9af5d791`, on head `16417f639` (merge plus this
file; worktree clean in every proof run):

- `npm run lint`: 0 errors, 23 warnings (pre-existing); `npm run build`:
  passed; the same focused unit run: 2,133 tests passed; `git diff --check`:
  clean.
- `npm run test:pc10-3:station-loss`, row 8, load-gated: **3 of 3 passed**,
  all three cases each run, no browser errors or heartbeat failures; runs
  took 103-115 s, load 9-26 at every start and end.
- `npm run test:ticker:browser` was not rerun after this merge: the merge
  touched none of this lane's files, and the pass above already covers this
  lane's routing change.

Evidence class: local emulator with real browsers under the dev server, not
deployed gameplay. Evidence JSON and screenshots are in the session
scratchpad (`b2clientfix/station-loss-N`, `b2clientfix/postmerge-station-loss-N`).

## Existing tests changed

None edited, skipped or deleted. New tests were added in a new file
(`StationLossChooserLinks.route.test.tsx`) and as new cases appended to
`StationEntryStrictMode.route.test.tsx`; the existing cases there are
unchanged.

## Assumptions

- Finding 1: the guard's station-route set is the deliberate-choice mark's
  set, including the ship station overview (`/ships/:id/roles`), so the two
  can never disagree. `/` is not a station route: it redirects to the last
  route, and a station last route is then sent back as before.
- Finding 2: a stale reply for a session or member no longer shown ends that
  entry (`'done'`). The loop's own `sameIdentity()` check would also stop a
  `'retry'`; returning `'done'` makes the stop explicit.

## Authority and shared-state changes (for the risk review)

Client only: the App station-loss route guard (finding 1), the stale-claim
put-back in `selectConsoleRoleAttempt` (finding 2), the console route's
deferred unmount cancel (finding 3). No callable, Firestore rule, threat-model
anchor, deploy manifest or `package.json` change; no client write to `seats`,
`secrets` or `events`; no client-set `role`.

## Follow-ups

- **A stale seat-claim reply records its generic stale notice in whichever
  session is shown.** `sendOrQueue`'s stale branch calls
  `recordStaleAuthorityReply()` before any identity check, so (by code
  reading, not observed) in finding 2's scenario session B still shows A's
  "stale" notice (no longer A's
  station-loss notice). Low likelihood, wording only, no authority. Does not
  block.
