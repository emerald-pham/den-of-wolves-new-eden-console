# Release 0.5.95 execution record

Integration branch `integration/release-0595-20261204` at `a9a8efa0c`, built on
`main` at the live 0.5.94 release (`eb5a19fe4`). The release branch
`release/0.5.95-fixes` is cut from `a9a8efa0c` and adds the version, the
changelog entry, the Z1A tracker snapshot and this record; see
[Release metadata](#release-metadata). GitHub issues remain the authority for
each ticket's definition and state; this record holds the evidence that does
not fit an issue comment.

Deployment verified: 0.5.94, Deploy run 47316476143, live build-version 0.5.94 at 2026-12-04T11:10:02Z.

The lane handbacks, the independent risk review files and the native run logs
are session working files outside the repository; their findings and repairs
are summarised here. Evidence is local (callable and domain tests with
Firestore doubles, the rules emulator, Auth, Functions and Firestore emulator
runs, unit and UI tests and headless rendered checks) unless stated otherwise.
Exact-commit CI, deployment and live-site gameplay are not part of this record.

## What players get

- **A private brief arrives live (#670).** A player who joins in the lobby,
  before casting, sees their private role brief as soon as it is dealt, and a
  replacement Wolf Commander their targeting dice, without reloading. Before,
  the brief listener was bound once at join and never rebound to the new
  assignment.
- **The Press Officer's start brief (#671).** The player holding the Press
  console can open the `press-officer` brief dealt at the start of the game
  from their Roles screen, live at the start. A rules branch lets only the
  server-recorded Press holder read that brief, and the client helper names
  it.
- **Fewer offline flickers on resume (#666 follow-up).** A reload or a
  return to the console now shows one brief reconnect at most, instead of up
  to three offline flashes per resume. It is not flicker-free: the release
  typography review (mn1) saw a red OFFLINE for about 70–110 ms on a tab
  return and an "Offline" flash of 17–41 ms on 5 of 6 reloads, in both
  engines. The fleet panel still remounts on a tab return (about 2 s on the emulator
  dev server and under 0.1 s in the local production build, and longer on a
  slow network, while the resume connects from cache), and the reload residual of about 20–40 ms (a
  page with no earlier listener whose first member read lands before its
  first player snapshot) remains; both are tracked on #666. A resume's connection generation is no longer treated as an actor
  change, a restarted listener inherits the actor an earlier listener
  confirmed (only to skip a withdrawal, never to raise freshness), and the
  player's own brief refusal and the setup-receipt refusal no longer count as
  listener errors.
- **The airspace waits for a Wolf attack (#530).** A console no longer asks to
  open the airspace while a declared Wolf attack holds it, including after a
  null, cached or reconnect snapshot of the attack view and when a newer
  restricted broadcast follows the declaration (`TurnPhaseCoordinator`).
- **Long-lived consoles see the next attack (#596, part).** The attack member
  view is ordered by (cycle, revision), so a console open from one Wolf attack
  to the next shows the new attack from its first step.
- **Fleet-group berths stay valid (#645, part).** A kick of a role holder, a
  setup narrowing of the vessel list and a casting recast now keep every
  stored berth inside the record's members and vessels, so the other crews'
  ships keep working, new players can join after a player-count change, and a
  recast player starts on their new role's ship.
- **Large text and the held-briefing sign-in (#617 and #666 polish).** At 200%
  text on small phones, ship cards, starmap notes, Jump Drive help and ruling
  notes keep whole words; pursuit 10 reads in `--cic-danger-text` in both
  destination lists; two stacked notices start below the header. The held
  briefing's GM sign-in matches Settings, says plainly when a password is not
  accepted, clears the field, and keeps focus and the transmission in view.
- **Not player-facing:**
  - #668: the member change cursor digests only the caller part's own sites.
  - #669 phase 1: readers accept per-part candidate revisions
    (`partRevisions`); the write gate `CANDIDATE_PART_REVISION_WRITES` is
    `false`, so nothing changes until phase 2.
  - #660: `jumpShip` reads the emergency window's real parts, and the shared
    gate fails closed only on an unreadable paused list (legacy data only).
  - #530 runner repairs and the PC09 positive proof; the Z1A tracker snapshot
    (#129).

**Not in 0.5.95:** `ticket/645-start-projection` (CB-O1 and CB-O2), which
targets 0.5.96, and #669 phase 2 (the gate flip).

## Release metadata

| Commit | What |
|---|---|
| `0f3ce9170` | `package.json` and root lockfile 0.5.94 → 0.5.95 |
| `bdd14d8f9` | the Z1A tracker snapshot from the 0.5.94 closeout (`tracker-z1a-snapshot.patch`, applied cleanly; `generate-prompt-views --check` current, 751 prompts) |
| `fc915070d` | `src/changelog.ts`: the 0.5.95 entry (8 lines); the 0.5.94 entry is frozen under its version, and its held-briefing line now says the facilitator keeps the clear control "even after their device's GM access lapses, and can sign in to GM access again from the held screen" (polish lane n12). Copy consistency passed; the progress, header and changelog display tests passed 70/70 |
| `868e9d3b2` | this record, and `docs/PRODUCT_MILESTONES.md` "Release 0.5.95 candidate — 2026-12-04" |
| `47cab303a` | release security review S1, N1–N4 and N6: the #666 changelog line and the record and milestone text |
| `d52f06974` | render baseline v26 (`config/render-performance-baseline.json`, `docs/RENDER_PERFORMANCE_BASELINES.md`, this record) |
| `d678df3d1` | release typography review mn1 (the #666 changelog line, and the record and milestone text) and n1 (a no-break space in "pursuit 10") |
| `82951efba` | this record: the release validation, the S9 native record and the N6 wording |
| the next commit | this record: the security final glance F1 (the typography review row) and nits F2–F5 |
| none | CI fingerprint: `npm run ci:fingerprint` matches `4fbfd681…`; no `package.json` script changed, and the version bump is excluded by design |

Progress: 738 done, 5 partial, 0 active, 8 missing, 0 blocked of 751
(98.27%), from `docs/implementation-prompts.json` after the Z1A snapshot. The
0.5.94 closeout's single prompt-tracker update closed 23 prompts (P215b, P223b,
P541–P549, P563–P566, P584, P585, P593, P619, P641, P642, P647, P649) with
verified GitHub readback. No catalog-count test needed a change: the
implementation progress, `AppHeader` and `prompt-tracker` consumer tests read
the catalog or historical entries, and passed on the snapshot (68/68 for the
consumers).

No changelog line for #668, #669 phase 1 (invisible while the gate is off) or
#660 (legacy data only).

## Lanes and last approved heads

| Ticket | What changed | Last approved head |
|---|---|---|
| #668 | Member cursor digests only the caller part's sites | `c41f9f603` (re-check APPROVED `c1a2405d3`) |
| #669 phase 1 | `partRevisions` reader support; write gate off | `91ce73110` (re-check APPROVED) |
| #670 | Lobby-joined player gets the private brief live | `b2378a9af` (round 2 APPROVED); round 3 `21647f7cc` test-only |
| polish (#617/#666) | Large text, the held-briefing GM sign-in, n14 follow | `fbc30b6d3` (typography re-check signed off) |
| #660 | jumpShip reads the window's real parts; shared gate fails closed on an unreadable paused list | `668c81747` (APPROVED); round 3 `456010832` test and comment only |
| #671 | Press holder reads the Press Officer brief | `749bc1498` (APPROVED); round 3 `5301a9e5e` test-only |
| #530 | Airspace hold while a Wolf attack holds it; runner repairs; PC09 positive proof | `bbd168c3a` (APPROVED); round 2 `8a7ff5be9` test-only |
| #596 (part) | Attack member view ordered by (cycle, revision) | `47d2b9a06` (APPROVED) |
| #645 (part) | Kick, setup narrowing and casting recast keep berths valid | `c5457ef14` kick and vessel (round 2 APPROVED); `227dd1c1c` casting (APPROVED), then `cf19f3f3e` test-only |
| #666 (follow-up) | No live→offline blip on resume | `7bc0f3b80` (round 2 re-check APPROVED) |

## Independent risk reviews

| Review | Head | Verdict | Outcome |
|---|---|---|---|
| #668 member cursor | `b14a4722e` | APPROVED; S1, N1–N4 | Re-check APPROVED `c1a2405d3`: S1 (one member view of a site), N1, N2 resolved; N4 the Ring runner passed natively; new optional notes N5, N6. Corrections for this record: the base differential failed 159 of 600 pairs (not 3); parts whose only own records are P or O records also get a one-time cursor change; `proofs:affected` listed 48 runners |
| #669 part revision | `6c28d5497` | APPROVED; S1 (mixed old/new callables stall split-fleet Ring work and allow an ABA match), S2 (three surviving mutations), N1–N5 | Re-check APPROVED `91ce73110`: S1 resolved by shipping phase 1 with writes off (the build behaves as the base; 0.5.94↔0.5.95 windows behave as 0.5.94); S2 pins kill M11, M5 and M8; new notes R1 (file the gate-on follow-up before #669 closes) and R2 (optional pin) |
| #670 brief listener | `e8a394f2f` | APPROVED; S1 (no test for the restart safeguards), S2 (test-first account), N1–N5 | Round 2 APPROVED `b2378a9af` (the N1 race fix in `src/lib/firestore.ts`), with S3 to land as a test; N6: N1 is not test-first (below); N7 accepted; N8 pinned in round 3 |
| #671 Press holder brief | `749bc1498` | APPROVED; S1 (member-feed start signal untested), S2 (a Press claimed after the start is never dealt a brief: tracking), N1–N3, O1–O3 | Round 3 `5301a9e5e` adds the S1 member-feed tests (mutation KM3 killed) and the O2 helper table test; test-only, so no re-review needed per the review. S2 stays on #671 |
| #660 split refusal | `668c81747` | APPROVED; S1 (AC2 record), S2 (pre-existing kick corrupts a berth: became #645), S3 (one jumpShip test), N1–N4, O1–O3 | Round 3 `456010832`: S1 residual recorded in the code comment; S3 test kills M4, M5 and M9; O1 rows added. N1–N3 left for a later lane |
| #645 kick berth | `e06e51969` | APPROVED; S1 (emptied-map branch untested), S2 (berth on a ship that left the roster), S3 (already-corrupted records: owner scan), N1, N2, O1, O2 | Round 2 APPROVED `c5457ef14`: S1, S2, N1, N2 closed, O1 taken; S3 is the owner action below; R2-O1 became the casting fix |
| #645 casting berth | `227dd1c1c` | APPROVED; CB-S1, CB-S2 (test only), CB-N1–N3, CB-O1, CB-O2 | `cf19f3f3e` (test-only) adds CB-S1 and CB-S2 (F5, F10, F3, F8 killed) and `324d0d004` takes CB-N1 and CB-N2. CB-O1 and CB-O2 are `ticket/645-start-projection`, for 0.5.96 |
| #666 offline blip | `d61fd830c` | APPROVED; S1, S2 (tests), S3 (the quiet first refusal removed #670 N7's heal), N1–N5 | Round 2 re-check **APPROVED `7bc0f3b80`**, no must-fix and no should-fix: S1, S2 resolved by tests; S3 red `dd268236b` then fix `1e6d4ee72`; N1 red `63af846bc` then fix `fb940f59d`; N3 comments corrected. A residual load-time 20 ms drop remains (pre-existing, follow-up) |
| #530 airspace hold | `bbd168c3a` | APPROVED; S1, S2 (tests), S3 (pre-existing attack-view fence: became the #596 fix), N1–N3, O1, O2 | Round 2 `c1918b1f0` adds S1, S2 and N1 tests built with the server's ticker reducers (M7, M1, M3 killed); merged as `8a7ff5be9`. O1 (a server-authored airspace hold flag) is a candidate ticket |
| #596 attack-view revision | `47d2b9a06` | APPROVED; no must-fix or should-fix; two nits and one handback correction | — |
| Typography, polish lane | `8a3136c68` | Not signed off: mn6 blocker (release focus off-screen on `/console`) | Re-check at `6b292262b` signed off (mn6, mn5, n13 closed; new nit n14); re-check at `fbc30b6d3` signed off, n14 closed |
| Release security review (`origin/main..` release head) | `868e9d3b2` | APPROVED; S1, N1–N4, N6 | Applied in `47cab303a`. Re-check **APPROVED `d52f06974`**, with S1b (should-fix) superseded by the `d678df3d1` line; the N6 wording correction is in the validation commit. Final glance on `82951efba`: changes requested in this record only (F1 typography row; nits F2–F5), applied in the next commit |
| Release typography review (built candidate against live 0.5.94) | `868e9d3b2` | Not signed off: mn1 (must-fix, the #666 line overclaimed); nits n1, n2 | mn1 and n1 applied in `d678df3d1`; confirmation **SIGNED OFF `d678df3d1`** (release gate 14/14, copy consistency passed); n2 (14px `/brief` back links) not for 0.5.95 |

The polish lane changes CSS, `TurnStartAnnouncement`, focus handling and the
client side of the GM sign-in (`AppHeader`, `CycleBriefingGmAccess`,
`CycleBriefingClearanceView`, `loginGmAccess` tagging `permission-denied` in
`src/lib/sessionService.ts`, the "not accepted" message in
`src/lib/commandErrors.ts`, and a class name on `EscapeRepairNotice`). These
only handle the reply of an unchanged callable on the client, not shared
session state, callables, rules or deployment, so it needs no risk review; its independent typography reviews cover it. The release security
review covers every delta after each lane's last approved head, including the
integration merge resolutions (`src/lib/firestore.ts` took auto-merges from
#670, #671, #596 and #666), and the release metadata. The coordinator turns
on auto-merge only after both release reviews sign off on the exact head.

## Deploy window and rollback

1. **Prefer deploying between games,** as in 0.5.94 F2.
2. **#669 phase 1.** It ships with writes off
   (`CANDIDATE_PART_REVISION_WRITES = false`), so the build behaves as 0.5.94
   in every deploy and rollback window. Phase 2 flips the gate in a later
   release, deployed only after 0.5.95 is live everywhere; the rollback floor
   then becomes 0.5.95 (review R1: the gate-on follow-up must carry that
   prerequisite and floor).
3. **#668.** A one-time cursor change at deploy (and again at a rollback) for
   members whose part has candidate records, including parts whose only own
   records are P or O records. Each affected panel re-reads once and DRADIS
   samples once early. Nothing is stored or refused.
4. **#671.**
   - New rules with old clients: no visible change.
   - New client with old rules: at most one extra quiet refused listen.
5. **#645 (owner action).** Sessions already corrupted are **not** repaired by
   this deploy. Since 0.5.64, kicking a role holder could leave a fleet-group
   record unreadable, which blocks joins, resumes, kicks, setup, start, cycle
   advance and movement in that session. The owner scans
   `sessions/*/fleetGroups/*` read-only, looking for:
   - berth keys (`memberShipIds`) not in `memberUids`;
   - berth ships not in `vesselIds`.

   Scan after the Deploy run's Functions step has succeeded, and again after
   any Functions rollback below 0.5.95: Functions update in batches after the
   rules, so until every instance runs 0.5.95 an old `kickPlayer` can still
   leave a stray berth, and a rollback reopens both the kick and the recast
   defects. Remove any stray key by hand (console or Admin SDK; facilitators
   cannot do it from the app). The parser stays strict on purpose: berths are authority
   inputs, and a lenient parse would let a stray entry pass the plan builders'
   check and be written again.
6. **#645 casting.** Sessions already started before the deploy keep their
   stored berths; the fix applies to games started after it.
7. **#666, #670, #530, #596 and the polish.** Client only. A tab on 0.5.94
   keeps the 0.5.94 behaviour until it reloads; nothing breaks across the
   window.
8. **#660.** Functions only, legacy data only.

## Tests added, changed, skipped or deleted, and why

Every functional change has a failing test committed before its code, with the
failure observed, except where stated below; the handbacks list each red
result. No unit, Functions or rules test was skipped or deleted. One native
proof runner was retired (`d1200d7ea`, `scripts/pc09-ordinary-return-rebuild-proof.mjs`).
It was pinned to an absent runtime, and the PC09 positive proof makes its
checks: 18 of its 20 checks continue under the same names in
`scripts/pc09-ordinary-return-rebuild-positive-proof.mjs`, including the
private-authority denials, and the other two were renamed
(`attackBoundShortAceLossIsDurableAndMemberVisible` to
`firstAttackBoundShortAceLossIsDurableAndMemberVisible`, and
`actualWingCommanderBuildAndExactHttpRetrySpendOneMaterialOnce` to
`authenticatedHttpBuildAndExactFullReceiptRetrySpendOneMaterialOnce`).

**Test history caveats (recorded, not rewritten):**

- **#670 N1 was not test-first.** The first draft of the N1 test went red for
  the wrong reason at 06:18:36 (`8aabba459`: while `replacementStatus` is
  `awaiting-re-role` the draft kept the same key and never restarted). The fix
  was written at 06:18:55, and the first meaningful red came at 06:19:38 with
  the fix stashed. `af8cc7c34` is a regression test independently confirmed
  red for the right reason on its own commit (review N6).
- **Base-versus-fixed, not test-first:**
  - #645 casting CB-S1 (`cf19f3f3e`): written after the fix; it kills F10, F3
    and F8.
  - #645 O1 (`f56e7ad12`): passes on the fix; on base `index.ts` it fails at
    the berth check, and a temporary variant shows `advanceTurn` refused as
    malformed. #645 kick S1 (`27052998e`) likewise proves the fix's
    emptied-map branch after the fact (fails under B2, B3, B6 and on base).
  - The #670 S1, S3 and N8 characterization tests (`fccade7f0`, `48044cd33`,
    `a0103beef`): written after the implementation; mutations M1, M7, M3, M2,
    M6, R3 and M9 are each killed.
  - The review-added pins: #530 round 2 (M7, M1, M3), #666 round 2 S1 and S2
    (`4292f5f86`, `842985e8d`; each fails under its mutant), #660 S3 (M4, M5,
    M9), #671 S1 (KM3), #669 S2 (M11, M5, M8), #645 CB-S2 (F5). A test added
    at review is credited only with its mutation kill; none is called
    test-first.
- **Corrected own unmerged assertions, each with a reason in the commit body:**
  - #660 `ec0ad3a4c`: corrects the lane's own unmerged assertion from
    `3234c1695` (a split fleet with no list gives the whole-fleet lines); the
    review found it legitimate: it changes which behaviour is pinned, not how
    strictly.
  - #645 `803e0d472`: relaxes the lane's own unpushed "field absent" assertion
    to "absent or empty", because the test harness's `FieldValue` mock has no
    `delete` and an empty stored map parses as no berths; made before the fix
    commit.
  - #645 `324d0d004`: CB-N1 and CB-N2; the narrowing check no longer pins p2's
    interim berth, and the comment says the projection names the ship after
    the next publication.
- **An unchanged test failed once in the release's full unit run (release
  security review N6).** `src/routes/StationLossChooserLinks.route.test.tsx`
  ("still sends the abandoned station route back to the chooser after the
  Brief link, without a station claim", `:116`) failed once in the first
  full `npm run test:unit` on `868e9d3b2` (4820 of 4821 passed), started at a
  1-minute load of 4.9 that rose above 20 while other lanes ran: `findByRole`
  resolved the "Stations and consoles" heading, and the
  `toBeInTheDocument()` assertion on it then failed because the element was
  no longer in the document; the file took 2.06 s. Alone, at a load near 8, the file
  passed 5/5 in each of three runs; the security reviewer could not
  reproduce it either. The test is unchanged and was not edited. The full
  unit suite, rerun on `d52f06974` from a 1-minute load of 6.6, passed
  4821/4821, this file included (5/5).
- **#666 `d61fd830c`:** a type-only fix for `exactOptionalPropertyTypes`
  (TS2412 in `npm run build`), with no behaviour change and no separate test.

**Added, by ticket (summary):** #668 the one-site-view differential and
admission tests; #669 the part revision callable, model and emulator split
tests plus the S2 pins; #670 the lobby and replacement brief listener tests,
the N1 regression, S1/S3/N8 characterizations and the rules test; #671 the
rules test (allowed path and 13 denials), the App and listener tests, the
member-feed tests and the `pressHolderBrief` helper table; #666 the member
reconnect freshness and brief refusal files, the composition guard `694ffa329`
and the round 2 tests; #530 four red-first `TurnPhaseCoordinator.attackLock`
tests and the round 2 pins; #596 the attack-view ordering test; #660 the
jumpShip and shared-gate cases; #645 the kick, vessel, narrowing and casting
cases in `gmSessionCallable.test.ts` and `sessionComposition.test.ts`; the
polish lane's real-shell large-text and held-briefing gates and unit tests,
each red before its fix.

**Existing tests changed:** none outside the corrections above. Runner scripts
repaired by #530 (PC08 composed attack, PC09 aftermath branches, PC08 DRADIS
shuttle airspace, PC09 composed attack, PC11 launch patterns, PC09 crisis
election, the PC08 boarding fixture pin `a2b27fdba`, the PC09 positive proof's
waits) are proof tooling, described in the #530 handback; the PC09 ordinary
return rebuild proof pinned to an absent runtime is retired (`d1200d7ea`).

## Follow-ups

- #669 phase 2, the gate flip, with the 0.5.95 prerequisite and rollback floor
  (review R1).
- #645 start projection and re-role (CB-O1, CB-O2), `ticket/645-start-projection`,
  for 0.5.96.
- #671 S2: a Press claimed after the start is never dealt a brief.
- #660: the owner's ruling on the residual legacy no-list line; N1–N3.
- #666: the remaining load-time 20 ms drop on a page with no earlier listener;
  the tab-return window; the facilitator's release not reaching a player in
  tab-return mode within 6 s (observed at base and head alike).
- #530 O1: a server-authored airspace hold flag instead of ticker evidence.
- #668 N5, N6 (optional test hardening).
- Proof tooling, found by the S9 record (no ticket yet):
  - the PC09 aftermath runner should skip a scrap host where the shuttle is already docked, and reach two fighter slots without relying on combat losses;
  - the PC09 authenticated recovery runner should pace its GM maintenance under the 30-per-minute limit;
  - the PC10.3 station loss harness should not abort a route that `partition()` has already failed.

## Render baseline v26

The P637 landing gzip ceiling rises from 496,370 (v25) to 497,937 bytes. The
release head `47cab303a`, built with `VITE_CASTING_ENABLED=1`, measures
495,964 gzip bytes locally (495,959 on the first run of the same build;
1,828,136 raw, 34 chunks, largest 340,131). That is 406 bytes under v25, below
the brief's ~600-byte threshold, and the CI host gzips about 473 bytes larger
(v25), so CI would fail v25. The ceiling is the local figure plus 473 plus the
usual 1,500-byte margin. The raw ceiling (22,322 bytes clear) and every timing
budget are unchanged; see `docs/RENDER_PERFORMANCE_BASELINES.md`. If CI still
fails on gzip, recalibrate on the CI-host figure from the failing assertion,
plus 1,500.

## Release validation

Local only, on Node 22.12.0, with emulator row 2 from `emulators:configure -- auto`
(PC11 on slot 9). Heavy suites and natives ran one at a time, each started below
a 1-minute load of 8. Other lanes pushed the load above 20 at times.

**CI mirror (`verify` steps), on `868e9d3b2`.** Every step passed except one unit test (N6, below):
- the contract suites: typography release gate 14/14, proof preflight, PT2A 22/22, branch cleanup, deploy batching 32/32, CI handoff, automerge and tooling;
- `roadmap:check`, prompt tracker 68/68, `coordination:docs`, the threat model, `ci:fingerprint` (`4fbfd681…`) and copy consistency;
- lint (0 errors, 24 existing warnings);
- unit 4820/4821, then 4821/4821 on `d52f06974`;
- Functions 6857/6857 and rules 223/223;
- the casting build, the built site-access gate and font consistency;
- Red Alert 1/1, PT2A browser 12/12, the typography browser gate, cycle briefing (6 renders, 2 held 200% checks, 6 GM sign-in checks) and site access;
- console large text 140/140 ("WebKit: 39 ran, 0 skipped"), console notices 1/1, and the ticker browser gate (781 s, 24 smoke cases, both lifecycle proofs, Stand Down two passes);
- the bundle size check, the Functions build and artifact, PC10.1 emulator 1/1, 1/1 and 3/3, and `git diff --check`.

From `868e9d3b2` onward, only two changelog strings, the render baseline and
docs changed.

**P637.** The local landing gzip is 495,964 bytes; the v26 ceiling of 497,937
passes (see Render baseline v26). The local p95 figures:
- landing 135.92 ms;
- route 148.68 ms;
- DRADIS 33.9 ms;
- attack 35.1 ms;
- mission hand 35 ms;
- mobile frame 33.3 ms, with 0 long frames.

**S9 native record, on `d678df3d1`.** Runs are unseeded, and each runner
recorded `d678df3d1` as its source.

| Runner | Result | Time | Notes |
|---|---|---|---|
| PC07 unavailable EO and Press (`test-pc07-unavailable-eo-press-http.mjs`) | pass | 129 s | 6/6 checks; meets #596's PC07 criterion |
| PC08 boarding carryover | pass | 68 s | 15/15 checks; first native run since #670, with the riot fixture pin |
| PC09 positive (ordinary return rebuild) | pass | 255 s | 24/24 checks |
| Base game (`test-pc10-7-base-game`) | pass | 2724 s | session `noKJ6HTQWZ4b4SfAsQvI`, debrief reached, clean tree; no fleet split at the cycle 2 election, so the N4 split branch did not run |
| Capybara, default | pass | 2051 s | session `EFnzUPJSH9SYOwk5qU1t`, debrief reached (success cycle 5, 7 attempts, 0 heartbeat failures) |
| Capybara, STAYS | pass | 1992 s | session `oIjPKHOpbRJqJ77CtZwN`, `capybaraStays: true`, debrief reached |
| PC11 launch (slot 9) | pass | 110 s | `PC11_THREE_ACTOR_TRADE_PHILIA_PASS`: 11 claims, 3 authenticated actors in 3 browsers; cleanup left no session, join code, pointers, accounts or open ports |
| Command receipt (covers the three `functions/src/*.emulator.test.ts` files) | pass | 54 s | candidate paths 7/7, member session 1/1, command receipt 101/101 |
| Casting Firestore boundary (`companion/firestore-boundary.emulator.mjs`) | pass | 6 s | 3/3, on a `demo-dow-casting-*` project |
| #617 live large text, #623 contention, PC05 jump concurrency | pass | 76, 124, 21 s | — |
| PC06: demo, fleet groups, Gorgoneion support, jump system, maintenance refuel, mission transaction, scout taxi, Starlight refuel, Voyage host sync, Voyage maintenance | pass | 13–28 s each | — |
| PC07 maintenance matrix | pass | 23 s | 12/12 printed paths |
| PC09 authenticated recovery | pass on the third run | 181 s | see the diagnosis below |
| PC10.1 explorer discovery, scientist proof | pass | 30, 46 s | — |
| PC10.2 attack scrap, BOA reclamation, wing mission | pass | 32, 21, 16 s | — |
| PC10.3 all-player disconnect, attack reconnect, mission privacy, mission reconnect, projection reconnect, reconnect, role reassignment, stale actions | pass | 22–222 s | — |
| PC10.3 station loss | pass on rerun | 110 s | see the diagnosis below |
| PC10.3 private audiences (HTTP) | pass | 32 s | — |
| PC10.5 attack unheld craft, station | pass | 74, 724 s | — |
| PC10.6 Nebula, Ring v1 | pass | 15, 77 s | — |
| PC10.7 base sparse, battlesheet Admiral, craft | pass | 721, 59, 74 s | — |
| PC10.8 Capybara isolation, Capybara sparse | pass | 59, 220 s | — |
| PC10 split Wolf attack; live ticker in short landscape | pass | 134, 120 s | — |
| PC08 composed attack, DRADIS shuttle airspace, Union shuttle | pass | 172, 505, 153 s | — |
| PC09 composed attack, crisis election, DRADIS recovery, P-station producer auth | pass | 259, 51, 72, 42 s | — |
| PC09 aftermath branches | 8 of 8 branches pass, over two runs | 208 + 68 s | see the diagnosis below |
| PC07 scene layout, briefing layout, briefing recovery layout, normal UI, airspace (HTTP), split (HTTP) | pass | 16–120 s | — |

**Failed runs and their diagnoses.** None is a product defect, and no product
code, runner or test was changed.
- **Invocation only, then passed:**
  - **Casting Firestore boundary, PC06 demo, PC07 maintenance matrix and PC09 authenticated recovery** first exited in 0–1 s. They were started without the outer emulator and project environment they require. Each was rerun under `emulators:exec` on row 2.
- **PC10.3 station loss:** all 3 tests passed, but node:test exited 1 on a late unhandled rejection, "route.abort: Route is already handled".
  - Cause: the harness's `releaseSeat` route handler calls `member.partition()`, which sets the browser context offline and so fails the intercepted request, and only then calls `route.abort`.
  - This is a timing race in the harness. The rerun passed.
- **PC09 authenticated recovery, 2 failures before a pass:**
  - Run 1: the GM's 41 `runMaintenance` calls for five ships hit the documented limit of 30 per 60 s (429). The limiter is unchanged since `d14288727` (0.5.94), so whether a run trips it depends on how fast the calls go.
  - Run 2: every render and projection check passed. The run then failed its requirement that the short-range combat produce PDF losses: the dice produced none.
  - Run 3 passed.
- **PC09 aftermath branches:** three all-branch runs failed, none on a product defect: twice on dice, and once on the runner's choice of scrap host.
  - Twice the attack opened 1 fighter capacity slot where `fighter-build` needs 2.
  - Once the runner chose the Capybara as the Macaw scrap host while the Macaw was docked there, and the server correctly refused a departure to the shuttle's own dock (`shuttleDeparture.ts`, unchanged).
  - The other seven branches then passed in one run, and `fighter-build` alone in another (one material spent, the next UI build slot reserved, an exact replay with no double build).

The release's Functions source changes are #668 (member cursor), #669 phase 1
(part revisions, writes off), #645 (berths) and #660 (paused parts); #620 N11
is a comment only, on `repairCrewEscapeRecord`. None touches combat, fighter
losses, maintenance, shuttle departure or the rate limit.

**Waivers.**
- `pc09-ordinary-return-rebuild-proof`: retired in `d1200d7ea`. The PC09 positive proof replaces it.
- `pc10-member-gm-lifecycle-ui-proof` and `pc10-base-gameplay-composed-post-combat`: library modules with no entry point. They are imported by the PT2A contract checks (22/22) and browser checks (12/12), which passed in the CI mirror.
- PC10.1 scientist fieldwork, candidate discovery and fieldwork reload: covered by the CI mirror's `test:pc10-1:emulator` step on `868e9d3b2`, whose app and Functions code is identical to the release head's.
- `qualification/pc11-live-base-contract.test.mjs`: not a native runner. Run with `node --test` on the release head: 20/20.
- The writes and client files that `proofs:affected` could not trace: judged by hand. Every native runner that can reach them was rerun above.

## Proof gaps

- **Local only.** Exact-commit GitHub CI, the deployment and live-site gameplay
  are not verified here.
- **#666.** The fix is proven in the real shell with headless Chromium on
  emulators; a physical phone was not used.
- **#670 N7, healed.** Healed by #666 S3 (`1e6d4ee72`): a first refusal that
  predates a cast or replacement listens once more, quietly
  (`src/lib/firestore.ts`, commented "(#670 N7)").
- **#666 residuals.** A tab return still remounts the fleet panel (about 2 s
  on the emulator dev server and under 0.1 s in the local production build,
  and longer on a slow network, while the resume connects from cache), and a reload can still flash offline
  for about 20–40 ms; both are tracked on #666.
- **#645.** Live sessions corrupted before the deploy are untouched until the
  owner's scan.
- **Base game split branch.** The fleet did not split at the cycle 2 election
  in the S9 Base game, so its N4 split branch did not run on the release head.
