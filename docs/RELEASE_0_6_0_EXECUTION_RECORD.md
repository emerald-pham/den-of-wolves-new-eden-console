# Release 0.6.0 execution record

Integration branch `integration/release-0600-20261207` at
`2aaeb328f347372f69416f0a5ac1accacef999df`, which includes `main` at the live
0.5.99 release (`fe54f82df`, merged in `8c548634a`). The release branch
`release/0.6.0-fixes` is cut from that head and adds the version, the
changelog entry and this record; see [Release metadata](#release-metadata).
The version is 0.6.0 because the 0.5.x patch limit is reached. GitHub issues
remain the authority for each ticket's definition and state; this record holds
the evidence that does not fit an issue comment.

Deployment verified: 0.5.99, Deploy run 47745674312 (Hosting and 241 Functions, no rules), live build-version 0.5.99 at 2026-12-07T04:43Z

The rollback floor for this release is 0.5.99, the merge on `main`
`fe54f82df`. Its Deploy run's "Verify deployed surfaces" step passed at
2026-12-07T04:31:52Z.

The lane handbacks, the independent risk review files and the native run logs
are session working files outside the repository; their findings and repairs
are summarised here. Evidence is local (callable and domain tests with
Firestore doubles, the rules emulator, Auth, Functions and Firestore emulator
runs, unit and UI tests and headless rendered checks in the real app shell)
unless stated otherwise. Exact-commit CI, deployment and live-site gameplay are
not part of this record.

## What players get

- **A refused command says why (#660).** A scouting request refused because
  the system is out of range or the cycle's request is used, because the fleet
  is paused, or because the shuttle is docked with another part of the fleet
  now shows that reason, and a mutinous ship's refused actions say the ship is
  in mutiny. Before, the console showed a generic "not confirmed, retry" line,
  because `normalizeCommandError` never shows server text. The server adds the
  taxonomy reasons `ship-in-mutiny`, `scout-target-unavailable` and
  `fleet-part-shuttle-away`; the kind stays `conflict` or `permission-denied`,
  so older clients show their generic line. Functions and web.
- **Refusal order: the exact replay first (#660 refusal order and census).**
  `requestScout`, `setSmallShipDocking`, `setPressEnabled`, the facilitator's
  attack-clock intervention and eight older callables
  (`submitCivilUnrestGrievance`, `revealAndroidProof`,
  `shareKnownSystemDetails`, `passWolfFighterLaunchChoice`, `popShipConfetti`,
  `castPresidentialBallot`, `resolvePresidentialElection`,
  `clearTurnAdvanceInterstitial`) now admit the actor, role and part of the
  fleet first, then answer an exact replay, and only then check the ship's
  usability, the pursuit pause and the phase. A caller outside the team, role
  or part hears that refusal whatever the phase. An exact retry of a request
  recorded before its window closed returns its stored reply. A fresh request
  in a closed window is still refused before any write. The three shared ship
  authority helpers check mutiny only after role and part, and a scout shuttle
  docked with another part of a split fleet is refused with its own part line
  before anything reads that ship. Functions and web; no rules change.
- **The scouting console closes ahead of time (#660 census).** A fleet pause,
  or a shuttle the member scope shows with another part of the fleet, closes a
  new request with its reason beside the control. A request whose outcome was
  unknown keeps "Retry same request" during a pause. Web.
- **"Facilitator", not "GM", in more player messages (#681).** The candidate
  request recovery notes (client) and the Commissar purge held by an
  undismissed population or unrest alert (two Functions refusals) say
  "facilitator". Same codes and reasons; nothing stored. The copy guard now
  fails on any player-read "GM" in `src/` unless a reviewed facilitator-only
  entry names it (`facilitatorWording` in `config/player-copy-contract.json`).
- **Station select after a lost station while reconnecting (#530).** A
  heartbeat answer that says the station was taken now applies to a recovering
  view (a resume outstanding, or a session shown without a live server
  snapshot) when nothing newer was accepted since it was sent, so the player
  reaches station select instead of a read-only console. Client only; it fails
  closed and writes nothing.
- **Large text (#617 large text and word splits).** The DRADIS emergency hold
  line stops short of ZOOM on the AEGIS console, the facilitator's compact
  Fleet DRADIS and the phone corner plot; the Wing Commander craft card values
  keep 0.875rem and whole words at 200% text; Hummingbird and Condor closed
  notices, shuttle control text, scouting text and action buttons keep whole
  words on phones; the facilitator's failed-jump panel fits its column with
  44 px buttons; the Hummingbird harvest text follows the text size
  (0.875rem); the scouting notices meet the 0.875rem floor; Jump Drive digit
  steppers, the confetti controls and the failed-jump buttons keep 44 px
  targets; the fighter build and "Move N fighters" buttons are described by
  their closed reason; the Warrior brief's away-mission select wraps in WebKit;
  the facilitator's Fleet DRADIS plot column takes a Tab stop while it scrolls.
  The away-mission card, the Vulcan, Gorgoneion and Warrior command-channel
  procedure cards and the AEGIS Jump Drive power label keep whole words at
  320 px with 200% text. CSS, ARIA and one Tab stop.
- **A held boarding settled at the table (#596).** A Wolf boarding held on a
  stored record no facilitator control corrects (a corrupt craft cargo record,
  a malformed defence split, corrupt choices, a corrupt dice or holder receipt
  record) can be settled by a verified facilitator with the new callable
  `settleWolfBoarding`. The form shows each holder's teams now, committed,
  before, its allowed range and the change, starts each at every committed team
  back aboard and sends only on a second, danger-red `ARE YOU SURE?` click.
  Bounds come from the server (596-A9): no teams created, moved between holders
  or taken from a craft's kept-back teams. The attack results name each changed
  holder; the facilitator console shows the stored settlement as its own
  receipt. A craft's holder reads a "Boarding defence" notice on the craft's
  console when its teams are committed, resolved or settled (596-A10, the
  current cycle only, scoped to the reader's part). Functions and web; no rules
  change and no client write.
- **Not player-facing:** the #530 runner reliability work (the Capybara, split
  Wolf, PC08 boarding, PC09 aftermath and PC09 composed runners, the shared
  proof-port session store, the 592 and 620 render runner repins), the copy
  guard rule and the #682 N3 hook test.

## Release metadata

| Commit | What |
|---|---|
| `a98c109b0` | `package.json` and root lockfile 0.5.99 → 0.6.0 (the 0.5.x patch limit is reached) |
| `7a16ca1ca` | `src/changelog.ts`: the 0.6.0 entry (6 lines and the progress line); the 0.5.99 entry is frozen under its version. `npm run test:copy-consistency` passed; `changelogDisplay.test.ts`, `changelogDisplayProjection.test.ts` and `playerCopyContract.test.ts`, 12/12 |
| `cf5781de0` | P637 render baseline v30 (`config/render-performance-baseline.json`, `docs/RENDER_PERFORMANCE_BASELINES.md`): the release head failed v29 on landing raw bytes (1,860,786 against 1,856,482), and its gzip 507,580 plus the CI host's 473 would have failed by 55; the ceilings are now 509,553 gzip (local + 473 + 1,500) and 1,862,286 raw (local + 1,500). Growth from the final 0.5.99 `main`, built the same way: 1,555 gzip and 5,804 raw bytes, no landing chunk added, all in `session-firestore` (+4,589, #596 readers and #660 reasons) and `session-runtime` (+1,135, #596's request and #530's gate). P637 passed on `cf5781de0` |
| `489b3ebf4` to `babfdea70` | the release typography review's S1 and S2, red first, and the one timeboxed legend attempt and its reverts; see [Typography review fixes](#typography-review-fixes) |
| `b3b71f505` | `scripts/test-pc10-1-fieldwork-reload-reconnect.emulator.mjs`: deletes the branch that expected an exact `requestScout` retry in restricted airspace to be refused, so the retry runs the shared replay assertions (#660's replay-first order, as the unit pin `76c80c2d6`); see [Tests](#tests-added-changed-skipped-or-deleted-and-why) |
| `4d1513e64` | the same runner: the reviewer's N2 row (a new scout request id refused with the Coordination Phase line, a changed payload refused as a collision, no `scout-2` request or receipt) and N1 (the scout's cadence, request and receipt compared after each replay pass) |
| `48965d5bb` | `docs/PRODUCT_MILESTONE_ASSUMPTIONS.md`: 596-A9 and 596-A10 record the #596 re-check and this release's security review, and 596-A10's owner question names the retained-craft path (release review N6, N1) |
| the record commit | this record, and `docs/PRODUCT_MILESTONES.md` "Release 0.6.0 candidate — 2026-12-07" |

No CI fingerprint commit: no lane changed `package.json` scripts or the CI
contract files, and `npm run ci:fingerprint` on the release head reports
"Supported CI fingerprint matches:
c86fa633ddd831841b85a5ee4a1b6789864cd2387abd49f95d8f9b4ee4b2ada9", the 0.5.99
value. Progress: 738 done, 5 partial, 0 active, 8 missing, 0 blocked of 751
(98.27%), from `docs/implementation-prompts.json`, which this release does not
change; `implementationProgress` is unchanged since 0.5.95.

The changelog combines #660's round 1 and 2 lines into one entry (the refusal
reasons) and the census lane's revised line with the replay clause into a
second. #681 has its handback line, #530 its handback line. Large text has the
large-text handback line with one sentence from the word-splits lane. #596 has
one facilitator line from its latest round (the settlement, its figures and the
confirm step). Round 3 changed only facilitator copy, so there is no #596
player line, as the brief directs; the craft holder's notice (596-A10) and the
holder lines in the attack results are therefore not in the changelog. No line
for the runner reliability work, the copy guard or the test-only rounds.

## Lanes and last approved heads

| Integration merge | Lane head | Ticket and lane | Last approved head |
|---|---|---|---|
| `c5019e5a4` | `23e29fa89` | #681 player copy, with the #682 N3 hook test | the release security review on `2aaeb328f` (APPROVED WITH NOTES), which is #681's independent risk review and approves its Functions change; the guard and hook tests coordinator-checked (additive) |
| `c875a61de` | `181a323c5` | #660 refusal order, round 1 | `181a323c5` (APPROVED WITH NOTES) |
| `8c548634a` | `fe54f82df` | `main` (0.5.99) merged in | — |
| `39ace0c1c` | `aeef66038` | #660 refusal order, round 2 (SF1, N1, N2, SF2) | `aeef66038` (APPROVED WITH NOTES) |
| `2681b3369` | `40add1ac5` | #660 refusal order, round 3 (R2-SF1 row) | coordinator (one additive test row; the CA-shared mutation fails it) |
| `ea4bc6345` | `90fa8f7f7` | #617 large text (0.5.99 typography S1–S5, N2–N4) | coordinator (CSS, ARIA, one Tab stop; the red commit's change to the select sweep only widens it) |
| `fb22b0747` | `92ad9ebe2` | #530 runner reliability, round 1 | heartbeat `f77573daa` (APPROVED WITH NOTES); runners `92ad9ebe2` (NOT A WEAKENING WITH NOTES) |
| `284c44acb` | `b9cad56ca` | #530 round 2 (heartbeat N1, N2; runner N1, N2, N3, N5, N6) | coordinator (probes additive, wording, runners tightened only) |
| `fc6c98d71` | `2e71c1f08` | #596 boarding record remedies, rounds 1–2 | `900733b9a` (CHANGES NEEDED); round 2 `2e71c1f08` (APPROVED WITH NOTES) |
| `c58dcf3af` | `82e40815d` | #617 word splits | coordinator (additive gate checks, CSS only) |
| `dfda6903f` | `8483bb88a` | #660 refusal census, round 1 | `8483bb88a` (APPROVED WITH NOTES) |
| `cab100635` | `77ec9815b` | #660 refusal census, round 2 (SF1, SF2, N4 rows and the closed line) | coordinator (additive or stronger rows, one copy line) |
| `2aaeb328f` | `3e6d50bc3` | #596 round 3 (merged-tree validation, R2-N1 wording, R2-N2 rows, the receipt marker) | coordinator (Functions test-only; client copy and display) |

Post-approval commits on reviewed lanes:

- **#660 refusal order round 3** (`40add1ac5`): the reviewer's probe P1 as a
  sixth row in the `requireConsoleAuthority` block of
  `functions/src/shipAuthorityRefusalOrder.test.ts`; deleting the shared-console
  `requireTargetShipUsable()` fails it on `rejects.toMatchObject(MUTINY)`.
- **#530 round 2** (`78be0fea8` to `b9cad56ca`): heartbeat probes P1, P2, P3
  and P6 as tests (each kills one of M2b, M5, M12, M7/M9); the
  "recovering view" comment and README bullet; the PC08 runner accepts an AEGIS
  alert only on its printed threshold (0) or unrest 8 and above (N1); the
  Capybara and split runners accept a loss only from a `begin` or `riot` step
  (N3); the split miss records its draw (N2); evidence fields and header (N5,
  N6). Native `pc10-split-wolf-attack` and `pc08-boarding` passed on
  `b9cad56ca`.
- **#660 census round 2** (`5041b7d19` to `77ec9815b`): SF1 rows (Android,
  election resolution, P.D.F. and Maliades fresh passes; the existing replay
  row's new-pass half now asserts the exact line, stronger), the SF2 grievance
  row, the N4 scout guard rows and the closed line "with another part of the
  fleet" (red `f3289c931` changed the lane's own round 1 rows), the N5 rollback
  case. Mutants A1, A1p, R1, R1p, F1x, G5, K7 and K8 each fail their rows.
- **#596 round 3** (`d87f68e72` to `3e6d50bc3`): R2-N1 wording in 596-A9 and
  the form; R2-N2 rows (R2M4, R2M5, C3, C4 each fail their row); the receipt's
  "not bounded" marker follows the stored flag; "Settling boarding…" while in
  flight; a refusal points to Re-check attack; the bounds line says "every loss
  on the front line" (red `c8fdba0aa` on the render's split "front-line").
- **#617 large text** after the coordinator check: none. **#617 word splits**:
  none. **#681**: none.

The integration merge resolutions: none. Each of the 13 first-parent merges in
`origin/main..2aaeb328f` rebuilds to the identical tree with
`git merge-tree --write-tree` (checked in release validation). The lane-side
merges were clean too; `82e40815d` auto-merged `src/index.css` beside #596's
settlement rules, and `900733b9a` auto-merged `functions/src/index.ts`,
`functions/src/actionAdmission.ts` and the assumptions document.

## Independent risk reviews

| Review | Head | Verdict | Outcome |
|---|---|---|---|
| #660 refusal order (`risk-review-660-refusal-order.md`) | `181a323c5` | **APPROVED WITH NOTES**; no must-fix; SF1 (the plain emergency timer's gate unpinned), SF2 (three record corrections), N1–N6; 27 mutations, 23 killed, 3 equivalent | the pin `76c80c2d6` judged legitimate; SF1, SF2, N1 and N2 repaired in round 2 |
| #660 refusal order round 2 | `aeef66038` | **APPROVED WITH NOTES**; no must-fix; R2-SF1 (the shared-console exit unpinned, test only), R2-N1–N5; 15 of 16 mutations killed | pins `7f021461d` and `ce829bb05` legitimate; R2-SF1 closed by round 3 `40add1ac5` (coordinator-checked) |
| #530 heartbeat reselection (`risk-review-530-heartbeat-reselection.md`) | `f77573daa` (merged `92ad9ebe2`) | **APPROVED WITH NOTES**; fails closed, local only, no server write; N1 (should-fix test gap), N2 (wording), N3 and N4 (residuals that fail closed), N5 (optional) | N1 and N2 in round 2; N3 accepted; N4 is follow-up 3 |
| #530 runner reliability (`review-530-runner-reliability-0600.md`) | `92ad9ebe2` | **NOT A WEAKENING WITH NOTES**; 8/8 mutants caught; the split Wolf retry bound shown natively (a fake bay hit retried; a simulated defect failed at once, rc=1); N1–N6 | N1, N2, N3, N5, N6 in round 2 (coordinator-checked, tighten only); N4 a follow-up |
| #596 boarding record remedies (`risk-review-596-boarding-record-remedies.md`) | `900733b9a` | **CHANGES NEEDED**; MF1 (teams written onto any docked craft), MF2 (after-counts unbounded), MF3 (form without figures or confirm step); S1–S4 | all repaired in round 2; the pin `751901b44` judged legitimate |
| #596 round 2 re-check | `2e71c1f08` | **APPROVED WITH NOTES**; MF1–MF3 hold; S1–S4 done; R2-N1–R2-N7; changed rows `e0ad596c7`, `06b3e276c`, `766ffa6b7`, `57a17fb5e`, `0fcae7fc2` legitimate | R2-N1 and R2-N2 and the receipt marker in round 3 (coordinator-checked); R2-N3 to R2-N7 follow-ups |
| #660 refusal census (`risk-review-660-refusal-census.md`) | `8483bb88a` | **APPROVED WITH NOTES**; no must-fix; SF1 (kill-test gaps), SF2 (the grievance crisis-check move untested), SF3 (no native-proof record), N1–N7; pins `cdc501fc5`, `12cd18206`, `abee7e86a`, `ee4a112cc`, `2a2d9ac2f` legitimate | SF1, SF2, N4 and N5 in round 2 (coordinator-checked); SF3 closed by this release's S9 record |
| **Release security review** (Opus max, `release-security-review-0600.md`) | `2aaeb328f` | **APPROVED WITH NOTES**; no must-fix and no should-fix; N1–N6. It is also #681's independent risk review and approves #681's Functions change (wording only; same `failed-precondition` code, `conflict` kind and conditions; nothing stored) | N4 (deploy) and N5 (rollback) are in [Deploy and rollback](#deploy-and-rollback); N6 updated 596-A9 and 596-A10's review state in the assumptions; N1, N2 and N3 are follow-ups |
| **PC10.1 runner, not a weakening** (`review-0600-pc10-1-runner.md`) | `b3b71f505` | **NOT A WEAKENING WITH NOTES**; N1 (scout replay writes inferred, not observed), N2 (the only native proof of the scout phase refusal was deleted), N3 (unit pin symmetry) | N1 and N2 added in `4d1513e64`; N3 a note |
| **Release typography review** (Opus xhigh, `release-typography-review-0600.md`) | `7a16ca1ca` | **APPROVED WITH NOTES**; no must-fix; S1 and S2 new in 0.6.0 (#596), S3 pre-existing; N1–N7. Every 0.5.98 and 0.5.99 typography item is fixed on this head, shown against the 0.5.99 build in both engines | S1 and S2 fixed before landing (the coordinator ruled them release-blocking; see [Typography review fixes](#typography-review-fixes)); S3 and N1–N5 are follow-ups |

**Coordinator checks.** No separate independent review was needed for these, because
they change copy, CSS, display or tests only, or tighten runners:
- **#681 player copy** (`23e29fa89`): four player-read strings reworded (two
  client, two Functions), same codes and conditions; the copy guard rule is
  additive (existing rules unchanged; 10 files and 133 strings reviewed in as
  facilitator-only); the #682 N3 hook test kills the `return live;` mutant.
  The two Functions refusals are reviewed and approved by the release
  security review (below), which serves as #681's independent risk review.
- **#617 large text** (`90fa8f7f7`): CSS, ARIA and one Tab stop; the red
  commit `ce574cd45` changes the existing select sweep only by widening it
  (panel-button 44 px checks and four real-shell targets; the select rule and
  assertion unchanged); star chart nodes are excluded with a reason
  (follow-up). Final full gate 269/269, "WebKit: 101 ran".
- **#617 word splits** (`82e40815d`): red `73bf33144` (8 checks, all failing
  on the base), CSS-only fix `f1dc89f3e` (no deletions), docs. Full gate
  277/277, "WebKit: 105 ran".
- **#660 round 3**, **#530 round 2**, **#660 census round 2** and **#596
  round 3**: as listed above.

The release security review covers every delta after each lane's last
approved head, the #681 Functions wording, the integration merges, the deploy
order and the rollback to 0.5.99. The coordinator turns on auto-merge only after
both release reviews sign off on the exact head.

### Release review focus

- `settleWolfBoarding` (verified facilitator, one transaction, bounds,
  replay) and the member read of `shuttleBoardingDefence`
  (`getCurrentMemberSession` passes it on; the projection scopes it to the
  reader's part).
- The #660 refusal order and the eight census reorders: each admission before
  the receipt, each phase and pause check after the exact replay, a fresh
  request still refused before any write.
- The #530 heartbeat gate (`heartbeatAnswerIsCurrent` on a recovering view
  only).
- The #681 Functions wording (`applyCommissarPurge`, `populationChange`).
- The integration merges, the deploy order (Functions before the client for
  #596) and rollback to 0.5.99.
- Private-source runs in the release diff.

### Typography review fixes

The coordinator treated the typography review's two new #596 findings as
release-blocking. Both were fixed on the release branch, red first:

| Commit | Kind | What |
|---|---|---|
| `489b3ebf4` | red | `scripts/prompt-596-boarding-settlement-render.mjs`: the contrast probe reads a `color(srgb r g b / a)` ground (Chromium's form for the hold's `color-mix()` red), which it had read as 0–255 channels and so as near-black; it measures legends and labels as well as lines; `settlementTextContrastOnHoldGround` asserts 4.5:1 for every form view; `noticeReadsAtAwayNoticeSize-{craft}` asserts the craft notice at 0.78rem or more. Observed failing on `489b3ebf4` (Chromium and WebKit, 60 views): the form at **4.39:1** in every view and the notice at **0.62rem** (9.92 px, or 19.84 px with 200% text) |
| `1a75ece6a` | fix | S1: `ShuttleBoardingDefenceNotice` adds `console-workspace__status--boarding-defence`, whose paragraph takes the away-notice treatment (`flex-basis: 100%`, `font-size: 0.78rem`), as #645's passenger line does; `.console-workspace__status` is shared by status lines in eight other components and is unchanged. S2: inside `.gm-event-alert--critical`, the settlement fieldset and its nested ship fieldsets read in `--cic-ink` (11.16:1 on rgb(88, 26, 22)) instead of `--cic-muted` (4.39:1). It also added a legend rule that changed nothing |
| `bbe75fb81` | fix | removes that ineffective legend rule |
| `5ec4751cb` | test | the render's overflow check stays on lines (`p`, `li`), as it was before `489b3ebf4`; legends and labels stay in the contrast and size measurements. See the finding below |
| `1f03bd7e4` | red | one timeboxed attempt at the legend finding below: legends and labels back in the overflow check; observed failing on the WebKit 320 px default view only (`596-legend-red`) |
| `02a06eb09` | fix | the settle fieldsets drop the min-content floor inside the hold (`min-inline-size: 0`, `min-width: 0`) and the legends take `max-inline-size: 100%` with wrapping; the render still failed on the same three legends (`596-legend-fix`) |
| `97369a479`, `babfdea70` | reverts | revert `02a06eb09` and `1f03bd7e4`, so `src/` and the render are as on `5ec4751cb` again; the legend overflow is a follow-up |

After the fix the render passes its checks: the notice reads 0.78rem in every
view (12.48 px, or 24.96 px with 200% text) and the form's lowest contrast is
11.16:1. On `5ec4751cb` the render passed (`596-render-final`, 180 s, clean tree): 60 views in Chromium and WebKit at 320×740, 1440×900 and 844×390 with default and 200% text, 46 checks, 0 missed, 0 rendered problems.

**New finding from the widened sweep (not fixed, for the coordinator).** At
320 px with default text in WebKit, the settlement form's legends ("Settle
boarding at the table", "AEGIS // 22 boarding parties", "Dione // 4 boarding
parties") lay out wider than the form and are clipped at the hold's edge
(`gm-boarding-settlement-webkit-narrow-phone-default.png` in the red and green
render evidence). It predates the S1 and S2 fix: the red run on `489b3ebf4`
shows it too. A `display: table; max-width: 100%` legend rule did not change it,
and a standalone fieldset of the same style does not reproduce it, so the
cause is in the hold's layout. Facilitator-only; Chromium and the other sizes
are clean. The coordinator allowed one timeboxed attempt (`1f03bd7e4`,
`02a06eb09`): dropping the fieldsets' min-content floor and bounding the
legends did not clear it, so both were reverted and it is a follow-up.

## Deploy and rollback

This is the one place for the cross-lane deploy and rollback rules. The
rollback floor is 0.5.99, `main` `fe54f82df` (Deploy run 47745674312: Hosting
and 241 Functions, no rules).

1. **Deploy between games.** CI deploys Firestore, then Functions in batches
   of 10, waiting for each batch, then Hosting last
   (`deploy-firebase-surfaces.mjs`); the first failure stops the run before
   Hosting, so the new client never goes live without `settleWolfBoarding`
   (release security review N4). A failed run leaves a mix of old and new
   Functions until it is rerun, as in every batched release; during the
   batches only a facilitator's hand-made call could reach the new callable.
   #596 needs Functions before the client: only the new client calls
   `settleWolfBoarding`, and a new client against old Functions gets
   `not-found`, shows "Settlement failed // refresh the live GM state and
   retry", and the attack stays held, as on 0.5.99. Old GM clients drop the
   hold's `cause`, `settlementTargets` and `holders`, so no form appears and
   Re-check still works; old member clients show the new holder lines as
   ordinary result lines and do not parse `shuttleBoardingDefence`.
2. **Rollback to 0.5.99** (release security review N5). The selector cannot
   compute the reverse delta: `--before 2aaeb328f --after fe54f82df` gives
   `baseline_ancestry=false` and `__unreadable_diff__`. There are two ways
   back. A manual full deployment (`workflow_dispatch`) runs with
   `--delete-functions-missing-from-source` and so deletes
   `settleWolfBoarding`. A revert PR must have a `delete_functions` output
   that names `settleWolfBoarding`; check it before merging. Stored 0.6.0
   data is inert to 0.5.99: its member read has no `shuttleBoardingDefence`,
   so nothing leaks, and `boardingSettlement`, the hold's `cause` and
   `settlementTargets` and the audits are GM-only and dropped by the old
   parsers. A stored-record hold goes back to "held for good", and its stored
   remedy text names Settle boarding, which 0.5.99 lacks.
3. **#596 rollback precaution.** Before rolling Functions back, check that no
   session's `wolfAttackState/current` is `declared` with a
   `boardingSettlement.attackId` equal to its own `attackId`. Old Functions ignore the settlement, lock fresh boarding dice
   over the settled counts and return the committed teams a second time (the
   review's P8: AEGIS 3 → 5, Philia 1 → 2, damage 17 instead of 2). A single
   Firestore query cannot express the check (no two-field compare, and no
   collection-group index on `wolfAttackState`), so it needs a small Admin SDK
   script that reads each session's `wolfAttackState/current` and filters in
   the script (R2-N7). If any such attack exists, let it resolve first (Re-check
   attack, or the trigger on its attack-document write); roll back only when
   none remain. Normally such an attack lasts seconds. Stored settlements on
   resolved attacks, their audit documents, the holds' new fields and
   `shuttleBoardingDefence` are inert to old code.
4. **#660 on a Functions-only rollback** (review SF2, census N5):
   - the scout console keeps the same request on a pause reason
     (`pursuit-emergency-window`, `fleet-ruling-pause`, which 0.5.91+ servers
     already send before their replay), so a request the old server recorded is
     not dropped;
   - the part refusal never arrives, so a request from a craft docked in
     another part commits, as before the lane; but the new console closes a new
     request for a craft the member scope shows outside the reader's part, which
     a 0.5.99 server would accept. That fails closed and matches the 0.6.0
     rule;
   - the helpers return to mutiny-first; exact retries in a closed window are
     refused again. Nothing stored depends on #660.
   An old client on the new server shows its generic line for the new reasons,
   and its exact retries now replay. Rollback is otherwise symmetric.
5. **#681.** Either order works: no client matches the reworded refusals; an
   older client shows the new server wording and a newer client the old one
   until Functions deploy. Nothing stored. Rollback: revert `919972770` (and
   `20dc0975f` with `95143d4e8` if the guard has to go).
6. **#530 and #617.** Web only. #530's rollback is a revert of `f77573daa`
   (its test `212c3abfb` then fails, as designed).
7. **Owner questions that ship provisionally:** 660-A1, 617-A1, 596-A8 (the
   Militia count and front line; still the owner's decision), and the 0.5.99
   list (679-A7's six callables, 679-A1, 679-A3 to A5, #645 Wolf Cult S4).
8. **Deploy set.** `node scripts/deployment-targets.mjs --before fe54f82df…
   --verification-before fe54f82df… --after <head> --current-main-tip <head>`
   gives `targets=hosting,firestore,functions`, 244 Functions (243 reached by
   changed code plus `settleWolfBoarding`, "added to the entrypoint"), and
   `delete_functions=` (empty): no Function is deleted.
   - **Firestore** comes from `config/player-copy-contract.json`, which the
     selector does not classify (`unknown_files=["config/player-copy-contract.json"]`),
     so it adds every target. `firestore.rules`, `firestore.indexes.json`,
     Storage rules and `firebase.json` are unchanged (empty `git diff
     fe54f82df HEAD` for each), so the Firestore deploy republishes
     byte-identical rules and indexes and changes nothing (release security
     review N4). No rules change.
   - **Functions:** 244 of 255 (254 on 0.5.99 plus the new `settleWolfBoarding`).
     Against 0.5.99's 241 it adds `getAncientStationReactorView`,
     `resolveMaliadesMedium`, `resolveMaliadesShort`,
     `setActiveRoleConfiguration` and `settleWolfBoarding`, and drops
     `deleteInactiveSessions` and `expireStalePlayers`, which reach nothing
     changed here. The 11 not deployed keep their 0.5.99 code:
     `deleteInactiveSessions`, `expireStalePlayers`,
     `listGmScoutResolutionLog`, `listMyScoutReports`,
     `listPendingScoutRequests`, `parkShuttlesAtAirspaceClosure`,
     `readMyScoutDiscoveryNote`, `readPrivateScoutResult`,
     `reconcileAirspaceClosureTasks`, `scheduleAirspaceClosureParking`,
     `syncWolfAttackAudienceProjection` (the same 11 the #660 review listed).
     The breadth comes from the shared `commandErrors.ts` (the new `reason`),
     `actionAdmission.ts` text and `requireUsableShip`.
     `syncWolfAttackAudienceProjection` is unchanged, and the deployed 0.5.99
     trigger accepts the new settled lines (`securityCasualties` is in
     `OUTCOME_FIELDS`, and each effect is at most 160 characters).
   - **Rerun on the final code head** `6efceeec4` (2026-12-09, full SHAs):
     identical to the `7a16ca1ca` and `5ec4751cb` runs (the same targets, the
     same 244 Functions, empty `delete_functions`). The commits after
     `5ec4751cb` change only runners, render checks and documentation.

## Tests added, changed, skipped or deleted, and why

Every functional change has a failing test committed before its code, with the
failure observed, except where stated below; the handbacks list each red
result. No unit, Functions, rules or browser test was skipped or deleted; one runner branch was deleted in the release branch (below).

**Not test-first (recorded, not rewritten):**

- **Review-added guards**, each credited only with its mutation kill or as a
  guard:
  - #660 refusal order: `e35ea3a10` (SF1, the plain emergency timer; E3 and
    E3b) and `40add1ac5` (R2-SF1; CA-shared);
  - #660 census round 2: `5041b7d19`, `c7641d02d`, `018f42d05`, `ddc970537`
    and `9f9393372` (A1, A1p, R1, R1p, F1x, G5, K7, K8);
  - #530 round 2: `78be0fea8` (P1, P2, P3, P6; M2b, M5, M12, M7/M9);
  - #596: `d190a0869` (S3 rows, green on the code; M15 killed),
    `e0ad596c7` (a pin green on the old code), `d87f68e72` (R2-N2; R2M4,
    R2M5) and the C3/C4 row in `b921e6c8b` (green on the old code);
  - #681: `23e29fa89` (#682 N3, kills `return live;`).
- **Rendered acceptance added after its fix:** #596 `bc95e1b41` (the red-first
  evidence for that fix is `b921e6c8b`) and `ae94be9ac`/`c08628354` (render
  checks for round 2, which also found the column fault `2e71c1f08` fixes).
- **Runner and tooling changes** (#530) are proof tooling, red-first where a
  pure rule exists (`runner-dice-preconditions.test.mjs`,
  `proofPortSessionStore.test.ts`). The 592 and 620 render repins
  (`59b4bd144`) cite their red runner logs, not a unit test.

**Corrected own assertions, each in a test commit:**

- #596 `0ae177c0b` (the settled held-draw row reads the harness's delete
  sentinel), `7946062ee` (fixture typing), `0fcae7fc2` (helper typing),
  `c8fdba0aa` (rows added earlier in round 3; red on the render's split
  "front-line").
- #660 refusal order `ce829bb05` (the lane's split fixture put the Dione
  Captain in the wrong part; corrected before the fix, then still 7 red and
  4 green against the pre-fix code) and `7f021461d` (the lane's round 1 pause
  row moved: a pause refusal now keeps the retry, review SF2.2).
- #660 census `f3289c931` (the lane's round 1 closed-line rows say "with
  another part of the fleet"), `2a2d9ac2f` (the shared shuttle-away line from
  the refusal-order lane's round 2 names no action, review R2-N1) and
  `77ec9815b` (typing).
- #530 `262cfd9ac` (typing).

**Existing tests changed** (tests on `main` at `fe54f82df`):

- **#660 refusal order** `76c80c2d6`: the scout pin "rechecks the active phase
  before replay…" asserted that an exact retry is refused once airspace
  closes; it now asserts that the retry replays and a new request is refused,
  keeping the request-id reuse half. Reason: #660 item 1 puts the exact
  replay first. The reviewer judged it legitimate.
- **#660 census:** reason in each case, the ticket's admission-first,
  replay-first order; the reviewer judged all legitimate:
  - `cdc501fc5`: the grievance pin "rejects a stale lifecycle, wrong phase,
    and arbitrary ship" is split; an arbitrary ship outside Team Phase now hears
    the team line, and the team's own ship the Team Phase line;
  - `12cd18206`: the confetti endgame pin uses a console that may fire
    (`mock.full = false`), since a read-only console is now refused for the
    console first; the same endgame refusal is asserted;
  - `abee7e86a` and `ee4a112cc`: the ballot and resolution pins expect the
    exact retry outside the window, or after the game ends, to return the stored
    reply; the membership half is unchanged;
  - `018f42d05`: an existing replay row's "new pass" half now asserts the
    exact pause or endgame line instead of any `failed-precondition`
    (stronger).
- **#596** `751901b44`: three rows in `wolfBoardingCallable.test.ts` pinned
  that a boarding hold's remedy does not mention settling; for records no
  control corrects the remedy now names Settle boarding, and the ship-record
  row still offers none. Reason: 596-A9 changes that remedy copy. The reviewer
  judged it legitimate. Round 2's changed rows (`e0ad596c7`, `06b3e276c`,
  `766ffa6b7`, `57a17fb5e`, `0fcae7fc2`) are rows the lane added in round 1;
  the re-check judged each legitimate (bounded settlements, MF1's craft list,
  S2's truthful result, MF3's form).
- **#617 large text** `ce574cd45`: the console large-text gate's select sweep
  is renamed and its `record` helper extended to sweep panel buttons for 44 px
  targets and four more real-shell targets; the select rule and assertion are
  unchanged. Reason: the 0.5.99 touch-target follow-up. Coordinator: only
  widens the sweep.
- **#530 runners** (reviewed NOT A WEAKENING WITH NOTES on `92ad9ebe2`; round 2
  coordinator-checked, tighten only):
  - `scripts/test-pc10-8-capybara.emulator.mjs` (`c9c856f29`, `492367e3a`,
    `b9cad56ca`): a ship out between maintenance steps must be explained by
    that step's own `ship-destroyed` draw, from a `begin` or `riot` step;
  - `scripts/test-pc10-split-wolf-attack.emulator.mjs` (`9ce7154d0`,
    `492367e3a`): a damaged Shuttle Bay is a dice miss only with a matching
    draw from a `begin` or `riot` step the runner sent; at most 8 fresh
    attempts;
  - `scripts/test-pc08-boarding-carryover-http.mjs` (`3f3071b0a`,
    `bfbaa97d3`): an AEGIS alert is a dice miss only when the first attack's
    receipt accounts for it, at the printed threshold or unrest 8 and above;
  - `scripts/test-pc09-aftermath-branches-http.mjs` (`85928a373`,
    `e17efc1cc`): a flight to the craft's own unique dock is recorded, not
    requested; a launch refused as `stale-revision` after the attack revision
    moved is read again, at most twice and recorded;
  - `scripts/test-pc09-composed-attack-http.mjs` (`9f11bd41f`): strictly
    tighter (`hostDestroyedByAttackReceipt` first);
  - the two proof bundles (`832ad60e7`): one shared inert store stub; the
    maintenance fixture clock from `startTurnPhase(1)`;
  - the 592 and six 620 render runners (`59b4bd144`): the waiver is seeded as
    the `{acknowledgedAt, termsVersion}` record, and 592 waits for "Stations
    and consoles";
  - `scripts/runner-dice-preconditions.test.mjs` fixtures (`7d448d4dd`,
    `24d7eb524`): the alert fixture passes `populationThresholds: [0]` and
    `shipUnrest: 8`, and the Icebreaker and bay cases name their step
    (`riot`, `{ action, requestId }`). Reason: the tightened functions read
    these inputs; each existing case keeps its verdict.
- **Import-only edits** (no assertion changed): `b32ace6f8`, `f527f11ee`,
  `a56a3f088`, `1e0cdc199` (a `settleWolfBoarding` mock), `872267f2c`.
- No other existing test changed: every other modified test file in
  `origin/main..HEAD` only gains lines.

**Changed in the release branch:**

- **`scripts/test-pc10-1-fieldwork-reload-reconnect.emulator.mjs`**, an
  existing runner (since `87eb3a84c`), run by CI's `test:pc10-1:emulator`.
  - `b3b71f505` deletes its five-line branch that expected an exact
    `requestScout` retry in restricted airspace to be refused with
    `failed-precondition`. Reason: #660 answers an exact replay before the
    phase check, as the reviewed unit pin `76c80c2d6` already asserts; no lane
    ran this runner, and CI step 35 failed on `7a16ca1ca` and `5ec4751cb`
    ("Missing expected rejection", 2 of 3). The retry now runs the shared
    replay assertions (`replayed`, identical reply, ledger and workspace
    unchanged).
  - **Independent "not a weakening" review**
    (`review-0600-pc10-1-runner.md`) on `b3b71f505`: **NOT A WEAKENING WITH
    NOTES**. N1: the runner read none of the scout's own records, so "no new
    write" was inferred. N2: the deleted branch was the only native-Firestore
    proof of the scout phase refusal. N3: a symmetry note on the unit pin.
  - `4d1513e64` adds, test-only and additive, the reviewer's N2 row (in
    restricted airspace a new request id is refused with "scouting is only
    available during Coordination Phase.", a changed payload under the same id
    is refused as a collision, and neither leaves a `scout-2` request or
    receipt) and N1 (`scoutCadence/3-endeavour`, `scoutRequests/scout-1` and
    `commandReceipts/scout-1` read after the first delivery and compared after
    each replay pass).
  - `npm run test:pc10-1:emulator`: on `b3b71f505` 3 files, 5 tests, all
    passing; on `4d1513e64` the same, all passing.
- **`scripts/prompt-596-boarding-settlement-render.mjs`** (a lane render, not
  on `main`): `489b3ebf4` is the S1 and S2 red check; `5ec4751cb` keeps its
  overflow check on lines; see [Typography review fixes](#typography-review-fixes).
  The `color(srgb …)` parser corrects the contrast it reports, so its earlier
  6.34:1 for the settle form was wrong (4.39:1 before the fix, 11.16:1 after).
- **Four render checks this record cites** (`prompt-596-gm-range-section-render.mjs`,
  `prompt-596-boarding-lapse-render.mjs`, `prompt-596-docked-craft-panel-render.mjs`,
  `prompt-681-gm-wolf-clue-render.mjs`): `5f0fbdf71`, `213e56457`,
  `098ce7bd5` and `6efceeec4` replace each one-line colour parser with the
  `489b3ebf4` parser, unchanged, which reads `color(srgb …)` channels as 0–1.
  Reason: the old parser read a `color-mix()` ground as near-black, so these
  checks could pass a contrast that fails (found by the 0.6.0 retrospective).
  Test only and stricter; no threshold or assertion changed. Parser repaired,
  verdict unchanged (see [Release validation](#release-validation)).


## Native proofs carried from the lanes

- **#660 refusal order:** no native runner ran in the lane (Functions suite
  7,481 at round 1, 7,500 at round 2). No rendered check of the scout console
  (R2-N5); the census lane rendered it (below).
- **#660 census:** no `proofs:affected` record (review SF3). The reviewer's
  list (`proofs-affected-vs-integration.txt`) has 81 runners; 54 call a
  changed callable (all call `clearTurnAdvanceInterstitial`) and 26 also call
  one of the other seven reordered callables
  (`runners-calling-reordered-callables.txt`). No runner asserts a refusal line
  the new order breaks. This release's S9 record reruns or waives each, plus
  the composed post-combat browser helper (`test:pc10-base-proofs:browser`).
  Rendered: the scout console 24/24 in round 1 and 12/12 in round 2, Chromium
  and WebKit at 320x844 with 200% text, 1440x900 and 844x390.
- **#530:** on `59b4bd144` (clean worktree, row 4) `pc10-split-wolf-attack`,
  `pc08-boarding`, `pc09-aftermath-branches-http`, `pc09-composed-attack-http`,
  `pc10-3-station-loss` (`PC10_3_DIAGNOSE=1`, 3/3) and `capybara-default`
  (2,412 s) passed; on the merged `92ad9ebe2` the aftermath runner (two dice
  misses, then complete) and station loss (3/3) passed; on `b9cad56ca`
  `pc10-split-wolf-attack` and `pc08-boarding` passed. No dice-retry runner
  missed natively, so the new miss branches rest on their pure tests (fixtures
  from the real 0.5.99 failures) and the reviewer's native simulated miss.
  Render runners after the repin: 620 Macaw, Maliades, Ally and Philia pass;
  592, Blacksmith and Chacau still fail at later, different points (stale
  pins, follow-up).
- **#596:** rendered 24/24 (round 1), 42 checks and 48 views (round 2) and 46
  checks and 60 views (round 3, `3e6d50bc3`), Chromium and WebKit, 320×740,
  1440×900 and 844×390 at default and 200% text. `pc10-split-wolf-attack`
  (125 s) and `pc08-boarding-carryover-http` (66 s) passed at `cdb103a4b`.
  Functions 7,538 and `npm test` 12,990 at round 2.
- **#617 large text:** full console gate 269/269, "WebKit: 101 ran, 0 skipped"
  on `90fa8f7f7`; typography browser passed; `npm test` 12,902.
- **#617 word splits:** full gate 277/277, "WebKit: 105 ran, 0 skipped";
  typography browser passed; `npm test` 12,933.
- **#681:** `test:functions` 7,463 and `npm test` 12,876; no rendered check
  (status-line text only).

## Follow-ups

Not built here; each is folded into its ticket.

- **#660:**
  - 660-A1 (provisional): a pause refusal describes the caller's own part
    without naming it; a legacy window with no stored paused list keeps the
    whole-fleet lines outside `jumpShip` (an owner question since 2026-12-04);
  - the census's `requireUsableShip` report: of 36 direct calls, two run before
    role or part admission, `attemptNebulaJump` (`index.ts:24126-24132`, the
    phase, deadline and usability before `requireShipCrewAuthority`) and
    `contributeAncientStationReactor` (the Station's part last); two check
    before the exact replay, `commitWolfEscortRangeActionChoice` and the scout
    taxi courier replay validator; every other site runs after role and part;
  - R2-N1 (done in the census), R2-N2 (an honest scout press logs a security
    denial), R2-N3 (a corrupt cycle reads the docked ship's phase before the part
    check), R2-N4 (Voyage 33 movement replays re-check the host's mutiny), R2-N5
    (closed by the census render);
  - order review N3 (inline lifecycle checks, such as
    `runWolfAgentDetectorTest`'s), N4 (the `scout-target-unavailable` line is
    broader than its text), N6;
  - census N1 (the fighter pass's moved usability and mission-movement checks
    unpinned), N2 (confetti's spent-dispenser replay unpinned), N3 (the Android
    source pin reads another function's guard), A3 (a taxied reader whose anchor
    ship is in another part);
  - `requireMaintenanceRoleAuthority`'s unreachable branch; the
    `EndeavourFieldUpgradePanel` undocked reason; `shipActionClosureRefusal`.
- **#530:** heartbeat N3 (a newer member record from the player listener does
  not stop an older answer; accepted residual, fails closed) and N4 (the
  reverse ordering, follow-up 3, fails closed; do not loosen the version
  check), N5 (optional hardening); runner N4 (one revision check before the
  launch view re-read); repin or retire `prompt-620-render-blacksmith`
  (`prompt-592-render` and `-chacau` pass in this release's S9 record); other runners still seed the
  waiver as a bare timestamp (608, 388, 591, 583, 604, 386, 603, 602, motion
  safety, PWA rollover); the launch race on `launchPdfEscortWing` and
  `launchDioneMaliades`; a store-stub contract for proof ports;
  `WolfCommanderCycleAttackDialPanel.test.tsx` failed once under load.
- **#596:** 596-A8 stays the owner's decision; R2-N3 (a committed craft no
  longer docked deadlocks the settlement), R2-N4 (stale hold figures), R2-N5
  (an unreadable Militia choice blocks recording a real death), R2-N6 (holders
  bounded one at a time), R2-N7 (the rollback script); two facilitators
  settling at once; 596-A10's latest notice with its cycle (a new issue);
  #624 snapshot holds with no remedy beyond Re-check; a craft-cargo
  correction control; the transient "Location snapshot unavailable" notice in
  render runs; a member-read field-list test per new member-visible field.
- **Release security review notes:**
  - N1: the member projection adds a retained craft to its holder's craft set
    with no part check (`functions/src/memberSession.ts:179-181`, against the
    lost-craft filter at `:347-358`), so a holder in the other part of a split
    fleet reads the boarding notice of a craft that passed into their custody
    when its host was boarded and destroyed, in the same cycle (probe R4). It
    needs a rare state, and the retained record already disclosed the host's
    destruction. Name this path with 596-A10's owner question: accept it as
    "the craft is back with its holder", or filter retained craft as
    `projectLostCraft` does. The member read also carries earlier cycles'
    notices, which the console does not show;
  - N2: two `settleWolfBoarding` checks have no behavioural test: the game,
    pause and closed-session gate (`functions/src/index.ts:8950` and the
    step's inner gate at `:37572`, pinned only by the source-level
    `terminalFreezePolicy.test.ts`) and the docked-craft check
    (`index.ts:8991-8994`, defensive). Ready-made probes (PS2 and others) are
    in the review evidence; landing them is optional;
  - N3: request ids and server-named records share the Wolf attack audit
    collection. This predates 0.6.0 and fails closed for an existing record;
    no action (optional hardening: a character request ids cannot contain).
- **#617:** 617-A1 stays provisional pending the owner; star chart nodes
  project 33–43 px (a 3D design change); the AEGIS Jump Drive eyebrow "FTL
  navigation // coordinate lock" splits in WebKit at 320 px default text
  (pre-existing); the Gorgoneion check renders offline without small-craft
  readings.
- **#681:** the escape-record repair remedy names "the GM console"
  (`functions/src/index.ts:4443`); the GM console's own headings mix "GM" and
  "Game master"; Functions copy is still reviewed by hand.

- **Release typography review (follow-ups, not fixed):**
  - S3 (pre-existing in 0.5.99): at 320 px with default text and a destination
    locked, the AEGIS Jump Drive header splits words ("contr / ol" in
    Chromium; "Driv / e", "cont / rol", "navigatio / n", "coordinat / e" in
    WebKit), because the header wraps only under 9.5rem; let the badge take its
    own row wherever it would squeeze the title;
  - N1: in WebKit the Fleet DRADIS plot column's outline shows only when the
    dialog was opened from the keyboard (the shared `useDialogFocus` trap moves
    focus by script);
  - N2: the facilitator's compact DRADIS splits contact names in WebKit short
    landscape (pre-existing);
  - N3: the settle form's inputs and reason textarea use the preparation
    field's 0.72rem, and typed words wrap mid-word in the 133 px textarea at
    320 px with 200% text;
  - N4: whether a real settlement refusal clears what the facilitator typed
    (the reviewer's offline harness re-applied the hold) is not established;
  - N5: the confetti dispenser notice at 0.48rem and 2.8:1, the Jump Drive
    power rail at 36 px, the Starlight console link at about 40 px, the
    Settings email link, the lock icon's serif fallback, distant plot contacts
    at 3.98:1 and the player's hold small line at 0.5rem, all unchanged from
    0.5.99;
  - the WebKit settle-form legend overflow at 320 px found by the widened
    render sweep (see [Typography review fixes](#typography-review-fixes)).

**S9 runners (this release's native record):**
- `test-pc09-authenticated-recovery` line 562 throws when the member read has
  no `maliadesState`; it should assert the field (the cause of run 2's absent
  field is not established);
- `test-pc10-3-all-player-disconnect` subtest 2 reads Firestore before the
  browser records the `beginOpenAirspacePhase` reply, so contended calls can
  fail it;
- the #596 boarding lapse render takes no contrast reading on the
  facilitator's declaration-deadline line (no `p`, `li`, `span` or `strong`);
- a shared colour parser for the render checks (a separate candidate ticket).

**0.5.99 typography S1–S5 and N2–N4, closed by #617 large text:**
- S1 (the DRADIS hold line under ZOOM): the compact plot's clock stops a gap
  short of ZOOM, and under 10rem ZOOM keeps only its 44 px target;
- S2 ("Constructio/n" on the craft cards): values keep 0.875rem, and under a
  12rem workspace the grid and card insets drop to 8 px (`941bbde44` repaired
  a first fix that went under the floor);
- S3 (Hummingbird and Condor closed notices): phone text and buttons stop at
  6vw;
- S4 (the failed-jump panel): a one-track grid, wrapping rows and selects,
  44 px buttons;
- S5 and N2 (`.hummingbird-harvest` at a fixed 14 px; notices at 13.6–14 px):
  0.875rem harvest, 1rem actions, the scouting notices at 0.875rem;
- N3: `aria-describedby` from the build and Move buttons to their reason;
- N4: the real cause of the WebKit Warrior brief's sideways scroll was the
  away-mission card's opportunity select, which WebKit laid out on one
  unbroken line (F-3's sentence), not the DRADIS grid lines the 0.5.99 review
  named; hiding the grid changed nothing. The select now wraps.

**Owner decisions** (recorded, not built): 660-A1; 617-A1; 596-A8 (including
the round 3 front-line reading and a facilitator's mid-boarding raise); the
0.5.99 list (679-A1, F2-Q1, F2-Q2, 679-Q3, the six 679-A7 (4) callables, 679-A6
item 3, 596-A4 to A7, 645-WC-A1 and S4, #681's past changelog runs and the
private file-name citations in `docs/PC08_RANGE_ASSUMPTIONS.md`, #543 rotation,
the PDF purge).

## Release validation

All local, Node 22.12 on macOS, in the release worktree on emulator row 1
(Vite 5174, Auth 9109, Functions 5011, Firestore 8090), with heavy steps run
one at a time at a 1-minute load under 8 under `nice -n 19`. The CI mirror ran
on `7a16ca1ca` (steps 03 to 40) and `cf5781de0` (41, 42 and the P637 rerun);
`cf5781de0` changes only the P637 baseline and its document.

**Coordinator checks repeated here.** Each of the 13 first-parent merges in
`origin/main..2aaeb328f` rebuilds to the identical tree with
`git merge-tree --write-tree`. `npm run ci:fingerprint` matches
`c86fa633…`. The private-source seven-word check over `origin/main..HEAD`
found 0 runs in the added lines and 0 in the commit messages
(repeated on `6efceeec4` on 2026-12-09: 0 and 0).

**CI mirror** (every `verify` step in CI order):

| Step | Result |
|---|---|
| Typography release gate | 14/14 |
| Proof preflight | passed |
| PC10 base proofs | 22/22 |
| Branch cleanup, deploy batching, local CI handoff, auto-merge, tooling contracts | 39/39, 32/32, 85/85, 108/108, 84/84 |
| Roadmap, prompt tracker, coordination docs, threat model | current (751 prompts); 68/68; passed (738/751); 9/9 |
| CI fingerprint, copy consistency | match; passed |
| Lint, lint scripts | 0 errors (24 warnings, none new); 0 problems |
| Unit | 472 files, 5,469 tests |
| Functions | 324 files, 7,603 tests |
| Rules | 10 files, 247 tests |
| Casting build, built-site gate, font consistency | rc 0; passed; 69/69 |
| Red alert browser, PC10 base browser | 1/1; 12/12 |
| Typography browser | passed (56 PC01 cases, 7 surfaces, 8 Voyage renders, 4 viewports, both motion profiles) |
| Cycle briefing browser | 6 renders, 2 held 200% scroll checks, 6 GM access reach checks |
| Site access browser | 10/10 |
| Console large text (`CONSOLE_TEXT_REQUIRE_WEBKIT=1`) | 272/272, **WebKit: 105 ran, 0 skipped**; no leaked Vite folder (the lane's 277 included the 5 `vite-cache-server` tests) |
| Console notices | 1/1 |
| Ticker browser (release-critical smoke gate) | 47/47 |
| P637 render performance | **failed on v29** (raw 1,860,786 against 1,856,482); recalibrated to v30 in `cf5781de0` (see [Release metadata](#release-metadata)); **passed on v30** |
| Bundle size, Functions build, Functions artifact | passed; rc 0; verified |
| PC10.1 emulator (`test:pc10-1:emulator`) | **failed on `7a16ca1ca`**: the reconnect runner's test 2 expected an exact scout retry in restricted airspace to be refused, which #660 now replays (2 of 3; the other two files passed). Repaired in `b3b71f505` and extended in `4d1513e64` (see [Tests](#tests-added-changed-skipped-or-deleted-and-why)); **passed** on both, 5/5 |
| `git diff --check origin/main HEAD`, PC11 live base contract | clean; 20/20 |
| Dismantling words, phone scenes (WebKit required) | Chromium 9 ran, WebKit 9 ran, 0 problems; the same |
| PC08 scene layout | 2/2 |

**S9 native record.** Runs are unseeded, one at a time under `nice -n 19`,
each started only below a 1-minute load of 8 (the load read at start was 1.55
to 8.53; it rises between the gate and the start line). Raw logs are in the
session notes (`validation-logs/s9/`).
- **Heads.** The quiet list, PC10.3 station loss and PC07 unavailable EO ran on
  `cf5781de0`. Everything else ran on `48965d5bb` (2026-12-07, and resumed on
  2026-12-09 after the owner's hold and a reboot), except the four parser-port
  reruns and the PC10.3 all-player-disconnect rerun on `6efceeec4`. Between
  `cf5781de0` and `48965d5bb` the source changes only the S1 and S2 CSS and
  one class name on the boarding defence notice (`1a75ece6a`, `bbe75fb81`);
  every later commit changes runners, render checks or documentation.
- **What ran.** `proofs:affected` names 85 entries, 73 writes it cannot trace,
  17 files it cannot analyse and 14 client files. Every listed runner ran:
  - the three `functions/src/*.emulator.test.ts` files run inside
    `command-receipt` (its config includes `functions/src/**/*.emulator.test.ts`);
  - the three PC10.1 runners are CI step 35 (`test:pc10-1:emulator`, above);
  - `scripts/proofs-affected.mjs` is the tool itself.

  Added by hand:
  - the brief's always-run set and the quiet list;
  - the #596, #660 and #681 render checks;
  - the 592 and six 620 render runners this release repinned (`59b4bd144`),
    which `proofs:affected` cannot analyse.

  The 17 unanalysed files are the copy contract and its script, the package
  files, those seven render runners, the proof-port store, two proof bundles,
  the large-text gate and the dice-preconditions test, each covered by a run
  here or by the CI mirror. The 14 client files are covered by the
  browser-member runners below, the renders and the CI mirror's browser gates.
  The 73 untraced writes are in callables whose runners all ran.

| Runner | Result | Time | Notes |
|---|---|---|---|
| PC09 composed attack, PC08 composed attack, PC07 split, PC10.3 reconnect and stale actions, split Wolf attack, PC08 DRADIS shuttle airspace (HTTP) | pass | 606 s, 159 s, 39 s, 84 s, 36 s, 124 s, 476 s | quiet list, `cf5781de0` |
| **PC09 authenticated recovery** | **failed twice; passed on run 3** | 161 s; 175 s; 182 s | below |
| PC10.3 station loss, PC07 unavailable EO and Press | pass | 104 s, 120 s | `cf5781de0` |
| PC07 clock, PC08 boarding carryover, PC09 positive, **PC11 launch** | pass | 23 s, 60 s, 230 s, 89 s | — |
| **PC09 aftermath branches (HTTP)** | **failed to start; passed on run 2** | 2 s; 605 s | below |
| #660 scout console render; #596 boarding lapse, docked craft panel, GM range section and range wait renders; #681 GM Wolf clue render | pass | 37 s; 163 s, 80 s, 88 s, 650 s; 87 s | on `48965d5bb`, before the parser port |
| #596 boarding settlement render | pass | 180 s | on `5ec4751cb` (source identical to the head); see [Typography review fixes](#typography-review-fixes) |
| Wolf Agent Detector (HTTP), PC06 scout taxi, #666 release on clear | pass | 42 s, 15 s, 101 s | — |
| Command receipt (the three `functions/src/*.emulator.test.ts` files) | pass | 49 s | 3 files, 109 tests |
| GM P.D.F. news relays, PC07 member history (HTTP) | pass | 57 s, 20 s | — |
| Base game (`test-pc10-7-base-game`) | pass | 2,847 s | the facilitator closed the session after the debrief |
| Capybara, default; Capybara, STAYS | pass | 2,274 s; 1,965 s | — |
| **PC10.3 all-player disconnect** | **failed once (subtest 2); passed on rerun** | 211 s; 210 s | below |
| 49 other `proofs:affected` and HTTP runners | pass | 10–698 s | the list below |
| #592 render; #620 Ally, Chacau, Macaw, Maliades and Philia renders | pass | 4–6 s each | 592 and Chacau now pass; they failed in the #530 lane |
| **#620 Blacksmith render** | **fail: stale runner; waived** | 15 s | below |
| **Parser port reruns** (`6efceeec4`) | boarding lapse and docked craft pass; GM range section and #681 failed once each in setup, passed on rerun | 171 s, 77 s; 90 s then 81 s; 147 s then 87 s | below |

The 49 other runners:
- the P station producer auth proof;
- #617 live large text;
- 623 contention;
- GM facilitator responsibility;
- PC05 jump concurrency;
- PC06: demo, fleet groups, jump system, maintenance refuel, Starlight refuel,
  voyage host sync, voyage maintenance, Gorgoneion support and mission
  transaction;
- PC07: airspace, full attack, navigation, normal UI and maintenance matrix;
- PC08: tour session recovery and union shuttle proof;
- PC09: crisis election, deduction prelude, DRADIS recovery, executive
  workspace, threats and Voyage hooks;
- PC10.1: explorer discovery and scientist proof;
- PC10.2: attack scrap, Boa reclamation and wing mission;
- PC10.3: attack reconnect, mission privacy, mission reconnect, private
  audiences, projection reconnect and role reassignment;
- PC10.5: attack unheld craft and station (698 s);
- PC10.6: nebula and Ring v1;
- PC10.7: base sparse (695 s), Battle Sheet Admiral and craft;
- PC10.8: Capybara isolation and sparse;
- the ticker live short landscape check;
- the companion Firestore boundary.

**Failed runs and their diagnoses.** No failure points to a defect introduced
by this release. No runner was changed to make a rerun pass.
- **PC09 authenticated recovery.**
  - Run 1 (`cf5781de0`): a dice outcome. The ordinary short-range combat
    produced 0 P.D.F. losses, which the runner requires (line 494).
  - Run 2 (`48965d5bb`): line 562 threw a `TypeError`, because
    `member.session.maliadesState` was absent from the Executive Officer's
    member read and `JSON.stringify(undefined)` has no `includes`. The run's
    evidence folder was lost in the 2026-12-09 reboot and its log was
    overwritten by run 3, so the exact state is not recorded. The member read
    carries `maliadesState` only when the stored record exists and passes the
    operational view's checks. No 0.6.0 change touches the Maliades state,
    its operational view, the escort range or the Maliades callables
    (`git diff origin/main HEAD` on `maliadesState.ts`,
    `maliadesOperationalView.ts`, `wolfEscortRange.ts`, `maliadesCallable.ts`
    and the Maliades lines of `index.ts` is empty); `memberSession.ts` only
    adds `shuttleBoardingDefence` to the craft fields.
  - Run 3 (`48965d5bb`, load 4.2) passed. The runner passed on 0.5.96 to
    0.5.99 and in the #596 lane. Not reproduced; the line-562 crash is a
    runner fragility (it should assert the field, not throw), a follow-up.
- **PC09 aftermath branches, run 1:** the Firestore emulator failed to start
  (2 s, infrastructure). Run 2 passed (605 s).
- **PC10.3 all-player disconnect, run 1:** subtest 2 ("the sparse returning
  roster continues into Coordination") found Coordination open but no
  recorded 200 reply to a returning member's `beginOpenAirspacePhase`. Two
  members called it at once. The two transactions contended and took 6.5 s
  and 7.1 s, and the test's Firestore poll saw the airspace lifted before
  the browser recorded either reply: the subtest failed between the two
  "Finished" lines. That is a race in the runner's check, not in the product;
  the session state was correct. The rerun passed (210 s).
- **#620 Blacksmith render:** it times out waiting for "waiting for the
  current live projection before retrying" in the Blacksmith repair region,
  the same point the #530 lane and its review recorded. Waived as a stale
  runner (follow-up: repin or retire).

**Parser port (0.6.0 retrospective).** `489b3ebf4` taught only the #596
settlement render to read `color(srgb …)` colours. Four other render checks
that this record cites still read every number as a 0–255 channel, so a
`color-mix()` ground read as near-black and could pass a contrast that fails.
`5f0fbdf71`, `213e56457`, `098ce7bd5` and `6efceeec4` port the same parser,
unchanged, into the GM range section, boarding lapse, docked craft panel and
#681 GM Wolf clue renders (test only; stricter, not weaker).
- **Result: parser repaired, verdict unchanged.** Every measured view
  meets 4.5:1, and the lowest is 6.34:1:
  - boarding lapse: 96 views measured, lowest 6.34:1;
  - docked craft panel: 24 views, lowest 6.34:1;
  - GM range section: 24 views, lowest 7.39:1;
  - #681 GM Wolf clue: 50 views, lowest 6.34:1 (the alert 7.74:1).
- **The two first-run failures were in setup, before any measurement.**
  - The GM range section's first run timed out waiting for the facilitator's
    "GM joined" button (30 s), so it measured no view.
  - The #681 first run missed its Chromium receipt view
    (`gm-wolf-receipt-shown-chromium`), yet measured the other 44 views at
    6.34:1 or more.
  - Both passed on rerun with no change.
- **Not measured.** The lapse render's facilitator declaration-deadline line
  holds no `p`, `li`, `span` or `strong`, so its 12 views carry no contrast
  reading, before the port as after (a follow-up). A shared parser for the
  render checks is a separate candidate ticket.

## Proof gaps

- Exact-commit CI, deployment and live-site gameplay are not part of this
  record. Local green is not CI or live Firebase health.
- The CI host's gzip figure for v30 is the local figure plus the 0.5.99
  host gap (473 bytes); if CI fails on gzip, the next calibration takes the
  CI-host figure from the failing assertion, plus 1,500.
- No dice-retry runner missed natively in the lanes; the new miss branches
  rest on their pure tests and the #530 reviewer's simulated miss.
- 596-A8, 596-A10 (with the release review's N1 path), 617-A1 and 660-A1 are
  provisional pending the owner.
- `settleWolfBoarding`'s game, pause and closed-session gate and its
  docked-craft check have no behavioural test (release security review N2).
- The PC09 authenticated recovery line-562 crash was not reproduced and its
  evidence was lost in a reboot; its cause is not established.
