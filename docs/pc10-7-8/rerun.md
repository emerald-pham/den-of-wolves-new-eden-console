# PC10.7 + PC10.8 lane `rerun`: both full-game native proofs on the 0.5.90 candidate

Lane branch `lane/rerun-20261201`, worktree `../dow-worktrees/lane-rerun`, cut
from `integration/pc10-7-8-20261201` at `f11b7f658`. Emulator row 2 (Auth 9119,
Functions 5021, Firestore 8100, Eventarc 9319, Tasks 9519, Vite 5175). Node
22.12.0, installed Chrome 158.0.8127.88 headless, local project
`demo-dow-pc10-3-reconnect`. Every run used a fresh session that `createSession`
made in that run. No session was stitched. Each run's tree was clean
(`worktreeClean: true` in its evidence).

Why the reruns: after the accepted runs (`base` at `4995d729e`, `capy2` at
`2b8ccd956`), later lanes changed attack, boarding, pursuit, jump and Nebula
code. The coordinator later asked for both games to be run again on the newer
candidate (b2fix5, battlesheet #628, bsfix, bsfix2 and bsfix3).

This lane changes no product code. The only code change is one runner commit
(test tooling): `0c4294b45`.

Evidence lives in the lane scratchpad and is not committed:
`/private/tmp/claude-501/-Users-emeraldpham-Documents-Minimal-Viable-Product-den-of-wolves-new-eden-console/f5ca5068-a774-4010-8b67-c5cc8914fcdd/scratchpad/rerun/`.
Each run directory holds `run.log`, `evidence.json` and screenshots.

## Base game (`scripts/test-pc10-7-base-game.emulator.mjs`)

Cohort, the same in every run: 14 Auth accounts (13 players and 1
facilitator), 13 active players, 1 facilitator, 2 real Chrome contexts (Admiral
and Shepherd Scientist), 12 HTTP actors, 0 humans, 1 physical device. The
disclosed shortcuts are unchanged from `docs/pc10-7-8/base.md`. Every Team Phase
ran on the real clock, except in the labelled diagnostic run.

| Run | Source | Session | Clock | Started → ended (UTC, 2 Dec unless noted) | Result |
|---|---|---|---|---|---|
| `base/` | `f11b7f658` | `1XTTrkUUkzBoZ9pDLv7H` | real | 1 Dec 23:54:35 → 00:39:05 | **failed** at the Cycle 5 → 6 advance (runner; see below) |
| `base-diag1/` | `0c4294b45` | `4xLoCj3rRb6iXp5UUgBv` | diagnostic fast clock | 00:42:49 → 00:59:44 | diagnostic-complete; earns no credit |
| `base-final/` | `0c4294b45` (`f11b7f658` + runner) | `RtvXGwqWPbUmJyM10jBC` | real | 01:00:16 → 01:45:12 | **passed** |
| `base-tip/` | `3ab693e58` (merge of integration `e07ebf9bd`) | `o2fEpH7Jkh4C6XzI7Zs1` | real | 01:45:52 → 02:29:02 | **passed** |

### The failure on `f11b7f658` and why it was the runner

The run reached Cycle 5's Coordination Phase without a problem. After four
ships jumped to 6837 in Cycle 3, fleet-1's pursuit was 4. In that run the AEGIS
and Shepherd stayed at 1413. No ship had fuel to jump in Cycles 4 or 5, so
pursuit rose 4 → 6 → 8 → 10. The facilitator's advance into Cycle 6 committed and
opened the pursuit emergency decision (`awaiting-gm-decision`).

The runner then tried to clear the turn-advance interstitial and was refused:
`clearTurnAdvanceInterstitial: Gameplay is paused while the facilitator
decides whether to offer an emergency jump.` The failure snapshot and
screenshots are kept in `base/`.

The product behaviour is correct, confirmed with the rules skill (core rules,
Pursuit track and Emergency jump):

- Pursuit is +2 a turn, −1 for each system from 0000. At 10 the run fails
  unless the facilitator offers the once-per-game emergency jump. The offer is
  not mandatory.
- Under the earlier movement rule, every jump subtracted the destination's
  full depth, so this route never reached 10. Lane `pursuit` (#626) corrected
  that, and the accepted run predates the fix.

This is the case the brief names: the new pursuit rule ends the game
differently. It is not a product defect.

**Runner change** `0c4294b45` (test tooling only). When an advance opens the
window, the facilitator reads the decision from its own entitled
`gmDiscovery/current` projection and offers the emergency jump through the
ordinary `advanceTurn` decision. The runner records the replay of that exact
request.

Next, one crew member at the group's furthest system makes the emergency
`jumpShip`. The destination is the nearest deeper system that is not a Wolf
site (L or M), the Level 5 Planet (G) or the Ion Nebula (I): 4753, at depth 4.
That crew member also sends the exact retry and the runner asserts it replays.
The runner then asserts that the window has closed and play resumes. No
existing assertion was changed or removed.

The diagnostic run checked the change before the real-clock run.

### The accepted runs

| | `base-final` (old candidate) | `base-tip` (new candidate) |
|---|---|---|
| Callable calls | 784 (97 through the browsers' SDK): 766 accepted, 18 refused | 652 (83 through the browsers' SDK): 630 accepted, 22 refused |
| Pursuit emergency, Cycle 6 | fleet-1 at 10. The facilitator offered (the exact replay was accepted). The Dione President took the Dione 6837 → 4753. Pursuit went 10 → 8 and the window closed | fleet-1 at 10. The facilitator offered (the exact replay was accepted). The Wing Commander took the AEGIS 6837 → 4753. Pursuit went 10 → 8 and the window closed |
| Emergency damage | Dione: Jump Drive plus half of its other consoles (8 systems damaged), all fuel spent | AEGIS: Jump Drive plus half of its other consoles (9 systems damaged), all fuel spent |
| Ending | final-cycle, `completed`, Cycle 6, then debrief | final-cycle, `completed`, Cycle 6, then debrief |
| Frozen ledger | final survivors 62,610; surviving ships AEGIS, Refinery 124, Shepherd | final survivors 105,110; surviving ships AEGIS, Dione, Shepherd |
| Close | the facilitator closed the session; the GM and a member read the closed debrief | the same |
| Browser errors / heartbeat failures | 0 / 0 | 0 / 0 |
| Compiled Functions | 239 `.js` files, sha256 `626d6b54…180925` | 239 `.js` files, sha256 `2c38f09e…a56ea653` |

Refusals in both accepted runs were expected:

- "Wolf boarding defence is not currently open" polls.
- An unaffordable Hydroponics charge.
- The foreign scout read, which the runner asserts is denied.
- A destroyed ship's action before the crew fled.
- A mutinous ship's maintenance.
- `resolveShipMutiny`, refused with "The replacement captain has no swappable
  core role." (twice in `base-final`, once in `base-tip`). The AEGIS was in
  mutiny and the runner's recovery offered the Admiral, the AEGIS's own
  captain role. The product refuses that correctly. The runner records the
  refusal and goes on (it is a `call`, not an assertion), so the AEGIS stayed
  in mutiny until the ending. This is a gap in the runner's recovery policy
  and is listed under Limits. It is not a product defect.

The ships and survivors differ between the two runs because the dice
(attacks, riots and emergency damage draws) differ, not because the source
does.

The tip run's head `3ab693e58` and the Capybara run's head `e94d81ecc` differ
only in CSS, a large-text test harness and documentation (typofix5 and
typofix6). The coordinator said these do not affect these runs.

## Capybara long run (`scripts/test-pc10-8-capybara.emulator.mjs`)

The old-candidate Capybara run was not made. The coordinator's update arrived
during the Base rerun and asked for both games on the newer candidate.

| | `capy-tip/` |
|---|---|
| Source | `e94d81ecc` (merge of integration `91075c425`), clean tree |
| Session | `u6QWVrSHqbfjPvu0D1c5`, made by `createSession` in this run |
| Clock | Real (`devClock: false`). Started 02:29:47Z, finished 03:03:45Z |
| Cohort | 23 Auth accounts: 20 core roles, 1 optional Press Officer, the facilitator and 1 additional facilitator. 20 active players; 2 Chrome contexts (Capybara Captain, Capybara Recycler); 0 humans; 1 physical device |
| Result | **passed**, evidence kind `normal-authenticated-local-emulator-browser-capybara-vertical` |
| Tickets in the evidence | C4A.1–C4A.4, C4B.1–C4B.4, C4.1–C4.4, H1, H2, V2 and H3.3 all `met` (this re-proves them on the new source; acceptance stays with lanes `capy` and `capy2`) |
| Calls | 786: 735 accepted. The rest were expected: boarding and range-choice polls outside their window, the losing side of the facilitator races (`advanceTurn`), and denials the runner asserts (`consentToPermissionedDismantling`, `chooseBoaMissionReclamationOpportunity`, `getWolfForceFieldChoice`, an early `recycleWithBoa`, `resolveWolfAttackAftermath`) |
| Path | Cycle 1: all seven ships jumped to 1413. Cycle 2: AEGIS and Refinery 124 jumped to 6837. Cycle 3: every ship's own crew long-jumped to the Deep Nebula at 0408 (groups fleet-1: AEGIS, Refinery 124; fleet-2: the other five); two scans, 2 marks. Cycle 4: facilitator race on the advance; the Capybara was lost and its exact retry replayed the loss; scans gave 5 marks. Cycle 5: 8 marks, then all six remaining ships reached on the certain threshold of 9 |
| Ending | Deep Nebula success (`candidate-complete`, code O) in Cycle 5. The debrief froze 169,250 survivors (six ships; the Capybara lost). Both facilitators raced `closeSession`: one committed, one replayed; the debrief was unchanged; the closed-history reads passed |
| Outcome-unknown resends / heartbeat failures before close / runner failures | 0 / 0 / 0 |
| Facilitator provisioning | As disclosed in `docs/pc10-7-8/capy2.md`, recorded under `provisioning` in the evidence |
| Return | The runner closed Chrome and Vite and the wrapper stopped the emulators. No listener remained on any row-2 port |

No runner change was needed. The capybara table seats an Executive Officer, so
#628's Battle Sheet operator stays the Executive Officer. No player was given a
replacement role, so bsfix/bsfix2/bsfix3 did not change any choice owner in
this run.

## Limits

- These are local emulator runs with automated actors and two headless Chrome
  contexts. They are not a hosted Firebase deployment and not a human table.
- Each pass is one seeded-by-dice trajectory. It does not prove every branch,
  for example a declined emergency offer (covered by lane `pursuit` and lane
  `b2fix4`'s callable tests) or a Base run that keeps all six ships moving.
- The Base runner's mutiny recovery can offer a ship's own captain role (the
  AEGIS's Admiral), which the server correctly refuses. The ship then stays
  in mutiny. Follow-up candidate: choose an officer other than the printed
  captain. It does not block either proof.
- Under the Base runner's fuel policy no ship jumps in Cycles 4 or 5, and
  some ships stay at 1413. That is what drives pursuit to 10. It is a
  legitimate table choice, recorded here so later readers know why the
  emergency jump appears.

## Final reconciliation

After the runs, the lane merged integration tip `95cd60ad3` (lane `uifix7`,
#642 and #643). Those commits change only styles: the facilitator election
workspace stylesheet import in `GmConsole.tsx`, the Battle Sheet hit-select
CSS for WebKit, a changelog line, a browser test and docs. They touch no
Functions, rules, store or game logic, so neither proof was rerun on them.
