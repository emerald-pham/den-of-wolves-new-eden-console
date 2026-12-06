# PC10.5 lane `station3`: #599, #601, #600 and the V3 native Station proof

Lane branch `lane/station3-20261201`, built on `integration/pc10-5-6-20261201`
at `e6d85b596` (lane `station2` merged), with the integration tip merged again
at `930f21439`. Retained evidence from [station.md](station.md),
[station2.md](station2.md) and [debrief.md](debrief.md) is not rebuilt here.

Seams tested, chosen from the existing focused boundaries:

| Seam | Catches | Misses |
|---|---|---|
| Wolf lifecycle finalizer fixture (`wolfAttackRangeCallable.test.ts`) | A survivor's damage lost at restaging; a repeat that cannot destroy a damaged ship; a fighter choice refused after another source's automatic choice | Firestore wiring |
| `declareWolfAttack` callable fixture | A repeat that starts undamaged; a recorded damage that disagrees with the finalized roster | The range callables themselves |
| Rendered `EndgameDialog` (unit) and the compiled Continue check in Chromium (`npm run test:proof-endgame-continue`) | Candidate-letter route copy; Continue off screen at short landscape | The full App shell (covered by the native run) |
| Native emulator run (`scripts/test-pc10-5-station.emulator.mjs`) | The whole sequence with real Auth, Functions, Firestore and Chrome | Production deployment and App Check |

## #599 The fleet can liberate the Station by combat across repeated attacks

**Status: met.** Callable/finalizer and native (see the native proof below).

Rule check first (the `den-of-wolves-new-eden` skill, P — Ancient Space Station
and the Wolf attack reference): to free the Station, the fleet has to beat every
Wolf force nearby, because those forces go on attacking after each attack ends
until they are destroyed; the facilitator note adds that Wolves left standing
attack again at once, until none remain. The Battlestation card has 6
damage capacity and cannot be damaged at Short range. The rules never say
that a surviving ship's damage resets, and the stated end condition (until
they are all destroyed) is unreachable for an AEGIS-only fleet if it did. So
the rules do not reset damage and the ticket is not stopped.

Assumption (recorded, not an owner question): the same surviving Wolf ships
attack again, so each keeps the damage it took. This applies only to the
Station's same-cycle repeats. Ordinary attacks, including a Battlestation or
Fighter Wing that "returns in the next Wolf Attack" in a later cycle, still
start undamaged (unchanged behaviour; the card text is silent there too).

- `16281c319`: tests, RED. The finalized repeat plan recorded no damage for a
  Battlestation that survived with 4 of 6; the repeat declaration was refused
  for the damage record; a repeat whose Battlestation carried 4 damage could
  not be finalized after 2 more (the lifecycle stayed `declared`).
- `283c718f1`: fix.
  - The finalizer's repeat plan (`pStationRepeatPlanForFinalization`) records
    `carriedDamage`, each survivor's damage from the finalized roster, in
    survivor order, when any survivor is damaged. It is in the attack state
    and the immutable finalization audit.
  - `declareWolfAttack` checks the plan's damage against the finalized roster
    (`resolvedWolfAttackForCarryover` now also returns `survivingShipDamage`),
    refuses a mismatch, and stores `pStationCarriedDamage` on the repeat (also
    compared between preflight and transaction). A plan finalized before this
    change reads as no damage.
  - Every place that builds an attack's starting roster (range state, Fighter
    Ace view, boarding projection, boarding protocol, the pre-range replay and
    `finalizeWolfAttack`) starts from that carried damage through
    `wolfCombatRoster(targeting, carriedDamage)`, validated by
    `wolfCarriedDamageForTargeting` (one entry per ship, each below its
    capacity). Ordinary attacks carry none and are unchanged.
  - The carried damage is private Wolf combat state: the audience projection
    does not carry it (asserted).

Commands: `npx vitest run --project functions` (whole project): 305 files,
5781 tests passed before the integration merge; the three Wolf declaration and
range suites again after it (294 passed). Functions `tsc --noEmit` clean.

## #601 The automatic P.D.F. choice does not make players' attack choices stale

**Status: met** for the fighter launch choices, which are the only player
choices that can race it.

The lifecycle records the launch choice of every source that cannot act (no
current role holder, or an ineligible bay, as with an uncharged P.D.F. wing)
automatically, in one write that advances the attack revision. It runs only
after Command and Control is used, passed or unavailable, so a C&C choice
cannot race it; the fighter, P.D.F. Escort Wing and Maliades launch and pass
choices can.

- `a311d7d0e`: tests, RED. A Wing Commander who read Alpha at revision 4, then
  saw the server decide the uncharged Bravo automatically (revision 5), had the
  Alpha launch refused as stale.
