# Release 0.5.97 execution record

Integration branch `integration/release-0597-20261205` at `577724969`, which
includes `main` at the live 0.5.96 release (`45feeba39`, merged in
`04c7a626c`). The release branch `release/0.5.97-fixes` is cut from
`577724969` and adds the version, the changelog entry, one restored CI
handoff line, the 0.5.96 record corrections, render baseline v28, a test-only
fix to the PC10.3 attack reconnect runner and this record; see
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
| `83b2fb907` | render baseline v28 (`config/render-performance-baseline.json`, `docs/RENDER_PERFORMANCE_BASELINES.md`, this record) |
| `d70c4b5b6` | test only: the PC10.3 attack reconnect runner reads each committed result's stored server time from its `<time dateTime>`, now that `9389473df` (#617) shows clock times; see [Release validation](#release-validation). Its runner change is reviewed: not a weakening (coordinator check, and security review N6) |
| `eeacb8666` | docs only: this record's release validation, proof gaps and follow-ups |
| `a1a7a591f` | comments and docs only: the release security review's M1, the 645-AS-O4 shuttle paraphrase and five docked-ship comments reworded so no seven-word source run remains |
| `f12710aaf` | docs only: the release security review's S1 (how a rollback keeps the 0.5.97 rules), its review row and the history-purge owner decision |
| `4c54971f4` | docs only: the PC10.3 attack reconnect runner fix marked reviewed (not a weakening), and the release security review row APPROVED WITH NOTES on `f12710aaf` |
| `d7b5a102a` | test only: the release typography review's M1, the console large-text gate checks a passenger's jump-drive notice at 320 and 390 px with 200% text; red on "UNAVAILABL / E" at 320 px in both engines |
| `e7e487d1f` | `src/index.css`: M1, a passenger's jump-drive notice stops at 7vw on phones, so it keeps whole words at 320 px with 200% text and its 0.78rem from 357 px up |
| `e5a0646a9` | test only: the release typography review's S1, the gate checks the election and President office titles at 320 px with 200% text reach the eyebrow's size and keep whole words, and keep 1.3rem at default text; red at 20.8 px under the 21.76 px eyebrow, both offices, both engines |
| `b78b3fee9` | `src/routes/presidential-office.css`: S1, the office titles stop at 9.5vw on phones instead of 6.5vw; default text unchanged |
| `3cfa1c77e` | comment only: M1's CSS comment named the ticket as "#645", which the palette check in `src/styles/aesthetic.test.ts` read as a colour (1 of 69 failed); it now says "ticket 645" |
| this commit | docs only: the release typography review row, its follow-ups, #617 live large text judged flaky, and `docs/PRODUCT_MILESTONES.md` |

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
| Release security review (`origin/main..` release head; `release-security-review-0597.md`) | `f12710aaf` | APPROVED WITH NOTES on `f12710aaf` (delta check after M1 and S1) | M1 (six runs of 7 or more words from the private library, in 645-AS-O4 and five docked-ship comments) reworded in `a1a7a591f`, with 0 runs over `origin/main..` afterwards; S1 (how a rollback keeps the 0.5.97 rules) recorded under [Deploy window and rollback](#deploy-window-and-rollback), item 3. Its first verdict was CHANGES REQUIRED on `eeacb8666`. N6 found the PC10.3 attack reconnect runner fix `d70c4b5b6` not a weakening |
| Release typography review (built candidate against live 0.5.96; `release-typography-review-0597.md`) | `36261f98a` (the PR #678 head) | CHANGES REQUIRED on `eeacb8666` (carried to `4c54971f4`); M1 and S1 fixed at the new head (code head `3cfa1c77e`); final verdict **APPROVED on `36261f98a`**, after the reviewer rendered it beside `eeacb8666` in Chromium and WebKit (160 renders, no failures) | M1 (a passenger's jump-drive notice split "UNAVAILABL / E" at 320 px with 200% text, both engines; from #645 `0f1a8085c`): red `d7b5a102a`, fix `e7e487d1f`, comment repair `3cfa1c77e`. S1 (the election and President office titles stayed at 20.8 px, under their 21.76 px eyebrow, at 320 px with 200% text): red `e5a0646a9`, fix `b78b3fee9`. It could not reproduce the #617 live large-text 3 px WebKit scroll (see [Release validation](#release-validation)). Q1–Q3 and N1 are follow-ups for 0.5.98; N2–N5 need no action |
| PC10.3 attack reconnect runner fix ("not a weakening") | `d70c4b5b6` | reviewed: not a weakening (coordinator check, and security review N6) | — |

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
   Functions in batches, then Hosting. A rollback to 0.5.96 is a revert of the
   release merge on `main` that keeps the 0.5.97 rules, as item 3 sets out.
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
   rules and rolls back Functions and Hosting only:
   - **Code.** A plain revert also reverts `firestore.rules`, and Deploy then
     selects the rules (`scripts/deployment-targets.mjs:32`, `:131`) and deploys
     them before anything else (`scripts/deploy-firebase-surfaces.mjs:28`). So
     revert the release merge and, in the same commit, restore `firestore.rules`
     and `tests/rules/firestore.rules.test.ts` from the 0.5.97 merge:
     `git revert -m 1 <merge> --no-commit`, then
     `git checkout <merge> -- firestore.rules tests/rules/firestore.rules.test.ts`,
     then commit. Deploy then selects only Functions and Hosting.
   - **Deploy.** Never use an owner's manual all-surfaces dispatch
     (`.github/workflows/deploy.yml:28-32`) while `firestore.rules` is at 0.5.96
     and any attack view may hold `lapseResults`.
   - **If the 0.5.96 rules go live anyway,** members are denied any attack view
     that holds `lapseResults`. 0.5.96 Functions cannot re-project an attack
     whose results hold a targetless or Targeting lapse line, so that view keeps
     `lapseResults` until the next attack replaces it. Nothing is exposed (the
     rules fail closed), but members lose the attack view in the middle of the
     attack.

   After a Functions rollback,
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

**Changed in release validation:** one native runner, test only:
`scripts/test-pc10-3-attack-reconnect.emulator.mjs` (`d70c4b5b6`). Since
`9389473df` the Wolf attack status shows clock times, so the runner now reads
each result's stored server time from its `<time dateTime>`, and it gains a
check of the visible clock text. The red was observed on the release head (the
unmodified runner's run in the S9 record), the fix passed, and it is
reviewed: not a weakening (coordinator check, and security review N6). `d2584a61b` restores a CI cohort line, not
a test. No test was weakened, skipped or deleted. The unit run's
`BoardingSecurityTeamWorkspace.test.tsx` failure under load and the stale PC09
Wolf Agent Detector and composed attack runners are left intact and flagged
under Follow-ups. The PC08 DRADIS shuttle airspace runner fix (`9418ac3bb`)
came in from 0.5.96 through the main merge `04c7a626c`; it is already on main
and recorded in the 0.5.96 record.

**The release typography review's fixes.** Two tests were added to
`scripts/console-large-text.browser.test.mjs`, each committed and observed
failing before its fix, in Chromium and WebKit:
- `d7b5a102a` (M1) loads the Admiral as a passenger berthed on the Shepherd in
  the other part of the fleet and checks the jump-drive notice keeps whole words
  at 320 and 390 px with 200% text. Why: the notice's 0.78rem from #645 split
  "UNAVAILABL / E" at 320 px, and no check covered a passenger's card. Red at
  320 px in both engines; 390 px already passed. Fixed by `e7e487d1f`.
- `e5a0646a9` (S1) checks that at 320 px with 200% text the election and
  President office titles are at least their eyebrow's size and keep whole
  words, and that at default text they stay 1.3rem at 320 and 390 px. Why: the
  titles stopped at 6.5vw (20.8 px), smaller than their own eyebrow, and the
  default-text pin guards the fix. Red at 20.8 px under 21.76 px for both
  offices in both engines; the default-text cases passed. Fixed by
  `b78b3fee9`.

`3cfa1c77e` repairs a comment in `e7e487d1f` that the existing palette check
read as a colour; that test is unchanged.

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
- From release validation:
  - `BoardingSecurityTeamWorkspace.test.tsx` "shows server counters…" asserts
    before the location snapshot loads (it failed once under load; unchanged
    here).
  - `test-pc09-wolf-agent-detector-http.mjs` never builds the detector, so it
    has failed since `9b6ce5f02`, on `main` too.
  - `test-pc09-composed-attack-http.mjs` reads `session.macawRepairs.revision`
    before the ledger exists; its siblings read `?.revision ?? 0`.
  - The Capybara and PC09 `fighter-build` proofs depend on attack dice: the
    Capybara surviving attack 1, and two AEGIS fighters being lost. With the
    #530 destroyed-ship gap, they failed 11 times across 0.5.96 and 0.5.97 (7
    here). A seeded or forced outcome would make them repeatable.
  - #617 live large text is flaky: the release typography review found no
    overflow in 242 live samples. If it recurs, the runner should record
    `document.scrollingElement` and the widest descendant in the same frame,
    as the reviewer's watcher did.
  - `proofs:affected` still misses the HTTP runners (#657).
- From the release typography review (the same in 0.5.96, not introduced
  here):
  - Q1: the header rank badge (`.player-rank`, `src/index.css:598`) is cut off
    at the left on phones with 200% text. Smallest fix: let it wrap in the
    `max-width: 32rem` block (`white-space: normal; max-width: 100%`).
  - Q2: the GM page still splits "Fleet groups", "SERVER-OWNED GROUP
    PROJECTION" and "communicatio / ns" at 320 and 390 px with 200% text, and
    "Perspectiv / e" at 844x390.
  - Q3: remaining player splits at 320 px with 200% text: the Wolf Commander
    replacement station, "shuttlecra / ft", AEGIS stores "shuttlecraft / .",
    Hummingbird scouting "availabl / e" and "automatical / ly;", and the held
    Press heading "facilitat / or".
  - N1: the held Press title sits about 5 px above the card's top bracket at
    390 px with default text; a 0.5rem `margin-bottom` would help.
  - The lane records hold no written coordinator check for the boarding-lapse
    delta `263ad37e3`…`2c505c11b` or the GM range section lane
    `d69335db6`…`e3252fa59`. Several post-approval commits (`6d5b85214`,
    `75b1f9e4a`, `7c86872ff`) were not re-checked. The release security review
    covers these deltas.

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
- Whether to purge the 0.5.97 security review's M1 runs from pushed history:
  `release/0.5.97-fixes`, both integration branches (`release-0597-20261205`
  and `release-0598-20261205`) and lane branches such as `ticket/645-aboard-ship`
  and `ticket/596-gm-range-section`. The 0.5.98 integration must pick up the
  rewording when it merges `main`.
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

Local only, on Node 22.12.0, with emulator row 1 from `emulators:configure -- auto`
(PC11 on slot 9). Heavy suites and natives ran one at a time, each started below
a 1-minute load of 8, with the release's heavy-slot locks. The machine was not
idle: two 0.5.98 lanes ran light checks (type checks and focused tests) and
Spotlight indexing ran, so the load reached 13 to 18 at times; the gate held
runs until it fell, and every native run started below 7.6.

**CI mirror (`verify` steps).** Steps 3–16 ran on `30cb11e0c`, steps 17–34 on
`94c13e665` and steps 35–38 on `83b2fb907`. After `30cb11e0c` the application
code did not change: only `d2584a61b` (one CI cohort line), docs, the render
baseline and, in `d70c4b5b6`, one native runner. Every step passed except four:
- **The CI handoff contract** failed 2 of 84 tests. The main merge `04c7a626c`
  dropped the harness lane's `scripts/vite-cache-server.test.mjs` line from the
  local CI cohort while resolving the fingerprint conflict. `d2584a61b`
  restores it, and the contract then passed 84/84.
- **Unit, run 1** failed 1 of 5041: `BoardingSecurityTeamWorkspace.test.tsx`,
  "shows server counters…", asserted a counter while the region still read
  "Loading current server location snapshot…", as the load rose from 5.4 to 8.5.
  The file is unchanged in this release. It passed 5/5 alone, and the full rerun
  on `83b2fb907` passed 5041/5041 at a load of 2.1. Not edited; flagged under
  Follow-ups.
- **P637 gzip** measured 501,511 bytes against v27's ceiling of 500,060. It is
  calibrated in v28 (above), and P637 passes on v28.
- **The PC11 live base contract** was first invoked at a wrong path, a local
  wrapper error. At `scripts/qualification/pc11-live-base-contract.test.mjs`
  it passed 20/20.

The results:
- the contract suites: typography release gate 14/14, proof preflight, PT2A
  22/22, branch cleanup 39/39, deploy batching 32/32, CI handoff 84/84,
  automerge 108/108 and tooling 65/65;
- `roadmap:check`, prompt tracker 68/68, `coordination:docs`, the threat model
  (9/9; 8 threats mapped to 12 controls), `ci:fingerprint` (`37f18f94…`,
  unchanged) and copy consistency;
- lint (0 errors, 24 existing warnings);
- unit 5041/5041 (the rerun), Functions 7090/7090 and rules 245/245;
- the casting build, the built site-access gate and font consistency 69/69;
- Red Alert 1/1, PT2A browser 12/12, the typography browser gate (56 PC01
  cases, 7 surfaces, 8 Voyage metadata renders, 4 viewports, normal and reduced
  motion), cycle briefing (6 renders, 2 held 200% checks, 6 GM sign-in checks)
  and site access 10/10;
- console large text 178/178 ("WebKit: 58 ran, 0 skipped"; no
  `large-text-panels-vite-*` folder leaked), console notices 1/1, and the
  ticker browser gate (759 s, 24 smoke cases, both lifecycle proofs, Stand Down
  two passes);
- the bundle size check, the Functions build and artifact, PC10.1 emulator 1/1,
  1/1 and 3/3, `git diff --check`, and the PC11 live base contract 20/20.

The station reselect browser check (`npm run test:station-reselect:browser`),
which `ci.yml` does not run and #617 changed, passed 1/1 on `83b2fb907`.

**P637.** On `83b2fb907`, built with `VITE_CASTING_ENABLED=1`: landing gzip
501,511 bytes, which passes the v28 ceiling of 503,484; raw 1,844,724 bytes
(5,734 clear of 1,850,458); 35 chunks, the largest 345,924. Local p95 figures:
- landing 155.91 ms;
- route 128.62 ms;
- DRADIS 34.3 ms;
- attack 34.9 ms;
- mission hand 33.9 ms;
- mobile frame 16.8 ms, with 0 long frames.

**S9 native record.** Runs are unseeded. Each runner recorded its head as its
source, and every run started on a clean tree. The always-run set, the brief's
"also rerun" list and the first part of the `proofs:affected` list ran on
`83b2fb907`. From the PC10.3 projection reconnect runner onward, runs used
`d70c4b5b6`, which changes only the PC10.3 attack reconnect runner. Raw logs
are in the session notes (`validation-logs/s9/`).

`proofs:affected` lists 53 runners. 47 ran here: 42 in its own list, plus 5
that are also in the always-run set. The other 6 are waived below. The 16 HTTP
and browser runners that it does not list (#657) were added by hand, as were
the seven HTTP runners in the always-run set.

| Runner | Result | Time | Notes |
|---|---|---|---|
| PC07 unavailable EO and Press (`test-pc07-unavailable-eo-press-http.mjs`) | pass | 128 s | — |
| PC08 boarding carryover | pass | 73 s | — |
| PC09 positive (ordinary return rebuild) | pass on the second run | 233 s | 24/24 checks; run 1 was dice, below |
| #666 release on clear (`test-666-player-release-on-clear.emulator.mjs`) | pass | 100 s | Chromium: the player left the hold 50 ms after the server's clear; WebKit 2336: 68 ms (126 ms after the press) |
| PC11 launch (slot 9) | pass on the third invocation | 91 s | `PC11_THREE_ACTOR_TRADE_PHILIA_PASS`; cleanup left no errors or open ports. The first two were local invocation errors, below |
| PC07 clock (`test-pc07-clock-http.mjs`) | pass | 23 s | — |
| Split Wolf attack | pass | 119 s | — |
| PC08 composed attack | pass | 158 s | — |
| PC08 DRADIS shuttle airspace (with 0.5.96's fixed runner `9418ac3bb`) | pass | 465 s | first run |
| Command receipt (runs the three `functions/src/*.emulator.test.ts` files) | pass | 47 s | 3 files, 109 tests |
| Base game (`test-pc10-7-base-game`) | pass | 2607 s | session `IFUxiPluJHG4UJgYX6ed`, debrief reached and closed; no fleet split at the cycle 2 election, so the split branch did not run |
| Capybara, STAYS | pass on the second run | 2041 s | session `bcwGaFcDtuZUIQwmWYa6`, `capybaraStays: true`, debrief reached (success cycle 5, 6 attempts, 0 heartbeat failures); one Wolf attack |
| **Capybara, default** | **failed twice (dice); stopped** | 718 s, 716 s | the Capybara was destroyed in attack 1 both times; below |
| PC09 aftermath branches | seven branches pass; **`fighter-build` failed twice (dice); stopped** | 184 s; 180 s, 61 s | below |
| 40 `proofs:affected` runners | pass | 11–707 s | 623 contention; GM facilitator responsibility; GM P.D.F. news relays; PC05 jump concurrency; PC06 fleet groups, Gorgoneion support, jump system, maintenance refuel, mission transaction, scout taxi, Starlight refuel, voyage host sync, voyage maintenance and demo; PC07 maintenance matrix; PC09 authenticated recovery; PC10.1 explorer discovery and scientist proof; PC10.2 attack scrap, Boa reclamation and wing mission; PC10.3 all-player disconnect, mission privacy, mission reconnect, projection reconnect, reconnect, role reassignment, stale actions and station loss; PC10.5 attack unheld craft and station; PC10.6 nebula and Ring v1; PC10.7 base sparse, Battle Sheet Admiral and craft; PC10.8 Capybara isolation and sparse; ticker live short landscape; the casting Firestore boundary (3/3) |
| PC10.3 attack reconnect | pass with the fixed runner (`d70c4b5b6`) | 89 s | the unmodified runner fails on every run since `9389473df`; below |
| **#617 live large text** | **failed twice (timing at 320 px); stopped**; judged flaky and not caused by this release | 71 s, 64 s | below |
| 14 HTTP runners | pass | 16–149 s | PC07 split, airspace, full attack, scene layout, briefing layout, briefing recovery layout and normal UI; PC08 union shuttle proof; PC09 crisis election, DRADIS recovery, threats, Voyage hooks (6 checks) and P station producer auth; PC10.3 private audiences |
| **PC09 composed attack** | **failed twice; stopped** | 275 s, 248 s | run 1 a runner bug on a dice branch, run 2 dice; below |
| **PC09 Wolf Agent Detector** (`test-pc09-wolf-agent-detector-http.mjs`) | **fails; stale since October, also on `main`** | 27 s | below |

**Failed runs and their diagnoses.** No failure points to a product defect in
this release. One runner changed, test only (`d70c4b5b6`), and it is
reviewed: not a weakening (coordinator check, and security review N6). As the brief directs, each dice or timing
failure got one rerun. Four that failed again are **stopped and reported, not
run a third time**: Capybara default, PC09 aftermath `fighter-build`, #617 live
large text and PC09 composed attack.
- **PC09 positive, run 1 (199 s): dice.** Attack 1 destroyed the Refinery 124.
  At cycle 3 the server refused the host maintenance: "Flee the destroyed ship
  before taking another ship action." That refusal is correct. The runner does
  not yet skip a destroyed host's crew (the #530 destroyed-ship runner gap).
  13 checks passed before the stop. Run 2 passed 24/24.
- **PC11 launch, runs 1 and 2: invocation.** The launcher requires a project
  id matching `demo-pc11-…` and a new evidence directory whose path starts with
  `/tmp/`. The local wrapper first gave another project id, then a
  `/private/tmp` path. With both corrected, it passed.
- **PC09 aftermath branches, run 1 (180 s): dice.** "fighter-build: needs 2
  authentic open capacity slots before advancing; found 0". Open slots come
  only from AEGIS fighters the attack destroys. As in 0.5.95 and 0.5.96, the
  runner was split:
  - the seven other branches passed in one run (184 s);
  - `fighter-build` alone failed again (61 s): "found 1".
  - No release commit changes fighter counts or capacity
    (`functions/src/fighterWings.ts` and both runner files are unchanged since
    `45feeba39`). **Stopped; `fighter-build` has no native pass in this
    release.**
- **Capybara default, runs 1 and 2 (718 s, 716 s): dice.** Each run reached
  C4A.1, the cycle 1 maintenance and production, C4B.1 (Macaw dismantling),
  C4B.2 (Boa recycling and reclamation choice) and the C4B.4 mission. Attack 1
  then destroyed the Capybara (8 and 12 damage). The runner stops by design:
  "The Capybara was destroyed in attack 1 (a genuine combat outcome)".
  - STAYS run 1 (719 s) ended the same way (9 damage), and its rerun passed.
  - Across the three destroyed runs, 13 of the 45 targeting dice read 7 (the
    Capybara's face) against about 6.4 expected. Every die's final value equals
    its first; no Commander reroll changed a target.
  - Over all seven faces the spread is not significant (chi-square about 10.2
    on 6 degrees of freedom, p about 0.12).
  - No release commit changes targeting or damage resolution.
  - **Stopped; the default variant has no native pass in this release.**
- **#617 live large text, runs 1 and 2 (71 s, 64 s): timing at 320 px.**
  - Run 1: WebKit reported "the page scrolls 3px sideways" for the grievance
    form and the candidate panel; Chromium passed.
  - Run 2: WebKit passed, and Chromium failed taking its screenshot with
    "Element is not attached to the DOM": the panel re-rendered while
    Playwright waited for it to settle.
  - 0.5.96 recorded the same kind of failure for this runner: one result on
    each engine, live-session timing at 320 px, and both passed on rerun.
  - The CI mirror's console large text gate passed 178/178 with WebKit
    included.
  - This release changes `src/index.css` (240 lines, the #617 lanes), so these
    two runs alone could not rule out a real 3 px overflow at 320 px in WebKit.
  - The release typography review could not reproduce it on either head. With a
    copy of the runner's setup on emulators it took 242 live samples (78, 82
    and 82) at 320, 360 and 390 px with 200% text, in both engines. Two runs
    added a per-frame watcher for any `scrollWidth > clientWidth`, one on the
    candidate and one on 0.5.96. It found no overflow, and no element reached
    past the client width. The failure matches 0.5.96's own logged failure on
    base code. **Recorded as flaky and not caused by this release; #617 still
    has no passing live run in this release.**
- **PC10.3 attack reconnect: a stale runner, fixed in the runner.**
  - `9389473df` (#617, Wolf attack local times) shows each committed result's
    time as the reader's clock time inside `<time dateTime={serverTime}>`.
  - The runner compared the visible text with the raw ISO `serverTime`. It
    read `13:27:27` against `2026-12-05T18:27:27.054Z`, so it fails on every
    run with that commit.
  - `d70c4b5b6` compares each result's `dateTime` with the stored `serverTime`
    exactly, in the same order. It also checks that the visible text is
    "Committed " plus the page's own `toLocaleTimeString()` of that instant.
  - The count check and every other assertion are unchanged. The fixed runner
    passed (89 s).
  - It is reviewed: not a weakening (coordinator check, and security review N6).
- **PC09 composed attack, runs 1 and 2 (275 s, 248 s).**
  - Run 1: the attack damaged the AEGIS construction bay, so the runner took
    its Macaw repair branch. There it reads `session.macawRepairs.revision`,
    but the ledger is written only on first use, so the run stopped on a
    `TypeError`.
  - The sibling runners read `?.revision ?? 0`. Neither the runner nor the
    ledger changed in this release; the branch runs only on that damage.
  - Run 2 did not take that branch. It stopped on `fighter-build` dice:
    "found 1".
  - Run 2 also logged two `resumeSession` calls that timed out on the
    emulator's transaction lock after 20 s. The runner carried on past them,
    and they are not its failure.
  - **Stopped; composed attack has no native pass in this release.** The
    runner's `macawRepairs` read is a follow-up.
- **PC09 Wolf Agent Detector: stale on `main`.** The server refuses the first
  test with "Build the Wolf Agent Detector before use." (400).
  - That precondition came with `9b6ce5f02` (2026-10-16). The runner was last
    changed on 2026-10-04 and never builds the detector.
  - The unmodified runner fails the same way on the 0.5.96 base `45feeba39`
    (124 s, run from a temporary worktree, since removed).
  - Not a 0.5.97 regression; the runner needs a build step (a follow-up). The
    #666 lane listed it for rerun only because the briefing clear touches
    every HTTP runner.

**Waivers.**
- The three `functions/src/*.emulator.test.ts` files: run by the command
  receipt runner above (3 files, 109 tests).
- PC10.1 candidate discovery, fieldwork reload and scientist fieldwork:
  covered by the CI mirror's `test:pc10-1:emulator` step (1/1, 1/1 and 3/3) on
  `83b2fb907`.
- The seven `prompt-596-*-render.mjs` and `prompt-645-*-render.mjs` scripts:
  lane review harnesses, not native runners; the lanes' reviews ran them on
  their approved heads.
- `console-large-text.browser.test.mjs`, `console-notices.browser.test.mjs`,
  `vite-cache-server.test.mjs` and `local-ci-handoff.mjs` and its test: covered
  by the CI mirror (178/178, 1/1, the tooling contracts and 84/84);
  `station-reselect-notice.browser.test.mjs`: run directly, 1/1.
- `.github/workflows/ci.yml`, `package.json`, the lockfile and
  `vitest.config.ts`: covered by the CI mirror.
- HTTP runners whose callables this release does not change (the executive
  workspace, deduction prelude, tour session recovery, navigation and member
  history runners): not run.
- The 36 writes and 51 client files `proofs:affected` could not trace: judged
  by hand. Every native runner that can reach them ran above.

**After the typography review fixes** (code head `3cfa1c77e`, a casting
build, below a 1-minute load of 8 with the heavy-slot locks):
- red and green for M1 and S1 as in
  [Tests added, changed, skipped or deleted](#tests-added-changed-skipped-or-deleted-and-why);
- console large text 187/187 with the vite cache server tests: the gate's 182
  (178 plus the four new engine tests) and "WebKit: 60 ran, 0 skipped"; no
  `large-text-panels-vite-*` folder leaked;
- font consistency 69/69, after `3cfa1c77e` (it failed 1 of 69 on
  `b78b3fee9`); the unit files that read the changed CSS 438/438;
- the bundle size check passed, and P637's landing gzip is 501,505 bytes
  against the v28 ceiling of 503,484 (raw 1,844,724, 35 chunks, the largest
  345,924);
- `git diff --check` and the private-source check over `origin/main..` (0 runs
  of 7 or more words) passed.
No copy changed, so copy consistency did not rerun.

## Proof gaps

- **Local only.** Exact-commit GitHub CI, the deployment and live-site gameplay
  are not verified here.
- **Stopped native runs.** Four runners failed their one rerun and were stopped
  as the brief directs. They have no native pass in this release:
  - Capybara default (dice);
  - PC09 aftermath `fighter-build` (dice);
  - #617 live large text (timing at 320 px; judged flaky and not caused by
    this release, since the typography review could not reproduce it);
  - PC09 composed attack (a dice branch, then dice).
  The coordinator decides whether to rerun them or accept them as gaps.
- **PC10.3 attack reconnect.** Passed only with the fixed runner `d70c4b5b6`,
  reviewed: not a weakening (coordinator check, and security review N6).
- **PC09 Wolf Agent Detector.** Its runner has been stale since `9b6ce5f02` and
  fails on `main` too, so the detector has no native HTTP proof.
- **Base game.** No fleet split at the cycle 2 election, so its split branch
  did not run.
- **Capybara STAYS.** The passing run had one Wolf attack.
- **#666.** Checked with headless Chromium and WebKit 2336 on emulators; no
  physical phone or iOS run.
- **#596.** The PC07 destroyed-host branch has not run natively.
