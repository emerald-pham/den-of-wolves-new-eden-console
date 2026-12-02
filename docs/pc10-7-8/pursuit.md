# PC10.7 + PC10.8 lane `pursuit`

Lane branch `lane/pursuit-20261201`, worktree `../dow-worktrees/lane-pursuit`,
cut from `integration/pc10-7-8-20261201` at `5187052f7`. Emulator row 14.
Tickets #626, #627 and #628, filed by this lane from lane `base`'s follow-ups 1–3
(`docs/pc10-7-8/base.md`).

Every functional change has its failing test committed before the code, in a
separate commit, and red was observed for each. Seams tested: the pure
movement-pursuit function (`navigationProjection.test.ts`), the movement
callables (`jumpCallable.test.ts`: `moveShipToLocation`, `jumpShip`,
`adjudicateFailedJump`), the Wolf attack lifecycle trigger
(`wolfCommandAndControlCallable.test.ts`) and native emulator scripts.

## #626 Pursuit changes once per fleet-group jump by the change in distance from 0000

**Status: met** (pure, callable and emulator seams; no full-game rerun).

**Rule.** Player's Guide v1.1, Pursuit Track: the track is a calculation
updated after each jump and at the start of each turn, 2 points per turn
minus 1 per system the fleet is away from 0000 by the shortest route. The
Facilitator's Guide (Split Fleet) gives each part of a split fleet its own
score. Confirmed with the `den-of-wolves-new-eden` skill (core rules,
Pursuit track). So a group's score is its turn clock plus modifiers (ECM
Device, Ion Nebula hold) minus its current distance, and a jump changes it by
the distance gained or lost.

**Defect.** `adjustPursuitForMovement` subtracted the destination's full depth
for every ship that jumped. Six ships jumping to depth 1 took a group 2 → 0;
a group at depth 1 jumping to depth 2 lost 2 per ship (Cycle 3: 5 → 3 → 1 → 0
instead of 4).

**Built.** `adjustPursuitForMovement(navigation, groups, shipId, destination,
chart, origin)` now takes the ship's origin. The group's distance is its
furthest ship's shortest-path depth from 0000, read once with the moving ship
at its origin and once at its destination. The score changes by the
difference, clamped to 0–10. All four movement call sites
(`moveShipToLocation`, the ordinary and emergency `jumpShip` paths,
`adjudicateFailedJump`) pass the ship's stored coordinate before the move.

**Behaviour changes for the independent review (shared session state).**
1. A jump changes only the moving ship's group, by the change in the group's
   furthest-ship depth, not by the destination's full depth. Unchanged: only
   that group, server graph depth, locked chart, clamp at 0.
2. A ship following its group into a system the group already reached changes
   nothing (was: subtracted the depth again).
