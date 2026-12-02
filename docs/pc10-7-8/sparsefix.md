# PC10.7 lane `sparsefix`: the sparse Base proof after #628

Lane branch `lane/sparsefix-20261201`, worktree `../dow-worktrees/lane-sparsefix`,
emulator row 4. Cut from `integration/pc10-7-8-20261201` at `a687a96e4`
(lane battlesheet merged, release candidate 0.5.90).

Proof tooling only. No product code under `src/` or `functions/src/` changed.

## G3.1–G3.3 native sparse proof after #628

**Status: met.** The native 8-player sparse runner
([`scripts/test-pc10-7-base-sparse.emulator.mjs`](../../scripts/test-pc10-7-base-sparse.emulator.mjs),
first accepted in [base2.md](base2.md)) passes again on the candidate.

### Why it broke

#628 (owner decision `PC10.7-628` in `docs/PRODUCT_MILESTONE_ASSUMPTIONS.md`;
built in [battlesheet.md](battlesheet.md)): with no Executive Officer seated,
the Admiral operates the AEGIS Battle Sheet, and the Wolf attack waits for the
Admiral's choices instead of resolving AEGIS ranges itself. The runner seats
the Admiral at 8 players with no Executive Officer. It still assumed that
nobody owns the Battle Sheet, so it only watched each range.

### Failing run (unchanged runner)

| | |
|---|---|
| Source | `a687a96e4`, worktree clean; compiled Functions 239 `.js` files, sha256 `43a6a6ab…6d03` |
| Session | sparse `FbfhriPH0WbSkxapcCNL`, 00:33:11Z–00:47:23Z (2026-12-02) |
| Result | `failed`, `Timed out waiting for medium-range` after 180 s |

The attack held at `currentStep: long-range`, `status: declared`, revision 3.
The facilitator's decision summary read `battleSheetOperator: "admiral"`, with
the range `pending` on the Admiral's uid (`actionCount` 1).
`commandAndControl` was `unavailable` (`uncharged`) and `enrichedWarheads` was
`unavailable`. Setup, dropout and return, Cycle 1 maintenance, the jump, the
mission and the attack window, staging and declaration races all passed before
the hold. This is the expected result of #628, not a product defect.

### Change

`59d4aa559` (test tooling):

- **Operator from the server.** The targeting loop reads
  `decisionSummary.battleSheetOperator`; no role is hard-coded. If the server
  offers that operator a pending Enriched Warheads choice, it passes. If Command
  and Control is eligible, it passes, as the full-table runner's Executive
  Officer does. At each range, the operator fires every AEGIS action the server
  offers and assigns hits to the first live contacts. It uses the full-table
  runner's pattern, including the "closed before choice" re-read.
- **New assertions.** The summary names the Admiral. Each committed range
  decision has `actorRoleId: 'admiral'`. Any committed Command and Control pass
  and warhead choice carry `actorRoleId: 'admiral'`. The AEGIS boarding reroll
  (`boardingRerollChoices.aegis.actorUid`, which has no role field) is the
  Admiral's.
- **Existing assertions** are unchanged. The only removed line was the stale
  `attack.ranges.push({ range, status: 'opened' })`, which recorded a range
  without asserting anything.
- **Stale comment.** The header of `scripts/test-pc10-7-base-game.emulator.mjs`
  no longer says AEGIS weapons are unavailable without an Executive Officer.

### Passing run

| | |
|---|---|
| Source | `59d4aa559`, worktree clean; compiled Functions 239 `.js` files, sha256 `43a6a6ab…6d03` (same tree as the failing run) |
| Runtime | Auth/Functions/Firestore emulators via `emulators:exec` on row 4, Vite dev server (StrictMode), headless Chrome |
| Clock | Real, 00:48:13Z–00:59:39Z (2026-12-02); no clock write |
| Result | `passed` |
| Sessions | sparse `EXBbnHfkwPR55HpD9qJk`, zero-eligible `fgSQrcVAOidK9qEUzPHh` (both left active in Cycle 2, as in base2) |
| Actions | 246 callable calls (189 HTTP). 14 refusals, all expected: 9 race losers or cross-facilitator replays, and 5 boarding special-choice polls made before boarding opened |
| Return | heartbeat failures 0, browser errors 0, wrapper exit 0; emulators and Vite stopped |
| Evidence | `final1.log` and `final1/evidence.json` under the session scratchpad's `pc10-7-8/sparsefix/` (temporary; not committed, as base2's were not). The failing run's files are `fail1.log` and `fail1/` beside them |

The Turn 1 attack, played by the Admiral as Battle Sheet operator:

- Summary: `battleSheetOperator: admiral`.
- Long Range: missile launchers, 1 hit assigned, `actorRoleId: admiral`.
- Medium Range: missile launchers and point-defence lasers, 2 + 2 hits,
  `actorRoleId: admiral`.
- Short Range: point-defence lasers, 2 hits, `actorRoleId: admiral`.
- Boarding: four crews committed security teams (AEGIS by the Admiral). The
  Admiral took the AEGIS reroll (dice 0–2), and the reroll was recorded under
  the Admiral's uid.
- The attack resolved at revision 16 with 10 surviving Wolf ships and no ship
  destroyed. The other G3.1–G3.3 checks passed as in base2: the automatic Wolf
  policy on six seated roles, dropout and return with the draft and dice
  intact, every GM race committed once, the cycle advanced once, Cycle 2
  maintenance, and the zero-eligible session continued into Cycle 2.

### Limits

- **Paths that did not arise.** AEGIS Command and Control was uncharged and
  Enriched Warheads were unavailable in this scene. The server recorded both
  before the runner's first targeting read, so the runner's warhead and
  Command and Control paths and their `actorRoleId` assertions did not run.
  The battlesheet lane's 12-player attack covers the Admiral's Command and
  Control pass.
- **Attack outcome differs from base2.** The scene matches base2, but the dice
  do not. In base2, with no AEGIS fire, the Quellon was destroyed. Here, no
  ship was destroyed, so the Quellon "skipped as destroyed" branch did not run
  in Cycle 2.
- **Same limits as base2.** Facilitators and four crew are HTTP actors, the
  rest are browsers on the Vite dev server, there is no App Check, and this is
  not production or deployment proof.

### Checks

- `node --check` on both runners.
- `npx eslint` on the sparse runner: 23 findings before and after the change,
  all the existing `no-inner-declarations`. `npm run lint` covers only
  `.ts`/`.tsx`.
- `git diff --check`.

### Assumptions

None new. The runner holds back warheads and Command and Control (pass), as
the full-table runner's Executive Officer does.
