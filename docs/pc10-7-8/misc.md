# Lane misc: emulator rows, member reads, the Station client code, the moved-away delivery and AEGIS blues

Lane `misc`, branch `lane/misc-20261201`, built on
`integration/pc10-7-8-20261201` and merged with its tip before reporting.
Three tickets, in the order given: #622, #620 (client part, release 1 of 2),
#621. No version, changelog, tracker, workflow, `firestore.rules` or
threat-model change. No `package.json` script was added.

Run evidence (logs, JSON, screenshots) stays in the session scratchpad,
`scratchpad/misc-runs/`, outside the repository. Platform: macOS, Node 22.12,
Playwright Chromium, emulator row 5.

## #622 Emulator rows own their Eventarc and Cloud Tasks ports, and resume doesn't contend with member reads

### Row ports

**Built.** `firebase-tools` starts Eventarc (default 9299) and Cloud Tasks
(default 9499) with the Functions emulator unless the config names a port, so
every row bound the same two ports. Each row now owns Eventarc `9299 + 10n`
and Cloud Tasks `9499 + 10n` (`scripts/emulator-slots.js`, its `.d.ts`). Both
flow into the generated `firebase.local.json` and into every port check
(`emulators:configure`, the run wrappers and the proof harnesses read
`emulatorPortsForSlot`). The row matrix in
`docs/WORKTREE_COORDINATION.md#emulator-rows` has the two columns and says how
to refresh a `firebase.local.json` written before this change.

**Commits.** Test `bfbd7f553`, fix `676d654e8` (both already merged into the
integration branch early, as asked).

**Checks.**
- RED: `npx vitest run --project unit src/config/emulatorSlots.test.ts` failed
  3 of 4 (no `eventarc`/`tasks` in a row or its config). GREEN after.
- The new case asserts that rows 0-14 share no port pairwise, Eventarc and
  Cloud Tasks included, and that every row's config names both.
- Related tooling tests pass: `emulatorResourceRegistry`, `validationProfile`,
  `codexWideCoordination`, `releasePipeline` (133), `pc11-launch` (node test).
- Live: row 5 started `auth,functions,firestore` with Eventarc on 9349 and
  Cloud Tasks on 9549 while another lane's emulator (pid 72359) still held
  9299 and 9499. Before the fix that start fails on 9299 (sessfix batch 2).

**Limit.** A worktree whose `firebase.local.json` predates the change still
uses 9299/9499 until it reruns `npm run emulators:configure -- <its slot>`.

### `getCurrentMemberSession` and resume contention

