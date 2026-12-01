# PC10.5 + PC10.6 srvfix2 review repair lane (srvfix3) evidence

Lane `srvfix3`, branch `lane/srvfix3-20261201`, cut from
`integration/pc10-5-6-20261201` at `7735e2026` (0.5.89 release metadata, not
edited here). The independent review of srvfix2 (`17b2f9c2b..eff4d759f`) found
no blocker. Its findings 1 to 7 are repaired here, in order. Each functional
repair has a test commit observed failing before its fix commit. New test
names end in "(srvfix3 finding N)".

The seams are those srvfix2 used, as the review points to them:
`contributeAncientStationReactor`, `addShipDamage`, the Wolf attack lifecycle
trigger (`advanceWolfAttackLifecycle`), `advanceTurn`, `attemptNebulaJump`,
`adjudicateFailedJump`, the candidate resolver (`resolveCandidateAction`) and
the client `candidateService` functions. There was no owner to confirm seams
with.

## Finding 1: settled-fleet debrief groups come from the fleet-group documents

**Problem.** `settledFleetTerminalPatch` read `shipFleetGroupIds` from the
session root. Production writes that map only to `gmDiscovery/current`. So
every ship without a Ring outcome fell into `fleet-1`. A split-fleet member of
another group got no candidate section, because the member projection filters
by `groupId`. The debrief snapshot is immutable, so this had to be right at the
first commit.

**Built.**
- `settledFleetTerminalPatch` takes the session's fleet-group documents. Each
  ship's group is the group whose `vesselIds` holds it. If none does, it falls
  back to the group its candidate outcome recorded, then to `fleet-1`.
- `fleetGroupsForSettledEnding` reads `sessions/{id}/fleetGroups` in the
  caller's transaction, before any write. It reads only when the fleet has
  settled in success, so an ordinary action or cycle advance reads nothing
  more.
- Where the groups come from:
  - The Wolf finalization site and both jump-damage paths already hold them.
  - `addShipDamage`, maintenance and the `advanceTurn` backstop read them.
  - `contributeAncientStationReactor` reads them too. Its injected
    `settledFleetEnding` now takes the transaction and is async, and its step
    is async.

**Commits.**
- `77100c28a` (test). RED: all four success tests put every ship in one
  `fleet-1` group.
- `78559767b` (fix).

**Existing tests changed (test commit only).**
- The four srvfix2 success tests seeded the root `shipFleetGroupIds`, which
  production never writes. They now split the fleet on the fleet-group
  documents and assert `candidate.groups[].groupId` with each group's ships:
  - `ancientStationReactorCallable.test.ts`: Ring success below 18.
  - `shipDamageCallable.test.ts`: Nebula success from damage.
  - `wolfAttackDeclarationCallable.test.ts`: the `advanceTurn` backstop.
  - `wolfBoardingCallable.test.ts`: Nebula success at Wolf finalization.
- The Reactor and damage Firestore doubles gained collection reads.

## Finding 2: a Nebula loss with no Nebula arrival names the real route

**Problem.** When a Nebula result settled the fleet in success, the Nebula
path always committed code O with only its own attempts. Scenario: fleet 2's
Icebreaker crossed the Ring, then fleet 1's AEGIS and Dione were lost in the
Nebula. The result was an O success, and the Ring crossing was left out.

**Built.** In `attemptNebulaJump`, when no ship holds a `reached-new-eden`
closure with `via: 'nebula'`, the ending goes through
`settledFleetTerminalPatch`. That names the route of the first arrival and
explains every group. A Nebula arrival keeps the existing O ending.

**Commits.**
- `e85ac876c` (test). RED: code O instead of N.
- `cf0116f73` (fix).

The test also checks fleet 2's member projection, which shows its own Ring
crossing.

## Finding 3: a damage ending is final over pursuit and the emergency window

**Problem.** In failed-jump adjudication, `damageTerminal` tested
`phase === 'failure'`. A settled success, frozen for debrief, then had a
pursuit-limit failure written over its phase and outcome. An emergency window
could also write `phase: 'active'` over it.

**Reproduced.** At base, the new test shows:
- The AEGIS is the last ship in play, at pursuit 10 with no emergency jump
  left.
- Adjudicated damage destroys it on arrival at the Level 5 Survivable Planet
  (chart A 6964), where pursuit does not fall.
- The session ended with `phase: 'failure'` and a `pursuit-limit` outcome
  beside a frozen success debrief.

**Built.**
- `damageTerminal` is now `damageConsequences.gameOutcome !== undefined`.
- The emergency FTL branch gets the same guard on:
  - its session window and phase spread;
  - the protected navigation window;
  - the GM projection window;
  - the reply.

**Commits.**
- `0083b8579` (test). RED: `pursuit-limit` failure and phase `failure`.
- `d9b3662ed` (fix).

**Limit.** The emergency-branch guard is defensive. Emergency damage draws only
from undamaged consoles (`ceil(n/2)` of `n`), so it cannot destroy a ship, and
no test can reach that guard through the callable.

## Finding 4: damage and maintenance ledgers use the post-damage population

**Problem.** `fleetEndingTerminalPatch` overlaid only `shipDamage`. Its survivor
ledger read the destroyed ship's population from before the same write.

**Built.**
- `fleetEndingTerminalPatch` takes the population the write leaves the ship
  with. Its view overlays both `shipDamage` and `shipSurvivors`. The callers
  pass:
  - jump damage: `nextPopulation`;
  - `addShipDamage`: `nextPopulation`;
  - maintenance: `result.population`.