- `31dcf8815`: fix. `wolfLaunchRevisionAcrossAutomaticChoices` checks a launch
  or pass against the revision it was composed at when every revision since
  is the server's automatic choice for a different source of the same attack.
  Used by `launchAegisFighterWing`, `launchPdfEscortWing`,
  `launchDioneMaliades` and `passWolfFighterLaunchChoice`. The commit still
  writes the next revision above the current one.
- Still refused, with "stale ... Refresh the current Wolf attack": a choice for
  the source the server itself decided, and any revision a player committed.
  The exact retry is still a replay of the one launch (asserted); foreign and
  changed-payload denials go through the unchanged command receipt.

## #600 The ending debrief names its destination and fits short landscape

**Status: met.**

- `5b395f93f`: tests, RED. The compiled Continue check now loads the dialog's
  own stylesheet (the harness had left it out) and renders a frozen Station
  debrief at 360×740, 1440×900, 740×360 and 844×390. At 740×360 Continue was
  off screen when the debrief opened (the dialog and the debrief were nested
  scrollers). The route section still read "CANDIDATE // P". Changed
  expectation, recorded: E1.1's route region `Candidate N route` becomes
  `Ancient Jump Ring route`; a new unit case names the Deep Nebula route.
- `e1b28e5c8`: fix. The route section is named for its destination: "New Eden
  Station route", "Ancient Jump Ring route", "Deep Nebula route", with the
  overline "ROUTE // NEW EDEN STATION" and so on. Continue sticks to the
  bottom of the dialog's scroll area on an opaque panel (two panel bands, no
  offset shadow, per the stylesheet contract) whenever the dialog shows a
  debrief, and below 42rem of height the dialog is the only scroller. Other
  focus dialogs are unchanged.

Commands: `npm run test:proof-endgame-continue` (2 passed),
`npx vitest run --project unit src/components/EndgameDialog*.test.tsx
src/styles` (87 passed), `npm run test:font-consistency` (63 passed),
`npm run test:copy-consistency` (passed).

Rendered inspection (compiled dialog, application stylesheet, Chromium,
reduced motion): at 740×360 and 844×390 Continue is on screen when the
debrief opens, while the route scrolls beneath it, and at the end; at 360×740
and 1440×900 the layout is as before with Continue pinned below the route.
Keyboard: Tab from the heading reaches Continue within four stops and Enter
dismisses. Screenshots outside the repository:
`…/scratchpad/station3-600/`. The return route after Continue is the retained
PT2C.4 check (first test in the same file).

## V3 #118 Station arrival-to-debrief proof, and the harness `callable()`

**Status: met.** One native run, r1, passed on the first attempt with no
prepared step: arrival, six Station attacks, liberation by combat, 19 of 18
Reactor capacity, activation, the private ending, and the closed debrief read
by a member and the GM.