**Finding.** The member read needs one consistent snapshot of the session,
player, fleet groups, departures and ballot, but writes nothing. It ran as a
read-write transaction, which takes locks on every document it reads (the
emulator, and the server SDKs' pessimistic transactions in production). A
concurrent writer of the session or player document, such as `resumeSession`,
waited for those locks and could fail with "Transaction lock timeout". A
read-only transaction (`{ readOnly: true }`) keeps the consistent snapshot
and takes no locks.

**Built.** `createCurrentMemberSessionReader` runs its transaction read-only
(`functions/src/memberSessionCallable.ts`). Nothing else changed: same reads,
checks and projection.

**Commits.** Test `358b53eb0`, fix `b634dab48`.

**Checks.**
- New emulator test `functions/src/memberSessionCallable.emulator.test.ts`
  (run with `node scripts/test-command-receipt.emulator.mjs functions/src/memberSessionCallable.emulator.test.ts`):
  holds a member read's transaction open after its reads, then commits a
  resume-style write to the session and player documents.
  RED: `10 ABORTED: Transaction lock timeout.` (the error sessfix recorded).
  GREEN after: the write commits while the read is open, the read returns
  its snapshot (generation 4) and the write is stored (generation 5).
- `memberSessionCallable.test.ts` 10/10; full `npm run test:functions`
  305 files, 5,954 pass.

**Risk review.** This is a read-path change on shared session state; listed
for the orchestrator's independent review.

### Wing Commander proof margin

**Finding.** The heartbeat-first case reloads the page while partitioned, then
heals at once. The app starts its 10 s presence heartbeat when the page
mounts, so the first heartbeat after the return came 10 s later and the
resume was held that long. The queued release counts from the return only
while the return is at most 15 s old, which left the resume about 5 s.

**Built.** The case now waits, still partitioned, until 4 s before the
reloaded page's first heartbeat tick (`performance.timeOrigin + 6 s`), then
heals (`heartbeatFirstHealDelayMs` in
`scripts/pc10-3-browser-proof-helpers.mjs`, used by
`scripts/test-pc10-3-station-loss.emulator.mjs`). What it proves is unchanged:
the heartbeat still answers first, the resume is still held behind it, the
queued release is replayed once with its original ID and refused. The
release is about 6 s old at the return (inside the window). The heal timing
goes in the evidence JSON (`healTiming`).

**Commits.** Test `2666e2e0f` (RED: the helper did not exist), change
`4f3443dc6`.

**Checks.**
- `node --test scripts/pc10-3-browser-proof-helpers.test.mjs`: 2/2.
- One full station-loss run on row 5 at load 15-18, source `4f3443dc6`, clean
  worktree: 3/3 cases pass. Wing Commander: healed 6.0 s after page load and
  6.2 s after the release was queued; the heartbeat answered 4.4 s after the
  return, the held resume 4.8 s, the refused replay 5.0 s. About 10 s of the
  window was left, against about 5 s before (sessfix runs: replay at
  10.2-15.5 s).

**Limit.** One run, not a repeated batch.

## #620 The client stops carrying Station candidate code, and the GM sees the moved-away mission delivery

### Release 1: the client reads no Station (P) candidate data

**Built.**
- `src/lib/candidateService.ts`: `CandidateCode` is only `'N'`;
  `contribute-reactor` and the `activated` outcome are gone; the workspace
  parser neither requires nor keeps `liberated`, `chargeCapacity`,
  `requiredCapacity`, `reactorShipIds`, `activated` or
  `ships[].reactorCapacity`, and refuses a P path.
- `src/components/CandidatePreparationPanel.tsx`: the Station copy, readout,
  battle-crew line and Reactor action are removed.
- The server keeps sending the fields until release 2 (not this lane).
  Historical debrief parsing of `contribute-reactor` is untouched.

**Commits.** Test `e8d8e7216`, test-only fixture changes `9214bf2f2` and
`89770387e`, fix `b0e607dab`.

**Tests retired and why.**
- `CandidatePreparationPanel.test.tsx` "explains the three distinct costs and
  next actor through connected operations": its third cost was the Station's
  charge capacity. Its Ring cost, next-actor and no-hidden-value claims move to
  the new "explains the Ring costs and next actor through connected operations
  without hidden values". The charge-capacity claim has no product left.
- The P version of "refreshes current blockers when another actor commits a
  server session update": rewritten on the Ring readout (2/10 to 7/10
  materials) under the same name.
- Surviving tests that also cover the Ring panel: "explains the permanent
  Engineering Shuttle cost…", "L2.3 replaces the pre-disconnect contribution
  readout…", "renders Deluxe far-side sabotage…", the ring passage, recovery
  and refusal files.

**Other test changes.**
- Typed client-shape fixtures drop the Station fields (`ringPassage`,
  `ringRecovery`, `candidateWorkspaceAuthority`; the last two compare the
  projection with the fixture).
- `CandidatePreparationPanel.refusal.test.tsx`: its fixture is the server wire
  reply, which still carries the fields, so it only loses its client type.
- `scripts/console-large-text.browser.test.mjs`: the panels-harness stub
  returns only the Ring path.

**Checks.** RED: a Ring path without the Station fields was refused, and a P
path was accepted. GREEN: candidate service, authority, all
`CandidatePreparationPanel*`, `CandidateRevealPanel*`, `EndgameDialog*`
(13 files, 101 pass); the candidate panel large-text harness check passes.

### The GM sees the moved-away mission delivery

