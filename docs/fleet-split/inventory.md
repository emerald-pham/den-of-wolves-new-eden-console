# Fleet split inventory (#645)

This is the inventory that #645 asks for. It lists every server command, trigger and
member-readable projection that carries information, people, resources, craft or authority
from one ship to another, or shows one ship's state to players on another ship. For each,
it records whether the command already respects the fleet split. It was written from the
code at `91075c425`, the base of `integration/fleet-split-20261202` and the 0.5.90
candidate. No code changed.

**Rules reading.** This is a paraphrase from the `den-of-wolves-new-eden` skill (Facilitator's
Guide, other adjudications: split fleet and scout taxis). After a split, every part tracks
pursuit separately, and players in different parts may not communicate with each other. A scout shuttle may
spend one scouting attempt on a round trip that ferries up to two players, or up to two
strytium fuel, between the parts. Resources move between tables only by shuttle cargo
transfer, and a shuttle docks wherever its holder stands. The rules say nothing about most
other cross-ship features. For those, this inventory recommends the fail-closed reading:
anything that needs physical presence, or that carries words or state, stays inside its
part.

**Legend.** *Rules*: **Allowed**, **Forbidden** (by the split rule), **Taxi** (the
scout-taxi exception) or **Silent → fail closed**. *Severity*: **Visible** means it
crosses the split today and players can see it. **Minor** means it crosses, but only
through facilitator input, a rules-readable path the UI does not render, or an edge case.
**Correct** means it already respects the split. **#644** means the item belongs to the
parallel ticker lane (Press dispatches and the ticker) and is listed here only for
completeness.

## How the code models a split

- **Group records.** Each part is a `sessions/{id}/fleetGroups/fleet-N` document
  (`FleetGroupRecord` in `functions/src/fleetGroups.ts:9`), with fields `vesselIds`,
  `memberUids`, the server-only berth map `memberShipIds` and the `mergedGroupIds`
  lineage. Each player document carries the `fleetGroupId` pointer, which
  `currentPlayerFleetGroupId` (`functions/src/index.ts:30354`) reads.
- **Group writers.** Groups are written in five places:
  - the initial `fleet-1` group at game start (`index.ts:2363`);
  - join and resume reconciliation (`index.ts:3252`, `fleetPartition.ts:70`);
  - the facilitator's `confirmFleetPartition` (`index.ts:19576`, writes at `19705`). It
    splits ships by system and merges groups that share a system. When a group splits, its
    pursuit score is copied to each new part (`splitPursuitGroup`). When groups rejoin, the
    highest score is kept (`fleetGroupOperations.ts:27`);
  - the scout-taxi transfer (`index.ts:19490`);
  - kicking a player (`index.ts:20936`).

  A jump does not change any group.
- **Pursuit and attacks.** Pursuit is scored per group (`navigation.pursuitGroups`).
  `pursuitThreatGroupIds` (`index.ts:4678`) and `fleetGroupLeftPlay`
  (`shipActionClosures.ts:96`) choose the threatened part, and a Wolf attack stores
  `targetGroupId` and `targetGroupVesselIds` (`index.ts:27183`).
- **Communication guard.** `ordinaryFleetCommunicationGroup` (`fleetGroups.ts:24`) refuses
  a message whose sender and audience are in different groups. Only group notes and the
  P.D.F. relay use it (`index.ts:18511`).
- **Scout taxi.**
  - `sendScoutTaxiCourier` (`index.ts:19037`) carries one message.
  - `sendScoutTaxiTransfer` (`index.ts:19329`, planned by `planFleetTaxiTransfer` in
    `fleetGroupOperations.ts:141`) carries 1–2 connected players standing at the anchor
    ship, or 1–2 fuel. Each use spends one scouting attempt and is one round trip.
  - Passengers move to the target group, with their berth on the target ship.
- **Member projection.** `getCurrentMemberSession` filters every per-ship map to the
  reader's group (`memberSession.ts:193`); the Press Officer gets no ship maps
  (`memberSession.ts:42`). The Firestore rules limit the player roster
  (`firestore.rules:283`), pending shuttle routes (`firestore.rules:731`) and ECM group
  events (`firestore.rules:1438`) to the reader's current group.

## Split lifecycle and membership