3. A later jump subtracts only the distance gained (depth 1 → 2 is −1, was −2).
4. **New: movement can raise pursuit.** A jump that lowers the group's
   furthest depth (falling back toward 0000, or the only deepest ship
   retreating) raises the score by the lost distance, capped at 10. Before,
   movement never raised pursuit.
   - On the three jump paths (`jumpShip` ordinary and emergency,
     `adjudicateFailedJump`) the existing after-movement decision
     (`pursuitEmergencyDecisionAfterMovement`) already runs on every group at
     10, so a rise to 10 opens the emergency window or records the
     pursuit-limit failure as a cycle rise would; groups that left play stay
     exempt (#604/#607).
     *Correction (lane `b2fix4`, finding 3):* this was not so when the
     group's other ships had already jumped this cycle. Eligibility then
     left out every ship that had jumped this cycle, and the moving ship, so
     the rise ended the game at once with no decision. The emergency jump is
     once per game per ship, not once per cycle, and both exclusions were
     removed; see `docs/pc10-7-8/b2fix4.md`.
   - `moveShipToLocation` (facilitator move) runs no such decision. A
     facilitator move that raises a group to 10 leaves it at 10 with no window
     until the next cycle advance evaluates it. Not changed here; listed as a
     follow-up. *Since repaired in lane `b2fix4` (finding 5).*
5. A group whose ships stand in different systems before the facilitator
   confirms the partition takes its furthest ship's depth. The split still
   forks the group's current score to both parts unchanged (pre-existing; the
   part left behind keeps the leader's reduction). Listed as a follow-up.
6. Level 5 Planet (G) destinations still leave the score unchanged. The next
   jump from G is measured from G's depth, so the depth gained into G is never
   credited. *Since changed in lane `b2fix4` (finding 4): arriving at G still
   applies a rise; only a reduction is withheld.*
7. An unprinted coordinate held by another ship of the moving group now fails
   closed (malformed-input), as an unprinted destination already did.
   Unchanged: cycle rise (+2, Ion Nebula hold, left-play hold), ECM −3, rejoin
   (highest score), split (fork), Wolf attack pressure reads.

**Commits.** `1d2c61033` (RED), `339e2b1af`; `4f8ac5af9` test-only update of
the jump concurrency emulator script (reason below).

**RED observed.** Pure: six ships `[1,0,0,0,0,0]` (expected all 1); depth 1 → 2
`[3,1,0,0,0,0]` (expected all 4); fall-back 9 → 9 (expected 10). Callable: a
follower move, jump and adjudicated failed jump each wrote 0 (expected 1); a
deeper move wrote 3 (expected 4).

**Existing tests changed (test-only, with reason).**
- `navigationProjection.test.ts` "reduces only the moving fleet group…": the
  one-step-home case (Dione 8378 → 3068, depth 6 → 5) expected 2 → 0, the
  defect itself; it now expects 2 → 3 under the rule. Every existing call now
  passes the ship's origin (new required argument); no other expectation
  changed. In the RED commit.
- `scripts/test-pc05-jump-concurrency.emulator.mjs` distinct-origin scenario:
  one group holds Aegis at 0000 and Dione at 4888 (depth 7); Dione's jump to
  9997 brings the group to depth 2, so the old seed 5 now reaches 10 and the
  emergency window blocks the second jump. The seed is 2 and the expected value
  7 (5 + the restored 5) in either commit order; the coordinate and log
  assertions still prove both jumps committed. Separate commit `4f8ac5af9`,
  after the code commit: this script runs only on the emulator and was found by
  the post-change run.

**Checks.**
- `npm run test:functions` (typecheck + Functions project): 306 files, 5970
  tests pass.
- Focused: `navigationProjection` + `jumpCallable` 209/209.
- Terminal F1 proof `node scripts/test-pc10-3-projection-reconnect.emulator.mjs
  tests/reconnect/terminalLossReconnect.emulator.test.ts` (row 14): 3/3 pass,
  including "F1 Pursuit 10 terminal authority".
- Left-play and emergency-window rules (PC10.5/10.6 nebula7, srvfix findings
  2–3): the `jumpCallable.test.ts` suites for #604/#607 (left play, all
  destroyed, window resolving without failure, emergency eligibility) pass
  unchanged.
- Emulator scripts (row 14): `test-pc05-jump-concurrency` 2/2 after the update
  above; `test-pc06-jump-system` 1/1, `test-pc06-voyage-host-sync` 3/3
  (including the native emergency host-movement window), `test-pc06-fleet-groups`
  1/1, `test-pc10-6-nebula` 1/1, all unchanged and first-attempt passes.

**Proof limits.** No full Base game rerun. The base runner
(`scripts/test-pc10-7-base-game.emulator.mjs`) records pursuit but asserts no
values; a rerun would show pursuit climbing (about +1 per cycle with one
system gained a turn) and attack sizes and the pursuit-failure ending now in
reach. That is for the orchestrator or lane base2 to observe.

**Assumptions.**
- PC10.7-626-A1: a group's distance is its furthest ship's (the first ship into
  a deeper system completes the group's jump). The alternative (nearest ship,
  so the reduction lands when the last ship arrives) would give a partly moved
  group nothing until the facilitator splits it. Chosen because the guide
  recalculates "after each jump" and the leader's jump is the fleet's jump.
