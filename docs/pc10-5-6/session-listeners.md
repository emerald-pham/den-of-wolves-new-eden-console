# Listener reopen audit (#461, stories 28 to 33)

## What expiry does to a live listener

While every member is away, the server expires them (`connected` becomes
false). Every read rule for the listeners below requires a connected member:
`isMember`, `isGm` (which requires `isMember`), `isCurrentOperationalMember`
or a stricter entitlement helper in `firestore.rules`. Firestore therefore
denies each listener, which ends it. An ended listener stays ended until its
effect runs again.

Each accepted resume issues a new connection generation
(`me.connectionGeneration`). A listener reopens on the next accepted resume
when its effect depends on one of these:

- **generation**: the connection generation, directly or through
  `useResumeGeneration` (`src/lib/useResumeGeneration.ts`), or through the
  Wolf attack choice authority key, which includes it.
- **connection**: `connection === 'live'` or server freshness. A denied
  session listener sets `connection` to `offline`, and `connect()` passes
  through `connecting`. The listener closes and reopens once the accepted
  resume makes the session live again.
- **identity**: an accepted resume dispatches `resume-result`, which calls
  `setIdentity` and increments `identityHydrationRevision`. The session
  listener effect in `src/App.tsx` depends on that revision.

**Not entitled (story 33):** a listener keyed on any of these is opened at
most once per accepted resume (generation) or per return to live
(connection). If the rules keep denying it, nothing retries it until the
next accepted resume. The test `retries a record the facilitator is not
entitled to at most once per accepted resume` proves this for the generation
key. It failed under a temporary mutation that keyed the listener on the
whole member record.

## Inventory

Status values:

- **reopens**: the listener already reopened before this audit.
- **fixed**: the listener did not reopen and this change fixes it.

The "Kind" column also names the story the listener belongs to.