| Item | File:line | What crosses | Group check | Rules | Severity | Smallest repair |
|---|---|---|---|---|---|---|
| Split takes effect only when the facilitator confirms it | `index.ts:19576`; groups written only at `19705`; `jumpShip` `21627`, `moveShipToLocation` `21189` | Until confirmation, ships in different systems share one group, so every group check below passes across the real split | None: no guard refuses play while a group's ships are in more than one system (the only one-system check is in `planFleetGroupRejoins`, `fleetGroupOperations.ts:40`) | Forbidden (the split starts at the jump) | Visible | Refuse to leave the jump phase while any group's ships are in more than one system |
| A new member joining during a split | `fleetPartition.ts:78` (`reconcilePartitionMember`) | A browser with no stored group is always added to `fleet-1`, whatever ship it sits at | Places the member without looking at the ship | Silent → fail closed | Visible (mid-game joins only) | Place the joiner in the group holding their seat's ship, or refuse until a facilitator places them |
| Replacement role in another part | `assignReplacementRole` `index.ts:13041` (group used only for the projection at `13174`) | Gives a player console authority on a ship in another part | No check that the new role's ship is in the target's group | Forbidden | Visible | Refuse a replacement role whose ship is outside the target's current group |
| Role consoles after a scout taxi ("remote console") | `requirePlayerShipActionAuthority` `index.ts:4189`; e.g. `runMaintenance` `46345` | A taxied player keeps their home ship's console authority in the part they left | Only the AEGIS, P.D.F. and fighter attack actions check the berth (`index.ts:30381`, `30425`) | Forbidden | Minor (the projection hides that ship's state, but the server accepts the command) | One shared admission check: the role's ship must be in the actor's current group |
| Kick | `kickPlayer` `index.ts:20862` (group update `20936`) | Removes the member from their group | Yes | Allowed (facilitator) | Correct | None |

## Messages and broadcasts

