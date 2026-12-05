# Release 0.5.97 execution record

Integration branch `integration/release-0597-20261205` at `577724969`, which
includes `main` at the live 0.5.96 release (`45feeba39`, merged in
`04c7a626c`). The release branch `release/0.5.97-fixes` is cut from
`577724969` and adds the version, the changelog entry, one restored CI
handoff line, the 0.5.96 record corrections and this record; see
[Release metadata](#release-metadata). GitHub issues remain the authority for
each ticket's definition and state; this record holds the evidence that does
not fit an issue comment.

Deployment verified: 0.5.96, Deploy run 47529891480 (rules, Functions and Hosting), live build-version 0.5.96 at 2026-12-05T14:5xZ.

That deployment ran rules, then Functions in 4 batches, then Hosting. The
rollback floor for this release is 0.5.96, the merge on `main` `45feeba39`.

The lane handbacks, the independent risk review files and the native run logs
are session working files outside the repository; their findings and repairs
are summarised here. Evidence is local (callable and domain tests with
Firestore doubles, the rules emulator, Auth, Functions and Firestore emulator
runs, unit and UI tests and headless rendered checks) unless stated otherwise.
Exact-commit CI, deployment and live-site gameplay are not part of this record.

## What players get

- **A Wolf attack no longer stalls on a lapsed operator (#596, the boarding
  wait).** An Admiral's or Executive Officer's locked dice can be released
  after their fleet link lapses, and the boarding AEGIS and Pallas rerolls and
  the Enriched Warheads choice go on without them. The GM console names whom a
  boarding AEGIS reroll waits for and how to move it on. Moved from 0.5.96.
- **Choices lost to a lapse (#596, the boarding lapse).** A Wolf boarding or
  targeting no longer waits for a player whose fleet link lapsed: their
  Commander lead, shuttle relocation, Militia dice, rerolls, Enriched Warheads
  and Command and Control go unused, and every player and the GM console read
  which choice was lost and why (the member attack view gains `lapseResults`,
  a rules change). A lapsed crew's defence defaults to every available
  Security Team; that default is provisional pending the owner (review S2).
- **The GM range section (#596).** The GM console says when a range waits for
  an offline operator to assign support hits, and its AEGIS weapons list shows
  the ranges where the weapons fired.
- **Wolf attack local times (#617).** Every attack screen, the DRADIS and the
  GM lines show local clock times instead of raw timestamps; "Committed" and
  "Resolution committed" show when the resolution committed; results name
  their source and target ship; the facilitator's attack lines name the step.
  The live deadline countdown is not in this release.
- **Passenger console truth (#645).** A role or shuttle console for a ship the
  player is not aboard says its systems, jump drive, stores, fighter wings,
  maintenance (including the VIP Host reroll), command records and craft
  readings are unavailable from there, and what brings them back. The P.D.F.
  Escort Wing and Maliades launches are offered only aboard their host ship.
  An elected President keeps their office anywhere in the fleet. The Press
  shuttle shows a held late joiner the closed Press card. Client only; the
  parity check showed the server already refuses every control the lane
  disables.
- **Aboard ship (#645).** A player carried to another part of a split fleet
  sees which ship they are aboard and where, and that their own ship's fuel and
  damage are unavailable there; at a rejoin `confirmFleetPartition` berths
  them on their own ship again. A shuttle console whose craft is not docked,
  and the union console, say why their DRADIS has no ship. A player waiting to
  be placed who opens the Press directly sees why it is closed.
- **Part checks (#645).** While the fleet is split, a Fighter Ace aboard a
  Refinery 124 the Wolves spare no longer sees the other part's attack, and a
  fighter commander is told only what their own part holds. The craft repairs
  (Philia, Macaw), the Fighter Ace grant, the sibling shuttle actions and the
  P.D.F. Escort Wing and Maliades launches refuse a caller in, or berthed
  away from, the other part with an authority refusal that names nothing in
  that part. The craft and escort checks carry no changelog line: players
  never see the server text (craft review S1), or they see the refusal they
  already see (escort).
- **The cycle briefing clear (#666).** The clear admits its caller before it
  reads the connected members, closing the 0.5.96 security review's N1. No
  changelog line.
- **Large text (#617).** On phones with 200% text: the header's session code,
  the Wing Commander's craft cards, the Roles airspace banner, the zoomed
  DRADIS attack readout, the President's office and the Dione President
  console, the election office title, the launch status lines, the Settings
  changelog (with its bounded independent scroll) and `/brief` keep their
  words in view; the ration table marks the edge where columns are scrolled
  out of view (it already scrolled); "If Damaged" uses `--cic-danger-text`;
  the compact DRADIS no longer covers a replacement station; `/brief` focus in
  short landscape shows Back to stations in full. For facilitators, the GM
  instances module keeps whole words, another GM's Kick button moves below
  their card, and the P.D.F. relay record names each part by its ships and
  says it is checking while it loads (the 0.5.96 typography review's P6).
- **Not player-facing:** the #617/#530 harness tooling (lint, the Vite cache
  seam test in CI, the Vitest root pin, the release-focus test waits and the
  `StationLossChooserLinks` fixture race).

## Release metadata

| Commit | What |
|---|---|
| `f35dfba4b` | `package.json` and root lockfile 0.5.96 → 0.5.97 |
| `30cb11e0c` | `src/changelog.ts`: the 0.5.97 entry (9 lines and the progress line, built from the lanes' latest proposed lines as the brief selects them); the 0.5.96 entry is frozen under its version. Copy consistency passed; the version, progress, header and changelog display tests passed 127/127 |
| `d2584a61b` | `scripts/local-ci-handoff.mjs`: the local CI cohort's "Tooling script contracts" step runs `scripts/vite-cache-server.test.mjs` again. The harness lane added it in `ee9f9c5f2`; the main merge `04c7a626c` dropped it while resolving the fingerprint conflict, so the CI handoff contract failed 2 of 84 (`0c2f898ef`'s pins). It passes 84/84 after; `ci.yml` already ran the file, and the fingerprint `37f18f94…` is unchanged |
| `9c0ed54b7` | docs only: the 0.5.96 record's corrections from the 0.5.96 release security review's final glance (N4 rollback duration, N1 and N2 wording, the reviews row) |
| `94c13e665` | this record, and `docs/PRODUCT_MILESTONES.md` "Release 0.5.97 candidate — 2026-12-05" |
| this commit | render baseline v28 (`config/render-performance-baseline.json`, `docs/RENDER_PERFORMANCE_BASELINES.md`, this record) |

The version bump left the CI fingerprint unchanged (`npm run ci:fingerprint`:
`37f18f94…`, recorded in the harness lane and kept by `04c7a626c`). No test
pins the current build or the newest changelog line, so no test changed.
Progress: 738 done, 5 partial, 0 active, 8 missing, 0 blocked of 751
(98.27%), from `docs/implementation-prompts.json`, unchanged since 0.5.95.

The changelog's two #596 boarding lines stay separate, because the lanes'
lines name different choices; the crew-defence default is worded "For now",
as it is provisional pending the owner. The #617 large-text lines (the
large-text round, the President office items A and B, the GM phone text and
the player phone text) are combined into one player line and one facilitator
line; the ration table line says it marks hidden columns, not that it newly
scrolls. No changelog line for the #645 craft part check (review S1), the
#645 Escort Wing and Maliades launch part check, the #666 briefing clear
admission or the #617/#530 harness tooling.

## Lanes and last approved heads

| Integration merge | Lane head | Ticket and lane | Last approved head |
|---|---|---|---|
| `af1514ef1` | `75b1f9e4a` | #596 boarding wait (moved from 0.5.96) | `0676489c7` (re-check APPROVED); `6d5b85214` test-only (RC-N2), `75b1f9e4a` docs (RC-N1) |
| `babdbafa6` | `2c33cdde1` | #617/#530 harness tooling | coordinator-checked (tooling) |
| `3a35f3047` | `a9088a73f` | #645 craft part check | `a9088a73f` (APPROVED) |
| `e3c795d75` | `98bc2dc00` | #617 large-text round (and the #672 relay loading line) | no risk review (CSS and a loading line) |
| `e1d812ccf` | `2c505c11b` | #596 boarding lapse | `6da31d11d` (final check APPROVED); `263ad37e3`…`2c505c11b` render script and CSS, coordinator-checked |
| `a8846aced`, `f9c8a269a`, `193e9012f` | `d0c08f58a`, `7ccfe8d86`, `575575903` | #617 Wolf attack local times (rounds 1–3) | no risk review (display only) |
| `115c41250` | `e3252fa59` | #596 GM range section | `7fbcec3a9` (the 0.5.96 range-wait re-check APPROVED); this lane's delta coordinator-checked (client only) |
| `fe4028f8c` | `43a1a664c` | #645 aboard ship | `43a1a664c` (re-check APPROVED) |
| `55758ed17`, `a88f376f9`, `cea353b32` | `ac9faf14b`, `dfadf5df8`, `98873147a` | #645 passenger console truth (rounds 1–4) | no risk review (client only); parity check at `5b7441ea1` |
| `64686754c`, `b80338ce5` | `ce6cd279f`, `de0ddcf1a` | #645 Ace view and sibling part checks | `ce6cd279f` (re-check APPROVED), `de0ddcf1a` (round 2 APPROVED) |
| `edc8deea8` | `8949f47e1` | #617 President office overflow and launch box | no risk review (CSS only) |
| `0a95fabef` | `7613e2b55` | #645 P.D.F. Escort Wing and Maliades launch part check | `7613e2b55` (round 3 APPROVED) |
| `04c7a626c` | `45feeba39` | main (0.5.96) merged in; CI fingerprint recomputed | — |
| `52c69213e` | `7c86872ff` | #666 briefing clear admits the caller first | `d8b987223` (APPROVED); `13080a32a` a merge, `7c86872ff` test-only (S1) |
| `906e1cb65` | `381c846a4` | #617/#672 GM phone text, relay part names | no risk review (display only) |
| `577724969` | `e296aed03` | #617 player phone text and the election office title | no risk review (CSS only) |

Post-approval commits on reviewed lanes:

- **#596 boarding wait.** `6d5b85214` adds the RC-N2 pins to
  `functions/src/wolfBoardingCallable.test.ts` (test only); `75b1f9e4a` is the
  RC-N1 wording in 596-A3 (`docs/PRODUCT_MILESTONE_ASSUMPTIONS.md`). Neither had
  a recorded re-check; the handback shows each pin killing its mutant.
- **#596 boarding lapse.** `263ad37e3` and `c33e73587` change the lane's render
  script (`scripts/prompt-596-boarding-lapse-render.mjs`); `748831698`,
  `c3217e0f7` and `2c505c11b` are CSS in `src/index.css`, and `748831698` adds a
  `gm-event-alert--lapse` class in `src/routes/GmConsole.tsx`. The reviewer's
  final check saw `263ad37e3` and `748831698` and placed them outside the risk
  review as presentation only; the coordinator checked the delta to
  `2c505c11b`. The `c33e73587` timestamp skip was later removed by the #617
  attack-times lane (`d0c08f58a`).
- **#666 briefing clear.** `13080a32a` merges the integration at `04c7a626c` and
  touches none of the clear's files; `7c86872ff` adds the S1 test to
  `functions/src/turnInterstitialCallable.test.ts`. No re-check was recorded;
  the handback shows the test killing M4a, M4b and M4c.
- **#596 GM range section.** The whole lane (`d69335db6`…`e3252fa59`) is
  client only, after the 0.5.96 range-wait re-check, and coordinator-checked.
  It also carries the boarding-lapse review's S3 repair (`4af217511`,
  `1590a4162`).

The craft, aboard-ship, Ace view and escort lanes have no commits after their
approved heads. The harness tooling lane changes `.github/workflows/ci.yml`
(`ee9f9c5f2` adds `scripts/vite-cache-server.test.mjs` to the existing
"Tooling script contracts" step) and rewrites the CI fingerprint; the main merge
`04c7a626c` resolved the fingerprint conflict in `scripts/local-ci-handoff.mjs`
by recomputing it on the merged tree.

## Independent risk reviews

| Review | Head | Verdict | Outcome |
|---|---|---|---|
| #596 boarding wait (0.5.96 notes) | `d89a296a7` | APPROVED; S1–S3, N1–N10 | Re-check **APPROVED `0676489c7`**: S1 red `4a29d3b32`, fix `6f2c7bee3`; the read-after-write defect the render found, red `58e6658c8`, fix `0676489c7`. S2 pinned in `bb500e9af` (S-04, S-18, S-19, S-22, S-23 killed). S3 docs `880504e78`; its visible line became the boarding-lapse lane. N1 partly aligned (`ab2327e8b`, `c32e8fb2e`); N2 copy (`be93f7d1a`, `8b487c40c`); N3 became the boarding-lapse lane; N6 keeps `33082b030`. New RC-N1 (docs, `75b1f9e4a`), RC-N2 (pinned in `6d5b85214`: R-08, R-09, R-12), RC-N3 (equivalent mutants), RC-N4 (a residual window, not worth closing) |
| #596 boarding lapse | `02e1cf3b3` | CHANGES REQUESTED; M1, S1–S4, N1–N11 | Re-check **APPROVED `07d3b6976`**, conditional on the held rules run: M1 red `ca6a70769`, fix `e63058425` (`lapseResults` in the member view, 1 to 4 lines); S1 and N1–N5 pinned in `fff24ba1c`; S2 "every available team" (red `556f836b9`, fix `933d2d74b`), provisional pending the owner; S4 red `65248c77e`, fix `8b25d8905`; N7 comments `444d437d5`; N8 built (`76252fb08`, `1855a8a4b`); N11 fixed. S3 was repaired in the GM range section lane (`4af217511`, `1590a4162`). Final check **APPROVED `6da31d11d`**: `test:rules` 245/245, and the M1 test fails against `02e1cf3b3`'s rules; RC-N2 docs `6da31d11d`, RC-N3 pinned `c9d87cd19` (S2c), RC-N4 pinned `883c84778` (N8c, N8d). This review is also the independent review of the rules change. Then the coordinator-checked delta `263ad37e3`…`2c505c11b` (render script and CSS) |
| #645 craft part check | `a9088a73f` | APPROVED; S1, S2, N1–N12 | S1: no changelog line (players never see server text). S2 became the Ace view lane (`5de0a1918`). N2 pinned in that lane (`f736501e4`, M14); N5 moved the sibling shuttle actions there (`00d1bd179`); N6's copy there (`a1d7f7229`, later rewritten); N8 there (red `e0cb99843`, fix `e8eb41ad5`). N4 (645-CP-A1 Source wording) waits for the assumption's confirmation |
| #645 aboard ship | `708193556` | CHANGES REQUESTED; M1, S1, S2, N1–N8 | Re-check **APPROVED `43a1a664c`**: M1 red `b98ee6638`, fix `02fcf95f3`; S1 red `a54048ae5`, fix `58388252a`; S2 the corrected changelog line; N2 pinned `a801c22f6` (f3-absorbed, f3-callerprinted); N3's C19 pinned `e91f38909`. N1, N4 and N8 and the new R4 became the passenger console truth lane; N5 is an owner question. New R1 (rollback takes `git revert 58388252a 4295e9f81`), R2, R3 |
| #645 Ace view and sibling part checks | `871458f66` | CHANGES REQUESTED; M1, S1–S3, N1–N9 | Re-check **APPROVED `ce6cd279f`**: M1 pins `36e9d1795`, red `17d94a229`, fix `61b191551` (the reason and refusal come from the officer's own part); S1 red `e2e9a19e5`, fix `f3e110404` (the escort range view and commit refuse a spared owner); S2 `0a4ecf940`, `5a1cd5890`; S3 two native reruns passed, the rest deferred to S9 or waived. New R-S1, R-S2, R-N1–R-N7. Round 2 **APPROVED `de0ddcf1a`**: R-S1 red `5c4432579`, fix `cb838dc3a`; R-S2 `de0ddcf1a` (RC-X8, RC-X9 killed) |
| #645 P.D.F. Escort Wing and Maliades launch | `2b7673eaf` | APPROVED; S1–S3, N1–N5 | Round 3 **APPROVED `7613e2b55`**: S1 and N3 pinned in `7613e2b55` (M3a, M3b, M1f, M1e, M4-pdf killed); S2 red `d7c129f1e`, fix `b8dd6ef34` (the views check the berth before the host's mutiny or closure); S3 the native-proof list in the handback. N1 is an owner question (the berth rule against the part rule within a part); N2 is the old-tab note below. New R3-N1 (deploy wording, below), R3-N2 (an equivalent order mutant) |
| #666 briefing clear admission | `d8b987223` | APPROVED; S1, S2, N1–N5 | S1 pinned in `7c86872ff` (M4a, M4b, M4c killed), test only, no re-check; S2 the native-proof list, with the reviewer's reruns of the #666 runner (Chromium and WebKit) and `test-pc07-clock-http`. N2 (a stale `expectedPausedAt` still reads the members) and N4 (a table test over admitted clearers) are follow-ups |
| #645 passenger parity check (`parity-645-passenger-controls.md`) | `5b7441ea1` | PARITY for build, exchange, maintenance, confetti, red alert, directive, Highwall mining, the station President, the P.D.F. pass and the Fighter Ace permission; CLIENT-STRICTER: mismatch 1 (the elected President, a regression from `8efe5ded7`), mismatch 2 (the P.D.F. Escort Wing launch, a server gap); one aside (the VIP Host reroll, client less strict) | No server change needed before the passenger lane merged. Mismatch 1: passenger round 3, red `544bb4472`, fix `a7ea547bd`. The aside: round 3, red `f0a1eefd1`, fix `eb4ee5ca6`. Mismatch 2 became the escort launch lane (P.D.F. red `2ea182419`, fix `c6ced5532`; the same gap in Maliades, red `0cee78e14`, fix `2b7673eaf`), and passenger round 4 makes both launch panels follow the owner's berth (red `011850599`, fix `424a26475`). Its owner question (an away elected President's record entries reach the Dione's part) stays with the owner |
| Release security review (`origin/main..` release head) | — | pending | — |
| Release typography review (built candidate against live 0.5.96) | — | pending | — |

The #617 lanes (large-text round, Wolf attack local times, President office,
GM phone text, player phone text) change CSS, display and render checks only,
so they need no risk review; the release typography review covers them. The
#617 GM phone text lane's relay part names read store fields the facilitator
already holds. The #617/#530 harness tooling is tooling and a CI step, checked
by the coordinator. The #596 GM range section is client only, a coordinator
delta over the 0.5.96 range-wait review. The #645 passenger console truth lane
is client only; the parity check is its server baseline. The release security
review covers every delta after each lane's last approved head and the
integration merge resolutions, including the CI fingerprint in `04c7a626c`.
The coordinator turns on auto-merge only after both release reviews sign off
on the exact head.

## Deploy window and rollback

1. **Prefer deploying between games.**
2. **Rollback floor.** 0.5.96, `main` `45feeba39` (Deploy run 47529891480:
   rules, Functions in 4 batches, then Hosting). The deploy order is rules, then
   Functions in batches, then Hosting.
3. **#596 boarding lapse (rules change).** The member attack view's `hasOnly`
   list gains `lapseResults`, a list of 1 to 4 lines (`e63058425`). Rules ship
   first, so every member reads the widened view before new Functions write it.
   For the window, and in any tab open until it reloads, new Functions write to
   old web clients: an old GM tab reads the support-only range as "The server is
   committing legal progress" and has no lapse lists; an old member tab drops the
   `lapseResults` lines and shows the other lapse lines with their raw source id.
   No callable reply shape changed, so play continues. **Never roll the rules
   back below `e63058425` while an audience document may hold `lapseResults`**;
   the rules comment says so. A rollback to 0.5.96 therefore keeps the 0.5.97
   rules and rolls back Functions and Hosting only. After a Functions rollback,
   written records stay valid for the old code, with two limits: members keep the
   last valid view of an attack in progress that already holds a targetless or
   Targeting line, and a GM tab can show the support-only reason for a range the
   older server calls automatic progress until the range moves on (review N5).
   A crew-lapsed defence already committed stays committed. The "every available
   team" default is provisional pending the owner (S2).
4. **#596 boarding wait and GM range section.** No rule, reason or summary key.
   The client derives the reroll wait from fields the GM state already carries,
   and an older client keeps parsing everything (range-wait review N8). The skip
   record uses the shape the resolver already accepted (`wolfBoardingResolutionChoices`
   is the same on `main`), so 0.5.96 Functions read it after a rollback. The GM range section is client only and accepts both
   `support-targets-pending` and the older `automatic-progress-pending`; its
   rollback is reverting the lane merge.
5. **#645 part checks (craft, Ace view, escort and Maliades launch).**
   Functions-only refusals; no rules, index or stored shape.
   - **Craft:** the client is unchanged. A cross-part Philia or Macaw repair, now
     refused as `permission-denied`, shows "This command is not available to the
     current station." instead of the retry guidance; the Fighter Ace grant shows
     the same static copy as before. Players reach these only from a stale view
     or a crafted call.
   - **Ace view:** also Hosting (the presenter copy and two stylesheets). An old
     tab shows main's fallback for `refinery-124-in-other-part`, main's line for
     `current-ace-unavailable`, and "This command is not available to the current
     station." for the grant, the escort refusals and the sibling shuttle
     actions. Nothing names the other part. Either order is safe.
   - **Escort and Maliades launch:** Old 0.5.96 tabs show an away launch owner a
     standing "This command is not available to the current station." alert, at
     any point in a game (escort N2); the launch and pass stay disabled, and the
     Maliades line stays at "Checking battle-table authority…". (The review and
     handback say 0.5.95, the live build when they were written; 0.5.96's panels
     also lack the away gate, which arrives with passenger round 4.) New tabs
     skip the read while away. An aboard owner of a host the attack spares now
     hears the #648 refusal before the host or endgame refusal, as the launch and
     the pass already do (R3-N1).
   - **Rollback:** redeploy the previous Functions (and, for the Ace view,
     Hosting) build; no data migration. A rollback reopens only the cross-part
     gaps these lanes close.
6. **#645 aboard ship.** `confirmFleetPartition` (Functions): at a rejoin, a
   member's berth moves back to their role ship when the merged part holds it and
   it is still in play. Any order. Berths are not repaired retroactively: a berth
   left by an earlier rejoin is corrected at the next partition confirmation in
   which that part rejoins, or by a re-role. Rollback is
   `git revert 58388252a 4295e9f81` (review R1) or a revert of the lane merge;
   berths written meanwhile stay valid under the old code.
7. **#645 passenger console truth.** Client only. The parity check found the
   server refuses every control the lane disables, and the two client-stricter
   cases were closed (above). Rollback is reverting the lane merges.
8. **#666 briefing clear.** Functions only, the `clearTurnAdvanceInterstitial`
   callable; order does not matter. Rolling back to 0.5.96 brings back only the
   N1 extra reads (and the short lock) for refused callers; the read-on-clear
   marks stay.
9. **#617 lanes.** CSS and client only, with render and gate checks; no
   Functions or rules. Rollback is reverting the lane merges. The harness
   tooling lane deploys nothing.

## Tests added, changed, skipped or deleted, and why

Every functional change has a failing test committed before its code, with the
failure observed, except where stated below; the handbacks list each red
result. No unit, Functions, rules or browser test was skipped or deleted.

**Not test-first (recorded, not rewritten):**

- **#596 boarding wait `33082b030` and #596 boarding lapse `aa2d07ba8`:** the
  structural `terminalFreezePolicy.test.ts` target string was updated after the
  fixes (`f1e039e82`, `57fc1bce1`) that changed the boarding snapshot call, which
  left it red until then (wait review N6, lapse review N6). Details below.
- **#596 boarding lapse `ca6a70769`:** the rules emulator test was committed
  before the fix, but rules runs were held; its red was observed later, at the
  `6da31d11d` tests against `02e1cf3b3`'s rules (1 failed, 244 passed).
- **#596 GM range section `d87054146`:** a type-only fix caught by `npm run
  build` (TS2345); the failing build was the red.
- **#617/#530 harness tooling:** `e1b266a11` (the `lint:scripts` error was the
  red), `bd96d8fec` (the Vitest root pin; the red was a run from `functions/`,
  with no committed test, since a config-value pin would be tautological).
- **#617 large-text `98bc2dc00`:** a CSS comment the existing palette check read
  as a colour; the existing `test:font-consistency` was the red.
- **#617 GM phone text `92cdf27c7`:** an existing pin the fix `a74667822` left
  failing until the full `npm test` found it (below).
- **#645 passenger console truth `5b7441ea1`:** the existing
  `src/proofPortBundles.test.ts` failed at `5eaa8a73a` (a PNG import in the red
  alert proof bundle); the fix followed.
- **#645 Ace view `5a1cd5890`:** one grant test was written after the M1 fix,
  when R1-M27 survived without it (disclosed).
- **Rendered checks committed after their fix, shown red against the base
  (base-versus-fixed):** #617 attack times `ed01ae1cd` (red with the two pre-fix
  sources restored); #617 GM phone text `efa7688c1` (the S1 line was already
  fixed by `e144ab06a`; red with that rule removed); #645 Ace view `37e67831c`
  (red with the pre-fix presenter in WebKit); #645 aboard ship `5d470cc03` (red
  on base `af1514ef1`, 24 of 24 views, for items 1, 3 and 4; test-first for
  `ad1ff2e29`); #645 passenger console truth `16fffdf29` and `8ab01b231` (red on
  base `fe4028f8c`, 32 failed, for N1, R4 and N4; test-first for `14a170adf`,
  `0f1a8085c` and `ac9faf14b`).
- **Rendered checks committed after their fix and not shown red:** #596
  boarding lapse `2665fd3da` and `beeb59182` (the latter later went red on the
  narrow-phone split and green at `2c505c11b`); #596 GM range section
  `18c2b2293` (injects the 0.5.97 support note); #645 passenger console truth
  `97c89f54c` and `98873147a`.
- **Characterizations that pass at the base:** #645 craft `4e19843ae`'s five
  success-path rows; #596 boarding lapse `ae4772d8e` and `14d80886b` (read
  order), the second row of `203c4b7d9`, the R2 row of `1d75921c0`; #596 GM range
  section the connected-operator guard in `d69335db6`, the parser row and the N5
  guard in `4af217511`; #645 Ace view `9b60dde58` (the F2 guard; its mutant
  fails it); #617 large-text `0cb33ea8a` (#645 N9, the seven ship names,
  proven by renaming the Icebreaker).
- **The review-added pins**, each credited only with its mutation kill:
  #596 boarding wait `bb500e9af` (S-04, S-18, S-19, S-22, S-23), `6d5b85214`
  (R-08, R-09, R-12); #596 boarding lapse `fff24ba1c` (L1, L2, L3, L5, M1,
  V4–V6, D1, M4, M5, C2), `c9d87cd19` (S2c), `883c84778` (N8c, N8d); #645 Ace
  view `f736501e4` (M14, craft review N2), `5a1cd5890` (R1-M16, R1-M19,
  R1-M21, R1-M24–R1-M27), `de0ddcf1a` (R2-X8, R2-X9); #645 escort `7613e2b55`
  (M3a, M3b, M1f, M1e, M4-pdf); #645 aboard ship `a801c22f6` (f3-absorbed,
  f3-callerprinted), `e91f38909` (C19); #666 `7c86872ff` (M4a, M4b, M4c).

**Corrected own unmerged assertions, each in a test commit:**

- #596 boarding wait `b327068b8` (the lapsed warhead row expects Long Range);
  `be93f7d1a` (red commit: the lane's own rows from `9b9ce0e4b` and `fd7e66225`
  and the render's `REROLL_SWEEP` follow the N2 copy; review: legitimate).
- #596 boarding lapse `49471ddd8` (`range: null`), `3b0a12ad8` (runs the
  projection trigger), `e850e763b` (the projection assertion moves to
  `wolfAttackAudience.test.ts`), `5d1ae83b7` (lint), `a8c72e083` (strips the
  committed time); in red commits `aaf05ffb7`, `695790f80`, `81b0c603f` and
  `556f836b9` (review: justified); `c9d87cd19` extends the S2 row; `07d3b6976`
  and `6da31d11d` change test comments only; render script `263ad37e3`,
  `c33e73587`.
- #617 attack times `74a461c04` (red commit: restructures the round-1 time
  test for the resolved case); `d0c08f58a` removes the `c33e73587` timestamp
  skip from the render.
- #645 craft `a9088a73f` (types only).
- #645 aboard ship `335ae15f1` (the harness's Press return label),
  `ad50027b9` (the two O4 cases fix `Date` inside the ambient window; no
  assertion changed).
- #645 passenger console truth `89d497d9a`, `8ab01b231`, `1a5e5f359` (role
  cards measured only in the one-column layout it changed; the two-column
  overflow predates it and was fixed in round 2, `d3159ca79`), `0710025ae`,
  `e73eb6c21`, `5eaa8a73a`, `934627c27`.

**Changed in this integration but not on main (another round's or lane's pins):**

- #617 attack times `33420bb7b`: the boarding-lapse lane's attack-order pin
  cut the time with `/Committed \S+$/`; a clock time is two tokens, so it is now
  `/Committed .+$/`. It passed before and after.
- #617 attack times `9e12f17bb` (red): the GM "existing attack" test is on
  main, but the lines it changes are `c44a2421a`'s; they now expect
  "Targeting", not the raw id, and that "// targeting //" is gone.
- #645 Ace view `cefe1dbc0` (red): the craft lane's `ACE_AWAY` pin
  (`4e19843ae`) named no next step. `36e9d1795` splits it into `ACE_HOST_AWAY`
  and `ACE_NOT_IN_PART` and moves the view and presenter pins from
  `e313829ed` to the own-part reasons (M1).
- #645 Ace view `5c4432579` (red, the copy pins): the panel's two lines,
  `ACE_HOST_AWAY`, `ACE_NOT_IN_PART` and the render's `ACE_COPY`, because once
  Refinery 124 is lost "waits until" promises a step that never comes (R-S1).
  Each keeps exact-text strength; the round 2 re-check checked the change.

**Existing tests changed (already on main):**

- #596 boarding wait `33082b030` and boarding lapse `aa2d07ba8`:
  `terminalFreezePolicy.test.ts` matches the literal boarding-snapshot call,
  which gained an argument in each lane. Only the target string changed; the
  test still requires the same call and guard. Both reviews: not a weakening.
- #596 boarding lapse `5c702bfd0`: the boarding and Command and Control suites
  mock `Timestamp` as a class, so a player can carry a stale lease. Setup only;
  no assertion changed (163 passed).
- #596 boarding wait (`7ed592280`, `c3ab237a7`, `b820c3c19`, `be93f7d1a`) and
  boarding lapse (`2665fd3da`) extend `scripts/prompt-596-range-wait-render.mjs`
  with scenario C, as proof tooling.
- #617/#530 harness tooling:
  - `0c2f898ef` (red): the expected "Tooling script contracts" step in
    `scripts/local-ci-handoff.test.mjs` also lists
    `scripts/vite-cache-server.test.mjs`.
  - `b63bdd440` (the fix): the console-notices and station-reselect browser
    checks create their server through `withViteCacheServer`; the assertion
    lines are unchanged, only re-indented.
  - `e1b266a11`: one token in the large-text gate's page code
    (`window.CSSLayerBlockRule`), for lint; no case changed.
  - `2c33cdde1` (the fix): the shared fixture `src/test/stationLossReconnect.ts`
    gives the stub Auth `onAuthStateChanged`. This closes the 0.5.96
    `StationLossChooserLinks` race; the new test `9aba8385e` makes it
    deterministic. No assertion changed.
  - `33198e4a3` (`src/App.test.tsx`): the five held cycle briefing release-focus
    tests wait for the lazy routed screen (`main h1`) before releasing. Run
    alone, they failed on the first load, not the release; the 1 s focus waits
    and every assertion are unchanged.
- #617 large-text `c3ff0ff5d`: the first `PdfNewsRelayAuditLog` test pushes
  `[]` before asserting the no-relay line, because it pinned the N3 loading
  defect. Its own commit, before the fix `806b91fce`.
- #617 large-text `0cb33ea8a`: `scripts/prompt-645-plot-views-render.mjs` checks
  all seven ship names against Zoom (#645 N9).
- #617 attack times `50f3a2031` (red): the Force Field and range action panel
  tests pinned the raw ISO deadline as visible; they now expect a clock time in
  `<time dateTime>`.
- #617 attack times `c44a2421a` (red): the GM stage-advance test expects a
  clock time; the late-receipt test refuses the stale message by "Targeting
  closed // Long Range", because the old ISO-text `.not` would pass vacuously.
- #617 GM phone text `1a4c7f876` (`PdfNewsRelayAuditLog.test.tsx`) and
  `92cdf27c7` (`GmConsole.test.tsx`): the pins asserted the raw `fleet-2` and
  `// fleet-1 //` that P6 removes; they now read "Part of the fleet".
  `1a4c7f876` came before the fix; `92cdf27c7` came after it (see above).
- #617 GM phone text `59bbe52f0`: the large-text gate's live-state helper
  accepts an optional `instances` value; the default is unchanged.
- #617 player phone text `b72a789c0`: the "If Damaged" pin in
  `src/styles/aesthetic.test.ts` expected `var(--cic-danger)`, the 4.45:1 colour
  the 0.5.96 typography review flagged (P5); it now expects
  `var(--cic-danger-text)`. Its own commit, before the fix `4d22fcd3c`.
- #645 Ace view:
  - `00c16f150` (red): the cargo, recharge and Blacksmith test mocks answer
    `/fleetGroups` collection reads (review N6 corrected the handback).
  - `9b60dde58`: the `splitFleet` helper in `wolfAttackSplitDefenders.test.ts`
    gains an `attackedShips` parameter whose default keeps the old behaviour.
  - `0a4ecf940`: `splitFleet` stamps `fleetPartitionRevision`, as
    `confirmFleetPartition` does; without it every part admission in that file
    was vacuous (S2). All tests still pass.
  - `36e9d1795`: the presenter's `/current fighter ace is unavailable/` regex
    becomes an exact own-part copy pin (M1).
- #645 escort `768690be9`: the fixture berths. `declareThenSeatDioneEngineer`
  (six tests) and a new `berthDioneEngineerAboardDione()` (two C&C tests) berth
  the Dione Engineer aboard the Dione, as a game start does; the fix requires
  that berth. 17 lines added, none removed, no assertion changed; the review
  found the 185 callable records identical across the three commits.
- #666 `7c86872ff`: only the import line of `turnInterstitialCallable.test.ts`
  changes (adds `vi` and `Timestamp`).
- Merges `5d4598aff` (`GmConsole.test.tsx`) and `636bb98a7`
  (`wolfAttackSplitDefenders.test.ts`) resolved add/add conflicts by keeping
  both sides.

**Changed in release validation:** none so far. The PC08 DRADIS shuttle
airspace runner fix (`9418ac3bb`) came in from 0.5.96 through the main merge
`04c7a626c`; it is already on main and recorded in the 0.5.96 record.

## Native proofs carried from the lanes

The two lanes' rerun-or-waive lists, as their reviewers called them. The
release S9 record below reruns every runner these lists name, except where it
says otherwise.

**#645 P.D.F. Escort Wing and Maliades launch part check** (review S3; from
`npm run proofs:affected -- a88f376f9`). Every runner that reaches the four
callables (both launch views and both launches) seats its owners through
`claimSeat` and `startGame`, which berth each owner on their host ship; none
re-roles a player into either owner role, none taxis players (only
`test-pc07-split-http` taxis, and it calls none of the four), and a split keeps
berths. So the berth check passes wherever they call. The round 3 view reorder
changes only what an away owner, or an aboard owner of a host also in mutiny or
closed, hears; no runner sets that up.
- **Rerun by the reviewer:** `test-pc10-split-wolf-attack` at `2b7673eaf`, pass
  (the other part's Colonel and Engineer got the #648 refusal from both views).
  Not rerun after round 3.
- **Waived as no-ops (the other 10 listed runners that call the changed callables):**
  `test-pc09-authenticated-recovery`, `test-pc10-3-attack-reconnect`,
  `test-pc10-3-projection-reconnect`, `test-pc10-5-attack-unheld-craft`,
  `test-pc10-5-station`, `test-pc10-7-base-game`, `test-pc10-7-base-sparse`,
  `test-pc10-7-battlesheet-admiral`, `test-pc10-7-craft`,
  `test-pc10-8-capybara`; the reviewer noted the owner may still rerun the
  launch runners at S9 as positive evidence.
- **The four `*-http.mjs` runners the tool misses:**
  `test-pc09-aftermath-branches-http`, `test-pc09-composed-attack-http` and
  `test-pc08-composed-attack-http` (no-ops, candidates for an S9 positive
  rerun); `test-pc08-boarding-carryover-http` (no-op).
- **Waived as out of reach (29 listed only through the shared receipt envelope
  and projection segments in `index.ts`):** the lane changes no write and no
  projection. The 16 untraceable write sites are untouched shared writers.
  Browser members who stay aboard are unaffected; passenger round 4's gates
  skip the view while the member is away.

**#666 briefing clear admits its caller first** (review S2; from
`npm run proofs:affected -- edc8deea8` on `d8b987223` and a `git grep` for the
callable and the button label). For an admitted caller (a seated player, or a
GM with a live record) the path is the 0.5.96 path: query, commit, marks. The
reviewer's probe P1 showed every admitted kind gets the same reply and writes
at base and head, and refused clears keep their exact refusal.
- **Rerun by the reviewer at `d8b987223`, both pass:**
  `test-666-player-release-on-clear` in Chromium and WebKit (the player left
  the hold 51 ms and 59 ms after the server clear; limit 2,000 ms), and
  `test-pc07-clock-http` (all nine checks, including a signed-in non-member's
  refused clear and two competing member clears that commit once).
- **Waived, admitted callers (no behaviour change):** 24 listed runners
  (`test-617-live-large-text`, `test-623-contention`, `test-gm-pdf-news-relays`,
  `test-pc09-authenticated-recovery`, the PC10.3 all-player disconnect, attack,
  mission and projection reconnect, reconnect, role reassignment, stale actions
  and station loss runners, PC10.5 attack unheld craft and station, PC10.6 Ring
  v1, PC10.7 base game, base sparse, Battle Sheet Admiral and craft, PC10.8
  Capybara, isolation and sparse, split Wolf attack, ticker live short
  landscape); the HTTP runners `test-pc07-split-http`,
  `test-pc07-unavailable-eo-press-http`, `test-pc08-boarding-carryover-http`,
  `test-pc08-composed-attack-http`, `test-pc08-dradis-shuttle-airspace-http`,
  `test-pc09-aftermath-branches-http`, `test-pc09-composed-attack-http`,
  `test-pc09-crisis-election-http` and `test-pc09-wolf-agent-detector-http`;
  and the browser and render scripts (`test-pc07-normal-ui`,
  `test-pc07-scene-layout`, the three #596 renders,
  `pc09-ordinary-return-rebuild-positive-proof`,
  `pc10-base-gameplay-composed-post-combat`, the PC11 adapter and Philia
  trade). `test-pc07-briefing-layout` and `-recovery-layout` mock the callable.
- **Waived, cannot reach the clear (14 listed only through a shared path
  segment):** `candidatePathsCallable.emulator.test.ts`, `test-command-receipt`,
  `test-gm-facilitator-responsibility`, `test-pc05-jump-concurrency`, five PC06
  runners, PC10.1 explorer discovery and scientist proof, PC10.2 attack scrap,
  PC10.3 mission privacy and `test-pc10-scientist-fieldwork`.
- **Waived, the 7 untraceable writes:** the shared envelope writers in
  `commandReceipt.ts` and the clear's member-mark reference; none changed.

## Follow-ups

Queued for 0.5.98, not built here:
- Store the part's ships on the relay audit record (callable and rules; needs
  a risk review).
- Raw fleet-group ids: "Fleet group // fleet-2" on the fleet-group panel
  (pinned in `FleetGroupPanelRenderStability.test.tsx`; check whether members
  see it) and the GM starmap "FLEET-1" headings.
- `aesthetic.test.ts` reads only the first 42rem phone block, which is
  fragile.
- From the player phone lane: the replacement panel splits "COMMANDE/R" and
  "ASSIGNME/NT" at 320 px with 200% text; the ration table can't be scrolled
  with the keyboard in WebKit; other console workspace headers may overflow in
  two columns at wide sizes with large text; the shared Back-link scroll
  margin may cut off Back controls on other screens in short landscape.
- #666: a stale `expectedPausedAt` still triggers the members read (N2); the
  optional P3 table test over every admitted kind of clearer.
- The PC08 DRADIS runner fix's review follow-ups F1 and F2; F3 is a design
  question; the `lint:scripts` unused `split` in that runner.
- The 645-AV-A1 wording "no rejoin or boarding" should read "no rejoin or
  scout taxi".
- The President office intro paragraph and "Ship to visit" label stay at full
  size at 200% (cosmetic).
- `PROMPT_645_ONLY=''` runs nothing but passes (the passenger render script).
- 4,000+ `fire_emu_*.sock` files in the temp folder; the cleanup rule does not
  name them.
- Earlier follow-ups in the release gap map: the live deadline countdown; role
  cards past the panel at 960–1180 px; the AEGIS overview heading at 200%;
  Fighter Wing away text at 9–10 px; supplemental vessels; the DRADIS compass
  overlap at 844x390 and 200%; "remainin g" splits.
- The Wolf attack times lane's own notes: the DRADIS "Committed // <time>"
  headline for a complete attack still reads the projection time; the DRADIS
  `<time title>` tooltips show the raw instant.
- The integration merge `04c7a626c` dropped the harness lane's local CI
  cohort line when it resolved the fingerprint conflict; restored here in
  `d2584a61b` (see Release validation). The merge resolution procedure should
  re-run `node --test scripts/local-ci-handoff.test.mjs` after a fingerprint
  conflict.

**Owner decisions** (recorded, not built):
- #543: passphrase rotation, with the 0.5.96 security review N2's three test
  copies.
- The #596 S2 crew-defence default (every available Security Team, provisional).
- N5: a taxied craft captain keeps the taxi berth.
- Whether a spared part is told that the other part is under attack.
- Whether an elected President's record entries may cross parts during a
  split (parity check).
- The berth rule against the part rule for a launch owner taxied within their
  own part (#647, 645-CP-A1, escort N1).
- S5 (the Wolf Commander's vessel maps and group notes).
- 645-R2-S2, 645-SP-O2 and 671-A1.
- The private-source run left in the history of `1114ef281`.
- The PDF purge.

## Render baseline v28

The P637 landing gzip ceiling rises from 500,060 (v27) to 503,484 bytes. The
release head `94c13e665`, built with `VITE_CASTING_ENABLED=1`, measures
501,511 gzip bytes locally (1,844,724 raw, 35 chunks, largest 345,924). That
is 1,451 bytes over v27 before the CI host's gap, and the CI host gzips about
473 bytes larger (v25), so CI would measure about 501,984. The ceiling is the
local figure plus 473 plus the usual 1,500-byte margin. The growth since
0.5.96 (498,087 locally) is the lanes' own landing-graph client code (the new
`passengerBerth`, `clockTime` and step-label modules, the passenger, aboard
ship and attack-time views, the #596 lapse lines) and the nine new changelog
lines. The raw ceiling (now 5,734 bytes clear) and every timing budget are
unchanged; see `docs/RENDER_PERFORMANCE_BASELINES.md`. If CI still fails on
gzip, recalibrate on the CI-host figure from the failing assertion, plus 1,500.

## Release validation

Pending: the CI mirror, P637 and the S9 native record are running on the
release head.

## Proof gaps

- **Local only.** Exact-commit GitHub CI, the deployment and live-site gameplay
  are not verified here.
