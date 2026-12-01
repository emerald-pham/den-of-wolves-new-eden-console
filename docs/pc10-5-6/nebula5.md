# PC10.6 Nebula follow-up lane (nebula5) evidence

Lane `nebula5`, branch `lane/nebula5-20261201`. It was built on
`integration/pc10-5-6-20261201` at `746332b38`. Before reporting it merged
the integration tip again, at `7f01121a6` and then at `82e4c9d1b`. Ticket #595.

## #595 Views stop offering drop-offs and consents for a ship that reached New Eden

### Rules readings

The `den-of-wolves-new-eden` rules skill was used. Sources: the facilitation
reference (Disease Outbreak, destroyed ships) and the Deep Nebula candidate
entry.

- **Quarantine.** The rules say a quarantined team still has a game: it may talk
  to other players freely, and at most one shuttle docks at it per turn. They
  say nothing about a quarantined ship that reaches New Eden. The fail-closed
  reading (assumption 1) is that arrival never lifts or loosens a quarantine.
  The server already enforced this, so this lane adds characterisation tests
  only.
- **Scavenging.** The rules let players scavenge the resources of a destroyed
  ship. On a failed Deep Nebula jump the ship is lost in the nebula. They say
  nothing about scavenging from that ship. The fail-closed reading
  (assumption 2) is that its stores were lost with it. The server allowed the
  scavenge before this lane, because a lost ship is recorded as `destroyed`. It
  now refuses it.

### Built

- **Drop-off choices** (`AwayMissionLifecycleWorkspace`, lazy chunk).
  - The Mission Leader's reward drop-off list leaves out every ship that has a
    closure in the session: it reached New Eden or was lost in the Nebula.
  - A status line names each ship that was left out, for example "AEGIS
    reached New Eden in Cycle 3 // It takes no mission drop-off." The leader
    therefore still sees why a choice is missing when no ship is left.
  - This covers both cases in the ticket: a mission resolved after the ship
    arrived, and a ship that arrived after the mission resolved. The server
    projection is not rewritten when a ship arrives, so the filter reads the
    live session closures.
- **Commissar and captain views** (`CommissarPurgePanel`, ShipConsole lazy
  chunk).
  - When the target ship has a closure, a pre-arrival consent reads
    "Consent for Icebreaker can no longer be used // " followed by the crew
    closure line, for example "Icebreaker reached New Eden through the Ancient
    Jump Ring in Cycle 3 // Its fleet actions are closed …".
  - With no consent, the line reads "… can no longer consent to a purge"
    (captain) or "… can no longer receive a purge" (Commissar), followed by the
    same reason.
  - The consent button and the purge button are both disabled.
- **GM destroyed-ship stores** (`GmConsole`, lazy chunk).
  - For a ship lost in the Deep Nebula, the panel shows "Lost in the Deep
    Nebula // Its stores were lost with it." and offers no transfer.
  - The recipient list leaves out ships that have a closure.
- **Server** (`scavengeDestroyedShipStores`). A source with a `lost-in-nebula`
  closure is refused: "This ship was lost in the Deep Nebula. Its stores were
  lost with it." The refusal writes nothing. Any other closure on the source
  fails closed with the closure's own refusal.
- **Admission notes** (`functions/src/actionAdmission.ts`). Every callable with
  an in-play refusal now names it:
  - `applyCommissarPurge` and `consentCommissarPurge`
  - `commitAwayMissionLifecycleCommand` (drop-off, including the Boa route)
  - `evacuateShuttleSurvivorsCommand`
  - `executeCandidateAction`
  - `recordPresidentialVisit`
  - `scavengeDestroyedShipStores` (source and recipients)
  - `transitionCrisis` (its call-site note was empty before)
  - `createSameTableTradeOffer` and `acceptSameTableTradeOffer`
    (`requireTableOpen`)

  `setDiseaseQuarantine` and `transferShuttleControlCommand` now record that
  they have no in-play refusal, with the quarantine reading.

### Commits

- `95d23f9aa`: tests (RED).
- `55439e25b`: implementation.
- `62668fead`: types the new drop-off fixtures for the strict `tsc -b`. This
  repairs this lane's own new test only.

### RED observed

- Drop-off, for the Ring and Nebula routes: the options were
  `['AEGIS', 'ICEBREAKER']` where `['ICEBREAKER']` was expected.
