# Release 0.6.2 execution record

Integration branch `integration/release-0602-20261210` at
`f2d17329ce08ecf12d623303d8138d88faa20d6b`, cut from the 0.6.1 integration head
`16a178e85` and merged with `main` at 0.6.1 (`eb25e233d`, as `c9a0f11b9`).
The release branch `release/0.6.2-fixes` is cut from that head and adds the
version, the changelog entry, the 596-A11 and 596-A13 review states,
the P637 baseline v32 and this record; see [Release metadata](#release-metadata).
GitHub issues remain the authority for each ticket's definition and state;
this record holds the evidence that does not fit an issue comment.

Deployment verified: 0.6.1, Deploy run 48683026772 (Hosting and 177 Functions in 19 batches, no Function deleted, no Firestore rules or indexes; "Verify deployed surfaces": "Deployment verification passed." at 2026-12-11T01:07:11Z), live build-version 0.6.1

The rollback floor for this release is 0.6.1, the merge on `main`
`eb25e233d` (PR #693). Its Deploy run 48683026772 succeeded at
2026-12-11T01:07:16Z (push trigger; it reused the pull request verification
run 48675190431, which tested the same tree `a3ccf2de8`). The live
`build-version.json` read `{"version":"0.6.1"}` at 2026-12-11T05:43:44Z.

The lane handbacks, the independent review files and the native run logs are
session working files outside the repository; their findings and repairs are
summarised here. Evidence is local (callable and domain tests with Firestore
doubles, the rules emulator, Auth, Functions and Firestore emulator runs, unit
and UI tests and headless rendered checks in the real app shell) unless stated
otherwise. Exact-commit CI, deployment and live-site gameplay are not part of
this record.

## What players get

The seven changelog lines below are the reviewer-checked lines in `src/changelog.ts` at `ecb3d376b`. Each bullet says no more than its line.

- **Notes and news relays are not posted twice after a lost reply (#666, #672).** Suppose the fleet link drops while a fleet note or P.D.F. news relay is on its way, but the server's reply still arrives. The console then clears the draft, and shows a relay as relayed. If the reply is lost or cannot be confirmed, the console says the note or relay may not have been sent. After that, sending it again unchanged does not post it twice:
  - even if the member's role ends meanwhile;
  - for a relay, even after leaving the console and coming back without reloading. The relay also keeps its Press choice.

  If the server reports a problem with a relay, the console says so and keeps the draft. An edited draft waits until the earlier one is sent unchanged, and the console quotes it. A facilitator no longer ends up with the facilitator console if their access expires while they are joining as facilitator, or if they revoke it while that join waits offline. Renewing access during a join, without revoking it, keeps the join.
- **A player who used Leave session or Disconnect no longer keeps a shuttle whose ship is destroyed (#596).** If the ship is destroyed while they are away, the shuttle docks at another ship or is lost with its ship. Settings tells a shuttle holder this before they disconnect. The facilitator console now says what holds a Wolf attack range:
  - an AEGIS maintenance record or a support state it cannot read;
  - two players sharing a Miner, Recycler, P.D.F. Colonel or Dione Engineer role, each shown as connected or reconnect pending.

  It also names every support holder a range waits on. The line names those four roles only. The 596-leave round-3 re-check (R3-N2) records that two Gorgoneion Captains still name nothing.
- **First-cycle shuttle and ship actions no longer fail before maintenance (#691).** In the first cycle, before anyone has begun maintenance:
  - an engineering shuttle can repair its first ship;
  - Highwall and Endeavour can use their unfuelled actions.

  Before, these failed with "Another command won this update".
- **A rate-limited reconnect keeps the console in session (#692).** If the console reloads too often and the fleet link briefly refuses to reconnect it:
  - the console stays in session;
  - for the whole wait, it shows a notice that no reload is needed;
  - it reconnects by itself when the wait ends.
- **A facilitator who joins just after opening the app reaches the facilitator console (#694).** Before, they were offered the join again after the server had already accepted it. The line promises neither "always" nor "at once". The review's round 2/3 answer 4 supports "now reaches the facilitator console" and says the evidence does not support either stronger word.
- **Large text on a phone: the Jump Drive badge and the amnesty panels fit (#617).** The Jump Drive's DESTINATION LOCKED badge now wraps onto two lines instead of being cut off. The Wolf Commander's, captains' and facilitator's amnesty panels show their whole choices and words without scrolling sideways.
- **Facilitators on a narrow phone: the Settle boarding headings stay inside the hold (#617).** The Settle boarding form's headings now wrap inside the Wolf attack hold instead of running past its edge.
- **Not player-facing:**
  - **#589 and #669:** server payload only. The client already ignored the removed Station fields; its only change is a comment (589-669 handback, "Proposed changelog line").
  - **#660 and #681:** the escape-record message is never shown to players. The client maps callable refusals to fixed lines in `src/lib/commandErrors.ts`; NAW B1 for the 660-681 lane says "old and new clients behave alike". The facilitator console's identity headings are facilitator-only wording.
  - **#625, #530, #686, #685 and #684:** tooling, tests and documentation.

## Release metadata

| Commit | What |
|---|---|
| `85a83049b` | `package.json` and root lockfile 0.6.1 → 0.6.2. `npm run ci:fingerprint` still matches `091f3ea3…` (a version-only bump leaves it unchanged), so no fingerprint commit; no 0.6.2 lane changed a `POLICY_FILES` entry (the gap map records the fingerprint unchanged at `77050b05b`, `2ae12fc1b` and `f2d17329c`) |
| `ecb3d376b` | `src/changelog.ts`: the 0.6.2 entry, the seven reviewer-checked lines of `changelog-draft-0602.md` verbatim and the unchanged progress line; the 0.6.1 entry is frozen under its version. `npm run test:copy-consistency` passed; the 13 changelog, copy-contract and progress test files, 351/351 |
| `ace1d7c42` | `docs/PRODUCT_MILESTONE_ASSUMPTIONS.md`: 596-A11 and 596-A13 record the 596-leave lane's round-3 re-check (APPROVED WITH NOTES on `b7fd3109d`) and stay pending the owner. At `f2d17329c` their review states still read "pending its re-check" and "Pending the lane's independent risk review" |
| `04f2c0def` | `config/render-performance-baseline.json` v31 → v32 and `docs/RENDER_PERFORMANCE_BASELINES.md`: the P637 landing bundle limits become 1,870,557 raw and 511,978 gzip bytes. The casting build of `ecb3d376b` measured 1,869,057 raw and 510,005 gzip (37 chunks, largest 352,736), which failed v31 raw by 3,645 (and would have failed CI's gzip by 243); growth over `eb25e233d` is 5,145 raw and 1,743 gzip: `index` +2,519, `session-firestore` +1,521, `session-runtime` +854, `SessionWaiver` +251. Rule as before: the local casting figure plus the 473-byte CI host gzip gap plus 1,500, and raw plus 1,500. Configuration and documentation only; see [Release validation](#release-validation) |
| the record commit | this record, and `docs/PRODUCT_MILESTONES.md` "Release 0.6.2 candidate — 2026-12-11" |

No merge of `main` is needed on the release branch: the integration branch
already merged `eb25e233d` (`c9a0f11b9`), so the deploy selector reads the
range (`baseline_ancestry=true`).

Progress: 738 done, 5 partial, 0 active, 8 missing, 0 blocked of 751
(98.27%), from `docs/implementation-prompts.json`, which this release does not
change; `implementationProgress` is unchanged since 0.5.95.

The changelog takes every line of the coordinator's draft verbatim; each was
checked as true by its lane's independent reviewer (#666/#672 from the round-4
re-check, #596 with the R3-N2 role names, #691, #692 round 2, #694 rounds 2/3
and 4, and #617's two CSS lanes). No line for #589 and #669 (server payload
only), #660 and #681 (the escape-record message is never shown to players, per
the 660-681 not-a-weakening review's B1; the facilitator console headings are
facilitator-only wording), or #625, #530, #686, #685 and #684 (tooling, tests
and documentation).

## Lanes and last approved heads

The integration branch `integration/release-0602-20261210` starts from `16a178e85` and ends at `f2d17329c`. It has 17 first-parent merges. The release brief's lane table has 15 rows, because two lanes (666-notes and #694) each landed in two merges. `release/0.6.2-fixes` adds the version bump `85a83049b`, the changelog `ecb3d376b`, the assumption review states `ace1d7c42`, the P637 baseline `04f2c0def` and this record on top of `f2d17329c` (see [Release metadata](#release-metadata)). `origin/main` is 0.6.1 at `eb25e233d`.

Each lane head is the merge's second parent. "Last approved head" is the head the named review or check approved. Where a review approved an earlier head, the commits after it are listed under the table.

| Integration merge | Lane head | Ticket and lane | Last approved head (verdict, or "coordinator") |
|---|---|---|---|
| `702bf50ec` | `2d07bf34d` | (#589, #669) `589-669-candidate-0602` | `1d8bd3e85`: APPROVED WITH NOTES (risk review, round 1). Round 2 to `2d07bf34d`: coordinator |
| `69c84a52c` | `0cff2eba4` | (#625, #617 tooling) `625-rows-0602` | `0cff2eba4`: NOT A WEAKENING WITH NOTES (round-2 re-check) |
| `c0edf0efb` | `144d82696` | (#666, #672) `666-notes-0602`, rounds 1–2 | `144d82696`: APPROVED WITH NOTES (risk review, round-2 re-check) |
| `4f2be281f` | `b7fd3109d` | (#596) `596-leave-0602` | `b7fd3109d`: APPROVED WITH NOTES (risk review, round-3 re-check) |
| `cc0d59f3c` | `32c9f2239` | (#660, #681, #596 R3-N1 and R3-N3) `660-681-copy-0602` | `32c9f2239`: NOT A WEAKENING WITH NOTES |
| `1edaaa84b` | `9ef274748` | (#666, #672) `666-notes-0602`, rounds 3–4 | `9ef274748`: APPROVED WITH NOTES (risk review, round-4 re-check) |
| `77050b05b` | `bc8ae49b9` | (#530) `530-runners-0602` | `bc8ae49b9`: NOT A WEAKENING WITH NOTES (round-2 bounded re-read) |
| `878aa8445` | `211ce7b17` | (#596) `596-resume-test-0602` | `211ce7b17`: coordinator (not a weakening, stricter) |
| `ee3ce3547` | `2c7aad9c8` | (#617) `617-typography-0602` | `2c7aad9c8`: coordinator (CSS only; red additive) |
| `c9a0f11b9` | `eb25e233d` | main 0.6.1 into integration | coordinator (one hand resolution, below) |
| `78fd6dbad` | `790163136` | (#691) `691-blacksmith-fuel-0602` | `3a833e7cb`: APPROVED WITH NOTES (risk review). `f0fe48be9` and the merge: coordinator |
| `e14ede722` | `327b81ca7` | (#692) `692-ratelimit-wait-0602` | `ee9a5348f`: APPROVED WITH NOTES, conditional on R4 (risk review round 2), condition confirmed by the coordinator |
| `6838bb81e` | `9533237f5` | (#686, #685, #684) `686-685-guard-0602` | `9533237f5`: NOT A WEAKENING WITH NOTES (round-6 re-read) |
| `6c30f4291` | `5a57cba61` | (#694) `h1-webkit-gm-join-0602`, rounds 1–3 | `5a57cba61`: APPROVED WITH NOTES (risk review, rounds 2/3) |
| `2ae12fc1b` | `674084a9b` | (#694) `h1-webkit-gm-join-0602`, round 4 | `674084a9b`: APPROVED WITH NOTES (risk review, round 4) |
| `1d3a83b60` | `d4348566c` | (#617) `617-settlement-label-0602` | `d4348566c`: coordinator (CSS only; red additive) |
| `f2d17329c` | `56b8485e4` | (#530, #686) `530-flake-0602` | `56b8485e4`: NOT A WEAKENING WITH NOTES |

### Post-approval commits on reviewed lanes

- **589-669 after `1d8bd3e85`:** three commits, checked by the coordinator as test and comment only.
  - `9dacf140d` adds the N1 pin. It passes at the head; the reviewer's P2 mutant fails it (1 of 98).
  - `659cc98ff` drops a stale `reactorCapacity` from the test helper `authority()` (N4).
  - `2d07bf34d` changes a comment.
- **691 after `3a833e7cb`:** `f0fe48be9`, test-only (review S1 and N3). The coordinator ruled it not a weakening and stricter. Then the merge `790163136`.
- **692 after the round-2 verdict on `8f675711d`:** `ee9a5348f`, the R4 test the verdict asked for, then the merge `327b81ca7`. The coordinator confirmed that R4 fails with `App.tsx:591` removed, which is the verdict's own condition for APPROVED WITH NOTES.
- **#694 round 4** went to its own round-4 review, so `674084a9b` has no post-approval commit.
- **Every other lane** merged at the head its last review or check approved.

### The integration merge resolutions

`git merge-tree --write-tree <merge>^1 <merge>^2` rebuilds the recorded tree for 16 of the 17 merges, so those needed no hand resolution. The exception is `c9a0f11b9`, which merges main 0.6.1 (`eb25e233d`) into the integration branch at `ee3ce3547`.

- **The conflict.** `merge-tree` gives tree `0a5461b01`, with one conflict in `docs/PRODUCT_MILESTONE_ASSUMPTIONS.md`: assumption 596-A12's "Effect and limits" and "Review state" cells.
  - The integration side carried 0.6.2's effect text. A range held on an unreadable or later-dated AEGIS record now tells the facilitator so, in the GM console's range-hold note (596-A13). Its review state read "Pending the lane's independent risk review".
  - Main carried 0.6.1's effect text, which says that hold still has no facilitator message, as a follow-up. Its review state gave 0.6.1's round-1 and round-2 history (APPROVED WITH NOTES on `8f9fbaa16`), with the N3 follow-up open.
- **The resolution** kept 0.6.2's effect text and main's review state. It rewrote main's last clause to say the N3 follow-up is addressed in 0.6.2 by 596-A13. `git diff 0a5461b01 c9a0f11b9` touches only that file (+1/−6, the conflict markers and the losing side).
- **Auto-merged in the same file.** Main's updated 660-A2 review state (CHANGES REQUESTED on `25efcdcb5`, then the round-2 re-check APPROVED WITH NOTES on `24729213d`) merged without conflict. So did 0.6.2's rewrite of 596-A11, the Leave marker reading.
- **Stale rows at `f2d17329c`.** 596-A11's review state still ended "pending its re-check", and 596-A13's still read "Pending the lane's independent risk review". The lane's round-3 re-check approved `b7fd3109d` with notes; the release commit `ace1d7c42` records it in both rows, which stay pending the owner.

**Lane-side merges.** `merge-tree` rebuilds the recorded tree for all 18 merges inside lane branches, so none of them needed a hand resolution:

| Merge | Lane |
|---|---|
| `9e5948c98`, `8936a0f49` | 530-runners |
| `bac290a78`, `2deceb0a1` | 666-notes |
| `97ba5f4f2` | 596-leave |
| `9185ace2e`, `53ce3f297`, `58b378c7a`, `9b036f836`, `4dc6da259` | 686-685 |
| `8dec633ce` | #694 |
| `790163136` | 691 |
| `327b81ca7` | 692 |
| `841dc372f`, `541c91b44`, `d4348566c` | 617-settlement |
| `2d256d03f`, `56b8485e4` | 530-flake |

The 666 review confirmed `bac290a78` with an empty `--remerge-diff`.

One merge had a semantic conflict that `merge-tree` cannot see. `4dc6da259` brought the #692 render (from `e14ede722`) into the 686 lane. That render built its contrast samples by hand, which the 686 guard forbids. The round-5 re-read named this M1. Round 6 migrated the render (`53293c869`) and installed the sampler for its poll (`9533237f5`), and the round-6 re-read cleared it.

The #694 round-4 head `674084a9b` was a fast-forward from `6c30f4291`.

## Independent risk reviews

Review files are in `dow-notes/release-0602/`. Risk reviews follow the CLAUDE.md rule for shared session state, callables, rules and deploy infrastructure. Not-a-weakening (NAW) reviews cover test-only and tooling lanes.

| Lane | Review and round | Head | Verdict | Blocking items, and what was carried |
|---|---|---|---|---|
| 589-669 | `risk-review-589-669-candidate-0602.md`, round 1 | `1d8bd3e85` | APPROVED WITH NOTES | Nothing blocks. N1 and N4 were folded in round 2 (coordinator). Next batch: N2, N3, N5–N8, F1–F4. |
| 625 | `review-625-rows-0602.md`, round 1 | `ff6f74fc9` | WEAKENING (must fix) | B1: `closed-landed --branch-sha`. B2: `withViteCacheServer` can hang. B3: unpinned mutants. N1–N7. |
| 625 | same, round-2 re-check | `0cff2eba4` | NOT A WEAKENING WITH NOTES | B1–B3 closed. Next batch: R2-N1 (a Vite bundle failure crashes node; the comment overstates), R2-N2 (a lone stale local ref), R2-N3–R2-N6, N3–N5. |
| 666-notes | `risk-review-666-notes-0602.md`, round 1 | `1346a0a94` | CHANGES REQUESTED | B1: with session storage blocked, a committed relay keeps its text and Press tick, and Relay sends again. N1–N11. |
| 666-notes | same, round-2 re-check | `144d82696` | APPROVED WITH NOTES | The proposed changelog line was untrue as written (the review's item 7). Next batch: R2-a–R2-f. |
| 666-notes | same, round 3 | `0b3fc7ee8` | CHANGES REQUESTED | R3-1: `serverAnsweredFailure` failed open. R3-2: a panel-held attempt that then lost its link got a fresh request id. R3-a and R3-d were folded. |
| 666-notes | same, round-4 re-check | `9ef274748` | APPROVED WITH NOTES | The final release line wording is in the review's item 5. Next batch: E2–E4, R4-UNANCHORED (optional), R3-b, R3-c, R2-a, R2-e, N10, N11, two relay edges. |
| 596-leave | `risk-review-596-leave-0602.md`, round 1 | `68fbe1bf3` | CHANGES REQUESTED | B1: the shared-role remedy was untrue when the holder had dropped. The marker itself was sound. N1 and N3–N6 folded. N2 and N7 carried. |
| 596-leave | same, round-2 re-check | `c5bb69b78` | CHANGES REQUESTED | R2-B1: the copy for an offline holder. R2-B2: the Settings line "with no holder". R2-N1, R2-N2 and a README nit folded. R2-N3 and R2-N4 carried. |
| 596-leave | same, round-3 re-check | `b7fd3109d` | APPROVED WITH NOTES | R3-N1 (a sentence too wide) and R3-N3 (README) went to 660-681. R3-N2 limits the changelog to the Miner, Recycler, P.D.F. Colonel and Dione Engineer, not the Gorgoneion Captain. Carried: re-docking retained craft, two Gorgoneion Captains. |
| 660-681 | `review-660-681-copy-0602.md` | `32c9f2239` | NOT A WEAKENING WITH NOTES | B1 needs no code. Drop the proposed #681 changelog line: clients show their own fixed line, never the callable's refusal text. Correct the handback's deploy note to match. Next batch: N1–N6. |
| 530-runners | `review-530-runners-0602.md`, round 1 | `6056b647e` | NOT A WEAKENING WITH NOTES | N-1–N-9. |
| 530-runners | same, round-2 bounded re-read | `bc8ae49b9` | NOT A WEAKENING WITH NOTES | Next batch: R2-1–R2-4. Not re-read: `408fb7b12`, `8a37e4a6d`, `61097fd7e`. N-6–N-9 carried. |
| 596-resume-test | coordinator NAW (gap map) | `211ce7b17` | NOT A WEAKENING (stricter) | None. |
| 617-typography | coordinator check (gap map) | `2c7aad9c8` | CSS only; red additive | None. Addresses the 0.6.1 typography review's S1, S2 and N1. |
| 691 | `risk-review-691-blacksmith-fuel-0602.md` | `3a833e7cb` | APPROVED WITH NOTES | No must-fix. S1 (should fix, test-only) and N3 landed in `f0fe48be9`. Next batch: N4, N8, N5–N7, seed fuel, a `shuttle-not-fuelled` reason, the Pallas and Chepu reader, the demo Blacksmith. |
| 691 | coordinator NAW (gap map) | `f0fe48be9` | NOT A WEAKENING (stricter) | None. |
| 692 | `risk-review-692-ratelimit-wait-0602.md`, round 1 | `01d0d2fb4` | CHANGES REQUIRED | R1: assert exactly two resumes, not at most two. R2: the longer notice life only for a notice that reconnects by itself. R3: the notice outlived a kicked or closed session. N1 and N2. No authority defect. |
| 692 | same, round 2 | `8f675711d` | CHANGES REQUIRED, R4 only | R4: a test-only closed-history case. The review says that once R4 lands and is shown red with `App.tsx:591` removed, the verdict is APPROVED WITH NOTES, with no further round. |
| 692 | coordinator check of the condition (gap map) | `ee9a5348f` | APPROVED WITH NOTES (condition met) | R4 was shown red with `App.tsx:591` removed. Next batch: N3–N7, N8 (the cold-view wait line; owner call), N9, N10, a "This console" nit. |
| 686-685 | `review-686-685-guard-0602.md`, round 1 | `bebcbb73f` | WEAKENING FOUND | B1: `color: transparent` erased currentColor grounds (5.48 read for a true 2.9). N1–N8. |
| 686-685 | same, round-3 re-check | `22fddd240` | NOT A WEAKENING WITH NOTES | B1-a, B1-b, P-rect and the rest of N3 closed. |
| 686-685 | same, round-5 re-read | `9b036f836` | NOT A WEAKENING WITH NOTES | M1 blocks the merge into `e14ede722` (the #692 render's hand-built samples). Adds R1, P2, P3. |
| 686-685 | same, round-6 re-read | `9533237f5` | NOT A WEAKENING WITH NOTES | M1 closed. G1: the guard's regexes. The owed-migration list must be empty before Blacksmith evidence counts. |
| #694 | `risk-review-h1-gm-join-0602.md`, round 1 | `8dec633ce` | APPROVED WITH NOTES | N1–N6. 8 of 8 mutants killed. NO-ID-GUARD not equivalent. |
| #694 | same, rounds 2/3 | `5a57cba61` | APPROVED WITH NOTES | R23-a–R23-d. |
| #694 | same, round 4 | `674084a9b` | APPROVED WITH NOTES | R4-a (optional) and R4-b (informational). |
| 617-settlement | coordinator check (gap map) | `d4348566c` | CSS only; red additive | None. |
| 530-flake | `review-530-flake-0602.md` | `56b8485e4` | NOT A WEAKENING WITH NOTES | Must-fix: none. Next batch: N1–N7. P1 is owner-gated. |
| Release | Release security review | release head | pending (coordinator launches) | |
| Release | Release typography review | built candidate | pending | |

The 686 review's rounds are numbered 1, 3, 5 and 6. Rounds 2 and 4 were implementer rounds, and no review ran for them. Round 2 was the merge `9185ace2e` and the six #596 render migrations (`bebcbb73f`). Round 4 (`53ce3f297`) was the before-and-after heavy runs.

**Coordinator checks.** These are recorded in `release-gap-map.md` (entries from 2026-12-10 04:40Z to 2026-12-11 05:25Z):

- **589-669 round 2** (`9dacf140d`, `659cc98ff`, `2d07bf34d`): test and comment only.
- **596-resume-test `211ce7b17`:** not a weakening and stricter. The exact expected update is kept and gains the `leftSessionGeneration` delete. On the merged tree, `test:functions` passed 7756 and `npm test` passed 13418.
- **617-typography `2c7aad9c8`:** CSS and one AESTHETICS paragraph. The red `a56f0d2ac` is additive.
- **691 `f0fe48be9`:** not a weakening and stricter. 9 of its 12 new cases fail against the `878aa8445` code.
- **692 `ee9a5348f`:** R4 fails with `App.tsx:591` removed, which meets the round-2 condition.
- **#694 merges:** 564 + 316 focused tests ran on the merged tree. The `2ae12fc1b` tree equals the lane head's.
- **617-settlement `d4348566c`:** CSS only. The red `a8ec3fbe5` is additive.
- **`f2d17329c`:** the 530 and renderContrast tests ran on the merged tree. The CI fingerprint is unchanged.
- **`c9a0f11b9`:** the 596-A12 resolution described above.
- **666 round 3:** the R2-c narrowing was accepted.
- **0.6.1 security S1** (the 666 lane's R2-2) was already fixed by `1edaaa84b`.
- **686 merges** were held until the before-and-after heavy runs.
- **Integration CI on `6c30f4291`** failed only "Render-performance baselines". That check first failed at `69c84a52c`.

### Release review focus

These are the inputs for the Opus max release security review over `origin/main..<release head>`. Pointers are to `f2d17329c`.

**#589: payload removal and stored-state compatibility**
- `functions/src/candidatePaths.ts`:
  - `candidateWorkspace` sends only Station (N) sites; the filter is `code === 'N'`;
  - `memberCandidateSiteView` shapes each site for members;
  - `isCandidateSiteRecord` validates stored sites;
  - `siteFor` still writes `reactors: {}`.
- `functions/src/candidatePathsCallable.ts` skips P sites (`found.code === 'P'`).
- `src/lib/candidateService.ts` is unchanged (blob `51b6d9927`).
- The wire fixture is `tests/fixtures/candidateWorkspaceWire.ts` (`64a1d79b4`).
- Stored state: no released build could store an O or P site. The callable and its skips reached main together in `0455e1e20` (0.5.89).
- The guard `6a670c6b6` pins stored P and O sessions.
- Open: the dead O branch (F1–F4). Three callables mint cursors: `getCurrentMemberSession`, `joinSession` and `resumeSession` (N2).

**#596: the Leave marker, resume, shuttle re-docking and the held-range copy**
- Writes and clears:
  - `disconnectFromSession` (`functions/src/index.ts`) is the only writer of `leftSessionGeneration`, set to the connection generation;
  - `joinSession` and `resumeSession` clear it with `FieldValue.delete()`;
  - `refreshWolfAttackDecisionSummaryOnPlayerChange` lists the field among those it watches.
- Reads: `hasLeftSession` (`functions/src/actor.ts`) is true only for an existing, unconnected record whose marker equals its connection generation. A drop, a lapsed lease or the presence sweep never writes it.
- Destruction custody: `retainedShuttleTransitionForDestruction` (`functions/src/index.ts`) leaves a departed player out of the roster that can hold craft (596-A11). Check the re-docking of craft that are already retained.
- The held-range note: `wolfRangeSupportHoldNote`, and the decision summary's `decisionSummaryRangeReason` field, which older tabs ignore (596-A12, 596-A13). The client side is `src/lib/firestore.ts` (`wolfRangeHold`), `src/components/GmWolfDecisionSummary.tsx` and `src/routes/GmConsole.tsx`.
- Player copy: `src/components/SettingsDisconnectAction.tsx`, the line shown when the player holds a shuttle (round-2 R2-B2).
- Carried edges: R2-N3, R2-N4, N2, N7, and two Gorgoneion Captains.

**#691: the shared fuel reader**
- `readShuttleFuelled` (`functions/src/shuttleFuel.ts`):
  - a missing record reads as nothing fuelled yet (cycle 1, before the first maintenance step);
  - a missing entry reads as unfuelled;
  - anything other than a record of booleans returns null, and every caller refuses on null.
- Callers in `functions/src/index.ts`:
  - `rechargeHostConsoleFromShuttle`;
  - `repairConsolesFromBlacksmith`, `repairConsolesFromPhilia`, `repairConsolesFromMacaw` and `repairConsolesFromChacau`;
  - `recycleWithBoa`;
  - `upgradeEndeavourFieldTargets`;
  - `wolfRangeSupportShuttleHost`;
  - `requireHighwallMiningAuthority`.
- Callers elsewhere: `repairConsolesFromAlly` (`allyRepairCallable.ts`), `createPermissionedDismantlingCallables` (Macaw dismantling) and `repairMaliades` (`maliadesCallable.ts`).
- The review's question: does any unfuelled action pass beyond each callable's own first-ship or cycle-1 allowance? The writers are maintenance, the turn transition and the maintenance rollback.

**#692: the rate-limit hold**
- `src/lib/sessionService.ts`:
  - `rememberConnectRateLimit` stores the hold, keyed by session, uid and request generation;
  - `connectWithRetryPolicy` honours it before any resume;
  - `clearConnectRateLimitAfterAuthority` clears it only after a server-fresh reply;
  - `setConnectRateLimitWait` sets the notice.
- `resumeRateLimitedNotice` and `reconnectsAutomatically` are in `src/lib/commandErrors.ts`. `src/components/CommunicationError.tsx` keeps only that notice past 6 s. `clearOwedResumeNotice` in `src/App.tsx` drops it once no resume is owed.
- The hold is a client wait only. It grants no authority and the server limiter is unchanged. The review should confirm that client timing cannot lift a server refusal.

**#694: the dropped GM claim watch**
- `src/lib/sessionService.ts`:
  - `confirmDroppedGmClaim`;
  - `canConfirmDroppedGmClaim`: the member reads `gm` on a `live` link. The watch and the confirm share this one check (R23-c);
  - `forgetDroppedGmClaim`;
  - `gmClaimPointersAwaitingReply`;
  - `recoverGmClaimInFlight`: it adopts only the instance under the claim's own id, uid and session, with identity, access and generation fences;
  - `logoutGmAccess`: it forgets the claim and drops a queued `claimGmInstance`.
- The watch closes when the device forgets the claim, on a leave, kick, sign-out or newer claim (R23-b).
- Accepted cost (probe A1): a watched claim whose member never reads GM again stays remembered through reconnects, with no listing. A leave forgets it.

**#666 and #672, rounds 3 and 4**
- `src/components/PdfNewsRelayPanel.tsx`:
  - `serverAnsweredFailure` counts only `internal`, `unknown` or `data-loss` with a non-zero `[NNN]` status suffix as a server answer (R3-1);
  - `holdRelay` and `relayHoldFor` keep an attempt's request id for the page (R3-2).
- The new tests are `PdfNewsRelayPanel.sdkFailure.test.tsx` and `PdfNewsRelayPanel.replyOutcome.test.tsx`.

**Merge resolutions**
- `c9a0f11b9` (documentation only), and the semantic M1 in `4dc6da259`, both above.

**Deploy order and rollback**
- See Deploy and rollback.

**Private source**
- `lane:evidence` against `ecb3d376b`, over 250 commits from merge base `eb25e233d`: the private-source 7-word run check passed with 0 runs.
- The library path came from `git config dow.privateSourceLibrary`.

## Deploy and rollback

This is the one place for the cross-lane deploy and rollback rules. The
rollback floor is 0.6.1, `main` `eb25e233d` (PR #693): Deploy run 48683026772
(push, created 2026-12-11T00:36:15Z; it reused the pull request verification
run 48675190431, which tested the same tree `a3ccf2de8`). Its `DEPLOY_ONLY`
was `hosting` and 177 named Functions, `DELETE_FUNCTIONS` empty, in 19
batches (18 Functions batches, then Hosting, 00:41:09Z to 01:04:36Z). Its
"Verify deployed surfaces" step printed "Deployment verification passed." at
2026-12-11T01:07:11Z, and the run succeeded at 01:07:16Z. The live
`build-version.json` read `{"version":"0.6.1"}` at 2026-12-11T05:43:44Z.

1. **Deploy targets (from the diff).** The selector, run as CI's Deploy
   workflow will run it (`node scripts/deployment-targets.mjs --before
   eb25e233d… --verification-before eb25e233d… --after <release head>
   --current-main-tip <release head> --manual false`), gives on `ecb3d376b`
   and again on `ace1d7c42`: `targets=hosting,functions`, **195 Functions**
   (`function_names`, the same list on both heads), `delete_functions=`
   (empty), `unknown_files=[]`, `baseline_ancestry=true`,
   `documentation_only=false`. `firestore=true` in that output selects a
   verification step, not a deploy target. Raw output:
   `dow-notes/release-0602/release/validation-logs/deployment-targets-*.txt`.
   - Selection reasons overlap: 169 Functions reach
     `functions/src/actionAdmission.ts` (#660's metadata string, as in
     0.6.1), 32 reach `functions/src/shuttleFuel.ts` and 25 the entrypoint
     import `readShuttleFuelled` (#691), 17 reach `functions/src/actor.ts`
     and 17 the entrypoint import `hasLeftSession` (#596), 16 reach
     `functions/src/wolfEscortRange.ts` (#596 N2), and the candidate,
     member-session, dismantling, Maliades and Ally modules add their own
     callables (#589, #691). The rest reach changed entrypoint declarations.
   - **No rules or indexes change:** `git diff eb25e233d HEAD --
     firestore.rules firestore.indexes.json firebase.json storage.rules` is
     empty. `tests/rules/firestore.rules.test.ts` gains the #596 marker pin
     (18 lines, test only); the existing rules already deny client writes to
     the marker.
   - **No Function is deleted or added:** `git diff eb25e233d HEAD --
     functions/src/index.ts | grep -E '^[+-]export'` is empty, and the selector
     names no deletion.
   - **Expected batches:** 20 Functions batches of 10 (`FUNCTIONS_PER_BATCH`),
     then Hosting. 0.6.1's 18 batches took about 24 minutes.
2. **Order: Functions, then Hosting.** Rules are not deployed, so the
   brief's "rules, then Functions, then Hosting" reduces to Functions then
   Hosting, which is the order `scripts/deploy-firebase-surfaces.mjs` uses
   (deletions, Firestore if selected, Functions in awaited batches, Hosting
   last; a failed batch stops the run before Hosting). Prefer deploying
   between games. A run that stops part-way leaves a mix of 0.6.1 and 0.6.2
   Functions until it is rerun; during that mix:
   - **#596:** a 0.6.2 Leave writes the marker only through the 0.6.2
     `disconnectFromSession`; a 0.6.1 Function ignores a stored marker, and
     a 0.6.1 resume bumps `connectionGeneration` without clearing it, so the
     marker goes stale and can never match again (risk review check 1). A
     0.6.1 tab ignores the new held-range note reasons (check 5).
   - **#691:** an old and a new callable can answer a cycle-1 unfuelled
     action differently; the old one refuses with the conflict line, as 0.6.1
     does. No stored fuel shape changes (the writers store only booleans).
   - **#589:** a reply may or may not carry the unused Station fields; every
     client since #620 release 1 ignores them. A member's cursor can change
     between builds, so an open candidate panel re-reads once (review N2:
     it may blank briefly).
   - **#660:** the escape-record remedy string differs between old and new
     Functions; clients show their own fixed line, so players see no
     difference (NAW B1).
3. **Client-only changes** (#692, #694, #666/#672, #617) ship with Hosting
   and need no Function. A 0.6.2 tab against 0.6.1 Functions works: #692
   reads the existing rate-limit refusal, #694 watches the existing member
   snapshot, #666's relay and note replays use unchanged callables.
4. **Rollback to 0.6.1.**
   - **A revert PR** into `main`: CI runs the selector from the last
     successful deployment (the 0.6.2 merge) to the revert commit and
     redeploys the Functions and Hosting that range reaches; check before
     merging that its `delete_functions` output is empty (there is nothing to
     delete).
   - **A manual full deployment** (`workflow_dispatch`) runs with
     `--delete-functions-missing-from-source`; 0.6.1's source holds every
     deployed Function, so it deletes nothing.
   - **Stored 0.6.2 data is inert to 0.6.1** (each risk review's rollback
     section; see [Per-lane deploy and rollback](#per-lane-deploy-and-rollback)):
     - a `leftSessionGeneration` marker written by a 0.6.2 Leave stays on the
       player record, unread by 0.6.1 Functions; a 0.6.1 rejoin bumps the
       generation without clearing it, and the generation never decreases,
       so a kept marker can never match again, including after a later
       re-deploy of 0.6.2 (596 review round 1 and check 1). No clean-up is
       needed;
     - a craft 0.6.2 already parked or lost under the marker stays parked or
       lost (one-way, as 0.6.1's uncharged-AEGIS range was);
     - #589: 0.6.2 writes candidate state in the 0.6.1 schema (new sites
       still write `reactors: {}`), so 0.6.1 reads every 0.6.2 write (review
       check 2);
     - #691 stores nothing new; #692, #694, #666/#672 and #617 store nothing
       new on the server (`gmClaimInFlight` keeps its 0.6.1 shape).
5. **Owner questions that ship provisionally** are listed under
   [Owner-provisional assumptions](#owner-provisional-assumptions).

### Per-lane deploy and rollback

The release deploys hosting and functions. The selector at `ecb3d376b` gives 195 Functions, no deletions and no rules (`release/validation-logs/deployment-targets-ecb3d376b.txt`). `firestore.rules` is unchanged since `eb25e233d`. The rollback floor is 0.6.1 (`eb25e233d`, Deploy run 48683026772).

- **#589 and #669** (handback "Deploy and rollback"; risk review check 2).
  - **What deploys.** Functions only: `readCandidateWorkspace`, `executeCandidateAction`, `selectCandidateEdition` and `getCurrentMemberSession`. Hosting is expected byte-identical, because the client change is a comment. No rules and no stored-schema change. Any deploy order works.
  - **Mixed window.** A reply may or may not carry the Station fields, and every client since #620 release 1 ignores them. A member's cursor can flip between builds, and "each change makes an open candidate panel re-read once". Review N2 refines this: the panel also blanks briefly.
  - **Rollback to 0.6.1 (handback).** "0.6.1 Functions send the Station fields again, which is harmless to a client that ignores them." Also: "Stored candidate state written by 0.6.2 has the same schema. New sites still carry `reactors: {}`, which the 0.6.1 parser requires, so 0.6.1 reads every 0.6.2 write."
  - **The review's conclusion on the removed payload fields and stored sites:**
    - "The new client discards the fields when an old server sends them."
    - "The three server modules are byte-identical across 0.6.0, the 0.6.1 integration tip and the 0.6.1 candidate".
    - "The stored format is unchanged."
    - "New sites still write `reactors: {}` (`siteFor` default), which those parsers require. R1 and R2 are killed."

    Its N3 asks that this protection get a named pin before F4.
- **#596 Leave** (handback "Deploy order and rollback"; risk review checks 1 and 5).
  - **What deploys.** Hosting plus 29 named Functions; no rules, indexes or deletions. Rounds 2 and 3 have the same targets.
  - **Order.** Rules first, then Functions, then Hosting. The rules are unchanged in content: the existing rule already denies client writes to the marker, and the rules test pin is new. The review's check 5 notes that "0.6.2 Functions serve 0.6.1 tabs for a while". Under the 0.6.1 parser, rows D1 to D6 leave the attack delivered, `declared`, with the summary unchanged.
  - **Rollback of Functions to 0.6.1 (handback):**
    - "A stored marker is ignored, so custody goes back to reading (a)."
    - "A 0.6.1 rejoin or resume does not clear the marker but does bump `connectionGeneration`. The marker then goes stale, so a re-deployed 0.6.2 never reads that returning player as departed."
    - "A marker written by a 0.6.2 Leave stays on the record harmlessly; no cleanup is needed."
    - Held-range notes stop being written.
    - A craft 0.6.2 already parked or lost stays parked or lost.
  - **Hosting-only rollback.** A 0.6.1 tab ignores the new note reasons.
  - **The review's conclusion on a `leftSessionGeneration` marker after a rollback:**
    - Round 1 verdict: "A stale marker can never match again, so a Functions rollback is safe."
    - Check 1: "A 0.6.1 rejoin bumps the generation without clearing the marker, and the generation never decreases, so a kept marker can never match again (L2 reads as 0.6.1). Under 0.6.1 Functions the marker is unread."
    - Check 5: "A rollback leaves stale-marker behaviour safe (check 1)."
- **#691** (no "Deploy and rollback" section in the handback or risk review).
  - The handback says the server writers store only booleans, and every reader now treats a missing fuel record as unfuelled.
  - The release selector reaches the changed module through `functions/src/shuttleFuel.ts` (`readShuttleFuelled`).
  - No source states a mixed-version or rollback conclusion for this lane.
- **#692** (no "Deploy and rollback" section). Client only: `App.tsx`, `CommunicationError.tsx`, `sessionService.ts` and `commandErrors.ts`. No source states a rollback conclusion.
- **#694** (no lane handback file; risk review rounds 1 to 4). Every round's review records no Functions or rules diff: only `src/lib/sessionService.ts` and its test changed. The remembered claim (`gmClaimInFlight`) is client storage. No source states a rollback conclusion for this lane.
- **#666 and #672** (handback "Deploy and rollback"). "Client-only. No Functions code, rules or indexes changed." "Rolling back means reverting the client. The persisted state shape is unchanged."
- **#660 and #681** (handback "Deploy and rollback", corrected by NAW B1).
  - **What deploys.** The Functions changes are the `ESCAPE_RECORD_REPAIR_REMEDY` string constant, a docblock, and the `actionAdmission.ts` metadata string. That string reaches every callable, so the selector deploys all callables. Hosting carries the GmConsole copy. No rules.
  - **Rollback (handback).** "Redeploy the previous Functions and Hosting builds. No stored state depends on the strings."
  - **The NAW's correction.** The handback's "Clients show the server line verbatim" is wrong: "the client shows its own fixed line, so old and new clients behave alike".
- **#617 typography and settlement.** CSS and docs only (`src/index.css`, `WolfCommanderAmnestyPanels.css`, `docs/AESTHETICS.md`). Hosting only. Both handbacks say no independent risk review was needed. There is no stored state.
- **Tooling lanes:**
  - #625 rows: "Not applicable".
  - #530 runners, #530/#686 flake and #686/#685 guard: tests, scripts and docs.

  None changes Functions, rules or Hosting behaviour. The gap map records the CI fingerprint as unchanged at the 530-runners merge `77050b05b` (23:28Z) and the 530-flake merge `f2d17329c` (05:25Z).

## Tests added, changed, skipped or deleted, and why

Test-first chronology is per lane. A red commit was observed failing before its fix. Commits labelled pins are characterization or review-added checks that pass at their head; they are not described as test-first. Where a lane corrected its own new test, that is named.

### 589-669-candidate-0602 (#589, #669)

- **Red, then fix.** `5bd824ae6` and `64a1d79b4` (the wire fixture) were red, then fixed by `c363022b5`. `5bd824ae6` failed with "expected not to have property liberated" and a cursor mismatch.
- **Guard, green at base by design.** `6a670c6b6` pins stored P and O sessions.
- **Existing-test change, in its own commit before the fix.** `02d47f70f`:
  - retires "a Reactor charge" and "the site activating" from the `memberSessionCallable.test.ts` cursor table, because those fields leave the payload;
  - drops `reactorCapacity: 0` from the R2.2 ship `toEqual` in `candidatePathsCallable.test.ts`;
  - drops `reactorCapacity: 4` from the differential fixture.
  - The risk review's check 5 ruled this not a weakening: the removed fields are the removed payload.
- **Review-added (round 2).**
  - `9dacf140d`: the N1 pin, green at the head; the reviewer's P2 mutant fails it.
  - `659cc98ff`: removes the stale `reactorCapacity` from the `authority()` helper in `candidatePaths.test.ts` (N4).
- **Comments.** `afcb19e48` changes a test comment in `candidatePathsCallable.emulator.test.ts` (#669 N2).

### 625-rows-0602 (#625, #617 tooling)

- **Round 1.**
  - Red `7fd9fa67a` (3 of 3 failed), then the Vite leak fix `459b833f3`.
  - Red `49452fc69` (4 tests), then `ea05e1b74` (closed-landed).
- **Round 2.**
  - Red `535b99d34` (exit 13), then `ffa2871f4` (a 15 s bound).
  - Red `ef4553f7e`, then `28cccbadb`.
  - Review-added pins `5cd6b3a6e`: mutants M2, M3, M6 and M9–M13, plus a CLI case in `branchCloseoutLifecycle.test.ts`.
- **Every test change in this lane only appends.** 18 of 18 mutants, plus V1, are killed.
- The lines deleted from `scripts/emulator-resource-registry.mjs` and `.d.mts` (`ea05e1b74`, `28cccbadb`) are tooling, not tests.

### 666-notes-0602 (#666, #672)

**Round 1**
- Pins: `59e6cf6c6`, `b2808be6b` and `6afa3499f`. These add `FleetGroupWorkspace.noteOutcome.test.tsx` and `WolfCommanderAmnestyPanels.cleanup.test.tsx`.
- Red, then fix:
  - `0e6555fe2` → `a8e3c79b2`;
  - `516105d05` (adds `FleetGroupWorkspace.actionLifetime.test.tsx`) → `0da8f72be`;
  - `9089ecfc4` and `44d5a40e1` → `3e7bf71e0`;
  - `c77364b1e` → `9e7f8caa0`;
  - `da12c239c` and `e115ce726` (adds `PdfNewsRelayPanel.committed.test.tsx`) → `0efe9226b`;
  - `93fbfaea0` → `8d8c00ef5`.
- More pins: `3130b3899` and `e638c7d02`. Lint: `1346a0a94`.

**Round 2**
- Red, then fix:
  - `95db40fc0` (adds `PdfNewsRelayPanel.storageBlocked.test.tsx`) → `fe4bee8ee`;
  - `e7199301a` → `d4480a28c`;
  - `e24329b47` (adds `PdfNewsRelayPanel.replyOutcome.test.tsx`) → `0dfd1c807`;
  - `f1a8a2dd5` → `891a8bcbd`;
  - `aea943b58` and `5dce05f1a` → `f15c720f0`.
- Pins: `87c7c42b6`, `35cddacb8`, `616129174`, `7a45d1195` and `9bfcf68cd`.
- `144d82696` removes a trailing blank line.

**Round 3**
- Red `2fc377a99` → `a949b40fc`.
- Pins: `7c3558b9c` and `0b3fc7ee8`.

**Round 4**
- Red `3bcd00144` (adds `PdfNewsRelayPanel.sdkFailure.test.tsx`) → `549ff183e`.
- Red `91b96c1fd` → `2d299217c`.
- Pins: `9df90b274` and `9ef274748`.
- No existing test changed in round 4.

**Existing-test changes, each in a red or pin commit before its fix**
- `4b5672cec` (`FleetGroupWorkspace.test.tsx`): the RS1 row "still shows a client guard error on a live panel" now names a note, and expects the member's wording instead of the service line (R2-3). It sits before the fix `9e7f8caa0`.
- `aea943b58` (`FleetGroupWorkspace.test.tsx`): three expected strings move to the round-2 wording (review N8). Red until `f15c720f0`.
- `87c7c42b6` (`FleetGroupWorkspace.test.tsx`): the import widens to `ClientGuardError`.
- `da12c239c` (`fleetGroupService.test.ts`): the P.D.F. relay row leaves the B3 "still runs the post-commit guard" table, and a new inverse test covers it (N3).
- The `sessionService.gmClaimRecovery.test.ts` lines removed by `f1a8a2dd5` and `144d82696` are an import line and a blank line.

### 596-leave-0602 (#596)

**Round 1**
- Red, then fix:
  - `71917d188` (13 failed) → `c1e8a0c0f`;
  - `5e7240548` → pin change `cc6665213` → `68496c839`;
  - `751abe64a` (7 failed) → `ea5deb6d6`;
  - `b37a787b1` (7 and 9 failed) → `9ac253f45`;
  - `b17f80041` → `0851de780`, after `f24955156` held back the P.D.F. branch;
  - `f47e5edb6` → `f998a00a5`.
- Pins: `b9100d2ee` and `07085881b` (rules and the 0.6.1 roster), and `b049e3af8`, labelled in its message as pins, not test-first.
- Render `83b9c0d76`. Docs `63a921657` and `68fbe1bf3`.

**Round 2**
- Red, then fix:
  - `7eca93a3c` → `17523cdf1`;
  - `fa7e14027` → `e318da432`;
  - `7ab28ab6d` → `08945a6c9`.
- Pins: `5ee5ff7b9` and `034f4640f`.
- `469f25dcf`: comments and a title (N5).
- Render `c5bb69b78`. Docs `36d1b8fd3`.

**Round 3**
- Red `fbf8ef93f` → `e00c5a9cd`.
- Red `af8f781ac` → `bdd811e08`.
- Render `1a6baf398`. Docs `b7fd3109d`.

**Existing-test changes**
- `cc6665213` (`wolfEscortRange.test.ts`): the expected waiting bundle also includes `waitingSourceIds`. This is stronger, and it stayed red until `68496c839`.
- `469f25dcf` (`wolfBoardingCallable.test.ts`, `shipDamageCallable.test.ts`):
  - the 0.6.1 row about holding a boarding for a Press Officer who left is retitled "…who left with no Leave marker…", with updated comments;
  - the `shipDamageCallable.test.ts` comments change.
  - Assertions are unchanged (N5).
- The render scripts' own edits (`1a6baf398`, `c5bb69b78`, and `dfb153c6c` from 660-681) change lane-added lines in `prompt-596-attack-stalls-render.mjs`.

### 660-681-copy-0602 (#660, #681)

- **Red, then fix.**
  - `e712ccb60` → `127fd0851`.
  - `7ce382d26` → `836626dea`.
  - `dfb153c6c` → `d08116872`. This red also changes the lane-0.6.2 `OFFLINE_REFUSED` pin and render view 6.
- **Test-only, review-driven.** `ffadee257`, `fd8304e67`, `e8076596d`, `b97fdf6d8` and `df009a649`. 15 of 15 mutants are killed. The reviewer planted 13 more; the head's tests kill 27 of the 28 in total, and census C5 is the exception (N3).
- **Existing-test changes.**
  - `ffadee257` (`scoutTaxiCommunicationCallable.test.ts`): bare `toThrow()` becomes an exact `{code, message}` match on the collision, the 7 stale-authority rows and the 7 denial rows. The two audience rows now really move the actor. This kills M1, M3 and M5 (NB4).
  - `b97fdf6d8` (`terminalFreezePolicy.test.ts`): `callableBody` becomes `ownCallableBody`. `revealAndroidProof`'s pin had been reading the fleet note authority's guard. This kills M13 (census N3).
  - `e712ccb60` and `df009a649` add rows only.

### 530-runners-0602 (#530)

- **Characterization pins.** `9d32864ec`, green at base.
- **Red, then fix.**
  - `cc192f5c4` → `4aabf2ef5`.
  - `7384bbce3` → `2f49e1421`.
  - `e7b2d42fe` → `1be1ed7eb`.
  - `c2cedf4a9` → `15fa29279`.
  - Round 2: `f5f8d9876` → `408fb7b12`.
  - Round 2: `8662ec3a3` → `8a37e4a6d`.
- **Test-only.** `1655e8099` (PC09 and PC10.3 wiring) and `0865ef1fc` (tightens).
- **The Blacksmith render.** `3d643021b` rewrote it for an emulator row (+315/−218). The review called it legitimate and stronger.
- **Addendum 3, test-only.**
  - `8242b3f64`: PC09 waits 15 s for `pdfEscortWing`.
  - `a9533c00e`: PC10.3 crew heartbeat gap over 12 s. The 10 s threshold is unchanged.
  - `8664680ad`: runs maintenance first.
  - `e617e486a`: separate sessions, with member reads held.
  - `bc8ae49b9`: replaces the lane's own `heldBytes()>0` with a proof that a newer read was held. This is stronger.
- **Existing-test changes.**
  - `test-pc09-authenticated-recovery.emulator.mjs` (−11): `1655e8099` and `8242b3f64`.
  - `test-pc10-3-all-player-disconnect.emulator.mjs` (−2 net): an import line, and `evidence.coordination` extended.
  - `heavy-run.test.mjs` and `native-runner-checks.test.mjs`: import lines only, at this lane.
  - All ruled not a weakening in round 1, and in the round-2 bounded re-read for the commits it read.
- **Fixed after the lane.** `npm test` showed one failure at the lane's heavy run, the `sessionResumeCallable` row, fixed by 596-resume-test.

### 596-resume-test-0602 (#596)

- **Change.** `211ce7b17` (+2/−0, `functions/src/sessionResumeCallable.test.ts`): the exact expected update in "keeps the old seat when the returning player still holds it" now includes `leftSessionGeneration` set to the delete sentinel.
- **Why.** Resume clears the Leave marker (596-A11). CI had been red at `sessionResumeCallable.test.ts:667` since `4f2be281f`, because the 596 lane ran only focused tests.
- **Ruling.** It is not test-first: it corrects an existing assertion to the new write. The coordinator ruled it stricter, since the exact match is kept.

### 617-typography-0602 (#617)

- **Red, then fix.** Red `a56f0d2ac` (+136/−0; 7 of 8 failed; the eighth, a captain's panel in Chromium, passed as the 0.6.1 review predicted) → CSS `2c7aad9c8`.
- **Existing tests.** No existing test changed.

### 691-blacksmith-fuel-0602 (#691)

- **Red, then fix (12 pairs).**
  - `53a08df5d` → `3c207935f`; `0968085d5` → `8ca360bf2`; `81da5a2f5` → `4ef824ecc`;
  - `be77d0c23` → `59bb5b982`; `ffe5fa0d5` → `fc07f6dd3`; `869ca0a2b` → `6e67cc76e`;
  - `b7e93fde9` → `e6231d06f`; `1ce6c21be` → `7c9ae6906`; `c959d596d` → `59d0f5bdc`;
  - `61f771b67` → `f3987e9b5`; `c12395252` → `e535ed7d6`; `24126d3a0` → `7b586172a`.
- **Test-only.** `0fa351790` and `3a833e7cb`.
- **Review-added.** `f0fe48be9` (S1, N3):
  - turns the lane's own malformed-record `[]` rows (from `c12395252`, `869ca0a2b` and `61f771b67`) into `it.each` rows that also cover `{craft:'yes'}`;
  - adds the message assertion `/state is unavailable/`.
  - Against main these files only gain lines.
- **Existing tests.** Only imports changed: `allyRepairCallable.test.ts` (`be77d0c23`) and `highwallMiningCallable.test.ts` (`1ce6c21be`) gained `describe`.
- **Sources disagree on one point.** The lane handback says no existing case was edited. `f0fe48be9` does edit cases, but they are the lane's own, added earlier in 0.6.2.

### 692-ratelimit-wait-0602 (#692)

- **Red, then fix.**
  - `33f3c59f0` → `1b4dd5570`.
  - `3ba7a140b` → `12e5d174f`.
- **Render.** `01d0d2fb4` (adds `scripts/prompt-692-render-ratelimit-wait.mjs`). Render pin `8f675711d`.
- **Own-test corrections (round-1 review).**
  - `72ac242b1`: the lane's own "at most two resumes" becomes exactly two (R1).
  - `3ba7a140b`: rewrites the lane's own CommunicationError row so that only the resume notice outlasts 6 s, and adds a row showing a command's rate-limit notice still clears at 6 s (R2).
- **Review R4.** `ee9a5348f` (+20/−0) is a test-first exception. It came after the code it covers and was shown red with `App.tsx:591` removed.
- **Existing-test change.** `33f3c59f0`, `src/lib/sessionService.test.ts` "shows the limiter wait…": the expected line changes from "Wait for the displayed interval, then retry" to the new resume line. The reviewer ruled it a copy update, not a weakening.
- The other `CommunicationError.test.tsx` and `ResumeHeartbeat.route.test.tsx` lines removed against the lane's own red are 0.6.2 lines, not main's. Against main both files only gain lines, apart from one import line each.

### 686-685-guard-0602 (#686, #685, #684)

**Round 1**
- Red, then fix:
  - `9c03f94b8` → `18ba2c703`;
  - `78794f5c3` → `571a0d03c`;
  - `f34a554fa` → `19648724c`;
  - `6c42cf062` → `77a570c85`;
  - `d35b3b5ae` → `7a905a5b8`;
  - `744b5555c` (adds `scripts/render-contrast.browser.test.mjs`) → `ac4a39c8f` → `35835b548`.
- Pin `99851149d`. Typing `5e769ab00`.
- Own-test correction: `ac4a39c8f` corrects the lane's own expectation to 5.24.
- Migrations: `2fecdf986` (the #681 GM Wolf clue render) and `e3f645bee` (the #666 sign-in field ring). Docs `3d273c72f`.

**Round 2**
- Merge `9185ace2e`.
- `bebcbb73f`: the six #596 renders sample with the shared page sampler and measure with `measureContrast`. Their assertions are unchanged.

**Round 3**
- Red `f9e59273f` → `7f595cf9a`.
- Red `67bbb6973` → `1bacca5c4`. This also widens an import in `src/laneEvidence.test.ts`.
- Docs `22fddd240`.

**Round 5**
- Red `8073c6593`, own correction `9f26ecfce`, fix `df463b9be`.
- Red `82abe3070` → `42ad04e6d`.
- Docs `1f598b589`.

**Round 6**
- Red `931acfc26`.
- `53293c869`: the #692 render migration.
- `a99adf006`: the guard rule and the owed list.
- `8f3674ab7`: a name.
- `9533237f5`: the sampler for the #692 poll.

**Existing-test changes**
- `f34a554fa` (`src/renderContrast.test.ts`) replaces the pin "reads no text as no contrast failure" while the module changes to sampled pixels.
- `d35b3b5ae` moves the existing lowest-ratio pin to sampled samples. The expected minimum stays 4.48.
- `6c42cf062` and `77a570c85` (`src/renderContrastGuard.test.ts`) replace the inline-colour guard with one that also forbids hand-built samples.
- `a99adf006` adds the guard rule against hand-built samples and the owed-migration list (`HAND_SAMPLE_MIGRATIONS_OWED`); the record-only reader list was the lane's own, from round 1.
- `e3f645bee`, `82abe3070` and `42ad04e6d` (`scripts/console-large-text.browser.test.mjs`) move main's #666 field-border check from a walk of background colours to a pixel ring beside the field. The 3:1 floor is unchanged, and the problem line now names the lowest ring pixel. The round-5 re-read made the ring check stricter: the focus outline must really be hidden, and the field must not be clipped.
- `bebcbb73f` and `2fecdf986` replace each render's inline contrast code (−10 each) with the shared sampler.
- All of these sit under the round-1, 3, 5 and 6 verdicts (NOT A WEAKENING WITH NOTES after round 1's B1 was repaired).

**Before and after**
- The #692 render read 7.39 at all six views before and after.
- Round 5 found a real overlap: "DIONE // 4 BOARDING PARTIES" read 3.66 in WebKit narrow. It went to 617-settlement.

### h1-webkit-gm-join-0602 (#694)

- **Round 1.** Red `2f9ddcc5f` → `125064602` (`confirmDroppedGmClaim`). Pin `5e7c97831`.
- **Round 2.** Red `a1341d792` → `5df60c7dc` (the watch). Pin `d1b1a96f9` (N2).
- **Round 3.** Red `d2a84d2f5` → `5a57cba61` (the WeakSet awaiting-reply mark).
- **Round 4.**
  - Red `baec5af04` → `a0d29e5e6`.
  - Pin `b3c64cd82` → `daf2eb00a` (the shared `canConfirmDroppedGmClaim`).
  - Red `ee807c88d` → `674084a9b`.
- **Existing tests.** Every test addition is in `src/lib/sessionService.gmClaimRecovery.test.ts`. The only line removed against main is the import line, which gains `loginGmAccess`.
- **Evidence.** Loops passed 80 of 80 at round 3 and 40 of 40 at round 4. `npm test` passed 13494. The PC10.3 projection reconnect passed 23 of 23.

### 617-settlement-label-0602 (#617)

- **Red, then fix.** Red `a8ec3fbe5` (+88/−0) → CSS `28a5f2850`.
- **Existing tests.** No existing test changed.
- **Result.** The settlement minimum is 9.05. WebKit narrow reads 10.53, against 3.66 before.

### 530-flake-0602 (#530, #686)

**Red, then fix**
- `f4161c32f` → `94c4294c6`.
- `856853685` → `45e18eccd`.
- `7428b0cef` → `32742e74b`.
- `f1662d980` → `56abf1b77` (the DRADIS fixture).
- `ae165a8da` crashed and was replaced by `98d290ab2`.

**`0a341e3d0`**
- Its red evidence is the stress log, not a red commit.
- It changes the runner and its helper in one commit, which the review records as a chronology deviation.

**Reviewer rulings on changes to existing tests**
- `94c4294c6` is stricter: `memberReadHold` adds `assert.equal(hold.capProblem(), null)`.
- `0a341e3d0` changes only the after-hook of `test-pc10-3-reconnect.emulator.mjs`. A teardown failure is now fatal (`process.exitCode = 1`); before, `browser?.close()`, `f.cleanup(); f.db.terminate()` and `app?.stop()` ran unchecked.
- `c79631fb3` and `edc8ae197` remove only checks this 0.6.2 work had added.
- `7e58134b2` is a mechanical migration.
- `e09970b7a` empties the owed list, and is stricter.
- `38ec16135` lists disabled-control text instead of sampling it (WCAG 1.4.3 exempts it). This is not a weakening. Font size is recorded, not asserted (N4).
- `ae165a8da` and `98d290ab2` wait for text to be uncovered. They are not a weakening.

**Causes found**
- **DRADIS.** The fixture blocks the network. Firestore goes offline after about 10 s, `onGmDiscovery(null)` fires, `stripGmNavigationProjection` drops `gmNavigationRevision`, and `readNavigation` throws. This is a fixture artefact.
- **PC10.3.** A BulkWriter retry was queued after the flush in `recursiveDelete`, on "10 ABORTED Transaction lock timeout". It was fixed with `deleteTreeInPasses` and `boundedTeardown`.
- **Blacksmith 4.15.** `p.console-workspace__eyebrow` was read under the full-screen CYCLE INITIALIZATION interstitial. The visible reading is 7.74. The earlier 6.63 came from reading the disabled label without its 0.4 opacity.

**After-run**
- The minimum was 7.34–7.74 across 12 views, and `capReleased` was false.

### Mechanical check

These ran against `origin/main..f2d17329c`:
- `git diff --diff-filter=D` lists no deleted file.
- No added `.skip(`, `skip:`, `it.todo`, `describe.skip` or `.only(` was found.
- 9 test or script files are new, plus the fixture `tests/fixtures/candidateWorkspaceWire.ts`.
- 73 test and script files changed. 32 of them only gain lines. The 41 that lose lines are below, with the commits that remove the lines.

| File | +/− vs main | Commits removing lines | Reason |
|---|---|---|---|
| `functions/src/allyRepairCallable.test.ts` | 45/1 | `be77d0c23` | import gains `describe` |
| `functions/src/candidatePaths.test.ts` | 38/1 | `659cc98ff` | stale `reactorCapacity` (589 N4) |
| `functions/src/candidatePathsCallable.emulator.test.ts` | 6/1 | `afcb19e48` | comment (#669 N2) |
| `functions/src/candidatePathsCallable.test.ts` | 66/1 | `02d47f70f` | removed payload field |
| `functions/src/highwallMiningCallable.test.ts` | 36/1 | `1ce6c21be` | import gains `describe` |
| `functions/src/memberSessionCallable.test.ts` | 20/3 | `02d47f70f` | removed payload rows |
| `functions/src/scoutTaxiCommunicationCallable.test.ts` | 80/10 | `ffadee257` | `toThrow()` made exact (NB4) |
| `functions/src/shipDamageCallable.test.ts` | 48/3 | `469f25dcf` | comments (596 N5) |
| `functions/src/terminalFreezePolicy.test.ts` | 14/1 | `b97fdf6d8` | reads its own callable body (N3) |
| `functions/src/wolfBoardingCallable.test.ts` | 249/6 | `469f25dcf` | title and comments (596 N5) |
| `functions/src/wolfEscortRange.test.ts` | 5/3 | `cc6665213` | adds `waitingSourceIds` (stronger) |
| `scripts/console-large-text.browser.test.mjs` | 374/12 | `e3f645bee`, `82abe3070`, `42ad04e6d` | #666 border check read from pixels; 3:1 kept |
| `scripts/emulator-resource-registry.d.mts` | 4/2 | `ea05e1b74` | tooling, not a test |
| `scripts/emulator-resource-registry.mjs` | 62/17 | `ea05e1b74`, `28cccbadb` | tooling, not a test |
| `scripts/heavy-run.mjs` | 142/15 | `4aabf2ef5`, `2f49e1421`, `408fb7b12`, `61097fd7e` | tooling, not a test |
| `scripts/heavy-run.test.mjs` | 224/1 | `f5f8d9876` | import |
| `scripts/lane-evidence.mjs` | 37/9 | `18ba2c703`, `1bacca5c4` | tooling, not a test |
| `scripts/native-runner-checks.test.mjs` | 307/1 | `edc8ae197` and six red commits | import; `edc8ae197` removes only lane-added checks |
| `scripts/pc10-3-reconnect-harness.mjs` | 19/4 | `1be1ed7eb`, `0a341e3d0` | harness tooling |
| `scripts/prompt-596-attack-stalls-render.mjs` | 82/10 | `bebcbb73f`, plus lane-own `1a6baf398`, `c5bb69b78`, `dfb153c6c` | shared sampler |
| `scripts/prompt-596-boarding-lapse-render.mjs` | 6/10 | `bebcbb73f` | shared sampler |
| `scripts/prompt-596-boarding-settlement-render.mjs` | 6/10 | `bebcbb73f` | shared sampler |
| `scripts/prompt-596-docked-craft-panel-render.mjs` | 6/10 | `bebcbb73f` | shared sampler |
| `scripts/prompt-596-gm-range-section-render.mjs` | 6/10 | `bebcbb73f` | shared sampler |
| `scripts/prompt-596-range-wait-render.mjs` | 6/10 | `bebcbb73f` | shared sampler |
| `scripts/prompt-620-render-blacksmith.mjs` | 493/217 | `3d643021b`, `0865ef1fc`, `8664680ad`, `e617e486a`, `bc8ae49b9`, `94c4294c6`, `7e58134b2`, `38ec16135`, `ae165a8da`, `98d290ab2` | 530 rewrite and rulings above |
| `scripts/prompt-681-gm-wolf-clue-render.mjs` | 6/10 | `2fecdf986` | shared sampler |
| `scripts/render-contrast.d.mts` | 41/2 | `7a905a5b8` | 686 module (test helper) |
| `scripts/render-contrast.mjs` | 458/15 | `571a0d03c`, `19648724c`, `7a905a5b8`, `35835b548`, `7f595cf9a`, `df463b9be` | 686 module (test helper) |
| `scripts/test-pc09-authenticated-recovery.emulator.mjs` | 55/11 | `1655e8099` | 530 wiring |
| `scripts/test-pc10-3-all-player-disconnect.emulator.mjs` | 48/2 | `1655e8099`, `0865ef1fc` | import; `evidence.coordination` extended |
| `scripts/test-pc10-3-reconnect.emulator.mjs` | 33/3 | `0a341e3d0` | teardown now fatal |
| `src/components/CommunicationError.test.tsx` | 32/1 | `3ba7a140b` | import (other removals are lane-own) |
| `src/components/FleetGroupWorkspace.test.tsx` | 43/4 | `4b5672cec`, `aea943b58`, `87c7c42b6` | R2-3, N8, import |
| `src/laneEvidence.test.ts` | 42/1 | `67bbb6973` | import |
| `src/lib/fleetGroupService.test.ts` | 23/2 | `da12c239c` | P.D.F. relay row moved (N3) |
| `src/lib/sessionService.gmClaimRecovery.test.ts` | 531/1 | `f1a8a2dd5`, `144d82696` | import and blank line |
| `src/lib/sessionService.test.ts` | 2/1 | `33f3c59f0` | copy update |
| `src/renderContrast.test.ts` | 97/6 | `f34a554fa`, `d35b3b5ae`, `5e769ab00` | sampled pins (4.48 kept) |
| `src/renderContrastGuard.test.ts` | 217/13 | `6c42cf062`, `77a570c85`, `a99adf006`, `e09970b7a` | guard widened; owed list emptied |
| `src/routes/ResumeHeartbeat.route.test.tsx` | 161/1 | `33f3c59f0`, `72ac242b1`, `3ba7a140b` | import (other removals are lane-own) |

**`lane:evidence`.** It ran against `ecb3d376b`, over 250 commits from merge base `eb25e233d`.
- These checks passed: proofs affected, private-source 7-word runs, commit messages and `diff --check`.
- "Existing tests modified" failed only on `94c4294c6` and `0a341e3d0`. Both are ruled above.
- It lists 161 other entries as test-only commits for a not-a-weakening review. Several of those touch lines that 0.6.2 added, in files that already existed on main.

Nothing was skipped. No test file was deleted.

## Native proofs carried from the lanes

Each bullet gives the lane's head and what the lane or its reviewer ran natively, with results and evidence. Paths are under `dow-notes/release-0602/` unless stated. A runner listed as owed is one no lane or review file shows as run on a tree that contains the lane.

- **#589 and #669 (`2d07bf34d`; review on `1d8bd3e85`).**
  - **What the lane ran.** The handback says "Heavy runs: PENDING". The lane ran focused tests only: typecheck exit 0 and ESLint exit 0 on the changed files. Round 2 (`2d07bf34d`) was checked by the coordinator only (test and comment).
  - **What the review ran.** The risk review's check 1 compared stored-state parsing across 5000 generated runs. The base carried the Station fields in all of them, and the head carried them in none.
  - **Owed to the release (handback "Pending heavy runs"; review):**
    - `functions/src/candidatePathsCallable.emulator.test.ts`, `functions/src/memberSessionCallable.emulator.test.ts` and `scripts/test-command-receipt.emulator.mjs`;
    - `test-pc10-6-ring-v1`, `test-617-live-large-text`, `test-pc10-7-craft`, `test-pc10-5-station` and `test-pc10-3-projection-reconnect`;
    - `test:functions`, `npm test`, the Functions build, and the bundle check of release 1.
  - **Waivable (review):** `test-pc10-1-candidate-discovery`, `test-pc10-1-explorer-discovery`, `test-623-contention`, `test-pc07-split-http` and `test-pc10-8-capybara`. The handback proposes waiving the rest of the roughly 80 runners `lane:evidence` lists. Its reason: they reach the changed modules only through `getCurrentMemberSession`, `joinSession` or `resumeSession`, where the only change is the cursor digest input.
- **#596 Leave (`b7fd3109d`), and its resume test (`211ce7b17`).**
  - **What the lane ran.** Every round ran focused tests only. Round 3: Functions 932 passed and unit 682 passed. Typecheck, the Functions tsc, lint, `test:copy-consistency` and `coordination:docs` passed, and so did `lane:evidence` (PASS).
  - **The resume test.** The lane's resume change turned integration CI red at `sessionResumeCallable.test.ts:667`. The test-only lane `211ce7b17` fixed it: `test:functions` 7756 passed and `npm test` 13418 passed. `proofs:affected` listed no native proofs (`596-resume-test-0602/`). The coordinator's not-a-weakening review rated the fix stricter, and it merged as `878aa8445`.
  - **Still pending in round 3** ("Still pending (unchanged; heavy runs closed)"):
    - `test:rules`. The marker pin, 18 added lines in `tests/rules/firestore.rules.test.ts`, "has never run".
    - The reviewer's 20 must-run runners, including render view 6 of `prompt-596-attack-stalls-render`.
    - The member-disconnect proof (`scripts/pc10-member-gm-lifecycle-ui-proof.mjs`, recommended).
    - A rendered check of the new Settings line at narrow, wide, short landscape and enlarged text.
    - `test:functions`, the full `npm test`, the builds and the CI gates.

    The other 65 runners carry the reviewer's waivers A (29), B (26) and C (10).
  - **596 renders that other lanes ran on trees containing `4f2be281f` (the 596-leave merge):**
    - The #686 lane, round 4 (`53ce3f297`) and round 5 (`58b378c7a`/`9b036f836`). Results are in the 686 bullet below.
    - The #691 lane on `3a833e7cb`, emulator row 4, run 2. Five renders passed: attack-stalls, gm-range-section, docked-craft-panel, boarding-lapse and boarding-settlement. Range-wait failed (see #691).
    - The #694 lane on `8dec633ce`. Attack-stalls: 84 views, 0 problems. Range-wait: 150 views, 0 problems (`h1-webkit-gm-join-0602/renders/*/evidence.json`, `sourceCommit` `8dec633ce`, `worktreeClean: true`). That tree contains the 596-leave merge and the 660-681 view-6 change (`1a6baf398`). It does not contain #691.
    - The 617-settlement lane on `541c91b44`. Boarding-settlement: rc 0, 60 views, 0 problems, emulator row 1 (released).

    No lane or review file shows the Settings-line render, `test:rules` or the 20 must-run runners run as a set on the integration tree.
- **#666 and #672 (`144d82696`, then `9ef274748`).**
  - **What the lane ran.** Focused tests only, plus mutants, in every round. The round-1 handback says "Heavy runs: PENDING", and the later rounds keep the same list.
  - **Owed to the release:**
    - `npm test`;
    - `test:functions`;
    - `scripts/test-pc10-3-projection-reconnect.emulator.mjs` (listed by `proofs:affected` for `clientGuardError.ts` and `sessionService.ts`);
    - the rendered note-copy check: `666-notes-0602/render-note-copy.sh` with `note-copy-probe.mjs`, in Chromium and WebKit 2336, at 320x844 with a 32 px root, 1440x900 and 844x390, on a claimed emulator row;
    - the browser-member runners for three client files `proofs:affected` did not analyse, to be judged by hand.

    The lane's evidence folder holds the script and probe but no render output.
- **#660 and #681 copy (`32c9f2239`).**
  - **What the lane ran.** Focused tests only: typecheck, lint, the Functions build, and `node --check` of the attack-stalls render.
  - **Owed to the release:**
    - `scripts/prompt-596-attack-stalls-render.mjs`, whose view-6 expectation changed;
    - a rendered look at the facilitator console identity headings ("Table one // GM" and "GM // Session operations"), which no runner covers;
    - ticker;
    - typography.

    The handback proposes waiving the other 85 runners: a grep for every changed string matches only the attack-stalls render.
  - **Carried evidence.** The #694 lane's attack-stalls run on `8dec633ce` (84 views, 0 problems) is on a tree that contains `cc0d59f3c`. The 686 round-5 run (84 views, lowest 7.69) is on `58b378c7a`, which also contains it. No source I read records a look at the GM headings.
- **#530 runners (`bc8ae49b9`).** The NAW re-read was NOT A WEAKENING WITH NOTES. Results from the lane's runs:
  - PC09 authenticated recovery: PASS (`a9533c00e`).
  - PC10.3 all-player-disconnect: PASS. The createTime check was reached and passed.
  - Blacksmith render: PASS on run 4 (`bc8ae49b9`), with 8 layout and 12 recovery views, minimum 6.63:1. The 530-flake review later found that this minimum measured the disabled label without its opacity (see 530-flake).
  - `npm test`: 1 failure, `sessionResumeCallable`, an integration failure fixed by `211ce7b17`.
- **#686 and #685 guard (`9533237f5`).** The release gate for this lane was that the owed hand-sample list must be empty. `e09970b7a` (530-flake) met it with `HAND_SAMPLE_MIGRATIONS_OWED = {}`.

  Round 4, before (`4f2be281f`) and after (`53ce3f297`):

  | Check | Before | After |
  |---|---|---|
  | `npm test` | 13392, 1 failure | 13429, 1 failure |
  | Console large text | 274 | 272 (C1/C2) |
  | #681 GM Wolf clue render | 50 views | fails at 15 (R1) |
  | 596 attack-stalls | 84 views | H1, 0 |
  | 596 boarding-lapse | 108/108 | 108/108 |
  | 596 boarding-settlement | 60 views | missed (P1) |
  | 596 docked-craft-panel | 24/24 | 24/24 |
  | 596 gm-range-section | 24/24 | 24/24 |
  | 596 range-wait | H1 at 72 | fails at 67 |
  | Typography | pass | pass |

  Round 5 (`58b378c7a`/`9b036f836`):

  | Check | Result |
  |---|---|
  | `npm test` | 13430/13430 |
  | Console large text | 274/274 and 282/282 |
  | #681 render | 50 views, lowest 6.29 |
  | 596 attack-stalls | 84 views, lowest 7.69 |
  | 596 boarding-settlement | 1 view S1 at 3.66, routed to 617-settlement |
  | 596 range-wait | H1 at 72 |

  Round 6: the #692 render read 7.39:1 in all 6 views, both before (`e14ede722`) and after (`9533237f5`).
- **#530 and #686, 530-flake (`56b8485e4`).**
  - **Owed runs, done on `56abf1b77`:**
    - console large text 284/284, three times (1896 s, 2436 s and 1766 s), with 0 DRADIS timeouts;
    - PC10.3 reconnect, twice: 3 passed each time, the delete finished in 1 pass, exit 0;
    - Blacksmith render (before): pass;
    - `npm test` 13,473.
  - **On the merged tree:** the #692 render passed at `e09970b7a` (`r692-e09970b7a/`), and the 8 DRADIS cases pass.
  - **Blacksmith render (after), at `98d290ab2`:** PASS. 12 views; `capReleased` false (hold 6,063 ms Chromium, 5,303 ms WebKit). Minimum 7.34 to 7.74, against 6.63 before. The 6.63 was the disabled label read without its opacity.
  - **Evidence** (`530-flake-0602/`):
    - `blacksmith-after-98d290ab2/`;
    - `blacksmith-covered-text-diag/`;
    - `pc10-3-stress-final-teardown.log`;
    - `red-pc10-3-stress1-hang.log`;
    - `dradis-diag-probe-timeline.log`;
    - `node22-after-hook-exit0.txt`.
  - **`lane:evidence`** still fails "existing tests modified" for `94c4294c6` and `0a341e3d0`. The handback left those to the reviewer. The NAW ruled `94c4294c6` stricter, and `0a341e3d0` makes teardown failures fatal; the NAW's process note records a chronology deviation for it.
  - **Not a weakening:** `7e58134b2`, `e09970b7a`, `38ec16135`, `ae165a8da` and `98d290ab2`.
- **#691 (`790163136`; emulator proofs on `3a833e7cb`, row 4, released).**
  - **Heavy runs:** `test:functions` 7800 and `npm test` 13462. `test:rules` was not run, because no rules changed.
  - **Emulator proofs.** All went through heavy-run with a clean worktree; each evidence file records `sourceCommit` `3a833e7cb`.

    | Proof | Result |
    |---|---|
    | `prompt-620-render-blacksmith` | PASS: Chromium layout, plus Chromium and WebKit recovery |
    | prompt-596, run 1 (all six) | not run (environment). Playwright wanted WebKit 2359 and only 2336 was installed. Runs 2 and 3 set `PROMPT_596_WEBKIT_EXECUTABLE` to 2336; no browser was downloaded. |
    | prompt-596 attack-stalls, gm-range-section, docked-craft-panel, boarding-lapse and boarding-settlement | PASS (run 2) |
    | prompt-596 range-wait | FAIL in run 2 and in the rerun. Both timed out after 30 s waiting for the WebKit "GM joined" button in `openFacilitator`. The first stopped at script line 354, the rerun at line 437 after capturing 30 views with no problems. This is H1 (#694). |

  - **Range-wait later.** The handback called it "a proof gap until it runs on a tree that has the H1 fix". The #694 lane's range-wait then passed at `8dec633ce`: 150 views, 0 problems. That tree has the H1 fix but not #691. No lane or review file shows range-wait run on a tree with both #691 and #694 (`674084a9b` has both, but its round ran no 596 render). So that run is owed to the release.
  - **Evidence location.** The 691 evidence (`ev-620`, `ev-596b-*`, `ev-596c-range-wait`, `p596*.log`) is in a session scratchpad, not under `dow-notes/`.
  - **Test-only commit.** `f0fe48be9` adds the S1 Highwall cycle-1 test and the N3 `{craft: 'yes'}` cases. 9 of its 12 new cases fail on old code. The coordinator's NAW rated it stricter.
- **#692 (`327b81ca7`).**
  - **Renders:**
    - round 1 at `01d0d2fb4` (`render-692-ratelimit-wait/`);
    - round 2 at `8f675711d` (`render-692-ratelimit-wait-r2/`).

    Both show the 45 s window live, with the notice at 11.52 px and contrast 7.39:1.
  - **Other runs:**
    - `npm test` 13421 and 13424;
    - ticker pass at `01d0d2fb4`;
    - `pc10-3-projection-reconnect` 23 passed.

    The render and pc10-3 last ran at `8f675711d`. After that came only the test-only R4 commit `ee9a5348f` (+20, 0 deletions) and an unrelated merge. The cohort passed 513/513 and `lane:evidence` passed.
  - **Carried:** the 686 lane's round 6 read 7.39:1 in all 6 views at `e14ede722` and `9533237f5`. 530-flake's render passed at `e09970b7a`.
  - **Proof gaps the review records (N7):** Chromium only, one player, and the facilitator path read from code.
- **#694 (`5a57cba61`, then `674084a9b`).** WebKit join loops ("missed" counts WebKit rounds):

  | Code | Loop | Result |
  |---|---|---|
  | 0.6.1 | `loop-0601` | missed 2 of 10 |
  | diagnostic | `loop3` | missed 1 of 6 |
  | `8dec633ce` | `loop-fixed` | 20 of 20 joined (missed 0 of 10) |
  | `d1b1a96f9` | `r2/loop-webkit` | 38 of 40 joined (missed 2 of 20) |
  | round 2 plus instrumentation | `r3/loop-debug` | 40 of 42 joined (missed 2 of 21) |
  | `5a57cba61` | `r3/loop-fixed` | 80 of 80 joined (40 WebKit) |
  | `674084a9b` | `r4/loop` | 40 of 40 joined (20 WebKit) |

  - **Other runs:**
    - renders at `8dec633ce`: attack-stalls 84 views and range-wait 150 views, 0 problems each;
    - `ticker-browser` exit 0 (`full/summary.txt`);
    - `pc10-3-projection-reconnect` exit 0, 10 files and 23 tests, at `d1b1a96f9` and again at `674084a9b` (R23-d);
    - `npm test` 13,420 at `8dec633ce`, 13,423 at `5a57cba61` and 13,494 at `674084a9b`.
  - **Waivers.** The review's N3/R23-d waiver is no longer needed: the proof was rerun at the head.
- **#617 typography (`2c7aad9c8`).** Every check ran on the head, through heavy-run, with WebKit 2336 required:
  - `npm run build` and the bundle check: pass;
  - lint: 0 errors;
  - `test:typography:release-gate`: 14/14;
  - `test:typography:browser`: pass;
  - `npm test`: 13,418;
  - console large text: 289/289, with WebKit 110 ran and 0 skipped;
  - `repositoryGuidance`: 46/46;
  - `lane:evidence`: PASS. `proofs:affected` listed no native proofs; the lane waived the browser-member runners for the two stylesheets.

  The red commit `a56f0d2ac` failed 7 of its 8 new checks. Screenshots are in `617-typography-0602/red/` and `green/`, and after-values in `after-measurements.jsonl`.
- **#617 settlement (`d4348566c`; final checks on `541c91b44`).**
  - **Checks:**
    - build, bundle check, lint, the typography release gate and the typography browser gate: pass;
    - `npm test`: 808 files;
    - console large text: 290/291, 0 skipped.
  - **The one failure.** Test 189 was the Chromium Fleet DRADIS intermittent 20 s timeout. A rerun of it alone on the same head passed 2/2 (`final/dradis-rerun.log`). The later 530-flake lane fixed the cause.
  - **The 596 boarding-settlement render.** 60 views, 0 problems. WebKit narrow-phone default now reads 10.53:1, against 3.66:1 in 686 round 5. Every settlement view reads 9.05:1 or better.
  - **After the #694 round-4 merge (`d4348566c`):** only the build and `lane:evidence` were rerun, and both passed. The browser suites were not rerun.
- **#625 rows (`0cff2eba4`).**
  - **What the lane ran.** Focused tests, `lint:scripts`, typecheck and build.
  - **Owed to the release:** `npm test`, `test:typography:browser` and `test:console-text:browser`. The handback says "Heavy runs: still PENDING".
  - **Waived.** `proofs:affected` lists 53 runners, only because they import the registry. The handback waives them: none calls the finish or validate paths, which are all the lane changes.

## Owner-provisional assumptions

Each entry gives its id, a one-line summary in plain words, and its "Review state" quoted from `docs/PRODUCT_MILESTONE_ASSUMPTIONS.md` at `ace1d7c42`. Where an entry describes a rule, only the review state is quoted.

- **596-A3: locked dice, the boarding reroll and Enriched Warheads follow the operator's seat.** A seat the server reopened ends the wait.
  > **Decided by the coordinator (seat rule for R-S1; R2 kept for S2 and N6). Independent risk review approved at `d89a296a7`, with no must-fix; its S1, S2, S3 (docs) and N1, N2 were repaired in this lane. The re-check approved `0676489c7` with no must-fix or should-fix; its optional RC-N1 (this wording) and RC-N2 (audit pins) were added after. The `boarding-lapse` widening (reading b, result lines, support-only reason) is chosen by the implementer from the sources' silence. Its independent risk review at `02e1cf3b3` requested changes (M1, S1, S2, S4, N1 to N11); they were repaired in this lane, and the rules change needs its own independent review. The crew-lapsed defence default is provisional, pending the owner's ruling on #596. Pending the owner.**
- **596-A8: the Militia count and front line with docked craft.** This entry sits inside "596-A4 to 596-A8". The Militia count takes the ship's own teams plus only the craft teams the crew committed.
  > **Provisional: chosen by the implementer. The independent risk review at `c35fb0ccd` requested changes (M1, M2, S1 to S4, N1 to N9); round 2 repairs them in this lane. 596-A8 is the coordinator's fail-closed reading, narrowed by the implementer to craft teams. Pending the owner.**
- **596-A10: a craft's holder reads its boarding defence on the craft's own record.**
  > **Provisional: chosen by the implementer. The #596 independent risk review covered it (round 2 re-check APPROVED WITH NOTES on `2e71c1f08`), and so did the 0.6.0 release security review (APPROVED WITH NOTES on `2aaeb328f`), whose N1 names one more path: a craft that passes into its holder's custody when its host is boarded and destroyed carries its notice to that holder in the other part of a split fleet within the same cycle. The owner question stays open: accept that path as the craft being back with its holder, or filter retained craft as lost craft are.**
- **596-A11: a player who used Leave no longer holds their craft when a ship is destroyed.** This is the Leave-marker reading (b), new in 0.6.2.
  > **Provisional: reading (b) on the marker, chosen by the implementer from the 0.6.1 review's B2 and R2-N1. The lane's independent risk review found the marker sound (CHANGES REQUESTED for B1 only); Disconnect as a Leave for custody is a provisional assumption recorded from its N6. Reading (b) without a marker was withdrawn after the 0.6.1 review (B2); reading (a) was approved with notes in its round-2 re-check.** The 0.6.2 lane's re-checks found this record correct (round 2) and approved the lane with notes in round 3 on `b7fd3109d`; the reading and Disconnect as a Leave stay pending the owner.

  At `f2d17329c` this state still ended "pending its re-check"; the release commit `ace1d7c42` records the re-check.
- **596-A12: AEGIS with no maintenance this cycle has nothing charged for a Wolf attack.**
  > **Provisional: chosen by the implementer, following the rules' charge lifetime and PC10.5-596-A2, pending the owner.** The lane's independent risk review found that this charge rule holds, checked against the server's turn-end expiry and the other AEGIS charge readers (round 1 on `184ac1d89`, whose CHANGES REQUESTED was for other items; the round-2 re-check, APPROVED WITH NOTES on `8f9fbaa16`), and its N3 follow-up (a range held on an unreadable or later-dated AEGIS record had no facilitator message) is addressed in 0.6.2 by 596-A13.
- **596-A13: a held Wolf range names what holds it and the remedy.** New in 0.6.2.
  > **Provisional: chosen by the implementer, pending the owner.** The lane's independent risk review requested changes to the facilitator copy (R2-B1, round 2) and approved the lane with notes in its round-3 re-check on `b7fd3109d`, which found this record, its limits and the docblock matching the code.

  At `f2d17329c` this state still read "Pending the lane's independent risk review"; the release commit `ace1d7c42` records the review.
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
- **#645 S4: the Wolf Cult card names the other Wolf agent (645-WC-A1).** S4 is that entry's split-fleet disclosure question for the owner; the 0.5.99 record lists it as "#645 Wolf Cult S4, split-fleet disclosure".
  > **Provisional: chosen by the implementer; independent risk review approved with notes (round 2 addressed S1 to S4, round 3 R2-S1 and R2-N1 to R2-N4); the 0.5.99 replacement-role and death paths approved with notes by `dow-notes/release-0599/risk-review-645-wolf-cult-follows-agent.md` (S1, N1, N2, N4, N5 repaired; S4 for the owner); pending the owner.**
- **#645 F1: not found as an owner-pending item.**
  - No assumption entry or earlier release record names a #645 F1 owner decision.
  - The nearest match is 645-SP-O2: a taxi passenger or craft captain sees the navigation of the ship they are aboard. Its review state says F1 is done:
    > **Provisional; awaiting owner confirmation.** The independent risk review of 1114ef281 asked for F1 and F2 above, which are done.
  - The 0.5.96 record lists "#645 plot views (SP-O2, N5–N8, F1–F6)".

## Follow-ups

None of these is built here. Each is filed under its ticket.

- **#589 and #669.**
  - **Risk review notes:**
    - N1: only the pair of Station gates is pinned, not each gate.
    - N2: record wording. The cost of a cursor flip is "one re-read and a brief panel reload per flip". Three callables mint cursors: `getCurrentMemberSession`, `joinSession` and `resumeSession`.
    - N3: pin the `reactors: {}` rollback shape before F4.
    - N4: a stale field in a test helper.
    - N5 to N8.
  - **Handback items:**
    - F1: the 'Station activated' label, which needs its own red rendered check.
    - F2: remove the dead O branch. The action side can go; keep the stored side.
    - F3: a stale comment.
    - F4: stop writing `reactors` once the rollback floor is at least 0.6.2.
- **#596.**
  - **Round 3 next batch:**
    - R3-N1: the refusal sentence is wider than its condition. This was folded into the 660-681 lane.
    - R3-N2: changelog role names. Done.
    - R3-N3: README precision. Folded.
  - **Carried:**
    - R2-N3: the N1 gates RG3 to RG6 are unpinned.
    - R2-N4: RP1 is caught only by the source guard.
    - N2: no facilitator control ends a stale-pointer claim while its holder is away. This needs a server change.
    - N7: the HTTP harnesses send Leave without a generation (`test-pc08-boarding-carryover-http`, `test-pc10-8-capybara`).
    - Retained craft cannot be re-docked.
    - Two Gorgoneion Captains name nothing.
  - **Handback round-1 follow-ups:**
    - a retained craft cannot be reclaimed;
    - parked custody still names the departed holder;
    - Gorgoneion;
    - other unsettled support state;
    - no table settlement for range holds.
- **#617.**
  - **Typography next batch:**
    - N2: the #666 held-note notice first appears below the fold at 320 px with 200% text.
    - N3: the #681 receipt ids wrap.
    - N7: changelog wording for the 0.6.1 badge item.
    - N8: the amnesty offline state shows "No private offer is addressed to this ship." above the reconnect alert.
    - The Commander's "Condition //" and "Captain response //" lines escape the 7vw caps.
  - **From the 530-flake handback:** the cargo select "Choose car▾" is clipped.
- **#625.**
  - **NAW notes:** R2-N1 to R2-N6, and N3, N4, N5 and N7.
  - **Handback items:**
    - tick the #625 boxes;
    - the session2 receipt;
    - make explicit `emulators:configure -- 6` refuse;
    - the "as landed" wording. Fixed.
- **#660 and #681.**
  - **NAW notes:**
    - N1: the escape-record refusal reason. This is a behaviour ticket.
    - N2: the 41 item-9 strings are not player-readable. The owner decides the guard's scope.
    - N3: C5 order.
    - N4: name the stale-station refusal in the panel.
    - N5: courier rows overlap.
    - N6: the 'denies kicked' row disconnects.
  - **Copy:**
    - the lowercase "scouting is only available…";
    - "Voyage 33-0 docking are…".
- **#666 and #672.**
  - **Round 4:**
    - edge (c) E2 to E4: keep a panel-held attempt in the page hold while its retry is out;
    - an optional status-anchor pin (R4-UNANCHORED).
  - **Carried:**
    - R3-b (KP5);
    - R3-c (KP8, pre-existing);
    - R2-a: sign-out names no instance (`visibleToUids`);
    - R2-e;
    - N10. Its wording is stale for the relay (R2-c).
    - N11;
    - relay edges (a) and (b).
  - **0.6.1 security S1 (R2-2):** already fixed in 0.6.2 by 666 rounds 3 and 4 (`1edaaa84b`). No new lane was needed (gap map, 02:01Z).
- **#530 and #686 (530-flake), the causes.**
  - **DRADIS.** The fixture blocks the network. About 10 s after load, Firestore reports itself offline, and the app correctly withdraws the cached facilitator chart (`onGmDiscovery(null)`). The NAW calls this a "Fixture artefact. It masks no product behaviour that a player would hit."
  - **PC10.3 reconnect teardown.** The emulator aborted a delete with a transaction lock timeout. BulkWriter then queued its retry after `flush()` had already run, so the retry was never sent and `recursiveDelete` never resolved. The teardown now deletes in bounded passes (`deleteTreeInPasses`, up to 5 passes) and exits 1 on any failed step.
  - **Blacksmith 4.15.** The 4.15:1 reading was `p.console-workspace__eyebrow`, read while the full-screen "FLEET TRANSMISSION // CYCLE INITIALIZATION" interstitial covered the page. When visible, the text reads 7.74.
  - **The disabled-control exemption (`38ec16135`).** Disabled controls are listed, not sampled. The NAW calls this "a narrowing of scope", disclosed and WCAG-exempt.
  - **Next batch (530-flake handback).** The PC10.3 station-loss and attack-reconnect runners, and the casting session's `f.cleanup()`, still use `recursiveDelete` with BulkWriter's default retries. Their teardown failures still exit 0. Suggested fix: move `deleteTreeInPasses`, `teardownProblem` and the exit code into the shared casting session.
  - **NAW notes:**
    - N1: PC10.3 should set the exit code inside `finally`.
    - N2: verify the tree is empty after the delete.
    - N3 (lane 686): the guard should require every `contrastSamples` entry to come from the sampler.
    - N4: font size in the recovery views is recorded, not asserted.
    - N5: a theoretical skip in the coverage check.
    - N6 (lane 686): hit-test again after `place()`.
    - N7: no element clear at rest, or a missing panel, crashes the run instead of failing with a named problem.
  - **530-runners NAW:**
    - R2-1;
    - R2-2, fixed by 530-flake;
    - R2-3, which became #691;
    - R2-4, which became #692;
    - r1 N-6 to N-9, not re-checked;
    - handback items N-7, N-8a, N-8b and N-9, `runCommand` SIGHUP, and the suite process group.
  - **Lane 686 module (530-flake handback):** refuse covered or off-screen text, and name interstitials.
- **Product question P1, OWNER-GATED (`review-530-flake-0602.md`).** The disabled `.cic-action-button` uses `opacity: 0.4`, so its label paints at about 1.9:1 (1.92:1 and 1.97:1 on the two grounds). The review asks whether inactive controls that players read should keep a legibility floor, for example 3:1. The same style renders LOAD SHUTTLE and UNLOAD SHUTTLE at about 2:1. Recorded; not changed in 0.6.2.
- **#686, #685 and #684 (guard).**
  - **Round 6:** R1, P2, P3, G1 (guard regexes a and b), and an optional poll skip.
  - **Round 5:** R1, P2, P3, a test-name nit, and the rest of N3.
  - **Round 3:** B1-a, B1-b, and the rest of N3. P-rect was done in round 5.
  - **Round 1:**
    - N1: paint above the text;
    - N2: inset shadow, svg, pointer-events and partial paint;
    - N3;
    - N5, N6 and N7;
    - N8: the sampler browser test is not in CI; record lowest ratios; the blue probe.
- **#691.**
  - **Handback next batch:**
    1. Seed the fuel record at the start of cycle 1.
    2. The demo shows no Blacksmith control: `startSinglePlayerDemo` seeds no `shuttleControl`.
    3. The Wolf range lifecycle at emulator level. Its range-wait proof is still owed on a tree with #691 and #694.
    4. A `shuttle-not-fuelled` reason, with its own static client line in `commandErrors.ts`.
    5. The Pallas/Chepu relocation reader should move to the shared reader.
    6. Review N4: Macaw second-ship dismantling is still reachable unfuelled, with a generic line.
    7. Review N8: engineering dismantling reads no repair allowance, though the panel copy says it uses one.
  - **Review notes not in that list:**
    - N5: the relocation callable keeps its strict read. Optional.
    - N6: on a corrupt record, the range support view can name the fault to a non-holder. Pre-existing, in the #660 S4 class.
- **#692.**
  - **Review notes:**
    - N3: the `listGmInstances` hold.
    - N4: a direct send can overtake.
    - N5: README.
    - N6: test isolation.
    - N7: proof gaps (Chromium only, one player, the facilitator path read from code).
    - N8: the cold-view wait line under reselect. **An owner call.**
    - N9: the catch path replaces the reselect instruction on the first refusal.
    - N10: a closed-history tab return raises the notice again after 1.4 s.
    - An optional copy nit: "This console" appears twice.
  - **Handback items:**
    - the count does not tick;
    - a 0 to 2 s gap;
    - README;
    - the 0.72rem notice.
- **#694.**
  - **The accepted cost (probe A1, round 4).** Suppose a claim's reply was dropped and is being watched, and the member never reads as facilitator again. The claim then stays remembered through two reconnects, with no list. A Leave then forgets it and closes the watch, and a claim in the next session installs directly. The round-2/3 review accepted this cost with R23-a's fix: only the session service and the store read the remembered claim, so no screen waits on it.
  - **R4-a (optional).** Nothing stops a later edit from bypassing the shared `canConfirmDroppedGmClaim` check in the watch callback alone. Such an edit would loop. Two options:
    - add the S2 ordering as a lane test, so that edit hangs CI instead of passing;
    - in the callback, close the watch and run the confirm from `queueMicrotask`.
  - **R4-b (informational).** The R23-b red test (`ee807c88d`) counts every store subscription made after its spy, not only the watch.
  - **N4 (pre-existing class).** A short double-press window remains while the confirm's list is in flight. A second Join starts a second claim, and the first instance stays live until its lease lapses.
  - **N5.** Resolved for a reconnect while the reply is out (round 2/3). R23-a covered the remaining ordering and is resolved in round 4.
  - **N6 (informational).** The confirm is `void`-launched. No unhandled rejection occurs in practice.
- **pako 3.0.3.** Making pako 3.0.3 a dev dependency for P637 gzip parity (#530) is still owner-pending. It is carried from 0.6.1: the red `8b7889956` was reverted in `e6c2a3715`.
- **The 0.6.1 closeout TODO** (gap map, 01:53Z): "tick delivered boxes in #666/#672/#685/#686 and #617 items 1-3".

## Release validation

All local, Node 22.12 on macOS, in the release worktree on emulator row 1,
with every heavy step run through `scripts/heavy-run.mjs` (a slot in the
repository's default `heavy-slots` folder, a 1-minute load under 8,
`nice -n 19`). The CI mirror ran steps 03 to 28 on `ecb3d376b`, 29 to 33 on
`ace1d7c42` (which adds only the assumptions doc) and 34 to 44 and the P637
rerun on `04f2c0def` (which adds only the P637 baseline). The load at a step's
start ranged from about 1.4 to 4.2.

**Coordinator checks repeated here.** `npm run ci:fingerprint` matches
`091f3ea3…` on `85a83049b` and in the mirror (a version-only bump leaves it
unchanged). The deploy selector, run on `ecb3d376b` and `ace1d7c42`, is
recorded under [Deploy and rollback](#deploy-and-rollback).

**`npm run lane:evidence -- origin/main`** on `04f2c0def` (merge base
`eb25e233de09`, 252 commits):

| Section | Result |
|---|---|
| `proofs:affected` | PASS: 85 runners listed (57 untraced writes, 13 files not analysed, 13 client files); each ran or is waived in the S9 record below |
| Private source seven-word runs | PASS: 0 runs in the added lines and commit messages (library from `git config dow.privateSourceLibrary`) |
| Commit messages | PASS: 252 commits, no closing keywords or attribution lines |
| `git diff --check` | PASS |
| Existing tests modified | **FAIL**, as expected: `94c4294c6` changes `scripts/prompt-620-render-blacksmith.mjs` with `scripts/native-runner-checks.mjs`, and `0a341e3d0` changes `scripts/test-pc10-3-reconnect.emulator.mjs` with `scripts/pc10-3-reconnect-harness.mjs`, each a runner with its shared helper in one commit. The 530-flake lane's not-a-weakening review (`review-530-flake-0602.md`, NOT A WEAKENING WITH NOTES on `56b8485e4`) ruled both; the reasons are under [Tests](#tests-added-changed-skipped-or-deleted-and-why). The other 161 existing-test changes are each in a test-only commit for its lane's not-a-weakening or risk review |
| Overall | `RESULT: FAIL (existing tests modified)`, for those two commits only |

**CI mirror** (every `verify` step in CI order):

| Step | Result |
|---|---|
| Typography release gate | 14/14 |
| Proof preflight | passed |
| PC10 base proofs | 22/22 |
| Branch cleanup, deploy batching, local CI handoff, auto-merge, tooling contracts | 39/39, 32/32, 85/85, 108/108, 86/86 |
| Roadmap, prompt tracker, coordination docs, threat model | current; 68/68; passed; 9/9 (8 threats, 12 controls) |
| CI fingerprint, copy consistency | match (`091f3ea3…`); passed |
| Lint, lint scripts | 0 errors (23 warnings, none new); 0 problems |
| Unit | 484 files, 5,690 tests |
| Functions | 324 files, 7,804 tests |
| Rules | 10 files, 248 tests (includes the #596 Leave marker pin the lane owed) |
| Casting build, built-site gate, font consistency | rc 0; passed; 69/69 |
| Red alert browser, PC10 base browser | 1/1; 12/12 |
| Typography browser | passed (56 PC01 cases, 7 surfaces, 8 Voyage renders, 4 viewports, both motion profiles) |
| Cycle briefing browser | 6 renders, 2 held 200% scroll checks, 6 GM access reach checks |
| Site access browser | 10/10 |
| Console large text (`CONSOLE_TEXT_REQUIRE_WEBKIT=1`) | **286/286, WebKit: 112 ran, 0 skipped**, 1,811 s on `ace1d7c42`; no Fleet DRADIS timeout; no leaked Vite folder |
| Console notices | 1/1 |
| Ticker browser (release-critical smoke gate) | 47/47 (24 smoke cases, the normal and reduced lifecycle proofs) |
| P637 render performance | **failed on v31** (raw 1,869,057 against 1,865,412); recalibrated to v32 in `04f2c0def` (see [Release metadata](#release-metadata)); **passed on v32** (`04f2c0def`) |
| Bundle size, Functions build, Functions artifact | passed; rc 0; verified |
| PC10.1 emulator (`test:pc10-1:emulator`) | 5/5 (1, 1 and 3) |
| `git diff --check origin/main HEAD`, PC11 live base contract | clean; 20/20 |
| Dismantling words, phone scenes (WebKit required) | Chromium 9 ran, WebKit 9 ran, 0 problems; the same |
| PC08 scene layout | 2/2 |
| `tsc -b` (typecheck) | rc 0 |

The console large-text gate ran its full 286 cases with WebKit required and
did not hit the 0.6.1 Fleet DRADIS fixture timeout, so there is no DRADIS
finding to diagnose on this candidate; the cause of the 0.6.1 timeout stays
unestablished (0.6.1 record).

**CI on the pull request.** PR #695's `verify` on `04f2c0def` (run
48728425980): attempt 1 was cancelled by the job's 60-minute limit at "Build
functions", after every earlier step passed; attempt 2 passed in 53 m 28 s,
with the CI host's landing JavaScript at 1,869,057 raw and 510,512 gzip bytes
under the v32 limits. `closing-keywords` and `deploy-targets` passed. See
[Proof gaps](#proof-gaps) for the timeout.

**Native proofs (S9).** All on `04f2c0def`, one run at a time on emulator row 1
through `heavy-run`, between 06:26Z and 11:27Z: 94 runs, 86 passing. Every
failure was diagnosed before any rerun; a failure that failed again was
stopped, not run a third time. Logs: `dow-notes/release-0602/release/validation-logs/s9/`.

| Runner | Result | Time | Notes |
|---|---|---|---|
| PC10 split Wolf attack, PC10.5 attack with unheld craft, PC10.7 Battle Sheet Admiral | pass | 125 s, 55 s, 43 s | — |
| PC10.3 reconnect | **pass, exit 0** | 87 s | 3/3 subtests, and the runner now exits (the 0.6.1 teardown hang is gone). The teardown still logs five "Transaction lock timeout" aborts from read-only `readFleetGroupNavigation` while the fixture deletes the session, as 0.6.1 diagnosed; the harness change `0a341e3d0` no longer waits on them |
| PC10.3 all-player disconnect | fail, then **pass** | 204 s, 206 s | Run 1: L3.2 "The resolved grievance is offered for revision, not as a new submission", an instantaneous `count()` of "Revise grievance" read 0 right after the current-grievance article appeared; the run's later screenshot shows the button, and L3.3 passed. The queued grievance took the same expiry path as the passing 0.6.1 and lane runs. Rerun: 2/2 |
| PC10.3 projection reconnect | pass | 43 s | 10 files, 23 tests |
| PC10.3 station loss | pass | 106 s | 3/3; teardown read: emulators shut down, no lock-timeout abort |
| PC10.3 attack reconnect | pass | 86 s | 1/1; teardown read: emulators shut down, no lock-timeout abort |
| GM facilitator responsibility, Ring (PC10.6 V1) | pass | 114 s, 69 s | — |
| PC07 full attack HTTP, PC07 clock HTTP | not run, then **pass** | 63 s, 24 s | Run 1 of each exited 127 before any test: my S9 wrapper's `inner.sh` was missing from the space-free scratch path. Fixed, rerun once |
| PC07 unavailable EO and Press, PC07 split HTTP | pass | 123 s, 37 s | — |
| PC09 positive (ordinary return rebuild) | fail (dice), then **pass** | 179 s, 221 s | Run 1: Wolf attack 1 destroyed two ships, the Icebreaker among them, so the Icebreaker engineer's Blacksmith repair was refused, correctly, with "Flee the destroyed ship before taking another ship action." (the #530 destroyed-ship runner gap 0.5.97 recorded); 12 checks had passed. Run 2: 24/24 |
| PC09 authenticated recovery | pass | 162 s | First attempt; no dice retry was needed |
| PC08 boarding, PC08 DRADIS shuttle airspace HTTP | pass | 77 s, 480 s | — |
| PC11 launch | pass | 84 s | — |
| #596 must-runs: PC10.7 craft, PC08 composed attack, PC06 demo, PC06 maintenance refuel | pass | 57 s, 161 s, 20 s, 13 s | — |
| Base game | pass | 2,748 s | — |
| Capybara default, Capybara STAYS | pass | 2,212 s, 2,332 s | — |
| #596 attack stalls render | pass | 152 s | 84 views, lowest 7.69:1; no "GM joined" setup miss this time |
| #596 GM range section, boarding lapse, docked craft panel renders | pass | 103 s, 316 s, 106 s | 24, 108 and 24 views; lowest 7.69, 6.14, 6.34 |
| #596 boarding settlement render | pass | 279 s | 60 views; the settlement legends and lines read 10.06 to 10.53:1 in WebKit at narrow phone (the brief expected at least 9:1); lowest overall 6.6 (the muted receipt) |
| #596 range-wait render | **fail twice, stopped** | 798 s, 964 s | Both runs: the same two problems, `gm-boarding-lapse-line`, Chromium and WebKit, desktop default text, "text contrast 1.09:1 below 4.5:1"; every check passed (150 and 174 views). Diagnosis: the GM's "SURVIVOR POPULATION THRESHOLD REACHED" alert dialog covers the GM console in every `gm-boarding-lapse-line` screenshot, at every size; at desktop default the sample lands on its pale heading, elsewhere on its dark panel. The #694 lane's passing run shows the same dialog. Reported to the coordinator; see [Proof gaps](#proof-gaps) |
| #692 rate-limit wait render | pass | 102 s | — |
| #620 Blacksmith render | **fail twice, stopped** | 206 s, 207 s | Both runs: one problem, recovery / Chromium / waiting / narrow phone 200%, "text contrast 4.15:1", amber on a pixel ground `rgb(92,51,18)`, `contrastCovered: []`; every other view 7.34 to 7.74. Diagnosis: the full-screen cycle-start transmission covers the console in that capture, and in seven more of the twelve (all six WebKit views); `.intrusion` has `pointer-events: none`, so the render's hit-test sees through it. The 530-flake lane's passing run shows the same overlay. Reported to the coordinator |
| #620 Ally, Chacau, Philia and Endeavour field-upgrade renders | pass | 6 s, 6 s, 6 s, 3 s | Each: phone, desktop and short landscape, full and reduced motion |
| #681 GM Wolf clue render | pass | 165 s | 50 views, lowest 6.29; it records the known wrapped receipt ids (#617 N3) |
| #666 note-copy render | pass | 79 s | First run of the lane's probe: Chromium and WebKit at 320 px with 32 px text, 1440×900 and 844×390; the reply-lost and other notices are in view, below the header, with no overflow, split words or sideways scroll, and no errors |
| The other 48 `proofs:affected` runners | pass | 13 to 865 s | command receipt (the three Functions emulator files: 109 tests), companion Firestore boundary, PC09 P-station producer auth, #617 live large text, #623 contention, #666 player release on clear, GM P.D.F. news relays, ticker live short landscape, PC05 jump concurrency, PC06 fleet groups, Gorgoneion support, jump system, mission transaction, scout taxi, Starlight refuel, Voyage host sync and Voyage maintenance, PC07 airspace, maintenance matrix, member history, navigation and normal UI, PC08 tour session recovery and Union shuttle, PC09 aftermath branches, composed attack, crisis election, deduction prelude, DRADIS recovery, Executive workspace, threats, Voyage hooks and Wolf agent detector, PC10.1 explorer discovery and scientist, PC10.2 attack scrap, Boa reclamation and wing mission, PC10.3 mission privacy, mission reconnect, private audiences, role reassignment and stale actions, PC10.5 station, PC10.6 Nebula, PC10.7 base sparse, PC10.8 Capybara isolation and sparse |

**Waived, with reasons.** `scripts/proofs-affected.mjs` is the tool that
lists the runners, not a runner. The two PC10.1 runners
`test-pc10-1-candidate-discovery` and `test-pc10-1-fieldwork-reload-reconnect`
ran as CI mirror step 35 (`test:pc10-1:emulator`, 5/5). The three Functions
emulator test files ran inside the command-receipt run above. So every one of
the 85 listed runners ran.

**Temp folders.** After the browser gates no `*-vite-*` or
`playwright_chromiumdev_profile-*` folder from these runs was left in
`$TMPDIR`, so there was nothing to delete.

## Proof gaps

- **Deployment and live behaviour.** Everything above is local, plus the
  pull request's CI. The 0.6.2 deployment, its "Verify deployed surfaces"
  step and gameplay on the live site are not verified by this record.
- **CI `verify` is close to its 60-minute limit.** The pull request's first
  `verify` run on `04f2c0def` (run 48728425980, attempt 1) was cancelled by the
  job's `timeout-minutes: 60` at "Build functions", after every earlier step
  had passed, including P637 on v32 and the bundle size. Against 0.6.1's
  passing run (48675190431, 52 minutes) the unit step took 116 s longer, the
  console large-text check 254 s longer (286 cases against 274) and the
  computed-style typography gate 48 s longer; most of the difference is the
  runner, since the test counts grew by about 2 to 4%. The rerun (attempt 2)
  passed in 53 m 28 s. A slow runner can time out again; the workflow is
  unchanged here (a workflow change is outside this release's scope and its
  landing rule).
- **CI host gzip.** The CI host measured the landing JavaScript at 510,512
  gzip bytes (local 510,005), a 507-byte gap where versions 29 to 32 assume
  473; v32's 511,978 limit still holds 1,466 bytes of margin. Local parity
  still waits on the owner's decision about a gzip library (#530).
- **PC10.3 all-player disconnect, L3.2 revise control.** See the S9 record:
  the first run failed an instantaneous count of the "Revise grievance"
  button; the diagnosed rerun passed 2/2 on the same tree. The cause of the
  transient is not established: the panel renders that button and the
  "Your current team grievance" article from the same value in one render, and
  the screenshot taken seconds later shows both. The runner's instantaneous
  `count()` (unchanged since 2026-11-10) is a candidate #530 follow-up; it is
  not loosened here.
- **PC09 positive, dice.** The first run failed when Wolf attack 1 destroyed
  the Icebreaker, whose engineer then had to flee before the Blacksmith repair
  ("Flee the destroyed ship before taking another ship action."), the same
  #530 destroyed-ship runner gap 0.5.97 recorded. The rerun passed 24/24.
- **#596 range-wait render: the GM boarding-lapse line is never seen.** The
  render failed twice on the release head, and its `gm-boarding-lapse-line`
  screenshots, here and in the #694 lane's passing run, all show the GM's
  population alert dialog over the console. So the visible GM boarding-lapse
  line (596-A3's widening, the #596 review's S3) is unproven by this render;
  its text is read from the DOM (`lapseLineOnGmConsole-*` passed) and the
  separate boarding-lapse render passed. The fix (dismiss the alert, or fail a
  view whose target is under an `alertdialog`) is a runner change for a
  not-a-weakening review, not made here.
- **#620 Blacksmith render: one view samples under the cycle transmission.**
  It failed twice; the full-screen turn-start transmission has
  `pointer-events: none`, so the render's hit-test cannot see it, and the
  530-flake lane's passing run shows the same overlay. In the rerun's twelve
  context screenshots the transmission covers eight, all six WebKit views
  among them; only four Chromium captures (retry-ready at narrow phone 200%,
  short landscape and short landscape 200%, and waiting at short landscape
  200%) show the Blacksmith panel itself. So the render's other readings of
  7.34 to 7.74:1 are mostly of the overlay, and the panel's visible contrast
  in WebKit is unproven by it. The runner fix (wait for the transmission to
  end, or treat a painted `pointer-events: none` overlay as covering) is for a
  not-a-weakening review, not made here.
- **#596 Settings line.** No render of the Settings Disconnect line for a
  shuttle holder ran in the lane or here; it is listed for the release
  typography review.
- **The 0.6.1 Fleet DRADIS fixture timeout** did not recur (286/286 here and in
  CI), so its cause is still not established.
- **Owner-gated.** P1 (the disabled `.cic-action-button` at about 1.9:1), the
  owner-provisional assumptions above, #694 A1, #692 N8 and pako 3.0.3 stay
  with the owner.
