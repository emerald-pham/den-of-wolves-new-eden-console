# PC10.6 Nebula follow-up lane (nebula6) evidence

Lane `nebula6`, branch `lane/nebula6-20261201`. It was built on
`integration/pc10-5-6-20261201` at `ccdcd6c26`. It merged the tip again at
`e6d85b596` (station2) and at `1ed68da12` (ring3) before reporting.

The lane covers ticket #598 and two scope additions from the orchestrator.
Each has its own heading below.

## #598 Shuttles and resolved missions never get stuck on a ship that reached New Eden

### Rules readings

The `den-of-wolves-new-eden` rules skill was used. Sources: core rules (away
missions, shuttles), the facilitation reference (away missions, Wolf attacks)
and the New Eden candidates.

- **Docking.** The rules say nothing about a shuttle docking at a ship that has
  left through the Ring or the Nebula. The fail-closed reading (assumption 1)
  is that no shuttle docks at, sets out for or is handed to a ship whose fleet
  actions are closed.
- **Mission drop-off.** The rules say rewards go to the Mission Leader. If the
  leader's shuttle cannot carry them, the leader drops them at a single ship of
  their choice. They do not cover a leader with no reachable ship left. The
  reading here (assumption 2) is that the facilitator finishes the mission at a
  ship still in play. That matches the facilitator's role as adjudicator.

### Built: shuttle routes

Every refusal below uses the shared closure guard (`requireShipInPlay` or
`shipActionClosureRefusal`). It names the reason, for example "This ship has
reached New Eden. Its fleet actions are closed while the rest of the fleet
plays on.", and writes nothing.

- **`transferShuttleControlCommand`.** A handoff or reclaim that would dock the
  shuttle at a closed ship is refused. The check runs after the quarantine
  limit, so the #595 quarantine characterisation test still reads the
  quarantine refusal. A shuttle already docked at a closed ship can still be
  handed to a holder on a ship in play. That is its way out.
- **`requestShuttleDeparture`.** A closed destination is refused.
- **`beginShuttleTransit`.** A requested destination that closed after the
  request is refused. The request stays pending and the shuttle stays docked.
- **`retargetShuttleTransit`.** A closed new destination is refused.
- **`completeShuttleArrival`.** A destination that closed during the transit
  takes no docking. The shuttle stays in transit for the holder to retarget.
- Admission notes (`functions/src/actionAdmission.ts`) record each refusal.

### Built: resolved missions

- **Server.** A new lifecycle command, `facilitatorDropOff`, runs inside
  `commitAwayMissionLifecycleCommand`. It is facilitator-only and needs an
  active GM instance, like `resolve`.
  - It is allowed only when every ship the leader could choose at resolution is
    out of play. That is the frozen `legalDropOffShipIds`, which must not be
    empty.
  - The facilitator may then choose any active ship that is in play and not
    destroyed.
  - It completes the mission with custody `dropped-off` at that ship, through
    the same `prepareRewardDelivery`. It writes the same mission event (command
    type `facilitatorDropOff`) and receipt, which record the facilitator as the
    actor.
  - Otherwise the facilitator has no choice and the command is refused. The
    leader's own drop-off route is unchanged.
- **Facilitator console** (`GmAwayMissionLifecycleWorkspace`,
  `AwayMissionLifecyclePanel`).
  - The console reads the leader's choices from the leader's pointer. When
    every choice is closed, it shows "No ship the Mission Leader can reach is
    still in play // Choose a ship in play for the rewards."
  - Below that line are a "Ship in play for the rewards" list and a "Deliver
    mission rewards to selected ship" button.
- **Leader** (`AwayMissionLifecycleWorkspace`). Under the #595 lines, the
  leader also sees "No ship you can reach is still in play // A facilitator
  delivers these rewards to a ship in play."
- **Client service.** `facilitatorDropOff(shipId)` sends through the
  facilitator instance, the same way as the other GM commands.

### Commits

- `dd3d371f8`: shuttle tests (RED).
- `44c15ed40`: repairs this lane's own new retarget control test. It first
  steered back to the origin, which is never a legal course. The refusal
  assertion was unchanged.
- `6d26e4967`: shuttle implementation.
- `d8454306c`: mission callable tests (RED).
- `b186d0115`: server implementation and admission notes.
- `70e5d0cda`: client tests (RED).
- `cb2c3f1a0`: client implementation.

### RED observed

- **Shuttles.** Each case below ran for the Ring and the Nebula.
  - A handoff to the crew of an arrived Icebreaker committed.
  - A reclaim to an owner whose AEGIS had arrived committed.
  - A departure toward an arrived ship was requested.
  - Transit toward a destination that arrived after the request began.
  - A retarget to an arrived Dione went in transit.
  - An arrival docked at an arrived Icebreaker.
- **Missions.** The four new callable tests (eight runs) were rejected with
  "Invalid away-mission lifecycle command", because the command did not exist.
- **Client.**
  - The facilitator saw no delivery list.
  - The leader saw no line explaining who delivers.
  - `facilitatorDropOff` was not a function.

### Controls

- A shuttle docked at an arrived AEGIS can still be handed to a holder on the
  Icebreaker. This passed before the change.
- A departure toward a ship in play, and a retarget to a ship in play, still
  commit.
- The facilitator's delivery is refused in three cases:
  - while the leader still has a drop-off ship in play
  - toward an arrived ship
  - from the leader, who has no facilitator instance (permission-denied)
