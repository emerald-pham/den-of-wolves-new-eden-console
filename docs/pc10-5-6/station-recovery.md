# PC10.5 lane `station-recovery`: PT2C.2–PT2C.4 evidence

Lane branch `lane/station-recovery-20261201`, built on
`integration/pc10-5-6-20261201`. Parent brief: [PT2C](../pc10-tickets/56c-pt2c.md) (#134).
Lane `station` owns PT2C.1, A1 and A2 in parallel. Its Station attack read,
liberation, Reactor contribution callable and activation write did not exist
on the integration branch while this lane ran, so this lane qualified the
consumer side of those results only.

## Starting point

At base `945363059`, main had no Ancient Space Station liberation, Reactor
contribution, candidate action callable or candidate debrief. The preserved
candidate (`aa9dca78`, Station work `0fd09f51` / `c8591ac7`) proved its
consumers with proof-tooling fixtures against that candidate-only system
(`scripts/pc10-candidate-station-ui-proof.recovery.test.mjs`). As the
activation record requires, nothing was imported from it. Three consumer gaps
were present on the integration branch:

- A committed success ending (`cause: 'candidate-complete'`) was dropped by the
  member session reader and by the client session parser. A member would have
  seen only the generic endgame copy.
- The status line would have labelled that success `GAME FAILURE // CANDIDATE COMPLETE`.
- The command client kept an unknown-outcome request id in memory only. After
  a cold reload, the same account's retry minted a new id, so the server's
  command receipt could not return the original committed result.

Seams tested, chosen from the existing focused test boundaries:

| Seam | Catches | Misses |
|---|---|---|
| `parsedMemberSessionDetails` (the `getCurrentMemberSession` reader's outcome projection) | Projection that drops a committed ending or leaks request, actor or group bindings | Firestore wiring and the deployed callable |
| `sessionFrom` (client session parser) | A client that drops the ending or accepts a malformed one | The live listener ordering |
| Rendered `EndgameDialog` and `primaryStatusModel` | Wrong ending copy and a mislabelled status | Mounting in the full App shell |
| Compiled `EndgameDialog` in Chromium (inert store port) | Backdrop, focus, keyboard and pointer Continue, delayed and late snapshots, cold reload | Native session data and the real App routes |
| `createCommandClient` with a fresh instance per reload | Request id reuse across reload, isolation by account, settling | The Reactor callable, which does not exist yet |

## PT2C.2 #261

**Status: partly met.** The client half of the recovery is built and tested.
The Reactor consumer itself, and its native lost-ack, reload and replay proof,
wait for lane `station`'s A2 contribution callable and UI.

What was built: an opt-in `survivesReload: true` on the command client's
`ActionSpec` (`src/lib/commandClient.ts`). A request id is recorded in this
tab's `sessionStorage` before it is sent, so a reload during the call is also
covered. The entry is keyed by callable, session, account UID and retry
identity. The same account's reloaded console resends that exact id. A reply
or a confirmed rejection removes it. A different account never receives it,
and ordinary actions keep today's in-memory behaviour.

The denials were not rebuilt. The shared command-receipt envelope already
gives exact replay with no second step, refuses a foreign actor or a changed
payload, and replays a stored stale reply. That is accepted evidence in
`functions/src/testing/commandReceiptCases.ts`: "exact replay returns the
stored reply…", "a retry that reuses the request id with a changed payload is a
collision", "a different actor reusing the request id is refused…" and "a stale
revision stores a stale receipt…". The run below passed them again.

Commits:
- `c4dc93b4f`: test only, RED. The reloaded client minted `minted-2` instead of replaying `minted-1`.
- `d79c94712`: test-only correction of my own new test's expected literal. A
  settled replay mints nothing, so the next fresh id is `minted-2`. It was still
  RED on the base code.
- `98f8bcab5`: implementation, GREEN.

Commands:
- `npx vitest run src/lib/commandClient.test.ts`: 30 passed.
- `npx vitest run --project functions functions/src/commandReceipt.test.ts …`: 178 passed across 6 files.

Remaining acceptance:
- A2's Reactor contribution callable must use the command-receipt envelope,
  and its client spec must set `survivesReload: true`.
- After a reload, the mounted Reactor consumer must offer the retry. Its
  label is A2's choice.
- The native lost-ack, original-account reload and exact replay proof, with
  stale and foreign negatives against the real callable, is not done. No
  emulator or gameplay proof was run.

## PT2C.3 #299

**Status: met for the consumer boundary.** Lane `station`'s activation must
write the outcome before native proof is possible.

What was built: an entitled member now reads the committed private ending
from their own projection, with no GM field required. The ending is
`{ type: 'game-outcome', result: 'success', cause: 'candidate-complete',
candidateCode, cycle, occurredAt }`.
- `functions/src/memberSession.ts`: projects only those six fields and drops
  request, actor and group bindings. A malformed code, cycle, result or time is
  withheld.
- `src/types/game.ts`: adds `CandidateSuccessOutcome` to `GameOutcome`.
- `src/lib/firestore.ts`: `sessionFrom` hydrates exactly those keys and nothing else.
- `src/components/EndgameDialog.tsx`: shows "Candidate P completed in Cycle 2
  // Endgame evaluation active. Gameplay controls are frozen."
- `src/components/primaryStatusModel.ts`: shows `GAME COMPLETE // CANDIDATE P
  // CYCLE 2` with normal severity, replacing the failure label.

Commits, each test before its code:
- `a0c20913f`: server test, RED.
- `276bf1c5f`: server fix.
- `28b3d5039`: client test, RED.
- `12947035c`: client fix.
- `895c49252`: presentation tests, RED. The status line read `GAME FAILURE // CANDIDATE COMPLETE // CYCLE 2`.
- `e1d79a81b`: presentation fix.

Commands, all passing:
- `npx vitest run --project functions functions/src/memberSession.test.ts`
- `npx vitest run src/lib/firestore.test.ts`: 193 passed.
- `npx vitest run src/components/primaryStatusModel.test.ts src/components/EndgameDialog.test.tsx`: 15 passed.
- `npm run test:copy-consistency`

Remaining acceptance:
- A2's activation must write `gameOutcome` in this shape, with the session
  phase set to `success`.
- Native proof that a crew account reads the activated Station ending is not done.

## PT2C.4 #300

**Status: met as a compiled consumer qualification.** No functional change was
needed beyond PT2C.3's copy.

What was built: `scripts/pc10-endgame-continue-consumer.browser.test.mjs`,
with its esbuild options in `scripts/pc10-endgame-continue-consumer.proof-bundle.mjs`.
`scripts/proof-port-bundles.mjs` discovers and bundles it. Run it with
`npm run test:proof-endgame-continue`.

It bundles the real `EndgameDialog`, `FocusDialog` and focus hook, plus the
shipped `src/index.css`, under a "Return to Roles" link. It runs in Playwright
Chromium with reduced motion at 360×740, 1440×900 and 740×360, and checks:
- **Delayed negative:** an outcome that arrives before the terminal phase shows
  no dialog and no review control.
- **Terminal ending:** the dialog states the ending, the backdrop blocks the
  Roles link, and focus starts on the heading.
- **Keyboard Continue:** Tab then Enter dismisses the dialog and returns focus
  to "Review endgame evaluation".
- **Late negatives:** a repeated snapshot of the same ending, and a later
  `closed` phase with that ending, do not reopen the dialog.
- **Legal next screen:** the Roles link becomes operable and goes to `#/roles`.
- **Reopen:** Review reopens the dialog and a pointer Continue dismisses it.
- **Cold reload:** a fresh document reopens the dialog once, and its Continue releases the route.

Negative control: the same harness against base `EndgameDialog.tsx` from
`945363059` failed with "narrow phone: the dialog states the committed
candidate ending".

Commit: `2a8cf886a` (test only).

Commands:
- `npm run test:proof-endgame-continue`: 1 passed.
- `node scripts/proof-port-bundles.mjs`: 7 bundled, 0 failures.
- `npx vitest run src/proofPortBundles.test.ts`: 4 passed.
- `node --test scripts/proof-tooling-ci.test.mjs`: 6 passed.

Limits: the session store is an inert port and the page is not the full App,
so this is not native Station or debrief proof. The harness is not wired into
CI, because workflows are outside this lane.

## Assumptions (fail-closed readings)

- The "legal next screen" after the member's endgame Continue is the frozen
  underlying console with its visible Roles return, plus the review control.
  The GM debrief lifecycle (begin debrief, close session) belongs to E1/E2.
- The ending shape follows the preserved candidate's `CandidateSuccessOutcome`
  (`candidateCode` is N, O or P). Every member of the session is entitled to
  the ending. Group-private route detail stays out of the member projection.
- Reload recovery uses per-tab `sessionStorage`, so it does not cross tabs or
  devices. A different account, a cross-device retry or cleared storage starts
  a fresh request, which the server judges on its own (fail closed).

## Validation after merging the integration tip

The tip was merged at `2a05da7a9`. After that merge, all of these passed:

- `npm run lint`: 0 errors, 22 existing warnings.
- `npm run build`
- `npm run build --prefix functions`
- `git diff --check`
- `npm run coordination:docs`
- `npx vitest run --project unit src/repositoryGuidance.test.ts`: 44 passed.
- `npm run test:ticker:browser`: exit 0, all viewport, lifecycle and reduced-motion cases passed.

No emulator row was claimed and no emulators were started.