- The overlay applies to the settled ending and to the all-destroyed total
  fleet loss alike. This matches the Wolf site.

**Commits.**
- `902a493fe` (test). RED: `fleetShipPopulation` was 92,500 instead of 92,000.
  The Storage hit had already moved the AEGIS from 2,500 to 2,000.
- `59a33a809` (fix).

No existing assertion changed. The existing total-fleet-loss damage test
destroys a ship with no casualty, so its 2,500 still holds.

This resolves the second item of candidate #613.

## Finding 5: the candidate path's dead Station Reactor branch is deleted

**Problem.** The candidate callable skips P sites, so the resolver's
`contribute-reactor` branch and the callable's `cannibalised` outcome never ran.
Had they run, activation's `??=` would have kept `cannibalised`. Since
srvfix2, `cannibalised` no longer counts as an arrival, so a powered Station
would have ended as a total fleet loss.

**Built.**
- The resolver now refuses `contribute-reactor` with "The Ancient Space Station
  takes Reactors on its own Reactor path."
- The `cannibalised` ship patch and the callable's `cannibalised` outcome are
  removed.
- The Station keeps `contributeAncientStationReactor`.

**Commits.**
- `088ed9c00` (test). RED: the resolver accepted the contribution.
- `7f7785818` (fix).

**Tests retired (test commit `088ed9c00`).** Two resolver tests in
`candidatePaths.test.ts` asserted the deleted branch:
- "refuses Reactor contributions until authoritative liberation, ignores
  destroyed ships and counts unique available capacity";
- "activates New Eden Station automatically at 18 capacity and preserves
  different ship choices".

They retire against these surviving tests, which are also named in a comment in
the test file. In `ancientStationReactorCallable.test.ts`, which owns the live
Reactor path:
- "commits a liberated Station Reactor contribution once and replays it after a
  lost acknowledgement";
- "refuses every ineligible or unentitled Reactor contribution without a
  write";
- "counts a damaged Reactor at its reduced printed capacity";
- "activates New Eden Station once when committed Reactor charge reaches the
  printed 18".

In `candidatePathsCallable.test.ts`:
- "offers no candidate-path Station view or Reactor contribution, even with a
  stored liberation marker".

This resolves the third item of candidate #613.

**Not removed.** Other P code is also unreachable, because the callable never
builds a P site. It stays in place:
- the P workspace fields and blockers in `candidateWorkspace`;
- the P steps in `candidateDebriefPath`;
- `'P'` in the client's `CandidateCode`.

## Finding 6: a GM's recoverable request is kept across a group change

**Problem.** `createCandidateAttempt` dropped any saved request it could not
recover in the chosen group. A GM can switch back to the saved request's group
and recover it there.

**Built.** For a GM, a saved request from the same GM slot (`instanceId`) now
refuses the new choice with the existing "Recover the original candidate
request…" message. A request from another slot is still dropped. A player's
request saved in another group is still dropped too. Only
`src/lib/candidateService.ts` changed. `sessionService.ts`, `App.tsx` and
`resumeSession`, which lane session2 owns, were not touched.

**Commits.**
- `334a253b5` (test). RED: the fleet 2 choice was created and the fleet 1
  request was dropped.
- `84096e0e5` (fix).

## Finding 7: the recovery test's title matches its assertions

The test once named "does not overwrite an interrupted original request after
the player changes fleet group" is now "refuses to send another request over
an interrupted original after a fleet-group change, keeping the original
recoverable in its group". Only the title changed. No threat-model anchor
names it.

**Commit.** `bbc071f69` (test only).

## Checks

| Command | Result |
| --- | --- |
| Focused files for each finding (Functions and unit) | Pass after each fix |
| `npx vitest run --project functions` (full) | See the lane report |
| `npx vitest run --project unit src/lib/candidateService.test.ts` and the five `CandidatePreparationPanel` files | Pass |
| `npm run lint`, `npm run build`, `npm run build --prefix functions`, `node scripts/check-bundle-size.mjs`, `npm run security:threat-model`, `git diff --check` | See the lane report |

**Not run.**
- Rules: `firestore.rules` did not change and no client write was added.
- The ticker browser gate: no app chrome, route, projection or style changed.
- Emulator or native gameplay: the callable-level tests are the proof.

## Assumptions (fail-closed)

1. **A ship's debrief group is its current fleet group.** A ship that no group
   document holds falls back to its candidate outcome's recorded group, then to
   `fleet-1`. The member projection filters by the member's current group, so
   this is the group that member reads.
2. **A Nebula ending with a Nebula arrival keeps code O**, even if a Ring
   crossing came earlier. The review scoped finding 2 to settlements with no
   Nebula arrival. srvfix's limit (the Nebula ending lists only Nebula
   attempts) still applies to that case.
3. **A GM slot's saved request blocks its new choice in any group**, as it did
   before follow-up review 5. Only one request is saved per session and
   account, so a new request would overwrite it.

## Follow-up candidates

- **Nebula O ending when a Ring crossing came first.** A fleet whose first
  arrival crossed the Ring, and which later settles with a Nebula arrival,
  still commits O with only its Nebula attempts. It does not block this work.
- **Remaining unreachable P candidate-path code.** This is the workspace view,
  the debrief path steps and the client `CandidateCode` `'P'`. Removing it
  needs client and UI work. It does not block this work.