- PC10.7-626-A2: recalculation is symmetric, so a jump that lowers the group's
  distance raises pursuit (rules: the value is computed from the current
  distance). Reported as behaviour change 4.

## #627 The facilitator sees the real reason Command and Control was unavailable after targeting

**Status: met** (lifecycle trigger seam). Facilitator-facing label only.

**Defect.** After targeting, `wolfAttackDecisionSummary` reported every
unavailable Command and Control as `no-current-executive-officer` (or
`no-configured-executive-officer`), even with the Executive Officer aboard.

**Built.** The targeting completion writer records a reason only for a missing
Executive Officer, stores `unavailable` with no reason when uncharged, and
stores `damaged` for a damaged console. The post-targeting projection now
reads those: a recorded Executive Officer reason is kept, `unavailable` with
no reason is `uncharged`, `damaged` is `damaged`. With no completion record for
the turn the old fallback is unchanged. No stored shape, writer, rules,
callable authorization or player copy changed; the client already labels
`uncharged` and `damaged`.

**Commits.** `ac8adbdf2` (RED), `b1a2df73e`.

**RED observed.** Uncharged and damaged both reported
`no-current-executive-officer`.

**Checks.** `wolfCommandAndControlCallable` + `wolfAttackRangeCallable` 187/187;
`npm run test:functions` pass (see #626).

**Not covered.** A targeting completion recorded as `undamaged` (charged,
undamaged, Executive Officer aboard, so it completed only because there were no
targets) still shows "unavailable // no current Executive Officer". Listed as
a follow-up; it was not in the base finding.

## #628 Owner decision: who operates the AEGIS Battle Sheet with no Executive Officer

**Status: owner decision needed; nothing implemented.**

**Research.** The `den-of-wolves-new-eden` skill (roles and loyalties: casting
by player count; ships: AEGIS Battle Sheet; wolf attacks: Battle Sheet), and
through private source routing the Facilitator's Guide v1.1 (Game Roles,
Game Setup), the AEGIS Admiral, Executive Officer and Wing Commander
briefings and the Battle Sheet in the v1.1 print packs. Findings (paraphrased):
- The Battle Sheet is the Executive Officer's sheet; the AEGIS Reactor refers
  to extra consoles on it.
- The Executive Officer briefing gives that role the AEGIS weapons and the
  Pallas during Wolf attacks. The Admiral briefing gives coordination, ship
  policy and liaison in the fleet's defence, but no console. The Wing
  Commander briefing gives the two fighter wings and the Starlight.
- The casting table uses the Executive Officer only at 13, 15, 17 and 18
  players. The minimum roster omits it. No source says who operates the Battle
  Sheet when the role is unused. The guide's setup list just puts the Weapons
  Sheet on the AEGIS table.

**Question for the owner.** At 8–12, 14 and 16 players there is no Executive
Officer. Who operates the AEGIS Battle Sheet (Command and Control, Fighter Bay
charges, Missile Launchers, Point Defence Lasers, enriched warheads, the
boarding re-roll) during Wolf attacks?

**Options.**
1. The Admiral (present at every count; defends the fleet).
2. The Wing Commander (already at the battle table; present only from 11, so
   8–10 would need option 1 or 4).
3. Any current AEGIS crew member, first come.
4. Keep the current fail-closed reading: no Executive Officer, no AEGIS
   weapons, C&C or boarding re-roll.

**Current behaviour (unchanged).** Option 4. The 12-player diagnostic in lane
base shows the printed Turn 1 attack then offers the fleet no weapon choice at
any range.

Filed as #628 with `needs-owner-decision` status.

## Follow-up candidates (not filed)

1. **A facilitator move that raises a group to pursuit 10 opens the emergency
   decision at once.** `moveShipToLocation` has no after-movement decision;
   since #626 movement can raise pursuit. Does not block #626.
2. **A confirmed fleet split re-bases each part's pursuit on its own distance.**
   The split forks the source score unchanged, so a part left behind keeps the
   leader's reduction (pre-existing). Does not block #626.
3. **The post-targeting summary names "no targets" for a C&C completion
   recorded as `undamaged`.** Same label class as #627. Does not block #627.
