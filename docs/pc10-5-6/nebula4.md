# PC10.6 Nebula follow-up lane (nebula4) evidence

Lane `nebula4`, branch `lane/nebula4-20261201`, built on
`integration/pc10-5-6-20261201` at `3f0b80460`. The integration tip had not moved
when the lane merged it again before reporting. Ticket #594. The changes are
server-side only and need no player copy.

## #594 No pending consent, delivery or attack changes a ship after it reaches New Eden

- Rules: the rules skill (Wolf attack sequence, Commissar Purge, New Eden
  candidates) is silent on a ship that leaves play during a Wolf attack. It
  says only that surviving Wolves damage their targets after Boarding and then
  jump away. The Purge needs the captain's agreement and runs once per ship per
  turn. The fail-closed readings are recorded as assumptions 1 and 2.
- Built, all on the shared closure guard (`requireShipInPlay` /
  `shipActionClosureRefusal`). Each refusal names the reason ("This ship has
  reached New Eden. …") and writes nothing.
  - **Commissar.** `consentCommissarPurge` and `applyCommissarPurge` refuse a
    ship that is out of play. Ring passage does not change the vessel revision,
    so before this change a consent given before a Ring arrival still matched,
    and the purge removed survivors and unrest from the arrived ship.
  - **Mission deliveries.** The away-mission `dropOff` reward delivery
    (`prepareRewardDelivery`) refuses an out-of-play ship. This covers the Boa
    reclamation routing, which uses the same drop-off. The mission stays
    resolved, and the leader can drop off at another legal ship.
  - **Crisis deliveries.** A Disease Outbreak that names an out-of-play ship
    is refused when it is drafted and when it is delivered (`transitionCrisis`).
  - **Reclamation deliveries.** `scavengeDestroyedShipStores` refuses to send
    reclaimed stores to an out-of-play ship.
  - **Attack.** The rule is that a Wolf attack keeps the target ring it was
    declared with, and no ship can leave play while an attack is unresolved.
    - The Deep Nebula long jump is already held by its `holds` admission row
      and by the closed airspace.
    - Ring passage is already refused while an attack is unresolved, because
      Coordination is closed.
    - New in this lane: `configuredWolfTargetRingForAttack` reads the ring from
      the attack's stored receipt (`declaredWolfAttackRing`). It keeps a ship
      that appears in that receipt and closed in the attack's cycle or later
      (`shipClosedSinceCycle`). Every later step that checks the ring then reads
      the same declared ring: Fighter Ace, Force Field, boarding, the range
      steps and the Commander reroll authority.
    - A ship that reaches New Eden after the attack resolved, in the same
      cycle, no longer makes that attack's receipts stale. It is still left out
      of every later declaration. A malformed closure never keeps a ship in the
      ring.
- Commits:
  - `581c57a36`: tests RED.
  - `a88815ece`: repair of this lane's own outbreak test. Its first version
    redrafted a draft, which is not a legal lifecycle transition.
  - `4589949d3`: implementation.
  - `2d85a576b`: removes a trailing blank line from a test file.
- RED observed. Each test runs for both the Ring and the Nebula closure unless
  noted.
  - A purge on a consent given before arrival committed and wrote a Press
    report.
  - A new captain consent on an arrived ship committed (Ring only).
  - A drop-off delivered the mission rewards to the arrived AEGIS.
  - An outbreak naming the arrived AEGIS was drafted. An outbreak drafted
    before arrival was delivered after it.
  - Reclaimed stores were credited to the arrived Dione.
  - A resolved attack's `getPdfFighterAceCombatView` failed with "The current
    Fighter Ace target ring is stale." once the Shepherd reached New Eden later
    in that cycle.
- Characterisation tests (they passed before the change and pin the attack
  rule): a Ring passage and a Deep Nebula long jump during a declared attack
  are both refused. Neither writes a closure, and the Nebula jump rolls no die
  and spends no fuel.
- Ships still in play are unaffected. Each RED file has an in-play control:
  - A drop-off to a ship in play delivers its rewards.
  - An outbreak naming only the Icebreaker is delivered.
  - The existing purge, scavenge and attack tests pass unchanged.
  - The Fighter Ace view reads the same before and after the arrival.
- Facilitator corrections keep their behaviour: GM counter adjustments, crew
  grants and alert dismissals are untouched.
- Checks:
  - `npx vitest run --project functions` (whole project): 305 files, 5,762
    pass. This includes the 7 changed test files.
  - These also pass: `npm run typecheck:functions-tests`,
    `npm run build --prefix functions`, `npm run build`,
    `node scripts/check-bundle-size.mjs` and `npm run security:threat-model`.
  - `npm run lint`: 0 errors, with 23 existing warnings.
  - `git diff --check` passes.
- Not run:
  - The rules suite and the ticker browser gate: `firestore.rules`, the client
    and app chrome are unchanged.
  - The full client unit suite: no client file changed.
- Limits:
  - No emulator, authenticated or deployed proof.
  - The resolved-attack proof uses the existing Fighter Ace fixture, with the
    attack state marked resolved, rather than a full attack run.

## Assumptions (fail-closed)

1. A Wolf attack's target ring is the one it was declared with. No ship leaves
   play while the attack is unresolved. A ship that reaches New Eden after the
   attack resolved stays in that attack's record, but the attack can no longer
   change it: the attack is over and movement has reopened. The ship is out of
   every later attack.
2. A pending delivery or consent addressed to an arrived ship is refused with
   the closure's reason, not withdrawn:
   - The stored consent stays in the Commissar state but can never be applied.
   - The mission stays resolved for a drop-off at another ship.
   - The outbreak draft stays a draft until the facilitator names ships still
     in play.
3. Scavenging stores and delivering a Disease Outbreak are game effects
   carried out by the facilitator, not corrections, so they follow the
   closure. Direct facilitator counter adjustments still do not, as in nebula2
   and nebula3.
