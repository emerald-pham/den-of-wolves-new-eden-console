# Batch C 0.5.92 execution record

Integration branch `integration/batch-c-20261203`, reconciled with `main` at
the 0.5.91 release (`ebc952b99`, merged as `2dfab0bdc`). The release version
and changelog entry were set by the release preparer in two commits on top of
the merged lanes; the CI fingerprint was already current (see
[Release metadata](#release-metadata)). GitHub issues remain the authority for
each ticket's definition and state; this record holds the evidence that does
not fit an issue comment.

Each lane wrote its own record under [batch-c/](batch-c/). The handbacks, the
independent risk review files and the native run logs are session working
files outside the repository; their findings and repairs are summarised here.
Evidence is local (callable and domain tests with Firestore doubles, the rules
emulator, Auth, Functions and Firestore emulator runs, unit and UI tests and
headless rendered checks) unless stated otherwise. Exact-commit CI, deployment
and live-site gameplay are not part of this record.

## What players get

- **Lost craft no longer stop the game.** A craft left with nobody aboard a
  destroyed ship, when no ship in its part of the fleet can take it, is lost
  with that ship instead of stalling the next Team Phase. Consoles in that
  part say which craft were lost and why (#630).
- **No die before a refusal.** A riot, a hazard at the start of a cycle, a
  failed jump's damage and a Nebula jump are refused before any die is rolled
  when a craft or crew record would stop a ship from being lost (#630).
- **Every Wolf attack hold has a working remedy.** Facilitators clear craft
  record holds from Shuttle control, Union craft included; Reclaim control
  leaves a craft with no holder when nobody holds its owner's role; Re-check
  attack releases a held attack once its cause is fixed (#624).
- **Locked AEGIS dice are not thrown away.** Dice locked before the Battle
  Sheet changed hands are assigned by its current operator, with nothing
  rolled again. When nobody holds the Battle Sheet, Release range resolves
  them with no targets, and the facilitator console names an operator who is
  away or offline and the replacement-role path that frees their seat (#635,
  #624).
- **The Admiral's Battle Sheet commands go through** when no Executive
  Officer is seated, instead of being refused by the console (#630 table
  parity).
- **Range consoles** name each Wolf contact by the ship it attacks, say that
  Wolf ship types and damage are not shown yet, and report a range the
  facilitator released with no damage (#635 table parity).
- **Pursuit follows the rules through splits and losses.** Each part of a
  split fleet is scored on its own distance from 0000; destroyed ships and
  ships that have left the fleet no longer count; a split that leaves a part
  at pursuit 10 opens the emergency decision at once; the pursuit tracker says
  why your part's pursuit last changed (#629).
- **Facilitator data stays with its authority.** After another device takes
  over the facilitator console, it no longer shows the previous device's
  records, and late replies cannot bring them back (#502).
- **Receipts for every facilitator ruling.** Automatic procedures and
  facilitator rulings have separate receipt lists, each ruling with its choice
  and committed result; older receipts regain their detail on replay (#115,
  #114).
- **Station loss is clearer.** At the standard text size on phones and
  desktops the station chooser scrolls every station clear of the notice, an
  action queued after the loss says it was not completed, and a claim answered
  after leaving a session no longer warns in the next one (#502). At 200% text
  on phones and in short landscape the notice still covers the last station
  (typography mn-2, below).
- **A mutiny no longer blocks the AEGIS riot.** A captain swap now moves the
  swapped roles' craft custody to their new holders, a retained craft's two
  records move together, and a custody left stale by a swap under 0.5.91 no
  longer refuses a die for the ship being destroyed. No changelog line: the
  regression never shipped (#630, see
  [Mutiny custody repair](#mutiny-custody-repair)).
- **The cycle advances past the airspace deadline while a craft is held by the
  crew of a lost ship.** That craft stays with its holder; the other craft park
  as before. A live 0.5.91 defect, found by risk review 5 (R5-P1, #662).
- **Held late joiners read no part's candidate reveals** (#654, risk review 3
  of batch A, S10). Not player-visible: the console never showed them.

## Release metadata

| Commit | What |
|---|---|
| `445495b94` | `package.json` and root lockfile 0.5.91 → 0.5.92 |
| `194bcac90` | `src/changelog.ts` 0.5.92 entry (12 lines); the 0.5.91 entry is frozen under its version |
| `99e7af418` | Changelog: the station chooser clearance is claimed only at the standard text size (typography mn-2) |
| `19ba3d5ae` | Changelog: one line for #662, the cycle advancing past the airspace deadline while a craft is held by the crew of a lost ship (13 lines) |
| none | CI fingerprint: already current at `6fd97838…`. The only CI-contract input changed since `main` is the `package.json` script `test:station-reselect:browser` (#502, `65388e391`); `be8ef4fc3` recorded the fingerprint after it, while merging batch A. The version bump is excluded by design |

Progress: 715 done, 15 partial, 0 active, 21 missing, 0 blocked of 751
(95.21%), from `docs/implementation-prompts.json`, unchanged since 0.5.91. No
prompt status changed in this batch; ticket closeouts follow deployment.

## Acceptance

| Ticket | Lane record | In this candidate | Gaps |
|---|---|---|---|
| #630 Destroying a ship never strands its craft and never rolls before a refusal | [ticket-630-624](batch-c/ticket-630-624.md), [table parity](batch-c/ticket-629-table-parity.md) | Met: 630-A1 lost craft (`lostShuttles`) at riot, jump damage, Wolf finalization and ship damage; pre-draw checks on riot, failed-jump adjudication, Nebula jump and the hazard begin step; GM lists lost and retained craft; members see their own part's lost craft | Risk review 1 N1, N5 and the malformed crew escape record (see [Follow-ups](#follow-ups)) |
| #624 Every Wolf attack hold shows its cause and a working remedy | [ticket-630-624](batch-c/ticket-630-624.md) | Met: boarding stalls on malformed or wrong-owner craft records hold with cause and remedy; custody-only remedy; facilitator Reclaim for an unseated owner; `recheckWolfAttackHold` | — |
| #635 Release a Wolf range held after an operator change (closed) | [ticket-630-624](batch-c/ticket-630-624.md) (635-A1, 635-A2) | `releaseWolfRangeLock`, 635-A2 handover, `lock-holder-away` and the absent-operator region, member release line | Table parity C3 (Wolf types and damage on member consoles) and C4 open |
| #629 Pursuit follows one recorded rule | handback; assumptions below | Met: split re-base, split emergency decision, destroyed and closed ships excluded (629-A1..A6), C&C `undamaged` summary, member pursuit receipt (table parity C1) | Owner readings PC10.7-B2FIX5-A1/A2 untouched; R3-N3 receipt stale-guard hardening open |
| #502 Stale replies, snapshots and facilitator data never outlive their authority | [ticket-502](batch-c/ticket-502.md) | Met: facilitator feed clears on revoke, disconnect and instance change; late replies dropped; stale-notice identity check on send and replay; stories 48–51 | Story 39 owner-only (fail-closed default); the #102 prose comment drafted, not posted |
| #109 Q3 Mission hands and hidden-outcome audiences | [ticket-502](batch-c/ticket-502.md#109-p629-boundaries-entitled-and-denied) | Both acceptance lines have current entitled/denied evidence; `wolfAgentDetectorStates` pair added; PC10.3 privacy proofs repaired for #649 | P629's CI wiring and deployment evidence |
| #115 J2 Private automatic-procedure receipts | [ticket-115](batch-c/ticket-115.md) | Met: eight ruling families write facilitator detail; every automatic family declares its detail; replay backfill; split receipt panel and its index | — |
| #114 J1 Queryable action receipt metadata | [ticket-115](batch-c/ticket-115.md#j13--shuttle-service-is-the-service-shuttle-recharge-provisional) | J1.3 recharge detail; the nine `legacy-optional` revision rows now required | J1.3 reading provisional for the owner |
| #654 Late joiners stay inside their own part (closed; S10) | [latejoin](fleet-split/latejoin.md) | Candidate workspace refused to a held member (`5400d6795`) | `getNebulaJumpWorkspace` and debrief candidate groups for a held reader are fixed only in batch B (#613, `7a706567a`), not in this candidate |
| #651, #481 (closed; batch A test follow-ups) | handback | Risk review 4 (batch A) S1, N1–N3 coverage tests and registry prose | — |
| #662 The ordinary airspace closure leaves a retained craft retained and lets the cycle advance | [Mutiny custody repair](#mutiny-custody-repair) | Met: `39cd1fe1b` red, `8741233ef` fix; `a70521078` refuses a retained craft out of step with its custody | No native runner reaches an airspace closure with a retained craft; proven by `airspaceClosureTaskHandlers` tests |

## Independent risk reviews

| Review | Head | Verdict | Outcome |
|---|---|---|---|
| 1 | `ee5c5e84b` | No blockers; S1–S3, N1–N10 | S1, S2, N2, N3, N6, N10 repaired (`ticket/630-review-fixes`); S3 decided as 635-A2 |
| 2 | `f4392f8ca` | Approved; R2-S1, R2-S2, R2-N1 | Repaired (`ticket/630-review-fixes-2`) |
| 3 | `653fb75eb` | No blocker; R3-S1 (GM operability), R3-N1–N4 | R3-S1, N1, N2, N4 repaired (`ticket/635-release-clarity`); R3-N3 open |
| 4 | `2dfab0bdc` | APPROVED, 0 blockers; R4-S1, R4-N1–N3. The reviewer checked that the commits after it, to `ba07784ed`, are release metadata and docs only | R4-S1 accepted as a known gap for 0.5.92 (below); R4-N1–N3 routed to batch D (#620) |
| 5 | `1972825c8` | NOT APPROVED: blockers R5-B1, R5-B2; R5-S1; R5-N1–N3; R5-P1 (pre-existing, #662) | Fix round 1 (`39cd1fe1b`…`e0179753d`) |
| 5, re-review 1 | `e0179753d` | NOT APPROVED: blocker R5R-B1 (introduced by the R5-B2 fix); R5R-N1–N3. Every R5 finding closed or acceptably decided | Fix round 2 (`56decc3d1`…`fe9849932`) |
| 5, re-review 2 | `fe9849932` | **APPROVED**, 0 blockers; R5R2-N1–N3 (nits) | All three nits repaired in `f073f3b04`, `7b3a55d88`, `4c85f7ee7` (test and comment only). The commits after `fe9849932` to `4c85f7ee7` are runner, test and comment only |

R4-S1 (should-fix): a member held for placement mid-split can still read the
holding part's Deep Nebula results and debrief candidate groups through
crafted calls. The gap predates the batch, already exists in 0.5.91
production, and the console never shows the data. The coordinator accepted it
as a known gap for 0.5.92: batch B's `7a706567a` fixes it in 0.5.93, and it is
not cherry-picked, so this candidate's validation stays intact. R4-N1 (the
remedy copy is wrong when an Admiral is seated aboard AEGIS), R4-N2 (an
un-reloaded 0.5.91 facilitator tab drops the Wolf attack state on the new
range reasons) and R4-N3 (a duplicate type import) go to batch D (#620) and
are not fixed in 0.5.92.

### Typography review

**SIGNED OFF on `ba07784ed`, no MJ.** The independent reviewer built the
candidate and 0.5.91 and rendered them in the real app shell (`/gm`, the AEGIS
Executive Officer and Admiral consoles, Shepherd, the station chooser and
Settings) in Chromium and WebKit 2336, at 360x740, 390x844, 1440x900 and
844x390, at 100% and 200% text, with full and reduced motion: 203 candidate
runs and 48 comparator runs. Every changed surface paints in the console
monospace (Menlo, SF Mono through `ui-monospace`), the lowest contrast is
5.82:1, all 184 measured controls are at least 44px tall, every new control
takes visible keyboard focus, and no page scrolls sideways. The typography
release gate (14/14), font consistency (66/66), copy consistency and large
text (61/61, WebKit included) passed on the candidate.

- **mn-2** (repaired in the changelog): at 200% text on phones and at 844x390
  the station-loss notice still covers the last station of the chooser, so the
  changelog's "on any screen" was not true. `99e7af418` now claims the
  clearance only at the standard text size on phones and desktops, which the
  review confirmed. The layout gap itself goes to #617 (batch D).
- **mn-1** (new lost-craft copy and the `lock-holder-away` reason split words
  at 200% text on phones), **mn-3** (multi-step hold remedies in 11.52px bold
  capitals), **nit-1** (the GM lost-craft alerts have no alert styling) and
  **nit-2** (receipt list headings read as one) go to #617 (batch D). None is
  worse than 0.5.91 on a surface 0.5.91 had.
- The commits after `ba07784ed` change no client code apart from the changelog
  wording, which copy consistency rechecks, so the sign-off holds.

### Mutiny custody repair

The full Base game stopped at Cycle 5 on `ba07784ed` (see
[Release validation](#release-validation)). It was repaired on the
integration branch before release, test first:

| Commit | Kind | What |
|---|---|---|
| `8a662070a` | test | A mutiny swap moves the swapped roles' craft custody (`mutinyCallable`); a recorded swap does not block an AEGIS riot, and an unrelated stale owner still refuses before a die (`maintenanceCallable`). Red on its own commit: 2 failed, 147 passed |
| `c2ad64c54` | fix | `shuttleControlAfterRoleSwaps` moves custody in `resolveShipMutiny`'s captain-swap mode; a malformed `shuttleControl` refuses the recovery. In the destruction transition, a stale owner is read as the swap only when a resolved mutiny's recorded captain swap pairs the stored owner with the role's one current holder |
| `1972825c8` | test (runner) | The craft runner returns Shepherd to the fleet after the Ring repair, so batch A's #646 partition hold no longer stops its #606 case (a runner gap, not a product defect) |

Loosening the pre-draw check to any seated member of the owner's group was
rejected: the existing #624 and #611 wrong-owner tests pin that such a record
must hold, and they pass unchanged. Authorization, rules, indexes and
callables are unchanged. The mutiny lane's checks on `1972825c8`: Functions
6,384/6,384, rules 218/218, lint 0 errors, the Functions build and
`git diff --check`. The full Base game passed (session
`6WCkO4JWu3U6gvpMXnC3`, about 45 minutes, unseeded dice, with AEGIS role-swap
mutinies in Cycles 5 and 6), and the craft runner passed both cases (#611
`ERRTNyYeuOSpNbH2FPpx`, #606 `LgEDEdhlLoXb8UIDOoL1`). No changelog line, by the
coordinator's decision: the repair makes the entry's riot line hold after a
captain swap.

**Risk review 5 and its two fix rounds.** Every fix is a red test commit
followed by a separate code commit; red evidence is in the lane's handback.

| Finding | What it was | Repair |
|---|---|---|
| R5-B1 (blocker) | A swap rewrote a retained craft's control entry but not its retained record, leaving a state no action could repair (no advance, Wolf attack, boarding teams or scrap) | `804f3afe8` red, `d49ecf499`: `resolveShipMutiny` reads `retainedShuttles` (a malformed map refuses, nothing written) and sets the retained record's `holderUid` and `controlRevision` from the new control entry in the same update |
| R5-B2 (blocker for 0.5.91 sessions) | The recorded-swap heal rewrote custody session-wide at any destruction, retained craft included | `927734360` red, `bf5875672`: the heal reads only craft docked at the ship being destroyed |
| R5-S1 (should-fix) | Shuttle control offered Hand off and Reclaim to the stale custody owner, not the current printed owner | `33e5b9cf2` red, `7a8d28d21`: `ShuttleControl.tsx` decides from the player's current role; the facilitator step below covers sessions swapped under 0.5.91 |
| R5-N1 | A swap during a pending departure or transit left that movement stale | `d49ecf499`: a pending (`requested`) departure is deleted, as a transfer does; a craft in transit keeps its holder, revision, departure and chain |
| R5-N2 | Three gate mutations survived the suite | `927734360`: three parameterised `maintenanceCallable` cases, each killing its own mutant |
| R5-N3 | The malformed `shuttleControl` refusal has no in-app recovery | Kept fail-closed: a recovery would need a new privileged custody write with its own review, and no app writer produces the state. Accepted by the reviewer |
| R5-P1 (#662, pre-existing in 0.5.91) | The ordinary airspace closure threw for any retained standard craft, so the cycle could not advance past the deadline | `39cd1fe1b` red, `8741233ef`: `resolveAirspaceClosureShuttleParking` validates each retained entry against its custody, refuses a mismatch ("Retained craft do not match their current custody at airspace closure."), and treats valid retained craft as represented but not parked; the task handler's replay check excludes them |
| R5R-B1 (blocker) | A two-ship Wolf attack wrote the later target's unhealed custody over the earlier target's healed one | `611e58b32` red, `31c8f3ebc`: the Wolf attack's multi-target merge (`advanceWolfAttackLifecycle`) takes only each destroyed ship's own craft (`affectedIds`) |
| R5R-N1 | The #662 custody check had no negative test | `a70521078`: holder drift and revision drift each refuse with no document changed |
| R5R-N2 | Shuttle control derived the player's role more loosely than the server | `a596b10f7` red, `6bfd30e29`: the role is `assignedRoleId`, or `press-officer` for a Press Officer seated by console, as the server's `shuttleOwnerRoleForPlayer` reads it |
| R5R-N3 | A craft left out of a swap because it was in transit kept a stale stored owner | `d9ffc1e00` red, `a6b0af0ce`: its `ownerUid` moves to the role's new holder; holder, revision, departure and chain stay |
| R5R2-N1–N3 | Lost-craft half of the R5R-B1 fix untested; no client test for the Press Officer branch; a detached test comment | `f073f3b04`, `7b3a55d88`, `4c85f7ee7` |

**Callable and server changes in these rounds:** `resolveShipMutiny`
(captain-swap custody, retained records, departures and transit),
`retainedShuttleTransitionForDestruction` and every caller (the heal is
scoped to the ship being destroyed), `advanceWolfAttackLifecycle` (the
multi-target merge), and the airspace closure task handler (#662). The web
client changed in Shuttle control. Authorization, `firestore.rules`, indexes
and the callable list are unchanged.

The lane's checks on `fe9849932`: Functions 6,394/6,394 with the strict test
typecheck, rules 218/218, unit 4,576/4,576, lint 0 errors, both builds; on
`4c85f7ee7` the touched suites (Shuttle console 106/106; Wolf boarding,
airspace closure, mutiny and maintenance 276/276) and `tsc -b`. A rendered
check of Shuttle control in the real app shell at phone, desktop and short
landscape with 200% text showed the current Executive Officer's Reclaim
topmost with no overflow, no transfer controls for the former Executive
Officer, and the back links. Native: the craft runner passed on `fe9849932`
(#611 `96yszb47Z7HauzS85dH7`, #606 `x9ItslFOxIROMsI0xfQu`), and the full Base
game reached the debrief on `35fbf71fd` (session `UzagbpB2VW3M2JOMbt7P`,
16:49–17:39Z, AEGIS role swap in Cycle 6, two split pursuit rulings). The
earlier Base game stops on `e0179753d` and `fe9849932` were the specified
#629/#655 split ruling pause and a runner ship-choice defect, both repaired in
the runner (`56decc3d1`, `35fbf71fd`), not product defects.

## Recorded assumptions

- **630-A1.** An unheld craft whose ship is destroyed, with no living ship of
  its fleet group that can legally take it, is lost with the ship
  (`lostShuttles`, GM-only), and a rollback keeps it lost.
- **624-A1, 624-A2.** The facilitator's Reclaim of a craft whose owner role
  nobody holds removes its custody; a hold's remedy may go to any connected
  player in the owner's part, a fled player included.
- **635-A1 superseded by 635-A2.** The current Battle Sheet operator assigns
  dice a former operator locked, with no re-roll, and the audit records
  `lockActorUid`. Release range is refused while anyone is entitled to the
  operator seat aboard AEGIS in the attacked part.
- **629-A1 to A6.** A destroyed or closed ship is not part of "the fleet" for
  distance; the credited distance per group is server-only
  (`pursuitGroupDistances`) and needs no migration; the moving ship counts for
  its own move; a part with no ship in play holds the source score on a split;
  a rejoin keeps the highest in-play score; a group wholly in the Ion Nebula
  holds its score, pending refund included. Game start clears credited
  distances.
- **J1.3 (provisional, owner).** "Shuttle service" is the service-shuttle
  recharge.
- **Table parity TP-A1 to A4.** Recorded in
  [ticket-629-table-parity](batch-c/ticket-629-table-parity.md).

## Deploy window

From risk review 1 (N8, N9) and the review-fix lanes:

1. **Receipt lists during the index build.** Both facilitator receipt queries
   need the new `actionAuditDetails (resolutionSource, createdAt)` composite
   index. While it builds, both lists show their empty state and do not
   resubscribe; reload the facilitator consoles once the index is ready.
2. **Old facilitator tabs.** The previous build's parser drops a decision
   summary carrying `lock-holder-not-operator` or `lock-holder-away`; reload
   facilitator consoles after the deploy.
3. **Fleets split before the deploy** keep each part's forked pursuit (never
   re-based), which favours the players, until the parts rejoin.
4. **635-A2** changes who resolves a range locked by a former operator. An old
   facilitator tab may still offer Release range; the server refuses it while
   anyone operates the Battle Sheet.

5. **Sessions with a captain swap under 0.5.91** (R5-S1). After the deploy,
   check each role-printed craft on any ship that had a captain swap under
   0.5.91. Any transfer rewrites the craft's stored owner to the current role
   holder. Either the current printed owner presses Reclaim control, which
   0.5.92 now shows them, or the facilitator hands the craft off to the player
   who should hold it. A hand-off to the player who already holds it is
   refused ("That player already holds the shuttle"), so in that case the
   facilitator hands it to anyone else and then back. This also covers chained
   swaps and the scout taxi, Maliades, Macaw and Chacau panels, which still
   read the stored owner, and a craft that was in transit during a swap.

The changelog's facilitator line covers items 1, 2 and 3. Item 5 is a
facilitator release step for the owner; it has no changelog line.

## Tests added, changed, skipped or deleted, and why

Every functional change has a failing test committed before its code, with
the failure observed; the lane records list each new test. No test was
skipped or deleted in batch C. One test was written after its code and is
flagged: `92a35fe41` (#502, `stationReselect.test.ts`), whose failure was then
observed by temporarily restoring the earlier subscription.

Existing tests changed, by lane:

- **#630 and #624.**
  - `shipDamageCallable`, `jumpCallable`, `maintenanceCallable`: the audit pin
    `stranded: []` became `lost: []`, because a craft is no longer stranded.
    The two tests whose craft stayed at the wreck now expect it lost (630-A1).
  - `maintenanceCallable` race fixture: answers the `wolfAttackState` read
    `advanceTurn` now makes. Fixture only; no assertion changed.
  - `wolfBoardingCallable` #611 forged-custody hold and the `jumpCallable`
    #630 broken-custody refusal now expect the remedy "Reclaim control"
    instead of "Hand off control": with no Press Officer seated, the old
    remedy pointed at a handoff the server refuses (the #624 defect).
  - Phase 2: the first Reclaim UI test was replaced by one that also covers a
    loading roster and a disconnected owner; the re-check, lost-craft and
    hazard fixtures were completed (seat the GM, claim the instance, add an
    empty craft manifest).
- **Review fixes (risk reviews 1 and 2).**
  - `wolfAttackRangeCallable` "#635 lets the facilitator release…": under
    635-A2 the new-operator refusal is gone; the scenario is now "nobody
    operates the sheet", and the player refusal asserts `permission-denied`.
  - `wolfAttackRangeCallable` #628 "holds the Admiral's locked hits" now
    asserts the newly seated Executive Officer assigns them (635-A2), committed
    as its own test commit before the code.
  - N10 (`99cd435a8`): `shuttleControlCallable` and
    `wolfCommandAndControlCallable` refusals now assert the exact code and
    message, because the earlier assertions also passed on fixture errors.
  - `GmConsole` #635 and `GmWolfDecisionSummary` tests assert the corrected
    hold copy (R2-N1); the old wording was inaccurate.
- **Release clarity (risk review 3).** `#635 refuses the range release while
  the seated operator who locked it has released the console` now expects
  `lock-holder-away` and the seated actor; the refusal assertion is unchanged.
  The #635 parser test gained a second summary.
- **#629.**
  - `fleetPartition` "partitions the complete current group…" and
    `jumpCallable` "confirms a server-derived fleet partition and clones
    pursuit…" (renamed "…re-bases pursuit…"): the part at 0000 expected the
    leader's score; it now expects 3, the defect being fixed.
  - `scripts/test-pc06-fleet-groups.emulator.mjs`: `{fleet-1: 5, fleet-2: 5}`
    became `{fleet-1: 6, fleet-2: 5}` for the same reason, in a test-only
    commit after the code.
  - `jumpCallable` "opens no decision and ends no game when the part at 10 has
    no ship left in play" (added in this lane) was renamed and now expects the
    wreck part to hold 9 under 629-A4; its no-window and no-failure assertions
    stand.
- **#115 and #114.**
  - `fighterWingCallable` "commits a GM correction…": the exact write set now
    includes the detail path.
  - `shipCounterBatchCallables` previous-release and 0.5.86 replay tests now
    expect the detail written once; the harness gained a details store.
  - Required revisions: `jumpCallable`, `shipCounterBatchCallables`,
    `shipPopulationCallables`, `shipDamageCallable`, `maintenanceCallable` and
    three `sessionComposition` calls now send `expectedRevision`; the legacy
    null-revision replay case is kept. Three `legacy-optional` rows in the
    shared receipt case table were retired with the rule. Native runners
    `test-pc06-jump-system`, `-mission-transaction`, `-voyage-host-sync`,
    `-demo` and `test-pc10-1-explorer-discovery` send `expectedRevision`.
- **#502 and #109.**
  - `scripts/test-pc10-3-mission-privacy.emulator.mjs` and
    `scripts/test-pc10-3-private-audiences-http.mjs`: member event reads now
    expect a denial plus a content check on the facilitator's copy, because
    #649 made events GM-only; both proofs were red on the base.
  - `sessionService.test.ts`: the replay test's payload field was corrected
    (`dcc631808`); no behaviour change.
  - `facilitatorFeed.test.ts` helpers fill and check every slice so the new
    clearing assertions cannot pass vacuously.
- **Mutiny custody repair.** Three tests were added (above); no existing unit
  test changed. `scripts/test-pc10-7-craft.emulator.mjs` (`1972825c8`) now
  moves Shepherd back to the fleet's system after the Ring repair, because
  #646 holds the cycle advance while a lone ship sits elsewhere; confirming
  the partition instead would split Shepherd out of the attacked group the
  proof was written for.
- **Risk review 5 rounds.** Tests added, each to prove its finding:
  - `airspaceClosureTaskHandlers`: a retained craft stays retained and the
    rest park (#662, red); holder and revision drift each refuse with nothing
    written (R5R-N1, guards on existing code, each failing under its own
    mutant).
  - `ShuttleConsole.test.tsx`: the current printed owner is offered Reclaim
    and the stale custody owner nothing (R5-S1, red); a player whose only
    claim is an active console is offered no transfer (R5R-N2, red); a Press
    Officer seated by console is offered Reclaim (R5R2-N2, red under a
    mutant).
  - `mutinyCallable`: a swap keeps a retained craft's records together,
    clears its pending departure and leaves a craft in transit (R5-B1, R5-N1,
    red).
  - `maintenanceCallable`: the heal applies only to craft aboard the ship
    being destroyed (R5-B2, red), and three gate cases (no resolved mutiny,
    an acting appointment, a printed role on another ship), each killing its
    own mutant (R5-N2).
  - `wolfBoardingCallable`: a two-ship Wolf attack keeps a healed craft's
    control and retained records together (R5R-B1, red), and keeps a craft
    lost with the earlier target out of custody (R5R2-N1, red under a
    mutant). `fe9849932` added non-null lookups for the strict test
    typecheck.
- **Changed in these rounds.** `d9ffc1e00` changed this lane's own R5-N1
  test (`804f3afe8`): its in-transit craft was "untouched" and is now
  expected to move only `ownerUid`, the behaviour re-review 1 asked for
  (R5R-N3). The holder, revision, departure and chain assertions stay, in a
  test-only commit before the code. `4c85f7ee7` moved a test comment back to
  its own test. The Base game runner (`56decc3d1`) now rules on a pursuit
  emergency that a confirmed split opens before advancing again, the
  specified #629/#655 pause; `35fbf71fd` makes its emergency jump choose an
  eligible ship, skipping a used or mutinous one as the server does, or has
  the facilitator decline. No test was skipped or deleted.
- **Batch A follow-ups and fixtures.** `App.test.tsx`'s Firestore mock gained
  `subscribeSessionPlayers` (`12b3063ea`); the fleet-groups runner's
  facilitator group-notes step matches main's batch A expectation after the
  0.5.91 merge.

## Follow-ups

- #630: N1 (a multi-ship Wolf destruction can re-add custody for a craft lost
  earlier in the same attack; the R5R-B1 filtered merge `31c8f3ebc` and its
  test `f073f3b04` now cover this case, to be confirmed when #630 closes), N4 (preflight backfill spends a rate-limit
  token), N5 (maintenance pre-check order), N7 (cycle advance throws on an
  unprinted coordinate), an in-app repair for a malformed crew escape record,
  and re-verifying the retained-craft server re-dock.
- #635 table parity C3 (Wolf types and damage on member consoles) and C4
  (facilitator public note); C1 per-group receipt for the facilitator; R3-N3.
- A dedicated refusal message for a second operator assigning another
  operator's locked dice; residual: no path when every replacement role is
  taken.
- `configurePresidentialElection` accepts an electorate outside the Dione's
  part while split (from 0.5.91).
- #654: the Nebula workspace and debrief candidate groups for a held reader
  land with batch B (#613).
- Risk review 5: R5-N3 (no in-app recovery from a malformed `shuttleControl`;
  a copy change to "nothing changed; the custody record needs repair" is a
  small follow-up); the scout taxi, Maliades, Macaw and Chacau panels still
  read the stored owner (covered by deploy window item 5).

## Release validation

**Final head.** The final metadata head is `c2d85d789`: the reviewed
`4c85f7ee7` plus the #662 changelog line and two documentation commits. A
documentation-only commit with this section follows it. Every check below ran
with a clean tree on emulator row 4.

- **CI `verify` mirror, all passed:**
  - unit 4,577/4,577 and Functions 6,395/6,395, with the strict test typecheck;
  - rules 218/218 and lint (0 errors);
  - both builds, with their deployment and Functions-artifact checks, and
    bundle size;
  - the typography gate (14/14) and its browser check, and font consistency
    (66/66);
  - large text 61/61, with none skipped. Its seven WebKit tests (47, 48, 51,
    53, 56, 58 and 61) ran on WebKit 2336 through
    `CONSOLE_TEXT_WEBKIT_EXECUTABLE`;
  - the ticker browser gate, with its normal and reduced lifecycle proofs;
  - render performance, site access, cycle briefing, console notices and
    station reselect;
  - the threat model, the CI fingerprint, copy consistency and
    `git diff --check`.
- **Native runners on the final head:**
  - PC09 authenticated recovery passed with a roster of 20 and no prepared
    scene. Browser errors and heartbeat failures were both empty.
  - Capybara sparse passed (session `qLvSfOiMQInRjGB8unAs`).
  - The full Capybara game passed (session `9MesCiEy02YtjdZgpZfr`,
    `devClock: false`, about 42 minutes).
- **Native runners on earlier heads, all passed:**
  - On `746ffc71b` (the `1972825c8` code): maintenance matrix, Demo, PC10.3
    private audiences, Starlight refuel, Voyage maintenance, the four PC10.1
    runners, PC10.5 Station, the companion boundary, the eight PC10.3
    reconnect runners and the live short-landscape ticker.
  - On `ba07784ed`: command receipt (107), fleet groups, jump system, mission
    transaction, Voyage host sync, Wolf attack with an unheld craft, Battle
    Sheet Admiral, split-fleet Wolf attack, Nebula, maintenance refuel,
    mission privacy, jump concurrency, Boa reclamation, Ring, Explorer
    discovery, base-sparse, attack scrap, wing mission, Gorgoneion support and
    scout taxi.
- **From the mutiny lane:**
  - The full Base game reached the debrief on `35fbf71fd` (session
    `UzagbpB2VW3M2JOMbt7P`).
  - The craft runner passed on `fe9849932` (#611 `96yszb47Z7HauzS85dH7`,
    #606 `x9ItslFOxIROMsI0xfQu`).
- **How the runners were chosen.** Batch B's `proofs:affected` tool (#657)
  listed 47 runners, because `firestore.indexes.json` changed. Every listed
  runner has a pass on one of these heads.

The full Base game first stopped on `ba07784ed`. That was the mutiny custody
regression described above, and it was repaired before release. The release
preparer's validation notes give every run, head and session.

## Proof gaps

- Exact-commit CI, the deployment and gameplay on the live site are not yet
  verified.
- Some native results come from heads earlier than the final one:
  - **Repeated after the fix rounds:** the Base game, the craft runner, PC09
    and the Capybara games.
  - **Not repeated:** the runners last run on `746ffc71b` or `ba07784ed`.
    Some of them reach code the risk review 5 fix rounds changed (mutiny,
    destruction, the Wolf attack merge or the airspace closure). Those code
    paths are covered by the Functions suite on the final head.
- No native runner covers three cases, which callable tests prove instead:
  - a session that had a captain swap under 0.5.91;
  - a multi-ship Wolf destruction carrying a stale owner;
  - an airspace closure with a retained craft (#662).
- R4-S1 stays open in 0.5.92 (above).

## Deployment verified

Recorded by Z1A (#129) on 2026-12-03; the proof gaps above are the
pre-release record and stay as written.

- PR #663 merged at head `65e9e4dff` as `ddb337bb1` on 2026-12-03 at 19:10
  UTC, after `verify`, `closing-keywords` and `deploy-targets` passed on that
  head.
- Deploy run 47182064326 on `ddb337bb1` succeeded, and the live
  `build-version.json` reported `0.5.92` at 19:45 UTC. Gameplay on the live
  site was not played.
- The tickets in [Acceptance](#acceptance) that are still open close through
  the coordinator's closeout. No prompt status changed; the catalog reads
  715/751.
