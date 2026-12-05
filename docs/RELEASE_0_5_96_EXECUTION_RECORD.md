# Release 0.5.96 execution record

Integration branch `integration/release-0596-20261204` at `6371d6df5`, which
includes `main` at the live 0.5.95 release (`6853336ce`, merged in
`b160f7529`). The release branch `release/0.5.96-fixes` is cut from
`6371d6df5` and adds the version, the changelog entry, the CI fingerprint, the
render baseline and this record; see [Release metadata](#release-metadata).
GitHub issues remain the authority for each ticket's definition and state;
this record holds the evidence that does not fit an issue comment.

Deployment verified: 0.5.95, Deploy run 47424320373 (Functions included), live build-version 0.5.95 at 2026-12-04T21:39Z.

That deployment is the #669 phase 2 gate: the three candidate callables run
0.5.95, so the rollback floor for this release is 0.5.95.

The lane handbacks, the independent risk review files and the native run logs
are session working files outside the repository; their findings and repairs
are summarised here. Evidence is local (callable and domain tests with
Firestore doubles, the rules emulator, Auth, Functions and Firestore emulator
runs, unit and UI tests and headless rendered checks) unless stated otherwise.
Exact-commit CI, deployment and live-site gameplay are not part of this record.

## What players get

- **The facilitator's live Wolf attack view is back (#596).** Since about
  2026-10-04 the GM console showed no live attack state (no decision summary
  and no range sections) once an attack passed its staged force field and
  targeting steps: the server's staged receipt writes
  `pursuitPressure: { navigationRevision, targetGroupId, targetGroupValue }`
  (`150444d67`), and the client's strict parser required
  `pursuitPressure.groupValues` (`a29e50051`), so it dropped the whole state.
  `wolfAttackDeclarationState` now accepts both shapes (`e708b838a`).
- **A range goes on without a departed AEGIS operator (#596, 596-A1 and
  596-A2).** A range no longer waits for an Admiral or Executive Officer who
  released the AEGIS console, or whose seat the server opened after their
  45 s lease lapsed (within about a minute). The range goes on without the
  AEGIS weapons, and the fleet, the AEGIS crew and the returning operator
  read why. A dropped connection or reload that still holds the seat keeps
  the range waiting. The GM console gains a "Range waiting for an offline
  operator" section, with no remedy, and an "AEGIS weapons at each range"
  list.
- **The cycle briefing releases sooner (#666).** The facilitator's clear marks
  each connected member's own record in the same transaction, so a player's
  console usually leaves the hold within a second (56–80 ms from the server's
  clear in the runner) instead of on its next 5 s member read. A member read
  that stalls is abandoned after 15 s, so a phone that wakes on a dead
  connection leaves the hold within about 20 s (15 s plus one 5 s poll; a
  restarted listener about 30 s) instead of the SDK's 70 s.
- **Coming back to the console (#666).** A tab return on a live view shows an
  amber Reconnecting light, not red Offline, and the fleet panel stays
  mounted with its note draft, focus and scroll; its commands wait until the
  resume is confirmed. A resume waits at most 15 s, the paced retry backs off
  to 16, 32 and 64 s while resumes go unanswered, the first answer after a
  silent outage starts one resume at once, and a slow server starts at most
  one answer-started resume per back-off step. After a 130 s outage with the
  presence sweep, the view was back 10.5–10.9 s (Chromium) and 6.5 s (WebKit)
  after the network returned.
- **Ships and charts follow the role (#645).** The game start publishes every
  cast player's starting navigation, and a re-role berths the member on the
  new role's ship. A dead member awaiting a re-role, or the Wolf Commander, no
  longer gets their former part's ship positions, shuttles, last jumps,
  dockings, visits or New Eden candidates, through the callables or the
  rules, and their station and DRADIS say why. A scout-taxi passenger sees
  the host ship's chart and log, and craft captains their part's details.
- **New Eden candidates in a split fleet (#669).** Each part's candidate
  revision counts only its own Ring work (phase 2, the gate flip), and a
  confirmed partition, a passenger scout taxi, a cross-part placement and a
  join into a split fleet publish each member's own part's candidate reveals
  instead of clearing them.
- **The Press (#671).** A Press claimed after the start is dealt the Press
  Officer brief, and a re-claim reopens the brief link without a reload.
  "Back to Independent Stations" on the Press console now keeps the Press;
  "Release the Press" is its own holder-only button. A defensive re-listen
  reopens a refused own-brief listen once on an accepted Press claim (no
  changelog line, review N5).
- **Facilitator lanes (#672).** `setFacilitatorResponsibility` failed every
  committed call since it shipped (`b424ef2ff`, 0.3.12); sharing, handing off
  and dropping lanes now work, only a live holder can share or hand off a
  lane, and a lane nobody holds can be picked up. An outdated amnesty read no
  longer raises a false "fleet service is temporarily unavailable" notice,
  and the facilitator panel re-reads quietly. The P.D.F. news relay record
  (`307ab2c7c`, 2026-11-05) listed its collection without the filters the
  rule requires, so it always read as unavailable; it now queries with both.
- **Large text (#617).** On narrow phones at 200% text, maintenance actions,
  ration and system notes and the pursuit tracker's distance keep whole
  words, and the `/brief` back links grow with enlarged text.
- **Not player-facing:** the #617 Vite cache-folder leak in the large-text
  gate (tooling).

**Not in 0.5.96:** the #596 boarding wait (R-S1, S2, N6 and the support-only
wait), still being built on `ticket/596-boarding-wait` for 0.5.97. It is not a
regression.

## Release metadata

| Commit | What |
|---|---|
| `bbc5dd8ed` | `package.json` and root lockfile 0.5.95 → 0.5.96 |
| `6e8b02374` | `src/changelog.ts`: the 0.5.96 entry (12 lines and the progress line, built from the lanes' latest proposed lines and the brief's required lines); the 0.5.95 entry is frozen under its version. Copy consistency passed; the progress, header and changelog display tests passed 71/71, and the other changelog readers 35/35 and 8/8 |
| `2a6fa10a0` | CI fingerprint `13ae98da…`: the #617 lane's `19caf467c` changed the `test:console-text:browser` npm script, which the fingerprint covers; the local CI handoff contract failed 56 of 84 until it was recorded, then passed 84/84 |
| `c072f65a4` | the P.D.F. relay line: the record never worked since it was added on 2026-11-05, so the line says it no longer reads as unavailable rather than that it works again |
| `37eeb62ad` | this record, and `docs/PRODUCT_MILESTONES.md` "Release 0.5.96 candidate — 2026-12-04" |
| `0e66f03f6` | render baseline v27 (`config/render-performance-baseline.json`, `docs/RENDER_PERFORMANCE_BASELINES.md`, this record) |
| `2753bd74e` | this record: the release validation (the CI mirror, P637 on v27 and the S9 always-run set) |
| `685d996ad` | merge of `origin/main` at `576513f07` (PR #676, docs only, #675), with a merge commit |
| `20f1be61b` | this record names the live 0.5.95 merge on `main`, `6853336ce` (PR #673), as the rollback target |
| `9418ac3bb` | test only: the PC08 DRADIS shuttle airspace runner's two timing assumptions (see the S9 record); no version or changelog change |
| `bb19a7c83` | this record: the rest of the S9 native record, with the failed runs' diagnoses and waivers |
| `3581863fe` | docs only: the 645-SP-O2 Source paraphrase reworded (release security review N3) |
| this commit | this record: both release review verdicts, the #645 rollback reason (N4) and the review follow-ups |

No test pins the current build or the newest changelog line, so no test
changed. Progress: 738 done, 5 partial, 0 active, 8 missing, 0 blocked of 751
(98.27%), from `docs/implementation-prompts.json`, unchanged since 0.5.95.

No changelog line for #669 phase 2 on its own (the combined #669 line covers
it), #671 brief re-listen (review N5) or the #617 Vite leak (tooling).

## Lanes and last approved heads

| Integration merge | Lane head | Ticket and lane | Last approved head |
|---|---|---|---|
| `a5d3e9dd1` | `2dc6902a2` | #645 start projection (CB-O1, CB-O2, SP-O1) | `2dc6902a2` (round 2 APPROVED) |
| `444ecd694` | `b84821021` | #666 release tab return (15 s member-read limit) | `b84821021` (re-check APPROVED) |
| `1461eb4b9` | `3a9990334` | #669 phase 2, part-revision writes (gate flip) | `3a9990334` (re-check APPROVED) |
| `b533afa2e` | `398ed64a1` | #671 late Press claim, and the Press return route | `74445c450` late claim (re-check APPROVED); the return route after it is UI only, with no risk review |
| `8af6587ab` | `a7ae13cfe` | #669 partition reveals | `a7ae13cfe` (APPROVED) |
| `c4a247213` | `b9d0056f0` | #617 player large text | no risk review (CSS only) |
| `5322b8772` | `4196cff59` | #669 join reveals | `168a581b8` (APPROVED); `4196cff59` test-only (G1, G2) |
| `9b4550968` | `c2e981dd0` | #617 GM large text | no risk review (CSS only) |
| `15d4c088e` | `097058646` | #672 facilitator responsibility | `a4f68466e` (APPROVED); `0f4ca28c3` test-only, `097058646` a runner reason string |
| `9978950ef` | `7bf0de727` | #645 ended-role visibility | `7bf0de727` (round 2 APPROVED) |
| `f59bed1be` | `32fc64c22` | #672 lane hand-off | `6c79fb24b` (APPROVED); `ff0128f43` and `32fc64c22` test-only |
| `496a36afa` | `415194254` | #666 tab-return panel | `415194254` (re-check APPROVED) |
| `470075172` | `979c34db6` | #672 GM join alert | `381173742` (APPROVED); `979c34db6` test-only |
| `2792fe3b8` | `15b4d77f3` | #672 P.D.F. relays | `15b4d77f3` (APPROVED) |
| `7b27c2722` | `7fbcec3a9` | #596 range wait (and the GM's live attack view) | `7fbcec3a9` (re-check APPROVED) |
| `b160f7529` | `6853336ce` | main (0.5.95) merged in | — |
| `2f73f2c0e` | `717ad9a51` | #645 plot views (SP-O2, N5–N8, F1–F6) | `717ad9a51` (re-check 3 APPROVED) |
| `9d7c0b3b8` | `19caf467c` | #617 Vite cache leak (tooling) | coordinator-checked |
| `7033de690` | `d49206c5a` | #671 brief re-listen (defensive) | `2ade9728e` (APPROVED); `1025269c2` test-only |
| `6cd98b6bc` | `6178e29cc` | #666 read on clear | `6178e29cc` (re-check APPROVED) |
| `6371d6df5` | `2e21d6704` | #666 bounded resume, back-off, BF1, SR1 | `bfa008237` (SR1 re-check APPROVED); `2345259a2` test-only (SM2 pin), `2e21d6704` a clean merge |

The post-approval commits listed as test-only add or extend tests and change
no product code; none had a recorded re-check. The #666 bounded resume's
`2345259a2` and `2e21d6704` were not re-checked by its reviewer; the merge's
combined diff is empty and brings only the read-on-clear lane's files. The
Press return route (`6d40a47cf`…`85aaff9cb`) is UI routing only and calls the
existing `releaseConsoleRole` path, so it needs no risk review under
`CLAUDE.md`; the release typography review covers its UI.

## Independent risk reviews

| Review | Head | Verdict | Outcome |
|---|---|---|---|
| #645 start projection | `356a1db99` | APPROVED; SP-S1–S3, SP-N1–N3, SP-O1–O3 | Round 2 **APPROVED `2dc6902a2`**: SP-S1–S3 and SP-N2 pinned (`5d098fe8d`), SP-N1 comments (`de96ccddf`), SP-O1 closed for the member's own projection (`431f04588`, `ce7029d8f`). New R2-S1 (the SP-O1 line overclaimed: met by the ended-role lane and the 0.5.96 line), R2-S2 (became the ended-role lane), R2-N1 (rules test reshaped in `3c1266adb`), R2-N2 (handback wording) |
| #666 stalled member read | `7af60b3e8` | APPROVED; S1 (test only), S2, S3 (follow-ups), N1–N7 | Re-check **APPROVED `b84821021`**: S1 and N1 pinned (M3, M7, M2, M9, M8, M5 killed). S2 fixed in the tab-return lane (`48105e899`), S3 in the bounded-resume lane (`d1567a332`); N2 set the "about 20 seconds" line |
| #669 phase 2 | `79bce99ce` | APPROVED; S1 (test only), S2 (release record), N1–N5 | Re-check **APPROVED `3a9990334`**: S1 pinned (W3, R4). S2 is the gate and floor below; the gate was met on 2026-12-04 |
| #671 late Press claim | `a5a50fc4b` | APPROVED; SF1 (test only), I1, I2, N1–N8 | Re-check **APPROVED `74445c450`**: SF1 and N3 pinned in `fc8b3db17` (M1b, M6, M8); N2 and N8 recorded in 671-A1. I1 led to the brief re-listen lane, I2 to the return route |
| #669 partition reveals | `a7ae13cfe` | APPROVED; S1–S3, N1–N4 | S1 became the join-reveals lane, S2 the #672 facilitator lane, S3 done in `f9e6d6b8a` |
| #669 join reveals | `168a581b8` | APPROVED; S1 (test only), N1–N3 | `4196cff59` adds G1 and G2 (J4, J7 killed); N1 closed by the runner rerun at `4196cff59` |
| #672 facilitator responsibility | `a4f68466e` | APPROVED; S1–S3, N1–N7 | `0f4ca28c3` pins S2 (M5 killed); S1 and S3 became the lane hand-off; N6 removed "again" from the line |
| #645 ended-role visibility | `65566b29c` | CHANGES REQUIRED; M1, S1–S5, N1–N4 | Round 2 **APPROVED `7bf0de727`**: M1, S1–S4, N1–N4 closed (red then fix for each code change); S5 is an owner ruling; new nits N5–N8 went to the plot-views lane |
| #672 lane hand-off | `6c79fb24b` | APPROVED; S1–S3, N1–N10 | `ff0128f43` pins S1 and S2 (H6, H8 killed); `32fc64c22` restores the runner's Share step (S3) and keeps the WebKit noise (N1); N10 became the GM join alert lane |
| #666 tab-return panel | `5a2b3e555` | APPROVED; S1–S3, N1–N8 | Re-check **APPROVED `415194254`**: S1 red `ce8a00583` then fix `bed15cf7f`; S2 pinned (`1d0f84c4a`, R3); S3 docs. New RS1 closed in the bounded-resume lane (`f2374a039`, K4); RN1 recorded |
| #672 GM join alert | `381173742` | APPROVED; S1, S2 (test pins), S3, S4, N1–N8 | `979c34db6` pins S1 and S2 (G3, R5, R6, G4); S3 a follow-up; S4 became the P.D.F. relay lane; N5 added the Wolf Commander and captains clause to the line |
| #672 P.D.F. relays | `15b4d77f3` | APPROVED; no must-fix or should-fix; N1–N8 | — |
| #596 range wait | `a0c7972a6` | APPROVED; S1 (landing gate), S2, S3, S4, N1–N8 | Re-check **APPROVED `7fbcec3a9`**: S1 was a product defect in the client parser (red `c58a5ad80`, fix `e708b838a`, real-shell render green, 72 views); S3 and S4 pinned (`09d72d71e`, `66c25c675`). New R-S1 (locked dice and the boarding reroll still wait on a lapsed operator, and every facilitator remedy is refused) moves with S2, N6 and N3 to the 0.5.97 boarding wait |
| #645 plot views | `1114ef281` | CHANGES REQUESTED; F1, F2 (should-fix), F3, F4, T1–T3, O1–O3 | Re-check 1 CHANGES REQUESTED `d610a37bc` (new F5); re-check 2 CHANGES REQUESTED `4c8e62b73` (new F6, copy only); re-check 3 **APPROVED `717ad9a51`** |
| #671 brief re-listen | `2ade9728e` | APPROVED; S1 (test only), N1–N8 | `1025269c2` pins S1 (M17); N5: no changelog line or version bump of its own |
| #666 read on clear | `b9ee4bdcb` | CHANGES REQUESTED; M1 (the lane's red test failed `typecheck:functions-tests`), S1, S2, N1–N7 | Re-check **APPROVED `6178e29cc`**: M1 `e2bdaafad`, S1 pin `148c69a7a` (9 mutants, N2b), S2 `ba66204a3`, N2 `61f2e4bc3`; N3 set the line's wording |
| #666 bounded resume | `e89bd05be` | APPROVED; S1 (no back-off), N1–N8 | Back-off re-check **CHANGES REQUESTED `fe3778b2d`** (BF1 must-fix: the first resume after an outage waited out the backed-off pace); BF1 re-check **APPROVED `14d6afd91`** (new SR1); SR1 re-check **APPROVED `bfa008237`** (nit SM2, pinned in `2345259a2`) |
| Release security review (`origin/main..` release head) | `bb19a7c83` | APPROVED; no must-fix or should-fix; N1–N4 | Re-check **APPROVED `3581863fe`**: N3 (a nine-word run from a private source in the 645-SP-O2 Source row) reworded in `3581863fe`, docs only. Every integration merge replays exactly; deltas after approved heads are tests, a reason string, runner fixes and the #671 Press return route (client routing only); the #669 join reveals with #645 ended roles combination probed (6 cases, mutant killed). N1 and N2 are follow-ups below; N4 is under [Deploy window and rollback](#deploy-window-and-rollback), item 3 |
| Release typography review (built candidate against live 0.5.95) | `bb19a7c83` | APPROVED; no must-fix; S1, S2 (should-fix), P1–P8 (pre-existing) | Carries to `3581863fe` (docs only, nothing bundled changed). No regression from live 0.5.95; fonts compute to `ui-monospace`; copy-consistency, font-consistency 69/69, `test:typography:browser`, the typography release gate 14/14 and the #617 pins 76/76 pass. S1, S2 and P1–P8 are follow-ups below |

The #617 large-text lanes change CSS and a browser gate only, so they need no
risk review; the release typography review covers them. The #617 Vite leak is
tooling, checked by the coordinator. The release security review covers every
delta after each lane's last approved head, including the integration merge
resolutions (`src/lib/firestore.ts` auto-merged repeatedly), the #669 phase 2
deploy order and the rules and Functions rollback. The coordinator turns on
auto-merge only after both release reviews sign off on the exact head.

## Deploy window and rollback

1. **Prefer deploying between games.**
2. **#669 phase 2.** The gate is met: 0.5.95 is live with Functions, and the
   three candidate callables run it. The rollback floor becomes 0.5.95: the
   live 0.5.95 merge on `main`, `6853336ce` (PR #673). Rolling back to it is
   safe; rolling back to 0.5.94 stalls a split fleet's Ring and candidate
   actions for one to two Functions batch gaps.
   Unsplit fleets are unaffected.
3. **#645.** The rules now withhold a part's New Eden candidates and shuttle
   departures from an ended role, and the Functions stop sending them. Roll
   back rules and Functions together, or rules alone; never Functions alone
   with the new rules. The reason is availability, not exposure: Functions
   alone at `6853336ce` under the new rules leave ended roles' projections
   unreadable for as long as the rollback lasts; a reload does not restore
   them, because 0.5.95's reveal helper has no ended-role check. They reveal
   nothing (release security review N4). Hosting alone is fine. Deploy order is rules, then
   Functions in batches, then Hosting: between the new rules and the new
   Functions, a stored projection that names candidates for an ended role
   (for example a Wolf Commander re-roled before the deploy) is unreadable
   until the console reloads; a jump does not restore it. Sessions already
   started keep their stored projections and berths until the next
   publication or re-role.
4. **#672 relays.** The listener now queries with the two filters the
   existing rule (`bd222eb10`, 2026-11-05) has always required; the rules do
   not change, and the reviewer's base-build check showed the filtered query
   already returns 200 against the deployed rules. So there is no deploy
   order: a GM tab on 0.5.95 keeps "unavailable" until it reloads. (The
   release brief said the filters need this release's rules; the lane review
   and the rules diff show they do not.)
5. **#666.** The read limits, the tab-return panel and the bounded resume are
   client only. The read on clear changes the `clearTurnAdvanceInterstitial`
   callable: it writes a server-only `cycleBriefingCleared` field to each
   connected member's own record, which clients cannot write and nothing
   reads. Old Functions or a rollback mean no marks, so players fall back to
   the 5 s poll; a leftover field is harmless.
6. **#672 facilitator lanes.** Functions only. During the window a call that
   lands on an old instance still fails with INTERNAL; the client retries the
   same request id, which commits once it reaches the new code. A rollback
   brings the failure back and corrupts nothing.
7. **#671.** Rules unchanged. New Functions with an old client: the first
   late brief shows, and a re-claim needs a reload. Old Functions with the new
   client: no late brief, as in 0.5.95. After a Functions rollback, briefs
   already dealt stay readable only by the current recorded holder.
8. **#596.** No new reason, field or shape. New Functions with an old client:
   ranges go on and the old client renders the effect text, without the new GM
   section. The parser fix is client only and accepts both pursuit shapes.
9. **#669 reveals.** Functions only; an old instance in the window clears
   reveals (fail closed, no leak), and the next publication restores them.

## Tests added, changed, skipped or deleted, and why

Every functional change has a failing test committed before its code, with the
failure observed, except where stated below; the handbacks list each red
result. No unit, Functions or rules test was skipped or deleted.

**Committed red failed on a missing module or selector, behavioural red from
an uncommitted stub:** #666 tab-return `fa5247e56` (selector missing; a
temporary `() => false` stub gave the 2 behavioural failures), the #617 Vite
leak `06b5eda6b` (`ERR_MODULE_NOT_FOUND`; a temporary copy of the old
lifecycle failed all 3 rows), the #666 back-off pure test in `ddafab385`.

**Not test-first (recorded, not rewritten):**

- **#645 start projection:** the `431f04588` rules test was never red
  (R2-N1); it was reshaped in `3c1266adb`, which went red against the old
  rules and is test-first for `a5a642654`.
- **#645 ended-role `65566b29c`:** a type-only fix caught by typecheck
  (TS2345), with no separate test.
- **#671 late claim `f3a083f56`:** a repair of the lane's own new test made
  after the fix had been drafted (review N1); it is still a separate test
  commit before the fix commit, and the reds were re-observed.
- **#669 join reveals `bc880a374`:** a correction of the lane's own pin made
  after the fix (below), re-verified red against the pre-fix `index.ts`.
- **#666 read on clear `61f2e4bc3` (N2):** a source change that no test can
  fail; covered by the S1 pin and the lane's unit test.
- **Rendered or native runners committed after their fix, shown red against
  the base (base-versus-fixed):** #669 join `f9e6d6b8a`
  (`test-pc07-split-http.mjs`), #672 facilitator `a534480f1`, #672 GM join
  alert `6d9f4b8ef` and `381173742` (the `≥2 reads` check is met by
  StrictMode; the re-read is proven by the unit rows), #672 relays
  `35292a1f3` (its base red run started at a load of 9.83), #596 render
  `46276103c` (red from runs 2 and 4 of the uncommitted script), #617 GM
  `f39d51bed` (whole words at default text; passes on base).
- **Base-versus-fixed characterizations:** #666 read stall `b84821021` (T1
  fails at base; T2, T3 pass; kills M3, M7, M2, M2b, M9, M8, M8b, M5a, M5b);
  #666 tab-return `851d6a652` (S2 clear sites), `83b32371e` (P6); #666
  bounded-resume guards (the guard in `a162c9be8`; the BF1 pace guard, BM1);
  #669 phase 2 `3a9990334` (W3, R4); #645 ended-role `7f0270fbe` (C-PROJ);
  #645 plot views `da4966787` (S3-KEY, S3-HOOK); #596 the `854470fe0`
  held-seat rows and the guard rows in `a421ef08c` and `46120b3f4`; #671 the
  no-brief pre-start guard and the rules guard `cfaf01cc6`; #671 re-listen the
  `01adaedc4` lobby case (M1); #672 hand-off the orphan-pickup row.
- **The review-added pins**, each credited only with its mutation kill:
  #645 start `5d098fe8d` (P8a, P8b, P6, R5a, R2); #645 ended-role `9491be4db`
  (P2, P4, R3, R5), `ccfc46942` (the left-behind notice); #645 plot views
  `0d33dbc76` (M1-NEB-LEAK), `b4dc4b534`, `27e5d13ab`, `bc00fa120` (T1–T3),
  `cee8f9032` (F2-NAME); #669 phase 2 `3a9990334`; #669 join `4196cff59` (J4,
  J7); #671 late claim `fc8b3db17` (M1b, M6, M8); #671 re-listen `1025269c2`
  (M17); #672 facilitator `0f4ca28c3` (M5); #672 hand-off `ff0128f43` (H6,
  H8); #672 GM join `979c34db6` (G3, R5, R6, G4); #666 read stall
  `b84821021`; #666 tab-return `1d0f84c4a` (R3); #666 read on clear
  `148c69a7a` (M1, M2a–c, M3a–c, M4, M5, N2b); #666 bounded resume
  `e70d12bab` (Q4), `f2374a039` (K4), `8e9148744` (C3, R4), `2345259a2`
  (SM2); #596 `09d72d71e` (R1, R2), `66c25c675` (S1).

**Corrected own unmerged assertions, each in a test commit:**

- #666 tab-return `9b570c5d3`: strengthens `3df354816`'s last assertion (no
  read while held, exactly one in-place re-read), before fix `1c693f912`.
- #666 bounded resume: `956c28eb3` (the guard accepts a sent or held
  disconnect; N3 restored the delivery proof in `e70d12bab`), `6f1da7229`
  (`'unanswered'` in the App mock), `ca6c1b966` and `8c03765e8` (the
  `silentOutage` helper), `bd982d159` (`onError('denied')`).
- #666 read on clear: `e2bdaafad` (a type-only stub cast, M1), `ba66204a3`
  (the runner times its limit from the server's `clearedAt`, S2).
- #669 join reveals `bc880a374`: the original fixture (unseated members, no
  per-part pursuit) cannot occur; review: stronger, newly kills L1.
- #645 ended-role `c5790a51b` (the plot fixture now has a transit) and
  `260718ee3` (types); #645 plot views `a82cf7ffe`, `3c482de9e`, `e97ed4740`,
  `7f33d9bb9` and `edc5876e2`.
- #672 GM join alert `f6b5309b5` (fake time instead of a real sleep); #672
  relays `f7b5251f3`, `714cead75`, `15b4d77f3` (runner repairs); #672
  hand-off `32fc64c22` restores the Share step that `868579699` removed
  without a reason (review S3).
- #596 `d91354607`: rewrites the lane's own `46120b3f4` GmConsole test in a
  red commit, because 596-A2 withdraws the remedy copy it pinned; `0cc955bda`
  was withdrawn by revert `827cbbdc7`.
- #671 re-listen `01adaedc4` and `1025269c2` extend the lane's own test.

**Existing tests changed (already on main):**

- #596 `a421ef08c` (red commit): the "#628 review nit" test in
  `wolfAttackRangeCallable.test.ts` encoded the defect; it now expects the
  range decision `unavailable, no-current-admiral`. The review found it
  legitimate but noted it lost the summary guard (S4), re-pinned in
  `66c25c675`. The PC07 runner `test-pc07-unavailable-eo-press-http.mjs` was
  repaired (kick removed, the returning-Admiral reroll, the Press-host branch)
  as proof tooling.
- #671 return route `442dc8c2f` (test commit): "lets a non-GM Press holder
  release authority through a keyboard return" in `ShuttleConsole.test.tsx`
  now presses "Release the Press", because the old test pinned release to the
  return label, the coupling being removed.
- #669 phase 2 `d4ed847f2` (test commit before the code): every handler that
  stood for 0.5.95 is now `offHandlers`; a pure rename, no assertion changed.
- #669 partition reveals: the shared fakes in `jumpCallable.test.ts` and
  `scoutTaxiCommunicationCallable.test.ts` gained an opt-in
  `firestoreSnapshotShape` flag, same default output (review N3).
- #669 join reveals `f9e6d6b8a`: adds 4 checks to `test-pc07-split-http.mjs`.
- #645 ended-role `848b365d5` (test commit before the code): the #654 fixture
  used `shepherd-captain`, not a catalogued replacement role; it is now
  `rosal-militia-leader`, assertions unchanged.
- #672 facilitator `37a702d05`: one more `assertFails` in the rules test
  "cannot be claimed, changed, or released directly by a client" (a guard,
  passes before and after); `gmSessionCallable.test.ts` gained an opt-in
  fake flag, its 84 existing tests unchanged.
- #617 Vite leak `249fe5235` (the fix commit) refactors the harness of
  `scripts/console-large-text.browser.test.mjs` to use the new helper; no
  test case or assertion changed.

**Changed in this integration but not on main:** `3c1266adb` reshapes
`431f04588` (R2-N1); `0d33dbc76` adds assertions to `f507feb44`.

**An unchanged test that flaked in a lane:** `StationLossChooserLinks.route.test.tsx`
failed once in the #645 plot views r4 full unit run and passed 5/5 alone;
the review traced it to a pre-existing fixture race (the `auth` stub lacks
`onAuthStateChanged`), failing the same way at base. Not edited; needs a
follow-up ticket.

**Changed in release validation:** the PC08 DRADIS shuttle airspace runner
(`9418ac3bb`, test only, no product code). Its first-sweep check assumed the
console would play a new first acquisition, but the app keeps one DRADIS
mounted across routes. Its label check measured the plot during its 200 ms
resize. It now checks the latest first acquisition still on the plot, with
the same duration and no-cancellation assertions, and measures the settled
plot. The reason, the evidence and the independent weakening review are in
the S9 record.

## Follow-ups

- **#596 boarding wait (0.5.97):** R-S1, S2, N6 and the N3 support-only wait;
  R-N1–R-N3; the PC07 destroyed-host branch has never run natively.
- **#645:** S5 owner ruling (the Wolf Commander's vessel maps and group
  notes); 645-R2-S2 and 645-SP-O2 stay provisional for the owner; F3
  (post-rejoin 0000), O1 (header badge overflow, #617), O2, O4, N9; the server
  still accepts a hand-made passenger share as the host; SP-O3.
- **#666:** the "treat a committed reply as sent" duplicate-note path and RN1;
  Q2 (a server-fenced resume); N6 (the exported `resumeSession` is
  unbounded); `flushPendingCommands` and `reconcileGmAuthority` after a
  resume; the Cycle 1 start still waits for the 5 s poll; disconnected
  members are not marked on a clear; no iOS or physical-phone run.
- **#669:** phase 2 N2 and N5. N3 no longer applies after #675 retired the
  anchor it pointed at; [Deploy window and rollback](#deploy-window-and-rollback)
  names the rollback target, `6853336ce`.
- **#671:** 671-A1's owner decisions and N8; correct the I1 wording on the
  issue.
- **#672:** facilitator N1–N3, N5, N7; hand-off N3–N6, N8, N9; GM join alert
  S3 (Commander and captain quiet re-read), N3, N4; relays N1–N4, N8.
- **#617:** the observer DRADIS effects panel at 320 px (106 px wide); the
  live large-text proof is intermittent at 320 px; `console-notices` and
  `station-reselect` can still leak a Vite folder on a failed start.
- The `StationLossChooserLinks` fixture race (above).
- The Capybara runner reads the EO's Command and Control choice once, at the
  force field step, and can miss it when targeting opens later (default run 1);
  it should wait for the targeting step. With #530's destroyed-ship gap, this
  makes the Capybara runs dice-dependent.
- The PC08 DRADIS runner fix (`9418ac3bb`) needs carrying into the 0.5.97
  integration, which has the same runner and DRADIS path. The runner-fix
  review's follow-ups (none of them is fixed here):
  - **F1:** prove the console's corner DRADIS keeps acquiring: a stationary
    return gets a sweep ping on the console route within one polar period.
  - **F2:** prove the plot's contacts stay mounted, connected and acquired,
    across console entry.
  - **F3 (design):** whether long names may be clipped, or must stay inside
    the widget, during the 200 ms resize after a window resize or rotation.
    The settled layout is correct.
  - Optional hardening: limit the settle wait to CSS transitions, and bound
    the two-frame wait.

  `npm run lint:scripts` reports an unused `split` in that runner; it
  predates this release.
- **Release security review notes:** N1, the cycle-briefing clear
  (`functions/src/turnInterstitialCallable.ts`) queries every connected
  member before admitting the caller, so, only while a briefing is held, a
  signed-in non-member who names that session and its held cycle can briefly
  lock those records before being refused (nothing is written or returned);
  gate the query on the caller's own record. N1 is fixed in 0.5.97 (#666, the
  clear admits its caller before it reads the members). N2, three more test
  copies of the GM passphrase in `functions/src/sessionComposition.test.ts`:
  rotate it and move the tests to a fixture with #543. No new exposure: the
  value is already in 8 files on `main`. N3 remains in the history of
  `1114ef281` even though the line is reworded.
- **Release typography review:** S1, the GM "AEGIS weapons at each range"
  line splits mid-word at 320 px in WebKit; S2, "Pick up main facilitator"
  splits mid-word at 200% text on phones. Pre-existing: P1 the second GM
  instance card at 320 px; P2 the Icebreaker ration table is cut off at 200%
  on phones; P3 the Settings changelog scrolls sideways at 320 px and 200%;
  P4 `/brief` words past the edge at 320 px and 200%; P5 Icebreaker "IF
  DAMAGED" contrast 4.45:1; P6 the relay record shows a raw group id; P7 the
  compact DRADIS covers a separator at 320 px; P8 focus on `/brief` "Back to
  stations" half off screen at 844x390 and 200%.
- PC09 aftermath branches: `fighter-build` needs 2 fighters lost in the
  attack, so the all-branch run depends on the dice (0.5.95 and 0.5.96 both
  split it).

## Render baseline v27

The P637 landing gzip ceiling rises from 497,937 (v26) to 500,060 bytes. The
release head `37eeb62ad`, built with `VITE_CASTING_ENABLED=1`, measures
498,087 gzip bytes locally (498,090 on the earlier build at `6e8b02374`;
1,833,733 raw, 34 chunks, largest 342,729). That is 150 bytes over v26 before
the CI host's gap, and the CI host gzips about 473 bytes larger (v25), so CI
would measure about 498,560. The ceiling is the local figure plus 473 plus the
usual 1,500-byte margin. The growth since 0.5.95 (495,964 locally) is the
lanes' own landing-graph client code and the new changelog lines. The raw
ceiling (16,725 bytes clear) and every timing budget are unchanged; see
`docs/RENDER_PERFORMANCE_BASELINES.md`. If CI still fails on gzip,
recalibrate on the CI-host figure from the failing assertion, plus 1,500.

## Release validation

Local only, on Node 22.12.0, with emulator row 1 from `emulators:configure -- auto`
(PC11 on slot 9). Heavy suites and natives ran one at a time, each started below
a 1-minute load of 8. Other lanes and system indexing pushed the load above 20
at times, and the Mac restarted once during the S9 runs (see below).

**CI mirror (`verify` steps), steps 1–25 on `6e8b02374` and 26–35 on
`c072f65a4`.** Every step passed except three:
- the CI handoff contract (56 of 84 failed) and `ci:fingerprint`: the #617
  lane's npm script change, recorded in `2a6fa10a0`; both rerun green on
  `0e66f03f6` (handoff 84/84, fingerprint `13ae98da…`);
- P637 gzip, 498,090 against v26's 497,937: calibrated in v27, below.

The results:
- the contract suites: typography release gate 14/14, proof preflight, PT2A 22/22, branch cleanup, deploy batching 32/32, CI handoff 84/84, automerge and tooling;
- `roadmap:check`, prompt tracker 68/68, `coordination:docs`, the threat model, `ci:fingerprint` and copy consistency;
- lint (0 errors, 24 existing warnings);
- unit 4917/4917, Functions 6966/6966 and rules 244/244;
- the casting build, the built site-access gate and font consistency 69/69;
- Red Alert 1/1, PT2A browser 12/12, the typography browser gate, cycle briefing (6 renders, 2 held 200% checks, 6 GM sign-in checks) and site access 10/10;
- console large text 149/149 ("WebKit: 42 ran, 0 skipped"; no `large-text-panels-vite-*` folder leaked), console notices 1/1, and the ticker browser gate (766 s, 24 smoke cases, both lifecycle proofs, Stand Down two passes);
- the bundle size check, the Functions build and artifact, PC10.1 emulator 1/1, 1/1 and 3/3, and `git diff --check`.

`6e8b02374` and `c072f65a4` differ only in one changelog string and the
recorded fingerprint, and from `c072f65a4` onward only the render baseline and
docs changed.

**P637.** On `37eeb62ad` (application code identical to `c072f65a4`), the
local landing gzip is 498,087 bytes, 150 over v26; with the v27 ceiling of
500,060 it passes (see Render baseline v27). The local p95 figures on the
passing run:
- landing 121.5 ms;
- route 134.44 ms;
- DRADIS 35 ms;
- attack 35.1 ms;
- mission hand 34.8 ms;
- mobile frame 16.7 ms, with 0 long frames.

**S9 native record.** Runs are unseeded, and each runner recorded its head as
its source. The always-run set and the first #617 live run ran on `0e66f03f6`;
the other `proofs:affected` runners on `2753bd74e` and `20f1be61b`, which
change only docs after `0e66f03f6`; the fixed PC08 DRADIS runner on
`9418ac3bb`. Raw logs are in the session notes
(`validation-logs/s9/`).

| Runner | Result | Time | Notes |
|---|---|---|---|
| PC07 unavailable EO and Press (`test-pc07-unavailable-eo-press-http.mjs`) | pass | 125 s | 7/7 checks, plus the Press host record; meets #596's PC07 criterion on the release head |
| PC08 boarding carryover | pass | 66 s | 15/15 checks |
| PC09 positive (ordinary return rebuild) | pass | 223 s | 24/24 checks |
| #666 release on clear (`test-666-player-release-on-clear.emulator.mjs`) | pass | 102 s | Chromium: the player left the hold 60 ms after the server's clear; WebKit 2336: 63 ms (133 ms after the press) |
| PC11 launch (slot 9) | pass | 101 s | `PC11_THREE_ACTOR_TRADE_PHILIA_PASS`: 11 claims; cleanup left no errors or open ports |
| Base game (`test-pc10-7-base-game`) | pass | 2721 s | session `4zI3tj63QWJRYmbK29ND`, debrief reached and closed, clean tree; no fleet split at the cycle 2 election, so the split branch did not run |
| Capybara, default | pass on the second run | 2001 s | session `pSiIMypx1T1woiiYfXp9`, debrief reached (success cycle 5, 7 attempts, 0 heartbeat failures); see the diagnosis below |
| Capybara, STAYS | pass on the third run | 1962 s | session `CtHDQQv1ktB9c41bS8zk`, `capybaraStays: true`, debrief reached (success cycle 5, 6 attempts, 0 heartbeat failures); see the diagnosis below |
| Command receipt (covers the three `functions/src/*.emulator.test.ts` files) | pass | 59 s | — |
| 26 `proofs:affected` runners on `2753bd74e` | pass | 10–124 s | 623 contention; GM facilitator responsibility; GM P.D.F. news relays; PC05 jump concurrency; PC06 fleet groups, Gorgoneion support, jump system, maintenance refuel, mission transaction, scout taxi, Starlight refuel, voyage host sync and voyage maintenance; PC10.1 explorer discovery and scientist proof; PC10.2 attack scrap, Boa reclamation and wing mission; PC10.3 attack reconnect, mission privacy, mission reconnect, projection reconnect, reconnect, role reassignment, stale actions and station loss |
| 25 `proofs:affected` runners on `20f1be61b` | pass | 16–714 s | PC10.5 attack unheld craft and station; PC10.6 nebula and Ring v1; PC10.7 base sparse, Battle Sheet Admiral and craft; PC10.8 Capybara isolation and sparse; split Wolf attack; ticker live short landscape; PC06 demo; PC07 maintenance matrix, split, airspace, briefing layout, briefing recovery layout and normal UI; PC08 composed attack and union shuttle proof; PC09 authenticated recovery, crisis election, DRADIS recovery and P station producer auth; PC10.3 private audiences |
| #617 live large text | pass on the second run | 68 s | run 1 on `0e66f03f6`; see the diagnosis below |
| PC10.3 all-player disconnect | pass on the second run | 217 s | run 2 started at load 5.8; see below |
| Casting Firestore boundary and PC07 scene layout | pass on the second run | 15 s, 29 s | run 1 was an invocation error; see below |
| PC09 composed attack | pass on the second run | 264 s | run 1 was dice; see below |
| PC09 aftermath branches | pass, split in two | 181 s, 56 s | the seven branches other than `fighter-build` in one run, `fighter-build` alone in another; run 1 was dice; see below |
| PC08 DRADIS shuttle airspace | pass with the fixed runner (`9418ac3bb`), on its second run | 468 s | the unmodified runner failed 4 times on a runner timing race; the fixed runner's first run failed on load; see below |

**Failed runs and their diagnoses.** None is a product defect, and no product
code changed. One runner changed, test only: the PC08 DRADIS shuttle airspace
runner (`9418ac3bb`, below).
- **The Mac restarted** during the first STAYS run (in cycle 1). That run
  recorded no result and counts as not run. The emulator row was claimed again
  (row 1), and every run after it started below the load gate.
- **Capybara default, run 1 (1166 s): runner ordering race.** It timed out
  waiting for attack 2's long range, with the attack still `declared`.
  - The runner reads the EO's AEGIS Command and Control choice once, right
    after the force field step. In attack 2 that read landed while the server
    was still moving the attack into targeting, so the EO was not yet offered
    the choice, and the runner never chose. No pass or redirect was committed.
  - The server then holds targeting while Command and Control can still
    redirect (a charged, undamaged AEGIS with a current EO). That hold is the
    table rule, and neither it nor the runner changed in this release.
  - The second attack, and whether the EO can redirect in it, depend on the
    dice. The second run had no second attack and passed.
- **Capybara STAYS, run 1 (723 s; the run after the restart): dice.** Attack 1
  destroyed the Capybara (9 damage), and the runner stops by design: "The
  Capybara was destroyed in attack 1 (a genuine combat outcome)".
  - Before the stop it met C4A.1, the C4A.2/C4A.3 cycle 1 maintenance and
    production, C4B.1 (Macaw dismantling), C4B.2 (Boa recycling and
    reclamation choice) and the C4B.4 mission.
  - Its only refused calls were the runner's own refusal probes and schema
    probes, the same as in the passing default run.
- **Capybara STAYS, run 2 (783 s): the #530 destroyed-ship runner gap.**
  - Attack 1 hit the Dione for 8. At cycle 2 maintenance the server refused
    the dione-engineer's `runMaintenance`: "Flee the destroyed ship before
    taking another ship action." The engineer's escape had begun, so the
    refusal is correct.
  - The runner does not yet skip or reroute actions for a destroyed ship's
    crew (#530).
  - Before the stop it met C4A.1, the cycle 1 maintenance and production,
    C4B.1, C4B.2, C4B.4 and C4B.3 (the scrap path).
- **#617 live large text, run 1 (70 s, load about 10).** At 320 px Chromium
  reported ".candidate-reveal-panel is not shown" and WebKit "the page scrolls
  3px sideways". The #617 lane's handback recorded the same two results, one
  on each side, as intermittent live-session timing at 320 px; both passed on
  rerun there. Run 2 passed every case.
- **PC10.3 all-player disconnect, run 1 (229 s, load 14.4): load.** "The rest
  of the roster was seen well after the miner went silent", then "Timed out:
  Coordination opens without the absent roster". Both are timing assertions.
  Run 2, started at load 5.8, passed.
- **Casting Firestore boundary and PC07 scene layout, run 1 (12 s, 11 s):
  invocation.** The local wrapper did not set `CASTING_RULES_PROJECT_ID` or
  `PC07_SCENE_EVIDENCE_DIR`. With them set, both passed.
- **PC09 composed attack, run 1 (275 s): dice.** Its aftermath step stopped
  before advancing: "fighter-build: needs 2 authentic open capacity slots
  before advancing; found 1". Open slots come only from fighters the attack
  destroys. Run 2 passed.
- **PC09 aftermath branches, run 1 (196 s): dice.** The same stop, with 0 open
  slots. As in 0.5.95, the runner was split: the seven other branches passed in
  one run, and `fighter-build` alone in another.
- **PC08 DRADIS shuttle airspace: a runner timing race, fixed in the runner.**
  The unmodified runner failed 4 times out of 4 on the release head:
  - The first-sweep check (line 428) failed in 2 of the 4 runs (runs 3 and
    5, both started below a load of 4).
  - Runs 1 and 2 passed it and then failed the desktop label check (line
    593). So the label check passed 0 of the 2 times it was reached.
  - A fourth run, of a copy with extra logging, passed. It does not count.

  On the 0.5.95 base the unmodified runner passed 3 of 3:
  - twice on the live merge `6853336ce`, once here and once in the diagnosis
    (a first try here never started, because the emulator slot guard refused
    its Vite);
  - once on `d678df3d1`, in 0.5.95's own record.
  The diagnosis (session notes, `diag-pc08-dradis.md`) found two runner
  assumptions, not a product change:
  - The app keeps one DRADIS mounted across routes, so a return already
    acquired behind the stations page is not acquired again when the console
    opens. The runner emptied its capture list before entering the console
    and waited for a new first acquisition. It passed only when the plot's
    returns remounted in the second before that clear.
  - The evidence that the race predates 0.5.96:
    - On the 0.5.95 merge, the only failure comes from the instrumented
      copy; the unmodified runner never failed there.
    - The unmodified runner also failed once on `7b27c2722`, which comes
      before every suspect lane.
  - After a viewport change the runner measured labels while the corner
    DRADIS was still in its 200 ms size transition (plot 140–146 px against
    a settled 223–253 px). A moment later every label was inside.
  - Players see the same behaviour on 0.5.95: the 1.12 s first enlargement
    still plays and finishes uncancelled, and the settled layout is correct.
  - The fix (`9418ac3bb`) checks the latest stationary first acquisition still
    on the plot, with the duration and no-cancellation assertions unchanged.
    It measures labels after the transition settles, plus two frames. (The
    commit message says one frame; the code waits two.)
  - An independent review (session notes, `review-pc08-dradis-runner-fix.md`)
    found it NOT A WEAKENING, with no edits required. Its follow-ups are under
    Follow-ups.
  - The fixed runner passed twice in the diagnosis on `20f1be61b` (474 s and
    486 s). Here on `9418ac3bb`:
    - Run 1 (274 s) failed at line 811, before the changed code, with
      "readFleetGroupNavigation: INTERNAL". The Firestore emulator logged
      "Transaction lock timeout" while another lane's Functions suite raised
      the load from 2 to 16.
    - Run 2, run alone, passed (468 s, load 5.3 at the start).

**Waivers.**
- PC10.1 scientist fieldwork, candidate discovery and fieldwork reload: covered
  by the CI mirror's `test:pc10-1:emulator` step (1/1, 1/1 and 3/3) on
  `c072f65a4`, whose app and Functions code is identical to the release head's.
- The three `functions/src/*.emulator.test.ts` files: covered by the command
  receipt runner above.
- `prompt-596-range-wait-render.mjs`, `prompt-645-ended-role-render.mjs` and
  `prompt-645-plot-views-render.mjs`: lane review harnesses, not native
  runners; the lanes' reviews ran them on their approved heads.
- `pc10-pending-procedure-ui-recipes.mjs`: a library module with no entry
  point, imported by the PT2A contract and browser checks (22/22, 12/12).
- `console-large-text.browser.test.mjs`, `vite-cache-server.mjs` and its test:
  covered by the CI mirror's console large text gate (149/149).
- `qualification/pc11-live-base-contract.test.mjs`: not a native runner. Run
  with `node --test` on the release head: 20/20.
- The 44 writes and 20 client files that `proofs:affected` could not trace:
  judged by hand. Every native runner that can reach them was rerun above.

## Proof gaps

- **Local only.** Exact-commit GitHub CI, the deployment and live-site gameplay
  are not verified here.
- **#666.** Proven in the real shell with headless Chromium and WebKit 2336 on
  emulators; no physical phone or iOS run.
- **#596.** The PC07 destroyed-host branch has not run natively.
- **#645.** Live sessions keep stored projections and berths until the next
  publication or re-role.
- **Base game.** No fleet split at the cycle 2 election, so its split branch
  did not run.
- **Capybara.** The passing default run had one Wolf attack, so the second
  attack's Command and Control path did not run natively in this release.
- **PC09 aftermath branches.** Proven in two runs (seven branches, then
  `fighter-build` alone), not in one all-branch run.
- **PC08 DRADIS.** Passed only with the fixed runner; the unmodified runner's
  4 failures are the runner race above.