**Built.** A server-computed list, not a client decision:
- New read callable `readFacilitatorDropOffShips` (`sessionId`, `missionId`,
  `instanceId`). A current GM with a live facilitator instance only
  (`requireActiveGm`, as the secret-roll read). For a resolved mission whose
  exploration reveals are applied, it returns the ships from the same
  `deriveContext(... 'facilitatorDropOff')` the command checks, so it covers
  the leader's frozen ships having all moved away. Read-only. Registered in
  `actionAdmission.ts`; classified as a read-only terminal exemption.
- The precondition both drop-offs share moved into
  `dropOffAwaitsExplorationReveal` (adapter; no behaviour change).
- `GmAwayMissionLifecycleWorkspace`: when the leader still has frozen ships the
  console sees in play, it reads that list and offers exactly those ships
  (own group first, presentation only). It reads again when one of those
  ships moves or the mission revision changes. No reply, a refusal or an
  empty list offers no delivery. The existing empty and all-closed cases are
  unchanged.

**Commits.** Server test `45aad830a`, freeze classification (test-only)
`2632fea26`, server `f8e3e2417`; client test `2b452b455`, client `636bb4629`.

**Checks.**
- RED: `readFacilitatorDropOffShips` did not exist (server), and the console
  sent no read and offered no delivery (client). GREEN after.
- Server cases: the read returns `[]` while the AEGIS is at the mission's
  system, all in-play ships once it moved away, writes nothing, and refuses
  the Mission Leader (`permission-denied`).
- Client cases: offers the server's ships and delivers to the chosen one;
  offers nothing when the server says `[]`.
- `awayMissionCallable`, `awayMissionLifecycleCallable`, adapter,
  `terminalFreezePolicy`, `actionAdmission` (139 pass); GM workspace and
  away-mission panels (46 pass); full `npm run test:functions` as above.

**Rendered inspection.** No new markup or style: the delivery list is the
existing #598 control, shown under one more condition. Not separately
screenshotted.

**Risk review.** New callable and a callable authorization path; listed for
the orchestrator's independent review.

## #621 AEGIS console blues pass contrast, and the Icebreaker route fits 200% text

### Built

- Shared token `--cic-faction-icn-text` (`src/styles/cic.css`): ICN blue lifted
  halfway to ink, the value #612 used on the Roles card.
- Text rules that paint the ship accent use
  `var(--ship-accent-text, var(--ship-accent))`: back arrow, nation line,
  jump-drive eyebrow and stepper glyphs, census, pursuit and shuttlebay
  eyebrows, shuttlebay craft names. `.ship-console--aegis` sets
  `--ship-accent-text`; the Roles AEGIS card uses the same token. Other ships
  keep their accent (no fallback change). Borders, glows and tints keep ICN.
- Phones at enlarged text (`max-width: 42rem`): the workspace header inset
  stops at `min(1rem, 16px)` and maintenance headings at `min(1.2rem, 10vw)`.
  At a 16px root both equal the old values.
- `docs/AESTHETICS.md` records the text-shade pattern.

**Commits.** Test `d3882d2f5`, fix `2fb938006`.

### Checks

