# Release 0.6.3 execution record

Integration branch `integration/release-0603-20261211` at
`fe5d5a6d027cacdc00ce55326afb19d84570462f`, cut from `main` at 0.6.2
(`ce77a5bc2`, PR #695); `main` has not moved since. The release branch
`release/0.6.3-fixes` is cut from that head and adds the version, the
changelog entry, the P637 baseline v33, the assumption review states and this
record; see [Release metadata](#release-metadata). GitHub issues remain the
authority for each ticket's definition and state; this record holds the
evidence that does not fit an issue comment.

Deployment verified: 0.6.2, Deploy run 48783541265 attempt 2 (Hosting at 199 files and 195 Functions updated in 20 batches, 0 created, no Function deleted, no Firestore rules or indexes; "Verify deployed surfaces": "Deployment verification passed." at 2026-12-11T13:58:23Z), live build-version 0.6.2

The rollback floor for this release is 0.6.2, the merge on `main` `ce77a5bc2`
(PR #695). Its Deploy run 48783541265 failed on attempt 1, in Functions batch
14 of 21, on a transient Google authentication timeout; attempt 2 succeeded
(the deploy job took 31m34s; batch 21/21, Hosting, completed at
2026-12-11T13:55:32Z). The live `build-version.json` read
`{"version":"0.6.2"}` at 2026-12-12T10:49:54Z.

The lane handbacks, the independent review files and the native run logs are
session working files outside the repository (`dow-notes/release-0603/`);
their findings and repairs are summarised here. Evidence is local (callable
and domain tests with Firestore doubles, the rules emulator, Auth, Functions
and Firestore emulator runs, unit and UI tests and headless rendered checks in
the real app shell) unless stated otherwise. Exact-commit CI, deployment and
live-site gameplay are not part of this record.

## What players get

The four changelog lines below are the reviewer-checked lines in `src/changelog.ts` at the release changelog commit. Each was taken verbatim from `changelog-draft-0603.md`, where every section is marked **CHECKED**. Each bullet says no more than its line.

- **A rate-limited reconnect counts down, a news relay is not posted twice, and a facilitator who reloads after joining keeps the console (#692, #666, #694).**
  - When too many reconnect requests reach the fleet link, the wait notice counts down to when the console tries again by itself.
  - If the fleet link could not confirm a P.D.F. news relay, relaying the unchanged draft again cannot post it twice, even after a reload. A relay still on its way when the member returns to the console shows its outcome there.
  - A note's notice now shows just below the Send note and Refresh notes buttons.
  - A facilitator who reloads right after joining can still reach the facilitator console once the console reconnects, if the server accepted the join.
- **Replacement roles and held Wolf attack ranges (#596).**
  - Facilitators can assign a replacement role to a player whose reconnect is pending, even when their station record is out of date.
  - The facilitator console names more of what holds a Wolf attack range: an AEGIS damage or upgrade record, or a player's escape record, that it cannot read; a launched craft or wing whose launch choice or custody is not on record; a support choice that no longer matches its craft or its Wolf target; or players sharing the Gorgoneion Captain role.
- **Shuttle refusals say why, the demo hands over the role's shuttles, and an unreadable escape record names its repair (#691, #681).**
  - Shuttle repairs, console recharges, Boa recycling, Highwall mining and Endeavour field upgrades that are refused because the shuttle isn't fuelled now say so.
  - The Macaw's dismantling panel says why it can't dismantle once its allowance is used, or once a second ship needs fuel.
  - A single-player demo started on this version gives the player control of the shuttles their role owns, such as the Icebreaker Engineer's Blacksmith.
  - When a crew escape record can't be read, most refusals it causes now say the facilitator can fix it with Repair escape record. If it blocks a replacement role, the replacement panel tells the facilitator whose record to repair.
- **Large text and the facilitator's wait notice (#617, #692).**
  - At 200% text, corner notices, shuttle menus, Wolf receipts and the Settle form keep whole, readable words.
  - The facilitator's compact Fleet DRADIS hides contact names on a small plot until Zoom, instead of splitting them.
  - The survivor population and unrest alerts can be scrolled to their Dismiss button on a phone held sideways.
  - When an amnesty record can't be read, the panel no longer also says there is no offer.
  - On a phone held sideways, the facilitator's reconnect wait notice opens with its wait line in view and, with the console scrolled to the top, clear of the game status.

There is no line for #686, #530 or #625 (lane 1: tooling, tests and docs), for #530 in lane 8 (a test fixture only), or for the CI verify time limit (lane 7: CI only), as the draft's "No line" section records. Lane 4's #660 item 9 (the copy guard's classification of Functions strings) and #666 N11 (two server pins) are not player-facing either.

## Release metadata

| Commit | What |
|---|---|
| `32e0867a7` | `package.json` and root lockfile 0.6.2 → 0.6.3. `npm run ci:fingerprint` still matches `5b9c5dc2…a493b`, the value lane 7 (`verify-budget-0603`) recorded when it changed `.github/workflows/ci.yml`; a version-only bump leaves it unchanged, so no fingerprint commit |
| `fb7c0849c` | `src/changelog.ts`: the 0.6.3 entry, the four CHECKED lines of `changelog-draft-0603.md` verbatim and the unchanged progress line; the 0.6.2 entry is frozen under its version. `npm run test:copy-consistency` passed |
| `038b98ad1` | `config/render-performance-baseline.json` v32 → v33 and `docs/RENDER_PERFORMANCE_BASELINES.md`: the P637 landing bundle limits become 1,877,938 raw and 514,410 gzip bytes. The candidate measured 1,876,438 raw and 512,910 gzip on the CI host (run 48963223918, `render-performance-p637` artifact), which failed v32 raw by 5,881; the local casting build of `fb7c0849c` measures the same raw bytes and 512,394 gzip, so the CI host gzip gap is now 516 bytes (507 in 0.6.2, 473 before). Growth over the final 0.6.2 build (CI `web-dist` of run 48773577087, 1,869,057 raw) is 7,381 raw bytes: `index` +4,693, `session-firestore` +1,518, `session-runtime` +1,146, `SessionWaiver` +24, with the same 37 landing chunks. As v32's note asks, both ceilings are the CI host's own figure plus 1,500. Configuration and documentation only; see [Release validation](#release-validation) |
| `8b085d969` | `docs/PRODUCT_MILESTONE_ASSUMPTIONS.md`: 596-A13 and 596-A14 record the 596-claims lane's risk review (CHANGES REQUESTED on `c1e415c52` for B1, then APPROVED WITH NOTES on `8696cb031`); 666-A1 and 672-A1 record the 694-692-666 lane's risk review (APPROVED WITH NOTES on `96637d4c2`, round 2 on `d9a5c11a9`); 681-A1 corrects its string count to the 6 `functions/src` entries holding 12 strings (lane 4 review N5.2) and names the guard's reach, including refusal constants, as the owner's call. Every row stays pending the owner. At `fe5d5a6d0` the 596-A14, 666-A1 and 672-A1 review states still said the lane review was pending |
| the record commit | this record, and `docs/PRODUCT_MILESTONES.md` "Release 0.6.3 candidate — 2026-12-12" |

No merge of `main` is needed on the release branch: the integration branch was
cut from `ce77a5bc2` and `main` has not moved, so the deploy selector reads the
range (`baseline_ancestry=true`).

Progress: 738 done, 5 partial, 0 active, 8 missing, 0 blocked of 751
(98.27%), from `docs/implementation-prompts.json`, which this release does not
change; `implementationProgress` is unchanged since 0.5.95.

The changelog takes every line of the coordinator's draft verbatim; each was
checked as true by its lane's independent reviewer against integration
`d10f74568`. Lane 4's round 4 (`f1b54e125`) changed player-facing behaviour
after that check (the facilitator's replacement panel now names the player);
its reviewer re-checked lane 4's clause against `f1b54e125` and kept it CHECKED
unchanged. No line for #686, #530 and #625 (tooling, tests and documentation),
for #530's DRADIS fixture (test fixture only) or the CI verify time limit (CI only).

## Lanes and last approved heads

The integration branch `integration/release-0603-20261211` starts from main 0.6.2 (`ce77a5bc2`) and ends at `fe5d5a6d0`. `git log --first-parent origin/main..fe5d5a6d0` lists 13 first-parent merges, one per row of the release brief's table. Four lanes landed more than once: lane 3 three times, and lanes 2, 4 and 5 twice each. `release/0.6.3-fixes` adds the version bump `32e0867a7`, the changelog commit, the render-performance baseline and this record on top of `fe5d5a6d0`. `origin/main` has not moved since `ce77a5bc2`.

Lane numbers follow the running log: lane 1 `686-530-checks-0603`, lane 2 `694-692-666-recovery-0603`, lane 3 `596-claims-0603`, lane 4 `691-681-refusals-0603`, lane 5 `617-typography-0603`, lane 7 `verify-budget-0603`, lane 8 `dradis-wait-0603`.

Each lane head below is the merge's second parent, checked with `git rev-parse <merge>^2` for all 13. "Last approved head" is the head the named review or check approved.

| Integration merge | Lane head | Ticket and lane | Last approved head (verdict, or "coordinator") |
|---|---|---|---|
| `e0a7bf50e` | `32074713a` | (#617) lane 5, rounds 1–2 | `32074713a`: NOT A WEAKENING WITH NOTES (round-2 re-read) |
| `d89e3bde4` | `8696cb031` | (#596) lane 3, rounds 1–2 | `8696cb031`: APPROVED WITH NOTES (risk review, round-2 re-read) |
| `0fff3e04a` | `30aadd806` | (#596) lane 3, N7 rows | `30aadd806`: coordinator (test-only rows the round-2 re-read asked for) |
| `0457299d6` | `96637d4c2` | (#694, #692, #666) lane 2, round 1 | `96637d4c2`: APPROVED WITH NOTES (risk review, round 1) |
| `d17a8a38d` | `29670d9a9` | (#530) lane 7, CI verify limit | `29670d9a9`: NOT A WEAKENING WITH NOTES. Changes `.github/workflows/ci.yml` |
| `9b284575e` | `d9a5c11a9` | (#694, #692, #666) lane 2, round 2 | `d9a5c11a9`: APPROVED WITH NOTES (risk review, round-2 re-read) |
| `232a058dd` | `57d2de997` | (#530) lane 8, DRADIS fixture | `57d2de997`: NOT A WEAKENING WITH NOTES |
| `4c1a7b64a` | `9c679b869` | (#691, #681, #660 item 9, #666 N11) lane 4, round 1 | `9c679b869`: APPROVED WITH NOTES (risk review, round 1) |
| `45e88f553` | `a371ad74d` | (#681) lane 4, round 2 | `a371ad74d`: APPROVED WITH NOTES (round-2 re-read) |
| `4c17ab58b` | `71690ad0a` | (#596) lane 3, round 3 | `71690ad0a`: coordinator (not a weakening, stricter) |
| `d10f74568` | `965049a01` | (#617, #692) lane 5, rounds 3–5 | `965049a01`: APPROVED WITH NOTES (round-5 re-read) |
| `04708e85d` | `1a367e664` | (#686, #530, #625) lane 1, rounds 1–2 | `1a367e664`: NOT A WEAKENING WITH NOTES (round-2 re-read) |
| `fe5d5a6d0` | `f1b54e125` | (#691, #681, #596) lane 4, rounds 3–4 | `f1b54e125`: APPROVED (round-4 re-read) |

### Post-approval commits on reviewed lanes

- **Lane 3 after `8696cb031`:** two single-commit merges, both checked by the coordinator.
  - `30aadd806` adds the two N7 rows (P4n and P4x) the round-2 re-read asked for: +27/−0 in `wolfAttackRangeCallable.test.ts`, test-only. The lane reports that M-OA and M-OA4 are now killed. Coordinator: additive.
  - `71690ad0a` changes the attack-stalls render's `sharedHeldNamesHolders` check from substring checks to strict equality on the whole shipped section (the 596-A14 copy from `ec663689e`). Coordinator: not a weakening, stricter (see the coordinator checks below).
- **Lane 4 round 4 (`34c95519b..f1b54e125`) is a late player-facing fix.** It went to its own round-4 re-read (APPROVED on `f1b54e125`), so it has no unreviewed commit. It is recorded here because it landed after the changelog was checked.
  - The round-3 re-read found that the GM replacement panel read the target's name after the server replied. When the facilitator roster had emptied during the authority re-check, the line said "Player's escape record cannot be read", and the "This player" fallback could never show. Lane 3's kicked and stale-station lines shared the pattern.
  - That made lane 4's CHECKED clause, "the replacement panel tells the facilitator whose record to repair", untrue at `04708e85d`. The coordinator chose to fix it in 0.6.3 rather than change the line.
  - Reds `d31fe0113`, `008424b32`, `cbd1bd37b`; fix `20f7fa00a` in `src/routes/GmConsole.tsx`. Script: `5b83e88f9` (refactor), `1a9510a05` (red), `f1b54e125` (the 30 s view-return wait applies to the GM view only).
  - The reviewer re-checked its changelog clause against `f1b54e125` and kept it unchanged and **CHECKED**. It holds from `f1b54e125` on, not at `04708e85d`.
- **Every other lane** merged at the head its last review approved.

### The integration merge resolutions

`git merge-tree --write-tree <merge>^1 <merge>^2` rebuilds the recorded tree for all 13 first-parent merges, so none of them needed a hand resolution.

**Lane-side merges.** There are 17 merges inside lane branches (`git log --merges origin/main..fe5d5a6d0`, minus the 13). `merge-tree` rebuilds the recorded tree for 15 of them. The two exceptions are in lane 4, and each was a hand resolution of a conflict between two lanes' appended lines:

| Merge | Lane | Rebuilds? |
|---|---|---|
| `96637d4c2` (the lane head) | lane 2 | yes |
| `5fab4dd4b` | lane 4 | no: one conflict, resolved by hand (below) |
| `7da22714d` | lane 4 | no: one conflict, resolved by hand (below) |
| `98f3c8b80`, `9c679b869` (the round-1 head) | lane 4 | yes |
| `ba2c02bf1` | lane 4, round 3 | yes |
| `4236698cf`, `f1eb84a36`, `00428b753`, `b10076546` | lane 5 | yes |
| `bf020a148`, `cb32b50d7`, `7231db343`, `1effee740`, `0f5f4bb57`, `9068edbdb`, `2134eea43` | lane 1 | yes |

- **`5fab4dd4b`** merges `d89e3bde4` (lane 3) into lane 4. `merge-tree` gives tree `46c071d48`, with one conflict in `functions/src/commandErrors.ts`, the `CommandRefusalReason` union. Lane 4 added `shuttle-not-fuelled`, `shuttle-allowance-used`, `escape-record-unreadable` and `escape-record-blocks-loss`; lane 3 added `station-pointer-stale` and `replacement-target-kicked`. The resolution keeps all six (`git diff 46c071d48 5fab4dd4b`: +1/−4, the conflict markers and the line ending). Lane 4's round-1 review confirms that lane 3's reasons survive the union and that kicked-before-stale holds.
- **`7da22714d`** merges `0457299d6` (lane 2) into lane 4. `merge-tree` gives tree `a39d21773`, with one conflict in `docs/PRODUCT_MILESTONE_ASSUMPTIONS.md`: both lanes appended entries after 660-A2. The resolution keeps lane 2's 666-A1, 692-A1 and 672-A1, then lane 4's 691-A1, 691-A2 and 681-A1 (`git diff a39d21773 7da22714d`: that file only, +33/−35).

**Semantic conflicts.** The reviews name none that `merge-tree` could not see. Two notes:
- Lane 4's round-3 re-read found the facilitator name defect at `04708e85d`, which also applied to lane 3's kicked and stale-station lines. It was not a merge conflict: the name lookup predates both lanes. Round 4 fixed all three lines.
- Lane 3's round-3 check (`71690ad0a`) updated the attack-stalls render to the shipped 596-A14 copy. Lane 1's stricter sampler first exposed that the render still expected the 0.6.2 copy.

## Independent risk reviews

Review files are in `dow-notes/release-0603/`. Risk reviews follow the CLAUDE.md rule for shared session state, callables, rules and deploy infrastructure. Not-a-weakening (NAW) reviews cover test-only, tooling and CI lanes.

| Lane | Review and round | Head | Verdict | Blocking items, and what was carried |
|---|---|---|---|---|
| 5 (617) | `review-617-typography-0603.md`, round 1 | `ed34fe529` | NOT A WEAKENING WITH NOTES | No blockers. N3 (the 16.5rem rule hid DRADIS names that fitted) recommended for repair before landing; round 2 took N3, N1, N5, N6, N7 and N9. Next batch: N2, N4, distant-contact contrast, the unrendered Endeavour upgrade, `openGmFleetDradis` 20 s timeouts. |
| 5 | same, round-2 re-read | `32074713a` | NOT A WEAKENING WITH NOTES | N3 closed; 0.6.2 already split names at 1024x768, so the round-1 claim was corrected. Next batch: R2-N1 (`:focus-visible`), R2-N2 (receipt bound can pass vacuously), R2-N3, R2-N4. |
| 5 | same, round-3 re-read | `b10076546` | CHANGES REQUIRED | R3-1: F8 closed only while the facilitator is live. R3-2: the scroll checks had no case that scrolls. The coordinator added R3-3 (whole words at 200%). |
| 5 | same, round-4 re-read | `15ac89205` | APPROVED WITH NOTES | R3-1 to R3-3 closed. R4-N1 (AESTHETICS overclaims below 390 px tall) fixed in round 5. DRADIS covered by the notice: accepted trade-off. Carried: R4-N2, R4-N3. |
| 5 | same, round-5 re-read | `965049a01` | APPROVED WITH NOTES | R4-N1 closed. Settings covered at 200% does not block. Next batch: R5-N1 (WCAG 2.4.11), R5-N2 (browser bars), R5-N3, R4-N2. |
| 3 (596) | `risk-review-596-claims-0603.md`, round 1 | `c1e415c52` | CHANGES REQUESTED | B1: a kicked seat holder could be given a replacement role, which then stayed occupied. N1–N6. Next batch: X1–X4. |
| 3 | same, round-2 re-read | `8696cb031` | APPROVED WITH NOTES | B1, N1, N2 and N6 closed; M-LR, RH2 and RC-L killed. N7 (two test rows) before landing: `30aadd806`. Next batch: X5 (locked dice with an unreadable XO record), P3b ("The range then resolves" wrong), the kicked-record gaps. |
| 3 | coordinator check (gap map) | `30aadd806` | Additive, test-only | None. |
| 3 | coordinator NAW (gap map) | `71690ad0a` | NOT A WEAKENING (stricter) | None. |
| 2 (694-692-666) | `risk-review-694-692-666-recovery-0603.md`, round 1 | `96637d4c2` | APPROVED WITH NOTES | No blockers. N1 (pin cite), N2, N3, N4 and N6 went to round 2; N5/F8 went to lane 5. Next batch: B1–B7, F11 (item 18). |
| 2 | same, round-2 re-read | `d9a5c11a9` | APPROVED WITH NOTES | N2, N3, N4 and N6 closed. The pc10-3 waiver holds for this lane's diff only (R2-3: the release must run the pc10-3 reconnect runner). Next batch: B8 (Q6/Q8), B9. |
| 7 (verify-budget) | `naw-review-verify-budget-0603.md` | `29670d9a9` | NOT A WEAKENING WITH NOTES | Only the verify limit changed; the fingerprint is exact. Next batch: a ≤90-minute ceiling in the releasePipeline contract, the "52 to 61 minutes" wording, the verify split soon. |
| 8 (dradis-wait) | `naw-review-dradis-wait-0603.md` | `57d2de997` | NOT A WEAKENING WITH NOTES | No blockers; diagnosis confirmed from CI timing. No browser run by the reviewer. Next batch: N1–N4, N6. |
| 4 (691-681) | `risk-review-691-681-refusals-0603.md`, round 1 | `9c679b869` | APPROVED WITH NOTES | No blockers. N1: the deploy-window copy on 0.6.2 clients. Next batch: N2–N6, the Macaw allowance reasons, the old panel name in the server repair text. |
| 4 | same, round-2 re-read | `a371ad74d` | APPROVED WITH NOTES | Bounded 20 s limit is not a weakening. Next batch: R2-N1 (comment counts), R2-N2 (headroom), a faster copy scan. |
| 4 | same, round-3 re-read | `34c95519b` | APPROVED WITH NOTES | The `ba782d1cf` retry leaves only a notice; the 30 s wait applied to every view (R3-N1); R3-N2; R3-N3 (the new test runs nowhere). Found the facilitator name defect; the clause was untrue at the tip. |
| 4 | same, round-4 re-read | `f1b54e125` | APPROVED | No blockers. R4-N1 (the during-call row is a guard), R4-N2 (no test for a rename while the roster is blank). Changelog clause holds; kept CHECKED. Carried: R3-N3. |
| 1 (686-530) | `naw-review-686-530-checks-0603.md`, round 1 | `67f86fcd6` | WEAKENING | B1: a low pixel reading was replaced by a second reading, whatever it said. N1–N9. Every existing-test change ruled equivalent or stricter. |
| 1 | same, round-2 re-read | `1a367e664` | NOT A WEAKENING WITH NOTES | B1 and the N1 trace resolved. Next batch: R2-N1, R2-N2, R2-N4, plus N2 and N5–N9 from round 1. |
| All four lines | changelog checks (`changelog-draft-0603.md`) | integration `d10f74568` | CHECKED | Each reviewer tightened its own line. Lane 4's clause was re-checked at round 3 (untrue at `04708e85d`) and round 4 (true from `f1b54e125`). |
| Release | Release security review | release head | pending (coordinator launches) | |
| Release | Release typography review | built candidate | pending | |

**Coordinator checks.** These are recorded in `release-gap-map.md` (entries from 2026-12-11 14:55Z to 2026-12-12 ~11:00Z):

- **Every merge:** the CI fingerprint was checked after each merge. It matched 091f3ea3…6d18 until `d17a8a38d`, and 5b9c5dc2…a493b from `d17a8a38d` on.
- **Lane 3 N7 rows `30aadd806`:** test-only and additive (+27/−0).
- **Lane 3 round 3 `71690ad0a`:** not a weakening, strictly stronger. The negative assertion it dropped followed the copy change that lane 3's round-1 review approved; 596-A14 makes that sentence true. Before, on `45e88f553`: one missed check (`sharedHeldNamesHolders`). After: 84 views in both engines, no missed check.
- **Lane 7 launch:** run 48828437857 on `0457299d6` was cancelled at the 60-minute cap, inside the ticker smoke, after every earlier step passed. The coordinator read the owner's 2026-12-03 merge authorization as covering a reviewed workflow change.
- **Lane 8 launch:** run 48842974301 on `d17a8a38d` failed only the large-text test 265 (the Fleet DRADIS 20 s wait).
- **Dead slot:** at 17:49Z the coordinator reclaimed slot 2 from lane 1's dead boarding-settlement render.
- **Lane 1's classification table:** the coordinator routed each sampler failure: the attack-stalls copy to lane 3 (round 3), the 691 render to lane 4 (rounds 3–4), lane 2's F11 and the range-wait F2 to the next batch.
- **Late fix:** the coordinator held the release for lane 4 round 4 rather than narrow the CHECKED clause.
- **Integration CI** (draft PR #696, never merged):
  - 48855474639 on `9b284575e`: failed only at "Render-performance baselines", landing raw JS 1,875,006 against the budget 1,870,557.
  - 48869713067 on `232a058dd`: cancelled, superseded.
  - 48877427982 on `4c1a7b64a`: failed in "Unit tests". `playerCopyContract.test.ts` took 5,006 ms against 5,000 ms after lane 4's Functions scan. Lane 4 round 2 (`a371ad74d`) fixed it.
  - 48882050022 on `45e88f553`: failed only at "Render-performance baselines", 1,875,678.
  - 48912165288 on `4c17ab58b`: cancelled, superseded.
  - 48913608201 on `d10f74568`: attempt 1 failed at "Branch cleanup safeguards" test 14, a timing flake (its `commandTimeoutMs` of 150 also bounds the recovery restore). Attempt 2 failed only at "Render-performance baselines", 1,876,438.
  - 48952700407 on `04708e85d`: failed only at "Render-performance baselines", 1,876,438.
  - 48963223918 on `fe5d5a6d0`: failed only at "Render-performance baselines" (finished 11:19Z), landing raw JS 1,876,438 and gzip 512,910 against 1,870,557 and 511,978; the exact-SHA render and browser gates were skipped after it. These are the figures the v33 baseline (`038b98ad1`) calibrates on.
  - So every completed verify run since `9b284575e` failed only at the landing raw budget, with two exceptions: 48877427982 failed in unit tests (fixed by `a371ad74d`), and attempt 1 of 48913608201 hit a branch-cleanup timing flake. This release recalibrates the budget.

### Release review focus

These are the inputs for the Opus max release security review over `origin/main..<release head>`. Pointers are to `fe5d5a6d0`. The release commits after it change only `package.json`, the root lockfile, `src/changelog.ts`, the render baseline and the record.

**Lane 3 (#596): the replacement role and the held-range causes**
- `assignReplacementRole` (`functions/src/index.ts:14309`):
  - `requireReplacementCandidate` (`:14245`) runs first in the step (`:14383`) and in the stale-revision path (`:14369`). It reads the target's escape record (lane 4 N2: that refusal comes before the kicked one);
  - the kicked-first refusal: a target whose pointer names a seat they don't hold, and whose record is kicked, is refused with `replacement-target-kicked` (`:14419-14421`);
  - the stale-pointer clearing: `stalePointerCleared` is true only when the target is not `isActiveSessionMember` (`:14423`). A connected target is still refused with `station-pointer-stale` (`:14424-14426`);
  - the player write clears `seatId` (`:14519-14525`). The seat is written only when the target holds it, as in 0.6.2 (`:14527`), so a cleared stale pointer writes no seat. The receipt records `stalePointerCleared` (`:14539`).
- The held-range causes: `wolfRangeSupportHoldNote` (`:29782`) and the support collectors' `hold` (`:29839`, `:29977-29988`, `:30028`, `:30295`); `wolfAttackDecisionSummary` (`:30579`) sets the AEGIS and escape-record notes (`:30809-30854`). The reasons are listed at `:30559-30571`.
- Client: `wolfRangeHold` (`src/lib/firestore.ts:2072`) and the section titles in `src/components/GmWolfDecisionSummary.tsx:48-54`. The notes travel only in the GM-only state document.
- No client writes added: `firestore.rules` and `firestore.indexes.json` are byte-identical to 0.6.2.
- Carried: X1–X5, the kicked-record gaps, the N2 unsupported fallback, the locked-dice copy.

**Lane 4 (#691, #681): refusal reasons, the fuel seed and the copy guard**
- The reason union is `functions/src/commandErrors.ts:26-34`. Every new reason is attached to a refusal that already existed, inside a step, after `runCommandReceipt` admission:
  - `shuttleRuleRejected` (`index.ts:4451`) keeps a `ShuttleUseRefusal` (`functions/src/shuttleFuel.ts:47`) reason;
  - `repairConsolesFromAlly` (`allyRepairCallable.ts:268`) and `applyPermissionedDismantling` (`permissionedDismantlingCallable.ts:1584`) now send kind `conflict` (lane 4 N1);
  - `playerEscapeState` (`index.ts:4460`) attaches `escape-record-unreadable`; `requireCrewEscapeRecordsReadable` (`:8122`) attaches `escape-record-blocks-loss`. It is reached through `requireShipDestructionReady` (`:8111`) from `runMaintenance`'s riot and begin pre-check (`:50510-50517`, after the preflight replay at `:50493`) and from `adjudicateFailedJump` (`:24931`), and directly from `attemptNebulaJump` (`:24532`), before any die.
- What each reason exposes: each restates a fact the server message already gave the same caller. Player lines name no player or ship. The GM line names the target, whom the facilitator already sees.
- The Macaw panel reads only the member-projected ledger and fuel record (`functions/src/memberSession.ts`, unchanged in 0.6.3; `macawAllowanceRefusal` at `src/components/PermissionedDismantlingPanel.tsx:156`).
- The seeds:
  - `cycleOneShuttleFuelled` (`shuttleFuel.ts:24`), in `startGame` (`index.ts:7821`) inside the authorized start transaction;
  - `singlePlayerDemoShuttleControl` (`functions/src/singlePlayerDemoPolicy.ts:63`) and the fuel seed in `startSinglePlayerDemo` (`index.ts:25689-25698`), inside `db.runTransaction` (`:25655`), after the cycle-0 (`:25668`) and only-connected-player checks.
  - Both return nothing when a value is already stored, so neither overwrites (idempotent). An all-false record reads as a missing one in every reader the review checked.
- The copy guard: `scripts/player-copy-contract.mjs` now reads `functions/src/`. The new exclusion applies only there (`insideServerRefusalOrLog`, `:58`); `facilitatorOnlyStrings` match exact text per file (`:116`), listed in `config/player-copy-contract.json`. The real-tree test has its own 20 s limit (`src/config/playerCopyContract.test.ts:19`, `:24`).
- Round 4, client only: `lastRosterNames` (`src/routes/GmConsole.tsx:579-586`) keeps each player's last roster name by id. `commitReplacement` (`:1626`) reads the name before the call (`:1629-1630`), with "This player" for a record with no name, and uses it in the escape-record, kicked and stale-station lines (`:1654-1664`). No server, rules or callable change.
- Carried: N2–N6, R2-N2, R3-N3, R4-N2, 681-A1.

**Lane 2 (#694, #692, #666): recovery, client only**
- No file under `functions/` changed in lane 2.
- #694 reload: `recoverGmClaimInFlight` (`src/lib/sessionService.ts:3501`) hands off to the watch only when everything but the member's GM read is current (`:3529`). It adopts only a fresh server list entry that matches the claim's id, session and uid. `canConfirmDroppedGmClaim` (`:923`) is the one shared check. `logoutGmAccess` (`:3419`) names the remembered claim only when its ids are canonical (`isCanonicalId`, `:482`).
- #692 wait: `rememberConnectRateLimit` (`:216`), `clearConnectRateLimitAfterAuthority` (`:238`) and `connectWithRetryPolicy` (`:1803`). `src/App.tsx:504-537` sends one resume when the hold ends, and none for a left or closed session. The countdown is `src/components/CommunicationError.tsx:25-40`. The hold is a client wait; the server limiter is unchanged, so client timing cannot lift a server refusal.
- #666 relay retry: the kept attempt lives in tab session storage (`src/components/PdfNewsRelayPanel.tsx:56-88`), with `relayHoldFor` (`:146`) and `holdRelay` (`:171`). Duplicate posts are prevented by the server receipt: a reused id with a different fingerprint, or from another actor, is refused (`functions/src/commandReceipt.ts:781-784`). `relayPdfColonelNews` is `functions/src/index.ts:20173`.
- Carried: B1–B9, F11, Q6/Q8.

**Lane 5's `CicNotice` and `AppHeader` changes (client only)**
- `src/components/CicNotice.tsx`: the region re-measures in the next frame (`:72-77`) and scrolls to the newest notice's closing line (`:49-51`). It never moves focus.
- `src/components/AppHeader.tsx`: `publishHeaderMetrics` (`:228`) publishes `--app-header-status-offset` (`:221`). The CSS is in `src/index.css`.

**Lane 7's workflow change**
- `git diff ce77a5bc2 fe5d5a6d0 -- .github/` changes one line: `verify` `timeout-minutes` from 60 to 80, plus a comment (`.github/workflows/ci.yml:89-90`). Every step is unchanged.

**Merge resolutions**
- All 13 first-parent merges rebuild with `merge-tree`. The two lane-side hand resolutions (`5fab4dd4b`, the reason union; `7da22714d`, the assumptions log) are described above.

**Deploy order and rollback**
- The selector on the release head (`deployment-targets-fb7c0849c.txt`) selects Hosting, Firestore and 244 Functions, with no deletions. Firestore is selected only because `config/player-copy-contract.json` is a file the selector does not know. `firestore.rules` and `firestore.indexes.json` are byte-identical to 0.6.2.
- The order is Firestore, then 25 Functions batches of up to 10, then Hosting.
- **Lane 4 N1 deploy window:** between the Functions and Hosting deploys, a 0.6.2 tab shows "Another command won this update…" for the Ally fuel refusal and the Macaw dismantling-apply refusals until it reloads. The Deploy workflow runs both in one run, so the window is that run's Functions-to-Hosting interval.
- **Rollback to 0.6.2:**
  - Lane 3: rolling Functions back restores the old stale-pointer refusal and the old summary. A claim the new code already ended stays ended; the record is the one the old path leaves, and old code reads it. The receipt's extra field has no readers. The round-1 exception, a role stranded on a kicked record, cannot arise, because round 2 refuses a kicked target first.
  - Lane 4: sessions started under 0.6.3 keep the all-false fuel record, which 0.6.2 reads as missing, so it is harmless. The demo's shuttle control has the shape an ordinary start writes. A 0.6.3 client on 0.6.2 Functions gets no reasons and shows the general lines.
  - Lane 2: a kept relay attempt is ignored by 0.6.2, so a reload after a rollback can relay the restored draft under a fresh id, as 0.6.2 did.

**Private source**
- `lane:evidence` against the release head: the private-source run check result is filled in by the coordinator.

## Deploy and rollback

**Targets.** `node scripts/deployment-targets.mjs --before ce77a5bc2… --verification-before ce77a5bc2… --after <head> --current-main-tip <head> --manual false`, with full SHAs, on `fb7c0849c` and again on `8b085d969` (output in `validation-logs/deployment-targets-fb7c0849c.txt` and `-8b085d969.txt`). The two runs give the same targets, Functions and unknown file; the later one also lists the P637 baseline among the ignored files. The record commit adds only documentation:

- `targets=hosting,firestore,functions`;
- **244 Functions**, every one with a "reaches" reason. Every one of the 244 lists "reaches functions/src/commandErrors.ts", the shared refusal module that lane 4 changed, so that change alone selects all 244. `functions/src/actionAdmission.ts` and `actor.ts` did not change (`git diff --stat origin/main..HEAD -- functions/src`). The other changed modules, such as `index.ts`, `shuttleFuel.ts` and `macawRepair.ts`, only add reasons to Functions it already selects;
- `delete_functions` empty, `baseline_ancestry=true`, `verification_baseline_ancestry=true`;
- `unknown_files=["config/player-copy-contract.json"]`.

**Firestore is selected only because the selector does not know `config/player-copy-contract.json`.** That file is the copy guard's test-time configuration (lane 4's #681 Functions scan); no deployed surface reads it. An unknown file makes the selector choose every target. `firestore.rules` and `firestore.indexes.json` are byte-identical to 0.6.2 (`git diff ce77a5bc2..<head> -- firestore.rules firestore.indexes.json firebase.json` is empty), so the Firestore step re-publishes the same rules and indexes. Teaching the selector this file is a next-batch note under #530.

**Exports.** `functions/src/index.ts` has the same 235 `export const` names on both sides, and no `export { … }` line was added or removed; the only new name in the file is the import `singlePlayerDemoShuttleControl`. No Function is created or deleted.

**Order.** `scripts/deploy-firebase-surfaces.mjs` runs Firestore first (rules and indexes in one batch, unchanged here), then the 244 Functions in 25 batches of up to 10, then Hosting, all in one Deploy run. Deploy between games.

**Deploy window (lane 4 review N1).** Between the Functions and Hosting deploys, a tab still on 0.6.2 shows "Another command won this update…" for the Ally fuel refusal and the Macaw dismantling-apply refusals, because its client has no line for the new reasons, until it reloads. The gap is that Deploy run's Functions-to-Hosting interval. In 0.6.2's run (48783541265 attempt 2), batch 1 began at 13:29:46Z, the last Functions batch finished at 13:55:25Z, Hosting began at once and released at 13:55:32Z; so a refused callable that updated in an early batch is in the window for up to about 26 minutes, and 0.6.3 has 25 Functions batches against 0.6.2's 20. A 0.6.2 GM tab ignores each new range-hold reason and role and keeps the attack and its summary (596-A13).

**Rollback to 0.6.2** (`ce77a5bc2`, PR #695, Deploy run 48783541265 attempt 2), per each risk review's rollback section:

- **Lane 3 (#596):** rolling Functions back restores the old stale-pointer refusal and the old summary. A claim the new code already ended stays ended; the record is the one the old path leaves, and the old code reads it. The receipt's extra field has no readers. The round-1 exception, a role stranded on a kicked record, cannot arise, because round 2 refuses a kicked target first.
- **Lane 4 (#691, #681):** sessions started under 0.6.3 keep the start-time all-false fuel record, which 0.6.2 reads as missing, so it is harmless. The demo's shuttle control has the shape an ordinary start writes. A 0.6.3 client on 0.6.2 Functions gets no reasons and shows the general lines.
- **Lane 2 (#694, #692, #666, #672):** client only. A kept relay attempt is ignored by 0.6.2, so a reload after a rollback can relay the restored draft under a fresh id, as 0.6.2 did.
- **Lanes 1, 5, 7 and 8:** tooling, CSS and tests, and the CI time limit; nothing stored.
- Rollback deletes nothing and needs no Firestore change.

**How a rollback runs.**

- **Re-running Deploy run 48783541265 does not work.** The deploy job runs only for the current `main` tip (`.github/workflows/deploy.yml:251`, `current_tip`), and its "Confirm commit remains current main tip" step refuses a stale commit (`deploy.yml:331-333`, "Refusing stale deployment").
- **A rollback is one of two things:**
  - a revert of the 0.6.3 product changes merged to `main`, which deploys as an ordinary push;
  - the owner's manual dispatch of Deploy on that revert's tip, a full deployment with `--delete-functions-missing-from-source` (`deploy.yml:363`).
- **Either way it redeploys Hosting and all 244 Functions,** because the revert changes `functions/src/commandErrors.ts` again. It also re-publishes Firestore, because the revert changes the unknown `config/player-copy-contract.json`.
- **It deletes nothing.** 0.6.3 adds no Function, so no deployed Function is missing from the reverted source, and only those are deleted (`scripts/deploy-firebase-surfaces.mjs:101-108`).
- **Keep lane 7's CI change.** Revert the product changes and keep the `.github/workflows/ci.yml` timeout line. A revert that touches `.github/workflows/` needs the owner to merge it.

**The workflow change.** This release changes `.github/workflows/ci.yml`: verify `timeout-minutes` 60 → 80 (lane 7, `verify-budget-0603`, `d17a8a38d`; NOT A WEAKENING WITH NOTES), with every step unchanged. The repository's landing rule says the owner merges a PR that changes `.github/workflows/`, or says yes in chat for an agent to.

## Tests added, changed, skipped or deleted, and why

Test-first chronology is per lane. A red commit was observed failing before its fix. Commits labelled pins are characterization or review-added checks that pass at their head; they are not described as test-first. Base-versus-fixed evidence (a test or render run against base code, a planted mutant or a reverted fix) is named as such and is not described as test-first either. Where a lane corrected its own new test, that is named.

The lanes are listed in the order they first merged. Lane numbers follow the handbacks: lane 1 is 686-530-checks, lane 2 is 694-692-666-recovery, lane 3 is 596-claims, lane 4 is 691-681-refusals, lane 5 is 617-typography, lane 7 is verify-budget and lane 8 is dradis-wait.

### 617-typography-0603, lane 5 (#617, #672, #692)

**Round 1**
- Red, then fix:
  - `197aa73e3` → `976ab118e` (#672). Both read-failure cases failed: the captain's and the facilitator's amnesty panels showed "no offer" beside the reconnect alert. Its success-path case passes before and after, by design (it stops an over-fix).
  - `db5790a3e` (15 new gate checks, each in both engines) → `584fa37ba`, `825432444`, `b4733140e`, `d31cc8312`, `1e5502558`, `bc4ea5cf0`, `59813ad19`, `aa71444d5`, `f364c28b4`, `320546036`, `e7e9e3036`, then `e44feba5a`, `1a8d32e76`, `a1d3a235d` and `ed34fe529` after the green1 and green2 runs. It showed: shuttle selects cut at 200% text; corner notices under 14 px, the #692 wait line outside its capped region and the region not a named Tab stop; #681 ids split mid-segment; the commander lines over their field cap; no WebKit focus ring after Tab on a pointer-opened Fleet DRADIS (Chromium passed, as the handback predicted); compact DRADIS names split mid-word; settle fields under 0.875rem; the confetti caption at 2.78:1 and under 12 px; the hold small line at 8 px; targets under 44 px; the population alert's Dismiss off screen.
- Test-only: `f20a705e8` (each contrast check logs its lowest ratio; the blue-text probe reads every blue part) and `86f24c011` (renders the uncertain group action notice; renames contrast variables to `reading` for the #686 guard).
- Own-test correction: `e8fa510ba` lowers the lane's own new hold-line floor from 0.65rem to 0.6rem, and records the uncertain notice's contrast instead of asserting it.
- Chronology note from the review: the red logs ran on a working tree slightly different from the committed `db5790a3e` (a contact-contrast test later removed, and the pre-fix confetti measurement). The reviewer's base run confirms the committed version.

**Round 2**
- Red `d922fb586` (0 of 5 names shown at 1024x768 and 1180x820, both engines) → `71989e6d4`, then `32074713a` (15rem).
- Red `92920aa62` (adds `src/components/CicNotice.test.tsx`; "expected true to be false", the removed notice stayed observed) → `c5594d991`.
- Red `6cb9e3fc9` (the unfocused scrolling region took pointer events, both engines) → `a190bf738`.
- Review-added: `bfa8bf44b`. N1: the uncertain notice's 4.5:1 assertion returns under node:test's `todo` option. N9: Wolf receipt values must be at least 14 px; this passes at its head (19.82 px), and the reviewer's 13 px mutant fails it.
- Own-test correction: `884e3bfdb` drops the lane's own round-2 requirement that every name shows at 1024x768 (it does not fit there; the reviewer's round-1 claim was wrong) and asserts fit instead.

**Round 3**
- Red `719bf8161` (F8 at 844x390, 932x430, 1024x600 and 1366x650; at `d17a8a38d` the notice covered Next action and Failure state, and in Chromium the Authority value) → `f92b72f58`, `77874d237`.
- `0bd59b4c6` narrows that new check to the live notice (see below).

**Round 4**
- Red `37558758d` (R3-1, R3-2): restores the not-live case, and where the region scrolls runs the Tab-stop, keyboard and pointer assertions, requiring at least one scrolling case per engine. Red at `b10076546`: the notice covered Next action and Failure state, and "no case scrolls the notice region".
- Red `24b727e5e` (R3-3: "ACTIV / E", "FA / CILITATOR" and others at 200% text) → `9e1c059a8`, `810f36e0a`, `2aeeee5b8`.

**Round 5**
- Red `9c569544b` (667x375, 740x360, 800x360: the wait line outside the region at rest; the notice over Failure state and, at r32, Cycle, Phase and Location) and red `a379f1b96` (CicNotice scrollTop 0 where 76 was expected; AppHeader `''` where `'298px'` was expected) → `38d45c4f0`.

**Existing-test changes**
- `f20a705e8` (`scripts/console-large-text.browser.test.mjs`, −5 of main's lines): the blue-text probe takes one probe per element and reads each blue part. Round 1 review: neutral or stronger; main's "last part wins" quirk would have crashed, not skipped.
- `db5790a3e` (−3 of main's lines): `measureContrast` joins the import, and `LIVE_STATE_HELPERS` gains an optional `feed.extra`. Round 1 review: additive, a no-op when absent.
- `86f24c011`: the rename touches only this lane's lines. Round 1 review: not an evasion of the guard.
- **`0bd59b4c6`, the narrowing that `37558758d` restored.** `0bd59b4c6` limited the lane's new F8 check to the live notice, because facilitator fixtures stub `setConnection`. The round 3 re-read ruled the fixture reason real but said the narrowing "dropped the failing state rather than an unreachable one" (CHANGES REQUIRED, R3-1). `37558758d` restored the not-live loop. To make it reachable, the scene keeper writes `connection` to the store when a facilitator fixture's stub ignores it. The round 4 re-read ruled this not a weakening: the write runs only for the stubbed setter, and the member check is unchanged.
- `e8fa510ba` and `884e3bfdb` relax only checks this lane added, which never reached main (rounds 1 and 2).
- The `todo` that `bfa8bf44b` added was removed by lane 2's `ebba389ef` (below). Net against main, no `todo` was added.
- `a379f1b96` adds `vi.restoreAllMocks()` to the afterEach of the new `CicNotice.test.tsx`. Round 5: not a weakening; no assertion changed.
- `197aa73e3` (`WolfCommanderAmnestyPanels.test.tsx`) and `a379f1b96` (`AppHeader.test.tsx`) only add.

**Base-versus-fixed**
- The reviewer ran the uncertain-notice check against main's source. The readings were identical, 2.17:1 to 3.77:1 in both engines, so the failure predates the lane.
- `9c569544b` ran against `15ac89205`'s `index.css`, `AppHeader.tsx` and `CicNotice.tsx`, and failed for the stated reasons.
- With the two fix files reverted, exactly the two new `a379f1b96` unit tests fail. With `CicNotice.tsx` reverted to `ed34fe529`, `CicNotice.test.tsx` fails for the intended reason.

### 596-claims-0603, lane 3 (#596)

**Round 1**
- Red, then fix:
  - `2413a2d58` (4 failed: the summary at Long, Medium and Short Range and in the split fleet) → `4e9b5d1da`;
  - `41257c3e5` (1 failed: Long Range names the escape record; also a pin) → `d38c5f3d0`;
  - `366e47c1f` (4 failed on the stale pointer) → own correction `f9382e8f6` → `8e96510d8`;
  - `4bad5c9de`, red and pin change (3 failed) → `ec663689e`;
  - `bddcdb14d`, red and pin change (12 failed) → `bbcbd204f`;
  - `06f6e9e6c`, red and pin change (6, 8 and 8 failed in three client files) → `d76b6ffa7`.
- Pins: `3e35bb822` (RG3, RG5, RG6 and RP1) and `b53f1706a` (RC5).
- Own-test correction: `f9382e8f6`. The connected row uses `{connected: true}`, because `lastSeenAt: new Date()` broke the mocked Timestamp.
- Other: `8538670e1` (the craft-name map reordered for the private-source check), docs `d0c2b03b1`, render `6f04a4c45`, and `c1e415c52` (a trailing blank line).

**Round 2**
- Red, then fix:
  - `de4fe3681` (2 callable rows and 1 panel row; B1) → `409c09a38`;
  - `239910bd7` and `1c20001ba` (4 and 2 failed; N2 and N1) → `b998f2896`, `f5b5bc3c8`;
  - `63186df5f`, red and pin change, and red `b7918b517` (3 failed; N6) → `d7f4916d8`.
- Pin change `98dbc5214`, in its own commit before the fix.
- Review-added rows: `854a8195b` (N5, kills RC-L), `190561423` (N3, kills M-LR), `5e73ddcbd` (N4, kills RH2). Pin for the lane's own survivor: `ad42860e1` (N2-B).
- Own-test correction: `0f8431cde` calls the lane's own fixture through an alias, because lint read it as a hook call.
- Render `8696cb031`. Docs `3c4532ae8`.

**N7.** `30aadd806` adds the P4n and P4x rows the round 2 re-read asked for (they kill M-OA and M-OA4). Test-only, and only adds.

**Round 3.** `71690ad0a` changes the attack-stalls render's `sharedHeldNamesHolders` check. Base-versus-fixed: on `45e88f553` the render returned missed-checks (that check only); at `71690ad0a` it passed, 84 views in both engines. It is not test-first: it corrects an existing expectation to shipped copy.

**Existing-test changes**
- `4bad5c9de` (`src/routes/GmConsole.test.tsx`, −18 of main's lines): the `OFFLINE_REMEDY` rows move to the 596-A14 copy. Two negative pins replace the old ones, and "The range then reads one holder." is now asserted present. Round 1 review §5: keeps its strength.
- `bddcdb14d` (`functions/src/wolfAttackRangeCallable.test.ts`, −5): three rows that held on two Gorgoneion Captains as "names nothing" now expect the Captains named.
  - Round 1 review: the Engineers and Recycler rows keep their strength. The Long Range Maliades row was weakened (N3).
  - Repair: the new row `190561423` kills M-LR. As the review asked, the old row was not edited, so that row stays weaker than before and the new row carries what it pinned.
- `06f6e9e6c` (`src/lib/firestore.test.ts`, −3): the 0.6.2 row "reads no range hold for a shared Gorgoneion Captain role" becomes a positive row, because item 3 reverses that limit. The negative table gains malformed variants. Round 1 review §5.
- `3e35bb822` and `854a8195b`: the mocked `Timestamp` becomes a class, with `now()` unchanged. Review: a strengthening, since a lease can now be stored.
- `366e47c1f`: an import line.
- `98dbc5214` and `63186df5f` change rows this lane added in round 1. Round 2 re-read: neither loosens its pin.
- **The attack-stalls exact match (round 3, `71690ad0a`)**, in `scripts/prompt-596-attack-stalls-render.mjs` (on main since 0.6.2, −13):
  - substring checks become strict equality on the whole shipped section;
  - the dropped negative assertion on "The range then reads one holder." follows the 596-A14 copy change that the round 1 review approved.
  - Coordinator not-a-weakening read (gap map, about 02:00Z): strictly stronger.
- **`noControlsInSections` in the GM range-section render** (`6f04a4c45`, `8696cb031`, `scripts/prompt-596-gm-range-section-render.mjs`): the check now leaves out the two new views, `gm-replacement-refusal` and `gm-replacement-kicked`, which sweep the replacement panel and its controls. No lane review ruled on it; the release agent raised it, and the coordinator ruled it NOT A WEAKENING (`dow-notes/release-0603/coordinator-naw-release-items-0603.md`, item 1). Every view main had must still hold no controls, and each new view has its own exact text check (`replacementRefusalText`, `replacementKickedText`).

### 694-692-666-recovery-0603, lane 2 (#694, #692, #666, #672)

**Round 1**
- Red, then fix:
  - `2751911dc` (2 failed: the line stayed at the first wait), then pin change `e318863db` → `ceaf9c85f`;
  - `74275fbe1` (`resumesBy40: 1` where 2 was expected) → `5ec409079`;
  - `d5fece623` ("This console" twice) → `4b4d1c5a4`;
  - `2032785be` (`'rate-limited'` replaced `'station-selection-required'`) → `d92e0e040`;
  - `f25b81f9a` (`reconnectLine: true` on closed history) → `0908c633f`;
  - `d8b4884a1` (the accepted resume read `['failed']`), own correction `f2320e807` → `57689fccf`;
  - `824e84354` (the logout sent `sessionId: null`) → `ff282c5db`;
  - `25ad9b67f` (pointer `undefined`), pin change `41289829c` → `1ecae6f0f`, then pin `6f4c5128d`;
  - `2be8b6c9f` ("Note sent." not found) → `a749da16f`;
  - `cff3bc995` (server-answered line not found) → `6941ae10e`;
  - `d736a90d6` (the notice did not follow Send note), own correction `cc55d2673` (still red at line 623) → `8cfd701ec`;
  - `0bc0be116` (8 failed), own correction `39576bec2` (still red) → `8704d4607`;
  - `8a229aded` (no scroll call) → `7b4baab42`.
- `d00dcebb6` (N6, test-only), with the seam `d4a5d6b6d`. Base-versus-fixed: a planted mid-wait abort failed 3 cases without the reset and 1 with it.
- Pins, green at their heads (most kill named mutants): `e8bdeebd9` (R4-a; fails in about a second against the planted bypass), `5e7ac93c1` (R2-e), `5b58d4700`, `030458a09`, `20c64ad67`, `6f4c5128d` (WAIT-NO-ACCESS) and `43e3470d7` (REVEAL-ANY).
- Renders: #692 `f54533274`, `829f565b8`, `9b7c4f6c4`, `e6a5a2941`, `e55ad2ae7`, `b5c93baa1` and `fcc2ddacc`. The #666 render is new (`b66d80a82` and nine later commits).

**Round 2**
- Red, then fix:
  - `8237a5446` ("about 1 seconds"), own corrections `0e9f4c47f` and `c6ce534fa` → `434d013fb`;
  - `556b9251c` (six sign-outs rejected with `invalid-argument`), own correction `33a83350a` → `3c81f6686`;
  - `b606e49d3` (logout sent nulls, not the queued claim) → `b82e36121`;
  - `dabafd693` (`role="alert"` stayed) → `fafee4a4e`;
  - `ebba389ef` (`not ok` in both engines, 2.17:1 to 3.77:1) → `460a44fbb`.
- Pin change `4586b398e`. Renders `69342d18a` and `d9a5c11a9`. Docs `0324ee947`.

**Own-test corrections.** `f2320e807` (`?? ''` for `toMatch`), `cc55d2673` (share setup), `39576bec2` (relay reds), `0e9f4c47f` (a lookahead), `c6ce534fa` (`Object.assign` on the registered notice) and `33a83350a` (the disposition is `'applied'`). The review accepted each (round 1 §4, round 2 R2.5).

**Existing-test changes**
- `e318863db` (`src/routes/ResumeHeartbeat.route.test.tsx`): the read window moves from t < 41 to t < 40. Round 1 §4: coverage at 40 s is kept in a stronger form.
- `2751911dc`: a red that extends a helper's return line.
- `4586b398e`: `seconds` becomes `seconds?` in two route regexes. Round 2 R2.1: on its own the regex would accept "1 seconds", so the route case is not the N6 guard; the unit case is. The M1 and M2 mutants fail only the unit case.
- `41289829c` (`src/lib/sessionService.gmClaimRecovery.test.ts`): "forgets the pointer" becomes "keeps" it, still with no adoption and no list. Round 1 §4: bounded by probes P2 to P14. The pin `6f4c5128d` keeps "forgets" for a member without GM access.
- `a40e11fca` (R4-b): the R23-b case counts only the watch's own subscription. Round 1 §4: it cannot pass vacuously.
- `d00dcebb6` (`src/lib/sessionService.test.ts`): a file-level afterEach forgets the module-level hold. Round 1 §4: isolation only.
- **Lane 2's removal of the uncertain-notice `todo` (`ebba389ef`)** drops lane 5's `todo` option and its constant from `scripts/console-large-text.browser.test.mjs`, so the 4.5:1 assertion counts again. It was red (`# todo 0`, 2.17:1 to 3.77:1) until `460a44fbb` gave the workspace a ground (16.1:1). Round 2 R2.4 accepted it. The lines it removes are lane 5's, not main's.
- **The #692 render** (`scripts/prompt-692-render-ratelimit-wait.mjs`, on main since 0.6.2; +207/−46):
  - `f54533274` rewrites it per member and engine. Main's font, `ui-monospace`, 4.5:1 and resume-limit checks are all still present at the candidate, and views at 200% text now need 23 px.
  - The round 1 §4 render ruling ("No check was softened in a way that hid evidence") names `829f565b8`, `9b7c4f6c4` (stronger), `e6a5a2941`, `fcc2ddacc`, `b5c93baa1` and `e55ad2ae7`. It does not name `f54533274` itself.
  - The release agent raised `f54533274`, and the coordinator ruled it NOT A WEAKENING WITH NOTES (`dow-notes/release-0603/coordinator-naw-release-items-0603.md`, item 2). Every check main had still holds for main's three views in both motion modes. Three are stricter: a notice that clears more than 1 s before the next resume is a problem; views the wait did not reach are listed in `layoutNotReached`; and the countdown must last until the retry time. The new 200% text view is record-only. One narrow race relaxation: a contrast measure that throws after the notice has gone is listed, not crashed; on main the same race crashed the render. Notes N-a and N-b are carried under #692.
  - In round 2, `69342d18a` (R2.1) and `d9a5c11a9` (R2.5: the reload-noise filter is narrow, counted and kept) were accepted.

### verify-budget-0603, lane 7 (CI, #530)

- **Correction to the brief's "workflow-only, no tests changed".** The lane also raised a contract test:
  - red `304d3ec6f`: `src/releasePipeline.test.ts` now requires verify's `timeout-minutes` to be at least 80, not 60. It failed with "expected 60 to be greater than or equal to 80" → `fc9e8d6ff` (`.github/workflows/ci.yml`, 60 → 80);
  - `008470181` re-records `SUPPORTED_CI_FINGERPRINT` in `scripts/local-ci-handoff.mjs`. That is tooling, not a test.
- **Review.** `naw-review-verify-budget-0603.md` ruled it NOT A WEAKENING WITH NOTES: the floor rose, and the fingerprint is the only changed line in the handoff script.
- No other test changed.

### dradis-wait-0603, lane 8 (#530)

- **Red, then fix.** Red `d1f4a9eb1` → `57d2de997`. The red failed both tests: "the facilitator's session was created 9095 min before DRADIS opened".
- **The GM DRADIS fixture and helper** (`scripts/console-large-text.browser.test.mjs`, −3 of main's lines):
  - `d1f4a9eb1` adds `gmFleetDradisAmbientProblem`, a pre-check in `openGmFleetDradis` that no ambient return is up or due within 10 minutes.
  - `57d2de997` turns `GM_DRADIS_SCENE.fixture` into a getter (`GM_DRADIS_FIXTURE`) whose `createdAt` is one minute before each read. A wait timeout now names what the plot showed.
  - The exact-4 wait and its 20 s timeout are unchanged, and a lost chart still fails.
  - `naw-review-dradis-wait-0603.md`: NOT A WEAKENING WITH NOTES. The reviewer confirmed the diagnosis independently from CI timings.
- **Base-versus-fixed.**
  - 10 runs each of tests 265 and 263: 0.6.2 `ce77a5bc2` passed 17 of 20 (all 3 failures inside one ambient window), and `d17a8a38d` passed 20 of 20 (no run hit a window).
  - After the fix: 20 of 20 with a 4x CPU throttle, and 2 of 2 WebKit twins.

### 691-681-refusals-0603, lane 4 (#691, #681, #660 item 9, #666 N11)

**Round 1**
- Red, then fix:
  - `f7d8810b7` (4 generic lines) → `dc180e103`;
  - `fbfa543aa` (Ally 1, Maliades 1, dismantling 4) → `a84f1fa22`;
  - `6272bf56d` (5 failed on `toBeDisabled`) → `9b3b086fb`;
  - `a44aee29c`, red pin change (3 failed on text) → `146ba0573`;
  - `05be09297` (4 + 3 failed: helpers not exported) → `7cc7f0c22`;
  - `50be0fd4d` (the planted ticker line, summary and notice were not caught) → `79d133743`;
  - `ee9f1da5d` (9 failed: no reason) → `676ef0e3b`;
  - `40d84eac4` (2 failed: no reason) → `0c1883ba6`;
  - `aefc2c320` (3 failed: fields absent) → `d7be9eedd`;
  - `562ec0eb4`, red pin change (2 failed on text) → `0e9721a52`;
  - `0a3f8edef` (1 failed: the general line) → `2e7972589`;
  - `3db5756d3`, red pin change (45 failed on text only) → `f0be60b41`.
- Pins, green at their heads: `6dad0c5ec` (kills the actor kick-ignore mutant), `c4e22fde0` (#666 N11: F-TAXI-NAV-OFF and cadence-off), `6f72df3f5` (pinned ahead of the relocation refactor), `2f972ad9c` (base-versus-fixed: the 0.6.2 client parser keeps every seed entry) and `7ea3fe791` (kills M8b).
- Render: `scripts/prompt-691-render-refusals.mjs` is new (nine test-only iterations).

**Round 2.** **The playerCopyContract.test.ts per-test limit (`a371ad74d`, merged as `45e88f553`; the bounded 20 s copy-contract test limit).**
- **Cause.** CI run 48877427982 on `4c1a7b64a` timed out `src/config/playerCopyContract.test.ts:14` at 5006 ms against the 5 s default. The lane's `functions/src` scan more than doubled what the test reads.
- **Change.** Only the real-tree `it` gets `REAL_TREE_SCAN_TIMEOUT_MS = 20_000`. The global `testTimeout` is unchanged, and so are the assertion, the scanner and its configuration.
- **Not test-first.** The commit changes no behaviour. The CI failure is the red, and the reviewer's P4 reproduced it locally.
- **Checks.**
  - With the constant at 100 ms, the test timed out.
  - A planted Functions line still fails the real-tree test.
- **Review.** The round 2 re-read ruled it APPROVED WITH NOTES, not a weakening. The unit project keeps the 5 s default, and 20 s gives about 4x headroom over the slowest CI scan. This test is CI's only enforcement of the copy contract, so keeping it matters.

**Rounds 3 and 4** change the lane's own new render script and add GM console rows:
- red `8fc6d13e6` (adds `scripts/prompt-691-render-refusals.test.mjs`; evidence paths call a shadowing local `join`) → `ee8ecddd3`;
- `740d59121` (diagnostics only), `ba782d1cf` (click once still) and `34c95519b` (a 30 s view-return wait). The round 3 re-read ruled `34c95519b` a bounded, recorded loosening of this lane's own new script;
- `5b83e88f9` (refactor) and red `1a9510a05` ("demo-blacksmith came back") → `f1b54e125`, which limits the wait to the GM view;
- reds `d31fe0113`, `008424b32` and `cbd1bd37b` ("Player's…" where "Ari's…" or "This player's…" was expected) → `20f7fa00a`. These only add rows to `src/routes/GmConsole.test.tsx`.
- The round 4 re-read approved the result (APPROVED).
- Not in CI: `prompt-691-render-refusals.test.mjs` runs in no npm script and no CI step (R3-N3, next batch).

**Existing-test changes** (round 1 review §7: no `.skip`, `.only` or `.todo` added, no assertion deleted, each change in a test-only commit)
- `3db5756d3`: 35 phase-refusal pins in 18 Functions suites and `scripts/test-pc10-1-fieldwork-reload-reconnect.emulator.mjs` move to sentence case. `a44aee29c`: the Voyage 33 grammar pin. Both are test-first pin changes, which the review checked by comparison as case-only.
- `6dad0c5ec` (`scoutTaxiCommunicationCallable.test.ts`): the courier `kicked` row sets a real kick record, and a new `disconnected` row keeps the old path. Review: a strengthening.
- `fbfa543aa`, `ee9f1da5d` and `6f72df3f5`: the `HttpsError` mocks gain `details`; `fbfa543aa` also widens one import line.
- `aefc2c320` (`singlePlayerDemoCallable.test.ts`): the demo mock overrides and an import line.
- `562ec0eb4` rewords pins this lane created in `f7d8810b7`.
- `79d133743` (`scripts/player-copy-contract.mjs`, −7): the guard now reads `functions/src`. Review §6: not weakened for `src/`, and reading Functions source strengthens it.

### 686-530-checks-0603, lane 1 (#686, #530, #625)

**Round 1**
- Red, then fix (each red's failure is in the lane's `E/red-*.txt`):
  - `097b22792` (P1 and P13 not refused) → `7a8694def`;
  - `e9ed9ec59` (inset glow and backdrop-filter read from layers) → `20edb6dc5`;
  - `1099dc710` (S2 and S4 not refused), own correction `7ca61023e` → `067e82f8e`;
  - `1775b7503` (P2 nested button read 21; P3 refused; textless with no reason accepted), with `733ba67cf` → `b264815c4`, `b71e21248`;
  - `9e694fb1f` (the guard found none of 18 planted bypasses), with `9e9c1c926` and `3d15a42d1` → `a6d5a81bc`;
  - `9f5cb9280` (`deleteSessionTree` not a function) → `89ec6a4af`, `9cf659b5a`;
  - `fbb46e4be` (the dice-miss predicate not in the dice preconditions) → `147428237`, then the move `1e84cad47`;
  - `323913598` (a missing nested script and `--requires` file ran, exit 0 not 127) → `678be99d5`;
  - `e4d63cd45` (SIGHUP not forwarded) → `e7d6cec8b`;
  - `045bf5950` (dice-retry folders left in TMPDIR), own correction `151668acc` → `1c6393b71`;
  - `3ca6e2375` (the caller hung past 30 s), own correction `64a906989` → `761bc8d70`;
  - `af23c675c` (an interstitial at opacity 0 refused as covering), own correction `6a5a31258` → `47e944abd`;
  - `404a2f751` (no `paintedAbove` export) → `530083850`;
  - `06a750e88` (lines under a pinned bar refused) → `24f5e1fbd`;
  - `69cb3ca14` (a pinned bar's own colour refused as ground paint) → `916065dcf`;
  - `463fdef9a`, red and pin change (a ground from the text colour refused instead of read), own corrections `7f8488a92` and `12fa28d3c` → `5ef0af1e4`;
  - `e4c1910a9` (the snapshot misaligned every node), own corrections `c9915d257` and `8a5b4c6c3` → `7e923cd98`, `925345192`;
  - `290e34ba8` (moved text read 1, not 4.69), own correction `6a2489876` → `db41b94f5`;
  - `0e15d4e77` (re-rendered text refused), own correction `efad2c4d5` → `8af776d3d`;
  - `cb437b9a0` (refused after 16 s) → `733e1c59d`;
  - `3cebfd732` (a late move refused at once) → `4bfca15dc`;
  - `e3ef10b56` (a line edge under a bar read 1, not 21) → `0bb62cc57`;
  - `b5b76fd99` and its own rework `17de42942`, still red (a toast over the glyphs read 1.01) → `072ce6cc1`;
  - `41c67aa5c` (a resampled view with no samples handed back), own correction `8a2c0b7ab` → `cbd5eea8c`;
  - `5fa8eb29c` (Chromium 3.56; WebKit refused, naming the next paragraph) → `739deac2c`;
  - `6115b7c9d` (a ticking countdown read 1) → `3c4ca8d82`;
  - `c18b202cf` (a style rewritten mid-read read 1) → `64ae1d97d`;
  - `fcd6b76ef` (read 1.05) → `00e24097e`;
  - `bbf80fe91` (read 3.56) → `a5262d200`;
  - `9cfca3e83` (scrollTop left at 210, expected 0) → `7874a03d6`, then `67f86fcd6` (WebKit).
- `7fb3c7436` (Blacksmith render, one hold per view): its red evidence is run 18's log (16.5 s held across three views), not a red commit. The script change and its proof are one commit.

**Round 2** (review B1 and N1)
- Red `488381fea` (alternating ground: "Missing expected rejection" in both engines) → `f79ef7b5b`, the agreement rule.
- Red `d5eabcbbe` (4 "not ok": readings not named) → `8608fd3d9`.
- `1a367e664` corrects the lane's own new round-2 tests: it splits strings and swaps two regexes for exact strings, so the guard passes. It was re-verified red on the `67f86fcd6` and `f79ef7b5b` modules. Round 2 re-read: equivalent, since exact strings are stricter.

**Own-test corrections.** `7ca61023e` (the settling-transition case added in `1099dc710` expects the settled 5.5:1 its worked figures give, not the miscalculated 4.7:1), `3d15a42d1`, `6a5a31258`, `7f8488a92`, `12fa28d3c`, `c9915d257`, `8a5b4c6c3`, `6a2489876`, `efad2c4d5`, `17de42942`, `8a2c0b7ab`, `151668acc`, `64a906989` and `1a367e664`. Each changes only tests this lane added, before their fix, and gives its reason in its message.

**Lane 1's render migrations**
- Lane 1 edited only one render, the Blacksmith render (`scripts/prompt-620-render-blacksmith.mjs`, on main; +137/−62): `29af3e97a`, `149006ef0`, `453f4a4a5`, `e0c106d2a` and `7fb3c7436`.
  - It moved to the module's in-page cover API (`paintedAbove`, `renderContrastAbove`). It reads each element only where nothing painted lies over it, waits out the cycle transmission, and waits until some on-screen text is clear. It names an element that left the panel, and gives each waiting view its own session, stale repair and member-read hold.
  - NAW N8: not a weakening; each view gets its own hold and proof, and nothing read is shortened. NAW N3: a covered element is read on its own or named in `problems`, with no silent skip.
  - `minFontPx` is recorded and not asserted in the recovery views, as on main. The layout leg's `fontSize < 14` check is kept.
  - NAW N7: the render still exits 0 after a lost teardown, as on main (follow-up).
- The other renders that import the module (the six #596 renders, #681, #692, #666 and #691) took the new module without edits from lane 1. The R1 and F2 script changes stayed with their owners as follow-ups.
- The six PC10.3 runners (`9cf659b5a`) move main's inline teardown into the bounded `settleTeardown`. The casting session deletes its tree in passes and checks it empty. NAW N6: stricter.

**Existing-test changes** (NAW "Ruling on every existing-test change", round 1, and "Round 2 existing-test changes")
- `463fdef9a` (`scripts/render-contrast.browser.test.mjs`): the 0.6.2 B1 test "ground painted from the text colour" expected a refusal and now expects a reading of 2.8 to 3. Ruling: equivalent for players and more exact, because the low ground still fails, now at its true 2.9. S2 to S8 in the same commit are this lane's own.
- `733ba67cf` (`src/renderContrast.test.ts`): the textless cases gain `textlessReason`. Equivalent; a new test that a reasonless textless view throws is stricter.
- `9e9c1c926` (`src/renderContrastGuard.test.ts`): the two clean controls read through `contrastRatio`, since `textContrast` is now a finding. Equivalent; the expected findings are unchanged.
- `a6d5a81bc` (the guard itself, inside `src/renderContrastGuard.test.ts`): `COLOUR_READ` and the finders widen. NAW N5: no weaker; every earlier pattern is kept.
- `404a2f751`: an import line widens in the red.
- `1e84cad47` (`scripts/native-runner-checks.test.mjs`, −20): the dice-miss test moves word for word to `scripts/runner-dice-preconditions.test.mjs`, plus one new assertion. Equivalent plus stricter.
- `1c6393b71` (`scripts/dice-precondition-retry.test.mjs`): import lines, plus a wrapped `mkdtemp` and clean-up. Stricter.
- `9cf659b5a` (the six PC10.3 runners): stricter (N6).
- The Blacksmith render: above.
- Tooling, not tests: `scripts/heavy-run.mjs` (`678be99d5`), `scripts/native-runner-checks.mjs` and `scripts/pc10-3-casting-session.mjs` (helpers moved, `147428237` and `89ec6a4af`), `scripts/typography-vite-server.mjs` (`761bc8d70`) and `scripts/vite-cache-server.mjs` (a comment, `a8ccb2075`). The module `scripts/render-contrast.mjs` and its `.d.mts` are the test helper the NAW review read in both rounds.
- **Verdicts.**
  - Round 1: WEAKENING. B1: a low pixel reading was replaced by a second reading, whatever that reading said.
  - Round 2: NOT A WEAKENING WITH NOTES on `1a367e664`. The agreement rule restores 0.6.2's sensitivity. R2-N1, R2-N2 and R2-N4 remain as notes.

**Base-versus-fixed.**
- Lane 1's classification table ran the known failures on the integration tip `45e88f553` (and `d10f74568` for #692) with the old sampler, and again with this module.
- Its before-and-after table compares each render with 0.6.2's record.
- The NAW reviewer planted every 0.6.1 and 0.6.2 bypass against both the head and the base guard.

**Not in CI.** `scripts/render-contrast.browser.test.mjs` runs in no CI step (item 7, owner-gated, because it needs a workflow change).

### Mechanical check

These ran against `origin/main..fe5d5a6d0`. That is 363 commits: 333 lane commits and 30 merges.
- **Deleted and renamed files.** `git diff --diff-filter=D` lists no deleted file. No rename appears, and no commit in the range deletes a file.
- **Skips, todos and focused tests.** No added `.skip(`, `skip:`, `it.todo`, `.todo(`, `describe.skip` or `.only(` was found. No such line was removed from main either.
  - Inside the range, a `{todo: …}` option was added once and removed once: lane 5's `bfa8bf44b` added it, and lane 2's `ebba389ef` removed it. Net against main, nothing changed.
- **Merges.** The only merge with a combined diff in a test file is `f1eb84a36`, lane 5's merge of the integration branch. It joins lane 2's `todo` removal with lane 5's F8 check, with no new lines. The round 3 re-read checked that merge.
- **New files.** 7 test or script files are new:
  - `functions/src/shuttleFuel.test.ts`
  - `scripts/prompt-666-render-note-relay.mjs`
  - `scripts/prompt-691-render-refusals.mjs`
  - `scripts/prompt-691-render-refusals.test.mjs`
  - `scripts/prompt-691-view-return.mjs`
  - `src/components/CicNotice.test.tsx`
  - `src/components/PdfNewsRelayPanel.recovery.test.tsx`
- **Changed files.** 77 test and script files changed. 19 of them only gain lines.
- **Files that lose lines.** The 58 below lose lines. In the commits column, commits that removed main's lines come first. They are found by matching each commit's removed text against the lines the range removes from main. Commits that removed only lines this release added come after "lane-own lines".

| File | +/− vs main | Commits removing lines | Reason |
|---|---|---|---|
| `functions/src/allyRepairCallable.test.ts` | 43/1 | `fbfa543aa` | `HttpsError` mock gains `details` (lane 4 §7) |
| `functions/src/blacksmithRepairCallable.test.ts` | 30/2 | `3db5756d3`, `ee9f1da5d` | phase pin sentence case; `HttpsError` `details` |
| `functions/src/boaRecyclingCallable.test.ts` | 29/2 | `3db5756d3`, `ee9f1da5d` | the same |
| `functions/src/chacauRepairCallable.integration.test.ts` | 30/2 | `3db5756d3`, `ee9f1da5d` | the same |
| `functions/src/endeavourFieldUpgradeCallable.test.ts` | 30/2 | `3db5756d3`, `ee9f1da5d` | the same |
| `functions/src/fighterBuildCallable.test.ts` | 1/1 | `3db5756d3` | phase pin sentence case |
| `functions/src/highwallMiningCallable.test.ts` | 34/1 | `ee9f1da5d` | `HttpsError` `details` |
| `functions/src/hummingbirdHarvestCallable.test.ts` | 27/4 | `3db5756d3`, `ee9f1da5d` | phase pins; `HttpsError` `details` |
| `functions/src/jumpCallable.test.ts` | 4/4 | `3db5756d3` | phase pins sentence case |
| `functions/src/macawRepairCallable.test.ts` | 30/2 | `3db5756d3`, `ee9f1da5d` | phase pin; `HttpsError` `details` |
| `functions/src/maintenanceCallable.test.ts` | 37/4 | `3db5756d3` | phase pins sentence case |
| `functions/src/maliadesCallable.test.ts` | 35/2 | `fbfa543aa` | import; `HttpsError` `details` |
| `functions/src/nebulaJumpCallable.test.ts` | 1/1 | `3db5756d3` | phase pin sentence case |
| `functions/src/philiaRepairCallable.test.ts` | 30/2 | `3db5756d3`, `ee9f1da5d` | phase pin; `HttpsError` `details` |
| `functions/src/replacementCallable.test.ts` | 146/2 | `854a8195b`, `366e47c1f`; lane-own lines: `c1e415c52`, `f9382e8f6` | Timestamp class (N5, stronger); import; own blank line and own red correction |
| `functions/src/scoutRequestCallable.test.ts` | 2/2 | `3db5756d3` | phase pins sentence case |
| `functions/src/scoutTaxiCommunicationCallable.test.ts` | 36/3 | `3db5756d3`, `6dad0c5ec` | phase pin; courier `kicked` row made real (stronger) |
| `functions/src/serviceShuttleRechargeCallable.test.ts` | 33/4 | `3db5756d3`, `ee9f1da5d` | phase pins; `HttpsError` `details` |
| `functions/src/shuttleCargoTransferCallable.test.ts` | 2/2 | `3db5756d3` | phase pins sentence case |
| `functions/src/shuttleEvacuationCallable.test.ts` | 1/1 | `3db5756d3` | phase pin sentence case |
| `functions/src/singlePlayerDemoCallable.test.ts` | 45/2 | `aefc2c320` | import; demo mock override |
| `functions/src/smallShipCallable.test.ts` | 4/4 | `3db5756d3` | phase pins sentence case |
| `functions/src/vipCardsCallable.test.ts` | 2/2 | `3db5756d3` | phase pins sentence case |
| `functions/src/voyage33MovementCallable.test.ts` | 2/2 | `a44aee29c` | Voyage 33 grammar pin (red) |
| `functions/src/wolfAttackRangeCallable.test.ts` | 376/6 | `3e35bb822`, `bddcdb14d`; lane-own lines: `0f8431cde` | Timestamp class (stronger); Captains rows (Maliades row weakened, N3, repaired by `190561423`); lint alias |
| `functions/src/wolfBoardingCallable.test.ts` | 20/1 | `6f72df3f5` | `HttpsError` `details` |
| `scripts/console-large-text.browser.test.mjs` | 910/11 | `57d2de997`, `db5790a3e`, `f20a705e8`; lane-own lines: `37558758d`, `0bd59b4c6`, `ebba389ef`, `884e3bfdb`, `bfa8bf44b`, `d922fb586`, `e8fa510ba`, `86f24c011` | lane 8 GM DRADIS fixture and helper; lane 5 import, `feed.extra`, blue-text probe; lane 5's own checks and lane 2's `todo` removal |
| `scripts/dice-precondition-retry.test.mjs` | 34/2 | `1c6393b71`; lane-own lines: `151668acc` | imports; clean-up (stricter) |
| `scripts/heavy-run.mjs` | 64/13 | `678be99d5` | tooling, not a test |
| `scripts/local-ci-handoff.mjs` | 1/1 | `008470181` | CI fingerprint re-recorded (tooling) |
| `scripts/native-runner-checks.mjs` | 6/50 | `147428237`, `89ec6a4af` | tooling: helpers moved to the dice preconditions and casting session |
| `scripts/native-runner-checks.test.mjs` | 81/20 | `1e84cad47` | dice-miss test moved verbatim, plus one assertion |
| `scripts/pc10-3-casting-session.mjs` | 81/2 | `89ec6a4af` | harness tooling |
| `scripts/player-copy-contract.mjs` | 49/7 | `79d133743` | guard reads `functions/src` (lane 4 §6, stronger) |
| `scripts/prompt-596-attack-stalls-render.mjs` | 12/13 | `71690ad0a` | exact match on shipped copy (coordinator read, stronger) |
| `scripts/prompt-596-gm-range-section-render.mjs` | 121/1 | `6f04a4c45`; lane-own lines: `8696cb031` | `noControlsInSections` excludes the two new replacement-panel views: coordinator NOT A WEAKENING (`coordinator-naw-release-items-0603.md`) |
| `scripts/prompt-620-render-blacksmith.mjs` | 137/62 | `7fb3c7436`, `e0c106d2a`, `149006ef0`, `29af3e97a`; lane-own lines: `453f4a4a5` | lane 1 render migration (NAW N3, N7, N8) |
| `scripts/prompt-692-render-ratelimit-wait.mjs` | 207/46 | `69342d18a`, `e6a5a2941`, `9b7c4f6c4`, `829f565b8`, `f54533274`; lane-own lines: `d9a5c11a9`, `fcc2ddacc`, `b5c93baa1` | lane 2 rewrite per member and engine; checks kept (round 1 §4, round 2 R2.1 and R2.5) |
| `scripts/render-contrast.browser.test.mjs` | 650/7 | `463fdef9a`, `404a2f751`; lane-own lines: `1a367e664`, `17de42942`, `efad2c4d5`, `6a2489876`, `8a5b4c6c3`, `c9915d257`, `12fa28d3c`, `7f8488a92`, `6a5a31258`, `7ca61023e` | B1 refusal now a reading (equivalent, more exact); import; own-test corrections |
| `scripts/render-contrast.d.mts` | 22/3 | `b71e21248` | module types (test helper) |
| `scripts/render-contrast.mjs` | 665/71 | `67f86fcd6`, `7874a03d6`, `739deac2c`, `cbd5eea8c`, `733e1c59d`, `8af776d3d`, `db41b94f5`, `7e923cd98`, `5ef0af1e4`, `916065dcf`, `24f5e1fbd`, `b71e21248`, `b264815c4`, `067e82f8e`, `20edb6dc5`, `7a8694def`; lane-own lines: `8608fd3d9`, `f79ef7b5b`, `a5262d200`, `64ae1d97d`, `072ce6cc1`, `0bb62cc57`, `4bfca15dc`, `925345192`, `47e944abd` | lane 1 module (test helper); NAW round 1 WEAKENING (B1), round 2 NOT A WEAKENING WITH NOTES |
| `scripts/test-pc10-1-fieldwork-reload-reconnect.emulator.mjs` | 1/1 | `3db5756d3` | phase pin sentence case |
| `scripts/test-pc10-3-all-player-disconnect.emulator.mjs` | 20/3 | `9cf659b5a` | bounded teardown (N6, stricter) |
| `scripts/test-pc10-3-attack-reconnect.emulator.mjs` | 14/2 | `9cf659b5a` | the same |
| `scripts/test-pc10-3-mission-reconnect.emulator.mjs` | 20/3 | `9cf659b5a` | the same |
| `scripts/test-pc10-3-reconnect.emulator.mjs` | 8/10 | `9cf659b5a` | main's inline teardown moved into `settleTeardown` (N6, stricter) |
| `scripts/test-pc10-3-role-reassignment.emulator.mjs` | 20/3 | `9cf659b5a` | bounded teardown (N6, stricter) |
| `scripts/test-pc10-3-station-loss.emulator.mjs` | 10/2 | `9cf659b5a` | the same |
| `scripts/typography-vite-server.mjs` | 23/5 | `761bc8d70` | tooling: 15 s optimizer bound |
| `scripts/vite-cache-server.mjs` | 4/1 | `a8ccb2075` | comment |
| `src/config/playerCopyContract.test.ts` | 49/1 | `a371ad74d` | bounded 20 s limit on the real-tree test (round 2 re-read) |
| `src/lib/firestore.test.ts` | 52/3 | `06f6e9e6c` | 0.6.2 negative row becomes positive (lane 3 §5) |
| `src/lib/sessionService.gmClaimRecovery.test.ts` | 315/2 | `41289829c`; lane-own lines: `33a83350a` | pointer kept, still no adoption or list (lane 2 §4); own red correction |
| `src/releasePipeline.test.ts` | 3/1 | `304d3ec6f` | verify floor 60 → 80 (stronger; lane 7 NAW) |
| `src/renderContrast.test.ts` | 12/3 | `733ba67cf` | textless cases give a reason (equivalent) |
| `src/renderContrastGuard.test.ts` | 118/7 | `a6d5a81bc`, `9e9c1c926`; lane-own lines: `3d15a42d1` | guard widened (N5); clean controls via `contrastRatio` (equivalent) |
| `src/routes/GmConsole.test.tsx` | 248/18 | `4bad5c9de`; lane-own lines: `63186df5f` | `OFFLINE_REMEDY` rows to 596-A14 copy (keeps its strength) |
| `src/routes/ResumeHeartbeat.route.test.tsx` | 57/4 | `4586b398e`, `e318863db`, `2751911dc` | `seconds?` (R2.1); window t < 40 (stronger form); red helper return |

**`lane:evidence`.** It ran on `fb7c0849c`, the release branch head: `fe5d5a6d0` plus the version bump `32e0867a7` and the changelog `fb7c0849c`, neither of which touches a test. It covered 335 commits from merge base `ce77a5bc2`, with output in `scratchpad/rel0603/lane-evidence-B.txt`. **RESULT: PASS.** The coordinator reruns it on the final release head and replaces this block.

- **proofs:affected: PASS.** It lists 90 native runners to rerun or waive. It also lists:
  - 244 changed callables, 218 projection path segments and 45 affected Functions modules;
  - 73 writes it cannot trace;
  - 17 files not analysed, including `.github/workflows/ci.yml`, `package.json`, the large-text gate and the sampler suite;
  - 19 client files not analysed, including `GmConsole.tsx`, `CicNotice.tsx`, `AppHeader.tsx`, `index.css` and `FleetGroupWorkspace.tsx`.
  - Each needs a rerun or a waiver in the S9 record.
- **Private-source 7-word runs: PASS.** 0 runs.
- **Commit messages: PASS.** No closing keywords or attribution lines.
- **`git diff --check`: PASS.**
- **Existing tests modified: PASS.** No commit that changes product code also changes an existing test. It lists 234 entries in 191 commits as test-only commits for a not-a-weakening review. Each is covered as follows.

| Lane | Commits flagged | Covered by |
|---|---|---|
| 1 (686-530-checks) | `097b22792` `7a8694def` `e9ed9ec59` `20edb6dc5` `1099dc710` `7ca61023e` `067e82f8e` `1775b7503` `b264815c4` `733ba67cf` `b71e21248` `9e694fb1f` `9e9c1c926` `3d15a42d1` `a6d5a81bc` `9f5cb9280` `9cf659b5a` `fbb46e4be` `1e84cad47` `323913598` `e4d63cd45` `045bf5950` `151668acc` `1c6393b71` `3ca6e2375` `af23c675c` `6a5a31258` `47e944abd` `404a2f751` `530083850` `29af3e97a` `64a906989` `06a750e88` `24f5e1fbd` `69cb3ca14` `916065dcf` `463fdef9a` `7f8488a92` `12fa28d3c` `5ef0af1e4` `e4c1910a9` `7e923cd98` `c9915d257` `8a5b4c6c3` `925345192` `290e34ba8` `6a2489876` `db41b94f5` `0e15d4e77` `efad2c4d5` `8af776d3d` `cb437b9a0` `733e1c59d` `3cebfd732` `4bfca15dc` `149006ef0` `453f4a4a5` `e3ef10b56` `0bb62cc57` `e0c106d2a` `b5b76fd99` `17de42942` `072ce6cc1` `41c67aa5c` `8a2c0b7ab` `cbd5eea8c` `5fa8eb29c` `739deac2c` `6115b7c9d` `3c4ca8d82` `c18b202cf` `64ae1d97d` `7fb3c7436` `fcd6b76ef` `00e24097e` `bbf80fe91` `a5262d200` `9cfca3e83` `7874a03d6` `67f86fcd6` `488381fea` `f79ef7b5b` `d5eabcbbe` `8608fd3d9` `1a367e664` | `naw-review-686-530-checks-0603.md`: round 1 WEAKENING (B1), then round 2 NOT A WEAKENING WITH NOTES on `1a367e664`. The module files (`render-contrast.mjs`, `.d.mts`) are listed because the tool treats them as tests. |
| 2 (694-692-666-recovery) | `a40e11fca` `e8bdeebd9` `d00dcebb6` `2751911dc` `e318863db` `74275fbe1` `d5fece623` `2032785be` `f25b81f9a` `d8b4884a1` `f2320e807` `824e84354` `5e7ac93c1` `5b58d4700` `2be8b6c9f` `cff3bc995` `d736a90d6` `cc55d2673` `f54533274` `20c64ad67` `25ad9b67f` `41289829c` `6f4c5128d` `829f565b8` `9b7c4f6c4` `e6a5a2941` `e55ad2ae7` `b5c93baa1` `fcc2ddacc` `8a229aded` `43e3470d7`; round 2: `8237a5446` `0e9f4c47f` `4586b398e` `c6ce534fa` `69342d18a` `556b9251c` `33a83350a` `b606e49d3` `ebba389ef` `d9a5c11a9` | `risk-review-694-692-666-recovery-0603.md` §4 (APPROVED WITH NOTES on `96637d4c2`), and the round 2 re-read, R2.1, R2.4 and R2.5 (APPROVED WITH NOTES on `d9a5c11a9`). `f54533274` is covered by the §4 render ruling but is not named in it. |
| 3 (596-claims) | `2413a2d58` `41257c3e5` `366e47c1f` `f9382e8f6` `4bad5c9de` `bddcdb14d` `06f6e9e6c` `3e35bb822` `6f04a4c45` `b53f1706a` `c1e415c52` `de4fe3681` `854a8195b` `190561423` `5e73ddcbd` `98dbc5214` `239910bd7` `1c20001ba` `63186df5f` `b7918b517` `ad42860e1` `0f8431cde` `8696cb031`; N7 `30aadd806`; round 3 `71690ad0a` | `risk-review-596-claims-0603.md` §5 and the round 2 re-read (APPROVED WITH NOTES on `8696cb031`). `30aadd806`: rows the re-read asked for (additive). `71690ad0a`: the coordinator's not-a-weakening read. **Gap:** the `noControlsInSections` exclusion in `6f04a4c45` and `8696cb031` is not ruled anywhere. |
| 4 (691-681-refusals) | `f7d8810b7` `fbfa543aa` `6272bf56d` `a44aee29c` `6dad0c5ec` `c4e22fde0` `05be09297` `50be0fd4d` `ee9f1da5d` `6f72df3f5` `40d84eac4` `aefc2c320` `2f972ad9c` `562ec0eb4` `0a3f8edef` `3db5756d3` `7ea3fe791`; round 2 `a371ad74d`; round 4 `d31fe0113` `008424b32` `cbd1bd37b` | `risk-review-691-681-refusals-0603.md` §7 (APPROVED WITH NOTES on `9c679b869`), the round 2 re-read (`a371ad74d`, APPROVED WITH NOTES) and the round 4 re-read (APPROVED on `f1b54e125`). The round 4 rows only add. |
| 5 (617-typography) | `197aa73e3` `f20a705e8` `db5790a3e` `86f24c011` `e8fa510ba` `d922fb586` `bfa8bf44b` `6cb9e3fc9` `884e3bfdb`; rounds 3–5 `719bf8161` `0bd59b4c6` `37558758d` `24b727e5e` `9c569544b` `a379f1b96` | `review-617-typography-0603.md`: round 1 and round 2 NOT A WEAKENING WITH NOTES; round 3 CHANGES REQUIRED (R3-1, on `0bd59b4c6`); round 4 not a weakening (`37558758d` restores the case); round 5 APPROVED WITH NOTES on `965049a01`. |
| 7 (verify-budget) | `304d3ec6f` | `naw-review-verify-budget-0603.md`, NOT A WEAKENING WITH NOTES (the floor rose). |
| 8 (dradis-wait) | `d1f4a9eb1` `57d2de997` | `naw-review-dradis-wait-0603.md`, NOT A WEAKENING WITH NOTES. |

Nothing was skipped. No test file was deleted.

## Native proofs carried from the lanes

Candidate: integration head `fe5d5a6d0` (`fe5d5a6d027cacdc00ce55326afb19d84570462f`). Its tree is identical to lane 4's round-4 head `f1b54e125`, so a run on `f1b54e125` is a run on the candidate tree. `origin/main` is 0.6.2 at `ce77a5bc2`.

Each bullet gives the lane's head and what the lane or its reviewer ran natively, with results and evidence. Paths are under `dow-notes/release-0603/` unless stated. A runner listed as owed is one that a handback or review lists as affected or pending, and that no lane or review file shows as run on a tree that contains the lane. Emulator rows are read from each log's Functions port (5011 row 1, 5031 row 3, 5041 row 4, 5051 row 5). No lane used row 6.

- **Lane 1, #686, #530 and #625 (`686-530-checks-0603`; round 1 `67f86fcd6`, round 2 `1a367e664`, merged at `04708e85d`).**
  - **What the lane ran.** All logs are under `686-530-checks-0603/logs/` and renders under `686-530-checks-0603/rendered/`.
    - Run 18 on `2367e81ad`: `npm test` 811 files, 13,690 tests; `test:typography:browser` pass; `console-large-text` 318/318; the PC10.3 reconnect, station-loss and attack-reconnect runners rc 0 each (`run18/`).
    - Run 17 (`run17-cb32b50d7-to-cbd5eea8c/`): all-player-disconnect, mission-reconnect, role-reassignment and `test-pc10-split-wolf-attack` rc 0.
    - Runs 20, 23 and 24 on `67f86fcd6` (attack-stalls on `7874a03d6` in run 20): the four 596 renders pass (attack-stalls 84 views at 7.69, boarding-lapse 108, boarding-settlement 60, docked-craft-panel 24). The run-20 GM range section failed in setup (`#gm-instance-name` timeout); run 24 passed it, 144 views, lowest 6.12.
    - Run 21 on `67f86fcd6`: Blacksmith pass at 7.74; #681 wolf clue pass, 50 views at 6.29; #692 pass at 7.39.
    - Run 22: typography pass; large text 324/324.
    - `base3`: #692 on `d10f74568`, 4/4.
    - `base4` on row 1 at `67f86fcd6`: range-wait passed setup 3/3; the only problem is F2 (132 views, lowest 6.34).
    - Runs 25 and 26 on row 4 at `67f86fcd6`: range-wait failed in setup. Details are in the lock-timeout table below.
    - Round 2, run 27 on row 1 at `1a367e664`: every module render rerun.
      - Pass: attack-stalls (84; evidence on `31439a1ab`), boarding-lapse, boarding-settlement, docked-craft-panel, GM range section (144), Blacksmith, #681 (50) and #692.
      - range-wait: F2 only (132 views), with one named N1 drop.
      - #666: rendered-problems, F11 only.
      - #691: failed in lane 4's own script, "gm-replacement-escape: the view left the page while it was read". Run 28 also failed in that script, in the Playwright screenshot path. Lane 4 fixed its script in round 3 (`34c95519b`). Lane 4's later runs on `f1b54e125` are in its own bullet.
    - Round 2 unit and sampler checks on `1a367e664`:
      - unit (renderContrast, renderContrastGuard, laneEvidence, repositoryGuidance): 90/90;
      - sampler suite: Chromium 66/66, WebKit 2336 65/66 (only the known test 25, backdrop-filter);
      - `lane:evidence` PASS against integration and against `origin/main`.
  - **What the review ran.** `naw-review-686-530-checks-0603.md`.
    - Round 1: WEAKENING (B1).
    - Round 2: NOT A WEAKENING WITH NOTES on `1a367e664`.
    - The reviewer ran unit tests only (44/44), with no browser and no emulator row.
    - It says range-wait must not count as passing until F2 is fixed.
  - **Owed to the release:**
    - `scripts/prompt-596-range-wait-render.mjs`. No run on any tree passes: every run stops at F2, and runs 25 and 26 failed setup on row 4. Per the review, a run that shows only F2 does not count as a pass.
    - The emulator runners on `686-530-checks-0603/lane-evidence-1a367e664.txt` (62 entries) that runs 17 and 18 did not cover. Most are listed only because `scripts/run-emulator-command.mjs` changed (SIGHUP forwarding, `e7d6cec8b`). The handback gives no per-runner waiver for them, so the release must run them or waive them. The release's S9 lists in `release/s9-scripts/` are where that is settled. This part records no S9 result.
- **Lane 2, #694, #692, #666 and #672 (`694-692-666-recovery-0603`; round 1 `96637d4c2`, merged at `0457299d6`; round 2 `d9a5c11a9`, merged at `9b284575e`).**
  - **What the lane ran, round 1 (emulator row 5).**
    - `test-pc10-3-projection-reconnect`: 23 passed at `e55ad2ae7` (`runners/pc10-3-projection-reconnect.log`).
    - `test-gm-facilitator-responsibility`: pass (`runners/gm-facilitator-responsibility.log`).
    - The ticker browser gate: pass (`runners/ticker-browser.log`).
    - WebKit 2336 GM join loop at `e55ad2ae7`: plain Join as GM 40/40; reload right after the join 13/15. The other 2 were reloads that cut the claim before the server took it, correctly with no GM instance (`gm-join-loop/plain`, `gm-join-loop/reload`).
    - #692 render at `20e4827fe` (`render-692/*-final`): F8 only.
    - #666 render at `92508366f` (`render-666/*-final4`): F11 only.
    - `npm test` 13,535; `test:functions` 7,804.
  - **What the lane ran, round 2 (emulator row 3, at `d9a5c11a9`).** This tree contains lane 3's round 2 (`8696cb031`).
    - #692 renders (`round2/render-692-final-*`): F8 only.
    - #666 renders (`round2/render-666-final-*`): F11 only.
    - `npm test` 13,617; typography and ticker pass; large text 16/16 in both engines.
    - `test-pc10-3-projection-reconnect` was waived. Since `e55ad2ae7`, the only `sessionService.ts` change is the claim `logoutGmAccess` names, and the runner never calls it.
  - **Carried by other lanes.** F8 was fixed by lane 5: its #692 render passes in both engines on row 3 (`617-typography-0603/render-692-r5-{chromium,webkit}/`). Lane 1's run 27 #692 render passes on `1a367e664`. F11 is a known next-batch item (lane 2 item 18, with lane 5).
  - **What the review ran.** `risk-review-694-692-666-recovery-0603.md`.
    - APPROVED WITH NOTES on `96637d4c2`; round 2 APPROVED WITH NOTES on `d9a5c11a9`.
    - Unit probes only: no emulator row and no render rerun.
    - R2-3: the projection-reconnect runner's last pass (`e55ad2ae7`) comes before the `0457299d6` merge. That merge changed the runner's inputs `src/lib/firestore.ts`, `functions/src/index.ts` and `functions/src/commandErrors.ts` through #596 commits. The waiver holds for this lane's diff only.
  - **Owed to the release:**
    - `scripts/test-pc10-3-projection-reconnect.emulator.mjs` (R2-3). No lane shows it run on a tree containing lane 3. `e55ad2ae7` does not contain `8696cb031`, and lane 1's runs 17 and 18 ran other PC10.3 runners, not this one.
    - Browser-member runners for the round-1 "Client files not analysed (7)", judged by hand: `src/App.tsx`, `FleetGroupPanel.tsx`, `FleetGroupWorkspace.tsx` and `src/lib/serverAnsweredGroupFailure.ts`. No file names a member runner chosen for these four. The renders, the ticker gate (lane 5 on `965049a01`, a tree with `d9a5c11a9`) and lane 1's renders are the only browser runs over them. The other three files are waived by the round-2 renders.
- **Lane 3, #596 claims (`596-claims-0603`; round 1 `c1e415c52`, round 2 `8696cb031` merged at `d89e3bde4`, N7 pin `30aadd806` merged at `0fff3e04a`, round 3 `71690ad0a` merged at `4c17ab58b`).**
  - **What the lane ran, round 1 (row 3; `596-claims-0603/runners/`).**
    - `prompt-596-gm-range-section-render`: every check met. One 3.56 reading on the replacement panel intro sits under the airspace banner and ticker, an overlay (`gm-range-section/`).
    - `prompt-596-range-wait-render` run 1: rendered-problems, three problems (`range-wait.log`).
    - range-wait rerun: 174 views, one problem, 1.09 on `gm-boarding-lapse-line` under the population alert (F2) (`range-wait-rerun/`).
    - `test-pc10-5-attack-unheld-craft`: pass.
    - `test-pc10-7-battlesheet-admiral`: run 1 failed on a decisionSummary race; the rerun passed (`pc10-7-admiral-rerun/`).
    - `test-pc10-split-wolf-attack` and `test-pc07-full-attack-http`: pass.
    - `test:functions` 7,832; `npm test` 13,550; rules pass.
  - **What the lane ran, round 2 (row 1; `runners/r2-*`).**
    - pc10-5, pc10-7 (first run), pc10-split and pc07-full-attack-http: all pass.
    - GM range section: every check met, with the same 3.56 reading under the banner.
    - `test:functions` 324 files, 7,842 tests; `npm test` 808 files, 13,565 tests; `test:rules` 10 files, 248 tests.
    - `lane:evidence` PASS. range-wait was not run, because round 2 changed no range-wait copy.
  - **N7 pin `30aadd806`** (test only): range and replacement files 409/409.
  - **Round 3 (row 5; `runners/r3-attack-stalls-{before,after}/`).**
    - attack-stalls on `45e88f553`: missed-checks, on `sharedHeldNamesHolders` only. The script expected the 0.6.2 sentence that `ec663689e` reworded.
    - attack-stalls on `71690ad0a`: pass, 84 views. `71690ad0a` changes only `scripts/prompt-596-attack-stalls-render.mjs`.
  - **Waived.** Every other runner on the `proofs:affected` list (`596-claims-0603/round2/lane-evidence.txt`) was waived. The list is long because `functions/src/index.ts` changed. The lane's change reaches only the stale-pointer branch of `assignReplacementRole`, the Wolf summary, the range notes and step, and the GM range and replacement UI.
  - **What the review ran.** `risk-review-596-claims-0603.md`.
    - Round 1: CHANGES REQUESTED on `c1e415c52` (B1, kicked records).
    - Round 2 re-read: APPROVED WITH NOTES on `8696cb031fa0c778bc916e5085a9a15f8d580671`.
    - Focused Vitest only (407/407), with no emulator row.
  - **Carried by other lanes, on trees containing `8696cb031`.**
    - Lane 1's runs 20 to 27: every 596 render passes except range-wait (F2).
    - Lane 4's round 4 GM range section on `f1b54e125`: 46 checks, 144 views, WebKit 2336 (`691-681-refusals-0603/round4/render596/`).
  - **Owed to the release:**
    - `scripts/prompt-596-range-wait-render.mjs`: F2 on every tree, as in lane 1.
    - `scripts/test-pc08-boarding-carryover-http.mjs`. It reaches the boarding and relocation readers. Lane 4 waived it because it needs an external attack UI folder and outer emulators. No lane ran it. Lane 3 carries N7 (a real Leave in this harness and in `test-pc10-8-capybara`) as a follow-up, not as a run.
- **Lane 4, #691, #681, #660 item 9 and #666 N11 (`691-681-refusals-0603`; round 1 `9c679b869` merged at `4c1a7b64a`, round 2 `a371ad74d` merged at `45e88f553`, round 3 `34c95519b`, round 4 `f1b54e125` merged at `fe5d5a6d0`).**
  - **What the lane ran, round 1 (row 1; `691-681-refusals-0603/runners/`, sequence in `summary.txt`).** The runners ran on `40946bbb1`, which has the same product code as `9c679b869` and contains `d89e3bde4` and `0457299d6`.
    - `prompt-620-render-blacksmith`: pass (`render-620-blacksmith.txt`).
    - `test-pc10-1-fieldwork-reload-reconnect`: 3/3.
    - `test-pc06-demo`: pass.
    - `test-pc06-maintenance-refuel`: 1/1.
    - `test-pc10-3-role-reassignment`: 2/2.
    - `test-pc10-7-craft` and `test-pc10-7-base-game`: pass.
    - `test-pc10-3-attack-reconnect`: 1/1.
    - `prompt-691-render-refusals` on `9c679b869`: 60 views, 29 checks, lowest 6.12 (`render-691-final.txt`). The first two runs exited 1.
    - `test:functions` 7,898; `npm test` 13,677 on `7da22714d`.
  - **Round 2.** Test only: the real-tree copy-contract test gets a 20 s limit; copy-contract 5/5.
  - **Round 3 (`round3/`).** run1, run2, diag3 to diag7 and final-1 fed the script fixes. The final run on `34c95519b` passed: 29 checks, 60 views, lowest 6.12.
  - **Round 4 on `f1b54e125`, the candidate tree (`round4/`).**
    - `render691-1` and `render691-3`: pass, 29 checks, 60 views, 6.12, allowances 0.
    - `render691-2`: failed in setup, before the WebKit Macaw view. Details are in the lock-timeout table. Up to then it read 54 views with no miss.
    - 596 GM range section: pass, 46 checks, 144 views, with WebKit 2336 through `PROMPT_596_WEBKIT_EXECUTABLE`.
    - `npm test` 13,702; GmConsole 290/290; lint, tsc and copy-consistency pass; `lane:evidence` PASS.
  - **Waived.** The handback counts 91 `proofs:affected` entries. The 81 not run were waived, `test-pc08-boarding-carryover-http` among them.
  - **What the review ran.** `risk-review-691-681-refusals-0603.md`.
    - Round 1: APPROVED WITH NOTES on `9c679b869d70adcfbad5ad7673f4eef9d3e6c762` (N1 to N6).
    - Round 2: APPROVED WITH NOTES on `a371ad74d`.
    - Round 3: APPROVED WITH NOTES on `34c95519b`.
    - Round 4: APPROVED on `f1b54e12524310003bac570d3f513ea8c6e2d7ba`.
    - No emulator row. Focused runs only: 10 Functions files, 643 tests; 4 client files, 371 tests.
    - R3-N3: the 691 render is wired into no npm script and no CI step.
  - **Owed to the release:** `scripts/test-pc08-boarding-carryover-http.mjs` (see lane 3). The 691 render passed twice on the candidate tree. Its one setup failure is recorded below and is not owed.
- **Lane 5, #617 typography (`617-typography-0603`; round 5 `965049a01`, merged at `d10f74568`).**
  - **What the lane ran on `965049a01`** (logs under `617-typography-0603/`):
    - the full large-text gate in both engines with WebKit 2336 required: 324/324 (`full-r5/`);
    - `test:typography:browser`: pass (`typography-browser-r5/`);
    - `test:typography:release-gate`: 14/14;
    - `test:ticker:browser`: pass;
    - lane 2's #692 render on emulator row 3: pass in both engines (`render-692-r5-{chromium,webkit}/`);
    - `npm test` 811 files, 13,688 tests; lint 0 errors; typecheck clean; build and bundle check pass.
  - `proofs:affected` lists none. Every not-analysed input was rerun: `AppHeader.tsx`, `CicNotice.tsx`, `primary-status.css`, `index.css` and `console-large-text`.
  - **What the review ran.** `review-617-typography-0603.md`: round 5 APPROVED WITH NOTES on `965049a01`. The reviewer's gate checks passed 8/8 in both engines, with no emulator row. Its logs are in a session scratchpad (`naw617/`), not in dow-notes.
  - **Owed to the release:** nothing.
- **Lane 7, CI verify budget, #530 (`verify-budget-0603`; `29670d9a9`, merged at `d17a8a38d`).**
  - **What the lane ran.** No native runner; `proofs:affected` lists none. `node --test scripts/local-ci-handoff.test.mjs` 85/85; the CI fingerprint matches; lint 0 errors.
  - **What the review ran.** `naw-review-verify-budget-0603.md`: NOT A WEAKENING WITH NOTES. The reviewer ran 3 unit files, 143/143.
  - **Owed to the release:** no native runner. A full CI `verify` run under the new 80-minute limit is CI evidence for the release itself. The review estimates at least about 63 minutes.
- **Lane 8, Fleet DRADIS wait flake (`dradis-wait-0603`; `57d2de997`, merged at `232a058dd`).**
  - **What the lane ran** (`dradis-wait-0603/`):
    - the head in Chromium with CPU throttled 4x: 20/20 (`fixed-x10-cpu4/summary.txt`);
    - WebKit 2336 twins: 2/2 (`webkit-twins.log`);
    - full `test:console-text:browser`: 198 passed, 0 failed, 127 skipped (`full-console-text-summary.txt`);
    - 10 repeats of each of the two tests: 0.6.2 17/20 (`base-x10/`), integration `d17a8a38d` 20/20 (`int-x10/`).
  - **What the review ran.** `naw-review-dradis-wait-0603.md`: NOT A WEAKENING WITH NOTES. No browser run: its heavy-run waiter never started, because both slots were held.
  - **Owed to the release:** nothing native. The browser results rest on the handback alone.
- **Lane 6, disabled floor.** Owner-gated and not run (see P1 below).

### Firestore emulator "Transaction lock timeout" occurrences

Every occurrence is listed by log, as found in the lanes' evidence and in this release's part of the gap map. A count is the number of log lines naming the error. No handback attributes a test outcome to a timeout, except the four setup failures marked "fatal".

| Log (under `dow-notes/release-0603/`) | Row | Step and tree | Outcome | Count |
|---|---|---|---|---|
| `596-claims-0603/runners/range-wait.log` | 3 | lane 3 round 1, range-wait run 1 | rendered-problems (three problems); not attributed | 1 |
| `694-692-666-recovery-0603/render-692/chromium/run.log` | 5 | lane 2 round 1, first #692 Chromium run | failed on a ground reading; superseded; the handback does not discuss the timeouts | 4 |
| `694-692-666-recovery-0603/render-666/chromium-final2/run.log` | 5 | lane 2 round 1, #666 Chromium final2 | rendered-problems; superseded by final4; not discussed | 4 |
| `691-681-refusals-0603/runners/render-620-blacksmith.txt` | 1 | lane 4 round 1, Blacksmith on `40946bbb1` | pass | 13 |
| `691-681-refusals-0603/round4/render691-2.log` | 1 | lane 4 round 4, 691 render run 2 on `f1b54e125`: the HTTP fixture's `joinSession` while seating 20 actors for the Macaw leg | **fatal**: `joinSession` INTERNAL, "10 ABORTED: Transaction lock timeout" after 18.9 s; 54 views read, no miss | 30 |
| `686-530-checks-0603/logs/run11-move-check/log-596-range-wait-render.log` | 4 | lane 1, range-wait on `6c684029a` | rc 1 | 1 |
| `686-530-checks-0603/logs/run17-cb32b50d7-to-cbd5eea8c/log-596-range-wait-render.log` | 4 | lane 1, range-wait on `4c1e9d91b` | rc 1 | 20 |
| `686-530-checks-0603/logs/run19/log-620-render-blacksmith.log` | 4 | lane 1, Blacksmith on `7fb3c7436` | pass | 20 |
| `686-530-checks-0603/logs/run21/log-620-render-blacksmith.log` | 4 | lane 1, Blacksmith on `67f86fcd6` | pass | 23 |
| `686-530-checks-0603/logs/run25/log-596-range-wait-render.log` | 4 | lane 1, range-wait on `67f86fcd6`: the second facilitator `gm-b-webkit` never joined; errors in `resumeSession` and `getCurrentMemberSession` | **fatal** in setup (24 readings before it passed) | 7 |
| `686-530-checks-0603/logs/run26/log-596-range-wait-render.log` | 4 | lane 1, range-wait rerun on `67f86fcd6`: the same setup step | **fatal** in setup; the GM and players then got "Reconnect to the session first." | 20 |
| `686-530-checks-0603/logs/run27/log-620-render-blacksmith.log` | 1 | lane 1 round 2, Blacksmith on `1a367e664` | pass | 17 |
| `686-530-checks-0603/logs/base/log-lane-module-692-debug.log` | 1 | lane 1 base check, #692 debug on `45e88f553` | rc 1 (the sampler misreading, table row 3) | 4 |
| `686-530-checks-0603/logs/base2/log-tip-620-blacksmith.log` | 1 | lane 1 base check, Blacksmith on `45e88f553` | pass | 18 |
| `686-530-checks-0603/logs/base2/log-tip-692-debug.log` | 1 | lane 1 base check, #692 debug on `45e88f553` | rc 1 (tip had F8) | 5 |
| `686-530-checks-0603/logs/base3/log-lane-module-692-debug.log` | 1 | lane 1 base check, #692 debug on `d10f74568` | pass | 2 |
| `686-530-checks-0603/logs/base4/log-head-on-row1-range-wait.log` | 1 | lane 1, range-wait on `67f86fcd6` | past setup; F2 only | 1 |

The gap map records the fatal cases in its entries for lane 1 (range-wait on row 4: failed twice in setup, no cause found; passed setup 3/3 on row 1) and lane 4 (the 691 run 2 failure). Its note on lane 4's round 4 says these setup failures are now seen on rows 4 and 1, and names emulator contention while seating about 20 actors as an item for this record and the next batch. The release brief asks that each occurrence be recorded and the run retried. The release's own S9 occurrences, each with its row and step, are listed under [Release validation](#release-validation); none was in setup.

### Lane 1 "Known failures classified"

From `handback-686-530-checks-0603.md`. The lane compared the integration tip `45e88f553` with the old sampler, its own sampler, and 0.6.2 `main`.

| Render / view | Classification | Reason |
|---|---|---|
| 596 attack-stalls, `sharedHeldNamesHolders` | Other: a 0.6.3 copy change outran the lane's own script; fixed in 0.6.3 | A copy check in lane 3's script, independent of the sampler. It expected the 0.6.2 sentence that `ec663689e` reworded. Contrast passed (84 views, 7.69), and 0.6.2 passed (84, 7.69). Lane 3 fixed it in `71690ad0a`; run 23 passes. |
| 596 range-wait, F2 alertdialog | Already present on 0.6.2 (and a known next-batch item) | It fails at 1.09 under the population alert on the tip and twice on 0.6.2. The sampler correctly refuses and names the cover (`h2#population-alert-title, section.unrest-alert__panel, div.unrest-alert covers the text`; crop `E/crops/range-wait-f2-alert.png`). It is a harness issue in lane 3's script: dismiss the alert first. Run 19 and `base4`: 132 views, 6.34, F2 only. Runs 25 and 26 on row 4 failed in setup. |
| 692, "another element covers the notice" | Other: a misreading by the lane's own sampler, fixed in the lane | Not reproduced on the tip, which had only F8. On the lane's branch the sampler was wrong: the module left the notice region scrolled 8 px. Fixed red-first (`9cfca3e83`, then `7874a03d6`; WebKit `67f86fcd6`). Run 21 passes at 7.39. 0.6.2 passed, but the script changed in 0.6.3. Lane 2's F8 is separate. |
| 666, a line below the viewport at narrow phone with 200% text | Known next-batch item | It fails the same way on the tip: the line ends at 868, below the 844 px viewport. It is the script's own geometry check, not the sampler. 0.6.2's note-copy render passed, but the held tab-return scenario is new in 0.6.3. Owners: lane 2 F11 and lane 5 (#617). |
| 681 WebKit `gm-wolf-history` 3.56 (and the Chromium 1:1 receipt in run 19) | Other: a misreading by the lane's own sampler, fixed in the lane | Passes on the tip (50 views). The lane's sampler read another record's divider and a screenshot of another part of the page. Fixed in `bbf80fe91` then `a5262d200`, and `fcd6b76ef` then `00e24097e`; run 21 passes, 50 views, 6.29. 0.6.2 passed (50, 6.29). The agreement rule superseded the round-1 fix in `f79ef7b5b`/`8608fd3d9`. The review keeps follow-up 4 open: trace what scrolled the page. |
| Blacksmith waiting leg against its 12 s hold | Other: the lane's own timing regression, fixed in the lane | Passes on the tip (7.34, holds 6.2 and 5.4 s). It failed only on the lane's branch, and it was not a misreading: the slower pixel reads pushed three views past 16.5 s. Fixed in `7fb3c7436` (#530 item 10); runs 19 and 21 pass at 7.74. 0.6.2 had a different failure: twice at 4.15 under the cycle transmission (F1). |

## Owner-provisional assumptions

Each entry gives its id, a one-line summary in plain words, and its "Review state" quoted from `docs/PRODUCT_MILESTONE_ASSUMPTIONS.md` at `fe5d5a6d0`. Where an entry describes a rule, only the review state is quoted. Every carried state below is unchanged from the 0.6.2 record's quote (`ace1d7c42`).

- **596-A3: locked dice, the boarding reroll and Enriched Warheads follow the operator's seat.**
  > **Decided by the coordinator (seat rule for R-S1; R2 kept for S2 and N6). Independent risk review approved at `d89a296a7`, with no must-fix; its S1, S2, S3 (docs) and N1, N2 were repaired in this lane. The re-check approved `0676489c7` with no must-fix or should-fix; its optional RC-N1 (this wording) and RC-N2 (audit pins) were added after. The `boarding-lapse` widening (reading b, result lines, support-only reason) is chosen by the implementer from the sources' silence. Its independent risk review at `02e1cf3b3` requested changes (M1, S1, S2, S4, N1 to N11); they were repaired in this lane, and the rules change needs its own independent review. The crew-lapsed defence default is provisional, pending the owner's ruling on #596. Pending the owner.**
- **596-A8: the Militia count and front line with docked craft** (inside "596-A4 to 596-A8").
  > **Provisional: chosen by the implementer. The independent risk review at `c35fb0ccd` requested changes (M1, M2, S1 to S4, N1 to N9); round 2 repairs them in this lane. 596-A8 is the coordinator's fail-closed reading, narrowed by the implementer to craft teams. Pending the owner.**
- **596-A10: a craft's holder reads its boarding defence on the craft's own record.**
  > **Provisional: chosen by the implementer. The #596 independent risk review covered it (round 2 re-check APPROVED WITH NOTES on `2e71c1f08`), and so did the 0.6.0 release security review (APPROVED WITH NOTES on `2aaeb328f`), whose N1 names one more path: a craft that passes into its holder's custody when its host is boarded and destroyed carries its notice to that holder in the other part of a split fleet within the same cycle. The owner question stays open: accept that path as the craft being back with its holder, or filter retained craft as lost craft are.**
- **596-A11: a player who used Leave no longer holds their craft when a ship is destroyed** (the Leave-marker reading).
  > **Provisional: reading (b) on the marker, chosen by the implementer from the 0.6.1 review's B2 and R2-N1. The lane's independent risk review found the marker sound (CHANGES REQUESTED for B1 only); Disconnect as a Leave for custody is a provisional assumption recorded from its N6. Reading (b) without a marker was withdrawn after the 0.6.1 review (B2); reading (a) was approved with notes in its round-2 re-check.** The 0.6.2 lane's re-checks found this record correct (round 2) and approved the lane with notes in round 3 on `b7fd3109d`; the reading and Disconnect as a Leave stay pending the owner.
- **596-A12: AEGIS with no maintenance this cycle has nothing charged for a Wolf attack.**
  > **Provisional: chosen by the implementer, following the rules' charge lifetime and PC10.5-596-A2, pending the owner.** The lane's independent risk review found that this charge rule holds, checked against the server's turn-end expiry and the other AEGIS charge readers (round 1 on `184ac1d89`, whose CHANGES REQUESTED was for other items; the round-2 re-check, APPROVED WITH NOTES on `8f9fbaa16`), and its N3 follow-up (a range held on an unreadable or later-dated AEGIS record had no facilitator message) is addressed in 0.6.2 by 596-A13.
- **596-A13: a held Wolf range names what holds it and the remedy.** 0.6.3 adds a "0.6.3 additions" row and an "Effect and limits" row.
  > **Provisional: chosen by the implementer, pending the owner.** The lane's independent risk review requested changes to the facilitator copy (R2-B1, round 2) and approved the lane with notes in its round-3 re-check on `b7fd3109d`, which found this record, its limits and the docblock matching the code.

  Stale by omission: the state names only the 0.6.2 review, and nothing about the 0.6.3 additions (see the stale rows below).
- **617-A1: a Wolf attack deadline's time left is a display of the server's deadline, never a decision.**
  > **Provisional: chosen by the implementer from the dispatch's options, pending the coordinator.**

  The 0.5.99 extension, under which every countdown reads one server-time floor, has the same review state.
- **660-A1: a pause refusal describes the caller's own part without naming any part.** A window with no stored paused list keeps the whole-fleet lines.
  > **Provisional: chosen by the implementer, pending the coordinator and the owner** (the owner question in #660, 2026-12-04, on whether #655's no-part wording supersedes "names the caller's part").
- **660-A2: the Deep Nebula attempt and the Station Reactor admit the caller first.** An exact retry of an escort range choice or a scout taxi courier reads back what it committed.
  > **Provisional: chosen by the implementer, pending the owner.** The lane's independent risk review returned CHANGES REQUESTED on `25efcdcb5` for tests and text only, and its round-2 re-check is APPROVED WITH NOTES on `24729213d` (0.6.1 release record).
- **671-A1: a Press claimed after the start gets the generic brief and no loyalty.**
  > **Provisional: defaults from the dispatch, pending the owner.**
- **679-A1: a player jump closes at the Coordination deadline.** The facilitator's jump and the offered pursuit emergency keep their timing.
  > **Provisional: chosen by the implementer, pending the coordinator and the owner. (2) was changed in the #679 repair round on the reviewer's recommendation; the owner may still rule to keep a player's late failure-based emergency jump open.**
- **679-A3: a player's new shuttle cargo transfer, host recharge, scout request, Hummingbird roll and Vulcan labour order close at the Coordination deadline.**
  > **Provisional: chosen by the implementer, pending the coordinator and the owner.**
- **679-A4: the console repairs, Boa recycling, the Endeavour field upgrade and the base Capybara cargo transfer follow the same hold-aware Coordination window.**
  > **Provisional: chosen by the implementer, pending the coordinator and the owner.**
- **679-A5: the Ally repair, the Gorgoneion Repair Drones and Macaw dismantling follow the same hold-aware Coordination window.**
  > **Provisional: chosen by the implementer, pending the coordinator and the owner.**
- **679-A7: a pursuit emergency pauses every crew action on the server and its console.** The exceptions are the offered emergency jump and withdrawing a dismantling request. Six owner questions are pending.
  > **Provisional: chosen by the implementer, pending the coordinator and the owner.**
- **#645 S4: the Wolf Cult card names the other Wolf agent (645-WC-A1).** S4 is that entry's split-fleet disclosure question for the owner.
  > **Provisional: chosen by the implementer; independent risk review approved with notes (round 2 addressed S1 to S4, round 3 R2-S1 and R2-N1 to R2-N4); the 0.5.99 replacement-role and death paths approved with notes by `dow-notes/release-0599/risk-review-645-wolf-cult-follows-agent.md` (S1, N1, N2, N4, N5 repaired; S4 for the owner); pending the owner.**
- **#645 F1: still not found as an owner-pending item.** As in 0.6.2, the nearest match is 645-SP-O2: a taxi passenger or craft captain sees the navigation of the ship they are aboard. Its state says F1 is done:
  > **Provisional; awaiting owner confirmation.** The independent risk review of 1114ef281 asked for F1 and F2 above, which are done.

### New in 0.6.3

- **596-A14: a facilitator replacement ends the stale claim of a player who dropped, never a kicked one.**
  > **Provisional: chosen by the implementer, pending the lane's independent risk review and the owner.**

  Stale: the review has run (see below).
- **596-A15: a retained craft stays where it is until its holder docks it.** Behaviour is unchanged; the facilitator re-dock is a follow-up.
  > **Provisional: chosen by the implementer, pending the owner.**

  Not stale. The lane's review read it on the branch, and the state claims no pending review.
- **666-A1: a P.D.F. relay's kept attempt is kept in the tab's session storage, and a kept Press relay keeps its Press choice after the Press closes.**
  > **Provisional: chosen by the implementer, pending the owner.** Independent risk review (Opus max) follows the lane's handback.

  Stale: the review has run (see below).
- **692-A1: a rate-limited facilitator instance list holds only that list, with no notice.**
  > **Provisional: chosen by the implementer, pending the owner.**

  Not stale. The lane review's section 2 found N3 handled and pinned; adding that is optional.
- **672-A1: a GM claim remembered across a reload waits for the member to read GM.**
  > **Provisional: chosen by the implementer, pending the owner.** Independent risk review (Opus max) follows the lane's handback.

  Stale: the review has run (see below).
- **691-A1: the game start and the demo store a fuel record with every docked shuttle unfuelled, and the demo gives its lone player the shuttle control a start would.**
  > **Provisional: chosen by the implementer, pending the owner.**
- **691-A2: a fuel refusal names fuel only where fuel would have allowed the request.**
  > **Provisional: chosen by the implementer, pending the owner.**

  The review state is not stale, but the chosen reading is imprecise. Review N4 (`risk-review-691-681-refusals-0603.md`, round 1 on `9c679b869`) found three resolvers that also attach the fuel reason where fuel would not help: Highwall at three or more operations, Blacksmith or Philia, and Ally on a third ship. Its repair is optional: mirror the Endeavour bound, or record the edge in 691-A2 as accepted. Neither is done at `fe5d5a6d0`.
- **681-A1: the copy guard reads the Functions text that the server stores for players, and lists facilitator-only text without guarding it.** It already exists at `fe5d5a6d0`, as the file's last entry.
  > **Provisional: chosen by the implementer; the guard's reach is an owner question.**

  Not stale in its state. Its chosen reading has a wrong count (see the proposal below).

### Stale review-state rows and their replacements

- **596-A14.** Replace the whole Review state cell with:
  > **Provisional: chosen by the implementer, pending the owner.** The lane's independent risk review requested changes on `c1e415c52` (B1: a kicked player could be given a replacement role that then stayed occupied); B1, N1 and N2 were repaired in this lane, and its round-2 re-read approved the lane with notes on `8696cb031` (`dow-notes/release-0603/risk-review-596-claims-0603.md`).
- **666-A1.** Replace the whole Review state cell with:
  > **Provisional: chosen by the implementer, pending the owner.** The lane's independent risk review (Opus max) found no defect in the relay and note request identity and approved the lane with notes on `96637d4c2`, and its round-2 re-read approved with notes on `d9a5c11a9` (`dow-notes/release-0603/risk-review-694-692-666-recovery-0603.md`).
- **672-A1.** Replace the whole Review state cell with:
  > **Provisional: chosen by the implementer, pending the owner.** The lane's independent risk review (Opus max) found no defect in the GM claim recovery, including the reload fix `1ecae6f0f`, and approved the lane with notes on `96637d4c2`, and its round-2 re-read approved with notes on `d9a5c11a9` (`dow-notes/release-0603/risk-review-694-692-666-recovery-0603.md`).
- **596-A13 (stale by omission).** Keep the current cell and append:
  > Its 0.6.3 additions were read by the 0.6.3 lane's independent risk review, which requested changes on `c1e415c52` for B1 only and approved the lane with notes in its round-2 re-read on `8696cb031` (`dow-notes/release-0603/risk-review-596-claims-0603.md`).

### Proposed 681-A1

681-A1 already exists at `fe5d5a6d0`, so no new entry is proposed. Two cells of the existing entry should change, and one row should be added. Each is in the file's own `| Field | Record |` format, and the entry stays the last in `docs/PRODUCT_MILESTONE_ASSUMPTIONS.md`.

**Bases.**
- The 0.6.2 copy review's N2 (`dow-notes/release-0602/review-660-681-copy-0602.md`) found that refusal lines in `functions/src` never reach players verbatim. Players read only the text the server stores where they can see it: maintenance step results, ticker lines and summaries. For refusal lines, the guard's value is hygiene for other readers (logs, native runners, the casting companion and any future client), and the owner decides its scope on that basis. None of item 9's 41 strings is read verbatim by a player (`691-681-refusals-0603/item9-table.md`).
- Lane 4's item 9 guard (`50be0fd4d` red, then `79d133743`) does three things:
  - it reads `functions/src` text the server stores for players;
  - it skips thrown refusals, error builders and log text, and excludes `actionAdmission.ts`, whose 152 hits are developer notes (review question 6);
  - it exempts the reviewed facilitator-only strings by listing them under `facilitatorWording.facilitatorOnlyStrings` in `config/player-copy-contract.json`.
- Review question 6 found the guard not weakened for `src/`, and stronger for newly reading Functions source.
- Review N5.2 found the record's count wrong. The lane added 6 entries holding 12 strings, not 16. At `fe5d5a6d0` the `functions/src` entries are 6, holding 12 strings: `boardingSecurityTeamCallable.ts` 1, `castingCompanionCallable.ts` 1, `commandReceipt.ts` 1, and three `index.ts` entries with 5, 3 and 1.
- The gap map's owner question asks whether the guard should also cover the refusal constants `LIVE_GM_INSTANCE_WORDING` and `GM_SEAT_RELEASE_REQUIRED` (`functions/src/index.ts`) and `ADMISSION_DENIALS` (`functions/src/commandReceipt.ts`).

**Where.** In the 681-A1 table, replace the Chosen reading sentence on the count, insert the Owner note row between "Effect and limits" and "Review state", and replace the Review state cell.

**Chosen reading, the replacement sentence** (the rest of the cell is unchanged):

```markdown
It lists the 6 reviewed `functions/src` facilitator-only entries (12 strings) in `config/player-copy-contract.json` without guarding them.
```

**Rows:**

```markdown
| Owner note | Refusal lines in `functions/src` never reach players verbatim: the client shows a fixed line per reason, and players read only text the server stores (maintenance step results, ticker lines, summaries). Guarding refusal text, such as `LIVE_GM_INSTANCE_WORDING` and `GM_SEAT_RELEASE_REQUIRED` in `functions/src/index.ts` and `ADMISSION_DENIALS` in `functions/src/commandReceipt.ts`, or the listed facilitator-only strings, would be hygiene for logs, native runners, the casting companion and any future client, not a player-copy fix. Item 9's 41 strings are each traced in `dow-notes/release-0603/691-681-refusals-0603/item9-table.md`; none is read by a player verbatim. |
| Review state | **Provisional: chosen by the implementer; the guard's reach (refusal constants and the listed facilitator-only strings) is the owner's call, pending the owner.** The 0.6.2 copy review's N2 (`dow-notes/release-0602/review-660-681-copy-0602.md`) set the premise. The lane's independent risk review approved the guard with notes on `9c679b869` (not weakened for `src/`; Functions source newly read; N5.2 corrected the string count) and approved the lane on `f1b54e125` in round 4 (`dow-notes/release-0603/risk-review-691-681-refusals-0603.md`). |
```

## Owner-gated product questions

- **P1, the disabled control floor.** Nothing changed for P1 in 0.6.3.
  - The question, from `dow-notes/release-0602/review-530-flake-0602.md`: should inactive controls that players read keep a legibility floor?
  - At `fe5d5a6d0`, `.cic-action-button:disabled` in `src/styles/cic.css` still uses `opacity: 0.4`, and that file is unchanged since 0.6.2. Its label therefore still paints at about 1.92:1 and 1.97:1 on the two grounds, and LOAD and UNLOAD SHUTTLE read about 2:1.
  - Lane 6, the disabled-floor lane, was owner-gated and not run. Lane 4 noted the disabled Macaw label at 11.52 px in passing.
- **#692 N8, the wait line on a view that is not live.** Nothing changed for N8 in 0.6.3.
  - The optional follow-up from `dow-notes/release-0602/risk-review-692-ratelimit-wait-0602.md` is still the owner's call: show the reconnect wait in seconds under the reselect instruction.
  - It would need the hold's retry time in the store; today the time lives in module state in `sessionService.ts`.
  - Lane 2's brief put N8 out of scope as the owner's call, and no handback or review records it as built.
- **#669, the candidate part revision writes.** Nothing changed for #669 in 0.6.3. No 0.6.3 commit names it, and the batch plan does not include it.
  - The issue is open. Its body has 0 unticked boxes and 11 ticked.
  - The 8 unticked boxes are in two 2026-12-04 comments:
    - 2 in the first: Phase 1 and Phase 2;
    - 6 in the second: the deploy-after rule; the `CANDIDATE_PART_REVISION_WRITES = true` flag; the rollback floor; version and changelog; rerunning the native Ring runner with a browser check of the split fleet; and the optional R2 pins.
  - The 0.6.2 closeout comment left it open, because no record shows the browser check or the R2 pins.
- **pako 3.0.3.** Nothing changed for pako in 0.6.3.
  - Making pako 3.0.3 a dev dependency for P637 gzip parity (#530) is still owner-pending, as the 0.6.2 record says.
  - It is carried from 0.6.1. The red `8b7889956` was reverted in `e6c2a3715`. `dow-notes/release-0601/handback-530-runners-0601.md` records pako's 508,029 bytes against the local 507,579.
  - `package.json` and the root lockfile are unchanged since 0.6.2, and neither names pako.
  - Lane 1's `bc1d3131a` records a 507-byte CI host gzip gap for the next calibration, against the 473-byte gap in the 0.6.2 record. It changes no baseline.

## Follow-ups

None of these is built here. Each is filed under its ticket. Ids are the ones the lane files use; a note a later round closed is not carried. Notes that claim a later fix were checked against the candidate `fe5d5a6d0`.

- **#686 (contrast module and guard; lane 1, `686-530-checks-0603`).**
  - **NAW notes** (`naw-review-686-530-checks-0603.md`):
    - N2: the line-box trim (`739deac2c`) has no negative control. Add a failing case at `line-height: 1` on a low ground inside the line box; consider not trimming below about 0.8 × font size, or naming the trim in the reading; correct the two records that credit the trim and the edge fix with the 3.56 readings. Confirm that lane 617 covers ink running over a neighbour's paint, or file it.
    - N4 (minor): the first `place()` runs before the `try`, so a throw after it saves positions could carry stale scroll positions to the next sample.
    - N5: guard holes shared with base (planted, not regressions): `(\d{1,3})`, `(\d+(?:\.\d+)?)` and named capture groups; luma weights as `.299` or integers; the WCAG offset split across statements; `rc['textContrast']`; a hand-built composite walked with `contrastRatio`; H8, a sample forged by spreading a real sample and overriding `layers`, the one hole that would give a wrong reading at run time; a concatenated format literal; `webkitTextFillColor` or svg `fill` reads; decoding with `sharp` or async `zlib`; `textless: !0` and mixed textless views. `\b2\.4\b` is broad (false findings only).
    - N9: three items stay open. The 681 GM-console scroll source (handback follow-up 4: trace what scrolled the console for one screenshot, in case a player sees the jump); the 666 cut-off line (see #666, F11); the range-wait F2 (see #596).
    - R2-N1: the through-paint drop (`render-contrast.mjs:970-974`) also discards attempt 1's plain reading, so a plain low-then-high ground passes on two readings without agreement and the low plain reading is not named. Drop only when the plain reading is at least 4.5 and name both readings, or delete the inner confirmation. Still open at `fe5d5a6d0` (line 971).
    - R2-N2: a restart after the page replaces the text loses the earlier low reading. Carry the readings in `stall` and name them in `pixelReasons`.
    - R2-N4: the N1 drop record (and the other reading records) names no text. Add the text colour or an element label so each record ties to its line.
    - Large-text inference (round 2, optional): the large-text log cannot show a re-read. Add a module flag that writes each record, or have the large-text test log `pixelReasons`, then rerun once.
  - **Handback items** (`handback-686-530-checks-0603.md`):
    - Follow-up 1, R1: the focus ring's cut check in `scripts/console-large-text.browser.test.mjs` should cover `overflow: hidden`, `clip-path`, `mask` and `contain` (lane 617's file).
    - Follow-up 3, item 7: run `scripts/render-contrast.browser.test.mjs` in CI. It needs a new CI step, a `.github/workflows/` change with review.
    - Round 2 gap: the through-paint confirmation's replacement reading is not named separately (folds into R2-N1).
  - **Classification table** (handback "Known failures classified"), status at the candidate:
    - 596 attack-stalls `sharedHeldNamesHolders`: copy, fixed by lane 3 (`71690ad0a`). Closed.
    - 596 range-wait F2 alertdialog: real, present on 0.6.2, a lane 596 harness follow-up. Open (see #596).
    - 692 "another element covers the notice": sampler false positive, fixed red-first (`7874a03d6`, `67f86fcd6`). Closed.
    - 666 line below the viewport at narrow phone with 200% text: lane 2's F11, script geometry. Open (see #666).
    - 681 WebKit `gm-wolf-history` 3.56 and the Chromium 1:1: sampler false positive, fixed (now under the agreement rule). The cause stays untraced (N9).
    - Blacksmith hold over 12 s: lane 1's own, fixed per view (`7fb3c7436`). Closed.
- **#530 (runners, CI time and emulator setup).**
  - **Release 0.6.3 (release agent):**
    - The deploy selector does not know `config/player-copy-contract.json`, so it selects every target, Firestore included, for any range that changes it (0.6.3 re-publishes byte-identical rules and indexes because of it). Teach `scripts/deployment-targets.mjs` that file (test-time copy guard configuration; no deployed surface).
    - `heavy-run`'s missing-file check splits every argument on whitespace, so a script path that contains a space is reported missing and the run exits 127 with no slot taken. The release's first S9 attempt failed this way for every run; the scripts were moved to a space-free scratch folder. Check each argument whole before splitting it into words, or document the limit.
    - Runner cleanup is unbounded in places. PC09 composed attack's `finally` keeps the process alive with `setInterval` while `f.cleanup()` and `f.db.terminate()` run, so a stalled emulator delete hung attempt 2 for 39 minutes after its dice miss was recorded (149 emulator lock-timeout warnings that run). The PC11 launch's Admin `recursiveDelete` likewise ran into its cleanup deadline once. Bound each cleanup and report a stalled one as cleanup-incomplete, never as a pass.
    - `test-pc10-8-capybara-sparse.emulator.mjs` writes `evidence.resume` only after its 2,000 ms allowance assertion, so a failure leaves no overshoot figure. Record `shiftMs` and the overshoot before asserting; whether 2 s is the right allowance under emulator latency is a separate question for the runner's owner.
    - Release S9 wrappers should name runners by their path from the repository root, since `heavy-run` checks path arguments from there (a `../companion/...` name relative to `scripts/` exits 127).
  - **Lane 1 NAW notes:**
    - N6: an evidence-write throw exits 0. Each PC10.3 runner's main evidence `writeFile` is uncaught; if it throws while teardown is clean, Node 22 exits 0 with no evidence file. Fix: `catch (error) { process.exitCode = 1; throw error; }` around the `try` body. Predates the lane.
    - N7: the Blacksmith render (`prompt-620-render-blacksmith.mjs:591-603`) and the 681, range-wait, 692 and attack-stalls renders exit 0 after a lost teardown: evidence is written before `boundedTeardown`, its result is ignored, and `process.exit(0)` follows a pass. Not weaker than 0.6.2.
  - **Lane 1 handback items:**
    - Follow-up 5: the PC10.3 all-player revise-count transient. `CivilUnrestGrievancePanel` reopens its team listener on an unchanged snapshot and hides Revise for that moment (UI lane; diagnosis only).
    - Follow-up 7: about 110 `dice-retry-*` folders in `$TMPDIR` predate the lane's clean-up fix and were left.
  - **Lane 2 handback item F10:** `pc10-3-reconnect-harness.mjs` stamps callable responses after reading their body, and a reload can leave an older resume in flight. Both #692 render workarounds live in lane 2's script; the harness belongs to the 686-530 lane.
  - **Emulator setup:**
    - Range-wait render setup failed twice on emulator row 4 (lane 1 runs 25 and 26, 03:54Z to 04:11Z): the second facilitator (`gm-b-webkit`) never joined; the Firestore emulator logged "Transaction lock timeout" in `resumeSession`, `getCurrentMemberSession` and other reads, then "Reconnect to the session first." No cause was found. The same render passed setup 3 of 3 on row 1 (base4), including with lane 1's whole head (lane 1 handback "Findings for other lanes"; gap map ~05:00Z and ~05:30Z).
    - Firestore emulator "Transaction lock timeout" while seating about 20 actors: range-wait setup on row 4 (above), and the 691 render's run 2 on row 1, where the HTTP fixture's `joinSession` returned INTERNAL ("10 ABORTED: Transaction lock timeout", after 18.9 s) while it seated 20 actors (lane 4 round 4 handback; gap map ~10:40Z). An S9 and render setup risk: record each occurrence, and retry setup only as the runner allows.
  - **Branch cleanup test 14 timing flake** (gap map 02:35Z and 03:31Z): CI 48913608201 attempt 1 on `d10f74568` failed at "Branch cleanup safeguards" test 14 (recovery-not-self-contained). The test sets `commandTimeoutMs: 150` (`scripts/branch-cleanup.test.mjs:604`), which also bounds the recovery-bundle restore fetch, because `scripts/branch-cleanup.mjs:1254` runs every git command under it. It passed on rerun. Fix: give the restore check its own bound, or have test 14 hang only the remote delete.
  - **CI verify time** (lane 7, `verify-budget-0603`):
    - Verify job split (handback "Split proposal"): run the large-text check and the ticker smoke, about 66% of the job, as parallel jobs, keeping `verify` as the required check; update `deploy.yml`, `scripts/verification-reuse.mjs`, the fingerprint and the release pipeline contract. A workflow change that needs a risk review. Also worth a ticket: why the large-text check grew 359 s (30%) in one batch.
    - NAW note 1: add a ≤90-minute ceiling (or pin 80) to the `verify` limit in the releasePipeline contract. At the candidate the test still pins only a floor (`src/releasePipeline.test.ts:1218`, `toBeGreaterThanOrEqual(80)`).
    - NAW note 2: the "about 52 to 61 minutes" wording understates the top; a full 0.6.3 run is at least about 63 minutes, so the 80-minute limit leaves about 15 minutes and the split should come soon; the roughly 75-minute closeout estimate is tight.
    - NAW notes 3 to 5: the policy's growth sentence leaves out the typography gate (+47 s); the handback's table marks PC10.1 "skipped" where it was not reached; the contract test's "private-repository runners" title is stale (optional).
    - The faster copy-contract scan is filed under #681 and #660 (R2-N1, R2-N2).
  - **Lane 8 NAW notes** (`naw-review-dradis-wait-0603.md`):
    - N1: Node 22's TAP reporter drops `cause`, so CI shows only the wrapped message; the `.catch` catches every error, so a closed page or crash reads as "showed nothing readable". Append the first line of `error.message`.
    - N2: a null session throws a TypeError at `nextAmbientDradisChange` before the intended message.
    - N3: "up or due within N s" misleads when a return is already up (N is the time until it ends).
    - N4: two comments disagree on when the fixture's `createdAt` is set.
    - N6: other fixtures with fixed creation times (`preparedSession` STAMP 2026-01-01, `DRADIS_ATTACK_SCENE`) keep the ambient hazard wherever a plot renders; none counts contacts exactly today.
  - **Lane 8 handback items:** follow-up 1, no layout check covers the DRADIS with an ambient return showing; follow-up 2, the session store is written 439 to 800 times in 20 s during stalls (harness cost); follow-up 3, the unaudited fixed-`createdAt` fixtures (same as N6).
  - **pako 3.0.3 as a dev dependency** for P637 gzip parity: still owner-pending, carried from 0.6.1.
- **#625.** Nothing new from lane 1, which did R2-N6 (`761bc8d70`) and R2-N1 (`a8ccb2075`). The batch plan's deferred items are carried below.
- **#596 (lane 3, `596-claims-0603`).**
  - **Risk review next batch** (`risk-review-596-claims-0603.md`):
    - X1: N1 is fixed for ranges only. The declaration step's warhead lookup and boarding (`reconcileWolfAttackBoarding`) still throw on an unreadable escape record, and the queued summary is lost with the transaction (handback follow-up 4).
    - X2, the kicked-record gaps (handback follow-up 6): a kicked record with no station pointer can still be given a replacement role, as before 0.6.3; the replacement panel lists kicked records; `replacementRoleIsOccupied` and `assignedWolfCommanderUidsFromPlayers` count them, so a role on a kicked record stays occupied and `releaseRole` cannot free it.
    - X3: a Gorgoneion Captain whose reconnect is pending keeps the range waiting with no way out in the app (the Captain role is itself a replacement role, and Kick needs a connected player). Predates the lane; now named.
    - X5 (round 2): dice locked while the XO is still at the console with their own record unreadable. The summary shows `targets-required` with no reason or note, because `lockEntitlementUnreadable` requires no operator at the console. The refusal text names the repair.
    - Round 2 minor: the server message "A kicked player cannot receive a replacement role." states a rule enforced only when the pointer is stale; harmless until X2 closes.
    - Round 2 cosmetic: rename the `useSupportWeaponsAtShortRange` test fixture so it does not start with `use` (the lint alias works).
  - **Handback items** (`handback-596-claims-0603.md`):
    - Follow-up 1, N7: send a real Leave (with its generation) in `test-pc08-boarding-carryover-http` and `test-pc10-8-capybara`, and add the native Press Officer row (takes the shuttle, uses Leave, Dione is destroyed, the shuttle parks). Both stages need redesigning.
    - Follow-up 2: retained-craft re-dock, building 596-A15's reading (a); needs a new custody callable with its own review.
    - Follow-up 5: the range-wait render should dismiss the GM survivor-threshold alertdialog before its sweep (F2; until then the render fails on that one refusal, as on 0.6.2); `pc10-7` should wait for the summary instead of reading it once.
    - Follow-up 7, the N2 unsupported fallback: the unsupported-branch fallback still names every unreadable escape record when the bundles fail for a cause nobody named.
    - Follow-up 8, the locked-dice copy: the escape-record section's last sentence ("The range then resolves.") holds for a pending range only; for locked dice, after the repair the console shows the lock-holder section. The round 2 re-read adds P3b: an entitled XO away from the console beside another unreadable record, where the range still waits on the XO after the repair.
  - **From lane 1's findings:** the range-wait script's `sweep` reads `result.problems` without handling `{ missing: true }` (line 196); the boarding-lapse render raised the "Wolf Communications Interception … failed-precondition" error notice during the long-range step (run 17), and its owner should decide whether the render should call that callable there.
  - **From lane 4's round 4 runs:** the GM range-section render defaults to WebKit 2359, which is not installed here; it ran with `PROMPT_596_WEBKIT_EXECUTABLE` set to WebKit 2336.
- **#691 (lane 4, `691-681-refusals-0603`).**
  - **Risk review notes** (`risk-review-691-681-refusals-0603.md`):
    - N4: 691-A2 says the fuel reason appears only where fuel would have allowed the request, but Highwall (three or more operations), Blacksmith and Philia, and Ally (a third ship) also attach `shuttle-not-fuelled` where fuel would not help. Mirror the Endeavour bound (pin change first) or record the edge in 691-A2.
    - N5.1: add a missing-fuel-record row for `6f72df3f5` (the relocation reader).
    - N5.2: the handback's "16 reviewed `facilitatorOnlyStrings`" is 6 entries holding 12 strings (record only).
    - N5.3: several test-only red commits were made seconds apart, so "watched failing" rests on the handback; the order and the failures reproduce.
    - N6: the consented-apply button's `aria-describedby` names one reason; join the ids as the request button does.
  - **Handback items:**
    - Follow-up 1, the Macaw allowance reasons: the Macaw repair's allowance refusals (two consoles on one ship, or two ships while fuelled) carry no allowance reason. At the candidate `macawRepair.ts` still throws plain `Error` for these in the repair path (lines 193 and 199); only the dismantling path carries `shuttle-allowance-used`.
    - Follow-up 3: M18 is equivalent (no action).
  - **The 691 render script (rounds 3 and 4):**
    - R3-N3: the new prompt-691 tests (`scripts/prompt-691-render-refusals.test.mjs`) run in no npm script and no CI step, and the guard would not see a destructured `{ join }`.
    - The `ba782d1cf` click retry: a transient misrouted click can pass on the retry and leaves only a notice. Round 4 prints the allowance counts in the summary and the `RESULT:` line, but a run that used an allowance still counts as a pass.
    - Round 3 note: the riot button moved about 120 px late after navigation on the Icebreaker Engineer's maintenance console in WebKit (the product's own layout shift, which the stillness wait hides from the render).
    - Round 3: run 27's "view left the page" was not reproduced in nine runs; its fit to the GM re-verify window is plausible, not a finding.
- **#681 and #660 (escape-record reasons and the copy guard, item 9).**
  - **Risk review notes:**
    - N2: an unreadable escape record is reported before lane 3's kicked line (`requireReplacementCandidate` runs first), so the facilitator repairs, retries, then gets the kicked line. Predates the lane; optionally pin the full order.
    - N3.1: "so this action is held" for a refused command; the action does not go through after the repair (same word as lane 3's N2).
    - N3.2: "Facilitator replacement roles" is the panel's `aria-label`; the visible heading is "Live adjudication / Assign replacement role". Show one name on screen.
    - R4-N2 (round 4): no test pins a rename made while the roster is blank; the line then shows the name the facilitator chose by (by design).
    - R4-N1 (round 4, information): the during-call row is a guard, not a red.
  - **Handback items:**
    - Follow-up 2, the old panel name in the server repair text: `ESCAPE_RECORD_REPAIR_REMEDY` (`functions/src/index.ts:4457-4458`) still says "the Assign replacement role panel of the facilitator console". Players never see it; the client and GM lines say "Facilitator replacement roles". Open at the candidate.
    - 681-A1 (owner): should the copy guard cover refusal constants and facilitator-only strings?
  - **Copy-contract scan** (lane 4 round 2 handback "Follow-up"; round 2 re-read R2-N1 and R2-N2):
    - A faster scan with the same coverage: a tokenizer that mirrors the parser's rescans, or splitting the real-tree scan by root. The parser is about 80% of the time.
    - R2-N1 (optional): the `REAL_TREE_SCAN_TIMEOUT_MS` comment should cite 727 files and 10.2 MB and the three CI durations (CI ran at 0.9 to 1.6× the contended local time, not up to 2.44×).
    - R2-N2: headroom shrinks as `functions/src` grows; 20 s is reached at about four times today's parsed source. The faster-scan work should take the three CI durations (1861, 2453 and 5006 ms) as its baseline.
    - CI has no `test:copy-consistency` step; `playerCopyContract.test.ts` is CI's only enforcement of the copy contract (gap map, lane 4 round 2 re-read).
- **#666 and #672 (lane 2, `694-692-666-recovery-0603`).**
  - **#666:**
    - F11 (risk review B4, item 18): the held-note reveal brings the notice into view, but in the held tab-return scenario at 320 px with 200% text the page above the workspace later changes height by 600 to 1,700 px and carries the notice off screen (WebKit `-final4`, Chromium `-final3`). Find the panel that grows or reserve its space, or re-reveal on resize for a short window. Lane 1's run 27 reports the same as "line ends at 868 below the 844px viewport".
    - With Send note mid-view at 200% text, the held notice ends 23 to 24 px below an 844 px view, and `nearest` leaves it flush with the bottom edge (layout, for lane 5).
    - F6: KP8 has no discard control for a kept Press relay; deliberate (666-A1), pending the owner.
    - F7: a member who reloads, edits the restored relay draft, then retypes the original sends under a new id.
    - F5: the NOTE-SENT-EVEN-SHOWN mutant survives (a stale "Note sent." at a later key change; near-equivalent).
  - **#672 (GM claim):**
    - B1 (F2): a rate-limited confirm list forgets a committed claim, so the sign-out names nothing and an orphan instance remains. Keep the pointer on a rate limit and retry after the hold.
    - B2 (P17): already GM through another device, then a reload right after Join as GM forgets the claim. Pre-existing.
    - B6 (F9): bound a cut claim's lifetime; it stays remembered until a leave, sign-out or new claim.
    - B8 (round 2 R2-1, Q6 and Q8): hand-edited storage can still block sign-out. Q6: an installed instance with a malformed id makes both sign-outs fail with `invalid-argument` (pre-existing). Q8: a hand-made `claimGmInstance` with no payload in restored `pendingCommands` throws before anything is sent, now also beside a well-formed remembered claim. Give the installed id the same check and guard or validate the queued payload.
    - F4: the server half of R2-a (release the claim a logout names; drop the uid from `visibleToUids`). Also deferred in the batch plan.
    - Handback item 21: lane 2 judges the WebKit reload box can be ticked (tracker action).
- **#694.**
  - B3 (F3): the "callback-only, no role check" bypass hangs the pin until the vitest timeout. Add a `queueMicrotask` break, or another bound, so it fails fast.
  - R2-3 (round 2, for the release, not a build): the pc10-3 reconnect runner's last pass predates #596's input changes, so the release S9 must run it.
- **#692.**
  - B5: the notice life timer (`CommunicationError.tsx`) clears whatever notice is current; make the clear identity-guarded.
  - B7 (W6): on closed server-fresh history, a tab return or `online` still sends a resume outside a hold. Pre-existing; apply the retry tick's closed check.
  - B9 (round 2 R2-2, optional): count the #692 render's WebKit reload noise only in a window after each deliberate reload.
  - F5: the LIFE-FIXED (no case pins the notice's end when the reclaim is slow) and N3-ANY-REFUSAL (equivalent today) mutants survive.
  - **N8, OWNER-GATED:** the cold-view wait line under the reselect instruction. Recorded; not changed.
  - **Coordinator not-a-weakening ruling on `f54533274`** (`coordinator-naw-release-items-0603.md`, item 2):
    - N-a: `layoutNotReached` never fails the run, in either version, so a run could measure fewer views than intended. Fail when fewer than all six standard view and motion pairs were measured.
    - N-b: promote the 200% text view from recorded to enforced once lane 2's F11 / #617 layout lands.
- **#617 (lane 5, `617-typography-0603`).**
  - **Round 5 re-read notes** (`review-617-typography-0603.md`):
    - R5-N1: keyboard focus on Settings stays hidden under the notice at 200% text (WCAG 2.4.11), pre-existing in 0.6.2 (90% covered then, 100% now in WebKit). A test-only `scroll-padding-bottom` as tall as the region's distance from the bottom left Settings 0 to 9% covered in WebKit.
    - R5-N2: phone landscape with browser bars (740x300, 800x300, 667x320) triggers the lift at default text; a 3rem strip covers the whole session row, including the session code and Settings. Neither the docs nor the gate sample these sizes. Add a case, decide whether covering the session code is acceptable, and scope the docs.
    - R5-N3: member stacked notices at 200% text open on the newest notice, so the station-loss heading starts scrolled out of view behind a newer airspace notice.
    - R4-N2: stacked notices on the facilitator's short-landscape console are not sampled (the facilitator cap overrides the #550 stacked rule there).
    - DRADIS covered by the facilitator notice (accepted trade-off, rounds 4 and 5): at 844x390 the 48rem notice covers the compact DRADIS and hold timer until dismissed. No cheap layout keeps it clear with a real margin. Next batch options: a shorter short-landscape #692 heading (a copy change), or move the compact DRADIS out of the notice's corner.
    - Round 5 nit: `publishHeaderMetrics` writes `--app-header-height` before reading the status rect, forcing one synchronous layout per header resize.
    - Carried from rounds 3 and 4: a facilitator with no name, not live, reads "FACILITATOR // LAST REPORTED // LAST REPORTED // VERIFY LIVE AUTHORITY" (`primaryStatusModel.ts:141`, `:154`; still at the candidate); at 200% text in short landscape the whole header passes the screen.
  - **Earlier rounds, still open:**
    - Round 1 N2: the hold small line is 0.6rem (9.6 px) everywhere; tie it to the plot's width (`cqi`, 0.6rem minimum).
    - Round 1 N4 (for the release typography review): corner notices no longer grow with large text on phones (14.08 px at 320 px with 200% text).
    - Round 2 R2-N1: a pointer click on notice text focuses the region, so `:focus` gives it pointer events and the gaps catch clicks until focus leaves; `:focus-visible` would limit it (needs a WebKit keyboard-scroll recheck). Still `:focus` at the candidate (`src/index.css:3177`).
    - Round 2 R2-N2: the receipt size bound is asserted only at 320 r32 and passes vacuously if its selector matches nothing; add a non-empty assertion.
    - Round 2 R2-N4: the 15rem fit threshold rests on a 4-tag fixture; a fuller fleet may split sooner.
    - Round 1 next batch 5 (N6): measure `a.cic-text-button` and `Link.cic-text-button` targets everywhere (the docs were narrowed).
  - **Handback items** (proof gaps):
    - Distant plot contacts' contrast is not measured (`div.contact-plot` opacity and mask are refused by the module).
    - The Endeavour upgrade controls are not rendered (no fixture path in the gate).
    - Flaky gate checks: the Chromium `openGmFleetDradis` 20 s timeout under a slow dev-server compile (lane 8 fixed the clock-dependent cause only) and the WebKit 1.7% white-layer bleed (probably the clock tick).
    - Optional: receipt times could drop their seconds.
  - **From lane 4's handback (follow-up 5):** the Blacksmith eyebrow is 8.96 px at desktop and short landscape with default text; the disabled Macaw button label is 11.52 px; the smallest GM replacement panel text is 10.56 px.
  - **Product question P1, OWNER-GATED:** the disabled `.cic-action-button` label floor (about 1.9:1). Lane 6 (`617-disabled-floor-0603`) did not start. Recorded; not changed.
- **#669.** Its 8 unticked boxes are still open; the owner decides whether to accept them and close it.
- **Carried from the 0.6.3 batch plan (not attempted).** From `batch-plan-0603.md`, "Deferred" and "Proposed new candidates":
  - #530 N-7: a 1-slot waiter holds back a 2-slot waiter; it resolves when the slot frees.
  - #686: the #692 poll skipping sampling (optional, costs time only); a shared render evidence header refusing `worktreeClean: false` (once the module settles); the guard scanning `src/` and `functions/src` (jsdom computes no colours, so low risk).
  - #625 R2-N2, R2-N3 to R2-N5, N3, N4, N5 and an explicit row 6 refusal: coordination-tooling hygiene; none failed, and the docs warn about a lone local ref.
  - #694 N4 and N6: the reviewer found no change needed.
  - #692 N4: a direct send overtaking the queue is bounded by revision guards and the 15 s queue expiry.
  - #666 R3-b, R2-f and the status-anchor pin: optional per the reviewer.
  - #666/#672 R2-a server half: an `index.ts` change that needs a risk review (see #672, F4).
  - #672 amnesty re-read after an outdated read: a decision item with an existing pin and no reported harm.
  - #596 follow-ups 2 and 5: a parked craft's custody entry naming its departed holder (display only); a range held on a record has no table settlement or Re-check (needs a design).
  - #596 carried from 0.6.2: the relocation, Commander and Militia pending-wait section; the server summary field for fixed targets; airspace O1; the 10-run stall soak; 0.6.0 R2-N3 to R2-N7; two facilitators settling at once; #624 remedies; whether a settlement refusal clears typed input.
  - #660 C5 order row and the courier row consolidation (review N3, N5): only if that order matters. #660 carried from 0.6.2: R2-N2, R2-N3, R2-N4, N4, A3, the `requireMaintenanceRoleAuthority` branch, the Endeavour undocked reason and the `shipActionClosureRefusal` audit; each needs its own risk review.
  - #691 review N6, N7 and N9 (0.6.2): accepted by the reviewer.
  - #589 N3, N5, N6, N7, F1, F2, F3 and F4: no player-visible outcome; F2 and F4 go together once the rollback floor is at least 0.6.2, after N3's pin.
  - #617: star chart node targets (needs a 3D design change); the Gorgoneion offline check (a fixture gap).
  - #666 resume items (server-side fenced resume, unbounded resume waits, the reload blip, the demo hold, the runner flag) and #530 remaining items (load-failure reproduction, render-gate spread, the shared Chromium launcher, the Linux container command, Base runner choices, bare-timestamp waivers, launch races, the dial-panel flake), carried from 0.6.2.
  - #645 follow-ups (owner rulings and the server-side raw values).
  - Proposed new candidate, not created: engineering dismantling and the repair allowance (#691 handback 7, review N8). Blacksmith, Philia, Chacau and Ally dismantling either uses the repair allowance the panel describes, or the panel stops saying so; check the rules table first.

## Release validation

All checks ran locally, with Node 22.12 on macOS, in the release worktree on emulator row 1. Every heavy step ran through `scripts/heavy-run.mjs`: a slot in the repository's default `heavy-slots` folder, a 1-minute load under 8, and `nice -n 19`.

- **CI mirror:** steps 03 to 44 ran on `fb7c0849c` (the changelog commit), between 10:32Z and 11:37Z.
- **P637 rerun:** on v33, on `8b085d969`. The two later commits add only the P637 baseline (`038b98ad1`) and the assumptions doc (`8b085d969`).
- **S9:** ran on `8b085d969`.

**Coordinator checks repeated here.**

- `npm run ci:fingerprint` matches `5b9c5dc2…a493b` on `32e0867a7` and in the mirror. That is the value lane 7 recorded with its workflow change; a version-only bump leaves it unchanged.
- The deploy selector, run on `fb7c0849c` and on the final head, is recorded under [Deploy and rollback](#deploy-and-rollback).

**`npm run lane:evidence -- origin/main`**

On `8b085d969` the merge base is `ce77a5bc2676`, with 337 commits. The output is in `validation-logs/lane-evidence-8b085d969.txt`. The mirror's step 43 on `fb7c0849c` (335 commits) gave the same result.

| Section | Result |
|---|---|
| `proofs:affected` | PASS. It lists 90 runners and names 73 untraced writes, 18 files not analysed and 19 client files to judge by hand. Every runner ran, or is waived, in the S9 record below |
| Private source seven-word runs | PASS: 0 runs in the added lines and commit messages |
| Commit messages | PASS: 337 commits, no closing keywords or attribution lines |
| `git diff --check` | PASS |
| Existing tests modified | PASS: 234 existing-test changes, each in a test-only commit for its lane's not-a-weakening or risk review |
| Overall | `RESULT: PASS` |

The record commit adds only documentation. The final head's run is in the handback.

**CI mirror** (every `verify` step, in CI order):

| Step | Result |
|---|---|
| Typography release gate | 14/14 |
| Proof preflight | passed |
| PC10 base proofs | 22/22 |
| Branch cleanup, deploy batching, local CI handoff, auto-merge, tooling contracts | 39/39, 32/32, 85/85, 108/108, 86/86 |
| Roadmap, prompt tracker, coordination docs, threat model | current (751); 68/68; passed; 9/9 (8 threats, 12 controls) |
| CI fingerprint, copy consistency | match (`5b9c5dc2…`); passed |
| Lint, lint scripts | 0 errors (23 warnings, none new); 0 problems |
| Unit | 486 files, 5,804 tests |
| Functions | 325 files, 7,898 tests |
| Rules | 10 files, 248 tests |
| Casting build, built-site gate, font consistency | rc 0; passed; 69/69 |
| Red alert browser, PC10 base browser | 1/1; 12/12 |
| Typography browser | passed (56 PC01 cases, 7 surfaces, 8 Voyage renders, 4 viewports, both motion profiles) |
| Cycle briefing browser | 6 renders, 2 held 200% scroll checks, 6 GM access reach checks |
| Site access browser | 10/10 |
| Console large text (`CONSOLE_TEXT_REQUIRE_WEBKIT=1`) | **324/324, WebKit: 131 ran, 0 skipped**, 2,263 s; no Fleet DRADIS timeout; no leaked Vite folder |
| Console notices | 1/1 |
| Ticker browser (release-critical smoke gate) | 47/47 (the smoke cases, and the normal and reduced lifecycle proofs), 760 s |
| P637 render performance | **failed on v32** (raw 1,876,438 against 1,870,557), as CI did on `fe5d5a6d0`. Recalibrated to v33 in `038b98ad1` (see [Release metadata](#release-metadata)); **passed on v33** on `8b085d969` (`baselineVersion` 33) |
| Bundle size, Functions build, Functions artifact | passed; rc 0; verified |
| PC10.1 emulator (`test:pc10-1:emulator`) | 5/5 |
| `git diff --check origin/main HEAD`, PC11 live base contract | clean; 20/20 |
| Dismantling words, phone scenes (WebKit required) | Chromium 9 ran, WebKit 9 ran, 0 problems; the same |
| PC08 scene layout | 2/2 |
| `tsc -b` (typecheck) | rc 0 |

The console large-text gate ran all 324 cases with WebKit required. Lane 8's DRADIS fixture wait (#530, `232a058dd`) is in place, and the 0.6.1 and lane 8 Fleet DRADIS timeout did not recur.

**CI on the pull request** is recorded by the coordinator. This record does not claim it.

**Native proofs (S9).** S9 ran on `8b085d969`, between 11:39Z and 18:18Z, one run at a time on emulator row 1 through `heavy-run`. There were 97 runs, and 90 of them passed.

- Every failure was diagnosed before any rerun.
- The four reruns all passed.
- Three render failures were not rerun. Each matches an item in lane 1's "Known failures classified" table, and each is deterministic.
- Logs are in `dow-notes/release-0603/release/validation-logs/s9/`.

The wrapper scripts are in `dow-notes/release-0603/release/s9-scripts/`. They ran from a copy in a path without spaces; see Machine notes.

| Runner | Result | Time | Notes |
|---|---|---|---|
| PC10 split Wolf attack, PC10.5 attack with unheld craft, PC10.7 Battle Sheet Admiral | pass | 113 s, 50 s, 51 s | — |
| PC10.3 reconnect | **pass, exit 0** | 76 s | 3/3; the log has no "Transaction lock timeout" abort this time |
| PC10.3 all-player disconnect | pass | 209 s | 2/2 on the first run (the 0.6.2 L3.2 count transient did not recur) |
| PC10.3 projection reconnect, station loss, attack reconnect | pass | 44 s, 99 s, 84 s | 10 files / 23 tests; 3/3; 1/1. Teardowns read: the emulators shut down with no lock-timeout abort |
| GM facilitator responsibility, Ring (PC10.6 V1) | pass | 111 s, 65 s | — |
| PC07 full attack HTTP, clock HTTP, unavailable EO and Press, split HTTP | pass | 63 s, 21 s, 129 s, 36 s | — |
| PC09 positive (ordinary return rebuild) | pass | 228 s | First attempt; no dice retry |
| PC09 authenticated recovery | pass | 282 s | One dice retry the runner allows (attempt 1 of 4: "the P.D.F. Short Range dice destroy at least one fighter" not met). One non-fatal lock timeout (see below) |
| PC08 boarding, PC08 DRADIS shuttle airspace HTTP | pass | 60 s, 451 s | — |
| PC11 launch | fail, then **pass** | 270 s, 92 s | See "PC11 launch, run 1" below |
| #596 must-runs: PC10.7 craft, PC08 composed attack, PC06 demo, PC06 maintenance refuel | pass | 52 s, 161 s, 20 s, 10 s | — |
| Base game | pass | 2,597 s | — |
| Capybara default, Capybara STAYS | pass | 2,363 s, 2,144 s | — |
| PC10.3 role reassignment | pass | 61 s, 60 s | Always run, and again in the affected list |
| #596 attack stalls, GM range section, boarding lapse, docked craft panel, boarding settlement renders | pass | 449 s, 704 s, 913 s, 164 s, 907 s | 84, 144, 108, 24 and 60 views; lowest 7.69, 6.12, 6.14, 6.34 and 6.6. Lane 1's stricter sampler (`scripts/render-contrast.mjs`) was used throughout |
| #596 range-wait render | **fail, known, not rerun** | 1,766 s | See "#596 range-wait render" below |
| #692 rate-limit wait render, Chromium and WebKit | pass | 168 s, 167 s | See "#692 rate-limit wait render" below |
| #666 note-relay render, Chromium and WebKit | **fail, known, not rerun** | 71 s, 76 s | See "#666 note-relay render" below |
| #691 refusals render | pass | 637 s | 60 views, lowest 6.12 |
| #620 Blacksmith render | pass | 375 s | All 12 recovery views 7.74, no problem, layout legs in both motion profiles (0.6.2 failed this twice under the cycle transmission) |
| #620 Ally, Chacau, Philia, Endeavour field-upgrade and Macaw renders | pass | 4 to 6 s | Phone, desktop and short landscape, full and reduced motion |
| #681 GM Wolf clue render | fail, then **pass** | 340 s, 690 s | See "#681 GM Wolf clue render" below |
| Companion Firestore boundary | not run, then **pass** | 0 s, 13 s | See "Companion Firestore boundary, run 1" below |
| PC09 composed attack | pass on attempt 3 | 2,979 s | See "PC09 composed attack, attempt 2" below |
| PC10.8 Capybara sparse | fail, then **pass** | 163 s, 213 s | See "PC10.8 Capybara sparse, run 1" below |
| The other 44 `proofs:affected` runners | pass | 10 to 715 s | See the list below |

The other 44 `proofs:affected` runners, all passing:

- **Command receipt:** the three Functions emulator files, 109 tests.
- **Single runners:** PC09 P-station producer auth, #617 live large text, #623 contention, #666 player release on clear, GM P.D.F. news relays, ticker live short landscape, PC05 jump concurrency.
- **PC06:** fleet groups, Gorgoneion support, jump system, mission transaction, scout taxi, Starlight refuel, Voyage host sync, Voyage maintenance.
- **PC07:** airspace, maintenance matrix, member history, navigation, normal UI.
- **PC08:** tour session recovery, Union shuttle.
- **PC09:** aftermath branches, crisis election, deduction prelude, DRADIS recovery, Executive workspace, threats, Voyage hooks, Wolf agent detector.
- **PC10.1:** explorer discovery, scientist.
- **PC10.2:** attack scrap, Boa reclamation, wing mission.
- **PC10.3:** mission privacy, mission reconnect, private audiences, stale actions.
- **The rest:** PC10.5 station, PC10.6 Nebula, PC10.7 base sparse, PC10.8 Capybara isolation.

### Failure details

**PC11 launch, run 1.** The status was `PC11_THREE_ACTOR_TRADE_PHILIA_CLEANUP_INCOMPLETE`, but the gameplay disposition was PASS, with 11 of 11 claims.

- Gameplay took 65 s, against the 180 s target.
- The harness's own Admin `recursiveDelete` of the session then ran until the cleanup deadline: the 253,393 ms cap minus 1,500 ms.
- The browsers had closed, the root records and join code were deleted, and the launcher's ports were closed.
- The release adds no Firestore trigger or transaction under `functions/src`.
- The diagnosed rerun passed: 11 claims, 73.8 s including cleanup, with the session deleted.

**#596 range-wait render.** All 156 views measured had no problems, and every check was true. The sweep stopped where the sampler refused the GM boarding-lapse line: "h2#population-alert-title, section.unrest-alert__panel, div.unrest-alert covers the text".

- This is lane 1's row "596 range-wait, F2 alertdialog", already present on 0.6.2: the population alert covers the line.
- The script needs to dismiss the alert first; that is a next-batch item.

**#692 rate-limit wait render.** Each actor measured 5 of 6 view/motion pairs with 0 problems. The short-landscape reduced-motion pair was "not reached", because the wait ended first. That is exactly the coordinator's N-a, which is carried under #692.

The reported, unenforced 200% view (N-b) records, at narrow phone with 200% text:

- member: "notice top 477 is under the header, which ends at 675";
- facilitator: the header ends at 1,078 (full motion) and 1,169 (reduced motion).

This is lane 2 F11 / #617, and the typography review will look at it.

**#666 note-relay render.** There was one problem in each engine: held note at narrow phone with 200% text, "line ends at 868 [867 in WebKit] below the 844px viewport". The held note was stored once in each engine.

This is lane 1's row "666, a line below the viewport at narrow phone with 200% text", a known next-batch item for lane 2 F11 and lane 5.

**#681 GM Wolf clue render.** Run 1 measured 21 views, lowest 6.34. On the 22nd view (WebKit, desktop, 200%, receipt), the sampler refused: "none of the text is painted on screen".

- This is not in lane 1's table.
- The nearest item is lane 1's open follow-up 4: what scrolled the GM console in WebKit is not traced.
- The rerun passed: 50 views, lowest 6.29, the same as 0.6.2. In the rerun, that view read 6.34 with the receipt's top at −472 px.
- Both runs record the known "words split across lines" entries for machine ids and timestamps (#617 N3).

**Companion Firestore boundary, run 1.** It exited 127 in 0 s and nothing ran. This was my wrapper's runner path, not a test result; see Machine notes. The rerun passed 3/3.

**PC09 composed attack, attempt 2.** The runner allows dice retries.

- Attempt 1 missed "fighter-build: needs 2 authentic open capacity slots".
- Attempt 2 missed "the AEGIS stores still cover printed full rations after the attack's Storage damage". Its child process then hung in its `finally` cleanup:
  - it was silent for 39 minutes at 0% CPU, with its browsers already closed;
  - the Firestore emulator's debug log for the run held 149 "Transaction lock timeout" warnings, the last at 16:41:34Z.
- At 17:20:41Z I stopped that one child, a process of my own run. Its miss was already recorded, so the runner started attempt 3, which passed. Nothing about the check changed.

**PC10.8 Capybara sparse, run 1.** It failed at "The resumed window is the held remainder, not a restart.", which allows 2,000 ms over the 50,795 ms remainder. A restart would overshoot by about 49 s.

- The Recycler's `resumeSession` took 2,091 ms, and a second one 3,134 ms.
- The release changes no clock-hold code.
- The rerun passed every check.

**Every `proofs:affected` runner ran.** `proofs:affected` on `fb7c0849c` lists 90 runners:

- 83 ran in the lists above;
- the three Functions emulator test files ran inside command receipt;
- the two PC10.1 runners `test-pc10-1-candidate-discovery` and `test-pc10-1-fieldwork-reload-reconnect`, with `test-pc10-scientist-fieldwork`, ran as CI mirror step 35 (`test:pc10-1:emulator`, 5/5);
- `scripts/proofs-affected.mjs` is the tool that lists the runners, not a runner.

**"Transaction lock timeout" occurrences** (the brief asks for each one, with its row and step). All were on row 1, and none happened in setup.

- **PC09 authenticated recovery:** one non-fatal Functions abort during the Wolf attack range step, while a member's `resumeSession` took 18.9 s.
- **#596 range-wait render:** one non-fatal abort during the reconnect legs (`resumeSession` 17.5 s).
- **PC09 composed attack, attempts 1 and 2:** 9 Functions aborts in the run log and 149 emulator warnings, followed by attempt 2's cleanup hang.
- **PC11 launch run 1:** no lock-timeout text, but the same cleanup stall.

No run failed in setup, and none needed a setup retry.

**Temp folders.** After the runs, no `*-vite-*` or `playwright_chromiumdev_profile-*` folder was left in `$TMPDIR`. I deleted the 25 `proof-test-*` and `proofs-affected-*` folders whose creation times match this release's CI mirror (10:32Z) and its two PC11 launches. I also deleted the two `/tmp/pc11-r0603-*` evidence folders, after copying their results into the notes. The other agents' folders were left in place.

**Emulator row.** Row 1 was released with `npm run emulators:configure -- release` after the last run.

### Machine notes

- **A full unit run outside `heavy-run`.** One unit run in this release ran outside `heavy-run`, by mistake.
  - What happened: a zsh glob in a focused `npx vitest run --project unit $F` command matched nothing, so `F` was empty and the command ran the full unit suite (486 files, 5,804 tests, all passing) without a heavy slot.
  - The coordinator was told and asked that it be recorded here.
  - Every other heavy step went through `heavy-run`.
- **The S9 scripts moved to a path without spaces.** The first S9 attempt exited 127 on every run, with nothing started and no slot taken.
  - Cause: `heavy-run`'s start check (`missingFiles`, new in lane 1, #530) splits every argument on whitespace. The wrapper lived under `dow-notes/`, whose path has spaces, so the check reported a fragment of it as missing.
  - Fix: the scripts were copied to a session scratch folder with no spaces; the failed attempt's logs are kept under `validation-logs/s9/attempt0-heavy-run-127/`.
  - The same check later stopped the companion Firestore boundary run. My wrapper named that runner `../companion/…` relative to `scripts/`, and the check rightly resolves paths from the worktree root, so it found nothing there. The wrapper now accepts a root-relative runner, and the rerun passed.
- **One hung child process stopped.** At 17:20:41Z I sent SIGTERM to PC09 composed attack attempt 2's child (pid 46033), a process of my own run. It had recorded its dice miss and then hung in cleanup for 39 minutes. No other process was stopped.
- **Load.** A start's 1-minute load stayed under 8. One reading of 28 was taken at the end of Capybara default; the next start waited for the load to fall, as `heavy-run` does.

## Proof gaps

- **Deployment and live behaviour.** Everything above is local. The 0.6.3 deployment, its "Verify deployed surfaces" step and gameplay on the live site are not verified by this record. Neither is the pull request's CI, which the coordinator records.
- **#596 range-wait render: the GM boarding-lapse line is still not seen.**
  - The render failed again on the population alert that covers the GM console. Lane 1's stricter sampler now names the cover instead of reading 1.09:1.
  - The fix is unchanged from 0.6.2: dismiss the alert first, in lane 3's script, under a not-a-weakening review. It is a next-batch item.
  - The line's text is read from the DOM (`lapseLineOnGmConsole-chromium` passed), and the separate boarding-lapse render passed.
- **#666 note-relay render at narrow phone with 200% text.** The held note's notice line ends at 868 px (867 in WebKit) on an 844 px viewport, so the line is below the fold after the held tab-return. This is lane 2's F11 and lane 5's #617 item for the next batch. The other views in both engines are clean, and the note was stored once.
- **#692 render.** Following the coordinator's ruling (`coordinator-naw-release-items-0603.md`):
  - N-a: the short-landscape reduced-motion pair was "not reached" in both engines and both roles, so 5 of 6 pairs were measured, and the run still passes. The next batch should fail the run when fewer than six are measured.
  - N-b: the 200% view, which is reported but not enforced, shows the notice starting under the header (top 477 against a header ending at 675 for a member, and at 1,078 and 1,169 for the facilitator). It should be promoted to enforced once lane 2's F11/#617 layout lands.

  Both are carried under #692.
- **#681 render, WebKit, desktop, 200% text.** Run 1 refused one receipt view because no text was painted on screen. The rerun read it at 6.34 with the receipt partly scrolled above the viewport. What moves the GM console in WebKit is still not traced (lane 1's follow-up 4, still open).
- **Cleanup stalls against the Firestore emulator.**
  - Two runs stalled in their own cleanup after gameplay or a dice miss had been recorded: the PC11 launch's Admin `recursiveDelete`, and PC09 composed attack attempt 2's `finally` (`f.cleanup()` / `f.db.terminate()`, with no bound).
  - The composed attack run's emulator logged 149 lock-timeout warnings.
  - Neither touches product code, and both reruns passed. A runner without a bounded cleanup can hang a release run; this is a #530 follow-up.
- **PC10.8 Capybara sparse, 2 s allowance.** Run 1 exceeded the runner's 2,000 ms allowance on the resumed window while `resumeSession` took 2.1 to 3.1 s. The runner records its numbers only at the end, so the overshoot is not known (#530 follow-up).
- **The deploy selector does not know `config/player-copy-contract.json`.** So it selects Firestore, although rules and indexes are byte-identical to 0.6.2 (see [Deploy and rollback](#deploy-and-rollback)).
- **Owner-gated.** These stay with the owner:
  - P1, the disabled `.cic-action-button` at about 1.9:1;
  - the owner-provisional assumptions above;
  - #692 N8;
  - #669's unticked boxes;
  - pako 3.0.3.