- Commissar and captain, for the Ring and Nebula routes: the status read
  "Consent recorded for Icebreaker at vessel revision 0." The captain of an
  arrived ship with no consent read "Waiting for Icebreaker captain consent."
- GM stores: there was no line for a ship lost in the Nebula, and the
  recipients were `['Dione', 'Icebreaker']` with Dione already arrived.
- Server: scavenging a ship lost in the Nebula resolved `committed`.

### Controls and characterisation tests

- In-play control: the drop-off list keeps every ship that is still in play,
  and shows no status line. This passed before the change.
- Characterisation, `shuttleControlCallable.test.ts`, for the Ring and Nebula
  routes: a quarantine delivered before arrival still refuses a second inbound
  shuttle in the same cycle on the arrived ship.
- Characterisation, `crisisCallable.test.ts`: the facilitator can still
  release an arrived ship's quarantine and then close its outbreak.

### Checks, run after the final merge

| Command | Result |
| --- | --- |
| Focused unit suite: `AwayMissionLifecycleWorkspace` (+ errors), `AwayMissionLifecyclePanel`, `CommissarPurgePanel`, `GmConsole` | 5 files, 203 pass |
| `npx vitest run --project functions` | 305 files, 5,770 pass |
| `npm run lint` | 0 errors, the existing 23 warnings |
| `npm run typecheck:functions-tests` | Pass |
| `npm run build --prefix functions` | Pass |
| `npm run build` | Pass |
| `npm run test:copy-consistency` | Pass |
| `npm run security:threat-model` | Pass |
| `git diff --check` | Pass |

### Bundle

- `node scripts/check-bundle-size.mjs` passed before the final merge.
  - The session-runtime chunk was 511,335 B with the same content hash on the
    base and on this lane, so this lane added nothing to it.
  - Chunks this lane changed:
    - `AwayMissionLifecycleWorkspace`: 5,705 B → 6,286 B
    - `ShipConsole`: 58,312 B → 58,480 B
    - `GmConsole`: 176,493 B → 176,691 B
- **After merging the integration tip `7f01121a6`, the check fails.** The
  session-runtime chunk is 514,683 B against a 512,000 B limit. The integration
  tip fails in the same way without this lane: its client alone builds the same
  514,683 B chunk, with the same hash. The growth comes from the integration
  merge (the session lane's #461 work), not from #595.
- After the bundle split (#593) landed, the lane merged the tip `82e4c9d1b`
  and ran the check again. It passes: the session-runtime chunk is 203,001 B.
  The focused unit and Functions tests, `npm run build`, `npm run lint` and
  `git diff --check` were rerun on that merge and pass.

### Rendered inspection

- Claude in Chrome was unreachable: the extension was not connected. The
  inspection therefore used Chromium through the repository's Playwright, with
  a throwaway harness page that has since been removed.
- The page rendered `CommissarPurgePanel` (captain and Commissar) with a
  pre-arrival consent on an arrived Icebreaker. It also rendered the
  workspace status line and the drop-off panel.
- Sizes: 320x844, 1440x900 and 844x390, each at default text and with a 32 px
  root (200% text), in reduced motion.
- Results:
  - No horizontal overflow in any of the 12 renders.
  - Status text is in the CIC mono stack: 14 px at default text, 28 px at
    200%.
  - The disabled buttons stay at least 44 px tall.
  - The page's back link stays visible.
- Screenshots are in the session scratchpad `nebula5-render/`.

### Limits

- The workspace status line in the harness was a copy of the component's
  markup, not the live component. The live component is covered by the unit
  tests.
- The GM line was not rendered. It is one `<p role="status">` inside the
  existing destroyed-ship panel, beside lines of the same kind.
- No emulator, authenticated or deployed proof.

### Assumptions (fail-closed)

1. A quarantine stays on a ship after it reaches New Eden. While it is active,
   the arrived ship still accepts at most one inbound shuttle per cycle, and
   the facilitator can still release it so the outbreak can close.
   - Whether a shuttle should dock at an arrived ship at all is left open: see
     the follow-up in the report.
2. A ship lost in the Deep Nebula went with all hands and with its stores, so
   nothing can be scavenged from it.
   - Any other closure on a scavenge source also fails closed.
   - A ship destroyed by Wolves is unchanged and can still be scavenged.
3. The drop-off and store-recipient views leave out a ship with any closure,
   matching the server's `shipActionClosureRefusal`, which refuses every
   closure reason.
