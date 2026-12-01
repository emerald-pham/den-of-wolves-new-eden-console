# PC10.7 + PC10.8 lane `attack2`: the reconnected Executive Officer's hit slots, natively

Lane branch `lane/attack2-20261201`, worktree `../dow-worktrees/lane-attack2`,
cut from `integration/pc10-7-8-20261201` at `99a1df047`. It was fast-forwarded
to the integration tip `676d654e8` (#622 port isolation) before the counted
series, and then to `e9af5d791` before the confirmation series.
No product code changed in this lane: the counted series found no failure, so
no repair (and no test) was needed. This file is the only change.

## #610 A reconnected Executive Officer always sees the locked hit slots

**Status: met.** Lane craft's test-first fix (RED `a8eb26297`, fix `2b5181b7f`:
`subscribeWolfAttackMemberView` reopens a listener Firestore ended, 1 s doubling
to 30 s, and shows the reopened server snapshot at the same revision) is now
proven natively. Teardown and the 10-consecutive bar were already met by craft
([craft.md](craft.md#610-a-reconnected-executive-officer-always-sees-the-locked-hit-slots-and-proof-teardown-is-bounded)).

Command: `npm run test:pc10-3:attack-reconnect`
(`scripts/test-pc10-3-attack-reconnect.emulator.mjs`), run sequentially by a
load-gated loop (wait while the 1-minute load average is above 80; never needed).

### Counted series: 20 of 20 consecutive passes

- Head `676d654e8` (contains `2b5181b7f`), worktree clean in every run (the
  proof's own `worktreeClean: true`), Node 22.12.0.
- Emulator row 7 (Auth 9169, Functions 5071, Firestore 8150, websocket 9370,
  Eventarc 9369, Cloud Tasks 9569, Vite 5180), configured after the #622 merge.
- Accounts: the 18-player ordinary roster of the proof. The Executive Officer
  and the AEGIS Wing Commander are real browser members (installed Google
  Chrome 158.0.8127.88, headless, Playwright 1.63.0, 390x844, reduced motion);
  the GM and the other 16 crew are authenticated HTTP actors on the production
  callables. Shortcuts unchanged from the proof header (ten, disclosed there).
- Every run: `# pass 1 # fail 0`, all five checks true
  (`returningEoSeesCurrentStageAndLockedDice`, `lockedChoiceReplayHasNoSecondEffect`,
  `peerDeniedPrivateDiceAfterReconnect`, `peerCachedStageWithdrawnWhileAway`,
  `returningPeerSeesResolvedAttack`), locked legends
  `["Missile launchers // 1 hits"]` before and after the reconnect, no
  `eoMissingLegends` dump, no "Unhandled error" or `EADDRINUSE` in any log, every
  teardown step `ok`, Vite stopped in 18-332 ms, 0 listeners on 5180 afterwards.

| Run | Secs | Load at start / end | EO reconnect ms | Empty legend reads (ms after heal) |
|---|---|---|---|---|
| 1 | 106 | 16.5 / 16.4 | 801 | none |
| 2 | 96 | 16.4 / 20.2 | 811 | none |
| 3 | 99 | 20.2 / 13.9 | 1558 | 1577 (then shown) |
| 4 | 116 | 13.9 / 31.1 | 2226 | none |
| 5 | 89 | 31.1 / 26.3 | 1080 | none |
| 6 | 98 | 26.3 / 20.8 | 1035 | none |
| 7 | 95 | 20.8 / 18.3 | 1855 | 1881 (then shown) |
| 8 | 96 | 18.3 / 20.6 | 783 | none |
| 9 | 97 | 20.6 / 20.8 | 1065 | none |
| 10 | 101 | 20.8 / 18.2 | 438 | none |
| 11 | 105 | 18.2 / 21.7 | 2068 | none |
| 12 | 180 | 21.7 / 38.4 | 927 | none |
| 13 | 134 | 38.4 / 30.4 | 717 | none |
| 14 | 100 | 30.4 / 15.0 | 2085 | none |
| 15 | 106 | 15.0 / 17.1 | 1232 | none |
| 16 | 125 | 17.1 / 55.4 | 717 | none |
| 17 | 101 | 55.4 / 24.7 | 802 | none |
| 18 | 100 | 24.7 / 22.4 | 1822 | none |
| 19 | 93 | 22.4 / 16.0 | 798 | none |
| 20 | 94 | 16.9 / 10.0 | 1214 | none |

No run timed out, so none is counted separately as a load timeout.

Runs 3 and 7 read an empty legend list once, about 1.6-1.9 s after the heal,
and then showed the locked hit slot inside the proof's 30 s wait, the transient
craft saw in accept-r4. In both, every `getWolfRangeActionChoice` reply for the
locked revision carried the hit slot (`targets-required`, 1 slot). Before the
fix, the three PC10.5 failures stayed empty for the full 30 s. This matches the
diagnosed mechanism: the member-view listener ends and is now reopened about
1 s later.

### Confirmation on the later integration tip: 10 of 10

The integration tip moved to `e9af5d791` while the series ran. It changed
server boarding and attack-resolution code (b2srvfix findings 1, 2, 6, 7) and
`getCurrentMemberSession` (#622), but not the client reconnect path
(`src/lib/firestore.ts`, the store, `App.tsx`, the Wolf panels and the choice
controller). I merged it and ran 10 more consecutive runs at `bce0660a5`, which
is that tip plus this file and is product-identical to it. Same row 7, accounts,
browsers and Node. All 10 passed: 91-123 s each, load 6.4-18.1, EO reconnect
438-2412 ms, legends `["Missile launchers // 1 hits"]`, no missing-legend dump,
every teardown step `ok`, Vite stopped in 14-63 ms. Runs 8 and 9 had the same
brief empty read (573 and 826 ms, then 842 ms after the heal), and the legends
appeared within the wait.

### Pre-merge runs (not counted)

Four passes on `99a1df047` (row 4; Eventarc and Cloud Tasks still on the
shared default ports), run before the orchestrator's #622 note. I stopped the
loop after run 4 so I could merge and reconfigure. The results were the same:
legends present, no empty reads, every teardown step `ok`.

### Limits

Local emulator with real browsers on the Vite dev server (StrictMode), not
deployed gameplay. Dice are not seeded: every run locked one Missile launchers
hit. The evidence JSON and screenshots stayed in the session scratchpad, outside
the repository.

## L2.2 #244 Refresh attack projection on reconnect

**Status: met.** The only gap the PC10.5 + PC10.6 record listed was story 42
(3 of 20 runs). It passed 20 of 20 consecutive runs above. Stories 41 and 43
passed in every run as well. The retained evidence and disclosed shortcuts stay
in [session.md](../pc10-5-6/session.md#l22-244) at their source. The boarding
stall was fixed by #596. The EO's boarding rerolls still go through its page's
SDK, not its boarding panel (shortcut 5, unchanged).

## L3.1 #247 Complete the remaining role dropout checks

**Status: met.** Lane sessfix met the slice's own work
([sessfix.md](sessfix.md#l31-247-complete-the-remaining-role-dropout-checks)):
the occupied non-GM role reconciliation table, three new route-level cases
(`14f8f6086`) and the retained natural-lease evidence. Its only open item was
the L2.2 blocker. All blockers are now resolved:

| Blocker | State | Evidence |
|---|---|---|
| L1.4 #242 | met, 10 of 10 on the merged tip | sessfix.md, station-loss batch 3 |
| L2.1 #243 | closed | PC10.5 + PC10.6 record |
| L2.2 #244 | met, 20 of 20, plus 10 of 10 on the later tip | this file |
| L2.3 #245, L2.4 #246 | met | PC10.5 + PC10.6 record |

Limits are unchanged from sessfix: the P.D.F., cargo and union cases are jsdom
route tests at the fixture's class, with no emulator or browser run.

## Assumptions

- PC10.7-attack2-A1: "20 consecutive runs on the current integration tip"
  counts the series after the #622 merge (`676d654e8`). The four earlier passes
  on `99a1df047` are reported but not counted.

## Tooling note (follow-up candidate)

`npm run emulators:configure -- 4` refused to reconfigure the row this worktree
already held ("No free emulator slot"). `reservationBlocksSlot` treats an
existing configuration of the same worktree and slot as blocking a new
configuration. `auto` worked: it replaced the row 4 configuration with row 7.
After #622, a lane that follows the "rerun configure for your row" instruction
hits this refusal.

## Validation

- The 20-run series and the 10-run confirmation above.
- On the merged tip: `git diff --check` is clean, `npm run coordination:docs`
  passed, `npm run lint` had 0 errors (23 existing warnings) and `npm run build`
  passed. Functions are unchanged by this lane, but every proof run built them.
