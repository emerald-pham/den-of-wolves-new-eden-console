# Lane splitlife: the split lifecycle

Evidence for lane `splitlife` in the fleet-split batch. Branch `lane/splitlife-20261202`, started
from `integration/fleet-split-20261202` at `a40c7c471`. The lifecycle rows of the
[inventory](inventory.md#split-lifecycle-and-membership) name the starting code.

## Split lifecycle #646

### What was built

- **The jump phase holds until the partition is confirmed.** `advanceTurn` is the only command
  that leaves Coordination (the jump phase). It now refuses while any fleet group's ships in
  play sit in more than one system. The refusal is `failed-precondition` with details
  `{ commandError: 'invalid-phase', reason: 'fleet-partition-unconfirmed' }`, and nothing is
  written. Once the facilitator runs `confirmFleetPartition`, each group is in one system and the
  cycle advances. The check is `fleetGroupsAwaitingPartition` in `functions/src/fleetPartition.ts`.
  It uses the same pursuit authority that `advanceTurn` already reads, so a session without
  pursuit authority (legacy) is unchanged.
- **Placement follows the ship.** `assignReplacementRole` now moves the holder into the group that
  holds the new role's ship while the fleet is separated (`fleetPartitionRevision` present).
  After the merge with lane `splitauth` (#647), a member who has held a role is refused a ship in
  another part, so in practice the move applies to a **late joiner**: a player with no assigned or
  replacement role, who waits in `fleet-1` after joining. Only that player skips the #647 part
  check, and is then placed with the ship. A
  small-ship role (for example the Gorgoneion Captain) uses its docked host's group. The move
  removes the member and their berth from the old group, adds them with the new ship as their
  berth, updates the player's `fleetGroupId` and bumps `fleetPartitionRevision`. The player's
  discovery projection and candidate reveals are written for the new group in the same
  transaction. This is also how a late joiner gets a ship: the facilitator marks them eligible
  (`late`) and assigns a role. The planning step is `planMemberPlacement` in `fleetPartition.ts`.
- **The facilitator sees the reason and remedy.** When the server holds the cycle, the GM Console's
  Cycle control shows the existing critical hold notice (the `gm-event-alert--critical` pattern
  used by "Attack held"): "Cycle held // fleet partition unconfirmed", the reason and the remedy
  ("Confirm separated fleet groups in the fleet group panel, then advance the cycle."). The notice
  clears when the cycle changes or an advance succeeds. The shared interception notice now gives
  the same reason and remedy instead of the generic phase message (`src/lib/commandErrors.ts`).
- **Unchanged:** an unsplit fleet in one system, a split whose parts are each in one system, and a
  replacement inside the member's current group all behave as before (tests below).

### Commits

| Commit | Kind | What |
|---|---|---|
| `8b7fc3a00` | test | `advanceTurn` holds while a group spans systems; guards for unsplit, confirmed and left-play cases |
| `a006b8115` | code | The hold in `advanceTurn` and `fleetGroupsAwaitingPartition` |
| `406848394` | test | `assignReplacementRole` places a replacement, a late joiner and a small-ship role in the ship's group; a same-group replacement moves no one |
| `169a47d21` | code | `replacementGroupPlacement` / `planMemberPlacement` and the projection for the new group |
| `0f9f47a5f` | test | Client mapping of the hold reason, and the GM Console hold notice |
| `6dac609da` | test | Lint repair in the `8b7fc3a00` test (unused binding); behaviour unchanged |
| `8828f3310` | code | Client mapping and the GM Console hold notice |
| `161862fe2` | merge | Integration tip `a63b04755` (lane `splitauth`, #647) |
| `1854f20b1` | test | Reconciled with #647: the dead-captain rows now belong to #647's refusal; the late-joiner rows (Dione, Gorgoneion docked at the Dione) failed first against #647's part check |
| `ede1401c5` | code | A late joiner with no role history skips the #647 part check and is placed with its ship |
| `82715a4fe` | test | Fixture simplification for the functions-test type check; behaviour unchanged |

### Tests added (reasons)

- `functions/src/jumpCallable.test.ts`, "the cycle holds while a fleet group has ships in more than
  one system (#646)": the refusal and its details (failed first: the cycle advanced); the
  refuse → `confirmFleetPartition` → advance flow, feeding the confirmation's writes back as stored
  state (failed first); an unsplit fleet, a destroyed ship and a ship that reached New Eden left
  in another system (regression guards, passed before and after).
- `functions/src/replacementCallable.test.ts`: two late-joiner placements (failed first, before
  the merge because the player kept `fleet-1`, and again after it because #647 refused them), and
  one same-group replacement whose player write is exactly the old shape (guard). The cross-part
  rows for a player with a role history were removed from this lane's own test after the merge,
  because #647's test now owns that refusal. That edit was in its own test commit (`1854f20b1`).
- `src/lib/commandErrors.test.ts`: the reason maps to the reason and remedy text (failed first).
- `src/routes/GmConsole.test.tsx`: a refused advance shows the hold region in Cycle control, and
  the region clears when the cycle changes (failed first).

No test that existed before this lane was changed, skipped or deleted. This lane's own added tests
were edited only in test-only commits: for lint (`6dac609da`), for the #647 reconciliation
(`1854f20b1`) and for the type check (`82715a4fe`).

### Focused commands and results

- `npm run test:functions`: after the merge, 307 files and 6072 tests passed (includes the
  functions-test type check). Before the merge: 306 files, 6053 tests.
- `npx vitest run --project unit src/lib/commandErrors.test.ts src/routes/GmConsole.test.tsx`: 192 passed.
- `npm test`: 731 files, 10497 tests passed (before the integration merge).
- `npm run lint`: 0 errors (23 existing warnings).
- `npm run build` and `npm run build --prefix functions`: passed.
- `npm run test:copy-consistency`: passed.
- `git diff --check`: clean.
- Rules: not touched, so the rules suite was not run.
- Bundle check: no startup, lazy import or dependency change, so `check-bundle-size` was not run.
- Ticker browser gate: no app chrome, joined route, session projection or global style change, so
  it was not run.

### Rendered UI inspection and its limits

Claude in Chrome was not connected (two attempts), so the notice was rendered in Playwright's
headless Chromium instead. The page was a static fixture: the Cycle control markup with the hold
notice, styled by this build's own CSS (`dist/assets/index-*.css`, `arrival-*.css`,
`GmConsole-*.css`). It is not an authenticated GM session.

| Size | Page overflow | Notice overflow | Notes |
|---|---|---|---|
| Phone 360×780 | 0 | 0 | Wraps cleanly under the cycle buttons |
| Desktop 1440×900 | 0 | 0 | One line per paragraph |
| Short landscape 812×375 | 0 | 0 | Remedy wraps to two lines |
| Phone at 200% text | 0 | 0 | Wraps to narrow lines, no clipping |

The text is the system monospace stack at the existing alert size (11.52px), light text
(`rgb(228,236,238)`) on dark red, with the red critical border. The notice has no motion, so
reduced motion renders the same. The Cycle control keeps the console's "Back to role selection"
link. No gameplay or emulator run was made.

### Assumptions (fail-closed readings)

1. **Ships that left play do not hold the cycle.** A destroyed ship, or a ship with a well-formed
   action closure (reached New Eden, lost in the Nebula, reactor given to the Station), does not
   count toward a group's systems. A malformed closure counts as in play, so it still holds the
   cycle. Without this, an ordinary unsplit game with a wreck left behind would stall.
2. **Every cycle advance is held, overrides and skips included.** `advanceTurn` is the only exit
   from the jump phase, and a facilitator override must not skip the partition.
3. **A brand-new browser still joins `fleet-1` for now.** A new browser has no role or ship. The
   server requires every active member to be in a group, so it joins the designated initial group
   (existing behaviour) until the facilitator assigns its role, which moves it to its ship's part.
   A returning member already keeps their group. A player record without a group cannot reach the
   join path, because the existing membership check refuses it.
4. **Only a late joiner crosses to its ship's part.** The ticket asks that a new or replacement
   member be placed in their ship's group. Lane `splitauth` (#647) refuses a replacement on another
   part's ship. Both hold after the merge. A member who has held a role carries their part's
   knowledge, so a cross-part replacement stays refused, and their replacement is always in their
   own group. A player with no assigned or replacement role has no part yet (`fleet-1` is only a
   holding place), so the #647 check skips them and they are placed with their ship. Without
   that exemption, a late joiner could never be given a role outside `fleet-1`. A role that ended
   still counts as history (risk review S1): a re-role awaited after a death or mutiny
   (`replacementStatus`), a berth in any group (`memberShipIds`), or an earlier
   `replacementAssignments` record for the player, which an explicit departure does not clear.

### Unresolved acceptance

- The independent risk review that the repository requires for callable and shared-state changes
  is the orchestrator's. Nothing else is open for #646.

### Player-facing changelog line (for the orchestrator)

When the fleet splits, the facilitator confirms the separated groups before the next cycle, and
new or replacement crew join the part of the fleet their ship is in.
