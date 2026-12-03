# Batch C lane `ticket-115`: facilitator-ruling receipts and legacy detail backfill

Brief J2 [#115](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/115)
and the remaining checklist item J1.3 of brief J1
[#114](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/114),
both serving prompt P635. Branch `ticket/115-receipts`; worktree
`../dow-worktrees/ticket-115`; emulator row 5; base
`integration/batch-c-20261203`. Every functional change below has a failing
test committed before its code, in a separate commit, with the red observed.

Evidence class: local Functions unit tests (mocked Firestore), the shared
command-receipt cases on the in-memory fake and the Firestore emulator, and
the rules emulator. None of this is deployed gameplay, CI or production
evidence.

## Checklist

| Item | Result | Commits (test → code) |
|---|---|---|
| J2: the eight facilitator-ruling families (rule call, destroyed-ship store scavenge, resource, unrest and population adjustments, ordered counter batch, fighter-wing count, repair all damage) keep the facilitator's choice and the committed result for the facilitator audience | Built | `cf678da59` → `7868243a7` |
| J2: receipts committed before their action kept a detail gain it | Built for an exact committed replay of an action that declares its detail (the seven envelope-audited ruling families above and the service-shuttle recharge). Not built: a session-wide sweep, and replay backfill for the other automatic families and the rule call (see Remainder) | `cf678da59` → `7868243a7`; `66f6dc6f5` → `8278c5bf1` |
| J2: no duplicate record under optional GM concurrency | Unchanged and still covered: a detail is written only inside the committing transaction or the replay that confirms its audit, keyed by the request id | — |
| J2.2 follow-up: vessel actions that still accept an omitted `expectedRevision` | Not built (see Remainder) | — |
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
  it to the transaction. Declaring a detail and also returning one from the
  step is refused as a programming error.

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
  test (the boundary is path-wide and unchanged).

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

- **Required revisions (J2.2 follow-up).** Nine admission rows still declare
  `revision: 'legacy-optional'`: `adjustShipPopulation`, `adjustShipResource`,
  `adjustShipUnrest`, `dismissPopulationAlert`, `dismissUnrestAlert`,
  `jumpShip`, `moveShipToLocation`, `repairAllShipDamage`,
  `setShipConsoleLock` (the PC10.4 record counted thirteen; these nine are
  what the table declares today). The web client already sends a revision for
  each, but about 80 references in runners and emulator scripts and about 40
  Functions unit-test references call them, so making them `required` is its
  own slice with the native reruns #657 names.
- **Replay backfill for the other automatic families.** Shuttle cargo,
  Blacksmith, Philia, Macaw and Chacau repairs, ship damage and fighter
  construction still return their detail from the step; moving each to the
  declaration (one line, plus a legacy-replay test) gives their pre-0.5.78
  receipts the same backfill. Highwall mining, Ally repair and the Ring
  procedures build a different detail and need their own derivation.
- **Session-wide sweep.** Backfill happens only when a receipt is replayed. A
  sweep of stored receipts needs either an owner-run admin script or a new
  facilitator callable; neither is built.
- **GM panel volume.** Counter clicks now add detail receipts, and the
  Automatic procedure receipts panel shows the 40 newest, so frequent
  corrections can push automatic receipts out of view. Its heading also says
  "automatic" while rulings are labelled "facilitator" per receipt. Both are
  UI follow-ups.