- New rendered checks in `scripts/console-large-text.browser.test.mjs`:
  - AEGIS contrast at 1440x900 and 320x844: every visible blue-dominant text
    or glyph in the ship console, scrolled into view and clipped to what its
    ancestors show, against the same box screenshotted with that text hidden
    (worst pixel, 4.5:1 as #612). RED: back arrow, nation line, 8 stepper
    glyphs, 3 eyebrows and 3 craft names at 2.29-2.39:1. GREEN after.
  - Icebreaker at 320x844, 32px root. RED: `dd "4 consoles"` 150px in 147px,
    `h3 "Maintenance cycle": "Maintenan / ce"`. GREEN after.
- `node --test scripts/console-large-text.browser.test.mjs`: 31/31 on the
  final build (the 29 existing, including #612's nation line, plus 2).
- Default text: full-page screenshots of the AEGIS admiral, Icebreaker
  captain and Shepherd scientist routes and the Roles screen at 320x844,
  390x844, 1440x900 and 844x390, 16px and 32px roots, before and after.
  Byte-identical at default text for Icebreaker, Shepherd and Roles (12 of 12).
  AEGIS default text differs in colour only: same page height at all four
  sizes, and the 1440 render shows only the lighter blue. At 200%, the AEGIS
  routes plus the Icebreaker and Shepherd routes at 320 and 390 changed
  (header inset); the rest are identical. Screenshots in
  `scratchpad/misc-runs/before-621/` and `after-621/`.
- `npm run test:font-consistency` 64/64; `src/styles` tests pass.

### Gaps recorded (third criterion)

- **GM DRADIS expanded view and observer write confirmation.** Not checked.
  Both open only from a live GM console with current GM authority (the
  observer confirmation needs a GM instance and a matching write authority;
  `confirmObserverWrite` rechecks it). The prepared offline session these
  checks use cannot open them, and copying their markup into the harness
  would test a copy, not the product. Their CSS was not changed here. Needs
  an emulator-backed GM browser proof.
- **Candidate panel on its real route.** Not checked. It reads the candidate
  callable and renders only for a live, server-fresh session, so the offline
  check stays in the panels harness (now Ring-only). Needs an emulator-backed
  real-route run.

## Validation after merging the integration tip

Merged integration tip `79e5b522f` (capy lane evidence; it touched only
Functions, scripts and docs). macOS.

| Command | Result |
| --- | --- |
| `npm run build` | Pass |
| `npm run build --prefix functions` | Pass |
| `npm run test:functions` (typecheck plus the whole project) | 305 files, 5,956 pass |
| `npx vitest run --project unit` (before the merge; the merge changed no `src/` file) | 423 files, 4,423 pass |
| `node --test scripts/console-large-text.browser.test.mjs` (final `src/`) | 31/31 |
| `node scripts/test-command-receipt.emulator.mjs functions/src/memberSessionCallable.emulator.test.ts` | 1/1 |
| `node --test scripts/pc10-3-browser-proof-helpers.test.mjs` | 2/2 |
| `node scripts/test-pc10-3-station-loss.emulator.mjs` (row 5, `4f3443dc6`) | 3/3, one run |
| `npm run lint` | 0 errors, the existing 23 warnings |
| `npm run test:font-consistency` | 64/64 |
| `npm run security:threat-model` | Pass (8 threats, 12 controls) |
| `npm run test:copy-consistency` | Pass |
| `node scripts/check-bundle-size.mjs` | Pass |
| `npx vitest run --project unit src/repositoryGuidance.test.ts` | 44/44 |
| `git diff --check` against the integration branch | Pass |
| `npm run test:ticker:browser` | Not proven. Unit cases 47/47 both runs. Smoke: run 1 (load about 20) passed 2 cases, then a 5 s `waitForFunction` timed out on press/pending/normal/1440x900; run 2 (load 30-34) passed 3 cases, then timed out on press/pending/reduced/390x844, its screenshot showing the lazy ship console still "Opening ship console…". Different case each run, a load symptom; the third run was skipped at load 53. Needs a rerun on a quieter machine or CI. |

## Assumptions

1. A read-only transaction gives the member read the same single consistent
   snapshot it had; nothing in it relied on a lock.
2. For the moved-away delivery, a GM-only server read is the
   "server-computed flag": the public mission projection is unchanged (adding
   the mission coordinate there would change every participant pointer and
   their stored-projection checks).
3. The GM console offers no facilitator delivery until the server answers,
   and none on any error (fail closed).
4. "ICN-blue text" means any blue-dominant text or glyph colour; 4.5:1 is the
   contrast #612 applied to the nation line.

## Tests added, changed or retired, and why

- Added: `emulatorSlots` row-port case and extended pins (#622 ports);
  `memberSessionCallable.emulator.test.ts` (#622 lock contention);
  `pc10-3-browser-proof-helpers.test.mjs` (#622 heal timing); candidate
  service P cases, two Ring panel replacements, server and client
  moved-away delivery cases (#620); two rendered checks (#621).
- Changed (test-only commits, reasons above): candidate fixtures, the
  large-text harness stub, the terminal-freeze exemption list.
- Retired: the two P panel tests named above. Nothing was skipped or weakened.