**Script:** `scripts/test-pc10-5-station.emulator.mjs` (`ea8640c6d`), on the
station2 runner. Changes: up to 16 attacks; no prepared liberation (the run
fails if any Wolf survives); each repeat must start from the damage its
parent recorded (#599); stale refreshes recorded (#601); Continue must be
on screen at four sizes and the route must name New Eden Station (#600); the
lost-acknowledgement replay goes through the reloaded page's own SDK again.

| Binding | Value |
|---|---|
| Run | r1, 2026-12-01 15:34:27Z to 15:46:08Z, result `passed`, wrapper exit 0. Run count on this lane: 1 |
| Source | `ea8640c6d`, worktree clean; Functions built from it at launch |
| Emulator row | 8 (Auth 9179, Functions 5081, Firestore 8160, Vite 5181), fresh `emulators:exec --only auth,functions,firestore`, project `demo-dow-pc10-3-reconnect`; every row port free afterwards |
| Browsers | installed Chrome 158.0.8127.88, headless, two contexts at 390×844 with reduced motion |
| Accounts | 12 Auth accounts: the facilitator and the printed 11-player roles (no Dione). Real browser members: Shepherd Scientist and Admiral, joined through the ordinary landing page. HTTP actors (own tokens): GM, Executive Officer, Wing Commander, Icebreaker, Quellon and Refinery 124 Engineers |
| Calls | 176 recorded callable calls; no browser page errors; no heartbeat failures |
| Evidence | outside the repository: `…/scratchpad/station3-run-r1/evidence.json`, 9 screenshots, log `…/scratchpad/station3-run-r1.log` |

Disclosed shortcuts (unchanged from r6): the local GM access grant; browser
setup seat claim and console open over HTTP with the browser's own token;
ship consoles opened by deep link; the lost acknowledgement is a network
fault injected after the server replied. Between attacks the facilitator used
the ordinary `repairAllShipDamage` and `extendAirspaceWindow` controls. The
Wing Commander passed both fighter launches every attack; the Executive
Officer fired every AEGIS weapon and assigned each server-locked hit to the
first live legal contacts. No prepared scene: `preparedScene: false`.

Combat (force: Battlestation and four Strikecarriers, 26 damage capacity).
Damage carried in and out is per surviving ship, in roster order:

| Attack | Revisions | Started with | Survivors | Carried out |
|---|---|---|---|---|
| 1 | 1–13 | none | Battlestation, 4 Strikecarriers | 3, 1, 1, 0, 0 |
| 2 | 14–26 | 3, 1, 1, 0, 0 | 4 Strikecarriers | 3, 2, 0, 0 |
| 3 | 27–39 | 3, 2, 0, 0 | 2 Strikecarriers | none (both undamaged) |
| 4 | 40–52 | 0, 0 | 2 Strikecarriers | 4, 1 |
| 5 | 53–65 | 4, 1 | 1 Strikecarrier | 3 |
| 6 | 66–78 | 3 | none | — |

Attack 6 destroyed the last Strikecarrier; its finalizer wrote the liberation
(bound to attack 6) and cleared the arrival source. The Battlestation, which
the AEGIS can damage by at most 4 in one attack, fell in attack 2 after
carrying 3 from attack 1. No fighter choice needed a stale refresh in any
attack (`issue601NoStaleRefresh: true`; the r1 attempt on station2 had failed
on exactly that race).

The remaining steps match station2 r6 (see [station2.md](station2.md)), now
after a native liberation: the cannibalised Icebreaker could not move (#578);
the Shepherd's lost acknowledgement, cold reload ("Station charge 7 of 18", no
button) and exact replay, now through the reloaded page's own SDK, returned
the original result as `replayed` with no second charge; the stale and foreign
contributions were refused without a write; Quellon and Refinery committed;
the Admiral's browser activated at 19 of 18. The ending dialog kept Continue
on screen at 390×844, 1440×900, 740×360 and 844×390 and named the "New Eden
Station route". The Admiral's reload and exact activation replay returned
`replayed` with the ending unchanged; the Shepherd read the private ending,
pressed Continue by keyboard and reached `#/ships/shepherd/roles`; the GM
closed the session and both the GM and the Shepherd read the closed debrief
with the seven-step Station route (no group id for the member).

### Harness `callable()` (tooling)

Root cause of station2's r4 "undecodable `internal`": the station script
removed its lost-acknowledgement fault route with `page.unroute` and a new
arrow function. Playwright removes a route only for the same matcher object,
so the route stayed and dropped the reloaded page's replay reply too (the
server had replayed it). The SDK reports a request the browser never
completed as a bare `internal`. Reproduced in Chromium with a throwaway probe
(not committed): after unrouting with a new predicate the next fetch failed
with `net::ERR_CONNECTION_RESET`.

`ea8640c6d`: the script keeps the matcher and unroutes with it, and the
replay is back on the page's own SDK (r1 above proves it). The harness
`callable()` now watches the page's failed requests for that callable during
the call and reports them as code `network` ("the server may have committed
it") with the SDK's code kept beside it, instead of a bare `internal`.
Test-first gap: this tooling change has no separate failing test; its
evidence is station2's r4 log, the probe, and r1 passing through the fixed
path. `test-pc10-3-attack-reconnect.emulator.mjs` also uses `callable()`
and was not rerun.

### Ticket coverage by the native run

| Ticket | Covered by | Limit |
|---|---|---|
| #599 | six attacks, carried damage checked at every repeat, liberation by combat | AEGIS-only cohort; fighter launches passed |
| #601 | no stale refresh in six attacks | Fixture proves the race itself; the native run did not force the timing |
| #600 | Continue in view at four sizes; route named | Admiral's dialog in the debrief phase |
| V3 #118 | arrival to closed debrief for a member and the GM, no prepared step | Emulator, not production or App Check |
| A2.1–A2.3, Y3.1–Y3.3, PT2C.1–PT2C.4, #578 | as r6, now after a native liberation | as r6 |

## Assumptions

- #599: surviving Station Wolves keep their damage between same-cycle repeats;
  ordinary attacks start undamaged. Source as above.
- #601: only the server's automatic launch choices for a different source are
  ignored by the staleness check; anything else still refuses.
- #600: the Ancient Jump Ring and Deep Nebula names are the ones the console
  already uses for those candidates.