| Item | File:line | What crosses | Group check | Rules | Severity | Smallest repair |
|---|---|---|---|---|---|---|
| Group notes `sendFleetGroupMessage` / `readFleetGroupMessages` | `index.ts:18562`, `18541` | Text | Yes, `ordinaryFleetCommunicationGroup` at `18511` | Forbidden across parts | Correct | None |
| P.D.F. Colonel relay, group note | `relayPdfColonelNews` `index.ts:18635` | Text to the group | Yes (`18661`) | Forbidden across parts | Correct | None |
| P.D.F. Colonel relay, hand-off to the Press | `index.ts:18690` → `pressLog` (`firestore.rules:1429`, reader `isPressLogReader` `firestore.rules:35`) | Text reaches the Press holder in any part | No: the Press log has no group | Forbidden | Visible | Offer the hand-off only when the Press holder is in the Colonel's group |
| Press intake: survivor changes, purges and evacuations | `writePressLogEvent` at `index.ts:10435`, `21555`, `29198`, `41597`, `42606`, `45444`, `46681` | Every ship's population news reaches the Press in any part | No | Silent → fail closed | Visible | Record the source group on each entry, and let the Press read only its own group's entries (sequence after #644, which edits the same console) |
| Press dispatch | `publishPressDispatch` `index.ts:48629`, `dismissPressDispatch` `48695`; `pressDispatch` public field `memberSession.ts:54` | Dispatch text to every ship | No | Forbidden | #644 | Owned by #644 |
| Fleet ticker | `fleetTicker` public field `memberSession.ts:54`; written by `advanceTurn` (`index.ts:5016`), airspace (`23913`), timers (`24300`, `24464`), attack declaration (`27165`), `unlockPressAirspace` (`38925`) | Ticker text to every ship | No | Forbidden for ship-originated entries | #644 | Owned by #644 |
| Admiral's red alert and AEGIS Stand Down | `setFleetRedAlert` `index.ts:48499` (Stand Down `48597`); `fleetRedAlert` public field | Alert state and ticker text to every ship | No | Forbidden | #644 | Owned by #644 |
| Admiral directives | `publishAdmiralDirectiveCommand` `index.ts:47326`; projected only where AEGIS is in the group (`memberSession.ts:74`) | Text | Yes, by projection | Forbidden across parts | Correct | None |
| Turn-start announcement: President's laws and fleet survivor total | `advanceTurn` `index.ts:5117`; `turnStartAnnouncement` public field `memberSession.ts:53` | The President's formal announcements and the fleet-wide survivor total reach every part | No | Forbidden (the address is to the President's own part) | Visible | Show the formal announcements only to the Dione's group, and give each part its own survivor total |
| DRADIS contact | `triggerDradisContact` `index.ts:20994`; `dradisContactTriggeredAt` public field `memberSession.ts:56` | Contact alarm on every ship | No | Silent → fail closed | Visible | Store a target group with the contact and project it only to that group |
| Scout-taxi courier | `sendScoutTaxiCourier` `index.ts:19037` | One message, between parts | Taxi plan (`scoutTaxiCommunication.ts`) | Taxi | Correct | None |
| Sharing scanned systems | `shareKnownSystemDetails` `index.ts:18749` (`planKnownSystemSharing` `fleetGroupOperations.ts:87`) | Chart knowledge | Yes (`18785`) | Forbidden across parts | Correct | None |
| Wolf Commander address | `publishWolfCommanderAddress` `index.ts:25136` → `events` (`firestore.rules:1424`) | Address text. The UI shows it only in the facilitator feed, but any member can list `events` | No | Silent (the Commander is outside the fleet) → fail closed | Minor | Write the address event to a GM-only path |
| Ship confetti | `popShipConfetti` `index.ts:39012` → `events`, `shipConfetti` (`firestore.rules:1424`, `1644`) | Ship name and actor are listable by any member | No | Silent → fail closed | Minor | Make `events` GM-only, and limit `shipConfetti` reads to the signal ship's group |

## Resources, fuel, food and population

| Item | File:line | What crosses | Group check | Rules | Severity | Smallest repair |
|---|---|---|---|---|---|---|
| Shuttle cargo transfer | `transferShuttleCargoCommand` `index.ts:8091` | Resources | Yes, host in holder's group (`8196`) | Forbidden across parts | Correct | None |
| Survivor evacuation | `evacuateShuttleSurvivorsCommand` `index.ts:10280` | Population | Yes, source and destination (`shuttleEvacuation.ts:82`) | Forbidden across parts | Correct | None |
| Taxi fuel | `sendScoutTaxiTransfer` `index.ts:19329` | 1–2 fuel | Taxi plan (`fleetGroupOperations.ts:173`) | Taxi | Correct | None |
| Same-table trade | `createSameTableTradeOffer` / `acceptSameTableTradeOffer` (`sameTableTradeCallable.ts:338`, `662`) | Player-held tokens | Yes | Forbidden across parts | Correct | None |
| Base Capybara cargo | `transferBaseCapybaraCargo` (`baseCapybaraCargoTransfer.ts:172`) | Cargo with the docked host | Indirect: the host must be in the same system to dock (`index.ts:45249`) | Forbidden across parts | Correct | None |
| Destroyed-ship scavenging | `scavengeDestroyedShipStores` `index.ts:40859` | Stores | Yes, ship→group map (`40960`–`40994`) | Forbidden across parts | Correct | None |
| Boa recycling, Highwall mining, Hummingbird harvest | `recycleWithBoa` `index.ts:9421` (`9480`); `runHighwallMining` `43771`; `allocateHummingbirdHarvest` `44744` | Resources to the docked host | Yes, by group or by the holder's docking | Forbidden across parts | Correct | None |
| Ancient station reactor | `contributeAncientStationReactor` (`ancientStationReactorCallable.ts:157`) | Resources | Yes | Forbidden across parts | Correct | None |
| VIP card hand-over | `transferVipCard` `index.ts:47000` | A VIP card to any connected player | No | Forbidden | Visible | Refuse a recipient outside the giver's current group |
| Presidential Visit | `recordPresidentialVisit` `index.ts:47657` (any active ship, `47727`) | Unrest relief on a ship in another part | No | Forbidden (a visit needs presence) | Visible | Require the ship to be in the President's group |
| Commissar purge | `consentCommissarPurge` `index.ts:41360`, `applyCommissarPurge` `41451` (any active ship, `41479`) | Population and unrest change on another part's ship | No | Forbidden | Visible | Require the purged ship to be in the Commissar's group |
| Facilitator adjustments | `adjustShipResource` `41196`, `adjustShipUnrest` `41267`, `adjustShipPopulation` `42727`, `addShipDamage` `42414`, `repairAllShipDamage` `48764` | Direct state edits | Not needed | Allowed (the facilitator stands at every table) | Correct | Keep facilitators exempt |

## Shuttles, craft, custody and docking

| Item | File:line | What crosses | Group check | Rules | Severity | Smallest repair |
|---|---|---|---|---|---|---|
| Shuttle movement | `requestShuttleDeparture` `index.ts:10558`, `beginShuttleTransit` `10756`, `retargetShuttleTransit` `10966`, `completeShuttleArrival` `11189` | Craft | Yes (`10650`, `10874`–`10896`, `11114`) | Forbidden across parts | Correct | None |
| Handing a shuttle to a player | `transferShuttleControlCommand` `index.ts:7624` | Custody | Yes, owner and recipient (`7811`) | Forbidden across parts | Correct | None |
| Reclaiming a shuttle | Same command, `reclaim` (`7806`–`7814`) | The craft jumps from its holder in another part to the owner | Compares the owner with itself and never checks the craft's current dock | Forbidden | Visible | Refuse a reclaim when the craft's dock is outside the owner's group |
| Holder-based docking | `resolveHolderBasedDocking` called at `index.ts:7836` | Docks at the holder's role ship, not their current berth | Role ship only | Forbidden | Minor (taxied holders only) | Dock at the holder's current berth (`memberShipIds`) |
| Shuttle repairs and recharges | `rechargeHostConsoleFromShuttle` `8333` (`8446`); Blacksmith `8784`; Philia `9085`; Macaw `9307`; Chacau `9758`; Endeavour `10094`; Ally (`allyRepairCallable.ts:297`) | Repair or charge to a host | Yes | Forbidden across parts | Correct | None |
| Permissioned dismantling | `proposePermissionedDismantling` and the related commands (`permissionedDismantlingCallable.ts:813`) | Scrap from another ship | Yes | Forbidden across parts | Correct | None |
| Small-ship docking (facilitator) | `setSmallShipDocking` `index.ts:45139` | Docks a small ship at a host | Same-system check only for Gorgoneion and base Capybara (`45249`) | Forbidden | Minor | Require the host to be in the small ship's current system for every small ship |
| Small craft and Voyage 33 jumps, drone repairs | `jumpSmallShip`, `jumpVoyage33`, `dockVoyage33` (`smallShipJump.ts:296`); Gorgoneion and Warrior drones | Bound to the docked host | Indirect | Forbidden across parts | Correct | None |
| Airspace-closure parking | `parkShuttlesAtAirspaceClosure` (`airspaceClosureParking.ts`) | Parks craft at a host | Yes | Forbidden across parts | Correct | None |
| Pallas or Chepu relocation before boarding | `commitWolfBoardingSpecialChoice` `index.ts:35498` (`35436`, `35457`) | Craft to another ship | Yes | Forbidden across parts | Correct | None |

## Personnel: arrests, prisoners, visits and investigations

| Item | File:line | What crosses | Group check | Rules | Severity | Smallest repair |
|---|---|---|---|---|---|---|
| Taxi passengers | `sendScoutTaxiTransfer` (`fleetGroupOperations.ts:192`–`196`) | 1–2 players | Taxi plan | Taxi | Correct | None |
| Arrest posse | `resolveArrestPosse` `index.ts:13974` (`presentPlayerUids`, defenders) | Posse members from another part count | No | Forbidden (a posse must be present) | Minor (facilitator input) | Refuse posse members or defenders outside the target's group |
| Posse count and prisoner disposition | `calculateArrestPosse` `13772`, `resolveArrestCaseDisposition` `14165` | Nothing crosses | Not needed | Allowed | Correct | None |
| VIP Host visit | `attestVipHostVisit` `index.ts:14332` (any active ship, `14390`) | A maintenance benefit for a ship in another part | No | Forbidden | Minor (the facilitator attests it) | Require the destination ship to be in the VIP Host's group |
| Hosted maintenance reroll | `rerollHostedShipMaintenance` `index.ts:14462` | Benefit | Yes, berth (`14731`–`14752`) | Forbidden across parts | Correct | None |
| Intelligence Agent investigation | `investigateAsIntelligenceAgent` `index.ts:38710` | Loyalty information | Yes (`38806`–`38810`) | Forbidden across parts | Correct | None |
| Wolf agent detector | `runWolfAgentDetectorTest` (`wolfAgentDetectorWriter.ts:93` checks the Scientist; the target at `192` is not checked) | Loyalty test on a player in another part | Scientist only | Forbidden | Visible | Refuse a target outside the Scientist's group |
| P.D.F. Fighter Ace permission | `grantPdfFighterAcePermission` `index.ts:15144` (`14777`) | Authority | Yes | Forbidden across parts | Correct | None |
| Fleeing a destroyed ship | `fleeDestroyedShip` `index.ts:39248` | No destination | Not needed | Allowed | Correct | None |

## Missions, scouting and exploration

| Item | File:line | What crosses | Group check | Rules | Severity | Smallest repair |
|---|---|---|---|---|---|---|
| Away missions: join, lead, drop-off | `commitAwayMissionLifecycleCommand` (participants `index.ts:11665`–`11684`; drop-off ships `1158`) | People and rewards | Yes | Forbidden across parts | Correct | None |
| Pending opportunities after a split | `partitionPendingMissionOpportunities` (`missionEligibility.ts:101`) | Opportunity audience | Yes | Forbidden across parts | Correct | None |
| Gorgoneion mission support | `applyGorgoneionMissionSupport` `index.ts:1309` (`gorgoneionMissionSupportCallable.ts:138`) | Reorders the one shared mission deck, which the other part's missions also draw from | No | Silent → fail closed | Minor | Refuse support while more than one group exists |
| Candidate (New Eden) actions | `executeCandidateAction` and `readCandidateWorkspace` (`candidatePathsCallable.ts:151`) | Workspace and actions | Yes | Forbidden across parts | Correct | None |
| BOA reclamation | `chooseBoaMissionReclamationOpportunity` (`boaMissionReclamationCallable.ts:224`) | Opportunity | Yes | Forbidden across parts | Correct | None |
| Scouting and discoveries | `requestScout` `index.ts:44078`; scout results; `playerDiscoveries` (`firestore.rules:1367`) | Chart knowledge | Yes, per-group projection | Forbidden across parts | Correct | None |

## Votes, elections and crises

| Item | File:line | What crosses | Group check | Rules | Severity | Smallest repair |
|---|---|---|---|---|---|---|
| Presidential ballots | `castPresidentialBallot` `index.ts:48017` (electorate only, `48069`) | Votes from every part decide one result | No | Silent → fail closed | Visible | While the fleet is split, accept ballots only from the Dione's group |
| Election tally and office holders | `presidentialElection`, `presidentialOffices` public fields (`memberSession.ts:55`) | The live tally reaches every part | No | Silent → fail closed | Visible (counted with ballots) | Project the tally only to the Dione's group while the fleet is split |
| Election set-up and resolution | `configurePresidentialElection` `47929`, `resolvePresidentialElection` `48114`, `updatePoliticalCapital` `48341` | Facilitator records | Not needed | Allowed | Correct | None |
| President workspace | `recordPresidentActionCommand` `index.ts:47470`; projected to the Dione's group or the President (`memberSession.ts:210`) | Text | Yes, by projection | Forbidden across parts | Correct | None |
| Crisis report | `transitionCrisis` `index.ts:15923` → `crisisReports/current` (`16217`; any member, `firestore.rules:1247`) | Crisis text and affected ship names reach every part | No | Silent → fail closed | Visible | Record an audience (the Dione's group plus the groups of affected ships) and check it in the rules |
| Public civil-unrest grievances | `submitCivilUnrestGrievance` `index.ts:17292` → `civilUnrestPublic/current` (`17307`; any member, `firestore.rules:1296`) | One ship's public grievance reaches every part | No | Forbidden | Visible | Scope public grievances to the grievance ship's group |
| Facilitator crisis responses | `recordApproachingVesselResponse` `16833`, `recordZealotryResponse` `16966`, `recordCivilUnrestResolution` `17144` | GM-only documents | Not needed | Allowed | Correct | None |

## The Admiral and roles that command other ships

| Item | File:line | What crosses | Group check | Rules | Severity | Smallest repair |
|---|---|---|---|---|---|---|
| Wolf-attack defenders outside the attacked part (AEGIS Battle Sheet and command-and-control, Wing Commander fighters, Dione Maliades, P.D.F. escort) | Taking part is decided from fleet-wide `activeVesselIds` (`wolfAttackActiveVesselIds` `index.ts:26155`; used at `28089`, `29535`, `35955`), not from the attack's `targetGroupVesselIds` (`27183`) | Weapons, fighters and command for an attack in another system | Berth only (`30425`), not the attack's group | Forbidden | Visible | A defender's ship must be in the attack's `targetGroupVesselIds` |
| Admiral directives | See Messages | — | Yes | — | Correct | None |
| Admiral's red alert and Stand Down | See Messages | — | — | — | #644 | Owned by #644 |
| AEGIS wing exchange | `exchangeAegisFighterWings` `index.ts:43416` | Inside AEGIS only | Not needed | Allowed | Correct | None |

## Facilitator tools

Facilitators stand at every table, so their direct state edits should stay exempt: partition,
movement, jump adjudication, the `adjust*` tools, kicks and the GM navigation view
(`readFleetGroupNavigation` with `viewerShipId`, `index.ts:18906`). They are not exempt
where their command publishes something to players or records a player's physical action.
Those cases are listed in the other tables: the crisis report, DRADIS contact, the
turn-start announcement, the arrest posse, the VIP Host visit and small-ship docking. The
Wolf console visit follows.

| Item | File:line | What crosses | Group check | Rules | Severity | Smallest repair |
|---|---|---|---|---|---|---|
| Wolf agent console sabotage | `startWolfConsoleVisit` `index.ts:36873` (any active ship, `36950`), `resolveWolfConsoleSabotage` `37051` | Damage to a ship in another part | No | Forbidden (the agent must be at the console) | Visible | Require the target ship to be in the agent's current group |
| Partition, movement and adjustments | `confirmFleetPartition` `19576`, `moveShipToLocation` `21189`, `adjudicateFailedJump` `22900`, `adjust*` | Facilitator edits | Not needed | Allowed | Correct | Keep facilitators exempt |

## What members can read about other ships

| Item | File:line | What crosses | Group check | Rules | Severity | Smallest repair |
|---|---|---|---|---|---|---|
| Member session: resources, damage, unrest, survivors, docking, craft | `memberSession.ts:193` | Only the reader's group | Yes | Forbidden across parts | Correct | None |
| Player roster | `firestore.rules:283`, `704` | Only the reader's group | Yes | Forbidden across parts | Correct | None |
| Fleet plot (DRADIS and map positions) | `readFleetGroupNavigation` `index.ts:18906` | Only the reader's group | Yes (`18951`–`18953`) | Forbidden across parts | Correct | None |
| Wolf attack view | `syncWolfAttackAudienceProjection` `index.ts:27301` → `wolfAttackAudience/current` (any member, `firestore.rules:1191`) | One fleet-wide document with each ship's targets and results | No | Forbidden | Visible | Store `targetGroupId` on the view and let only that group read it |
| Pursuit emergency pause | `publicPursuitEmergencyWindow` (`pursuitEmergencyWindow.ts:74`) | Every part sees the emergency pause, even when only one part reached it | The stored `groupIds` are dropped from the projection | Silent → fail closed | Minor | Show the marker only to members of the listed groups |
| Damage cards | `damageDraws` (any member can list, `firestore.rules:1639`) | Every ship's damage cards. The console shows only its own ship (`src/routes/ShipConsole.tsx:621`) | No | Forbidden | Minor | Limit reads to the GM, or to the drawn ship's group |
| Session events | `events` (any member can list, `firestore.rules:1424`) | Confetti and Commander-address records | No | Silent → fail closed | Minor | Make `events` GM-only |
| Seats | `seats` (any member, `firestore.rules:823`) | Who holds each role on every ship | No | Silent → fail closed | Minor | Members read only their own seat while split |
| Connected-player count | `getSessionPresence` `index.ts:39216` | A fleet-wide count, no ship detail | No | Allowed (no ship state) | Correct | None |
| Game outcome and survivor outcome | Public fields (`memberSession.ts:53`–`54`) | End-of-game result | Not needed | Allowed | Correct | None |
| Press dispatch, ticker and red alert | Public fields (`memberSession.ts:54`) | — | — | — | #644 | Owned by #644 |

## Wolf agents and the Wolf Commander

| Item | File:line | What crosses | Group check | Rules | Severity | Smallest repair |
|---|---|---|---|---|---|---|
| Console sabotage | See Facilitator tools | — | No | Forbidden | Visible | See above |
| Supply sabotage | `submitWolfSupplySabotage` `index.ts:37455` (cover role's own craft cargo, `37603`) | The agent's own cover-role cargo | Not needed | Allowed | Correct | None |
| Homing beacon | `submitWolfHomingBeacon` `index.ts:38187` (actor group `38349`) | Pursuit pressure on the agent's own part | Yes | Allowed | Correct | None |
| Intelligence to the Commander, amnesty offers | `submitWolfIntelligence` `38472`; `createWolfAmnestyOffer` `25242` | Agent ↔ Commander, not part ↔ part | Not needed | Allowed (the Commander is outside the fleet) | Correct | None |
| Commander address | See Messages | — | No | Silent → fail closed | Minor | See above |

## Count

There are **18 player-visible crossings** (Severity **Visible**, excluding #644):
- Lifecycle (3): partition only on confirmation, mid-game joiner placement, replacement
  role.
- Messages (4): P.D.F. relay hand-off to the Press, the Press intake, the turn-start
  announcement, DRADIS contact.
- Resources (3): VIP card, Presidential Visit, Commissar purge.
- Custody (1): shuttle reclaim.
- Personnel (1): detector test.
- Votes and crises (3): ballots and tally, crisis report, civil-unrest grievances.
- Wolf attacks (3): attack defenders, the attack view, console sabotage.

There are **11 minor crossings**. **#644** owns three items, plus the Press console's
reach display. Every other item is correct.

## Recommended slices

Each slice delivers one outcome that can be checked on its own. Behaviour changes to
authority, projection or rules need a failing test first and an independent risk review.

1. **The split takes effect when ships separate.** The server refuses to leave the jump
   phase while any group's ships are in more than one system, so the facilitator must
   confirm the partition. A new member is placed in the group that holds their seat's ship.
   *Check:* a test jumps one ship away and is refused at the phase change until
   `confirmFleetPartition` runs, and a mid-split joiner lands in their ship's group.
2. **Authority follows the part.** One shared admission check for any command that names
   another ship, player or craft: the target must be in the actor's current group, and a
   role console's ship must be the actor's part. It covers role consoles after a taxi,
   replacement roles, shuttle reclaim and holder docking, VIP card hand-over, Presidential
   Visit, Commissar purge, the detector test, Wolf console sabotage, the arrest posse, the
   VIP Host visit, small-ship docking and Gorgoneion mission support. The scout taxi stays
   the only path between parts.
   *Check:* one cross-part attempt per command is refused, and a taxi transfer still
   succeeds.
3. **Wolf attacks stay inside the attacked part.** Defenders come only from
   `targetGroupVesselIds`. The attack view, DRADIS contact and the pursuit emergency marker
   are projected only to the affected group, and the rules deny other groups.
   *Check:* during a split, a member of the other part cannot read the attack view or act
   in the attack, and a member of the attacked part can.
4. **Announcements and public records stay inside their part.** Scope the crisis report,
   public grievances, the turn-start announcement (formal laws to the Dione's group, a
   survivor total per part), election ballots and tally (the Dione's group), and the Press
   intake (P.D.F. hand-off and survivor entries). Make `events` GM-only, and limit
   `damageDraws` and `seats` reads. Land the Press intake after #644, because both edit the
   Press console.
   *Check:* a rules and projection test shows that a member of one part reads none of these
   records from the other part.

## Assumptions (fail-closed readings)

- **Elections and the Presidential Address.** While the fleet is split, they belong to
  the part that holds the Dione.
- **Crisis reports.** They reach the Dione's part and the parts of the affected ships.
- **The Wolf Commander.** The Commander is outside the fleet, so agent-to-Commander
  channels are not a crossing between parts. The Commander's address still goes only
  through the facilitator.
- **The mission deck.** It stays one shared deck, but Gorgoneion support is refused
  while the fleet is split.
- **Facilitator edits.** Direct state edits by facilitators are exempt. Anything they
  publish to players, or any physical action they record for a player, follows the split.
- **Evidence limit.** Severity is based on reading the code, not on a gameplay run. The
  attack-defender item and the "remote console" item were traced through their helpers,
  not reproduced in a test.

## Rules reading: the pursuit emergency pause while the fleet is split (#655)

- **Sources.** Facilitator's Guide v1.1, "Other adjudications" (split fleet) and the
  emergency jump procedure; Player's Guide v1.1, pursuit track. In paraphrase: after a
  split every part tracks pursuit separately and players in different parts may not communicate
  with each other; pursuit reaching 10 ends the game in failure; an emergency jump may be offered
  when it does, and is not required. The rules print no pause; the pause is the console's
  hold while the facilitator decides.
- **Ambiguity.** The rules do not say whether one part reaching 10 ends the game for
  every part, or whether the other part plays on while the facilitator decides.
- **Chosen reading: the whole fleet holds, and the refusal names the paused part.** The
  console already treats one part reaching 10 as the end of the game for everyone:
  declining the emergency jump (or having no ship that can make one) records a
  fleet-wide failure. The decision therefore settles the whole room's outcome, so the
  fail-closed reading keeps every part paused until it is made. There is also one shared
  navigation record: the window is tied to its navigation revision, so a jump or move
  by the other part would invalidate the facilitator's pending decision.
- **What the player sees.** While the fleet is split, the refusal reads "Gameplay is
  paused while the facilitator decides whether to offer an emergency jump to the part of
  the fleet with the …", naming the paused part's ships. The server stores those ships
  on the facilitator-only session root as `pursuitEmergencyPausedShipIds`, written and
  cleared with the root marker; the member projection never copies it. An unsplit fleet
  keeps the original wording. Naming the paused part tells the other part that an
  emergency decision is open, which the ticket accepts as the alternative to admitting
  its commands; the member alarm itself still reaches only the paused part (#648).
- **Not changed.** The pause still applies to every command it covered before; no
  command is newly admitted.
- **Assumption 655-A-parity (supersedes the ship names in "What the player sees").**
  Facilitator's Guide, "Other adjudications" (split fleet), restricts communication
  between the parts of a split fleet. So the other part must not learn which ships are
  paused, their part or their score.
  - **Refusal.** While the fleet is split, the pause refusal names no ships and no
    emergency: "Gameplay is paused for the whole fleet while the facilitator makes a
    ruling." Its details carry `fleetSplit: true` and no ship ids. The client drops ship
    names that an older server still sends. An unsplit fleet keeps the emergency-jump
    wording.
  - **Projection.** The part at risk keeps its marker (#648). Every other member,
    including a member held for placement, gets only `fleetPausedForRulingElsewhere: true`
    from `memberSessionProjection`. `pursuitEmergencyPausedShipIds` stays on the
    facilitator-only root, and the parts at risk stay in the server-only navigation
    authority.
  - **What the player sees.** A banner on every member screen. The part at risk reads
    that it reached pursuit 10, that the facilitator is deciding whether to offer an
    emergency jump, and that the game ends if none is offered. It also reads the printed
    cost: once per game per ship, all fuel spent, the jump drive and half the other
    working consoles damaged, rounded up. The other part reads only that play is paused
    for the whole fleet while the facilitator makes a ruling for another part.

## A Wolf attack on one part: the other part keeps playing (#651)

- **Mechanism.** Declaring an attack restricts the session's one airspace, so
  Coordination actions read the airspace as closed for every part. While the fleet is
  split, a pure fail-closed rule now gives the ships outside the attacked part
  (`targetGroupVesselIds`) their open airspace back (`functions/src/wolfAttackSparedPart.ts`).
  It applies only when all of these hold:
  - the attack is declared and locked, and belongs to the current cycle;
  - its part is well formed, and every ship the action reaches is outside that part;
  - the open-airspace window is live and not paused.

  In every other case the stored phase applies, and any hold stays fleet-wide.
- **Admitted in the spared part.** Every command below is checked against the ships it
  reaches: the shuttle's dock plus its destination or targets, or the players' part.
  - Shuttle movement: departure, transit, retarget and arrival.
  - Transfer-phase work: cargo, shuttle control, service recharge, the Blacksmith,
    Philia, Macaw and Chacau repairs, Boa recycling, the Endeavour upgrade, evacuation,
    Vulcan labour and VIP cards.
  - Scouting-phase work: scout requests, the Hummingbird harvest roll and allocation,
    and the scout taxi courier and transfer.
- **Still refused.**
  - Any of those commands that reaches a ship in the attacked part. A courier or taxi
    into the attacked part waits, and a retarget never points into it.
- **Kept fleet-wide, and why.**
  - Ship moves and jumps (`moveShipToLocation`, `jumpShip`, `jumpSmallShip`,
    `attemptNebulaJump`, `adjudicateFailedJump`) and `confirmFleetPartition`. There is
    one navigation record and one partition. The attack was declared against the target
    part's navigation revision and pursuit, and a jump or partition change by the other
    part can merge it with the attacked part or regroup it, which moves the very part the
    attack holds. The rules give no answer for a jump mid-attack, so it waits.
  - `advanceTurn` and the clock actions (`beginOpenAirspacePhase`,
    `extendAirspaceWindow`, and the emergency pause, which an attack admits only as a
    reasoned facilitator intervention). They drive the one cycle clock that the attack is
    bound to, and advancing would end the attack's cycle for both parts.
- **Closure parking.** While an attack owns the airspace, the ordinary deadline task parks
  nothing. A spared shuttle still in transit when the window closes mid-attack stays in
  transit; its arrival waits, because the spared airspace ends with the window. When
  resolution reopens the airspace, the session write schedules a due closure task, and
  that task parks it at the original deadline (`airspaceClosureTaskHandlers.test.ts`).
  `advanceTurn` repeats the same parking as a catch-up.
- **Pre-existing, not changed.** A restricted airspace reads as Team Phase
  (`phaseFromTurnPhase`), so during any Wolf attack, split or not, Team-phase actions
  such as maintenance are admitted in every part. This predates the fleet split and is
  outside #651.
