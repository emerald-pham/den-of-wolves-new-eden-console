# Batch C lane `ticket-115`: facilitator-ruling receipts and legacy detail backfill

Brief J2 [#115](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/115)
and the remaining checklist item J1.3 of brief J1
[#114](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/114),
both serving prompt P635. Branch `ticket/115-receipts`; worktree
`../dow-worktrees/ticket-115`; emulator row 5; base
`integration/batch-c-20261203`. Every functional change below has a failing
test committed before its code, in a separate commit, with the red observed.

Evidence class: local Functions unit tests (mocked Firestore), the shared
command-receipt cases on the in-memory fake and the Firestore emulator, the
rules emulator, native emulator runners, web unit tests and a local rendered
fixture of the GM receipts panel. None of this is deployed gameplay, CI or
production evidence.

## Checklist

| Item | Result | Commits (test → code) |
|---|---|---|
| J2: the eight facilitator-ruling families (rule call, destroyed-ship store scavenge, resource, unrest and population adjustments, ordered counter batch, fighter-wing count, repair all damage) keep the facilitator's choice and the committed result for the facilitator audience | Built | `cf678da59` → `7868243a7` |
| J2: receipts committed before their action kept a detail gain it | Built for an exact committed replay of every envelope-audited family: the seven ruling families, the service-shuttle recharge, shuttle cargo, Blacksmith, Philia, Macaw and Chacau repairs, ship damage, fighter construction, and derivations for Highwall mining, Ally repair and the Ring procedures. Not built: the rule call (commit only) and a session-wide sweep, which P635 does not require (see Decisions) | `cf678da59` → `7868243a7`; `66f6dc6f5` → `8278c5bf1`; `34807fa68` → `23c081e32` |
| J2: no duplicate record under optional GM concurrency | Unchanged and still covered: a detail is written only inside the committing transaction or the replay that confirms its audit, keyed by the request id | — |
| J2.2 follow-up: vessel actions that still accept an omitted `expectedRevision` | Built: the nine rows require it and `legacy-optional` is retired; test and runner references were updated first in test-only commits | `f38648831`, `6fcc2ef05` → `06a26c8f7`; `b48f267ba` (runner missed by the first sweep) |
| GM receipts panel: rulings must not push automatic receipts out | Built: automatic procedures and facilitator rulings each read their own newest-40 page and sit under their own heading; the composite index is declared | `6ebb7bf5c` → `4235e4982`; `2a73e5c55` → `e11b8233d`; `fb3bdac35` (rendered-check styling) |
| J1.3 "shuttle service" | Provisional reading recorded below; the recharge's detail now also backfills on replay | `66f6dc6f5` → `8278c5bf1` |

## What changed

- **Ruling detail.** Each ruling family now writes
  `sessions/{sessionId}/actionAuditDetails/{requestId}` with the same shape the
  automatic families use (`audience: 'facilitator'`,
  `redactionPolicy: 'action-audit-gm-detail-v1'`): `choice` is the request the
  facilitator committed (the receipt's fingerprint payload; the wing and count
  for a fighter-wing correction) and `result` is the committed reply. The
  metadata audit stays payload-free. Firestore rules already restrict the
  collection to the session's facilitator and deny client writes; the existing
  rules pair (`actionAuditDetails` cases in `tests/rules/firestore.rules.test.ts`)
  covers every action under that path, so no rules test was added.
- **Declared detail.** An action may now declare its detail with its audit
  (`CommandAudit.detail` in `functions/src/commandReceipt.ts`) instead of
  returning it from its step. The envelope writes a declared detail with the
  commit, and on an exact committed replay whose audit is confirmed or
  backfilled it adds a missing detail once from the bound request and stored
  reply. A stored detail is kept as committed; a stale, no-op or
  never-audited reply gets none; a preflight that would have to write leaves
  it to the transaction. When a step also returns a detail at commit, the
  step's wins (the Ring procedures use this); the declaration is then used
  only on replay.
- **Derived details.** Highwall mining rebuilds its choice from the request,
  the reply's host ship and the cycle. Ally repair moved its detail to the
  declaration. The Ring procedures rebuild theirs from the committed
  `candidateCalculationAudits/{requestId}` record, read in the replay
  transaction; without that record the detail stays absent rather than
  inventing a calculation.
- **Required revisions.** `adjustShipPopulation`, `adjustShipResource`,
  `adjustShipUnrest`, `dismissPopulationAlert`, `dismissUnrestAlert`,
  `jumpShip`, `moveShipToLocation`, `repairAllShipDamage` and
  `setShipConsoleLock` now refuse a new command without `expectedRevision`
  (`invalid-argument`, `admissionDenial: 'missing-revision'`) before any
  write. An exact replay of a receipt stored without one is answered before
  the check and still replays. No row used `legacy-optional` after this, so
  the rule, its envelope branch and the three shared-table rows that modelled
  it were retired. The web client already sent a revision on every path.
- **GM receipts panel.** `subscribeGmActionAuditDetails` opens two pages of
  `actionAuditDetails`, each `orderBy('createdAt', 'desc')` with `limit(40)`:
  `resolutionSource in ['server-random', 'server-rules']` and
  `resolutionSource == 'facilitator'`. A failed page empties only its own
  audience. The panel files them under "Automatic procedures" and
  "Facilitator rulings". `firestore.indexes.json` gains the
  `(resolutionSource ASC, createdAt DESC)` collection index the pages need;
  until it builds after deploy, each page fails closed to its empty state.

## Decisions

- The detail is `{ choice: request, result: committed reply }` for every
  ruling family, as for the automatic families, so it can be rebuilt exactly
  from a receipt. It therefore records the after-value and the delta, not a
  separate before-value; the facilitator's own projections keep the history.
- The destroyed-ship scavenge `choice.allocations` is the sorted JSON string
  its fingerprint binds, beside the structured `transfers` and `inventories`
  in its result.
- A replay never rewrites or validates an existing detail: refusing a player's
  replay over facilitator-only data would be harsher than the record is worth.
- The rule call keeps writing its own audit outside the envelope, so its
  detail is written at commit only.
- **Replay-time backfill meets P635; no whole-session sweep.** P635's
  acceptance (#66) asks that automatic procedure receipts include the choice
  or ruling, calculations, consequences and correct audience without
  duplicates; J2 (#115) excludes "unbounded migration". Every receipt
  committed from this release carries its detail at commit; an older receipt
  regains it, exactly, the first time it is replayed, from its own bound
  request and stored reply. A sweep would add a new privileged write surface
  (an admin script or a facilitator callable) for records the acceptance does
  not ask to rewrite, so none is built.
- Retiring the three `legacy-optional` rows of the shared receipt table is a
  test change with a reason, not a deletion to pass: the rule they modelled no
  longer exists.

## Seams tested

- Callable boundary for each ruling family: the stored detail's shape,
  revision and audience (`facilitatorRuleCallCallable`, `shipStoreScavengeCallable`,
  `shipCounterBatchCallables`, `shipPopulationCallables`, `fighterWingCallable`,
  `shipDamageCallable` tests).
- The command-receipt module's shared cases, on the in-memory fake and the
  Firestore emulator: a declared detail is backfilled once on replay; none for
  a stale reply; a preflight defers.
- Migration on modelled legacy documents: the counter batch's stored
  previous-release and 0.5.86 receipts and audits gain exactly one detail on
  replay and nothing on the next; a recharge receipt with its detail removed
  regains the committed detail on replay.
- Rules: existing entitled/denied read pair for `actionAuditDetails`; no new
  test (the boundary is path-wide and unchanged; the panel's filtered pages
  read the same path).
- Callable boundary for the nine vessel commands: a new command without a
  revision is refused before any write (`jumpCallable`,
  `shipCounterBatchCallables`, `shipPopulationCallables`, `shipDamageCallable`,
  `maintenanceCallable` tests), and `actionAdmission.test.ts` holds the nine
  rows at `required` with no `legacy-optional` row.
- Consumer: `firestore.test.ts` shows 40 facilitator rulings leave the
  automatic receipt in view and one failed page leaves the other;
  `AutomaticProcedureReceiptsPanel.test.tsx` shows the two headings and their
  separate empty states; `releasePipeline.test.ts` holds the index.

## J1.3 — "shuttle service" is the service-shuttle recharge (provisional)

| Field | Record |
|---|---|
| ID and checkpoint | P635-J1.3, checklist item J1.3 of brief J1 (#114, was #289), Prompt 635; recorded 2026-12-02. |
| Source | P635's catalog note lists "player-originated shuttle cargo, service, recharge, and repair paths" as unmigrated. J1's refinements split them into cargo (J1.2), service (J1.3), recharge (J1.4) and repair (J1.5). |
| Ambiguity and alternatives | "Service" may mean (a) the service-shuttle recharge (`rechargeHostConsoleFromShuttle`, the same action as J1.4), or (b) another service-shuttle action, such as P462's host security-team support. |
| Chosen reading | Reading (a), the recorded default. The recharge records one queryable private action/result pair (metadata audit plus facilitator detail) with stable replay (`serviceShuttleRechargeCallable.test.ts`), and since this lane a receipt committed without its detail regains it on replay. |
| Effect and limits | If the owner rules reading (b), J1.3 reopens for that action alone; nothing built here would change. |
| Review state | **Provisional; awaiting owner confirmation.** |

## Remainder

- **Rule-call replay backfill.** `authorFacilitatorRuleCall` writes its own
  audit outside the envelope, so its detail is written at commit only.
- **Native runners for #657.** Edited here and rerun locally on row 5:
  `test-pc06-jump-system`, `test-pc06-mission-transaction`,
  `test-pc06-voyage-host-sync` (all pass), `test-pc10-1-explorer-discovery`
  and `test-pc06-demo` (each fails the same assertions on the pre-slice
  commit `23c081e32`: explorer tests 2 and 3; Demo's foreign-actor case gets
  `FAILED_PRECONDITION` instead of `PERMISSION_DENIED`). Unchanged runners
  that call the nine commands and already send a revision, for #657 to rerun:
  `test-pc05-jump-concurrency`, `test-pc07-split-http`,
  `test-pc07-unavailable-eo-press-http`, `test-pc08-composed-attack-http`,
  `test-pc08-boarding-carryover-http`, `test-pc08-dradis-shuttle-airspace-http`,
  `test-pc09-authenticated-recovery`, `test-pc10-3-private-audiences-http`,
  `test-pc10-3-reconnect`, `test-pc10-3-mission-reconnect`,
  `test-pc10-5-station`, `test-pc10-6-ring-v1`, `test-pc10-7-craft`,
  `test-pc10-7-base-game`, `test-pc10-7-base-sparse`, `test-pc10-8-capybara`,
  `wolf-attack-driver`, `pc09-p-station-producer-auth-proof`,
  `pc09-ordinary-return-rebuild-proof`, `pc09-ordinary-return-rebuild-positive-proof`,
  `pc10-base-gameplay-composed-post-combat`, `prompt-638-capacity-rehearsal`,
  `prompt-639-browser-capacity`, and the client-driven
  `pc10-member-gm-lifecycle-ui-proof`, `pc10-pending-procedure-ui-proof` and
  `qualification/pc11-three-actor-trade-philia`.
- **Index build.** The new composite index deploys with the Firestore target;
  until it is built, both receipt pages show their empty states.