- With no closure, the console offers no facilitator delivery.
- The #594 and #595 drop-off tests, and the quarantine test, pass unchanged.

## Pursuit emergency jump list leaves out closed ships (scope addition)

The orchestrator added this item from the same family.

- `pursuitEmergencyEligibleVessels` already left out mutinied and destroyed
  ships. It now also leaves out any ship with a closure: reached New Eden, lost
  in the Nebula, or Reactor given to the Station. A malformed record also
  counts as closed.
- Commits: `afbd29640` (RED), `da09eab2c` (implementation).
- **RED.** In each of the four closure cases, a closed AEGIS beside a Shepherd
  that had used its emergency jump opened an "awaiting-gm-decision" window
  that offered the closed ship. The ship could not take the jump.
- **Fixed.** With no eligible ship, the game ends in pursuit failure, as it
  already did when every ship had used its emergency jump.
- **Control.** A closed AEGIS beside a Shepherd that is in play and has not
  jumped still opens the decision.

## Wolf-attack and airspace-closure parking skip closed ships (scope addition)

ring3 found this item. The parking code is the code ring3 changed in #591.

- `resolveWolfAttackShuttleParking` takes `closedHostShipIds`. A closed ship is
  never chosen as a parking host. A shuttle already docked at a closed ship is
  left where it is, because its own host is still a candidate for it alone.
- `resolveAirspaceClosureShuttleParking` passes the list through.
- Both callers derive the list from `shipActionClosures` with `shipOutOfPlay`,
  so a malformed record counts as closed:
  - `requireWolfAttackParking` in `index.ts` (Wolf-attack declaration)
  - `parkAtOrdinaryAirspaceDeadline` (airspace-closure task)
- Commits: `fed41cfa0` (RED), `17f47f4ed` (implementation).
- **RED.** In both cases below, the Ring and the Nebula runs failed:
  - A Wolf-attack declaration parked the in-flight Starlight at the arrived
    AEGIS. The nearest-host tie was AEGIS or Dione.
  - The airspace-closure task parked the in-flight Starlight at its arrived
    destination, the Icebreaker.
- **Fixed.**
  - The Wolf-attack declaration parks the Starlight at the Dione, with
    `tiedHostIds: ['dione']`.
  - The airspace-closure task parks it at the nearest ship in play.
  - Shuttles already docked at the arrived ship stay there.
- **Unchanged.** The ring3 #591 tests and every existing parking test pass.

## Checks, run after the final merge (`1ed68da12`)

| Command | Result |
| --- | --- |
| `npx vitest run --project functions` | 305 files, 5,806 pass |
| Focused unit suite: the two away-mission workspaces (+ errors), `AwayMissionLifecyclePanel`, `awayMissionLifecycleService` | 6 files, 54 pass |
| `npm run lint` | 0 errors, the existing 23 warnings |
| `npm run build` | Pass |
| `npm run build --prefix functions` | Pass |
| `npm run typecheck:functions-tests` | Pass |
| `node scripts/check-bundle-size.mjs` | Pass |
| `npm run test:copy-consistency` | Pass |
| `npm run security:threat-model` | Pass |
| `git diff --check` | Pass |

Not run:

- The rules suite: `firestore.rules` is unchanged.
- The ticker browser gate: app chrome, joined routes, session projection and
  global styles are unchanged. The UI changes stay inside the lazily loaded
  away-mission panels.

## Rendered inspection

- Claude in Chrome was not used. As in nebula5, the inspection used Chromium
  through the repository's Playwright. A throwaway Vite harness page mounted
  the real `GmAwayMissionLifecycleWorkspace`, and the harness has been removed.
- The facilitator's mission had one drop-off ship, AEGIS, and it had arrived.
- Sizes: 320x844, 1440x900 and 844x390, each at default text and with a 32 px
  root (200% text), in reduced motion.
- Results:
  - No horizontal overflow in any of the 6 renders.
  - The list offers ICEBREAKER, SHEPHERD and REFINERY-124. AEGIS is not offered.
  - The button is at least 44 px tall, and the back link stays visible.
- The facilitator status line uses the panel's existing `gm-console__status`
  style, the same as the "Mission Leader custody" line beside it. That is CIC
  mono, 10.88 px at default text and 21.76 px at 200%.
- Screenshots are in the session scratchpad `nebula6-render/`.

## Limits

- The leader's line in the harness was a copy of the component's markup. The
  live component is covered by the unit test.
- No emulator, authenticated or deployed proof.
- The facilitator's eligible-ship list is computed on the client from the
  leader's pointer and the session. The server recomputes it and is the
  authority.

## Assumptions (fail-closed)

1. **Docking.** No shuttle docks at, sets out for or is handed to a ship with
   any closure.
   - A shuttle already docked at one may leave by a handoff to a holder on a
     ship in play.
   - Parking leaves it in place.
2. **Facilitator delivery.** It applies only when every ship the leader could
   choose at resolution is closed.
   - The facilitator may then deliver to any active ship that is in play and
     not destroyed. The rules put no distance limit on the leader's choice of
     ship.
   - A mission whose frozen list is empty, or whose in-play ship has moved
     away, is not covered. Those are earlier cases with no closure in them.
3. **Parking.** If an in-transit shuttle's fleet group has no ship left in
   play, parking fails closed ("Craft has no legal active parking host") and
   writes nothing, as it already did for destroyed hosts.
