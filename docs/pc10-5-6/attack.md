# PC10.5 + PC10.6 lane `attack`: a Wolf attack never stalls at boarding or targeting

Lane branch `lane/attack-20261201`; worktree `../dow-worktrees/lane-attack`;
emulator row 2. Ticket #596, found by the session lane's L2.2 real-attack proof
([session.md](session.md#l22-244)) and by the terminal lane's total-loss fixture
([terminal.md](terminal.md#f11-119), "Setup diagnosis").

Every functional change has its failing test committed before the code, in a
separate commit. Red was observed for each test before its fix.

## #596

### What was built

**Boarding.** A Wolf attack that destroys a ship carrying a craft nobody holds
now finalizes. The ordinary case is the SNN Press shuttle: it always starts at
Dione in a 12+ player roster, but the Press Officer is optional, so in an
18-player game nobody holds it and it has no custody entry. Destroying Dione
then made the boarding finalization trigger throw "The authoritative shuttle
custody state cannot preserve craft during destruction." on every retry, and
the attack never left boarding.

At Wolf attack finalization, a craft docked at a newly destroyed ship with no
custody, or whose holder is no longer on the roster, is now parked on the
nearest ship of the destroyed ship's fleet group that survives the attack. It
uses the existing Wolf-attack parking distance rule and canonical tie order
(`nearestWolfAttackHost`) and the craft's legal hosts. No custody is created,
nobody gains the craft, and it is not added to `retainedShuttles`. The visit
log records `departed` from the wreck and `docked` at the new host, and the
finalization audit (`audit/wolf-finalized-N`) records
`unheldCraftAtDestroyedHosts: { parked, stranded }`. Held craft keep the
existing behaviour: they leave in their holders' retained custody.

- `functions/src/wolfAttackParking.ts`: `parkUnheldShuttleFromDestroyedHost`.
- `functions/src/index.ts`: `retainedShuttleTransitionForDestruction` takes an
  optional `unheldParking` input; only `reconcileWolfAttackBoarding` passes it,
  with the destroyed ship's fleet-group ships that are not destroyed after this
  attack's damage.

**Targeting.** The automatic targeting step waits for each registered fighter
launch source. When Dione had not run maintenance this cycle, the Maliades
launch view threw "The current Dione maintenance authority is missing or
malformed.", the continuation swallowed it, and the attack sat at targeting
with no message. A Dione maintenance record that is absent, from an earlier
cycle, or begun this cycle with no charges and no reactor result now means the
10♦ Fighter Bay was not charged this cycle: the view reports `uncharged`, the
server records the Maliades launch as `unavailable` (reason `uncharged`), and
targeting proceeds to Long Range. This matches the Refinery 124 PDF Escort Wing,
which already treated a non-current cycle as uncharged, and AEGIS Command and
Control. A record that is genuinely malformed (bad charge ledger, a future
cycle, or charges held before this cycle's reactor step) still fails closed.

**Driver.** `scripts/wolf-attack-driver.mjs` feeds the Gorgoneion rations
whose levels add up to at least 4 (ration bonus +12 or more; the first of
2+2, 1+3 or 3+1 that AEGIS can fund; full 3+3 rations cost more than AEGIS holds
at that point). Every 2d6 unrest total is then at least 14, its unrest rises
from its starting 0 by at most 1, and the riot roll (1d6 under unrest) can never
skip charging, so the Force Field Projector is always charged. The session
lane's setup flake (a random riot after population loss) is gone. Test tooling
only, so no product test-first pair.

### Commits

- `9fc698231` test, first red attempt. Its Dione damage was an invalid range
  receipt, so finalization was held by the existing resolution blocker, not by
  the defect. Kept, not rewritten.
- `f044700ec` test repair: Dione is reached through a legitimate targeting roll
  (the first Wolf Fighter Wing rolls 2). Red: the trigger throws "The
  authoritative shuttle custody state cannot preserve craft during destruction."
- `ef27c4a19` test: targeting with Dione maintenance never run, last run in an
  earlier cycle, and begun this cycle before the reactor. Red: all three stay
  at targeting. A current uncharged cycle was run as a positive control and
  already advanced on the base.
- `1c6d6dea5` code: unheld craft parking at boarding finalization.
- `7bb0ba83f` code: the Maliades view treats missing maintenance as uncharged.
- `fc6b9931b` driver rations and the new emulator proof
  `scripts/test-pc10-5-attack-unheld-craft.emulator.mjs`.
- `ec560e6c8`, `6a5845abf` attack-reconnect proof: header updated; it now waits
  for the returning EO's locked hit-slot legends before comparing them (see
  limits).
- `a26dea033` lint repair in the targeting test (no behaviour change).

### Focused checks

- `npx vitest run --project functions functions/src/wolfBoardingCallable.test.ts`:
  72 passed, including the #596 boarding test (Dione destroyed, attack
  resolved, Press shuttle docked at AEGIS with no custody and no retained entry,
  visit log `docked dione`, `departed dione`, `docked aegis`).
- `npx vitest run --project functions functions/src/wolfCommandAndControlCallable.test.ts
  functions/src/wolfAttackDeclarationCallable.test.ts`: passed, including the
  three #596 targeting cases (Maliades recorded `unavailable` with reason
  `uncharged`, attack at Long Range). The existing "prior-cycle retained charge"
  launch refusal is unchanged.
- Full Functions project after merging the integration tip `e6d85b596`:
  305 files, 5779 tests passed. Again after merging `2107b2cdf` (one test-file
  conflict with the #603 boarding test, both kept): 305 files, 5856 passed.
- Final: `npm run lint` 0 errors; `npm run build` and
  `npm run build --prefix functions` passed; `git diff --check` clean;
  `src/repositoryGuidance.test.ts` 44 passed.

### Emulator proof

Row 2, compiled production callables, native Firestore emulator.

- `scripts/test-pc10-5-attack-unheld-craft.emulator.mjs` (new). An ordinary
  18-player session with no Press Officer; the facilitator draws Dione's eight
  damage cards with `addShipDamage` before the attack; then the full driver
  attack.
  - Base Functions (the integration tip's `index.ts` and
    `wolfAttackParking.ts`, with this lane's driver): **red**. The emulator log
    shows "The authoritative shuttle custody state cannot preserve craft during
    destruction." from `retainedShuttleTransitionForDestruction`, and the driver
    stops with "Boarding made no progress" (attack `declared` at `boarding`).
  - Fixed head: **green** on the first attempt. Dione and Shepherd were
    destroyed, the attack resolved, the Press shuttle was docked at AEGIS with no
    custody, and the audit recorded
    `parked: [{ snn-press-shuttle, dione -> aegis }]`.
  - Merged head (`a050e331f`): **green** on the first attempt. Dione,
    Icebreaker and Shepherd were destroyed; the Press shuttle parked on AEGIS
    without custody.
- 10-run counts (each a full proof run, sequential, on the fixed head):
  - `test-pc10-3-attack-reconnect.emulator.mjs`, series 1: 8 pass, 2 fail.
    Series 2 (after the legend wait): 9 pass, 1 fail. **No stall in any of the
    20 runs**: no custody refusal, no "Boarding made no progress", no
    "Automatic attack did not reach". All three failures are the same L2.2
    story 42 assertion: after the EO's reconnect the range panel shows "Dice are
    already locked by the server." but no hit-slot legends (`[]` instead of
    `['Missile launchers // 1 hits']`). Series 2 waited 30 s for them, so it is
    not a render race. It is a reconnect projection defect, not an attack stall
    (follow-up).
  - `test-pc10-3-station-loss.emulator.mjs`: 7 pass, 3 fail. This proof runs
    in the casting window and has no Wolf attack, so it cannot stall at boarding
    or targeting. Run 1 passed all three subtests, then hung for 13 minutes in
    teardown (`db.recursiveDelete` of the session); I stopped it, and its orphan
    Vite on port 5175 made run 2 fail to claim the row. Run 7 failed the T2.1
    heartbeat-first case: the queued command was not replayed (requests 0).
- The targeting stall has no separate emulator run: the driver always runs
  Dione maintenance. Its proof is the trigger-level test above.

Limits: authentication and the GM grant are local fixtures; dice are not seeded
(Dione was hit on the first attempt each time, but an unhit attempt is retried
on a fresh session); no browser was used in the unheld-craft proof.

### Assumptions

- **PC10.5-596-A1 (unheld craft at a destroyed host).** The rules let the crew
  flee and keep their shuttles; they are silent on a shuttle nobody holds. The
  chosen reading: nobody gains it (no custody), it does not vanish (every
  manifest reader, the client projection and later attacks expect each enabled
  shuttle to be docked, in transit or retained), and it is not left docked at a
  wreck. It parks on the nearest living ship of the same fleet group with the
  Wolf-attack parking rule. If the group has no living legal ship, it stays
  docked at the wreck and is listed as `stranded` in the audit; that only
  happens when the whole group is destroyed.
- **PC10.5-596-A2 (missing maintenance).** No current-cycle maintenance past the
  reactor means no console was charged this cycle, so the Maliades cannot
  launch. This follows the printed "launched ... while charged" rule and the
  existing Refinery and AEGIS handling.

### Unresolved acceptance and limits

- Criteria 1 and 2 (boarding completes with a recorded reading; missing
  maintenance no longer silently stops targeting): met at the trigger seam and,
  for boarding, natively.
- Criterion 3 (both proofs pass with no stall in 10 consecutive runs): **no
  stall in any run**, but neither proof reached 10 consecutive clean passes,
  for the unrelated defects above.
- Only the Wolf attack finalization parks unheld craft. The facilitator's
  `addShipDamage`, maintenance riot destruction and jump damage still refuse to
  destroy a ship carrying an unheld craft. That is a visible callable refusal,
  not a stall, but the facilitator cannot destroy Dione in an 18-player game
  without a Press Officer (follow-up).
- A craft whose printed owner left while another rostered player holds it still
  refuses destruction (the existing owner-integrity check).
- A malformed (not missing) launch-host maintenance record still holds
  targeting without telling the facilitator: the continuation swallows the
  error, and no console reads `resolutionBlocker`.
- No facilitator message was added: boarding now completes, and the parking
  is recorded in the finalization audit.
