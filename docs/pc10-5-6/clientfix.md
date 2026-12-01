# Lane clientfix: client risk review findings 1, 7 and 8

Repairs from the independent client risk review of the PC10.5+PC10.6
integration branch (reviewed at `b07e26d09`). The lane started from integration
tip `7050de259`, which already holds ring4 (#602) and its candidate panel
refresh. Lane session2 owns findings 2 to 6. This lane touched
`src/lib/sessionService.ts` only for the `applySession` parse line and its
import.

## Finding 1: a refused candidate action locked the player out of Ring choices

- Defect: `executeCandidateAttempt` saved the attempt in local storage before
  sending and removed it only after a verified success. Any refusal left the
  attempt saved, so `createCandidateAttempt` refused every new choice. The
  panel then offered only "Retry original candidate request". A stale-revision
  refusal stores no server receipt, so that retry failed every time, and the
  lock survived reloads.
- Built:
  - Service: when the transport throws a definitive refusal
    (`causeOutcomeUnknown` is false), the saved attempt is removed. An unknown
    outcome (network loss, deadline, unavailable) still keeps it for an exact
    retry. A reply that fails verification, or an actor whose context changed
    after the reply, also keeps it, as before. Saving the recovery copy is
    wrapped in try/catch, so a browser that refuses storage still sends the
    choice (no reload copy for that attempt).
  - Panel: on a definitive refusal the panel clears `pending` and re-reads the
    workspace, so the choices come back at the current revision. On an unknown
    outcome it keeps the retry. If a refusal arrives while the service kept the
    saved copy, the re-read restores `pending` from storage.
- Commits: `52c828cbd` (service tests, red), `3d5a77db9` (service fix),
  `9b7c10ca0` (panel test, red), `ebc59e7e0` (panel fix).
- Red observed:
  - `src/lib/candidateService.test.ts`, three new tests. After a
    `failed-precondition` "Candidate revision changed" or a `permission-denied`
    refusal, the attempt was still recovered. A `QuotaExceededError` from
    `setItem` rejected the send.
  - `src/components/CandidatePreparationPanel.refusal.test.tsx`. This uses the
    real candidate service with the Functions SDK mocked at the boundary. After
    a refused "Cross Ring" choice, "Retry original candidate request" was still
    offered.
- Passing: both files, and all five `CandidatePreparationPanel*` files (29
  tests). The existing unknown-outcome recovery tests still pass unchanged.
- Limits: no emulator or deployed run. The refusal copy shown is the shared
  normalised refusal text ("The command could not be completed. Refresh the
  live state and try again."), not the server's message. That is existing
  `caughtErrorMessage` behaviour and was not changed.
- Assumption: a retry of a request that actually committed, which the server
  then refuses for a stale revision before it reads its receipt, now clears the
  saved copy. Nothing commits twice, because a new choice uses a fresh request
  ID and the current revision. The player loses only the "ORIGINAL RESULT"
  replay line.

## Finding 7: Roles gave an escaping player no route back to the escape step

- Defect: an escaping player may read Roles (`/console`, #588), but nothing
  there pointed back to "Flee destroyed ship" or "Leave the lost ship's
  consoles".
- Built: for a player with `escapeState`, Roles (`FleetRoster`) shows a framed
  "Your ship" region. It reuses the existing `role-brief-link` callout pattern
  and adds no new CSS. The region names the ship ("SHEPHERD destroyed" or
  "SHEPHERD lost in the Deep Nebula") and the next step: flee, leave the lost
  ship's consoles, or "Awaiting facilitator reassignment." once recorded. Its
  "Open the escape screen" link goes to `/escape`. The server still enforces
  authority; this is navigation only.
- Commits: `1bd171c98` (route test, red), `dac6e48a3` (fix).
- Red observed: `src/App.test.tsx`, "points an escaping player on Roles back
  to the step that leaves the destroyed ship". It found no "Your ship" region.
- Passing: that test opens `#/console`, focuses the link, presses Enter and
  reaches the escape screen at `#/escape`. All 117 `App.test.tsx` tests pass.
  `npm run test:copy-consistency` passes.
- Rendered inspection: a throwaway Playwright script, since removed, ran
  against the built app with offline seeded state. It used Playwright because
  seeding a joined player offline needs network blocking; doing that in the
  owner's Chrome would point a fake session at live Firebase. The script
  covered the destroyed and Nebula-lost variants.
  - Sizes: 320x844, 1440x900 and 844x390, with reduced and normal motion.
    There was no horizontal scroll at default text.
  - Text: the heading is 16 px cyan, the body 10.88 px muted, and the link
    11.52 px, 44 px tall. All use the CIC mono stack, like the existing
    private-brief callout.
  - Keyboard: the link is the third Tab stop. Enter goes to `#/escape`, and
    browser Back returns to `#/console`. No page errors.
  - At 320 px with 200% text, the notice wraps inside its frame. The Roles page
    itself scrolls 80 px sideways from the existing search input and fleet
    cards, not from the notice (see follow-ups).
  - Screenshots are in the session scratchpad `clientfix-render/`.

## Finding 8: an unknown closure reason could throw while rendering

- Defect: `shipActionClosureStatus` and `shipActionClosureDropOffStatus` looked
  up a fixed table, so a reason that a newer server added first threw. Resume
  replies also put `shipActionClosures` into the store unparsed; only the
  session listener parsed them.
- Built:
  - Both lookups are now total. An unknown reason reads "<ship> left play in
    Cycle N // Its fleet actions are closed." or "... // It takes no mission
    drop-off."
  - `applySession` parses `reply.session.shipActionClosures` with
    `parseShipActionClosures`, the parser the listener already uses. This is
    one line plus its import in `src/lib/sessionService.ts`.
- Commits: `a26dcb3f4` (status test, red), `c7446f8d7` (fallback),
  `ba93f4b18` (resume test, red), `c2035aeac` (parse).
- Red observed:
  - `src/lib/shipActionClosureStatus.test.ts`: "CREW_STATUS[closure.reason] is
    not a function".
  - `src/lib/sessionService.resumeClosures.test.ts`: the store kept the unknown
    `shepherd` closure from a resume reply.
- Passing: both files, plus `sessionService.test.ts` and
  `sessionService.closedHistory.test.ts` (271 tests).

## Checks on the lane head

- `npm run lint`: 0 errors. Its 23 warnings are all in files this lane did not
  touch.
- `npm run build` passed, then `node scripts/check-bundle-size.mjs` exited 0.
  The functions build is not needed, because Functions did not change.
- `git diff --check` is clean.
- `npm run test:ticker:browser` passed (exit 0): smoke cases at 320 to 1440
  px in normal and reduced motion, plus the normal and reduced lifecycle
  proofs. It ran because the lane changed a joined route (Roles) and the
  resume projection.
- Focused unit run across the touched areas: 1033 passed and 3 failed. The 3
  failures are in `src/routes/ShipConsoleNavigation.test.tsx` (#580, #587 ×2,
  "Found multiple elements with the text: AEGIS reached New Eden…"). They fail
  the same way on the integration tip without this lane's Roles change.
  `ShipConsole.tsx` and `CommissarPurgePanel.tsx` both render the closure line
  on the AEGIS console. This lane did not change either file.

## Follow-up candidates

- ShipConsoleNavigation closure-line tests fail on the integration tip: the
  AEGIS console shows the closure status twice (ShipConsole and
  CommissarPurgePanel). This does not block this lane.
- Roles scrolls sideways at 320 px with 200% text: the search input and fleet
  cards overflow by 80 px. This predates the lane and does not block it.