| # | Listener | Opened in | Kind | Before | After (key) |
|---|---|---|---|---|---|
| 1 | `subscribeSessionState` and its internal listeners: player, discovery, seats, private loyalty, role brief, Commissar authority, rule call, away-mission pointers and hands, Wolf Cult, Arbour | `src/App.tsx` | session | reopens (identity) | reopens (identity) |
| 2 | `subscribeLoyaltyCensus` (GM) | `src/lib/sessionListener.ts`, via row 1 | facilitator | reopens (identity) | reopens (identity) |
| 3 | `subscribeCrisisReport` | `CrisisReportPanel` | fleet, story 29 | reopens (generation, PC10.3) | reopens (generation) |
| 4 | `subscribeCivilUnrestPublic` | `CivilUnrestGrievancePanel` | fleet, story 29 | reopens (remounted by row 3) | reopens |
| 5 | `subscribeCivilUnrestGrievance` | `CivilUnrestGrievancePanel` | fleet, story 29 | reopens (remounted by row 3) | reopens |
| 6 | `subscribeToOwnAwayMissionLifecycles` | `AwayMissionLifecycleWorkspace` | mission, story 30 | **does not reopen** | fixed (generation) |
| 7 | `subscribeWolfAttackMemberView` | `WolfAttackStatusPanel` | attack, story 31 | **does not reopen** | fixed (generation) |
| 8 | `subscribeWolfAttackMemberView` | `WolfAttackDradisPanel` (in `ShipPlot`) | attack, story 31 | **does not reopen** | fixed (generation) |
| 9 | `subscribeWolfAttackMemberView` | `WolfAttackAftermathActionPanel` | attack, story 31 | **does not reopen** | fixed (generation) |
| 10 | `subscribeWolfAttackMemberView` | `TurnPhaseCoordinator` | attack, story 31 | reopens (connection) | reopens |
| 11 | `subscribeWolfAttackMemberView` | `AegisConsoleWorkspace` (fleet hold) | attack, story 31 | reopens (connection) | reopens |
| 12 | `subscribeWolfAttackMemberView` | `useWolfAttackChoiceController`: the range, range support, fighter range, boarding defence, boarding special, force field, commander targeting, Aegis command and enriched warhead panels | attack, story 31 | reopens (generation in authority key) | reopens |
| 13 | `subscribeWolfAttackMemberView` | `WolfCommanderRangeTargetDialPanel` | attack, story 31 | reopens (generation in authority key) | reopens |
| 14 | `subscribeConnectedPlayers` (crew; also gates same-table trade) | `ShipConsole` | fleet, story 32 | **does not reopen** | fixed (generation) |
| 15 | `subscribeDamageDraws` | `ShipConsole` | fleet, story 32 | **does not reopen** | fixed (generation) |
| 16 | `subscribeShipConfetti` | `ShipConsole` | fleet, story 32 | **does not reopen** | fixed (generation) |
| 17 | `subscribeConnectedPlayers` (personnel count) | `AppHeader` | fleet, story 32 | **does not reopen** | fixed (generation) |
| 18 | `subscribeConnectedPlayers` | `ShuttleControl` | fleet, story 32 | **does not reopen** | fixed (generation) |
| 19 | `subscribeShuttleDeparture` | `ShuttleControl` | fleet, story 32 | **does not reopen** (only after its own request) | fixed (generation) |
| 20 | `subscribeVipCards` | `DioneVipCards` | private | **does not reopen** | fixed (generation) |
| 21 | `subscribeConnectedPlayers` | `DioneVipCards` | fleet, story 32 | **does not reopen** | fixed (generation) |
| 22 | `subscribeShipConfetti` | `PressConfetti` | fleet, story 32 | **does not reopen** | fixed (generation) |
| 23 | `subscribeConnectedPlayers` | `FleetGroupWorkspace` | fleet, story 32 | reopens (connection) | reopens |
| 24 | `subscribeConnectedPlayers` (investigation targets) | `PrivateLoyaltyPanel` | private | **does not reopen** | fixed (generation) |
| 25 | `subscribeIntelligenceInvestigation` | `PrivateLoyaltyPanel` | private | **does not reopen** | fixed (generation) |
| 26 | `subscribeConnectedPlayers` (detector targets) | `EndeavourResearchPanel` | private | **does not reopen** | fixed (generation) |
| 27 | `subscribeMyWolfAgentDetectorState` | `EndeavourResearchPanel` | private | **does not reopen** | fixed (generation) |
| 28 | `subscribeMyWolfAgentDetectorReport` | `EndeavourResearchPanel` | private | **does not reopen** | fixed (generation) |
| 29 | `subscribeHummingbirdHarvest` | `HummingbirdHarvest` | private | **does not reopen** | fixed (generation) |
| 30 | `subscribePlayerHackingNotices` | `WolfHackingRuntime` | private | reopens (connection) | reopens |
| 31 | `subscribeGmWolfHackingAlerts` (GM) | `WolfHackingRuntime` | facilitator | reopens (connection) | reopens |
| 32 | `subscribePressLog` | `PressEventLog` | private | reopens (connection) | reopens |
| 33 | `subscribeSameTableTradeInventory` | `SameTableTradeWorkspace` | private | reopens (unmounted until freshness is server) | reopens |
| 34 | `subscribeSameTableTradeOffers` | `SameTableTradeWorkspace` | private | reopens (unmounted until freshness is server) | reopens |
| 35 | `subscribePermissionedDismantlingInbox` | `PermissionedDismantlingPanel` | private | reopens (connection) | reopens |
| 36 | `subscribeGorgoneionMissionSupportProjection` | `GorgoneionMissionSupportWorkspace` | mission | reopens (connection) | reopens |
| 37 | `subscribeVipHostMaintenanceBenefit` | `VipHostMaintenanceRerollControl` | private | reopens (connection) | reopens |
| 38 | `subscribeGmVipHostVisit` (GM) | `GmVipHostVisitControl` | facilitator | reopens (connection) | reopens |
| 39 | The facilitator feed: GM instances, connected and all players, replacement eligibility, damage draws, events, Wolf attack window, preparation and state, Wolf assignment, action receipt, suspicion history, clue disclosure, Wolf Cult, Arbour, rule call, crisis state, approaching vessel, zealotry, civil unrest resolution, arrest posse (21 listeners) | `src/lib/facilitatorFeed.ts` via `GmConsole` | facilitator | reopens (connection and freshness gate in `connect`) | reopens |
| 40 | `subscribeGmArrestCase` (GM) | `facilitatorFeed.watchArrestCase` via `GmConsole` | facilitator | reopens (the verified GM instance clears with the feed) | reopens |
| 41 | `subscribeGmPdfNewsRelayAudits` (GM) | `PdfNewsRelayAuditLog` | facilitator | **does not reopen** | fixed (generation) |
| 42 | `subscribeGmActionAuditDetails` (GM) | `AutomaticProcedureReceiptsPanel` | facilitator | **does not reopen** | fixed (generation) |
| 43 | `subscribeGmMissionOpportunities` (GM) | `AwayMissionStartPanel` | facilitator | **does not reopen** | fixed (generation) |
| 44 | `subscribeGmMissionStartSnapshots` (GM) | `AwayMissionStartPanel` | facilitator | **does not reopen** | fixed (generation) |

