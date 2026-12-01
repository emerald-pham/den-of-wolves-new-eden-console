# PC10.7 lane `base2`: sparse roster, dropout recovery and optional-GM races (G3.1–G3.3)

Lane branch `lane/base2-20261201`, worktree `../dow-worktrees/lane-base2`,
emulator row 11 (Auth 9209, Functions 5111, Firestore 8190, Vite 5184). Cut
from `integration/pc10-7-8-20261201` at `5187052f7` (lane base's tip) and
merged with the integration tip `c63d6a1dc` (lanes pursuit and b2fix3) before
the accepted runs.

The full-table Base game (G1.1–G2.4) is retained at its own source and class
([base.md](base.md), session `0h3iyp7PS4tMU8lxjsRB`); this lane does not
replay it. It adds one native runner for the remaining G3 boundaries,
[`scripts/test-pc10-7-base-sparse.emulator.mjs`](../../scripts/test-pc10-7-base-sparse.emulator.mjs),
and one bounded product repair the runner exposed.

| Commit | What |
|---|---|
| `a032827a5` | runner (tooling) |
| `da7a4fea2` | test, RED: boarding support skips a Union craft that never entered play |
| `3004e85b0` | fix (`functions/src/wolfBoardingSupport.ts`) |
| `4cb8ec08c`, `2a5c7cb5a` | runner: no mid-game close; record replay fields, launch views and the zero-holder briefing clear |
| `dfd0876c6` | merge of integration `c63d6a1dc` |

## The accepted run

| | |
|---|---|
| Source | `2a5c7cb5a`, worktree clean; compiled Functions tree 239 `.js` files, sha256 `6a13ffbf…a439` |
| Runtime | Auth/Functions/Firestore emulators via `emulators:exec` on row 11, Vite dev server (React StrictMode), installed Chrome 158 headless, 390x844, reduced motion |
| Clock | Real. 22:55:29Z–23:06:47Z; the Cycle 1 Team Phase ran out on its own; no clock write |
| Result | `passed`, evidence kind `normal-authenticated-local-emulator-browser-base-sparse-recovery-gm-races` |
| Sessions | sparse `Qe6mzPKyw0j0zPzJqvfD` (left active in Cycle 2), zero-eligible `N1DZEI5lAQVKZ5jvkL5R` (left active in Cycle 2); both created by `createSession` in this run |
| Actions | 218 callable calls (172 HTTP, 46 through the browsers' own Firebase SDK); 12 refusals, every one expected: 9 race losers or cross-facilitator replays, 2 unaffordable Hydroponics skipped as at the table, 1 boarding special-choice poll before boarding opened |
| Return | heartbeat failures 0, browser errors 0; the wrapper stopped every emulator and Vite |
| Log / evidence | `final2.log`, `final2/evidence.json` and two screenshots under the scratchpad `base2/` directory (temporary; not committed) |

Neither session can be closed: `closeSession` requires a committed debrief,
which only an ending creates, and this slice does not replay a game to its
ending (the brief excludes repeating the complete loop).

Cohort, reported separately:

| | Sparse session | Zero-eligible session |
|---|---|---|
| Auth accounts | 8 | 1 |
| Active players | 6 (of a confirmed 8-player roster; Wing Commander and Shepherd / Icebreaker union engineer vacant) | 0 |
| Facilitators | 1 at start; 1 optional additional facilitator joined after the start | 1 |
| Press | 0 | 0 |
| Real browsers | 2: P.D.F. Colonel, Quellon / Refinery union engineer | 0 |
| HTTP actors | 6 (both facilitators, Admiral, Icebreaker Miner, Shepherd Scientist, Quellon Explorer) | 1 |
| Humans / physical devices | 0 / 1 | 0 / 1 |

Disclosed shortcuts, nothing else: the local GM access grant for each
facilitator; the browsers' setup seat claim and console open over HTTP with
their own token; the compiled `expireStalePlayers` handler invoked once after
the browsers' real 45 s lease (the emulator never fires Cloud Scheduler);
emulator token refresh (not needed in this 11-minute run).

## G3.1 #331 Qualify Base sparse-roster continuation

**Met.**

- **Automatic Wolf policy on the real roster.** The printed 8-player roster was
  confirmed; six players took seats. The server's start receipt: `playerCount`
  8, `wolfCount` 1 (`one-wolf-at-8-13`), `eligibleRoleIds` exactly the six
  seated roles, one Wolf selected among them, six loyalty cards (one per real
  holder, none for a vacant seat), `excludedGmCount` 1, Press not claimed,
  `loyaltySource` automatic-default. Both vacant seats stayed `open` with no
  holder. Every seated role resumed into its own role and console.
- **No extra GM or Press is required.** The game started with one facilitator
  and no Press. The additional facilitator joined after the start (two live
  instances) and changed no receipt, seat, loyalty or Wolf fact.
- **Continuation with the available roster** in the same session: Cycle 1
  maintenance on all five ships by their own seated crew (the union engineer
  ran Quellon and Refinery from its browser); paid jumps by each ship's own
  officer to 1413 (AEGIS 4→2, Icebreaker 4→1, Shepherd 4→1, Quellon 3→1,
  Refinery 15→13, exact retries replayed); the arrival mission dealt and played
  by Miner (leader), Explorer and Scientist (A-1 35 vs 17 success, A-2 19 vs 24
  failure, dropped off, `complete`); the printed Turn 1 attack. With the Wing
  Commander's seat vacant, both AEGIS wings had no owner and the server did not
  wait on them; the P.D.F. escort wing was not eligible (`waiting`); there is no
  Executive Officer at 8, so the server resolved the ranges; four crews
  committed their security teams at boarding; the attack resolved and the
  Quellon was destroyed (its Explorer fled). The facilitators cleared the
  population alerts, advanced to Cycle 2, and the surviving crews ran Cycle 2
  maintenance (Quellon skipped as destroyed).
- **Zero eligible Wolves.** The same confirmed roster started with no seated
  player: receipt `wolfCount` 1, `eligibleRoleIds` [], no Wolf selected, the
  `wolf-assignment` secret empty, no loyalty card, every seat open. The
  facilitator cleared the Cycle 1 briefing and advanced the game to Cycle 2.

**Defect found and repaired (test-first).** In the first two diagnostic runs
every boarding read and choice was refused with "Current boarding support
location does not match its visit history", for every actor including the
facilitator, so the attack could never resolve. Cause: the printed 8-player
roster includes both Union stations, whose facilitator-placed craft (Wobbly,
Ally) stay out of play until the facilitator saves a starting host; start
accepts that (unfilled or unplaced is not a start blocker), but the boarding
support check required a visit for every support craft of an active role. The
fix skips a support craft that never entered play (no docking, no visit, not
retained); a placed craft with no history still refuses. RED `da7a4fea2`
reproduces the exact refusal at the `deriveWolfBoardingSupportCraft` seam; its
companion (placed Union craft with no history still refuses) was shown to fail
under a temporary mutation (`if (!last) continue;`) that was not committed.
GREEN `3004e85b0`. This affects any 8- or 9-player Base game in which the
facilitator did not place Wobbly / Ally, not only sparse tables.

## G3.2 #332 Qualify remaining Base role and draft recovery

**Met.** Retained, at their own source and class, not redone: station loss
L1.4/T2.1 (10 of 10 on the merged tip, [sessfix.md](sessfix.md)), role
reassignment T2.2 (10 of 10), attack reconnect L2.2 (20 of 20,
[attack2.md](attack2.md)), mission reconnect L2.1, the occupied-role table and
jsdom route cases of L3.1 ([sessfix.md](sessfix.md#l31-247-complete-the-remaining-role-dropout-checks)).
All-player disconnect with timer pause/resume and sparse returning roster
(L3.2, T2.3, L3.3) was rerun unchanged on this lane:
`npm run test:pc10-3:all-player-disconnect` passed 2/2 at `5187052f7`
(row 11, worktree clean; all 12 checks true, including
`naturalExpiryHoldsRemainingTime`, `browserShowsServerRemainingTimeAfterHold`,
`resolvedChoiceNotResentAndReplayWritesNothing` and
`sparseRosterCompletesOrdinaryRoleAction`) and again on the merged head (see
Validation).

The remaining boundary was native dropout of the roles L3.1 covered only in
jsdom (the P.D.F. Colonel's news relay draft and the union console), inside a
live Base cycle with resolved random results. In the accepted run:

- The union engineer committed the Quellon lane through its riot roll; the
  P.D.F. Colonel typed an unsent news relay. Both browsers then lost the
  backend and reloaded into their cached views (no disconnect sent).
- The table played on: the Shepherd Scientist ran the whole Shepherd lane.
- After the real 45 s lease, the presence handler expired exactly the two
  browsers: both `connected: false`, both seats `open` with the seat pointer
  kept; everyone else stayed connected and the cycle clock was not held.
- While away the draft was still in the form. On return both reclaimed their
  own seats (`claimed` by themselves) and consoles (`#/ships/refinery-124/roles/…`,
  `#/union/roles/…` with the Joint Engineering Union heading), live and server
  fresh.
- The draft came back unchanged and nothing was relayed (0 audits). The
  Quellon maintenance record (results and revision) was unchanged; the union
  engineer's exact retry of its riot step was answered 200 with no new write
  (revision stayed 5; the reply differs only in `status`, the replay marker).
- The Colonel then relayed deliberately: exactly one relay audit, form cleared.

## G3.3 #333 Qualify optional-GM Base mutation races

**Met.** The additional facilitator joined after the start. For every shared
facilitator mutation the game reached, both facilitators sent it at the same
moment with their own request id. Each race had exactly one commit; no event
type was written twice; the state moved once.

| Race | Winner | Loser | State after |
|---|---|---|---|
| `dealPrivateInitialCards` | extra | refused: opportunity already has a mission start | 1 mission, 3 hands |
| `openDiscards` (mission lifecycle) | first | stale | revision 9→10 |
| `setWolfAttackWindow` due | first | refused: timing changed | revision 0→1 |
| `stageWolfAttackPreparation` | extra | refused: preparation changed | revision 0→1, 15 ships |
| `declareWolfAttack` | extra | refused: not in the open-airspace window | one `wolf-attack-declared`, airspace restricted |
| `dismissPopulationAlert` ×3 | split | stale | each ship's revision +1, alert cleared |
| `advanceTurn` | extra | refused: the cycle changed | one `turn-advanced`, Cycle 2 |

The other facilitator presenting the winner's exact request id was refused
with no write (deal and declaration: `PERMISSION_DENIED`, "belongs to a
different actor"; advance: the cycle changed). The winner's own exact advance
retry after the cycle moved was refused, not replayed, and did not advance
again. Mutiny and failed-jump adjudication did not arise in this run; the
runner races them too when they do.

**P641 reconciliation.** Full table, one facilitator, lobby through
maintenance, jump, scout, mission, combat, deduction, crisis and debrief: G1–G2
([base.md](base.md)). Mutation races with optional additional GMs: G3.3 above.
Available-roster continuation, real-roster Wolf policy including zero eligible,
no required extra GM or Press: G3.1. Dropout/recovery across non-GM roles,
resolved choices and random results, safe drafts, station authority and
all-player-disconnect timer pause/resume: G3.2 plus the retained L/T proofs.
Not covered by any local evidence: independent risk review, exact-candidate CI,
production deployment and play on the live site.

## Attempts (fresh sessions every time; none stitched)

| Run | Head | Stopped at | Cause |
|---|---|---|---|
| all-player disconnect | `5187052f7` | passed 2/2 | retained-proof rerun |
| diag1 | `a032827a5` (uncommitted runner) | Cycle 1 boarding | product: boarding support refused every read (Wobbly/Ally unplaced). Also runner: the extra facilitator's staged fleet was not the printed first attack |
| diag2 | runner with craft trace | closeSession | boarding passed only because the emulator hot-reloaded the rebuilt fix mid-run (mixed source; no credit); runner: `closeSession` needs a debrief |
| final1 | `dfd0876c6` | passed | runner sent `instanceId` to the closed-shape briefing clear in the zero session, so the facilitator's clear was refused as malformed; not counted |
| final2 | `2a5c7cb5a` | **passed** | accepted run above |

## Limits and unresolved acceptance

- The facilitators and four crew are HTTP actors; only the P.D.F. Colonel and
  union engineer are browsers. No GM UI was driven.
- Vite dev server (StrictMode), local emulators, no App Check: not production
  or deployment proof.
- The sparse game was played through the Cycle 2 maintenance, not to an
  ending; the ending and debrief are G2.4's full-table evidence.
- Mutiny and failed-jump races are implemented but did not arise.

## Assumptions

- PC10.7-base2-A1: the smallest sparse cohort is the printed 8-player roster
  with six seated (every ship keeps one of its own officers, so every ordinary
  action has an owner), plus the two browser roles L3.1 lacked natively.
- PC10.7-base2-A2: a Union craft the facilitator never placed is out of play
  and has no boarding location to validate (fail-closed: a placed craft with
  no visit still refuses).

## Shared hotspots and deployment surfaces

- Functions: `functions/src/wolfBoardingSupport.ts` only (boarding support
  derivation). Callables whose behaviour changes: every reader of
  `deriveWolfBoardingSupportCraft` through `wolfBoardingCurrentAuthority`
  (the Wolf boarding defence and special-choice reads and commits,
  e.g. `getWolfBoardingDefenceChoice`, `commitWolfBoardingDefenceChoice`,
  `getWolfBoardingSpecialChoice`, `commitWolfBoardingSpecialChoice`). No new
  callable or trigger, no export change.
- No `firestore.rules`, session store, presence, threat-model, package script,
  version or changelog change.

## Validation

On the final head (`2a5c7cb5a` plus this file), after merging integration `c63d6a1dc`:

- `npm run test:proof-preflight` 19/19 and `npm run test:pc10-base-proofs` before allocating;
- the focused boarding/attack Functions files (`wolfBoarding*`, `wolfAttack*`,
  `boardingSecurity*`, `craftOwnership`) 20 files / 609 tests;
- `npm run test:functions` (typecheck plus suite): 306 files / 5983 tests passed;
- `npm run test:pc10-3:all-player-disconnect` 2/2 at `2a5c7cb5a`, worktree clean, 12/12 checks;
- the sparse runner, run final2 above;
- `npm run lint` 0 errors (23 existing warnings); `npm run build`;
  `npm run build --prefix functions`; `node scripts/verify-functions-artifact.mjs functions`;
  `npm run security:threat-model`; `npm run coordination:docs`;
  `git diff --check` against the integration branch: all passed.

No UI, copy, rules or styling changed, so no responsive, copy-consistency,
rules or ticker run was needed.

## Follow-up candidates (not filed)

1. **GM-facing hint when Wobbly / Ally are unplaced at start.** Start is
   allowed; the setup panel only says to check the docking list. Non-blocking.
