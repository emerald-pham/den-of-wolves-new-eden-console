# Release 0.6.1 execution record

Integration branch `integration/release-0601-20261209` at
`16a178e8521e142bf8d53646c9d16c694fa1f583`, cut from the 0.6.0 release head
`05d87cb78`. The release branch `release/0.6.1-fixes` is cut from that head
and adds the version, the changelog entry, a merge of `main`, the 596-A12
and 660-A2 review states, the P637 baseline v31 and this record; see
[Release metadata](#release-metadata). GitHub issues remain the authority
for each ticket's definition and state; this record holds the evidence that
does not fit an issue comment.

Deployment verified: 0.6.0, Deploy run 48425028625 (Hosting, Firestore and 244 Functions in 27 batches, no Function deleted; "Verify deployed surfaces": "Deployment verification passed." at 2026-12-09T23:34:55Z), live build-version 0.6.0

The rollback floor for this release is 0.6.0, the merge on `main`
`fed2956a7`. Its Deploy run 48425028625 succeeded at 2026-12-09T23:34:59Z
(push trigger; it reused the pull request verification run 48414596529, which
tested the same tree). The live `build-version.json` read
`{"version":"0.6.0"}` at 2026-12-10T03:51Z.

The lane handbacks, the independent review files and the native run logs are
session working files outside the repository; their findings and repairs are
summarised here. Evidence is local (callable and domain tests with Firestore
doubles, the rules emulator, Auth, Functions and Firestore emulator runs, unit
and UI tests and headless rendered checks in the real app shell) unless stated
otherwise. Exact-commit CI, deployment and live-site gameplay are not part of
this record.

## What players get

- **The Jump Drive header keeps whole words (#617).** With a destination
  locked, the AEGIS Jump Drive header split its words at 320 px with default
  text ("contr / ol" in Chromium; "navigatio / n", "coordinat / e", "Driv / e"
  and "cont / rol" in WebKit), the 0.6.0 typography review's S3. Its
  DESTINATION LOCKED badge now takes its own row when it would squeeze the
  title below its longest word; at 390 px, on desktop and in short landscape it
  stays beside the title. Items 1 to 3 of the brief (deadline time left, the
  server-time floor, the `/brief` sideways scroll) already shipped in 0.5.98
  and 0.5.99 and were re-checked, not rebuilt. The WebKit settlement legend
  overflow was not reproduced in the timeboxed attempt and stays a follow-up.
  CSS only; the typography gate's Vite server fix is test tooling.
- **A ship in another part reads unavailable, not 0000 (#645).** A reader
  whose role has no ship of their own (a Joint Engineering Union engineer, the
  Press holder) who opens the console of a ship in another part of a split
  fleet, or the union console switched to such a ship, used to read its
  position as 0000, with printed fuel and stores, "Operational" and "Jump to
  0000". The console now shows position, fuel and damage as "Unavailable", with
  a status line naming the ship as in another part of the fleet, and closes
  its jump controls and stores with the same reason. Outside a split nothing
  changes; craft consoles keep the berth-based reading. Client only:
  `consoleShipElsewhere` (`src/lib/passengerBerth.ts`) takes the reader's part
  from the discovery projection when the client holds one, otherwise from the
  member header through the existing `readerFleetPartShipIds`; no server,
  projection or callable change.
- **Printed names in more places (#645).** Member screens: the service
  recharge line names "Jump Drive on AEGIS", the Scrap notice "REFINERY 124",
  the escort wing owner "Refinery 124 P.D.F. Colonel" and the Boa support
  target "Wolf contact 1"; the ECM Device, the N/O edition lock, Boa and the
  Endeavour upgrade list no longer say "group" or "fleet group". Facilitator:
  the Universal Arbour call names its holder by roster name and role, the
  Civil Unrest grievance links name ships, and mutiny recovery names printed
  role titles. Client only.
- **Outsiders hear their own refusal first (#660, #679).** Four callables now
  admit the caller before their phase, pause or ship checks:
  `attemptNebulaJump` settles the crew and part admission before the receipt,
  so a new command from another ship's crew, or the AEGIS crew carried to
  another part, hears the crew or part line before the phase, deadline,
  pause, ship state or Wolf hold; `contributeAncientStationReactor` checks the
  Station's part first, and one refusal covers a ship outside the liberated
  Station's part and any contribution before liberation (the separate "must be
  liberated" line is gone; 660-A2 (2)); `commitWolfEscortRangeActionChoice`
  checks its host's usability after the exact replay, so a committed P.D.F. or
  Maliades choice reads back after the host goes into mutiny while a new one
  is refused with the mutiny line (the read view still checks usability); and
  an exact retry of a committed `sendScoutTaxiCourier` checks only the saved
  visit and scan against its request, actor and origin part, so it replays
  after the airspace closes, the deadline passes, a pause, the debrief, a Wolf
  attack or a destroyed target ship. Every new command still meets every
  check. #679 S3 (a player's failure-based emergency jump refused at or after
  the Coordination deadline) has been live since 0.5.99 and was re-verified
  by mutant here, not rebuilt. 660-A2 is provisional. Functions; the client is
  unchanged.
- **The facilitator sees what a range waits for (#596).** The "Short Range
  decisions" row of a support-only range waiting on support holders now says
  it waits for support choices and lists each holder with their craft and
  presence ("Reconnect pending" or "Connected at last server update"), instead
  of "The server is committing legal progress". It covers the support
  shuttles, the AEGIS fighter wings, the P.D.F. Escort Fighter Wing and the
  Maliades; the escort and fighter waits name one holder at a time (follow-up
  N2). The holders travel in the GM-only `decisionSummaryRangeReason` note;
  the stored summary keeps the reasons older GM tabs parse. Functions and web.
- **No AEGIS maintenance no longer stops a Wolf attack (#596, 596-A12).** With
  no AEGIS maintenance record this cycle, or only an earlier cycle's, nothing
  on AEGIS is charged: the fighter bays are recorded uncharged and targeting
  goes on, and the Battle Sheet weapons are reported uncharged and the range
  goes on. Before, targeting held with a remedy naming a record that did not
  exist, and a range held with no message. A present record that is
  unreadable, undated or from a later cycle still refuses, and such a range
  still holds with no facilitator message (follow-up N3); a destroyed AEGIS
  keeps its exact earlier reading. Functions.
- **A range held on an unreadable support choice says so (#596).** When the
  support choice records of a range themselves do not read, the note carries
  `support-record-unreadable` and the facilitator console shows a critical
  "Range held on a support record" section that says no facilitator control in
  the app corrects the record. After the risk review (B4) it is limited to
  that case: two current Recyclers or a Maliades state that does not read
  keep 0.6.0's general reason, and operator reasons such as
  `lock-holder-away` are not replaced. With no current Executive Officer the
  section waits until one is seated (R2-N2, as in 0.6.0). Functions and web.
- **Offline-operator wait copy (#596).** For a support-only range waiting on an
  offline Executive Officer, the facilitator's wait now says the server
  releases their seat within about a minute, assigns those hits itself and the
  range goes on, as it already said for the Admiral. The 0.6.0 copy, that an
  Admiral at the AEGIS console would then assign them, did not match the
  server: the lease sweep keeps the Executive Officer's role, so #628's
  fail-closed rule keeps them as the operator (review N1, probe X3). The
  weapon-range wait copy is unchanged from 0.6.0; a round-1 change to it was
  reverted (review B1). Web.
- **Craft custody is unchanged from 0.6.0 (#596).** The lane's item 1 (a player
  who used Leave holds no craft when a ship is destroyed) was reverted in
  round 2: no server signal tells a Leave apart from a dropped connection for a
  player with no role (review B2). The destruction roster is 0.6.0's; 596-A11
  records the withdrawn reading and its limits (a Leave by the craft's printed
  owner still holds the boarding, with a facilitator remedy; a departed holder
  who is not the printed owner keeps the craft). A Leave marker is a
  follow-up.
- **A fleet note whose reply was lost during a hold (#666).** While the fleet
  panel is held for a resume after the player returns to the console, a note
  whose reply is lost in transport now shows "Note may not have been sent: the
  fleet link dropped…" and keeps the draft, and Send note again repeats the
  same request, so the server stores the note once; the risk re-check showed
  this when the hold ends live and when it ends offline and the link returns
  (probes A and B). This does not cover a reply that commits while the panel
  is hidden without a hold: the draft stays, no notice shows and a later press
  posts again (pre-existing N2; R2-2 probe G shows it can follow the notice's
  own resend), which leads the next batch. Separately, a note's committed reply
  is no longer turned into a failure by the client's post-commit audience and
  liveness guard; the other fleet actions keep that guard. Client only.
- **Amnesty panels re-read quietly (#672).** The Wolf Commander's and captains'
  amnesty panels read an outdated private view up to three times (re-reads at
  250 and 500 ms), as the facilitator's panel does, and alert only after that
  budget; any other failure alerts after one read. Client only.
- **A GM who reloads right after claiming keeps the GM link (#672).** A reload
  after the server committed a GM claim but before its reply applied lost the
  browser-made instance id, so `/gm` sent the facilitator to `/console`. The
  store now persists a pointer, `gmClaimInFlight` (`{sessionId, uid,
  instanceId}`), and `connect()` calls `recoverGmClaimInFlight()` when there is
  no GM instance: with the same session, uid and auth uid, a member already
  `gm` on the server and current GM access, it adopts from `listGmInstances`
  only the instance under the remembered id, and never claims again. The
  pointer is never authority. After recovery the device lands on Roles and
  opens the GM console from the visible GM link (follow-up). Client only.
- **Not player-facing:** #686's shared colour parser
  `scripts/render-contrast.mjs` with the guard `src/renderContrastGuard.test.ts`
  and eight migrated contrast checks; #685's `npm run lane:evidence`; #684's
  "Draft integration PR" practice in `docs/AGENT_EXECUTION_POLICY.md`; #530's
  `scripts/heavy-run.mjs`, the PC09 and PC10.3 runner fixes, the boarding
  lapse render's no-reading guard and the 620 Blacksmith render repin; #617's
  typography Vite server fix; and the CI fingerprint commit `3236e0fcc`, which
  records the reviewed fingerprint for the new `package.json` scripts.

## Release metadata

| Commit | What |
|---|---|
| `3236e0fcc` | (integration, coordinator) the CI fingerprint for the new `package.json` scripts (`lane:evidence`, and `native-runner-checks.test.mjs` and `heavy-run.test.mjs` in `test:proof-preflight`): `c86fa633ddd831841b85a5ee4a1b6789864cd2387abd49f95d8f9b4ee4b2ada9` → `091f3ea3bb5028ccf2e3dae329b160f20abaf7cae627714c7d3ad45285206d18`, after the draft integration PR #689 failed "Local CI handoff contract"; `local-ci-handoff.test` 85/85 |
| `8e25db500` | `package.json` and root lockfile 0.6.0 → 0.6.1. `npm run ci:fingerprint` still matches `091f3ea3…` (a version-only bump leaves it unchanged), so no fingerprint commit on the release branch |
| `16c21b9fe` | `src/changelog.ts`: the 0.6.1 entry (5 lines and the progress line); the 0.6.0 entry is frozen under its version. `npm run test:copy-consistency` passed; `changelogDisplay.test.ts`, `changelogDisplayProjection.test.ts` and `playerCopyContract.test.ts`, 12/12 |
| `7a70864f2` | merge of `main` (`fed2956a7`, the #688 merge of 0.6.0) into the release branch. The integration branch started at the 0.6.0 release head `05d87cb78`, whose tree equals `fed2956a7`'s, so the merge changes no file; it makes `fed2956a7` an ancestor, so the deploy selector can read the range (see [Deploy and rollback](#deploy-and-rollback)) |
| `c41dab962` | `docs/PRODUCT_MILESTONE_ASSUMPTIONS.md`: 596-A12 and 660-A2 record their lanes' independent risk reviews and stay pending the owner |
| `1cc458675` | `config/render-performance-baseline.json` v30 → v31 and `docs/RENDER_PERFORMANCE_BASELINES.md`: the P637 landing bundle limits become 1,865,412 raw and 510,235 gzip bytes. On `c41dab962` the casting build measured 1,863,912 raw and 508,262 gzip (37 chunks, largest 351,215), which failed v30 raw by 1,626; growth over `fed2956a7` is 3,126 raw and 683 gzip, mostly `session-runtime` (+1,225, #672) and `session-firestore` (+1,145, #596). Rule as before: the local casting figure plus the 473-byte CI host gzip gap plus 1,500, and raw plus 1,500. Configuration and documentation only; see [Release validation](#release-validation) |
| the record commit | this record, and `docs/PRODUCT_MILESTONES.md` "Release 0.6.1 candidate — 2026-12-10" |

Progress: 738 done, 5 partial, 0 active, 8 missing, 0 blocked of 751
(98.27%), from `docs/implementation-prompts.json`, which this release does not
change; `implementationProgress` is unchanged since 0.5.95.

The changelog takes #617's and #645's handback lines unchanged and #660 and
#679's proposed line from its handback. #596 has one facilitator line: the
range now names the support holders it waits for, the offline-operator wait
says what the server does once the seat is released, a range held on an
unreadable support choice says so, and an attack no longer stops when AEGIS
ran no maintenance that cycle. Item 1 (craft custody) was reverted, so the
line says nothing about craft custody. #666 and #672 have the corrected scope
the #666 re-check asked for (R2-1): the "may not have been sent" notice and the
same-request resend apply only to a note whose reply was lost while the
console was holding to resume after the player returned to it; the line does
not say a note always shows as sent or that a resend can never post twice. The
lane's "joining as GM keeps the GM link" reads "is still linked as the
facilitator", because the copy guard refuses a player-read "GM". No line for
#685, #686, #684 and #530 (tooling, tests and documentation) or the
fingerprint commit.

## Lanes and last approved heads

| Integration merge | Lane head | Ticket and lane | Last approved head |
|---|---|---|---|
| `54b4e39a9` | `8749ca8d7` | #617 Jump Drive header and typography Vite server (`617-timers-0601`) | coordinator (tests additive, one import line, CSS only; red `e08da0eef` → `bebc6d760`, red `8656bbbee` → `95e97880c`) |
| `74f29ef31` | `64c592f0f` | #645 raw values and other-part consoles (`645-raw-values-0601`) | coordinator (client presentation only, `consoleShipElsewhere`; pins `f3fa402ae`, `da8b6c243`, `f3d8ddf62` are copy-only test commits) |
| `5dc807b96` | `24729213d` | #660 census follow-ups and #679 S3 (`660-679-refusals-0601`), rounds 1–2 | `24729213d` (APPROVED WITH NOTES, round-2 re-check) |
| `cea5f55b5` | `806c65ef8` | #686 shared parser and guard, #685 `lane:evidence`, #684 docs (`685-686-evidence-0601`), rounds 1–2 | `90e41b8f3` (NOT A WEAKENING WITH NOTES); round 2 coordinator-checked |
| `63c15fb81` | `8aa50f003` | #530 runner follow-ups and heavy-run (`530-runners-0601-split`) | `8aa50f003` (NOT A WEAKENING WITH NOTES) |
| `3236e0fcc` | — | coordinator commit: CI fingerprint `c86fa633…` → `091f3ea3…` | coordinator (after the draft #689 failed "Local CI handoff contract"; `local-ci-handoff.test` 85/85) |
| `7f2531a6c` | `e260a20ca` | #596 attack stalls (`596-attack-stalls-0601`), rounds 1–3 | `8f9fbaa16` (APPROVED WITH NOTES provided R2-1 and R2-2 land); round 3 coordinator-checked |
| `16a178e85` | `8fbd808f4` | #666 fleet notes, #672 amnesty re-read and GM claim (`666-672-client-0601`), rounds 1–2 | `8fbd808f4` (APPROVED WITH NOTES, round-2 re-check) |

The branch `ticket/530-runners-0601` (`4e79022f4`) has the same tree as
`8aa50f003` but was superseded (its `lane:evidence` failed "existing tests
modified" on `06bbc6569`, which mixed the helper with the runners) and is not
merged.

Post-approval commits on reviewed lanes:

- **#685/#686 round 2** (`6323ece0c` to `c8e4bcc1e`, merged as `806c65ef8`):
  review B1, red `2aa65db61` → `351e8e67f` (the RESULT line names each SKIPPED
  section, `--library=<dir>` is read and an unknown option is refused); N6
  and N5 in the same pair (the contrast module counts as a test file;
  strict arguments); N8 `6323ece0c` (fixtures ignore global and system git
  config); docs N2, N3 and N12 `c8e4bcc1e`; the handback's N1 correction.
  Coordinator-checked: `laneEvidence.test.ts` 10/10 and the RESULT line diff.
- **#596 round 3** (`2a0109d83`, `e260a20ca`): R2-2, the reviewer's probe CL3
  as a row in `src/lib/firestore.test.ts` (a pending range with `actionCount:
  0`, the general reason and the unreadable note reads as
  `support-record-unreadable`); the coordinator saw it fail under MCL8 (1
  failed, 6 passed) and pass at the head (7/7). R2-1, 596-A11 limited to a
  Leave by the printed owner, with R4 (docs; consistency read).
- **#617, #645:** coordinator-checked on their lane heads; nothing after.
  **#660/#679, #530, #666/#672:** approved on their lane heads; nothing after.

The integration merge resolutions: none. Each of the seven first-parent merges
in `origin/main..16a178e85` rebuilds to the identical tree with
`git merge-tree --write-tree <merge>^1 <merge>^2` compared with
`git rev-parse <merge>^{tree}`: `54b4e39a9` (`0b5e21a52…`), `74f29ef31`
(`4d3f92caf…`), `5dc807b96` (`70cd0cd7b…`), `cea5f55b5` (`648cfdccd…`),
`63c15fb81` (`37d41bf40…`), `7f2531a6c` (`e1a628472…`) and `16a178e85`
(`ef17613ef…`). `3236e0fcc` is an ordinary commit (one line in
`scripts/local-ci-handoff.mjs`). Two lane-side merges had conflicts, both
resolved in the lane and reviewed there:

- `1478cef3a` (#596, integration at `cea5f55b5`):
  `functions/src/wolfAttackRangeCallable.test.ts`. Both sides kept: 171 base
  rows, 5 #596 rows and 3 #660 rows make 179 top-level rows; the round-2
  re-check compared them as a multiset (nothing lost or duplicated).
- `8aa50f003` (#530, integration at `cea5f55b5`):
  `scripts/prompt-596-boarding-lapse-render.mjs`. It keeps #686's
  `withLowestContrast` from `scripts/render-contrast.mjs` and re-applies #530's
  two hunks; no inline parser; the guard passes (the not-a-weakening review
  checked both changes survive).

The other lane-side merges were clean (`merge-tree` gives the merge's own
tree): `64c592f0f`, `25efcdcb5`, `24729213d`, `90e41b8f3`, `806c65ef8`,
`184ac1d89`, `82135b2b3`, `f499d3963` and `b4b7bb48f`.

## Independent risk reviews

| Review | Head | Verdict | Outcome |
|---|---|---|---|
| #660/#679 refusals (`risk-review-660-679-refusals-0601.md`) | `25efcdcb5` | **CHANGES REQUESTED**; the code right, repairs to tests and text only: B1 (the courier's exact-replay check untested; C2, C3, C5 survive, and the lane's row never reached the origin-part binding), B2 (the escort view's host check untested; E3), B3 (three stale replay descriptions); NB1–NB5; pin `0da940f5e` legitimate; deploy Functions and Hosting (an unchanged web build), no rules | B1–B3, NB1, NB2, NB3 and NB5 in round 2; NB4 next batch |
| #660/#679 round 2 re-check | `24729213d` | **APPROVED WITH NOTES**; all 19 round-1 mutants killed except C4 (equivalent in practice); `adc2160a0` legitimate and stronger; the Functions diff since round 1 is one comment and the `actorAfterReceipt` text | NB4, the `actorAfterReceipt` wording and the handback label are next batch |
| #596 attack stalls (`risk-review-596-attack-stalls-0601.md`) | `184ac1d89` | **CHANGES REQUESTED**; B1 (Executive Officer wait copy false; `f49972482` not legitimate; breaks `prompt-596-range-wait-render` B `:448`), B2 (the Leave reading also caught a dropped player with no role), B3 (most custody, charge and note mutants survive), B4 (`support-record-unreadable` too broad), B5 (integration moved: a test conflict, and the #686 guard refused the lane render), B6 (comments); N1–N3; `c688630fc` legitimate; Hosting and 27 Functions | all repaired in round 2; item 1 reverted for B2; N1 folded; N2, N3 next batch |
| #596 round 2 re-check | `8f9fbaa16` | **APPROVED WITH NOTES** provided R2-1 (596-A11 docs) and R2-2 (a row killing MCL8) land; 38 of 39 mutants killed; custody is 0.6.0's again; Hosting and 22 Functions | R2-1 `e260a20ca` and R2-2 `2a0109d83` in round 3 (coordinator-checked); R2-N3 corrected in the handback; R2-N1, R2-N2 next batch |
| #666/#672 client (`risk-review-666-672-client-0601.md`) | `f499d3963` | **CHANGES REQUESTED**; B1 ("it will not post twice" fails when the hold ends offline), B2 (GM adoption fences and pointer clearing unpinned), B3 (note guard scope and notice scope unpinned); 40 of 52 mutants survived; adoption grants no authority; `206e436b7` legitimate; N1–N9 | B1–B3, N1, N2, N4 and N8 in round 2; N9 (a stale heavy slot) cleared by the coordinator; N3, N5–N7 next batch |
| #666/#672 round 2 re-check | `8fbd808f4` | **APPROVED WITH NOTES**; B1 repaired on its own paths (probes A, B); 47 of 58 mutants killed, the 11 survivors accepted (N5, N6, N7); `e18bf43e9` legitimate; N4 repaired | R2-1 (the handback's N2 claim and the proposed changelog overclaim): the release changelog line is scoped to the hold; R2-2 (probe G) leads the next batch; R2-3 to R2-6 next batch |
| #685/#686 not a weakening (`review-685-686-evidence-0601.md`) | `90e41b8f3` | **NOT A WEAKENING WITH NOTES**; every moved figure matches the screenshots; B1 (`lane:evidence` printed `RESULT: PASS` with the private-source section SKIPPED); N1–N12 | B1, N1, N2, N3, N5, N6, N8, N12 in round 2 (coordinator-checked); N4, N7, N9, N10, N11 next batch |
| #530 not a weakening (`review-530-runners-0601.md`) | `8aa50f003` | **NOT A WEAKENING WITH NOTES**; no blockers; the Blacksmith render's retired leg leaves the retry state without a rendered check (N1); N1–N10 | N5 (PC10.3's only post-change pass predates the integration merge) for release validation; the rest next batch |
| **Release security review** | — | pending (coordinator launches) | — |
| **Release typography review** | — | pending (coordinator launches) | — |

**Coordinator checks.** No separate independent review was needed for these,
because they change CSS, client presentation, copy pins, tests, docs or the
fingerprint value only:
- **#617** (`8749ca8d7`): the tests are additive apart from one import line in
  `src/config/typographyViteServer.test.ts`; red `e08da0eef` → `bebc6d760`
  (the Vite cache folder leak, 3 of 3 red, 5 of 5 green) and red `8656bbbee` →
  `95e97880c` (S3, 2 of 2 red; a CSS rule scoped to `.jump-drive__header`).
  Full console large-text gate 279/279, "WebKit 106 ran".
- **#645** (`64c592f0f`): client presentation only (`consoleShipElsewhere`,
  which the handback asked the coordinator to check: berth first, the no-berth
  case only for ship ids). The pins `f3fa402ae`, `da8b6c243` and `f3d8ddf62` change copy only.
- **#685/#686 round 2** and **#596 round 3**: as listed above.
- **The fingerprint commit** `3236e0fcc`: the draft #689's CI on `cea5f55b5`
  failed "Local CI handoff contract", because #685 (`lane:evidence`) and #530
  (two tests added to `test:proof-preflight`) changed `package.json`. The
  coordinator reviewed that diff (scripts only), ran `ci:fingerprint --write`
  and `local-ci-handoff.test` (85/85), and recorded `c86fa633…` →
  `091f3ea3…`.

### Release review focus

- The four reordered refusal callables (#660, #679): `attemptNebulaJump`'s
  kept crew refusal before the receipt; `contributeAncientStationReactor`'s
  part check first; `commitWolfEscortRangeActionChoice`'s usability check in
  `preconditions` and `getWolfEscortRangeActionChoice` through
  `requireWolfEscortActor`; `sendScoutTaxiCourier`'s replay bound to the saved
  visit, scan and origin part. Each new command still meets every check.
- #596: the AEGIS charge rule (`aegisChargesThisCycle`, used by the fighter-bay
  view and `requireWolfRangeState`), the range notes in
  `decisionSummaryRangeReason` (GM-only), `support-record-unreadable` only for
  unreadable range support choices, and the offline-operator copy. The
  selector on the lane's change alone (`--before 3236e0fcc --after
  8f9fbaa16`, risk re-check §6) gives Hosting and 22 Functions, no rules,
  indexes or deletions: the Functions this lane's code reaches, not the
  release's deploy set. Round 1's 27 dropped `addShipDamage`,
  `adjudicateFailedJump`, `attemptNebulaJump`, `jumpShip` and `runMaintenance`
  with the custody revert; round 3 changed no Functions file.
- #666/#672: `gmClaimInFlight` and `recoverGmClaimInFlight` (no authority from
  storage; adoption only from the server's list under the remembered id,
  session and uid; cleared on a non-null instance, a refused claim or list,
  an identity change, `disconnect`, `reset` and `logoutGmAccess`), and the
  fleet panel's action lifetime (memoised on `audienceKey`).
- #645's client-only `consoleShipElsewhere`.
- The merge resolutions above.
- The deploy order (Functions before Hosting; #596's older-tab and older-server
  states are safe) and the rollback to 0.6.0 (#596's one-way effect: a range
  that went on with the AEGIS weapons uncharged stays resolved; no custody
  effect; an old client ignores the persisted `gmClaimInFlight`).
- Private-source runs in the release diff, checked with `lane:evidence`.

## Deploy and rollback

This is the one place for the cross-lane deploy and rollback rules. The
rollback floor is 0.6.0, `main` `fed2956a7`: Deploy run 48425028625 (push,
targets `hosting,firestore,functions`, 244 Functions in 27 batches: Firestore,
25 Functions batches, then Hosting; `DELETE_FUNCTIONS` empty). Its "Verify
deployed surfaces" step printed "Deployment verification passed." at
2026-12-09T23:34:55Z, and the run succeeded at 2026-12-09T23:34:59Z. The live
`build-version.json` read 0.6.0 (re-read 2026-12-10T03:51Z).

1. **Deploy between games.** CI deploys in the order
   `scripts/deploy-firebase-surfaces.mjs` builds (`deploymentBatches`):
   any requested deletions first, then Firestore if selected, then Functions
   in batches of 10 (`FUNCTIONS_PER_BATCH`), each awaited, then Hosting last.
   A failed batch throws and stops the run before Hosting. A run that stops
   part-way leaves a mix of 0.6.0 and 0.6.1 Functions until it is rerun, as
   in every batched release; the 0.6.0 run took about 32 minutes for its
   batches (22:58:42Z to 23:30:47Z). During that mix:
   - #660 and #679: some callables answer in the old refusal order and some in
     the new. Only an outsider's refusal line and an exact retry's replay
     differ; no write differs (below).
   - #596: an old and a new summary writer can each rewrite
     `decisionSummaryRangeReason`. Old Functions overwrite the new note on their
     next summary write; nothing else reads it.
2. **Functions before Hosting.** This is the CI order and the preferred one. No
   lane needs it for correctness:
   - #596's risk review (round 1 check 7, round 2 section 6) found both mixed
     states safe. New Functions with a 0.6.0 GM tab: the stored summary schema
     is unchanged and the tab ignores the new note. A 0.6.1 GM tab with 0.6.0
     Functions: there is no note, so nothing new shows. Since round 2 the
     Executive Officer wait copy is 0.6.0's again, so the round-1 caveat about
     that copy no longer applies.
   - #660 and #679 change no client file.
   - #666 and #672, #645 and #617 change no Functions file.
3. **Mixed versions.**
   - **Old GM tabs and the new `decisionSummaryRangeReason` values (#596).**
     The new reasons, `support-choices-pending` with its `holders` and
     `support-record-unreadable`, travel only in that note. GM tabs built
     before 0.5.97 ignore the field; tabs from 0.5.97 to 0.6.0 read it only for
     `support-targets-pending`, and any other note leaves their summary
     unchanged (pinned by the existing parser test). The stored summary keeps
     the reasons every tab parses.
   - **`gmClaimInFlight` on an older client (#672).** The persisted store keeps
     `version: 1`; 0.6.1 only adds `gmClaimInFlight` to `partialize`. A 0.6.0
     client ignores the key (the lane's deploy note), and its own `partialize`
     does not list it, so it drops the key the next time it saves the store.
     The pointer grants nothing on any client: a 0.6.1 client adopts an
     instance only from the server's `listGmInstances` reply, under the same
     id, session and uid, with GM access re-checked (see Follow-ups).
   - **#660 and #679.** The client is unchanged, so any client works with
     either server. Only a stale or modified client can send the calls whose
     refusal order changed.
   - **#666 note replay and #672 amnesty re-read** are client-only and use
     callables whose behaviour 0.6.1 does not change.
4. **Each lane's deploy and rollback, from its handback and review.**
   - **#660 and #679** (handback round 2 "Deploy and rollback"; risk review
     check 7 and the round-2 re-check): Functions only, no rules, index,
     client or stored-shape change, no migration. Receipts, audits and replies
     keep their shapes. The selector names 170 Functions for this lane alone,
     because `functions/src/actionAdmission.ts` reaches every callable; that
     file's diff is string literals only. Rollback redeploys the 0.6.0
     Functions; a code revert takes the four fix commits (`d4324deec`,
     `675dc3349`, `474f93cee`, `f5ddd3b60`) and the round-2 text commit
     `810ea7d43` first, then the lane's tests, the pin change and the docs
     commit. An older server gives the earlier refusal order and refuses some
     exact retries this one replays, which fails closed. No stored data
     depends on the new order.
   - **#596** (handback "Deploy and rollback" as corrected in round 3; risk
     review check 7 and round-2 section 6): Functions and Hosting, no rules,
     indexes or deletions; 22 Functions after round 2 (round 1's 27 less
     `addShipDamage`, `adjudicateFailedJump`, `attemptNebulaJump`, `jumpShip`
     and `runMaintenance`, which only the reverted custody change reached).
     Hosting can roll back on its own. A Functions rollback restores 0.6.0's
     reading, so an AEGIS that skipped maintenance holds the attack again.
     **One-way effect:** a range that went on with the AEGIS weapons uncharged
     (no AEGIS maintenance that cycle) stays resolved after a rollback.
     **0.6.1 has no effect on craft custody:** item 1 was reverted in round 2,
     so the destruction custody reading is 0.6.0's either way and 0.6.1 parks
     or loses no craft that 0.6.0 would not (re-check R2-N3 corrected the
     earlier bullet that said otherwise). A stored `decisionSummaryRangeReason`
     with a new reason is harmless to old Functions (they overwrite it) and to
     old tabs (ignored).
   - **#666 and #672** (handback "Deploy and rollback"; risk review rounds 1
     and 2): client only. Rolling back is a Hosting revert; see item 3 for the
     persisted pointer.
   - **#645, #617, #530, #685, #686 and #684** are web-only or tooling.
     #645 changes client presentation only (`consoleShipElsewhere`); #617
     changes one scoped CSS rule and a test-tooling helper; #530 and #685/#686
     change runners, render checks, local tooling and docs; the coordinator's
     `3236e0fcc` records the CI fingerprint. A revert of any of them is a
     Hosting or no-deploy change.
5. **The 0.6.0 #596 rollback precaution** (0.6.0 record, Deploy and rollback
   item 3: an attack `declared` with a stored `boardingSettlement` for its own
   `attackId`) applies only to a rollback below 0.6.0. 0.6.0 has
   `settleWolfBoarding`, and 0.6.1 does not change it, so rolling back to the
   0.6.0 floor needs no such check.
6. **Rollback route to 0.6.0.** 0.6.1 adds and removes no Function:
   `git diff fed2956a7 HEAD -- functions/src/index.ts | grep -E '^[+-]export const'`
   is empty, and the selector's manual mode names the same 255 Functions as
   0.6.0's source. So:
   - **A revert PR** into `main`: CI runs the selector from the last successful
     deployment (the 0.6.1 merge) to the revert commit, a readable range, and
     redeploys the Functions and Hosting that range reaches. Check before
     merging that its `delete_functions` output is empty; there is nothing to
     delete.
   - **A manual full deployment** (`workflow_dispatch`) runs with
     `--delete-functions-missing-from-source`; 0.6.0's source holds every
     deployed Function, so it deletes nothing.
   - The selector cannot compute the reverse delta from the release head:
     `--before 16c21b9fe --after fed2956a7` gives `baseline_ancestry=false`
     and `unknown_files=["__unreadable_diff__"]` (third run in the saved
     output), as `--before 2aaeb328f --after fe54f82df` did for 0.6.0.
   - Stored 0.6.1 data is inert to 0.6.0: the new summary notes are overwritten
     or ignored (item 4), `gmClaimInFlight` is client storage only, and #660
     and #679 store nothing new.
7. **Owner questions that ship provisionally:** 660-A2 (new: the Nebula and
   Reactor admission first, and exact replays of an escort choice and a
   courier); 596-A12 (new: no AEGIS maintenance this cycle means nothing on
   AEGIS is charged; its record still reads "Provisional: chosen by the
   implementer"); and, carried from 0.6.0, 660-A1, 617-A1, 596-A8 (the Militia
   count and front line) and 596-A10 (with the 0.6.0 release review's N1
   path), plus the 0.5.99 list (679-A7's six callables, 679-A1 including the
   (2) S3 reading, 679-A3 to A5, #645 Wolf Cult S4). 596-A11 ships as reading
   (a), approved with notes by the #596 round-2 re-check; it is not owner-gated.
8. **Deploy set.** Raw selector output:
   `dow-notes/release-0601/release/validation-logs/deployment-targets.txt`
   (before the merge of `main`) and `deployment-targets-7a70864f2.txt`.
   - **Before the merge of `main`** (`--before fed2956a7… --verification-before
     fed2956a7… --after 16c21b9fe… --current-main-tip 16c21b9fe… --manual
     false`): the fallback `targets=hosting,firestore,functions`, an empty
     `function_names` (the whole Functions codebase),
     `unknown_files=["__unreadable_diff__"]`, `baseline_ancestry=false`.
     `fed2956a7`, the #688 merge on `main`, was not an ancestor of the release
     head: the integration branch started at `05d87cb78`, the #688 head, and
     never merged `main`'s merge commit. This was not a changed rules file.
   - **After the merge of `main`** (`7a70864f2`, which changes no file:
     `05d87cb78` and `fed2956a7` have the identical tree `c4a15c0f4`), the
     briefed command reads the range. On `7a70864f2` and again on `1cc458675`:
     `targets=hosting,functions`, **177 Functions** (`function_names`, the
     same list on both heads), `delete_functions=` (empty), `unknown_files=[]`,
     `baseline_ancestry=true`, `documentation_only=false`. `firestore=true` in
     that output selects a verification step, not a deploy target (as the #596
     review noted). Of the 255 Functions in source, 78 are not deployed and
     keep their 0.6.0 code. The 177 are exactly the union of the #660/#679
     lane's 170 and the #596 lane's 22 (`comm` of the lanes' selector
     outputs). Selection reasons overlap: 169 Functions reach
     `functions/src/actionAdmission.ts`, 24 reach changed entrypoint
     declarations (the #596 summary, range and AEGIS charge helpers; 8 of
     them only that way), 16 reach `functions/src/wolfEscortRange.ts` and one
     reaches `functions/src/ancientStationReactorCallable.ts`. Expected
     batches: 18 Functions batches, then Hosting (19).
   - **What CI will select.** The Deploy workflow takes `--before` from the
     last successful deployment (`fed2956a7`) and `--after` from the new
     `main` tip. The release PR's merge commit has `fed2956a7` as an ancestor
     and the release head's tree, so CI should select the range above; that
     is inferred, not observed, so the Deploy run's `targets` and
     `DEPLOY_ONLY` are checked after landing. A later release-branch commit
     that touches only documentation or `config/render-performance-baseline.json`
     adds nothing (classified with `classifyChangedFiles`); one that touches
     `config/player-copy-contract.json` would add every target, as in 0.6.0.
   - **No rules or indexes change:** `git diff fed2956a7 HEAD --
     firestore.rules firestore.indexes.json storage.rules firebase.json` is
     empty (`storage.rules` does not exist in either revision). If the
     fallback ever deploys Firestore, it republishes byte-identical rules and
     indexes, as 0.6.0's Firestore batch did.

## Tests added, changed, skipped or deleted, and why

Every functional change has a failing test committed before its code, with the
failure observed, except where stated below; the handbacks list each red
result. No unit, Functions or rules test was skipped or deleted. One render
leg was retired (#530, the 620 Blacksmith stale-recovery leg, below).

**Not test-first (recorded, not rewritten):**

- **Review-added pins and guards**, each credited only with its mutation kill
  or as a guard:
  - #660/#679 round 2: `c59b577bc` (probe PC; C2, C3, C5), `b8462dc34` (PE3,
    NB3; E3, E5, E6) and `a528dfa6d` (PR3, PR4, PR5; R3, R4, R5), green at the
    head;
  - #596 round 2: `44b6baa17` (custody C1–C5, C5b, C7, C8 pass; the corrected
    C6, C6b, C9 were red for B2), `ef295fda2` (A1–A8, N2, N2b, N3b, N4 pass;
    N1 and N1b red for B4), `dd66c5616` (CL1, CL2 pass; four operator-reason
    rows red for B4); round 3 `2a0109d83` (CL3, green at the head, red under
    MCL8);
  - #666/#672 round 2: `63ee0c4fc` (NS1, NS2) and `9bb43ad9a` (the review's
    P0–P15), passing at the base; round 1 guard `42cb0721f` (kills the
    "adopt any instance for this uid" mutant).
- **Rendered acceptance added after its fix:** #645 `7aa717851` (its first
  run, on the pre-header code, failed all 18 views on 0000, which led to red
  `f76ab578b` and fix `cdb9863dd`); #596 `31109ec76` and `673962d78` (the lane
  render, after `3f780ec2a`) and `019427f13` (render copy checks after
  `cacc7f6e2`; the unit red is `387141a2c`).
- **Base-versus-fixed checks, not test-first:** #685/#686's before-and-after
  runs of each migrated contrast check (the base harness at `05d87cb78`
  against `efcab0d9a`); #660's re-verification of #679 S3 by mutant (no code
  change); #617's re-run of the 0.5.98 `/brief` check.
- **Tooling** (#530, #685, #686, #617) is red-first where a pure rule exists:
  `7dcc69296` (heavy-run), `f06b37ef9` (native runner checks), `458df528c`
  (lapse render), `0b56ba850` (preflight pin), `1d498e243`, `bbbe94034`,
  `c9e3383fb`, `7b3f60cb6` and `2aa65db61` (#685/#686), `e08da0eef` (Vite
  leak). The heavy-run niceness fix `320644d90` was shown red by the existing
  in-lane test under `nice -n 19`, with no new commit. The Blacksmith repin
  `2ab5f66a8` cites its race-diagnosis log, not a red test. #530's P637 red
  `8b7889956` is reverted by `e6c2a3715` (no net change; the pako dependency
  waits on the owner).

**Corrected own assertions, each in a test commit:**

- #660 `adc2160a0` (its own round-1 courier row from `a16bb174a`: the other
  member asserted as `permission-denied` with its line, and the departing
  member moved with both groups rewritten; the re-check judged it legitimate
  and stronger) and `52c4cb715` (lint in its own escort row).
- #666 `e18bf43e9` (its own RN1 row from `ea771e0bd`: "Note not sent" →
  "Note may not have been sent", red; review B1, judged legitimate) and
  `fe9f048c0` (lint in two of its own tests).
- #596 `cc48b0ef3` (its own two Leave rows from `bec879785` now pin the 0.6.0
  hold, after the item 1 revert) and the first half of `387141a2c` (its own
  round-1 Executive Officer row from `4672fd9f7` now pins the correct copy and
  that no Admiral is named, red).
- #685/#686 `a991357ec` (the guard exempts the module's own `.d.mts`),
  `adc7abe62` (async fixture git helper), `0ce301a60` (its own regex) and
  `6323ece0c` (fixtures ignore global git config, N8).

**Existing tests changed** (tests on `main` at `fed2956a7`):

- **#660/#679** `0da940f5e`: the #679 Nebula row "refuses another ship's crew
  inside the window and after the deadline…" now expects the crew refusal
  after the deadline too, not the phase line (red). Reason: #660 admits the
  crew first; the deadline claim for the AEGIS crew stays pinned by other rows.
  The reviewer judged it legitimate. `8d60a3f2c`: the
  `HOLD_HELPER_CALLED_BY_DESIGN.sendScoutTaxiCourier` reason string in
  `commandReceiptAdoption.test.ts` is reworded (review B3); the assertion is
  unchanged.
- **#645** (coordinator: copy only): `f3fa402ae` (ECM Device pins "Shepherd
  group pursuit" → "Shepherd pursuit"; `CandidatePreparationPanel.test.tsx`
  "begins in any fleet group." → "begins anywhere in the fleet."),
  `da8b6c243` (`GmMutinyRecovery.test.tsx` matches "Gorgoneion Captain", not
  the role id) and `f3d8ddf62` (`FleetSystemsWorkspace.test.tsx` matches the
  owner "Refinery 124 P.D.F. Colonel", still case-insensitive). Reason: #645
  retires the "group" wording and the raw ids these pins asserted.
  `f3d8ddf62` landed after its fix `173ab5b06`; the per-slice runs missed it
  and the wider run found it.
- **#596:**
  - `c688630fc`: `wolfEscortRange.test.ts` "waits for both assigned escort
    owners…" expects the waiting bundle to name `pdf-escort-fighter-wing`
    too; strictly stronger. It landed after its fix `e20871b3d`, found by the
    first full `test:functions`; the reviewer judged it legitimate.
  - `f49972482` limited the offline-operator row's "goes on without the AEGIS
    weapons" assertion to the Admiral; the reviewer judged it not legitimate
    (B1), and `7ff3c1925` reverts it, so that row is as on `main`.
  - The second half of `387141a2c`: the support-only `it.each` row's Executive
    Officer value changes from the 0.6.0 copy (an Admiral at the AEGIS console
    then assigns those hits) to the server assigning them itself, and adds
    "not An Admiral" (red on the old copy). Reason: review N1, probe X3.
  - `019427f13`: the existing `scripts/prompt-596-gm-range-section-render.mjs`
    check `supportWaitSaysWhatFollows` follows the same copy and refuses
    "An Admiral" (in a tooling commit with the lane render's port).
- **#666/#672** `206e436b7`: `WolfCommanderAmnestyPanels.test.tsx` "shows the
  committed address when the initial private read loses its authority
  checkpoint" queues the outdated read three times (the whole budget) instead
  of once, with a 3 s timeout; the same assertions. Green on base and fix; the
  reviewer judged it legitimate and no weaker, and it now pins the budget.
- **#685/#686 migrations** (test-only, reviewed NOT A WEAKENING WITH NOTES):
  `d9bee5a1a` (`prompt-596-range-wait-render.mjs`), `c0abb44bd`
  (`…boarding-settlement-render`), `077232efb` (`…boarding-lapse-render`),
  `c15df32ff` (`…docked-craft-panel-render`), `7f17d06c6`
  (`…gm-range-section-render`), `da15283b6` (`prompt-681-gm-wolf-clue-render`),
  `4309748d3` (`test-typography-browser.mjs`) and `efcab0d9a`
  (`console-large-text.browser.test.mjs`) read colours through
  `scripts/render-contrast.mjs`. One semantic change: the old checks took the
  first ancestor with alpha 0.95 or more as the ground, and the shared module
  composites every translucent layer down to the first opaque one. No verdict
  changed. Ratios rose where the old check skipped darkening layers (the GM
  stack's 94%-alpha `.gm-event-alert` over the 3% amber tint over the opaque
  panel; settlement 6.34 → 6.61, amber alerts 7.39 → 7.70) and fell where it
  ignored a tint over the opaque ground (lapse 6.34 → 6.15); none crosses 4.5.
  The reviewer matched every moved figure to the screenshots (N1 corrected the
  handback's first explanation).
- **#530** (reviewed NOT A WEAKENING WITH NOTES on `8aa50f003`):
  - `b62caffc6`: `scripts/test-pc09-authenticated-recovery.emulator.mjs` fails
    a member read with no Maliades state as a named assertion (it was a
    `TypeError`) and writes diagnostics on failure; the dice assertion is
    unchanged. `scripts/test-pc10-3-all-player-disconnect.emulator.mjs` waits
    up to 60 s for either returning member's recorded 200 since the handoff,
    with the same filters and the unchanged "opened once" checks. Reason: the
    0.6.0 S9 follow-ups.
  - `458df528c` and `aa8789f13`: the lapse render fails a view with no
    contrast reading (red: 12 views unmeasured) and measures a target that is
    itself a text element; stricter only.
  - `0b56ba850`: `scripts/proof-tooling-ci.test.mjs` pins two more files in
    `test:proof-preflight` (red on the old list); a tightening.
  - `2ab5f66a8`: `scripts/prompt-620-render-blacksmith.mjs` measures only
    after the app's own resume is answered and applied (bounded at 30 s; it
    fails, never skips), and retires its stale-recovery and retry leg against
    `src/routes/ShuttleConsole.test.tsx` "keeps an eligible Blacksmith
    selection and waits for the newer live projection before explicit retry"
    (two mutations of `ShuttleControl.tsx` fail it). The leg could not hold:
    the production listener's 401 demotes the console. The retry state's
    layout has no rendered check now (review N1, next batch).
- **#617:** no existing assertion changed. `e08da0eef` adds a test to
  `src/config/typographyViteServer.test.ts` and changes only its import line;
  `8656bbbee` only adds to `scripts/console-large-text.browser.test.mjs`.
- **Import-only edits** (no assertion changed): `70fea2b2b` and `aac68d39d`
  (`describe` added to the vitest import), `63ee0c4fc` (a type import).

**Mechanical check.** `git diff --name-status --diff-filter=M origin/main
16a178e85 -- '*.test.*' 'scripts/*'` lists 44 files; by `git diff --numstat`,
27 have deleted lines and the other 17 only gain lines. Each deletion:

| File | Deleted | Commits and reason |
|---|---|---|
| `functions/src/ancientStationReactorCallable.test.ts` | 1 | `70fea2b2b`, import |
| `functions/src/commandReceiptAdoption.test.ts` | 2 | `8d60a3f2c`, reason text |
| `functions/src/nebulaJumpCallable.test.ts` | 3 | `0da940f5e`, pin |
| `functions/src/wolfAttackRangeCallable.test.ts` | 1 | `aac68d39d`, import (`52c4cb715` edits the lane's own row) |
| `functions/src/wolfEscortRange.test.ts` | 2 | `c688630fc`, pin |
| `scripts/console-large-text.browser.test.mjs` | 63 | `efcab0d9a`, migration |
| `scripts/local-ci-handoff.mjs` | 1 | `3236e0fcc`, the fingerprint value (not a test) |
| `scripts/prompt-596-boarding-lapse-render.mjs` | 22 | `077232efb`, migration; `aa8789f13`, #530; resolved in `8aa50f003` |
| `scripts/prompt-596-boarding-settlement-render.mjs` | 21 | `c0abb44bd`, migration |
| `scripts/prompt-596-docked-craft-panel-render.mjs` | 21 | `c15df32ff`, migration |
| `scripts/prompt-596-gm-range-section-render.mjs` | 23 | `7f17d06c6`, migration; `019427f13`, N1 copy |
| `scripts/prompt-596-range-wait-render.mjs` | 15 | `d9bee5a1a`, migration |
| `scripts/prompt-620-render-blacksmith.mjs` | 69 | `2ab5f66a8`, repin and retired leg |
| `scripts/prompt-681-gm-wolf-clue-render.mjs` | 21 | `da15283b6`, migration |
| `scripts/proof-tooling-ci.test.mjs` | 1 | `0b56ba850`, preflight pin |
| `scripts/test-pc09-authenticated-recovery.emulator.mjs` | 1 | `b62caffc6` |
| `scripts/test-pc10-3-all-player-disconnect.emulator.mjs` | 4 | `b62caffc6` |
| `scripts/test-typography-browser.mjs` | 28 | `4309748d3`, migration |
| `src/components/CandidatePreparationPanel.test.tsx` | 1 | `f3fa402ae` |
| `src/components/EndeavourEcmDevicePanel.test.tsx` | 6 | `f3fa402ae` |
| `src/components/EndeavourEcmDeviceView.test.tsx` | 2 | `f3fa402ae` |
| `src/components/FleetSystemsWorkspace.test.tsx` | 1 | `f3d8ddf62` |
| `src/components/GmMutinyRecovery.test.tsx` | 1 | `da8b6c243` |
| `src/components/WolfCommanderAmnestyPanels.test.tsx` | 2 | `206e436b7` |
| `src/config/typographyViteServer.test.ts` | 1 | `e08da0eef`, import |
| `src/lib/fleetGroupService.test.ts` | 1 | `63ee0c4fc`, import |
| `src/routes/GmConsole.test.tsx` | 2 | `387141a2c`, N1 (`f49972482` is reverted by `7ff3c1925`) |

Lane-internal changes to rows a lane added itself (`adc2160a0`, `cc48b0ef3`,
`e18bf43e9`, `52c4cb715`) show as additions against `main`.

**Changed in the release branch:** no test, runner or render check.
`1cc458675` changes only the P637 baseline configuration and its document
(see [Release metadata](#release-metadata)).

## Native proofs carried from the lanes

From each handback's latest round and its review. Heads are the lane commits
named in the logs.

- **#617 timers (`8749ca8d7`).** No native runner: `proofs:affected` reported
  "Native proofs affected: none", with `console-large-text.browser.test.mjs`,
  `typography-vite-server.mjs` and `src/index.css` judged by hand. On the fix
  build: the full console large-text gate 279/279, "WebKit: 106 ran, 0
  skipped"; `test:typography:browser` passed; the S3 red (2 of 2 failing on
  the base build, WebKit ran) and green (6 of 6, WebKit 3 ran) runs; the Vite
  leak test red 3/3, green 5/5; `npm test` 13,073. Rendered S3 evidence at
  320, 390, 1440×900 and 844×390, default and 200% text, both engines. The
  legend-overflow scene passed on the base build in both engines, so it was
  not committed. Ticker and native runners waived: the new rules are scoped to
  `.jump-drive__header`.
- **#645 raw values (`64c592f0f`).** `proofs:affected`: no native proofs; one
  render script and 14 client files not analysed, judged by hand. The lane's
  `prompt-645-other-part-console-render.mjs` passed 18/18 in Chromium and in
  WebKit on `7aa717851` and again on the merged `64c592f0f` (320×740,
  1440×900, 844×390, default and 200% text; smallest reading 12.48 px; Back
  takes keyboard focus). Its first run, before the header fix, failed all 18
  views on 0000. The shared-helper renders `prompt-645-aboard-ship-render.mjs`
  (24/24) and `prompt-645-passenger-console-truth-render.mjs` (120/120) passed
  in Chromium on `7aa717851`. Ticker waived (no chrome, projection or global
  style change). `npm test` 13,092.
- **#660 and #679 (`24729213d`).** `proofs:affected`: 5 changed callables
  (`attemptNebulaJump`, `commitWolfEscortRangeActionChoice`,
  `contributeAncientStationReactor`, `getWolfEscortRangeActionChoice`,
  `sendScoutTaxiCourier`), 66 runners and 19 write paths not analysed (85
  entries); the reviewer's run gave the same list. The 10 runners that call a
  changed callable all passed (rc=0):
  - on `52c4cb715`: `test-pc10-6-nebula`, `test-pc10-5-station`,
    `test-pc06-scout-taxi`, `test-pc10-8-capybara`, `test-pc07-split-http`
    (45 s) and `test-pc09-composed-attack-http` (428 s; attempt 1 of its dice
    retry was a precondition miss);
  - on `25efcdcb5`: `test-pc10-split-wolf-attack` (118 s),
    `test-pc09-authenticated-recovery` (168 s), `test-pc08-composed-attack-http`
    (158 s) and `test-pc09-aftermath-branches-http` (326 s).

  `52c4cb715` holds the final Functions code: the merge after it changed no
  Functions file, and round 2 changed tests and text only, so no native rerun
  was made in round 2. The first batch's summary also records two launches
  that failed at once (rc=1, 0 s): `test-pc07-split-http.mjs` and
  `test-pc09-composed-attack-http.mjs`, started with plain `node` without
  their evidence directory and app URL. Both reran with rc=0 through the lane
  copy of the S9 driver, and the list above gives only the reruns (round-1
  review NB5). Waived, with reasons: the command-receipt emulator files (their
  case table names none of the five); the other 54 runners and the browser
  members (they call none of the five, or reach them through an unchanged
  client, and every success-path write is unchanged); the 19 unanalysed
  writes (unchanged code). The reviewer judged the waivers sound. No rendered
  evidence: no client file changed. #679 S3 was re-verified, not rebuilt: the
  old-condition mutant fails its row, and the #679 block passes 12 of 12.
  Functions 7,653 (round 2); `npm test` 13,115 (round 1).
- **#685, #686 and #684 (`806c65ef8`).** `proofs:affected` listed the six
  render scripts. Every migrated contrast check ran before (base harness,
  identical to `05d87cb78` apart from new unit-test files) and after
  (`efcab0d9a`, clean worktree), both engines, row 1: the six 596 and 681
  renders, `test-typography-browser.mjs` and the console large-text contrast
  tests. No verdict changed; per-view numbers moved both ways because the
  shared helper composites translucent layers (the reviewer checked each
  moved number against the screenshots). The renders were not repeated after
  the merges into `90e41b8f3` and `806c65ef8`; round 2 changed no check
  script (the module change is comments only). `npm test` 13,101 (round 1);
  focused unit tests 75/75 (round 2). `lane:evidence` on `806c65ef8`:
  `RESULT: PASS, 1 SKIPPED (private source 7-word runs)`, because the library
  was configured only after the lane's run.
- **#530 runners (`8aa50f003`, same tree as `4e79022f4`).** `proofs:affected`
  listed `prompt-596-boarding-lapse-render`, `test-pc09-authenticated-recovery`
  and `test-pc10-3-all-player-disconnect`, with six files not analysed
  (`package.json`, the heavy-run module and its test, the native-runner-checks
  test, the Blacksmith render and the preflight test), covered by
  `test:proof-preflight` (185) or the Blacksmith run.
  - PC09 authenticated recovery: 4 valid runs; 2 passed (one on the merged
    `4e79022f4`) and 2 failed at the dice assertion (now line 495, 0 P.D.F.
    losses). None reached the old line-562 failure; its cause is not
    reproduced. A fifth run was stopped by the integration merge and is not
    evidence.
  - PC10.3 all-player disconnect: passed on `0e92ad221`, before the
    integration merge. The runner, helper and harness are byte-identical since
    (review N5), but it has not run on the merged product tree; the release
    brief puts it in the always-run list.
  - Boarding lapse render: red on `458df528c` (12 views unmeasured), green on
    `aa8789f13` (108 views, lowest 6.34:1), and on the merged `4e79022f4` 108
    views each with a reading, lowest 6.15:1 (the declaration-deadline line
    6.15:1 in all 12 of its views; lower than 6.34 because of #686's
    compositing, still above 4.5).
  - 620 Blacksmith render: 3 of 3 passed after the repin, on `7ad0450ec` with
    the repin and retirement uncommitted (the logs' header lines); the
    committed form is `2ab5f66a8`. The retired retry leg is covered by
    `ShuttleConsole.test.tsx`'s Blacksmith retry test (11 Blacksmith tests
    passed after the merge); its rendered layout is not covered (review N1).
  - No dice-retry runner missed natively; the reviewer ran no native runner.
- **#596 attack stalls (`e260a20ca`).** `proofs:affected` (round 1): 82
  runners, 30 changed callables, 21 writes not analysed, 2 client files.
  - `test-pc10-5-attack-unheld-craft` passed on `184ac1d89` and again in round
    2 (row 8): Dione destroyed, the Press shuttle parked on AEGIS without
    custody, the attack resolved; in round 1 it also drove the new AEGIS
    reading (every fighter bay recorded `uncharged`, targeting went on).
  - `test-pc10-7-battlesheet-admiral` passed on `184ac1d89`.
  - `prompt-596-range-wait-render.mjs` with `PROMPT_596_ONLY=B` passed on
    `632ef6be6` (the `:448` check `eoWaitSaysRangeGoesOnAfterSeatRelease`);
    the reviewer had ruled the lane's round-1 waiver of it wrong (B1).
  - `prompt-596-gm-range-section-render.mjs` passed on `82135b2b3`; its first
    attempt on `632ef6be6` timed out at "GM joined".
  - The lane's own `prompt-596-attack-stalls-render.mjs` passed on `8f9fbaa16`
    (36 views, lowest 7.7:1, 9.43:1 and 11.16:1 by view; smallest fonts 10.4,
    14 and 11.52 px), after two attempts that timed out at the 30 s "GM
    joined" wait (cause unconfirmed). The summary and note fields in this
    render are injected with the Admin SDK in the 0.6.1 shapes (a disclosed
    shortcut).
  - The other 79 runners were waived (reach only by module-level path match;
    the behaviour change is confined to the AEGIS charge reading, the GM-only
    note and the waiting bundle's extra field). The reviewer agreed, except
    the range-wait render (above); `test-pc07-full-attack-http.mjs` and
    `test-pc10-split-wolf-attack.emulator.mjs` stay optional.
  - Round 3 changed one unit row and docs: no native run. Functions 7,690 and
    `npm test` 13,221 on `632ef6be6`; `lane:evidence` PASS on `8f9fbaa16` and
    `e260a20ca`.
- **#666 and #672 (`8fbd808f4`).** `proofs:affected` listed only
  `test-pc10-3-projection-reconnect` (three client files not analysed). It
  passed 23/23 on `fe9f048c0` and again on `8fbd808f4`.
  `test-gm-facilitator-responsibility.emulator.mjs`, which the tool does not
  list, passed on `8fbd808f4` at the reviewer's request (HTTP checks, and
  Chromium and WebKit legs with 3 amnesty reads each and no alerts).
  Rendered, real app shell, both engines:
  - the round-2 note probe on `8fbd808f4`: the first send commits and only its
    reply is lost; on a hold that ends live, both sends carry the same request
    id and the note is stored once; on a hold that ends offline (Chromium and
    WebKit at 1440×900), the resend replays the same id and the note is listed
    once; the notice reads "Note may not have been sent: …" at 19.2 px with
    200% text, 16.86:1. Chromium at 320×844 with 200% text measured the notice
    only once live again (the reply failure landed after the 1.3 s held
    window, in both runs); WebKit covers the held layout at that size;
  - the GM claim reload probe (round 1): on the base, `gmInstance` is null
    after the reconnect and `#/gm` bounces to `#/console` in both engines; on
    the head, the server's instance is adopted and `#/gm` stays.

  `test:ticker:browser` passed in round 1 (`f499d3963`) and was not rerun in
  round 2. The amnesty panels have no browser runner or rendered check.
  `npm test` 13,208 on `8fbd808f4`; `lane:evidence` PASS.

## Follow-ups

Not built here; each is folded into its ticket.

- **#660 and #679.**
  - What shipped: `attemptNebulaJump` settles the crew and part admission
    before the receipt and a new command meets it first;
    `contributeAncientStationReactor` checks the Station's part first (the
    malformed-Station line stays first, the separate "must be liberated" line
    is gone); `commitWolfEscortRangeActionChoice` checks host usability only
    for a new command, and `getWolfEscortRangeActionChoice` keeps that check
    through `requireWolfEscortActor` with the same refusal;
    `sendScoutTaxiCourier`'s replay checks only the saved visit and scan
    against the request, actor and origin part. An exact retry still replays
    first in each.
  - 660-A2 is provisional, pending the coordinator and the owner.
  - Round-2 notes: NB4 (the older courier rows at `:513`, `:524-546`, `:547`
    and `:584` of `scoutTaxiCommunicationCallable.test.ts` assert only
    `toThrow()` or `failed-precondition`, and `:547` and `:584` move only the
    player document; assert exact codes and messages when next touched). The
    `actorAfterReceipt` wording: "a reconcile" should read "a reconcile of a
    committed courier", since a reconcile of an uncommitted request has no
    saved visit. The handback table calls `810ea7d43` "code comments", though
    one of its two changes is that admission text.
  - Handback follow-ups: (1) an admitted Nebula crew member of a mutinous or
    closed ship now hears their own ship's state before the phase; (2) the
    Reactor's "must be liberated" line is gone, and could return for a fleet
    that never split at the cost of a fleet-part read, if the owner wants it;
    (3) a courier replay after a part rejoin that renames the group is
    refused rather than replayed (fails closed; predates the lane for
    reconciles); (4) still open from the 0.6.0 census: R2-N4 (Voyage 33
    replays re-check the host's mutiny), the maintenance branch, R2-N3 (a
    corrupt cycle reads the docked ship's phase before the part check) and A3
    (a taxied reader whose anchor ship is in another part); (5) the #679 S3
    box waits on the owner's ruling on 679-A1 (2).
  - Review observations (no action): Nebula replays now also do the crew and
    part reads in their transaction; an escort replay after mutiny now reaches
    the post-transaction reconciler, as other replays already did; C4 (the
    courier's saved-scan binding) survives and is equivalent in practice.
- **#596.**
  - 596-A11 as corrected in round 3 (R2-1): only a Leave by the craft's
    printed owner holds the boarding that destroys its host, with the custody
    remedy (Reclaim control when nobody holds the owner's role, Hand off
    control otherwise; re-check probes R1 to R3). A departed player who only
    holds a craft whose printed owner is seated keeps it, as in 0.6.0 (R4).
  - Item 1 (treating a player who used Leave as gone) was reverted in round 2:
    the server writes no Leave marker, and a dropped roleless player reads the
    same, so the round-1 inference cost such players their craft (review B2).
  - The Leave marker: `disconnectFromSession` writes it and a rejoin clears
    it, so a destruction can treat a player who left as gone and item 1 can be
    done again (a callable change). R2-N1 belongs with it: a departed holder
    who is not the printed owner keeps the craft; whether the facilitator can
    then reclaim that retained craft is untested.
  - R2-N2: with no current Executive Officer, the "Range held on a support
    record" section waits until an operator is seated (re-check O1); option:
    show it from the note beside an operator reason.
  - N2: the escort and fighter waits name one holder at a time, because the
    escort collector returns at the first waiting source.
  - N3: a range held on an unreadable or later-dated AEGIS maintenance record
    has no facilitator message (also handback follow-up 1 and 596-A12's
    limit).
  - Handback follow-ups: a range held on a support record has no facilitator
    remedy (no Re-check at a range, no settle); other unsettled support state
    (two current Recyclers, a Maliades or fighter state that does not read)
    holds with the general reason and no message, as in 0.6.0 (from B4); the
    PC10.5 limit "only the Wolf attack finalization parks unheld craft" is
    stale since #611, and the 10-run stall soak stays out of scope. Follow-up
    4 (`hasLeftSession`) is moot since the revert (R2-N3).
  - Rollback note: a range that went on uncharged stays so after a rollback;
    0.6.1 has no effect on craft custody (see Deploy and rollback).
  - 596-A12's review state still reads "Pending the lane's independent risk
    review"; the review approved the lane with notes.
- **#666 and #672.**
  - The `gmClaimInFlight` pointer, `{sessionId, uid, instanceId}`: persisted;
    set before the claim is sent; cleared by any thrown refusal, by
    `setGmInstance` with an instance, by `setIdentity` on a new session or
    uid, by `disconnect` and `reset`, and at the top of `logoutGmAccess`
    (N4). After a reload, `recoverGmClaimInFlight` in `connect()` adopts only
    the listed instance under the same id, session and uid, with the member
    GM on the server, the session open and GM access re-checked after the
    list; it never claims again and grants no authority.
  - **R2-2, top of the next batch:** a committed reply that lands while the
    panel is hidden but not held is still dropped, so a resend posts twice
    (pre-existing, round-1 N2; probes F and G). Repair: clear the draft when a
    committed send resolves for an unchanged `audienceKey`, and turn F and G
    into one-stored-note expectations.
  - R2-3: an edited draft is refused with developer wording ("An uncertain
    action is pending…") while an uncertain note is kept (probe H).
  - R2-4: the order of the logout clear is unpinned (N4-CLEAR-AFTER-SEND
    survives; probe P16 kills it).
  - R2-5: nothing pins that an audience change builds new actions
    (B1-MEMO-NEVER survives; probe J kills it).
  - R2-6: the attempt's lifetime rests on `useMemo`; a `useRef` or lazy
    `useState` holder keyed on `audienceKey` would guarantee it.
  - P17: a claim reply that arrives after a logout still installs the GM
    instance while GM access stays cleared (pre-existing since `7bd9f2653`;
    the server grants nothing).
  - N3: the P.D.F. relay has the same duplicate shape (its attempt is deleted
    before the post-commit guard, and a retry sends a fresh id).
  - N5: the redundant single fences (G-ME-UID, G-ME-SESSION, G-AUTH-UID,
    G-STORE-SESSION, G-GMNULL, G-PTR) survive alone; their pairs are killed;
    G-GEN has no observable effect. Accepted.
  - N6: the amnesty hook's cleanup lines (A-TIMER, A-CURRENT) are unpinned
    (pre-existing), now for the Commander and captain panels too.
  - N7: N-PRED-WIDE and N-RN1-ANYGUARD survive; benign.
  - Handback follow-ups: the live-panel transport-failure copy is
    developer-flavoured; after the GM recovery the device lands on Roles
    rather than `/gm` (the GM link is restored). Evidence label: the round-1
    `rendered/head-chromium/320x844-root32-held*.png` captures show the old
    copy and are not round-2 evidence.
- **#686, #685 and #684.**
  - Shipped: `scripts/render-contrast.mjs` is the one colour parser for
    render checks (reads `rgb()`/`rgba()` in comma and space forms,
    `color(srgb …)`, hex and `transparent`; throws on anything else; composites
    translucent layers to the first opaque one), and
    `src/renderContrastGuard.test.ts` refuses inline parsers under `scripts/`.
    Eight checks migrated; no verdict changed. N1: ratios rose where the old
    check skipped translucent layers that darken the ground (`.gm-event-alert`
    at 94% alpha over a 3% amber tint over `#080f14`), not where it "treated a
    near-opaque panel as opaque"; corrected in the handback.
  - `npm run lane:evidence -- <base> [--library <dir>]`: five sections
    (proofs:affected, private-source 7-word runs, commit messages,
    `git diff --check`, existing tests modified), each PASS, FAIL or SKIPPED;
    since round 2 the RESULT line names any SKIPPED section (B1).
  - The private-source library is now configured locally through
    `git config dow.privateSourceLibrary` in the primary checkout's
    `.git/config`, shared by every worktree and not committed (coordinator,
    2026-12-10T02:17:39Z; `lane:evidence` then read "Library from git config"
    and PASS).
  - The draft integration PR practice (`docs/AGENT_EXECUTION_POLICY.md`
    "Draft integration PR"): opened at the first lane merge (#689 here), never
    auto-merged or labelled, CI auto-fix off, `verify` read before the next
    merge and a red result routed to its lane, closed when the release PR
    lands. Each push to the integration branch cancels the running `verify`
    (CI concurrency; the run on `74f29ef31` was cancelled by `5dc807b96`), so
    merges faster than one `verify` (about 60 minutes) get no verdict of their
    own; batch merges or accept cumulative verdicts (a #684 note).
  - Next batch: N4 (guard bypass shapes: `new RegExp`, a `slice`/`split`
    parser, an unlabelled digit match, `/[0-9.]+/g`, constants on `*`
    continuation lines, a canvas repaint; stronger rule: any script that reads
    computed colours for a numeric check imports the module); N7 (print a
    count, not file names, for unreadable library files); N9 (a unit case for
    the order of two translucent layers); N10 (a view with no measured text
    scores Infinity and passes; the ancestor walk ignores background images,
    pseudo-elements, ancestor opacity and non-ancestor overlays); N11 (run
    before-runs from a separate clean checkout).
  - Handback follow-ups: the console large-text contrast tests record only
    failures, not each lowest ratio; #684's per-merge `verify` and routing are
    coordinator procedure from now on; the blue-probe quirk in
    `measureBlueTextContrast` is preserved.
- **#530.**
  - Shipped: `node scripts/heavy-run.mjs [--label …] -- <command>` (a mkdir
    slot with an owner file, waits for a 1-minute load under 8, runs at
    niceness 19, forwards SIGINT, SIGTERM and SIGHUP, releases its slot on
    exit, 127 for a command that cannot start; 7 tests in `test:proof-preflight`;
    documented in "Heavy runs share a local limit"). The PC09 diagnostics: a
    member read with no `maliadesState` fails a named assertion and writes
    `<evidence>.member-read.json`. The PC10.3 wait: `awaitRecordedSuccess`
    waits up to 60 s for either returning member's recorded 200. The lapse
    render's no-reading guard: any view with no contrast reading fails. The
    620 Blacksmith repin, with its stale retry leg retired against
    `ShuttleConsole.test.tsx`.
  - N1: no rendered check of the Blacksmith retry state; restore a rendered
    leg once the harness can hold the live state.
  - Next batch: N2 (the 620 render needs a production anonymous sign-in and
    meets a 401 listener); N3 (PC10.3's "opened once" cannot see a double
    commit within one turn); N4 (PC10.3 evidence lacks the lift time and
    `handoffStart`); N5 (PC10.3's only post-change pass predates the
    integration merge; the release reruns it); N6 (heavy-run has no
    stale-slot visibility or FIFO fairness); N7 (pin exit 127 and SIGHUP);
    N8 (heavy-run signals only its direct child); N9 (no test of the PC09
    diagnostics branch); N10 (the PC09 dice assertion at line 495 is
    intermittent: 2 of 4 valid lane runs failed at 0 P.D.F. losses; a
    candidate for the dice-precondition retry).
  - The boarding-lapse declaration-deadline line renders at 10.88 px at the
    smallest text size.
  - **Owner decision pending: pako 3.0.3 as a dev dependency for P637 gzip
    parity.** MacPorts Node 22.12 links system zlib 1.3.1 and CI's Node
    bundles Chromium's zlib (about 473 more bytes); a pure-JavaScript deflate
    gives the same bytes on every host. The install was refused, the red test
    `8b7889956` was reverted in `e6c2a3715`, and nothing landed.
- **#617.** Item 6, the WebKit 320 px settle-form legend overflow, is still
  open (not reproduced; the untried differences are the live emulator page and
  the 390 → 320 narrowing). `withViteCacheServer` closes and removes its cache
  folder the same way the typography server did and could leak the same way.
  617-A1 stays provisional. Items 1 to 3 were built in 0.5.98 and 0.5.99; their
  ticket boxes can be ticked.
- **#645.** (0) Outside a split the Press holder's member read holds no
  ship's state, so a ship console it opens may read printed defaults ("not
  shown to the Press" is a separate reading). (1) Same-part console views can
  still read 0000 without that ship's coordinate; needs the server to project
  it. (2) The union console shows printed fuel defaults for ships in the same
  part. (3) A ship that leaves play would read "in another part of the fleet".
- **Owner decisions** (recorded, not built): carried from 0.6.0: 660-A1;
  617-A1; 596-A8 (including the 0.6.0 round 3 front-line reading and a
  facilitator's mid-boarding raise); 596-A10 with the 0.6.0 release review's
  N1 path; the 0.5.99 list (679-A1, F2-Q1, F2-Q2, 679-Q3, the six 679-A7 (4)
  callables, 679-A6 item 3, 596-A4 to A7, 645-WC-A1 and S4, #681's past
  changelog runs and the private file-name citations in
  `docs/PC08_RANGE_ASSUMPTIONS.md`, #543 rotation, the PDF purge). New in
  0.6.1: 660-A2; 596-A12; the #679 S3 box (679-A1 (2)); whether the Reactor's
  "must be liberated" line returns for an unsplit fleet (#660 follow-up 2);
  pako 3.0.3 for P637 (#530).

## Release validation

All local, Node 22.12 on macOS, in the release worktree on emulator row 3,
with every heavy step run through `scripts/heavy-run.mjs` (a shared slot in
the repository's `heavy-slots`, a 1-minute load under 8, `nice -n 19`). The
CI mirror ran steps 03 to 20 on `16c21b9fe`, 21 to 38 on `c41dab962` (which
adds the merge of `main` and the assumptions doc) and 40 to 44 and the reruns
on `1cc458675` (which adds only the P637 baseline). Step 21 took a slot in
the retired `dow-notes/release-0598/slots/` folder named by the brief; every
later step used the default slot folder. The machine was shared with 0.6.2
lane worktrees running `tsc -b`, so the load at a step's start ranged from
about 1.9 to 9.7.

**Coordinator checks repeated here.** `npm run ci:fingerprint` matches
`091f3ea3…` on `16c21b9fe` (a version-only bump leaves it unchanged).
`npm run lane:evidence -- origin/main` on `1cc458675` (127 commits) passed:
`proofs:affected` listed, 0 private-source seven-word runs in the added lines
and commit messages, no closing keywords or attribution lines, `git diff
--check` clean, and 74 existing-test changes, each in a test-only commit for the
not-a-weakening review recorded under [Tests](#tests-added-changed-skipped-or-deleted-and-why).

**CI mirror** (every `verify` step in CI order):

| Step | Result |
|---|---|
| Typography release gate | 14/14 |
| Proof preflight | passed |
| PC10 base proofs | 22/22 |
| Branch cleanup, deploy batching, local CI handoff, auto-merge, tooling contracts | 39/39, 32/32, 85/85, 108/108, 84/84 |
| Roadmap, prompt tracker, coordination docs, threat model | current (751 prompts); 68/68; passed; 9/9 (8 threats, 12 controls) |
| CI fingerprint, copy consistency | match (`091f3ea3…`); passed |
| Lint, lint scripts | 0 errors (24 warnings, none new); 0 problems |
| Unit | 477 files, 5,566 tests |
| Functions | 324 files, 7,690 tests |
| Rules | 10 files, 247 tests |
| Casting build, built-site gate, font consistency | rc 0; passed; 69/69 |
| Red alert browser, PC10 base browser | 1/1; 12/12 |
| Typography browser | passed (56 PC01 cases, 7 surfaces, 8 Voyage renders, 4 viewports, both motion profiles) |
| Cycle briefing browser | 6 renders, 2 held 200% scroll checks, 6 GM access reach checks |
| Site access browser | 10/10 |
| Console large text (`CONSOLE_TEXT_REQUIRE_WEBKIT=1`) | **272/274 on `c41dab962`** (below); 272/274 on the instrumented diagnostic run; **274/274 on `1cc458675`, WebKit: 106 ran, 0 skipped**; no leaked Vite folder |
| Console notices | 1/1 |
| Ticker browser (release-critical smoke gate) | 47/47 |
| P637 render performance | **failed on v30** (raw 1,863,912 against 1,862,286); recalibrated to v31 in `1cc458675` (see [Release metadata](#release-metadata)); **passed on v31** (`1cc458675`) |
| Bundle size, Functions build, Functions artifact | passed; rc 0; verified |
| PC10.1 emulator (`test:pc10-1:emulator`) | 5/5 (1, 1 and 3) |
| `git diff --check origin/main HEAD`, PC11 live base contract | clean; 20/20 |
| Dismantling words, phone scenes (WebKit required) | Chromium 9 ran, WebKit 9 ran, 0 problems; the same |
| PC08 scene layout | 2/2 |
| `tsc -b` (typecheck) | rc 0 |

**Console large text: the facilitator's Fleet DRADIS fixture (intermittent,
not reproduced on demand).**
- **What failed.** On `c41dab962`, tests 189 and 190 (Chromium and WebKit,
  the facilitator's Fleet DRADIS dialog layout at 320 and 390 px with 200%
  text) both timed out after 20 s in the shared helper `openGmFleetDradis`
  (`scripts/console-large-text.browser.test.mjs:6266`), which waits for four
  contacts, four docked craft under the origin and the airspace clock. The
  same helper failed the draft #689's CI on `54b4e39a9` (test 263, Chromium,
  short landscape, the plot column's keyboard scroll).
- **Diagnosis.** Run alone, the two tests passed (Chromium once, then both
  engines three times), and the DRADIS subset passed 20/20 in a scratch
  worktree. A full run on `1cc458675` with the helper instrumented to dump the
  dialog on timeout (scratch copy only; the runner was not changed) passed 189
  and 190 but failed 263 and 264 (both engines, short landscape) at the same
  wait. The dump: 0 contacts, 0 docked craft, the clock present, and the
  dialog reading "DRADIS // LOCAL FIX UNAVAILABLE" and "GALACTIC COORDINATES
  // UNAVAILABLE", with the ship perspective buttons drawn. So the fixture's
  session and header applied, but no fleet plot sample was shown during the
  20 s (four 5-second sample attempts). The fixture answers
  `readFleetGroupNavigation` by replacing `callableCommandTransport.call` in
  the page, and `useFleetGroupNavigation` drops or skips a sample when the
  browser reports itself offline, when the session authority checkpoint moved
  during the read, or when the read throws. Which of these happened was not
  established.
- **Not a product finding.** Showing "unavailable" when no plot sample is
  accepted is the intended reading. Each time, both engines of a pair failed
  together, at a different pair in each full run (189/190, then 263/264), and
  never in isolation, which points to the run's timing or the machine, not to
  one view.
- **Result.** The rerun on `1cc458675` passed 274/274 (WebKit 106 ran). Every
  failed test passed on the same source. Follow-up: make the fixture's plot
  sample deterministic and report why a sample was dropped (see Proof gaps).
  The same failure can recur on the release PR's CI.

**S9 native record.** Every run is unseeded and runs alone through
`scripts/heavy-run.mjs`. Each one starts only once the 1-minute load is under
8; the load read at the start line was 1.99 to 20.1, because other worktrees
and Spotlight indexing loaded the machine and the load rises between the gate
and the start line. Everything ran on `1cc458675`, except the PC10.3
reconnect floor run on `fed2956a7`. Raw logs are in the session notes
(`validation-logs/s9/`).
- **What ran.** `proofs:affected` (on `1cc458675`, from `origin/main`) names
  73 runners, 25 writes it cannot trace, 15 files it cannot analyse and 20
  client files. Every listed runner ran:
  - the two `functions/src/*.emulator.test.ts` files it lists run inside
    `command-receipt`, which runs all three such files (109 tests);
  - the three PC10.1 runners are CI step 35 (`test:pc10-1:emulator`, 5/5);
  - `scripts/proofs-affected.mjs` is the tool itself.

  Added by hand: the brief's always-run set (including PC10.3 all-player
  disconnect on the merged tree, the release run #530's N5 asks for, and GM
  facilitator responsibility, which the #666 review asks for); the #596,
  #645, #666 and #681 render checks; and the committed #620 Blacksmith
  render. The 25 untraced writes are in the command-receipt envelope, the
  Wolf attack, range, escort and boarding steps, the Reactor and the debrief,
  and every runner that reaches them ran. The 15 unanalysed files are tooling,
  the package files and the renders and gates that the CI mirror and this
  list ran. The 20 client files are covered by the browser-member runners,
  the renders and the CI mirror's browser gates.

| Runner | Result | Time | Notes |
|---|---|---|---|
| Split Wolf attack, PC10.5 attack unheld craft, **PC10.3 all-player disconnect**, PC10.3 projection reconnect, GM facilitator responsibility | pass | 127 s, 62 s, 216 s, 44 s, 111 s | PC10.3's first pass on the merged tree (#530 N5) |
| PC09 authenticated recovery, PC08 boarding carryover, PC08 DRADIS shuttle airspace (HTTP) | pass | 592 s, 178 s, 471 s | the PC09 dice line did not miss |
| PC07 clock, PC07 unavailable EO and Press, PC07 split, PC09 positive, PC11 launch | pass | 175 s, 122 s, 53 s, 244 s, 93 s | — |
| PC10.6 nebula, PC10.5 station, PC06 scout taxi | pass | 17 s, 717 s, 136 s | — |
| PC09 composed attack, PC08 composed attack, PC09 aftermath branches (HTTP) | pass | 257 s, 161 s, 187 s | — |
| #596 range wait render (scenarios A and B), GM range section, boarding lapse, docked craft panel and boarding settlement renders | pass | 574 s, 87 s, 159 s, 80 s, 178 s | — |
| **#596 attack stalls render** | **failed in setup; passed on run 2** | 206 s; 94 s | below |
| #681 GM Wolf clue render | pass | 95 s | the receipt's machine ids wrap at some sizes; the runner records these and does not fail on them, by design |
| #645 other-part console render, Chromium and WebKit | pass | 31 s, 34 s | — |
| #666 note render (both engines; 320 px at 200%, desktop, short landscape, and an offline end) | ran | 120 s | below |
| #620 Blacksmith render | pass | 14 s | 8 views and the return route; the first pass of the committed script found (0.6.0 waived it as stale) |
| Command receipt (the three `functions/src/*.emulator.test.ts` files) | pass | 47 s | 3 files, 109 tests |
| **PC10.3 reconnect** | **all 3 subtests pass; the teardown hangs, on 0.6.0 too** | 1,894 s; killed after 3.5 h; floor 26 min | below |
| 34 other `proofs:affected` runners | pass | 10–705 s | the list below |
| Base game, Capybara default, Capybara STAYS | pass | 2,730 s (after a 240 s slot wait), 2,325 s, 1,974 s | the facilitator closed the base game session after the final cycle's debrief |

The 34 other runners:
- the P station producer auth proof;
- #617 live large text;
- 623 contention;
- PC05 jump concurrency;
- PC06: demo, fleet groups, jump system, maintenance refuel, mission
  transaction, Starlight refuel, voyage host sync and voyage maintenance;
- PC07: airspace, full attack, maintenance matrix and navigation;
- PC08: union shuttle proof;
- PC09: crisis election, DRADIS recovery and threats;
- PC10.1: explorer discovery and scientist proof;
- PC10.2: attack scrap, Boa reclamation and wing mission;
- PC10.3: attack reconnect, mission privacy, mission reconnect, private
  audiences, role reassignment, stale actions and station loss;
- PC10.6: Ring v1;
- PC10.7: base sparse (705 s), Battle Sheet Admiral and craft;
- PC10.8: Capybara isolation and sparse.

**Failed runs and their diagnoses.** No failure points to a defect introduced
by this release. No runner was changed to make a rerun pass.
- **#596 attack stalls render, run 1:** it failed in setup, before it measured
  anything. In WebKit, the facilitator's page waited 30 s for "GM joined"
  (`prompt-596-attack-stalls-render.mjs:172`). The runner's own state had
  already read the facilitator's role as GM with a live connection. The
  runner's screenshot shows the page on Roles, with the "GM join" panel still
  offering Join as GM and the fleet notes panel open over it. This is the
  "GM joined" setup miss that the 0.6.0 record (GM range section, first run)
  and the #596 lane (two renders) also hit, cause unconfirmed. Run 2 passed
  with no change.
- **PC10.3 reconnect: a teardown hang, pre-existing.**
  - On `1cc458675`, run 1 and run 2 both passed L1.1, L1.2 and L1.3 and wrote
    their evidence. Then the runner's `after` hook did not finish:
    - Run 1 sat at 0% CPU for 30 minutes, with its Vite server still up, so
      it stopped before `app.stop()`, in the fixture's `recursiveDelete` of
      the session or in `db.terminate()`. I stopped it (rc 1).
    - Run 2 hung for 3.5 hours until its parent task ended (SIGTERM, rc
      143).
  - In both runs, the browsers' `readFleetGroupNavigation` samples (a
    read-only transaction) aborted with "10 ABORTED: Transaction lock
    timeout" after 16 to 20 s: 5 in run 1 and 13 in run 2. They aborted
    after the last subtest, while the cleanup deleted the session.
  - **The floor fails the same way.** At the 0.6.0 floor `fed2956a7`, in a
    clean detached worktree on its own emulator row, the runner passed all
    three subtests (evidence written at 21:16:12Z), logged 4 of the same lock
    timeouts and hung in teardown until my 30-minute bound stopped it (rc
    124). The floor's first attempt could not claim row 3, which the release
    worktree holds (setup, 12 s).
  - So the hang is not introduced by 0.6.1. `readFleetGroupNavigation`, the
    fixture cleanup and the runner are unchanged since 0.6.0. The same runner
    passed in 84 s in the 0.6.0 release run, so the hang depends on the
    environment, and its exact cause is not established. It is a teardown-only
    proof gap, for the release reviewers to judge; the proof's three
    subtests pass.
- **#666 note render.** This is a probe, not a gate. In both engines, at 320
  px with 200% text, on a desktop, in short landscape and with an offline
  end, the resend kept the same request id and the server listed the note
  once. 7 of the 8 views captured the held notice "Note may not have been
  sent: the fleet link dropped. Press Send note again once reconnected; it
  will not post twice." In WebKit at 320 px with 200% text, that notice
  measured 16.86:1 at 19.2 px. In Chromium at 320 px with 200% text, the
  notice was not shown at capture time (the status still read
  "reconnecting"); it showed after the link returned. The lane recorded the
  same Chromium gap. The notice's "it will not post twice" is the wording the
  #666 re-check's R2-2 (probe G) found can be broken, which leads the next
  batch.

## Proof gaps

- Exact-commit CI, deployment and live-site gameplay are not part of this
  record. Local green is not CI or live Firebase health.
- Provisional: 660-A2, 596-A12, 660-A1, 617-A1, 596-A8, 596-A10 (with the
  0.6.0 N1 path) and 679-A1 (2), pending the owner.
- #660 and #679: no native runner moves a courier sender between parts or puts
  an escort host into mutiny (reviewer, by grep); those paths rest on the
  round-2 unit rows. NB4's older rows still assert loosely. The native runners
  ran on `52c4cb715` and `25efcdcb5`, not on `24729213d` (tests and text
  changed since).
- #596: the lane render's summary fields are injected, not produced by a live
  range; three lane renders and the release's first attack stalls render
  timed out at "GM joined" before passing, cause unconfirmed. R2-2's row is a unit pin; CI runs no render. Whether the
  facilitator can reclaim a craft retained by a departed non-owner holder
  (R2-N1) is untested.
- #666 and #672: Chromium at 320 px with 200% text did not capture the held
  notice with the new copy, in the lane or in the release run (WebKit did). The R2-2 path still posts twice
  (probes F and G). The amnesty panels have no rendered check.
- #685 and #686: the guard is line-based (N4); the after-runs were not repeated
  after the lane's merges.
- #530: the PC09 line-562 crash cause is not reproduced; the PC09 dice
  assertion is intermittent (it did not miss in the release run). PC10.3
  all-player disconnect and the committed Blacksmith render passed in the
  release run; the Blacksmith retry state still has no rendered check, and the
  620 render depends on production Firebase. The P637 host gzip gap stays
  until the owner decides on pako.
- #617: the legend overflow is not reproduced.
- Console large text: the facilitator's Fleet DRADIS fixture is intermittent.
  `openGmFleetDradis` timed out with no fleet plot sample shown, in draft
  #689's CI on `54b4e39a9` (test 263) and in two of the three full local runs
  (tests 189/190, then 263/264). Which drop path fired is not established,
  and the release PR's CI can hit it (see [Release validation](#release-validation)).
- PC10.3 reconnect: all three subtests pass, but the runner's teardown hangs
  after them, on 0.6.0 as on 0.6.1, with read-only `readFleetGroupNavigation`
  transactions aborting on lock timeouts while the fixture deletes the
  session. Its cause is not established; it is a runner teardown gap, not a
  failed subtest.
- The P637 v31 gzip ceiling for CI is the local figure plus the 0.5.99 host
  gap (473 bytes); if CI fails on gzip, the next calibration takes the CI-host
  figure from the failing assertion, plus 1,500.
- Local validation ran on a machine shared with 0.6.2 lane worktrees and
  macOS indexing (loads up to 20 at a start line), so timing-sensitive
  failures here may not recur on CI, and the reverse.