**Counts:**

- Before the audit, 21 of 44 rows reopened.
- After the audit, all 44 reopen; this change fixed 23.
- Not entitled: all 44 are bounded at one attempt per accepted resume, or
  one per return to live.
- Not applicable, so not listed:
  - `ScoutReportController` reads through callables and opens no listener.
  - `src/test/stationLossReconnect.ts` is a test harness.
  - The fixed reconnect paths that already re-key on the generation in their
    own mutation authority (`wolfEscortRangeService`,
    `hummingbirdHarvestAuthority`) open no listener. The harvest listener
    itself was row 29.

**Kept on screen while a listener reopens.**

- Away missions already shown, DRADIS readings, Hummingbird retry attempts, VIP choices,
  investigation targets and mission-start selections reset only when the
  session or member changes, not on a new generation.
- The roster-based panels still show an empty roster for a moment, because
  `subscribeConnectedPlayers` clears the roster when it opens.

## Tests (each committed red before its fix)

| Kind | Test | Fix commit |
|---|---|---|
| Mission (story 30) | `AwayMissionLifecycleWorkspace.test.tsx`: reopens after an expired member's listener is denied and shows the resolved result | `de0c70876` |
| Attack (story 31) | `WolfAttackStatusPanel.test.tsx`, `WolfAttackDradis.test.tsx`, `WolfAttackAftermathActionPanel.test.tsx` | `ea60a8e81` |
| Fleet (story 32) | `ShipConsole.test.tsx` (crew roster and same-table trade), `AppHeader.test.tsx` (personnel count) | `2e1bdfc42` |
| Private and facilitator | `PrivateLoyaltyPanel.test.tsx` (investigation), `PdfNewsRelayAuditLog.test.tsx` (relay record) | `93132dd6e` |
| Not entitled (story 33) | `PdfNewsRelayAuditLog.test.tsx`: retried at most once per accepted resume | already met; mutation-checked |

How the fakes work:

- Each fake replaces only the listener transport: the
  `src/lib/firestore.ts` function, the away-mission service's subscription
  wrapper, or a component's injected `subscribe`.
- A fake that reports an error has ended, and it delivers nothing more.
- The tests assert what the player can see.

There are two deviations:

- Rows 15, 16, 18 to 22, 26 to 29 and 42 to 44 use the same generation key
  as the tested rows of their kind, but have no test of their own. Rows 15
  and 16 share the tested effect of row 14.
- In the fleet test, the fixture change `d43061c37` (Carol must be aboard to
  be listed) was committed separately, before the fix. It was verified red
  against the pre-fix code.

## Follow-up: the session listener never clears on `permission-denied`

This is item 1 of the 2026-11-18 comment. It is not fixed here.

- An expired member who will be resumed receives exactly the same
  `permission-denied` from the session listener (its player-document read) as
  a member who was removed.
- The client cannot tell the two apart from the listener error.
- Clearing the session on that error would therefore discard the remembered
  session of every expired member. That changes the reconnect behaviour for a
  member who will be resumed, which this slice must not do.
- The resume callable is the authority that can tell the two cases apart:
  `TERMINAL_RESUME_ERRORS` leads to `disconnect`.
- Proposed follow-up: on a listener `permission-denied` or `not-found`, ask
  for one resume and let its verdict clear or restore the session, within the
  existing reconnect pace. Then amend the README lifecycle sentence for the
  listener path.
- That touches the `App.tsx` retry path the lane owner is changing, so it
  needs its own test-first slice and a risk review.
