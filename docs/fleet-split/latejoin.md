# Lane latejoin: late joiners and small-craft Press entries stay inside their part

## #654 Late joiners and small-craft Press entries stay inside their own part of a split fleet

Follow-up to [#649](splitrecords.md#follow-up-candidates-not-filed) and
[#646](splitlife.md). Branch `ticket/654-late-joiners`, started from
`integration/fleet-split-2-20261202`.

**Rules reading.** This paraphrases the `den-of-wolves-new-eden` skill (Facilitator's Guide,
split fleet). While the fleet is split, players may not talk between the parts, and a scout
taxi is the only crossing. The rules say nothing about a player who arrives mid-split or about
small-craft news, so this lane uses the fail-closed readings below.

### What was built

**Holding area.** A member who joins while the fleet has more than one group still sits in
`fleet-1` on the server, because every active member must be in a group (#646). That group is
only a holding place. While the fleet is split and the member holds no assigned role,
replacement role, seat or console, they belong to no part:

| Read | Where | Held member |
|---|---|---|
| Ships, craft, survivor counts | `getCurrentMemberSession` (#649) | None (unchanged) |
| Ticker stream, Press dispatches, Admiral's warning | `memberSessionProjection` (`projectAwaitingPlacement`) | Empty stream, no dispatches, no warning |
| `broadcastAudience` | same | `{ vesselIds: [] }`, also before the stored ticker has its own parts |
| Turn-start announcement, election, office holders | same | None |
| DRADIS contact and pursuit emergency marker | same | None |
| Group notes | `groupNoteAuthority` (#649) | Refused (unchanged); the facilitator is never held and keeps their own group's notes |
| Press station | `refreshPresence` | Refused until placed ("Press opens once the facilitator places you in your part of the fleet.") |
| Roster (`players`) | `firestore.rules` `isCurrentOperationalMember` | Denied; their own record stays readable |
| Seats, crisis report, public grievances, damage cards, Press intake | `isReaderPartMember` (shared by every #649 helper) | Denied |
| Crisis report written without an audience | `crisisReports` | Denied |
| Shuttle routes, group events, attack view with a part | `isCurrentFleetGroupHistoryReader` | Denied |
| Private discovery projection (`playerDiscoveries/{uid}`) | `playerDiscoveryProjection` (every writer) | Own knowledge only: the start coordinate and their own mission coordinates; no part's ships, pursuit score, candidate reveals or mission craft |
| Fleet plot | `readFleetGroupNavigation` | Refused, like group notes |
| Deep Nebula workspace and die faces | `getNebulaJumpWorkspace` | Refused, like the fleet plot |
| Debrief candidate results (rolls with die faces, losses, path), live and after closure | `getCurrentMemberSession` (`readerDebrief`) | No group: the candidate's code only, with no part's results |
| Candidate workspace (New Eden candidate reveals and progress) | `readCandidateWorkspace` (and every candidate command through its shared `authority`) | Refused, like group notes |

The discovery writer reads "split" as more than one pursuit score (one per part). The rules
predicate is `readerAwaitsPlacement`. It matches the server's
`isUnplacedSplitJoiner`: a `player` with no assigned role, replacement role, seat or console in a
session that has split, whose group does not hold every active ship. The projection passes
`awaitingPlacement` in the member scope.

**Placement.** The facilitator's role assignment (#646, `planMemberPlacement`) moves the late
joiner into the group holding their ship. From then on the projection and every rule use that
group, so a late joiner placed in `fleet-2` reads no `fleet-1` roster, ticker,
`broadcastAudience` or record. The header personnel count reopens when a held member is placed
in the group they were already held in (`AppHeader`, `heldForPlacement`), and so does the group
panel's notes, plot and roster (`FleetGroupWorkspace` key).

**Press holders have a part.** A held member cannot take the Press station, which would end the
hold without the facilitator. A current Press holder (any member holding a console) is no late
joiner for the replacement exemption, so a role on a ship in another part is refused. A past
Press holder who released the station leaves no trace and still counts as a late joiner.

**Small-craft Press entries.** `writePressLogEvent` now takes the command's session snapshot.
`pressLogAudienceShipId` maps a small craft or Voyage 33-0 to the active ship it is docked at
(`pressLogCraftHostShipId`), so its survivor news reaches only that ship's part through the
existing `pressLog` rule. A core ship keeps its own id. Every one of the 12 writers passes its
snapshot.

### Changed paths for the independent risk review

- **Projection:** `memberSessionProjection` (`projectAwaitingPlacement`, `awaitingPlacement`
  scope) and `createCurrentMemberSessionReader` (held path also empties `fleetGroupVesselIds`).
- **Rules:** new `readerAwaitsPlacement`; added to `isCurrentOperationalMember`,
  `isCurrentFleetGroupHistoryReader`, `isReaderPartMember` and the `crisisReports` legacy
  branch; a member may `get` their own `players` record.
- **Callables:** every `writePressLogEvent` caller (`evacuateShuttleSurvivorsCommand`,
  `relayPdfColonelNews`, `jumpDamageConsequences`, `reconcileWolfAttackBoarding`,
  `applyCommissarPurge`, `addShipDamage`, `adjustShipPopulation`, `applyShipCounterSteps`,
  `runSmallShipMaintenance`, `runVoyage33Maintenance`, `runMaintenance`,
  `recordPresidentActionCommand`). Only small-craft entries change.
- **Discovery projection:** `playerDiscoveryProjection` (`awaitsPlacement`), used by every
  `writePlayerDiscoveryProjection` caller (join, resume, publish, role assignment). The
  placement's own write carries the new role, so the placed member's projection is the part's.
- **Callable:** `readFleetGroupNavigation` refuses a held member.
- **Client:** `AppHeader` roster effect dependency.
- Not changed: version, changelog, `firestore.indexes.json`, workflows, threat model.

### Assumptions (fail-closed readings)

1. **A held member is any roleless player during a split.** A player with no assigned role,
   replacement role, seat or console belongs to no part while the fleet is split, whether they
   joined before or after the split. A roleless member has no ship and so no table.
2. **No records at all while held.** A crisis report written before the split, which #649 kept
   readable as shared knowledge, is hidden from a held member, who was not there to share it.
3. **No announcement, election or alarm while held.** These belong to a part; a held member has
   none. The DRADIS contact and pursuit emergency marker are hidden too.
4. **The held member's own record stays readable.** It carries nothing about any part, and the
   client needs it to see its placement. Their discovery projection likewise keeps the holding
   group id, which their own record already names, but nothing of that group.
5. **A held member keeps their own mission knowledge.** Coordinates they explored on a mission
   are theirs, not a part's.
6. **A small craft without an active host keeps its own id.** No part holds that id while the
   fleet is split, so the entry stays hidden until the parts rejoin.
7. **Rejoined is the same as one part holding every active ship.** The rules use that test; the
   projection uses "one group". They differ only for a group with no ships, which the partition
   planner never writes.

### Open items

- **`shipConfetti/{shipId}`** stays readable by any member; another lane owns it.
