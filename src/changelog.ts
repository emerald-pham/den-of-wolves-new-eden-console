import { APP_VERSION } from './version';

export interface ChangelogEntry {
  readonly version: string;
  readonly changes: readonly string[];
  /** Prompt IDs whose player-facing changes are described by this release. */
  readonly implementationPrompts?: readonly (number | string)[];
  /** Reproducible implementation-plan progress at this release boundary. */
  readonly implementationProgress?: {
    readonly completed: number;
    readonly total: number;
    readonly percentage: string;
    readonly done: number;
    readonly partial: number;
    readonly active: number;
    readonly missing: number;
    readonly blocked?: number;
  };
}

/** Release notes written for the people playing and facilitating the game. */
export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    version: APP_VERSION,
    implementationProgress: {
      completed: 738, total: 751, percentage: '98.27%',
      done: 738, partial: 5, active: 0, missing: 8, blocked: 0,
    },
    changes: [
      'The facilitator\'s replacement panel, now headed Facilitator replacement roles, no longer lists players who were kicked from the session unless their escape record needs repair, and a replacement role a kicked player still held can now be given to someone else. Kicking a player now ends their Friend pairing, and their Friend\'s loyalty card is removed. A Macaw repair that would go over its limit of two consoles on a ship or two ships each cycle now says its allowance is used, and the unreadable escape record message that said an action is held now says to try the action again after the facilitator repairs the record.',
      'When your previous station is no longer available and a reconnect limit keeps the console offline, the notice saying so now also counts down, in seconds, to when the console tries to reconnect by itself. Revoking facilitator access in Settings now releases every facilitator console this browser holds in the session you are viewing, and you become a player again there. The exception is a facilitator console still connected in another tab of this browser: it can stay, keeping you facilitator, when the tab you revoke from still holds its own.',
      'Large text: with 200% text on a phone held upright, notices now sit below the session code and Settings wherever the screen has room, instead of over them; the facilitator\'s Settle boarding fields read larger; and Failure state takes its own row in the facilitator\'s status. Most unavailable buttons no longer fade: their labels read more clearly and they show a dashed edge. The survivor population and unrest alerts now open at their title, even where Dismiss is a scroll below. After you send a fleet note, its reply is brought back into view for up to a minute if the console above it changes size.',
      '738 of 751 planned items are complete in the catalog snapshot used to build this release (98.27%).',
    ],
  },
  {
    version: '0.6.3',
    implementationProgress: {
      completed: 738, total: 751, percentage: '98.27%',
      done: 738, partial: 5, active: 0, missing: 8, blocked: 0,
    },
    changes: [
      'When too many reconnect requests reach the fleet link, the wait notice now counts down to when the console tries again by itself. If the fleet link could not confirm a P.D.F. news relay, relaying the unchanged draft again cannot post it twice, even after a reload, and a relay still on its way when you return to the console shows its outcome there. A note\'s notice now shows just below the Send note and Refresh notes buttons. A facilitator who reloads right after joining can now still reach the facilitator console once the console reconnects, if the server accepted the join.',
      'Facilitators can now assign a replacement role to a player whose reconnect is pending, even when their station record is out of date. The facilitator console can now name more of what holds a Wolf attack range: an AEGIS damage or upgrade record or a player\'s escape record it cannot read, a launched craft or wing whose launch choice or custody is not on record, a support choice that no longer matches its craft or its Wolf target, or players sharing the Gorgoneion Captain role.',
      'Shuttle repairs, console recharges, Boa recycling, Highwall mining and Endeavour field upgrades refused because the shuttle isn\'t fuelled now say so, and the Macaw\'s dismantling panel says why it can\'t dismantle once its allowance is used or a second ship needs fuel. A single-player demo started on this version gives you control of the shuttles your role owns, such as the Icebreaker Engineer\'s Blacksmith. When a crew escape record can\'t be read, most refusals it causes now say the facilitator can fix it with Repair escape record, and if it blocks a replacement role, the replacement panel tells the facilitator whose record to repair.',
      'Large text: at 200% text, corner notices, shuttle menus, Wolf receipts and the Settle form keep whole, readable words; the facilitator\'s compact Fleet DRADIS hides contact names on a small plot until you Zoom, instead of splitting them; the survivor population and unrest alerts can be scrolled to their Dismiss button on a phone held sideways; and when an amnesty record can\'t be read, the panel no longer also says there is no offer. On a phone held sideways, the facilitator\'s reconnect wait notice opens with its wait line in view and, with the console scrolled to the top, clear of the game status.',
      '738 of 751 planned items are complete in the catalog snapshot used to build this release (98.27%).',
    ],
  },
  {
    version: '0.6.2',
    implementationProgress: {
      completed: 738, total: 751, percentage: '98.27%',
      done: 738, partial: 5, active: 0, missing: 8, blocked: 0,
    },
    changes: [
      'Fleet notes and P.D.F. news relays: if the fleet link drops while a note or relay is on its way but the server\'s reply still arrives, the console clears that draft (and a relay shows as relayed), so sending again cannot post it twice. If a note\'s or relay\'s reply is lost or cannot be confirmed, the console says it may not have been sent. Once it has said so, sending it again unchanged will not post it twice, even if the member\'s role ends meanwhile, and, for a relay, after leaving the console and coming back without reloading; the relay also keeps its Press choice. If the server reports a problem with a relay, the console says so and keeps the draft. An edited draft waits until the earlier one is sent unchanged, and the console quotes it. A facilitator whose access expires while joining the game as facilitator, or who revokes it while that join is still waiting offline, no longer ends up with the facilitator console; renewing access during a join, without revoking it, keeps the join.',
      'A player who uses Leave session or Settings Disconnect no longer keeps a shuttle they hold if its ship is destroyed while they are away: it docks at another ship instead of staying with them, or is lost with its ship, and Settings tells a shuttle holder so before they disconnect. The facilitator console now says what holds a Wolf attack range (an AEGIS maintenance record or a support state it cannot read, or two players sharing a Miner, Recycler, P.D.F. Colonel or Dione Engineer role, each shown as connected or reconnect pending) and names every support holder a range waits on.',
      'In the first cycle, before anyone has begun maintenance, an engineering shuttle can now repair its first ship and Highwall and Endeavour can use their unfuelled actions, instead of failing with \'Another command won this update\'.',
      'If the console reloads too often and the fleet link briefly refuses to reconnect it, the console stays in session, shows a notice for the whole wait that no reload is needed, and reconnects by itself when the wait ends.',
      'A facilitator who joins just after opening the app now reaches the facilitator console, instead of being offered the join again after the server had already accepted it.',
      'Large text: on a phone, the Jump Drive\'s DESTINATION LOCKED badge now wraps onto two lines instead of being cut off, and the Wolf Commander\'s, captains\' and facilitator\'s amnesty panels show their whole choices and words without scrolling sideways.',
      'Facilitators: on a narrow phone, the Settle boarding form\'s headings now wrap inside the Wolf attack hold instead of running past its edge.',
      '738 of 751 planned items are complete in the catalog snapshot used to build this release (98.27%).',
    ],
  },
  {
    version: '0.6.1',
    implementationProgress: {
      completed: 738, total: 751, percentage: '98.27%',
      done: 738, partial: 5, active: 0, missing: 8, blocked: 0,
    },
    changes: [
      'Large text: on a phone, the Jump Drive\'s DESTINATION LOCKED badge moves below its title instead of splitting the title\'s words.',
      'Crew whose role has no ship of their own now see that a ship in another part of the fleet has its position, fuel and damage unavailable, instead of 0000; a few more screens name consoles, ships, roles and Wolf contacts by their printed names and no longer say \'fleet group\'.',
      'Refusals for the Deep Nebula jump and the Station Reactor now say first when you are outside that ship\'s crew or part of the fleet, and a repeated escort choice or scout taxi message returns its first result.',
      'Facilitators: a Wolf attack range that is waiting now names the support holders it waits for and whether each is connected, says what the server does when an offline operator\'s seat is released, and shows when a range is held because a support choice recorded for it cannot be read. An attack no longer stops when AEGIS ran no maintenance that cycle; its weapons count as uncharged.',
      'Fleet notes: if the reply to a note was lost while the console was waiting to resume after you returned to it, the console now says the note may not have been sent, and sending it again repeats the same request. The Wolf Commander\'s and captains\' amnesty panels no longer flash an error when the session changes mid-load, and a facilitator who reloads right after joining is still linked as the facilitator.',
      '738 of 751 planned items are complete in the catalog snapshot used to build this release (98.27%).',
    ],
  },
  {
    version: '0.6.0',
    implementationProgress: {
      completed: 738, total: 751, percentage: '98.27%',
      done: 738, partial: 5, active: 0, missing: 8, blocked: 0,
    },
    changes: [
      'A refused scouting request now says why: the system is out of the scout\'s range or its request for this cycle is already used, the fleet is paused, or the shuttle is docked with another part of the fleet. A mutinous ship\'s refused actions now say the ship is in mutiny instead of a generic retry message.',
      'The scouting console now says when a fleet pause, or a shuttle away with another part of the fleet, closes a new request. A request whose outcome was unknown can still be retried during a pause, and an exact retry of a request recorded before its window closed returns the recorded result instead of a refusal.',
      'More player messages now say "facilitator" rather than "GM": the candidate request recovery notes, and a Commissar purge held by an undismissed alert.',
      'A player whose station was taken while they were reconnecting is now sent to station select, instead of being left on a read-only console.',
      'Large text: the DRADIS emergency hold line no longer runs under ZOOM, and shuttle, Fighter Wing and away-mission panels keep words whole and buttons at full touch size on phones. On phones the Vulcan, Gorgoneion and Warrior command channels and the Jump Drive power label keep words whole too.',
      'Facilitators: when a stored boarding record can\'t be read, you can now settle the boarding from the battle table\'s result so the Wolf attack goes on. The form shows each ship\'s and craft\'s Security Teams checked against what they committed, and asks ARE YOU SURE? before it settles.',
      '738 of 751 planned items are complete in the catalog snapshot used to build this release (98.27%).',
    ],
  },
  {
    version: '0.5.99',
    implementationProgress: {
      completed: 738, total: 751, percentage: '98.27%',
      done: 738, partial: 5, active: 0, missing: 8, blocked: 0,
    },
    changes: [
      'Timed actions now follow the cycle clock even before the facilitator advances the cycle. Once the Coordination window closes, player ship jumps (including a failure-based emergency jump), Deep Nebula attempts, small-craft jumps, Voyage 33-0 jumps and the AEGIS Press unlock are closed. Once the Team clock runs out, player Team Phase actions (maintenance, VIP card draws and rerolls, fighter builds and wing exchanges) are closed, even during a Wolf attack in the Coordination Phase, and Voyage 33-0 docking closes too unless a Wolf attack is holding movement. Each console disables the control and says which window closed.',
      'Shuttle cargo transfers, service shuttle recharges, scouting requests, Hummingbird harvest rolls and Vulcan Additional Labour now close when the Coordination window ends, even before the facilitator advances the cycle. Each console says why beside the closed control. A request whose result was uncertain can still be retried exactly.',
      'Console repairs (including the Ally and both Repair Drones), Macaw dismantling, Boa recycling, Endeavour field upgrades, Capybara cargo transfers and service recharges stay available while the facilitator holds the clock with Coordination time left, and close with their reason once that time is gone. Before Coordination opens, Macaw dismantling says when it opens. While gameplay is paused for an emergency jump decision, every console it pauses closes and shows why, now including Highwall mining, the Wolf Agent Detector, small-craft jumps, Gorgoneion mission support, Wolf attack aftermath choices, same-table trades and the facilitator\'s Voyage 33-0 jumps. A request whose result was lost can still be retried exactly.',
      'Every countdown and airspace check now uses the server\'s time, like the Wolf attack deadline: the airspace timers and clearance, shuttle departures and arrivals, ship and shuttle actions in Coordination or Team Phase, the fleet alert cooldown, the jump-drive integrity lock, Voyage 33 and Wolf amnesty deadlines. A device clock that runs slow no longer shows extra time. While the shared clock is held, an attack deadline also shows the time that was left when the hold began.',
      'Boarding defence can now use the Security Teams aboard craft docked at the boarded ship: the crew picks how many from the ship and from each docked craft, survivors and losses stay with the craft they came from, and the attack results say whose teams rolled and were lost.',
      'Ship, shuttle and console effects, role briefs, away-mission tasks and the facilitator\'s Wolf clue instructions are reworded in plain language, with the same rules. Away missions already under way keep working after the update; their task list takes the new wording at the mission\'s next step, and a role brief issued before the update keeps its earlier wording until the role is assigned again. Wolf clue records from earlier games still show.',
      'Facilitator records now name Wolf ships, damaged consoles, the people behind each automatic procedure and each fleet note\'s author, and print every procedure\'s choices and results by name, with stores, dice steps and damage cards summarised. Dismantling requests name the craft and console. Fleet messages and the pursuit track speak of the ships travelling with you, your part of the fleet or the whole fleet instead of a group. A P.D.F. relay confirms who received it, and the Capybara\'s roles read cleanly wherever they appear, with the ship named once on their consoles. The Wolf amnesty offer, Repair Drones results and New Eden candidate paths name ships, craft, consoles and results in words, and small-craft Jump Drive readings name their docked host.',
      'Player screens, the fleet ticker and server messages now say "facilitator" rather than "GM". Fleet ticker entries sent before this update keep their earlier wording.',
      'Facilitators running a Wolf Cult: a replacement role, a death or a mutiny that moves the Wolf agent\'s role now updates the leader\'s card for you; re-send the Wolf Cult intel only after the Wolf agent is renamed.',
      'After a reload or reconnect, the Endeavour research panel, the small-craft Jump Drive workspace and the Deep Nebula long-jump panel say they are waiting for the live session and load by themselves once the fleet link returns. Research choices stay closed until then. A small craft whose movement projection could not load now offers Refresh. On a narrow screen with large text, each research cost reads as a whole word.',
      'With large text on a phone, the private loyalty cards fit the screen and keep their words whole, including long agent names. The Wolf Cult card\'s heading and code word grow with the text. The facilitator\'s Wolf Cult form and the Wing Commander\'s Combat doctrine cards, doctrine notice and craft cards show at a readable size. On the facilitator\'s phone, each small ship\'s host-ship choice stays inside its card and shows the whole choice. Every drop-down list now keeps a full-size touch target on iPhone and iPad, with a matching arrow, and the Boa\'s Scrap Strike target choice shows its whole choice with large text.',
      'On a narrow phone with large text, the permissioned dismantling panel keeps its words whole and no longer hides part of itself, the Gorgoneion Captain\'s brief no longer scrolls sideways, and small-craft Jump Drive readings are no longer cut off.',
      'Facilitators: on a narrow phone with large text, the Voyage 33-0 controls keep their words whole, the sabotage alert stays on screen (on short screens too) and the Wolf action receipt keeps its labels whole. On a phone with large text, the Fleet DRADIS keeps its label, coordinates, clock and compass off the globe, keeps every ship and docked craft name whole inside the plot and shows each perspective button in full. The Fleet DRADIS now hides the console behind it, and in landscape with large text it keeps Close DRADIS and its readouts clear of the globe and of each other.',
      '738 of 751 planned items are complete in the catalog snapshot used to build this release (98.27%).',
    ],
  },
  {
    version: '0.5.98',
    implementationProgress: {
      completed: 738, total: 751, percentage: '98.27%',
      done: 738, partial: 5, active: 0, missing: 8, blocked: 0,
    },
    changes: [
      'Ships, roles and people now read by their printed names everywhere. Away missions, mission cards and facilitator records name people by their name or role, ships by their printed names and missions by their system, and fleet messages speak of your part of the fleet or the whole fleet. Crew on an away mission see their own part of the fleet by its ships.',
      'Facilitators: fleet groups now go by their ships, such as "Part with AEGIS and Dione" or "Whole fleet", instead of an id like "FLEET-1", on the starmap, in mission and Wolf-threat controls, at the pursuit emergency and in the debrief.',
      'Every Wolf attack deadline now also shows how long is left, such as "9 min left" or "under a minute left", for players and the facilitator. It reads "deadline reached, awaiting the server" once the time is up, and names the hold while the clock is held.',
      'The Wolf Cult leader\'s card now names the other Wolf agent by name and role instead of a code, and scout taxi notes name the ship they came from.',
      'Facilitators running a Wolf Cult: after this update, re-send the Wolf Cult intel once, so the leader\'s card names the other Wolf agent. The delivery form now shows the intel last delivered and starts from it; before you send, check the form against "Delivered Wolf intel". A mutiny that moves the agent\'s role updates the card for you.',
      'Large text reads better across the consoles. Words no longer break mid-word on the replacement station, the facilitator\'s fleet groups and starmap, ship sections or the AEGIS stores. The rank badge, role cards, console headers and role briefs stay on screen. Back controls show whole in short landscape. The Fighter Wing\'s away notice is easier to read. In Safari, the keyboard can scroll the ration table.',
      'Facilitators: the P.D.F. news relay record now names each relay\'s part of the fleet by the ships it held when the relay was sent, so a later regroup no longer changes it. Relays sent before this update keep the current naming.',
      '738 of 751 planned items are complete in the catalog snapshot used to build this release (98.27%).',
    ],
  },
  {
    version: '0.5.97',
    implementationProgress: {
      completed: 738, total: 751, percentage: '98.27%',
      done: 738, partial: 5, active: 0, missing: 8, blocked: 0,
    },
    changes: [
      'An attack no longer stalls on an Admiral or Executive Officer whose fleet link lapsed: their locked dice can be released, and the boarding AEGIS and Pallas rerolls and the Enriched Warheads choice go on without them. The GM console now names whom a boarding AEGIS reroll waits for and how to move it on.',
      'A Wolf boarding or targeting no longer waits for a player whose fleet link lapsed: their Commander lead, shuttle relocation, Militia dice, rerolls, Enriched Warheads and Command and Control go unused, and every player and the GM console read which choice was lost and why. For now, a lapsed crew\'s defence defaults to every available Security Team.',
      'Facilitators: the GM console now says when a Wolf attack range waits for an offline operator to assign support hits, and its AEGIS weapons list shows the ranges where the weapons fired.',
      'Every Wolf attack screen now shows times as your local clock time, including deadlines, committed results and the DRADIS. "Committed" and "Resolution committed" show when the resolution actually committed. Results name their source and target ship instead of internal ids, the facilitator\'s attack lines name the step, and the attack status keeps whole words on a narrow phone with large text.',
      'A role console or shuttle console for a ship you are not aboard now says its systems, jump drive, stores, fighter wings, maintenance (including the VIP Host reroll), command records and craft readings are unavailable from where you are, and what brings them back, instead of showing printed values. The P.D.F. Escort Wing and Maliades launches are offered only while you are aboard their host ship, and otherwise say where the launch is ordered from. An elected President keeps their office wherever they are in the fleet. The Press shuttle shows a held late joiner the same closed Press card as the Press screen. On a wide screen with enlarged text, role names stay inside their cards.',
      'A player carried to another part of a split fleet now sees, at the top of their console, which ship they are aboard and where it is, and that their own ship\'s fuel and damage are unavailable there. When the parts rejoin, their console shows their own ship again. A shuttle console whose craft is not docked, and the union console, now say why their DRADIS has no ship instead of showing another ship. A player waiting to be placed who opens the Press directly sees why it is closed.',
      'While the fleet is split, a Fighter Ace aboard a Refinery 124 that the Wolves are not attacking no longer sees the other part\'s attack. A fighter commander is told only what their own part of the fleet holds, and what Fighter Ace permission needs: Refinery 124 in their part, with a connected Fighter Ace aboard. With large text on a phone, the AEGIS fighter bays and the Fighter Ace permission panel stay on screen.',
      'On phones with large text, the header\'s session code, the Wing Commander\'s craft cards, the Roles airspace banner and the zoomed DRADIS attack readout stay on screen and readable. The President\'s office and the Dione President console stay within the screen, keep whole words and show the whole chosen ship and record type, and the election office title, the Escort Wing and Maliades launch status lines, the changelog and the private brief keep every word in view. The ration table marks the edge where more columns are out of view, "If Damaged" reads more clearly, and the DRADIS no longer covers a replacement station. In short landscape, the private brief\'s Back to stations shows in full when it takes focus.',
      'Facilitators: on phones with large text, the GM instances list keeps whole words, and another GM\'s Kick button moves below their card. The P.D.F. relay record names each part of the fleet by its ships, and says it is checking instead of "no relay" while it loads.',
      '738 of 751 planned items are complete in the catalog snapshot used to build this release (98.27%).',
    ],
  },
  {
    version: '0.5.96',
    implementationProgress: {
      completed: 738, total: 751, percentage: '98.27%',
      done: 738, partial: 5, active: 0, missing: 8, blocked: 0,
    },
    changes: [
      'Facilitators: the GM console shows the live Wolf attack again once an attack reaches its force field and targeting steps; since about 4 October it had gone blank there.',
      'A Wolf attack range no longer waits for an Admiral or Executive Officer who has released the AEGIS console, or who has lost their fleet link and not reconnected within about a minute. The range goes on without the AEGIS weapons, and the fleet, and the operator when they return, read why. While a range waits for an offline operator, the GM console says whom it waits for.',
      'When the facilitator clears the cycle briefing, players\' consoles now usually leave the hold within a second, instead of on their next check up to five seconds later. A console whose fleet link stalled while it waited now leaves the hold within about 20 seconds, instead of over a minute.',
      'Coming back to the console during play shows Reconnecting instead of Offline while it reconnects, and the fleet notes stay on screen with your unsent note and your place in it; their buttons wait until the reconnect finishes. On a stalled fleet link the console stops waiting for the server after 15 seconds and tries again, instead of waiting over a minute before showing Offline, and after a long outage it is back in the session about 10 seconds after the fleet link returns.',
      'A player cast just before the game starts now sees their ship\'s navigation from the first cycle, without waiting for someone else to reconnect. A player given a replacement role now crews that role\'s ship, so their navigation, chart and place in the fleet follow the role they hold straight away.',
      'A player who has died, or who now commands the Wolf armada, no longer sees the ship positions, last jumps, shuttle movements or New Eden candidates of the part of the fleet they left, and is no longer told when it launches a shuttle. Their station and their DRADIS say why they show no ship positions, and the DRADIS no longer marks a ship at its centre.',
      'A player carried to the other part of a split fleet by a scout taxi now sees the chart and ship log of the ship they are aboard, and their console and its DRADIS say their own ship is not in that part of the fleet. Craft captains now get their host ship\'s part details.',
      'When the facilitator confirms a split, a scout taxi carries crew between parts, or someone new joins a split fleet, everyone sees the New Eden candidates their part of the fleet has found, and no one loses the candidate panel until the next move. Ring work by the rest of the fleet no longer makes your part of the fleet\'s New Eden choices stale.',
      'A player who takes the Press after the game has started now receives the Press Officer\'s private brief, and taking the Press again shows the brief link without reloading. On the Press console, Back to Independent Stations now keeps the Press, so the Press Officer can reach their private brief; Release the Press is its own button.',
      'Facilitators can now share, hand off and drop the main and assistant facilitator roles during casting; the request no longer fails. A facilitator can pick up a main or assistant role that nobody holds, for example after a facilitator leaves, and only the facilitator holding a role can share it or hand it off.',
      'Facilitators can now see the P.D.F. Colonel\'s news relays in the GM console; the record no longer reads as unavailable, as it had since it was added on 5 November. Facilitators no longer see a false "fleet service is temporarily unavailable" notice when another facilitator joins while the GM console is opening, and the Wolf Commander and captains no longer see it when the session changes while their amnesty record loads.',
      'With enlarged text on narrow phones, maintenance actions, ration and system notes, and the pursuit tracker\'s distance keep their words whole. On the private briefing page, Back to stations and Return to station catalog now grow with enlarged text.',
      '738 of 751 planned items are complete in the catalog snapshot used to build this release (98.27%).',
    ],
  },
  {
    version: '0.5.95',
    implementationProgress: {
      completed: 738, total: 751, percentage: '98.27%',
      done: 738, partial: 5, active: 0, missing: 8, blocked: 0,
    },
    changes: [
      'A player who joins before casting now sees their private role brief (and a replacement Wolf Commander their targeting dice) as soon as it is dealt, without reloading.',
      'The Press Officer can now open the private brief dealt at the start of the game from their Roles screen.',
      'The console flickers offline less: reloading it or coming back to it during play now shows one brief reconnect at most, instead of several.',
      'Consoles no longer try to open the airspace while a Wolf attack holds it, and consoles left open from one Wolf attack to the next now show the new attack from its first step.',
      'Removing a player no longer stops the other crews\' ships from working for the rest of the game. Changing the player count after assigning roles no longer blocks new players from joining, and a player moved to a role on another ship before the game starts now begins on that ship.',
      'Large text and small phones: ship cards, starmap notes, Jump Drive help and ruling notes keep whole words, pursuit\u00a010 reads clearly red in both destination lists, and stacked notices start below the header.',
      'The held-briefing GM sign-in matches Settings, says plainly when a password is not accepted, clears the field, and keeps focus and the transmission in view.',
      '738 of 751 planned items are complete in the catalog snapshot used to build this release (98.27%).',
    ],
  },
  {
    version: '0.5.94',
    implementationProgress: {
      completed: 715, total: 751, percentage: '95.21%',
      done: 715, partial: 15, active: 0, missing: 21, blocked: 0,
    },
    changes: [
      'Consoles explain more of the rules where you meet them. The census says when a ship is in mutiny and cannot act until the facilitator installs a new captain. The emergency jump states its cost beside the button and why it is open. The pursuit tracker counts the points left until 10, explains how the track moves and says the facilitator decides at pursuit 10. The Deep Nebula loss screen explains Nebula preparation.',
      'Refused commands give their specific reason, such as the pause at pursuit 10, instead of general phase text.',
      'At pursuit 10 each ship of the caught part of the fleet can make its own emergency jump, and each destination shows the pursuit that ship would have after the jump. If a caught ship that cannot jump remains once the last other caught ship has jumped, the game ends at once. A ship whose emergency jump lands on the Level 5 Survivable Planet stays at pursuit 10.',
      'During a Wolf attack, the attacked part of the fleet sees each Wolf contact card once the attack is declared, and every die rolled at a range once that range is locked, with the fighters each roll destroyed and the damage a Maliades die did to the Maliades. The AEGIS range view states each weapon\'s dice, the mark it needs and its damage, and why a weapon is not offered.',
      'A facilitator ruling on a ship\'s counters can carry a note to that ship\'s crew, shown beside the counter, with the survivors a population ruling moved.',
      'A console no longer stops updating for the rest of a cycle after a phase change, and the fleet position panel shows where your part of the fleet is after a jump and recovers on its own.',
      'A captain\'s consent to a Commissar purge now holds through changes to the ship\'s resources and damage, and ends when that ship\'s unrest or survivors change or the cycle ends. Consent to dismantling no longer lapses when something unrelated changes in the fleet, and lasts until the cycle changes.',
      'With enlarged text on phones, words stay whole and inside their panels across the facilitator console, dialogs, the replayed transmission, the grievance form and the candidate panel.',
      'The Deep Nebula loss and escape screens show their readouts as amber labels over cyan values, and Deep Nebula text is more openly spaced. On phones the facilitator\'s replacement actions have narrower padding. At every text size, the facilitator\'s lost-craft alerts open with an amber heading line, critical alerts read their remedies as sentences, receipt group headings sit a step below the panel title, and the election buttons use the console type.',
      'Facilitators: each part of the fleet\'s card on the starmap shows its pursuit receipt and its notes, read only. A typed ruling note is no longer lost when a ruling is refused, expired command text returns to its form, setup warns about an unplaced Wobbly or Ally, a split electorate needs your confirmation, and a crew\'s broken escape record can be repaired from the replacement panel. After you confirm positions, the notice names any away mission arrival a regroup retired, and why.',
      'Capybara Recycler: if a regroup clears your Boa mission choice, the Boa panel says so and why.',
      'A held cycle briefing now tells players that the facilitator releases it. The facilitator keeps the control to clear it even after their device\'s GM access lapses, and can sign in to GM access again from the held screen.',
      'Every device, each player\'s, the Commissar\'s, every captain\'s and the facilitator\'s, reloads to this version before play continues: choose Apply update, then Reload console. Until it reloads, a console on 0.5.93 shows no Wolf attack panels during an attack, and an Executive Officer on 0.5.93 cannot lock the dice, so the attack waits. A dismantling proposal pending at the update needs a decline and a fresh proposal. If the Commissar\'s Purge stays "Waiting" while the captain sees Consent recorded, the captain consents again. A candidate panel on the old version stays blank until it updates.',
      'Facilitators: a craft on a ship whose captain was swapped under 0.5.91 may still list its old owner. The current owner presses Reclaim control, or you hand the craft off.',
      '715 of 751 planned items are complete in the catalog snapshot used to build this release (95.21%).',
    ],
  },
  {
    version: '0.5.93',
    implementationProgress: {
      completed: 715, total: 751, percentage: '95.21%',
      done: 715, partial: 15, active: 0, missing: 21, blocked: 0,
    },
    changes: [
      'Each ship\'s Deep Nebula die is now rolled in the open. Your part of the fleet sees the face each of its ships rolled and what it did, on the Deep Nebula panel and in the debrief. Only the fleet\'s Nebula preparation stays hidden until you jump.',
      'The Deep Nebula panel, the scout report and the debrief explain Nebula preparation: each scouting mission flown into the nebula adds 1 to every ship\'s roll there, so scouting it before the fleet jumps matters.',
      'A crew whose ship is lost in the Deep Nebula sees on its loss screen the face it rolled, the mark it needed and why it fell short, and still sees it after a reload.',
      'The Deep Nebula panel\'s labels are larger and grow with enlarged text.',
      'Facilitators see every Deep Nebula die face in the debrief as soon as it opens, not only after the session closes.',
      'A player waiting for the facilitator to place them while the fleet is split sees no Deep Nebula results from any part of the fleet, in the debrief too.',
      'Facilitators: a debrief recorded before this update keeps its Deep Nebula die faces for the facilitator only.',
      '715 of 751 planned items are complete in the catalog snapshot used to build this release (95.21%).',
    ],
  },
  {
    version: '0.5.92',
    implementationProgress: {
      completed: 715, total: 751, percentage: '95.21%',
      done: 715, partial: 15, active: 0, missing: 21, blocked: 0,
    },
    changes: [
      'A craft left with nobody aboard a destroyed ship, when no ship in its part of the fleet can take it, is now lost with that ship instead of stopping the next Team Phase. Consoles in that part of the fleet say which craft were lost and why.',
      'A riot, a hazard at the start of a cycle, a failed jump\'s damage and a Nebula jump are refused before any die is rolled when a craft or crew record would stop a ship from being lost, so no roll is spent or revealed.',
      'The cycle now advances past the airspace deadline while a craft is held by the crew of a lost ship. That craft stays with its holder, and the other craft park as before.',
      'Facilitators can clear every Wolf attack hold caused by a craft record from Shuttle control, Union craft included. Reclaim control leaves a craft with no holder when nobody holds its owner\'s role, and Re-check attack releases a held attack once its cause is fixed.',
      'AEGIS dice locked before the Battle Sheet changed hands are assigned by its current operator, with nothing rolled again. When nobody holds the Battle Sheet, the facilitator\'s Release range resolves those dice with no targets, and the facilitator console names an operator who is away or offline and how a replacement role frees their seat.',
      'With no Executive Officer seated, the Admiral\'s AEGIS Battle Sheet commands are no longer refused by the console before they reach the fleet link.',
      'Range consoles name each Wolf contact by the ship it is attacking, say that Wolf ship types and damage are not shown yet, and report a range the facilitator released with no damage.',
      'When the fleet splits, each part\'s pursuit now follows its own distance from 0000, and destroyed ships and ships that have left the fleet no longer count toward how far it has fled. If a split leaves a part at pursuit 10, the facilitator decides straight away whether to offer it an emergency jump. The pursuit tracker says why your part of the fleet\'s pursuit last changed.',
      'After another device takes over the facilitator console, it no longer shows the previous device\'s records, and a late answer to an earlier command cannot bring them back.',
      'The facilitator console keeps automatic procedures and facilitator rulings in separate receipt lists, each ruling with its choice and result. It also lists craft lost with destroyed ships and how to return a craft held by crew of a lost ship, and its attack summary says Command and Control had no targets instead of naming a missing Executive Officer.',
      'After a station loss, the station chooser makes room for the notice, so at the standard text size on phones and desktops every station can be scrolled clear of it. An action queued after the loss says it was not completed, and a station claim answered after you left a session no longer warns in the session you are in now.',
      'Facilitators: reload every facilitator console once this update has finished, and again if the receipt lists stay empty. A fleet already split before the update keeps each part\'s pursuit as it was until those parts rejoin.',
      '715 of 751 planned items are complete in the catalog snapshot used to build this release (95.21%).',
    ],
  },
  {
    version: '0.5.91',
    implementationProgress: {
      completed: 715, total: 751, percentage: '95.21%',
      done: 715, partial: 15, active: 0, missing: 21, blocked: 0,
    },
    changes: [
      'When ships separate, the facilitator confirms the new parts of the fleet before the next cycle, and new or replacement crew join the part their ship is in.',
      'A ship that rejoins part of the fleet at a mission system that part has already reached no longer stops the cycle from advancing; that part keeps its one mission there.',
      'While the fleet is split, Press dispatches, the Admiral\'s red alert, announcements and public records such as crisis reports, grievances, laws, elections, damage cards and seats reach only your own part of the fleet, and the Press desk shows which ships that is.',
      'While the fleet is split, a Wolf attack is fought and seen only by the part it attacks. The other part keeps playing during the attack: its shuttles, cargo, scouting and Hummingbird harvests go ahead.',
      'While the fleet is split, commands that name another ship, player or craft work only inside your own part of the fleet; a scout taxi is the only way across.',
      'A player who joins while the fleet is split waits for the facilitator to place them and then hears only their own part of the fleet. Until then the Press station shows as closed and says why.',
      'While the fleet is split, refusals name the part of the fleet they concern, and the facilitator\'s attack summary, DRADIS contact control and cycle control say which part they affect.',
      'At pursuit 10 every console, the pursuit tracker included, says why play is paused, whether an emergency jump has been offered, what it costs and when the game ends; the other part of a split fleet hears only that a ruling is under way elsewhere. Your part of the fleet is named by its ships, a player waiting for a place is told why, and a part without the AEGIS is told why it fights without the Battle Sheet.',
      'A full Base game was played again on this release, and every ship mutiny in it was recovered with a new captain from that ship\'s own crew, who then played on.',
      'Updates now land in a safer order, with the console last, and each release checks that every server action it needs is in place.',
      'Facilitators: if your fleet is split while this update lands, ask everyone to reload their console once it has finished.',
      '715 of 751 planned items are complete in the catalog snapshot used to build this release (95.21%).',
    ],
  },
  {
    version: '0.5.90',
    implementationProgress: {
      completed: 714, total: 751, percentage: '95.07%',
      done: 714, partial: 11, active: 0, missing: 26, blocked: 0,
    },
    changes: [
      'Pursuit now follows the rules: it changes once for each fleet group that jumps, by how far the group has travelled from 0000, so a fleet that lingers can be caught.',
      'A full Base game and a full Capybara expansion game each play from setup through the ending and the debrief in one session, including the Deep Nebula loss and success.',
      'A Wolf attack that cannot continue now shows the facilitator what is blocking it and how to fix it, and a craft aboard a destroyed ship parks on the nearest surviving ship of its fleet.',
      'The facilitator can deliver any mission reward that has no ship left to take it, and an ending reached by several routes explains every route in the debrief.',
      'Returning players get back into their station reliably, the station chooser links keep working while a station-loss notice is shown, and a facilitator release clears the old seat.',
      'Base games no longer count the expansion Capybara in their survivor reports.',
      'Console text uses a crisper monospace font on Apple devices, faction blue text is easier to read, and dialogs and the AEGIS console fit enlarged text.',
      'With no Executive Officer seated, the Admiral now fires the AEGIS weapons, uses Command and Control and enriched warheads, and takes the AEGIS boarding reroll in Wolf attacks.',
      'A Wolf attack no longer waits for a Wing Commander, P.D.F. Colonel, Dione Engineer, Admiral, Executive Officer, Icebreaker Miner or Capybara Recycler who has been given a new role, nor for a Highwall or Boa held by anyone other than its Miner or Recycler.',
      'The election controls on the facilitator console now look right without opening the election screen first.',
      '714 of 751 planned items are complete in the catalog snapshot used to build this release (95.07%).',
    ],
  },
  {
    version: '0.5.89',
    implementationProgress: {
      completed: 704, total: 751, percentage: '93.74%',
      done: 704, partial: 11, active: 0, missing: 36, blocked: 0,
    },
    changes: [
      'The Ancient Space Station can be liberated in battle: surviving Wolves keep their damage between repeat attacks, crews give Reactor power from their ship console, and reaching 18 brings New Eden Station online and wins the game.',
      'The Ancient Jump Ring can be repaired, fuelled and crossed from the candidate panel. Each ship sees its own result, crews left behind are told privately, and the facilitator can sabotage the Ring behind the last group.',
      'The Deep Nebula long jump can be attempted from a ship console, with ship losses, the mark for reaching New Eden (Home or Deluxe edition), and recovery after a reconnect.',
      'A ship that reaches New Eden, is lost in the Nebula or gives its Reactor to the Station leaves play: its actions close and say why, Wolves stop targeting it, and pursuit no longer threatens a fleet group with nobody left in play.',
      'Every ending now leads to an explained debrief that the facilitator can close. Original players can reopen a closed game later to read their own debrief.',
      'Returning players keep one identity, get back into their station once the connection settles, and their queued actions are sent in order or handed back with a notice.',
      'Escape screens and the Roles screen have a way back to Roles, and both fit a phone with 200% text.',
      'The facilitator can read a mission\'s secret difficulty roll; players still cannot.',
      '704 of 751 planned items are complete in the catalog snapshot used to build this release (93.74%).',
    ],
  },
  {
    version: '0.5.88',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'When a Wolf attack reopens the airspace, the fleet ticker keeps showing AIRSPACE OPEN for the rest of the window and then AIRSPACE CLOSED, instead of dropping back to awaiting dispatch.',
      'If a console tries an action before it has signed in, the message now says to sign in before taking the action, instead of before joining a session.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.87',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'A ship whose earlier jump failed can again jump to a system that opens an away-mission opportunity, instead of the jump failing with an error.',
      'Once a cycle\'s open-airspace window ends, the fleet ticker and the console status line say AIRSPACE CLOSED instead of still showing AIRSPACE OPEN, including when a Wolf attack ended or reopened the airspace during the cycle.',
      'Ship and shuttle names, refuelling buttons and capacity warnings stay whole and on screen on the narrowest phones, at large text sizes, after rotating the phone and after changing text size mid-session.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.86',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'Consoles now keep titles, readouts and controls on screen when your phone uses very large text.',
      'At very large text sizes, console headings, jump-drive labels and choice menus show whole words, and the jump-drive coordinate dials fit on the narrowest phones.',
      'A single-player demo left asleep through its Cycle 1 airspace window now settles when it wakes instead of getting stuck.',
      'A console that wakes after its airspace window closed now says so and waits for the next cycle instead of retrying in the background.',
      'If a console cannot hand off to the next phase after several tries, it now stops and says to reload or wait for the next cycle, instead of retrying silently. Connection and airspace notices now stack instead of covering each other.',
      'Same-table trade keeps showing that it is checking your held-token counts until they arrive, instead of briefly saying your baseline is not recorded.',
      'Small-craft operations now show the specific instruction when an action is blocked, such as reconnecting first, instead of a generic error.',
      'The grievance, away-mission, small-craft Jump Drive and Endeavour research panels show plain-language guidance instead of raw error text when something unexpected fails.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.85',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'When a Wolf attack aftermath choice cannot be recorded (Doctor Medical Aid, Warrior Salvage Drones, or Macaw or Boa Scrap collection), the panel now says what to do next in plain language instead of showing an internal server message.',
      'Most ship and shuttle console actions now do the same when they cannot be completed: shuttle handoffs, departures, cargo, evacuation and recharges; shuttle repairs, recycling, mining, harvests and couriers; Endeavour research and devices; ship maintenance; and escort and Fighter Ace choices. A tap that timed out is retried as the same request, so it happens only once.',
      'The same plain-language guidance now replaces internal server messages when a fleet alert, Admiral directive, fleet group note, P.D.F. news relay, loyalty card action, Wolf action, escort range choice, President or election action, Press dispatch, scouting request, away mission step, or facilitator VIP Host, arrest posse or Approaching Vessel ruling cannot be recorded.',
      'Wolf Commander targeting, dials and amnesty, Dione Maliades and P.D.F. escort wing launches, Fighter Ace choices, AEGIS Command and Control, Philia, Warrior, Gorgoneion and Blacksmith repairs, service-shuttle recharges, Union starting hosts, Voyage 33-0 movement and boarding-security locations now also give plain-language guidance instead of an internal server message when they cannot be completed.',
      'GM damage and repairs, VIP cards, permissioned dismantling, shuttle transit and arrival, the small-craft Jump Drive charge, the Press airspace exception, clearing the cycle briefing and prisoner rulings now do the same.',
      'A second tap while an action is still being sent now says so instead of reporting success. A panel offers to retry the exact same request only while the first result is unknown; once the server has refused it, the panel shows why and the next try starts fresh.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.84',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'The single-player demo no longer stops on the last Cycle 1 transmission screen: the transmission now finishes on its own and Cycle 1 begins. A demo already stuck there needs a new session.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.83',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'The scan line on the fleet transmission now sweeps like an old radar trace: slower and uneven, flickering, and leaving a fading glow behind it. With reduced motion it stays still.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.82',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'On the opening screen, every readout now stays inside its panel on wide screens, and with enlarged text the page no longer scrolls sideways: on tablets and landscape phones the readouts move to two columns, and the Settings button no longer covers the top line on a narrow phone.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.81',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'The news ticker no longer flashes its messages stacked at the left edge as it starts; each message waits at its starting place until it begins to move.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.80',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'With text enlarged on a narrow phone, the opening screen now fits the screen: the title wraps and the session controls stay in view instead of scrolling sideways.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.79',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'The console and the casting companion now open on a site password screen. Ask your GM for the site password; once entered, this browser stays unlocked until the password changes, including after you disconnect. Shared links open after you unlock.',
      'The GM access password does not unlock the site; enter the site password first.',
      'Search engines are asked not to list the console.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.78',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'The GM console has a private Automatic procedure receipts panel showing, for each automatic action, who made it, their choice and the committed result: fighter construction, shuttle cargo, recharge and repairs, Highwall mining and ship damage. Players and Press cannot see it.',
      'When two facilitators add ship damage to the same ship at the same moment, only one damage draw is applied.',
      'The fleet plot keeps its last contacts if refreshes are briefly limited, instead of going blank.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.77',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'If your station was taken while you were away, reconnecting returns you to station select with your unsent entries kept, including when the facilitator released it and someone else took it, instead of leaving you on the old console.',
      'An action queued before you lost connection is kept until the app is back in sync, sent once for the server to check, and you are told if it was not completed or expired.',
      'Your device keeps its seat while the app is reconnecting.',
      'After everyone reconnects, the cycle clock resumes where it paused and an open crisis report reappears.',
      'A teammate\'s first Civil Unrest grievance now reaches the rest of the team, and a stale grievance can be retried without retyping it.',
      'A different account signing in on the same browser no longer inherits the previous account\'s unsent private notes.',
      'The secret difficulty of the Abandoned Wolf Supply Outpost mission stays hidden after the mission resolves.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.76',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 11, active: 0, missing: 37, blocked: 0,
    },
    changes: [
      'The Explorer route planner reads the Quellon\'s live fuel, Jump Drive charge and jump eligibility, estimates the fuel a planned jump may need, and shows the last committed jump and arrival.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.75',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 6, active: 0, missing: 42, blocked: 0,
    },
    changes: [
      'Wing Commanders see why a bay fighter build is blocked and what was built, keep a launched Bravo wing shown as launched after targeting, exchange fighters between wings and rebuild a fighter after a mission.',
      'The P.D.F. Colonel can run the Fighter Bay and Escort Wing, send a Chepu security team, relocate during boarding, relay news with an optional hand-off to the Press, and claim mission bonuses.',
      'The Macaw can dismantle a console for Scrap after another player on the target ship consents.',
      'Capybara crews can choose a Boa reclamation for an eligible mission and see its result.',
      'Scrap left by a Wolf attack can be collected once by the crew entitled to it.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.74',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 6, active: 0, missing: 42, blocked: 0,
    },
    changes: [
      'Scientist research keeps costs and committed results in the eligible crew workspace, including the final ECM quote after research is complete.',
      'Explorer scouting, harvesting, route and mission results remain available to the authorized crew after reload or reconnect.',
      'Private ship-damage reference details are excluded from public browser diagnostics.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.73',
    implementationProgress: { completed: 703, total: 751, percentage: '93.61%', done: 703, partial: 6, active: 0, missing: 42, blocked: 0 },
    changes: [
      'Casting supports customizable forms, private GM response review, and view-only personalized dossiers with up to three distinct instances of a character.',
      'The seven-nation flag intro supports Skip, reduced motion and replay in casting Settings.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.72',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 6, active: 0, missing: 42, blocked: 0,
    },
    changes: [
      'Maintenance keeps immediate action guidance visible and opens the full Operations reference when you need it.',
      'Ship consoles no longer show the retired ICN lock controls; role permissions, GM access and gameplay requirements still apply.',
      'GM Console headings and expanded DRADIS effect controls fit narrow views, and Operations reference controls stay readable with enlarged text.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.71',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 6, active: 0, missing: 42, blocked: 0,
    },
    changes: [
      'Action controls explain their costs, requirements, next actor and consequences where you make the decision.',
      'Same-table trade offers remain visible with server-normalized amounts, and the first accepted offer keeps its valid receipt.',
      'A fresh GM claim retains its own confirmed connection when a live session update arrives before the acknowledgement.',
      'Guidance text uses a readable body scale across supported console views.',
      'Trade offer text and acceptance controls stack when their panel is narrow, including landscape views and enlarged text.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.70',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 6, active: 0, missing: 42, blocked: 0,
    },
    changes: [
      'Cycle briefing backgrounds reach the screen edges while keeping text and controls safely inset.',
      'Only the current GM sees the control to clear a cycle briefing and resume its clock; players continue to see the fleet transmission.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
    ],
  },
  {
    version: '0.5.69',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 6, active: 0, missing: 42, blocked: 0,
    },
    changes: [
      'Expanded GM DRADIS stays clear of the header and command summary on phones, with reachable Close and keyboard return controls.',
      'GM consoles recover their original connection after a temporary outage. Explicit removal and revoked access still apply.',
      'GM login and Code of Conduct acknowledgement are remembered for seven days on this device. Updated terms require acknowledgement again.',
      'Awaiting CIC authentication and handshake use the red warning signal; the GM starts the game.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
      'This urgent fix adds no catalog closures.',
    ],
  },
  {
    version: '0.5.68',
    implementationProgress: {
      completed: 703, total: 751, percentage: '93.61%',
      done: 703, partial: 6, active: 0, missing: 42, blocked: 0,
    },
    implementationPrompts: ['471', '472', '473', '580', '605a', '474', '475', '476', '477', '478', '479', '480', '481', '482', '483', '484', '490', '491', '492', '493', '494', '621', '214', '503a', '506', '508', '513', '514', '516', '517', '519', '520', '521', '521a', '521b', '524', '645', '523b', '523c', '524b', '524c', '524d', '528', '529', '537', '538', '539', '540', '180'],
    changes: [
      'PC09 completes battle results, casualties, salvage, paid repairs and fighter rebuilding. Crews keep their committed choices and costs when they reconnect.',
      'DRADIS shows entitled battle results beside current contacts, including unknown bearings, with visible return controls.',
      'Investigators can research and use the private Wolf Agent Detector. Arrest decisions, Commander powers, President actions and crisis outcomes follow current roles and explicit choices.',
      'Secret elections preserve the elected President and choose a distinct Vice President from that ballot. Formal decisions appear at the next Team start.',
      '703 of 751 planned items are complete in the catalog snapshot used to build this release (93.61%).',
      '245 of 293 campaign items are complete (83.62%).',
    ],
  },
  {
    version: '0.5.67',
    implementationProgress: {
      completed: 654, total: 751, percentage: '87.08%',
      done: 654, partial: 10, active: 0, missing: 87, blocked: 0,
    },
    implementationPrompts: ["231","389","396","397","398","443","445","446","447","448","449","450","451","452","453","454","455","456","457","458","459","394","395","460","461","462","463","464","465","466","467","468","469","469a","469b","469c","469d","469e","470","354","355","356","357","358","359","360","423","605","644"],
    changes: [
      'PC08 is complete: crews choose weapons, independent fighter actions and boarding defence in their own consoles.',
      'Battle rolls, resource costs, damage and fighter losses resolve once and survive reconnect. Surviving Wolf Wings return in the next attack.',
      'DRADIS follows current local craft, keeps complete names readable and preserves the full first sweep.',
      '654 of 751 planned items are complete in the catalog snapshot used to build this release (87.08%).',
      '196 of 293 campaign items are complete (66.89%).',
    ],
  },
  {
    version: '0.5.66',
    implementationProgress: {
      completed: 605, total: 751, percentage: '80.56%',
      done: 605, partial: 15, active: 0, missing: 131, blocked: 0,
    },
    changes: [
      'The PC07 review plot stays beside its group sample, keeping instructions and navigation clear.',
      '605 of 751 planned items are complete in the catalog snapshot used to build this release (80.56%).',
    ],
  },
  {
    version: '0.5.65',
    implementationProgress: {
      completed: 605, total: 751, percentage: '80.56%',
      done: 605, partial: 15, active: 0, missing: 131, blocked: 0,
    },
    implementationPrompts: ["326","336","153","337","338","152","339","340","341","342","343","344","345","346","347","348","349","350","424","678","643","140","154","155","156","158","103a","159","428","431","432","432a","433","433a","433b","434","434a","435","436","437","438","439","440","441","442","444","523a","351","353"],
    changes: [
      'PC07 is complete: separated fleets keep their own maps and notes while sharing one cycle clock.',
      'Scans resolve automatically. Crews can share known systems, ferry passengers or fuel, and rejoin their fleet.',
      'Wolf Attacks now carry player choices through targeting, combat, boarding and reopened airspace. Refreshing preserves committed results.',
      '605 of 751 planned items are complete in the catalog snapshot used to build this release (80.56%).',
      '147 of 293 remaining campaign items are complete (50.17%); 605 of 751 overall (80.56%).',
    ],
  },
  {
    version: '0.5.64',
    implementationProgress: {
      completed: 556, total: 751, percentage: '74.03%',
      done: 556, partial: 21, active: 0, missing: 174, blocked: 0,
    },
    implementationPrompts: ["202","210","222","232","236","241a","259","320","607","679","020a","112","238","244","241c","251","250","352","371","380","385","378","401","237","241b","392","393","404","405","407","408","409","410","411","412","413","243","414","415","622","422","646","334","335","151","307","322","323","324"],
    changes: [
      'Completed mission support stays marked as used when the Gorgoneion Captain reconnects.',
      '556 of 751 planned items are complete in the catalog snapshot used to build this release (74.03%).',
      'PC06 is complete: vessel movement, cargo, repairs, scouting and away missions are ready to play.',
      '98 of 293 remaining campaign items are complete (33.45%); 556 of 751 overall (74.03%).',
      'Single-player Demo reconnects at Cycle 1, and mission craft stay committed until rewards are delivered.',
    ],
  },
  {
    version: '0.5.63',
    implementationProgress: {
      completed: 507, total: 751, percentage: '67.51%',
      done: 507, partial: 35, active: 0, missing: 209, blocked: 0,
    },
    changes: [
      'Facilitator ship access sits beside the ship identity, where DRADIS cannot cover its control.',
      'Gorgoneion and base Capybara can charge Jump Drive alongside another console within their reactor limit.',
      'Admitted extra-ship Captains can join their current fleet group’s away-mission roster.',
      'Voyage 33-0 follows its docked host between systems, keeps other groups’ locations private, and has clearer movement labels.',
      'The Gorgoneion Captain can open the private mission-deck preview before the first deal.',
      '507 of 751 planned items are complete in the catalog snapshot used to build this release (67.51%).',
      'PC06 gameplay verification continues.',
    ],
  },
  {
    version: '0.5.62',
    implementationProgress: {
      completed: 507, total: 751, percentage: '67.51%',
      done: 507, partial: 35, active: 0, missing: 209, blocked: 0,
    },
    changes: [
      'Voyage 33-0 maintenance now follows its printed population, rations and reactor choices. Its Jump Drive uses host fuel without needing a reactor charge.',
      'Single-player Demo mode stays visible through live updates and stops at the end of Cycle 1.',
      'Starlight keeps its fuelled second scouting attempt after AEGIS finishes maintenance for that cycle.',
      '507 of 751 planned items are complete in the catalog snapshot used to build this release (67.51%).',
      'PC06 gameplay verification continues.',
    ],
  },
  {
    version: '0.5.61',
    implementationProgress: {
      completed: 507, total: 751, percentage: '67.51%',
      done: 507, partial: 35, active: 0, missing: 209, blocked: 0,
    },
    changes: [
      'Pending away missions now stay with their arriving ship when the facilitator confirms separated fleets.',
      'Gorgoneion and Warrior can charge Repair Drones during maintenance. Refreshing a recovered scout queue clears its old error.',
      'Starlight and Hummingbird can spend a scouting attempt on a courier round trip to a separated fleet group. Ordinary group notes remain private.',
      '507 of 751 planned items are complete in the catalog snapshot used to build this release (67.51%).',
      'PC06 gameplay verification continues.',
    ],
  },
  {
    version: '0.5.60',
    implementationProgress: {
      completed: 507, total: 751, percentage: '67.51%',
      done: 507, partial: 35, active: 0, missing: 209, blocked: 0,
    },
    changes: [
      'Shuttle refuelling during ship maintenance now saves a valid receipt, preserving safe retries and fuel accounting.',
      '507 of 751 planned items are complete in the catalog snapshot used to build this release (67.51%).',
      'PC06 gameplay verification continues.',
    ],
  },
  {
    version: '0.5.59',
    implementationProgress: {
      completed: 507, total: 751, percentage: '67.51%',
      done: 507, partial: 35, active: 0, missing: 209, blocked: 0,
    },
    changes: [
      'Ship-specific Jump Drive costs, independent small-craft arrivals, fleet-group notes and scouting keep movement, fuel and private knowledge tied to the current crew and location.',
      'Away missions carry private cards through distribution, assignment, automatic outcomes, exploration, complete reward delivery and recovery while holding participating craft safely.',
      'Cargo, repairs, exact same-table trades and facilitator vessel controls use current roles, hosts and inventories. A separate four-step review scene lets you inspect prepared examples without changing a live game.',
      '507 of 751 planned items are complete in the catalog snapshot used to build this release (67.51%).',
      'Further completion credit requires the remaining production acceptance evidence.',
    ],
  },

  {
    version: '0.5.58',
    implementationProgress: {
      completed: 507, total: 751, percentage: '67.51%',
      done: 507, partial: 35, active: 0, missing: 209, blocked: 0,
    },
    changes: [
      'PC05 is complete: setup and onboarding, cycle and Coordination gates, rationing and mutiny recovery, private scouting and ship-specific map knowledge, DRADIS, station recovery, and jump handling passed their release checks.',
      'The changelog now shows the current build catalog total above the release history and labels older totals as historical build snapshots.',
      'DRADIS contacts detected by the same sweep now have their names positioned together, reducing repeated work during busy scans.',
      '507 of 751 planned items are complete in the catalog snapshot used to build this release (67.51%).',
    ],
  },

  {
    version: '0.5.57',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 84, active: 0, missing: 209,
    },
    changes: [
      'A released station now returns to station selection after both live session snapshots agree, including Joint Engineering, while players inspecting another occupied station remain in read-only mode.',
      '458 of 751 planned items were complete in the catalog snapshot used to build this release (60.99%).',
    ],
  },

  {
    version: '0.5.56',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 84, active: 0, missing: 209,
    },
    changes: [
      'When the facilitator releases your current role, the console returns you to station selection as soon as the live assignment update arrives and keeps the request to reselect visible until you dismiss it.',
      'Station recovery no longer depends on an unavailable command firing first, so a released station cannot leave you stranded on its old console.',
      'A confirmed roster can start after reducing its configured size. Preserved inactive seats stay safely locked, and an empty roster assigns zero Wolves.',
      '458 of 751 planned items were complete in the catalog snapshot used to build this release (60.99%).',
    ],
    implementationPrompts: [654],
  },

  {
    version: '0.5.55',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 84, active: 0, missing: 209,
    },
    changes: [
      'An expired station assignment returns you to station selection with a clear request to reselect your role, while preserving your session.',
      'DRADIS names appear with their visible contacts, including after a rename and with reduced motion. The compact control now says Zoom.',
      'Confirmed games can start with fewer real players than the configured roster, including an empty roster. Wolf assignments use only eligible real players.',
      'Maintenance uses the printed population-based ration tables. Mutiny recovery installs a new captain, including on small craft, before operations resume.',
      'Jump controls show the current fuel requirement, preserve uncertain attempts for safe retry, and offer the once-per-game emergency jump when allowed. Facilitators can review an exact failed attempt and choose the damage-assisted resolution.',
      'The onboarding guide explains: Wolf agents are humans, just like the other survivors.',
      '458 of 751 planned items are complete (60.99%). Gameplay verification for the PC05 additions is in progress.',
    ],
    implementationPrompts: [116, 117, 118, 119, 120, 121, 134, 135, 136, 137, 184, 191, 201, 287, 288, 289, 290, 291, 294, 296, 297, 298, 299, 300, 301, 302, 303, 304, 589, 654, 662],
  },

  {
    version: '0.5.54',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 57, active: 0, missing: 236,
    },
    changes: [
      'Stations and consoles now share one early catalog for ordinary players; Role Select is reserved for the authenticated GM join path.',
      'DRADIS and app-wide CIC typography are restored to the intended PC01-era treatment, with rendered font checks mandatory before an exact build can deploy.',
      'Current digital-interface copy says “console”; the default fleet warning now reads “RED ALERT // WOLF ATTACK IMMINENT ALL HANDS TO BATTLE STATIONS. NON-CREW MUST SHELTER IN PLACE UNTIL ALERT LIFTED”.',
      'Away mission start lets the GM record the team’s participants and Mission Leader; the server checks the exact group, cycle, opportunity, and current carrier craft, deals private cards, and writes the complete GM log receipt automatically.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [401],
  },

  {
    version: '0.5.53',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 56, active: 0, missing: 237,
    },
    changes: [
      'Ship consoles now link directly to resource stores and shuttle docking history.',
      'Jump Drive shows the fuel cost after an installed upgrade. If a jump acknowledgement is lost, the console can check the same request without starting another jump; stale replies ask for a live refresh.',
      'Shuttle departure controls update when airspace closes. Cargo transfers keep their exact pending request for a safe retry after an uncertain connection result.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [303, 304, 371, 377],
  },

  {
    version: '0.5.52',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 53, active: 0, missing: 240,
    },
    changes: [
      'The Press Officer now receives private reports when survivors change, a Commissar purge resolves, or the President records an action. Publishing a fleet dispatch remains their choice.',
      'Leaving an active session from Settings frees a non-GM station while the fleet continues. A temporary disconnect can resume the same station with its current private information.',
      'The Code of Conduct acknowledgement lasts 72 hours on this device. The pursuit display says “Awaiting CIC handshake” while data is pending, and the six-field Primary Status belongs to the authenticated GM.',
      'Expanded DRADIS names sit beside their own returns, and repeat sweeps keep a first contact enlarged until its original sweep time ends.',
      'Role briefs explain the table rules and core cycle; the GM setup screen adds one checklist for a single facilitator.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [589, '589b', 590, 599, 600, 601],
  },

  {
    version: '0.5.51',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 49, active: 0, missing: 244,
    },
    changes: [
      'The Shepherd Scientist can use Endeavour’s ECM Device after completing its research. The control shows when it is ready, working, or spent, and the fleet pursuit display refreshes after activation.',
      'Endeavour scouting requests now reach the facilitator for a chart reveal. The requester can revisit their private result and discovery note after reconnecting.',
      'Ship maps now show coordinates each ship has visited or learned from its own scouting, with a separate Ship View Privacy control for location details.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [211, 212, 213, 391, 321, 325, 327, 328, 329, 330, 331, 332, 333, 677],
  },

  {
    version: '0.5.50',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'When a service-shuttle recharge meets newer revisions in the same Coordination cycle, the current holder keeps the selected console and production choice while live state catches up, then explicitly retries with a fresh request.',
      'If a recharge result is uncertain, the current holder can retry the exact request without adding a second charge. Older-cycle requests without a committed result fail closed.',
      'A stale recharge does not spend resources or add a charge.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.49',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'When a Hummingbird harvest changes, the current Quellon Explorer can review the latest private result without repeating a roll or adding cargo from the stale attempt.',
      'The panel keeps a selected food die while a newer pending roll arrives; retry an uncertain request unchanged to check its outcome.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.48',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'When Highwall mining state changes, its current holder can wait for current revisions and explicitly retry with a fresh request.',
      'If a connection leaves a mining result uncertain, the current holder can retry the exact request to confirm its outcome.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.47',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'If Endeavour research changes while a choice is being checked, the Scientist can wait for the current private workspace and explicitly retry that choice.',
      'If a connection leaves the outcome uncertain, retrying the same choice confirms the original request.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.46',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'When Endeavour upgrade state changes, the active Scientist can keep eligible console selections, wait for live research and purchase state, and explicitly retry with current revisions.',
      'Fleet broadcasts keep moving smoothly through font and screen-size changes and when one copy leaves the ticker.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.45',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'When a Blacksmith repair meets changed state, the current holder can keep eligible selections, wait for live state to catch up, and explicitly retry with a fresh request and current revisions.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.44',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'When Capybara cargo changes during a transfer, the current Captain can keep the draft, wait for live cargo to catch up, and explicitly retry at the current revision.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.43',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'Philia repairs keep eligible console selections while server state catches up, then let the current Dione Engineer explicitly retry with current revisions.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.42',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'Chacau repairs keep your selected consoles while server state catches up, then let the current Refinery 124 Engineer explicitly retry with current revisions.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.41',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'Maliades repair conflicts wait for live state to catch up, then let the current Engineer explicitly retry one damage with current costs and revisions.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.40',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'Ally repairs keep selected consoles while server state catches up and let the current Joint Engineering Union holder explicitly retry with a fresh request and current revisions.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.39',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'Macaw repairs keep your selected consoles when repair state changes, so the current Captain can review live costs and explicitly retry with the current revisions.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.38',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'Boa recycling keeps the selected recipe when its state changes and lets the current Recycler explicitly retry from the live host inventory and current revision.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.37',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'Shuttle cargo transfers keep the selected resource and amount when control changes, so the current holder can review and explicitly retry with the current revision.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [620],
  },

  {
    version: '0.5.36',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 44, active: 0, missing: 249,
    },
    changes: [
      'The P.D.F. Colonel can launch the Escort Wing during Wolf Attack when the Refinery 124 Fighter Bay is charged and operational.',
      'Medium and Short resolution, fighter losses, and Away Mission bonus result integration remain pending.',
      "458 of 751 planned items are complete (60.99%).",
    ],
    implementationPrompts: [398],
  },

  {
    version: '0.5.35',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 43, active: 0, missing: 250,
    },
    changes: [
      "Repair Drones now keep the selected consoles when repair state changes and let you explicitly retry using the current revision.",
      "458 of 751 planned items are complete (60.99%).",
    ],
  },

  {
    version: '0.5.34',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 42, active: 0, missing: 251,
    },
    changes: [
      'The assigned Starlight, Hummingbird, Endeavour, and Comms Officer consoles now include a printed-coordinate scouting request form during Coordination. Ask your facilitator for follow-up.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [321],
  },

  {
    version: '0.5.33',
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 42, active: 0, missing: 251,
    },
    changes: [
      'After reconnecting, your console waits for current session information before showing game state again.',
      '458 of 751 planned items are complete (60.99%).',
    ],
    implementationPrompts: [618],
  },

  {
    version: '0.5.32',
    implementationProgress: {
      completed: 457, total: 751, percentage: '60.85%',
      done: 457, partial: 43, active: 0, missing: 251,
    },
    changes: [
      'Facilitators can close Wolf targeting from the GM console and enter Long Range while keeping the current airspace deadline.',
      'The full Wolf range, boarding, damage, and casualty receipt is still being built.',
      '457 of 751 planned items are complete (60.85%).',
    ],
    implementationPrompts: [428],
  },

  {
    version: '0.5.31',
    implementationProgress: {
      completed: 457, total: 751, percentage: '60.85%',
      done: 457, partial: 43, active: 0, missing: 251,
    },
    changes: [
      'Launching Maliades now tracks damage across attacks, blocks launch after three damage, and lets the Dione Engineer repair it during the fuelled Team Phase.',
      'Medium and Short attacks remain unavailable until current Wolf targets can be shown safely.',
      '457 of 751 planned items are complete (60.85%).',
    ],
    implementationPrompts: [397, 453],
  },

  {
    version: '0.5.30',
    implementationProgress: {
      completed: 457, total: 751, percentage: '60.85%',
      done: 457, partial: 41, active: 0, missing: 253,
    },
    changes: [
      'The Endeavour Scientist console now shows field-upgrade targets with current research prices and cycle limits during Coordination.',
      '457 of 751 planned items are complete (60.85%).',
    ],
    implementationPrompts: [391],
  },

  {
    version: '0.5.29',
    implementationProgress: {
      completed: 457, total: 751, percentage: '60.85%',
      done: 457, partial: 41, active: 0, missing: 253,
    },
    changes: [
      'Facilitators can privately calculate the players needed for an arrest using the chosen defenders and an optional one player adjustment. Suspicion stays private.',
      '457 of 751 planned items are complete (60.85%).',
    ],
    implementationPrompts: [513],
  },

  {
    version: '0.5.28',
    implementationProgress: {
      completed: 457, total: 751, percentage: '60.85%',
      done: 457, partial: 40, active: 0, missing: 254,
    },
    changes: [
      'After committed Wolf console or supply sabotage, the facilitator gets a private alert and can acknowledge the printed clue instruction before every player console receives an approved hacking notice.',
      '457 of 751 planned items are complete (60.85%).',
    ],
    implementationPrompts: ['503a'],
  },

  {
    version: '0.5.27',
    implementationProgress: {
      completed: 457, total: 751, percentage: '60.85%',
      done: 457, partial: 39, active: 0, missing: 255,
    },
    changes: [
      'Base Capybara Captains can transfer security teams, ore, fuel, food, water, or materials between Capybara cargo and its current docked host during Coordination.',
      '457 of 751 planned items are complete (60.85%).',
    ],
    implementationPrompts: ['241c'],
  },

  {
    version: '0.5.26',
    implementationProgress: {
      completed: 457, total: 751, percentage: '60.85%',
      done: 457, partial: 39, active: 0, missing: 255,
    },
    changes: [
      'Warrior Captains can use charged Repair Drones during Coordination to spend six materials from the current docked host and repair one or two damaged consoles once per cycle.',
      '457 of 751 planned items are complete (60.85%).',
    ],
    implementationPrompts: [244],
  },

  {
    version: '0.5.25',
    implementationProgress: {
      completed: 457, total: 751, percentage: '60.85%',
      done: 457, partial: 39, active: 0, missing: 255,
    },
    changes: [
      'Facilitators can assign an optional small-ship Captain after docking that ship to an active core ship. The optional ship stays outside the core fleet roster.',
      '457 of 751 planned items are complete (60.85%).',
    ],
    implementationPrompts: [238],
  },

  {
    version: '0.5.24',
    implementationProgress: {
      completed: 457, total: 751, percentage: '60.85%',
      done: 457, partial: 39, active: 0, missing: 255,
    },
    changes: [
      'When charged during Coordination, Gorgoneion Repair Drones spend 3 materials from the current docked host to repair one damaged console, once per cycle.',
      '457 of 751 planned items are complete (60.85%).',
    ],
    implementationPrompts: [238],
  },

  {
    version: '0.5.23',
    implementationProgress: {
      completed: 457, total: 751, percentage: '60.85%',
      done: 457, partial: 39, active: 0, missing: 255,
    },
    changes: [
      'When your fleet group reaches a New Eden candidate, its members can see that candidate’s code and name in the console. Other chart locations stay hidden.',
      '457 of 751 planned items are complete (60.85%).',
    ],
    implementationPrompts: [541],
  },

  {
    version: '0.5.22',
    implementationProgress: {
      completed: 457, total: 751, percentage: '60.85%',
      done: 457, partial: 38, active: 0, missing: 256,
    },
    changes: [
      'Shepherd Scientists can now advance Endeavour research from their console during Team Phase. Each choice crosses the next box in one track; up to two additional choices cost five Shepherd ore each. Research updates future field-upgrade prices, while purchase controls remain under development.',
      '457 of 751 planned items are complete (60.85%).',
    ],
  },

  {
    version: '0.5.21',
    implementationPrompts: [436],
    implementationProgress: {
      completed: 474, total: 751, percentage: '63.12%',
      done: 474, partial: 21, active: 0, missing: 256,
    },
    changes: [
      'The AEGIS Executive Officer can redirect one Wolf ship to AEGIS after the Wolf Commander finishes targeting rerolls. If the assigned Commander is disconnected, the redirect waits until they reconnect and finish rerolls. This action does not resolve damage.',
      '474 of 751 planned items are complete (63.12%).',
    ],
  },

  {
    version: '0.5.20',
    implementationProgress: {
      completed: 478, total: 751, percentage: '63.65%',
      done: 478, partial: 16, active: 0, missing: 257,
    },
    changes: [
      'After you reconnect or your role or fleet group changes, the connected player list clears until the app confirms your access.',
      '478 of 751 planned items are complete (63.65%).',
    ],
  },

  {
    version: '0.5.19',
    implementationProgress: {
      completed: 478, total: 751, percentage: '63.65%',
      done: 478, partial: 16, active: 0, missing: 257,
    },
    changes: [
      "Endeavour upgrades now install the selected consoles using each target ship's current material cost. In-app controls and Team research progression remain under development.",
      "478 of 751 planned items are complete (63.65%).",
    ],
  },

  {
    version: '0.5.18',
    implementationProgress: {
      completed: 478, total: 751, percentage: '63.65%',
      done: 478, partial: 15, active: 0, missing: 258,
    },
    changes: [
      'On phones, GM counter retry and discard controls are easier to tap, and pursuit details stay inside their ship cards.',
      '478 of 751 planned items are complete (63.65%).',
    ],
  },

  {
    version: '0.5.17',
    implementationProgress: {
      completed: 478, total: 751, percentage: '63.65%',
      done: 478, partial: 15, active: 0, missing: 258,
    },
    changes: [
      'After a GM reconnect, the replacement roster waits for current server access and clears if that access is lost.',
      '478 of 751 planned items are complete (63.65%).',
    ],
  },

  {
    version: '0.5.16',
    implementationProgress: {
      completed: 478, total: 751, percentage: '63.65%',
      done: 478, partial: 14, active: 0, missing: 259,
    },
    changes: [
      'If another update changes a GM counter first, the console shows the current value and keeps your proposed steps available for safe retry or discard.',
      '478 of 751 planned items are complete (63.65%).',
    ],
  },

  {
    version: '0.5.15',
    implementationProgress: {
      completed: 478, total: 751, percentage: '63.65%',
      done: 478, partial: 14, active: 0, missing: 259,
    },
    changes: [
      'When a different player uses the same browser, the previous player’s private navigation chart no longer appears while reconnecting.',
      '478 of 751 planned items are complete (63.65%).',
    ],
  },

  {
    version: '0.5.14',
    implementationProgress: {
      completed: 478, total: 751, percentage: '63.65%',
      done: 478, partial: 13, active: 0, missing: 260,
    },
    changes: [
      "If another GM changes a fighter-wing count first, the console shows the latest count and capacity while keeping your proposed correction ready to retry.",
      "478 of 751 planned items are complete (63.65%).",
    ],
  },

  {
    version: '0.5.13',
    implementationProgress: {
      completed: 478, total: 751, percentage: '63.65%',
      done: 478, partial: 12, active: 0, missing: 261,
    },
    changes: [
      "Setup, game start, Wolf attacks, and maintenance now limit rapid repeat requests to keep active sessions responsive.",
      "478 of 751 planned items are complete (63.65%).",
    ],
  },

  {
    version: '0.5.12',
    implementationProgress: {
      completed: 478, total: 751, percentage: '63.65%',
      done: 478, partial: 12, active: 0, missing: 261,
    },
    changes: [
      "Shuttle controls now report when movement changes and the current location is available.",
      "478 of 751 planned items are complete (63.65%).",
    ],
  },

  {
    version: '0.5.11',
    implementationProgress: {
      completed: 478, total: 751, percentage: '63.65%',
      done: 478, partial: 11, active: 0, missing: 262,
    },
    changes: [
      "When ordinary airspace closes, travelling shuttles dock at the nearest legal host.",
      "478 of 751 planned items are complete (63.65%).",
    ],
  },

  {
    version: '0.5.10',
    implementationProgress: {
      completed: 478, total: 751, percentage: '63.65%',
      done: 478, partial: 11, active: 0, missing: 262,
    },
    changes: [
      "The console shows how long a reconnect must wait and retries after the interval ends.",
      "478 of 751 planned items are complete (63.65%).",
    ],
  },

  {
    version: '0.5.9',
    implementationPrompts: [578],
    implementationProgress: {
      completed: 478, total: 751, percentage: '63.65%',
      done: 478, partial: 11, active: 0, missing: 262,
    },
    changes: [
      "Boa trades one printed amount (6 food / 6 water / 6 ore / 3 materials / 6 fuel) from its docked host for 1 Scrap, at most two times in each fuelled Coordination cycle.",
      "478 of 751 planned items are complete (63.65%).",
    ],
  },

  {
    version: '0.5.8',
    implementationPrompts: [608],
    implementationProgress: {
      completed: 477, total: 751, percentage: '63.52%',
      done: 477, partial: 11, active: 0, missing: 263,
    },
    changes: [
      'Private results, facilitator calls, and endgame updates now open clear dialogs for the current player or whole session as appropriate.',
      'You can read and revisit each notice with the keyboard, and focus returns to the control that opened it.',
      '477 of 751 planned items are complete (63.52%).',
    ],
  },
  {
    version: '0.5.7',
    implementationPrompts: [573],
    implementationProgress: {
      completed: 475, total: 751, percentage: '63.25%',
      done: 475, partial: 12, active: 0, missing: 264,
    },
    changes: [
      'Capybara damage uses its own printed cards, including the Scrap Refinery card.',
      'If every Capybara damage card is spent, the game pauses that damage result for a facilitator ruling.',
      '475 of 751 planned items are complete (63.25%).',
    ],
  },
  {
    version: '0.5.6',
    implementationPrompts: [384],
    implementationProgress: {
      completed: 472, total: 751, percentage: '62.85%',
      done: 472, partial: 12, active: 0, missing: 267,
    },
    changes: [
      'The Joint Engineering Union can now spend four materials per console to repair up to two damaged consoles with Ally.',
      'Fuelled Ally repairs can reach one second Union ship during the same cycle, with server authority and safe retry handling.',
      '472 of 751 planned items are complete (62.85%).',
    ],
  },
  {
    version: '0.5.5',
    implementationPrompts: [606],
    implementationProgress: {
      completed: 471, total: 751, percentage: '62.72%',
      done: 471, partial: 12, active: 0, missing: 268,
    },
    changes: [
      'Shuttle travel controls now use large, keyboard-focusable touch targets for departure, destination, retarget, docking, parking, and denial states.',
      'The controls keep their readable console styling, work without hover or precision dragging, and remain usable on phones, desktop, and short landscape screens.',
      '471 of 751 planned items are complete (62.72%).',
    ],
  },
  {
    version: '0.5.4',
    implementationPrompts: [383],
    implementationProgress: {
      completed: 470, total: 751, percentage: '62.58%',
      done: 470, partial: 12, active: 0, missing: 269,
    },
    changes: [
      'The Refinery 124 Engineer can now spend four materials per console to repair up to two damaged consoles with Chacau.',
      'Fuelled Chacau repairs can reach one second eligible ship during the same cycle, with server authority and safe retry handling.',
      '470 of 751 planned items are complete (62.58%).',
    ],
  },
  {
    version: '0.5.3',
    implementationPrompts: [575],
    implementationProgress: {
      completed: 469, total: 751, percentage: '62.45%',
      done: 469, partial: 12, active: 0, missing: 270,
    },
    changes: [
      'The Capybara Captain can now spend one Scrap per console to repair up to two damaged consoles with Macaw.',
      'Fuelled Macaw repairs can reach one second eligible ship during the same cycle, with server authority and safe retry handling.',
      '469 of 751 planned items are complete (62.45%).',
    ],
  },
  {
    version: '0.5.2',
    implementationPrompts: [319],
    implementationProgress: {
      completed: 468, total: 751, percentage: '62.32%',
      done: 468, partial: 12, active: 0, missing: 271,
    },
    changes: [
      'Facilitators can now mark whether a Cycle 6 plan exists without exposing private plan details.',
      'The checkpoint is available only to the active game master and clears safely when the authoritative state no longer contains it.',
      '468 of 751 planned items are complete (62.32%).',
    ],
  },
  {
    version: '0.5.1',
    implementationPrompts: [368],
    implementationProgress: {
      completed: 467, total: 751, percentage: '62.18%',
      done: 467, partial: 12, active: 0, missing: 272,
    },
    changes: [
      'In-flight shuttle holders can now retarget from the shuttle\'s server-resolved current position while cargo and prior host history stay intact.',
      'Retarget, arrival, reconnect, and Wolf parking recover safely when private transit history is missing, stale, or inconsistent.',
      '467 of 751 planned items are complete (62.18%).',
    ],
  },
  {
    version: '0.5.0',
    implementationPrompts: [604],
    implementationProgress: {
      completed: 466, total: 751, percentage: '62.05%',
      done: 466, partial: 12, active: 0, missing: 273,
    },
    changes: [
      'Short landscape ship consoles now keep the live ticker visible while maintenance, damage, stores, status, and critical actions scroll beneath it.',
      'All seven maintenance steps and their results remain reachable without clipped text or controls hidden behind the ticker.',
      '466 of 751 planned items are complete (62.05%).',
    ],
  },
  {
    version: '0.4.99',
    implementationPrompts: [609],
    implementationProgress: {
      completed: 465, total: 751, percentage: '61.92%',
      done: 465, partial: 12, active: 0, missing: 274,
    },
    changes: [
      'Finale updates now reach screen readers once per authoritative revision, even when a new update repeats the same words.',
      'The decorative debrief toast no longer creates a duplicate announcement, and reconnect hydration stays quiet.',
      '465 of 751 planned items are complete (61.92%).',
    ],
  },
  {
    version: '0.4.98',
    implementationPrompts: [592],
    implementationProgress: {
      completed: 464, total: 751, percentage: '61.78%',
      done: 464, partial: 13, active: 0, missing: 274,
    },
    changes: [
      'Role Briefs now explain each shuttle or fighter wing assigned to your role, including its owner, phases, combat, missions, cargo, fuel, and actions.',
      'Craft help stays private to your assignment and leaves live docking, fuel balance, holder, and fighter-count state out.',
      '464 of 751 planned items are complete (61.78%).',
    ],
  },
  {
    version: '0.4.97',
    implementationPrompts: [672],
    implementationProgress: {
      completed: 463, total: 751, percentage: '61.65%',
      done: 463, partial: 13, active: 0, missing: 275,
    },
    changes: [
      'Main ship consoles now show shuttle docking history with its time, shuttle, and port, including live updates.',
      'The history stays scoped to the current ship and keeps clear empty, reconnect, and screen-reader states.',
      '463 of 751 planned items are complete (61.65%).',
    ],
  },
  {
    version: '0.4.96',
    implementationPrompts: [611],
    implementationProgress: {
      completed: 462, total: 751, percentage: '61.52%',
      done: 462, partial: 13, active: 0, missing: 276,
    },
    changes: [
      'Compact and expanded DRADIS now keep a written RED ALERT cue and announce the fleetwide alert state to screen readers.',
      'Stand Down, reconnects, zoom changes, and reduced motion keep the cue matched to the current session.',
      '462 of 751 planned items are complete (61.52%).',
    ],
  },
  {
    version: '0.4.95',
    implementationPrompts: [603],
    implementationProgress: {
      completed: 461, total: 751, percentage: '61.38%',
      done: 461, partial: 13, active: 0, missing: 277,
    },
    changes: [
      'Ship-console status, maintenance order, damage, stores, and primary actions now stay readable on narrow phones without clipped resource labels.',
      'On short landscape screens, the console header scrolls with the page so critical controls remain reachable.',
      '461 of 751 planned items are complete (61.38%).',
    ],
  },
  {
    version: '0.4.94',
    implementationPrompts: [367],
    implementationProgress: {
      completed: 460, total: 751, percentage: '61.25%',
      done: 460, partial: 13, active: 0, missing: 278,
    },
    changes: [
      'An open shuttle console now completes due trips and shows the shuttle docked at its destination with one reliable visit record.',
      'Arrival retries cannot duplicate docking or history, and late replies from a previous session no longer affect the current shuttle.',
      '460 of 751 planned items are complete (61.25%).',
    ],
  },
  {
    version: '0.4.93',
    implementationPrompts: [381],
    implementationProgress: {
      completed: 459, total: 751, percentage: '61.12%',
      done: 459, partial: 13, active: 0, missing: 279,
    },
    changes: [
      'The Philia can now repair one or two damaged consoles on a docked ship for four materials each.',
      'A fuelled Philia can repair one second eligible ship in the same cycle, with server checks protecting materials, fuel, damage, and retries.',
      '459 of 751 planned items are complete (61.12%).',
    ],
  },
  {
    version: '0.4.92',
    implementationPrompts: [601],
    implementationProgress: {
      completed: 458, total: 751, percentage: '60.99%',
      done: 458, partial: 13, active: 0, missing: 280,
    },
    changes: [
      'Every game screen now keeps cycle, phase, location, authority, next action, and failure state visible in the header.',
      'Incomplete session details stay visible as Unknown or Unavailable so missing status cannot silently disappear.',
      '458 of 751 planned items are complete (60.99%).',
    ],
  },
  {
    version: '0.4.91',
    implementationPrompts: [318],
    implementationProgress: {
      completed: 457, total: 751, percentage: '60.85%',
      done: 457, partial: 13, active: 0, missing: 281,
    },
    changes: [
      'Reaching a New Eden candidate now records that discovery from the session’s protected chart without revealing other candidate locations.',
      'Candidate discoveries survive reconnects, and each ship sees only its own discovery history.',
      '457 of 751 planned items are complete (60.85%).',
    ],
  },
  {
    version: '0.4.90',
    implementationPrompts: [317],
    implementationProgress: {
      completed: 456, total: 751, percentage: '60.72%',
      done: 456, partial: 13, active: 0, missing: 282,
    },
    changes: [
      'Ships in the Ion Nebula now make its printed 3+ damage check when maintenance begins; ships at the Unstable Star make its printed 4+ check.',
      'The server uses each ship’s protected location and preserves one result through retries and reconnects.',
      '456 of 751 planned items are complete (60.72%).',
    ],
  },
  {
    version: '0.4.89',
    implementationPrompts: [316],
    implementationProgress: {
      completed: 455, total: 751, percentage: '60.59%',
      done: 455, partial: 13, active: 0, missing: 283,
    },
    changes: [
      'Repeated arrival updates now resolve to one mission, attack, discovery, hazard, or reward record instead of creating duplicates.',
      'Movement retries reuse the same arrival identities, so reconnects and brief contention cannot repeat an arrival effect.',
      '455 of 751 planned items are complete (60.59%).',
    ],
  },
  {
    version: '0.4.88',
    implementationPrompts: [311],
    implementationProgress: {
      completed: 454, total: 751, percentage: '60.45%',
      done: 454, partial: 13, active: 0, missing: 284,
    },
    changes: [
      'A fleet group can now return to an Abandoned Wolf Supply Outpost for one new mission opportunity in each eligible cycle.',
      'The mission stays hidden until the facilitator reveals it, and returning in the same cycle cannot create a duplicate opportunity.',
      '454 of 751 planned items are complete (60.45%).',
    ],
  },
  {
    version: '0.4.87',
    implementationPrompts: [310],
    implementationProgress: {
      completed: 453, total: 751, percentage: '60.32%',
      done: 453, partial: 13, active: 0, missing: 285,
    },
    changes: [
      'A fleet group can now return to the Unstable Star for one new mission opportunity in each eligible cycle.',
      'Leaving and returning in the same cycle cannot duplicate the opportunity or its eventual rewards.',
      '453 of 751 planned items are complete (60.32%).',
    ],
  },
  {
    version: '0.4.86',
    implementationPrompts: [315],
    implementationProgress: {
      completed: 452, total: 751, percentage: '60.19%',
      done: 452, partial: 13, active: 0, missing: 286,
    },
    changes: [
      'The first time a fleet group reaches a mission system, the facilitator now receives one mission opportunity for that group.',
      'Split fleet groups can each discover the same mission system once, while returning to a system no longer creates a duplicate opportunity.',
      '452 of 751 planned items are complete (60.19%).',
    ],
  },
  {
    version: '0.4.85',
    implementationPrompts: [312],
    implementationProgress: {
      completed: 450, total: 751, percentage: '59.92%',
      done: 450, partial: 14, active: 0, missing: 287,
    },
    changes: [
      'Entering an active Wolf Outpost or Fortress now queues its required attack for the arriving fleet group with the correct printed minimum force.',
      'Away missions stay locked while that Wolf base is operational and reopen after the fleet group leaves the system.',
      '450 of 751 planned items are complete (59.92%).',
    ],
  },
  {
    version: '0.4.84',
    implementationPrompts: [278],
    implementationProgress: {
      completed: 447, total: 751, percentage: '59.52%',
      done: 447, partial: 15, active: 0, missing: 289,
    },
    changes: [
      'Gorgoneion, base Capybara, Warrior, and Vulcan Captains now receive a private workspace containing only their own vessel policy and procedures.',
      'Live controls appear only where server authority is connected, while unavailable procedures are labeled clearly without exposing another vessel\'s actions.',
      '447 of 751 planned items are complete (59.52%).',
    ],
  },
  {
    version: '0.4.83',
    implementationProgress: {
      completed: 434, total: 751, percentage: '57.79%',
      done: 434, partial: 16, active: 0, missing: 301,
    },
    changes: [
      'Blacksmith console repair now connects reliably from player browsers after deployment.',
      '434 of 751 planned items are complete (57.79%).',
    ],
  },
  {
    version: '0.4.82',
    implementationPrompts: ['203a', 382],
    implementationProgress: {
      completed: 434, total: 751, percentage: '57.79%',
      done: 434, partial: 16, active: 0, missing: 301,
    },
    changes: [
      'Icebreaker Engineers now have live maintenance, charging, stores, cargo distribution, and Blacksmith controls in one working route.',
      'Blacksmith can repair up to two damaged consoles for four materials each, and a fuelled craft can continue repairs on a second ship during the same cycle.',
      '434 of 751 planned items are complete (57.79%).',
    ],
  },
  {
    version: '0.4.81',
    implementationPrompts: ['524a'],
    implementationProgress: {
      completed: 432, total: 751, percentage: '57.52%',
      done: 432, partial: 16, active: 0, missing: 303,
    },
    changes: [
      'The Dione President can now gain or spend political capital from a resolved crisis, with a live balance and history in the President workspace.',
      'Each crisis can grant one point, the balance stays between zero and eight, and players cannot edit it directly.',
      '432 of 751 planned items are complete (57.52%).',
    ],
  },
  {
    version: '0.4.80',
    implementationPrompts: ['193b'],
    implementationProgress: {
      completed: 431, total: 751, percentage: '57.39%',
      done: 431, partial: 16, active: 0, missing: 304,
    },
    changes: [
      'The Dione President now has one workspace for fleet policy, crisis decisions, political capital, addresses, visits, and election actions.',
      'Each record is tied to the active President console, kept in a shared audit history, and cannot apply facilitator or ship effects by itself.',
      '431 of 751 planned items are complete (57.39%).',
    ],
  },
  {
    version: '0.4.79',
    implementationPrompts: [373],
    implementationProgress: {
      completed: 419, total: 751, percentage: '55.79%',
      done: 419, partial: 16, active: 0, missing: 316,
    },
    changes: [
      'A Wolf attack now catches every travelling shuttle and parks it at the nearest legal ship before combat begins.',
      'Split fleets stay separate, and equally near ships use the same fixed fleet order every time.',
      'Attack declaration records the complete parking result atomically; later combat stages remain separate work.',
      '419 of 751 planned items are complete (55.79%).',
    ],
  },
  {
    version: '0.4.78',
    implementationPrompts: [388],
    implementationProgress: {
      completed: 417, total: 751, percentage: '55.53%',
      done: 417, partial: 16, active: 0, missing: 318,
    },
    changes: [
      'The Highwall can now conduct two mining operations during Coordination, choosing either materials or strytium ore for each operation.',
      'A fuelled Highwall gains a third operation, and every result is rolled and recorded by the fleet system before cargo changes.',
      '417 of 751 planned items are complete (55.53%).',
    ],
  },
  {
    version: '0.4.77',
    implementationPrompts: [387],
    implementationProgress: {
      completed: 416, total: 751, percentage: '55.39%',
      done: 416, partial: 16, active: 0, missing: 319,
    },
    changes: [
      'A service-shuttle recharge now resolves a production console immediately and reports the exact resource result.',
      'Fuel Refinery and Capybara production choices are included in the same protected command, so a retry cannot repeat the effect.',
      'Deferred consoles such as Jump Drive still keep their new charge for the appropriate later procedure.',
      '416 of 751 planned items are complete (55.39%).',
    ],
  },
  {
    version: '0.4.76',
    implementationPrompts: [386],
    implementationProgress: {
      completed: 415, total: 751, percentage: '55.26%',
      done: 415, partial: 16, active: 0, missing: 320,
    },
    changes: [
      'A fuelled Black Sheep, Condor, or Wobbly can now add one console charge to its docked host during Coordination.',
      'The current shuttle holder chooses an eligible console once per cycle; existing charges, damaged consoles, stale controls, and repeated requests remain protected.',
      'Console effects still resolve through their own procedures after the service shuttle adds the charge.',
      '415 of 751 planned items are complete (55.26%).',
    ],
  },
  {
    version: '0.4.75',
    implementationPrompts: [372],
    implementationProgress: {
      completed: 405, total: 751, percentage: '53.93%',
      done: 405, partial: 16, active: 0, missing: 330,
    },
    changes: [
      'AEGIS Press access now lets the enabled SNN Press shuttle request departure and begin transit while general airspace remains closed.',
      'The exception applies only to SNN; other shuttles still wait for Airspace Open, and paused, expired, or attack-locked movement remains blocked.',
      '405 of 751 planned items are complete (53.93%).',
    ],
  },
  {
    version: '0.4.74',
    implementationPrompts: [192],
    implementationProgress: {
      completed: 391, total: 751, percentage: '52.06%',
      done: 391, partial: 16, active: 0, missing: 344,
    },
    changes: [
      'The Dione Engineer can launch Maliades during a Wolf attack when Fighter Bay 10♦ is charged and operational.',
      'The launch is committed once against the live attack state; damaged, uncharged, stale, repeated, and cross-role attempts are blocked.',
      '391 of 751 planned items are complete (52.06%).',
    ],
  },
  {
    version: '0.4.73',
    implementationPrompts: [179],
    implementationProgress: {
      completed: 389, total: 751, percentage: '51.80%',
      done: 389, partial: 16, active: 0, missing: 346,
    },
    changes: [
      'The AEGIS Admiral can publish fleet policy and defence coordination to a shared fleet board.',
      'Published directives remain available across joined screens, while server authority keeps the channel limited to AEGIS command and established relief access.',
      '389 of 751 planned items are complete (51.80%).',
    ],
  },
  {
    version: '0.4.72',
    implementationPrompts: ['140a', '140b', '140c'],
    implementationProgress: {
      completed: 386, total: 751, percentage: '51.40%',
      done: 386, partial: 16, active: 0, missing: 349,
    },
    changes: [
      'Current holders of cargo-transfer shuttles can move survivors from the docked host to another active ship in their fleet group.',
      'Each craft moves at most 5,000 survivors per cycle, and both ships remain on their printed population tracks without exceeding the receiving ship’s starting maximum.',
      'The server commits both population counters, craft usage, the audit event, and an exact-retry receipt together so concurrent or repeated requests cannot duplicate a transfer.',
      '386 of 751 planned items are complete (51.40%).',
    ],
  },
  {
    version: '0.4.71',
    implementationPrompts: [149, 150, 531],
    implementationProgress: {
      completed: 381, total: 751, percentage: '50.73%',
      done: 381, partial: 17, active: 0, missing: 353,
    },
    changes: [
      'Facilitators can activate or release docking quarantine for ships named by a delivered Disease Outbreak.',
      'Each quarantined ship accepts at most one inbound shuttle per cycle, with the limit committed atomically alongside custody and docking.',
      'Reconnects, handoffs, return loops, retries, and same-crisis reactivation cannot reset the docking limit; fleet communications remain available.',
      '381 of 751 planned items are complete (50.73%).',
    ],
  },
  {
    version: '0.4.70',
    implementationPrompts: ['140f'],
    implementationProgress: {
      completed: 378, total: 751, percentage: '50.33%',
      done: 378, partial: 17, active: 0, missing: 356,
    },
    changes: [
      'Shuttles parked aboard a ship now survive its destruction in the custody of their current holder.',
      'Destroyed-host docks and pending departures are removed atomically while shuttle cargo, fuel, control, and visit history remain intact.',
      'Retained craft stay explicitly undocked until they have a legal living-ship destination, so the server never invents a replacement host.',
      '378 of 751 planned items are complete (50.33%).',
    ],
  },
  {
    version: '0.4.69',
    implementationPrompts: ['106c'],
    implementationProgress: {
      completed: 377, total: 751, percentage: '50.20%',
      done: 377, partial: 17, active: 0, missing: 357,
    },
    changes: [
      'Ticker priority changes now keep the exact moving message instance on screen until its last glyph exits, including on mobile browsers.',
      'Red Alert enters immediately behind the retained Press or Air Traffic Control tail; only future offscreen repetitions are removed.',
      'The release gate now proves stable physical copy identity, immediate right-edge entry, constant speed, non-overlap, two Stand Down passes, and Press resumption.',
      '377 of 751 planned items are complete (50.20%).',
    ],
  },
  {
    version: '0.4.68',
    implementationPrompts: [142],
    implementationProgress: {
      completed: 377, total: 751, percentage: '50.20%',
      done: 377, partial: 17, active: 0, missing: 357,
    },
    changes: [
      'A new Team Phase cannot begin while an enabled shuttle is missing, duplicated, in transit, or parked at an invalid host.',
      'The server checks the complete shuttle roster before changing the cycle, and legacy sessions retain their canonical starting docks.',
      '377 of 751 planned items are complete (50.20%).',
    ],
  },
  {
    version: '0.4.67',
    implementationPrompts: [129],
    implementationProgress: {
      completed: 374, total: 751, percentage: '49.80%',
      done: 374, partial: 17, active: 0, missing: 360,
    },
    changes: [
      'A damaged shuttle bay now explains why refuelling is unavailable to the affected crew.',
      'The maintenance step can still continue without refuelling, so bay damage does not block unrelated maintenance.',
      '374 of 751 planned items are complete (49.80%).',
    ],
  },
  {
    version: '0.4.66',
    implementationPrompts: [127],
    implementationProgress: {
      completed: 372, total: 751, percentage: '49.53%',
      done: 372, partial: 17, active: 0, missing: 362,
    },
    changes: [
      'Each ordinary fleet ship can now spend one host fuel to refuel one eligible shuttle docked at its single maintenance bay.',
      'Damaged bays cannot refuel, and the server rejects unknown, duplicate, malformed, in-transit, wrong-host, already-fuelled, stale, or unaffordable choices before changing state.',
      'Exact retries return the original result without spending fuel again.',
      '372 of 751 planned items are complete (49.53%).',
    ],
  },
  {
    version: '0.4.65',
    implementationPrompts: [113],
    implementationProgress: {
      completed: 371, total: 751, percentage: '49.40%',
      done: 371, partial: 17, active: 0, missing: 363,
    },
    changes: [
      'Current shuttle holders can now load or unload only the cargo types printed for their craft while it is docked.',
      'Each transfer moves cargo atomically between the shuttle and its one authoritative host, with custody, fleet group, inventory, and quantity rechecked by the server.',
      'Stale custody, transit, duplicate docking, unsupported cargo, malformed ledgers, and exact retries cannot duplicate or partially move stock.',
      '371 of 751 planned items are complete (49.40%).',
    ],
  },
  {
    version: '0.4.64',
    implementationPrompts: [366],
    implementationProgress: {
      completed: 370, total: 751, percentage: '49.27%',
      done: 370, partial: 17, active: 0, missing: 364,
    },
    changes: [
      'A shuttle holder can now begin authoritative transit from an accepted local flight plan while airspace remains open.',
      'The craft leaves its origin immediately, remains undocked for its 60-second server-timed leg, and does not reach the destination until the separate arrival step completes.',
      'Transit stays private to the fleet group and rechecks custody, cycle, route, airspace, and movement locks before changing server state.',
      '370 of 751 planned items are complete (49.27%).',
    ],
  },
  {
    version: '0.4.63',
    implementationPrompts: [365],
    implementationProgress: {
      completed: 369, total: 751, percentage: '49.13%',
      done: 369, partial: 17, active: 0, missing: 365,
    },
    changes: [
      'Current shuttle holders can now request departure to a legal local ship while airspace is open.',
      'The server verifies live custody, fleet-group membership, the current cycle, the movement window, and craft-specific host limits before accepting a group-private flight plan.',
      'An accepted request remains visibly docked and awaiting transit clearance until the separate transit step begins.',
      '369 of 751 planned items are complete (49.13%).',
    ],
  },
  {
    version: '0.4.62',
    implementationPrompts: [363],
    implementationProgress: {
      completed: 368, total: 751, percentage: '49.00%',
      done: 368, partial: 17, active: 0, missing: 366,
    },
    changes: [
      'Handing off or reclaiming a shuttle now moves its authoritative dock to the current holder’s ship in the same server transaction.',
      'Press and Joint Engineering holders resolve from their craft’s current host, while replacement roles resolve from their current assigned vessel.',
      'Ambiguous, inactive, escaping, duplicate, or craft-restricted destinations fail safely before control or docking changes.',
      '368 of 751 planned items are complete (49.00%).',
    ],
  },
  {
    version: '0.4.61',
    implementationPrompts: [362],
    implementationProgress: {
      completed: 367, total: 751, percentage: '48.87%',
      done: 367, partial: 17, active: 0, missing: 367,
    },
    changes: [
      'A shuttle’s printed owner can now hand control to another connected player in the same fleet group and reclaim it later.',
      'The current holder receives a direct shuttle-console link without taking over the printed owner’s console role.',
      'Facilitators can adjudicate control transfers from an active GM instance, while every accepted change is revision-checked and audited by the server.',
      '367 of 751 planned items are complete (48.87%).',
    ],
  },
  {
    version: '0.4.60',
    implementationPrompts: [361],
    implementationProgress: {
      completed: 366, total: 751, percentage: '48.74%',
      done: 366, partial: 17, active: 0, missing: 368,
    },
    changes: [
      'Session start now validates every shuttle and fighter wing against one authoritative owner, craft type, enabled mode, and starting host before play begins.',
      'Joint Engineering Union craft can start only at one of their two assigned ships: Wobbly at Quellon or Refinery 124, and Ally at Shepherd or Icebreaker.',
      'Invalid, duplicate, missing, or changed craft assignments stop the start safely before any game state is written.',
      '366 of 751 planned items are complete (48.74%).',
    ],
  },
  {
    version: '0.4.59',
    implementationPrompts: [247],
    implementationProgress: {
      completed: 364, total: 751, percentage: '48.47%',
      done: 364, partial: 18, active: 0, missing: 369,
    },
    changes: [
      'The Vulcan small-ship workspace now shows the charged Laser Cannon contract: two dice at each of Medium and Short range, with each 4+ dealing one damage.',
      'Reactor charging uses the canonical Laser Cannon identity and shows whether it is currently charged.',
      'The Vulcan Captain brief withholds the combat contract until player-safe combat authority exists, and no premature firing control is exposed.',
      '364 of 751 planned items are complete (48.47%).',
    ],
  },
  {
    version: '0.4.58',
    implementationPrompts: [240],
    implementationProgress: {
      completed: 363, total: 751, percentage: '48.34%',
      done: 363, partial: 18, active: 0, missing: 370,
    },
    changes: [
      'The Gorgoneion small-ship workspace now shows the charged Force Field Projector rule and its before-targeting deadline.',
      'Reactor charging uses the canonical Force Field Projector identity and shows whether it is currently charged.',
      'Ship selection remains unavailable until its server-owned resolver lands, and the workspace exposes no control that could select a ship after targeting begins.',
      '363 of 751 planned items are complete (48.34%).',
    ],
  },
  {
    version: '0.4.57',
    implementationPrompts: [239],
    implementationProgress: {
      completed: 362, total: 751, percentage: '48.20%',
      done: 362, partial: 18, active: 0, missing: 371,
    },
    changes: [
      'The Gorgoneion small-ship workspace now shows its Missile Array rule, including three dice total with one at each range, the exact hit thresholds, and its per-target limit.',
      'Reactor charging now uses the canonical Missile Array identity and shows whether it is currently charged.',
      'Missile Array firing remains explicitly unavailable until its server-owned range-phase resolver lands; the workspace exposes no premature firing control.',
      '362 of 751 planned items are complete (48.20%).',
    ],
  },
  {
    version: '0.4.56',
    implementationPrompts: [498],
    implementationProgress: {
      completed: 361, total: 751, percentage: '48.07%',
      done: 361, partial: 18, active: 0, missing: 372,
    },
    changes: [
      'Facilitators can now record a Wolf console visit and resolve sabotage only after the required ten-second observation, within the one-minute confirmation window.',
      'The server chooses a remaining console for random sabotage with two suspicion, or validates a chosen remaining console with four suspicion, then commits damage and the private audit together.',
      'Failed, expired, or repeated requests cannot consume the cycle action, reroll the outcome, or expose private observation records to player clients.',
      '361 of 751 planned items are complete (48.07%).',
    ],
  },
  {
    version: '0.4.55',
    implementationPrompts: [500],
    implementationProgress: {
      completed: 360, total: 751, percentage: '47.94%',
      done: 360, partial: 18, active: 0, missing: 373,
    },
    changes: [
      'Wolf holders can now deploy a homing beacon at their fleet’s server-verified current system as their private action for the cycle.',
      'A beacon adds exactly five suspicion and schedules pressure for after the next cycle starts; it cannot trigger an attack at cycle start.',
      'Facilitators receive the target, timing, suspicion calculation, clue result, and durable audit while players cannot select or inspect the hidden pressure record.',
      '360 of 751 planned items are complete (47.94%).',
    ],
  },
  {
    version: '0.4.54',
    implementationPrompts: [507],
    implementationProgress: {
      completed: 357, total: 751, percentage: '47.54%',
      done: 357, partial: 18, active: 0, missing: 376,
    },
    changes: [
      'Each committed Intelligence Agent investigation now raises that agent’s private suspicion by exactly two and updates the facilitator’s loyalty record in the same server transaction.',
      'Intelligence Agent suspicion does not create a Wolf clue roll or disclosure; those clues remain exclusive to Wolf-aligned loyalty.',
      '357 of 751 planned items are complete (47.54%).',
    ],
  },
  {
    version: '0.4.53',
    implementationPrompts: [505],
    implementationProgress: {
      completed: 356, total: 751, percentage: '47.40%',
      done: 356, partial: 18, active: 0, missing: 377,
    },
    changes: [
      'The Intelligence Agent can now investigate one connected player in their fleet group during each active cycle and receive a private server-generated report.',
      'Each report is accurate four times in five; the hidden loyalty, accuracy draw, and audit remain outside every player client.',
      '356 of 751 planned items are complete (47.40%).',
    ],
  },
  {
    version: '0.4.52',
    implementationPrompts: [280],
    implementationProgress: {
      completed: 355, total: 751, percentage: '47.27%',
      done: 355, partial: 18, active: 0, missing: 378,
    },
    changes: [
      'Every facilitator-assigned replacement role now has a dedicated console workspace that opens only for the player holding that exact reassignment.',
      'Replacement workspaces show the assigned role and station while withholding controls until an authoritative procedure exists.',
      '355 of 751 planned items are complete (47.27%).',
    ],
  },
  {
    version: '0.4.51',
    implementationPrompts: [166],
    implementationProgress: {
      completed: 354, total: 751, percentage: '47.14%',
      done: 354, partial: 18, active: 0, missing: 379,
    },
    changes: [
      'Core console activation now follows the player’s assigned role or claimed seat, even when a different enabled console is opened by a direct link.',
      'Other enabled consoles remain available as read-only fleet references, while their role and vessel actions stay unavailable to the visiting player.',
      '354 of 751 planned items are complete (47.14%).',
    ],
  },
  {
    version: '0.4.50',
    implementationPrompts: [501],
    implementationProgress: {
      completed: 352, total: 751, percentage: '46.87%',
      done: 352, partial: 19, active: 0, missing: 380,
    },
    changes: [
      'Wolf Agents and Wolf Cult members can now send a short private handler message during an active cycle, adding exactly three suspicion through the server-owned action boundary.',
      'Only the sending Wolf and facilitator receive the message; exact retries do not send it or apply suspicion twice.',
      '352 of 751 planned items are complete (46.87%).',
    ],
  },
  {
    version: '0.4.49',
    implementationPrompts: [504],
    implementationProgress: {
      completed: 351, total: 751, percentage: '46.74%',
      done: 351, partial: 19, active: 0, missing: 381,
    },
    changes: [
      'Each Wolf suspicion change now leaves a durable private record of its source, calculation, clue roll, disclosure, actor, and cycle.',
      'Facilitators can audit the history in the console while players, observers, and clients cannot read or alter it.',
      '351 of 751 planned items are complete (46.74%).',
    ],
  },
  {
    version: '0.4.48',
    implementationPrompts: [503],
    implementationProgress: {
      completed: 350, total: 751, percentage: '46.60%',
      done: 350, partial: 19, active: 0, missing: 382,
    },
    changes: [
      'Committed Wolf actions now return the acting Wolf a replay-safe private receipt while keeping clue details facilitator-only.',
      'Affected crews receive only the authoritative operational consequence, and the facilitator console receives the complete action and audit record.',
      '350 of 751 planned items are complete (46.60%).',
    ],
  },
  {
    version: '0.4.47',
    implementationPrompts: [502],
    implementationProgress: {
      completed: 349, total: 751, percentage: '46.47%',
      done: 349, partial: 19, active: 0, missing: 383,
    },
    changes: [
      'A committed Wolf supply sabotage now applies its printed suspicion increment before one server-owned d6 clue roll.',
      'The facilitator console receives the exact suspicion calculation and source-defined clue instruction while players and observers cannot read or forge the disclosure.',
      '349 of 751 planned items are complete (46.47%).',
    ],
  },
  {
    version: '0.4.46',
    implementationPrompts: [497, 499],
    implementationProgress: {
      completed: 348, total: 751, percentage: '46.34%',
      done: 348, partial: 19, active: 0, missing: 384,
    },
    changes: [
      'A live Wolf can now sabotage one resource stored on a shuttle controlled by their cover role; the server destroys half with losses rounded down and adds two suspicion.',
      'Invalid targets leave the cycle action available, while a committed action, its audit, and hidden identity remain private and cannot be forged by any client.',
      '348 of 751 planned items are complete (46.34%).',
    ],
  },
  {
    version: '0.4.45',
    implementationPrompts: [157],
    implementationProgress: {
      completed: 346, total: 751, percentage: '46.07%',
      done: 346, partial: 19, active: 0, missing: 386,
    },
    changes: [
      'A Wolf attack that overruns into the next Team Phase now keeps airspace closed and parked shuttles at their live hosts until the facilitator resolves the attack.',
      '346 of 751 planned items are complete (46.07%).',
    ],
  },
  {
    version: '0.4.44',
    implementationPrompts: [147],
    implementationProgress: {
      completed: 343, total: 751, percentage: '45.67%',
      done: 343, partial: 19, active: 0, missing: 389,
    },
    changes: [
      'Wolf attack preparation now keeps every shuttle parked while giving battle-table actions only to Maliades, Highwall, Boa, and the three printed fighter wings.',
      'Boarding-support, repair, scouting, cargo, and service shuttles remain available for their printed later steps without appearing as range-combat craft.',
      '343 of 751 planned items are complete (45.67%).',
    ],
  },
  {
    version: '0.4.43',
    implementationPrompts: [572],
    implementationProgress: {
      completed: 342, total: 751, percentage: '45.54%',
      done: 342, partial: 20, active: 0, missing: 389,
    },
    changes: [
      'Capybara maintenance now automatically uses the printed replacement ration schedule when survivor population reaches 15,000 and 5,000.',
      'The live console shows the active survivor band and matching food and water costs, while reaching zero population adds two unrest only once.',
      '342 of 751 planned items are complete (45.54%).',
    ],
  },
  {
    version: '0.4.42',
    implementationPrompts: [198, 199, 200, 208, 209, 220, 221, 228, 229, 230],
    implementationProgress: {
      completed: 341, total: 751, percentage: '45.41%',
      done: 341, partial: 20, active: 0, missing: 390,
    },
    changes: [
      'Icebreaker, Shepherd, Quellon, and Refinery 124 can now resolve every charged food, water, mining, and refining console through the authoritative maintenance controls.',
      'Each duplicate production console keeps its own charge, while Refinery 124 converts a chosen bounded amount of ore to fuel one-for-one with its upgraded allowance.',
      '341 of 751 planned items are complete (45.41%).',
    ],
  },
  {
    version: '0.4.41',
    implementationPrompts: [594],
    implementationProgress: {
      completed: 330, total: 751, percentage: '43.94%',
      done: 330, partial: 20, active: 0, missing: 401,
    },
    changes: [
      'Facilitator decisions now visibly identify their source, the authorized facilitator, and the server-recorded time wherever the decision result appears.',
      'Replacement eligibility and role assignment keep the same actor and time through safe retries without exposing facilitator identity to player projections.',
      '330 of 751 planned items are complete (43.94%).',
    ],
  },
  {
    version: '0.4.40',
    implementationPrompts: [591],
    implementationProgress: {
      completed: 329, total: 751, percentage: '43.81%',
      done: 329, partial: 21, active: 0, missing: 401,
    },
    changes: [
      'Every full-ship maintenance console now shows a vessel-specific reference for its exact numbered sequence, ration costs, unrest and damage checks, reactor capacity, and cycle-end charge and shuttle-fuel expiry.',
      'The reference keeps the established space-console display and monospace typography on phone, landscape, and desktop layouts.',
      '329 of 751 planned items are complete (43.81%).',
    ],
  },
  {
    version: '0.4.39',
    implementationPrompts: [561],
    implementationProgress: {
      completed: 320, total: 751, percentage: '42.61%',
      done: 320, partial: 23, active: 0, missing: 408,
    },
    changes: [
      'Destroying the last active full fleet ship now creates a distinct total fleet loss outcome and freezes active play in the same server transaction.',
      'Survivors, escape pods, shuttles, and small craft remain readable for endgame evaluation after the full fleet is lost.',
      '320 of 751 planned items are complete (42.61%).',
    ],
  },
  {
    version: '0.4.38',
    implementationPrompts: [560],
    implementationProgress: {
      completed: 319, total: 751, percentage: '42.48%',
      done: 319, partial: 23, active: 0, missing: 409,
    },
    changes: [
      'Pursuit failure now freezes every classified gameplay callable, including facilitator notes, private calls, Android disclosure, cycle transmissions, and airspace or clock changes.',
      'A risk-based regression gate requires each new callable to use the terminal-phase guard or document why it must remain available for setup, lifecycle, read-only, or debrief work.',
      '319 of 751 planned items are complete (42.48%).',
    ],
  },
  {
    version: '0.4.37',
    implementationPrompts: ['140g'],
    implementationProgress: {
      completed: 318, total: 751, percentage: '42.34%',
      done: 318, partial: 23, active: 0, missing: 410,
    },
    changes: [
      'Facilitators can now transfer every retained store from a destroyed ship to a living ship in the same fleet group with one server-authoritative action.',
      'The transfer reconciles both resource ledgers and their audit history atomically, rejects stale or repeated allocations, and keeps private fleet-group details off the shared session view.',
      '318 of 751 planned items are complete (42.34%).',
    ],
  },
  {
    version: '0.4.36',
    implementationPrompts: ['485a'],
    implementationProgress: {
      completed: 317, total: 751, percentage: '42.21%',
      done: 317, partial: 23, active: 0, missing: 411,
    },
    changes: [
      'Pursuit Track panels now use each ship or faction treatment during normal operations and switch to hostile danger red only while authoritative Red Alert is active.',
      'Critical and terminal pursuit meaning remains visible in text and amber emphasis when Red Alert is inactive, including reduced-motion and compact layouts.',
      '317 of 751 planned items are complete (42.21%).',
    ],
  },
  {
    version: '0.4.35',
    implementationProgress: {
      completed: 316, total: 751, percentage: '42.08%',
      done: 316, partial: 23, active: 0, missing: 412,
    },
    changes: [
      'Ticker priority changes now preserve every Press copy already painted, remove only repetitions that have not entered, and append Red Alert behind the retained tail without overlap or a blank reset.',
      'Cycle 0 airspace remains the lowest-priority standing bulletin; Press and one-pass airspace changes share the middle tier; Aegis Red Alert and its two-pass Stand Down remain highest priority.',
      '316 of 751 planned items are complete (42.08%).',
    ],
  },
  {
    version: '0.4.34',
    implementationProgress: {
      completed: 316, total: 751, percentage: '42.08%',
      done: 316, partial: 23, active: 0, missing: 412,
    },
    changes: [
      'AEGIS Red Alert now waits for the lower-priority ticker copy already staged at the right edge to finish, then enters immediately behind it without replaying the lower-priority pool.',
      'Settings buttons and fields now keep the fleet console typeface instead of falling back to browser Arial.',
      '316 of 751 planned items are complete (42.08%).',
    ],
  },
  {
    version: '0.4.33',
    implementationPrompts: [105],
    implementationProgress: {
      completed: 314, total: 751, percentage: '41.81%',
      done: 314, partial: 23, active: 0, missing: 414,
    },
    changes: [
      'When any fleet group’s server-owned pursuit reaches 10 at a cycle handoff, the session now enters one authoritative failure state and freezes normal gameplay controls and mutations.',
      'The failure result is replay-safe and visible without revealing another fleet group’s location or pursuit score.',
      '314 of 751 planned items are complete (41.81%).',
    ],
  },
  {
    version: '0.4.31',
    implementationPrompts: [306],
    implementationProgress: {
      completed: 310, total: 751, percentage: '41.28%',
      done: 310, partial: 24, active: 0, missing: 417,
    },
    changes: [
      'Movement and successful jumps now reduce only the moving fleet group’s pursuit by the destination’s printed shortest-path depth from 0000.',
      '310 of 751 planned items are complete (41.28%).',
    ],
  },
  {
    version: '0.4.30',
    implementationPrompts: [486],
    implementationProgress: {
      completed: 309, total: 751, percentage: '41.15%',
      done: 309, partial: 24, active: 0, missing: 418,
    },
    changes: [
      'Wolf attack calculations now snapshot the committed server-owned pursuit values and reject missing, malformed, orphaned, or concurrently changed authority.',
      '309 of 751 planned items are complete (41.15%).',
    ],
  },
  {
    version: '0.4.29',
    implementationPrompts: [305],
    implementationProgress: {
      completed: 308, total: 751, percentage: '41.01%',
      done: 308, partial: 24, active: 0, missing: 419,
    },
    changes: [
      'At each numbered cycle handoff, every fleet group’s server-owned pursuit rises by 2 exactly once; a group in the Ion Nebula keeps its current value.',
      'Pursuit updates now reach facilitator and group-local player trackers atomically without exposing another group’s score.',
      '308 of 751 planned items are complete (41.01%).',
    ],
  },
  {
    version: '0.4.28',
    implementationPrompts: [485],
    implementationProgress: {
      completed: 307, total: 751, percentage: '40.88%',
      done: 307, partial: 24, active: 0, missing: 420,
    },
    changes: [
      'Cycle 1 pursuit now comes from one server-owned fleet-group value initialized at 2, and every pursuit tracker reads that authority instead of recalculating pressure in the browser.',
      'Missing or malformed pursuit telemetry now stays visibly pending and cannot declare the fleet surrounded.',
      '307 of 751 planned items are complete (40.88%).',
    ],
  },
  {
    version: '0.4.27',
    implementationPrompts: [602],
    implementationProgress: {
      completed: 306, total: 751, percentage: '40.75%',
      done: 306, partial: 24, active: 0, missing: 421,
    },
    changes: [
      'Every console now provides a visible keyboard return to its logical parent, with explicit confirmation before leaving the session from locked or root screens.',
      '306 of 751 planned items are complete (40.75%).',
    ],
  },
  {
    version: '0.4.26',
    implementationPrompts: [583],
    implementationProgress: {
      completed: 305, total: 751, percentage: '40.61%',
      done: 305, partial: 25, active: 0, missing: 421,
    },
    changes: [
      'Facilitators now see the Capybara expansion\'s +6 Wolf attack-capacity guidance without an automatic attack change.',
      '305 of 751 planned items are complete (40.61%).',
    ],
  },
  {
    version: '0.4.25',
    implementationPrompts: [582],
    implementationProgress: {
      completed: 304, total: 751, percentage: '40.48%',
      done: 304, partial: 25, active: 0, missing: 422,
    },
    changes: [
      'Capybara Captain and Recycler now receive complete, role-specific objectives in their private briefs.',
      '304 of 751 planned items are complete (40.48%).',
    ],
  },
  {
    version: '0.4.24',
    implementationPrompts: [670],
    implementationProgress: {
      completed: 302, total: 751, percentage: '40.21%',
      done: 302, partial: 25, active: 0, missing: 424,
    },
    changes: [
      'Authorized additional GMs can now join an active session from Role Select at any time, and the GM console clearly shows that additional authorized access remains available.',
      'GM access authorization, active session membership, core-station conflicts, and exact console identity protections remain enforced.',
      '302 of 751 planned items are complete (40.21%).',
    ],
  },
  {
    version: '0.4.23',
    implementationPrompts: [659],
    implementationProgress: {
      completed: 301, total: 751, percentage: '40.08%',
      done: 301, partial: 25, active: 0, missing: 425,
    },
    changes: [
      'Console, connection, setup, accessibility, motion, update, and changelog copy now follow one checked-in fleet vocabulary: the numbered clock is always a cycle, connection labels name the fleet link and session state, and retired middleware and vendor wording is removed.',
      '301 of 751 planned items are complete (40.08%).',
    ],
  },
  {
    version: '0.4.22',
    implementationProgress: {
      completed: 295, total: 751, percentage: '39.28%',
      done: 295, partial: 24, active: 0, missing: 432,
    },
    changes: [
      'Players aboard a destroyed ship now enter a dedicated escape screen, keep their identity, and use a reconnect-safe flee action before GM reassignment.',
      'Setup now explains Dione, Union, Wolf-card, and Capybara expansion effects before the facilitator locks one of the supported 8–20 player rosters.',
      'Each connected player can see their own ship, role, device mode, and private-brief route while the facilitator keeps the complete casting roster.',
      'Admitting Voyage 33-0 now activates its private motivated-role hooks exactly once for existing entitled Refinery 124 and Doctor roles; docking and maintenance remain pending.',
      '295 of 751 planned items are complete (39.28%).',
    ],
  },
  {
    version: '0.4.21',
    implementationProgress: {
      completed: 292, total: 751, percentage: '38.88%',
      done: 292, partial: 23, active: 0, missing: 436,
    },
    changes: [
      'The console now keeps its spacefaring monospace type across every screen, including headings and inherited body text on phones.',
      '292 of 751 planned items are complete (38.88%).',
    ],
  },
  {
    version: '0.4.20',
    implementationProgress: {
      completed: 292, total: 751, percentage: '38.88%',
      done: 292, partial: 23, active: 0, missing: 436,
    },
    changes: [
      'The GM name field label again uses the stable console caption type on phones, short screens, and desktop displays.',
      '292 of 751 planned items are complete (38.88%).',
    ],
  },
  {
    version: '0.4.19',
    implementationPrompts: [249, 588, 610, 614],
    implementationProgress: {
      completed: 292, total: 751, percentage: '38.88%',
      done: 292, partial: 23, active: 0, missing: 436,
    },
    changes: [
      'GM-authorized Voyage 33-0 admission now adds its 40,000 survivors and printed obligations to the searchable fleet roster without creating an unsupported role or choosing a host.',
      'The private Intelligence Agent loyalty card now uses its correct label, and reduced-motion mode stops the remaining intrusion and contact-plot presentation effects.',
      'Connection lease testing now covers twenty players renewing together while obsolete devices expire without releasing anyone else’s seat.',
      '292 of 751 planned items are complete (38.88%).',
    ],
  },
  {
    version: '0.4.18',
    implementationPrompts: [616, 617],
    implementationProgress: {
      completed: 288, total: 751, percentage: '38.35%',
      done: 288, partial: 24, active: 0, missing: 439,
    },
    changes: [
      'Delayed disconnect requests no longer clear a connection you have already renewed.',
      'Supported GM removal and release actions recover safely when the server response is lost, without repeating the action against a replacement.',
      '288 of 751 planned items are complete (38.35%).',
    ],
  },
  {
    version: '0.4.17',
    implementationPrompts: ['031a'],
    implementationProgress: {
      completed: 286, total: 751, percentage: '38.08%',
      done: 286, partial: 24, active: 0, missing: 441,
    },
    changes: [
      'Browse enabled ships, roles, and Press from one searchable console catalog, with clear open, yours, and read-only status.',
      'Entering an open core console claims it safely. Occupied consoles remain available to inspect, and GM console access keeps its existing controls.',
      '286 of 751 planned items are complete (38.08%).',
    ],
  },
  {
    version: '0.4.16',
    changes: [
      "Scrap now stays in the enabled Capybara, Macaw, and Boa ledgers, so other ships cannot create, carry, or spend it.",
      "284 of 751 planned items are complete (37.82%).",
    ],
  },
  {
    version: '0.4.15',
    implementationPrompts: [613, '589a'],
    implementationProgress: {
      completed: 281, total: 751, percentage: '37.42%',
      done: 281, partial: 24, active: 0, missing: 446,
    },
    changes: [
      'A delayed reconnect response from an old session no longer disconnects you from a newer session.',
      'Motion-safety acknowledgement renews after 24 hours even when the console stays open. Closing a dialog restores keyboard focus to the control you were using.',
      '281 of 751 planned items are complete (37.42%).',
    ],
  },
  {
    version: '0.4.14',
    implementationProgress: {
      completed: 278, total: 751, percentage: '37.02%',
      done: 278, partial: 24, active: 0, missing: 449,
    },
    changes: [
      'Fleet broadcasts now keep Press, Aegis alerts, Stand Down, and current ATC status moving through the same readable ticker without dropping visible text or overlapping messages.',
      'Stand Down plays twice, then the latest eligible Press news resumes, including with reduced motion.',
      '278 of 751 planned items are complete (37.02%).',
    ],
  },
  {
    version: '0.4.13',
    implementationProgress: {
      completed: 278, total: 751, percentage: '37.02%',
      done: 278, partial: 24, active: 0, missing: 449,
    },
    changes: [
      'ATC now says only Airspace Closed or Airspace Open. Cycle information stays on the pursuit tracker.',
      '278 of 751 planned items are complete (37.02%).',
    ],
  },
  {
    version: '0.4.12',
    implementationPrompts: [624],
    implementationProgress: {
      completed: 278, total: 751, percentage: '37.02%',
      done: 278, partial: 24, active: 0, missing: 449,
    },
    changes: [
      'The console keeps your saved session and queued commands while a new app shell waits for you to apply it. Applying and reloading are separate deliberate actions, so an update does not interrupt an active session.',
      '278 of 751 planned items are complete (37.02%).',
    ],
  },
  {
    version: '0.4.11',
    implementationPrompts: [612],
    implementationProgress: {
      completed: 277, total: 751, percentage: '36.88%',
      done: 277, partial: 24, active: 0, missing: 450,
    },
    changes: [
      'Saved sessions now show a clear reconnecting or offline marker while preserving the last usable view, and the marker no longer overlaps role selection on small screens.',
      '277 of 751 planned items are complete (36.88%).',
    ],
  },
  {
    version: '0.4.10',
    implementationPrompts: [638],
    implementationProgress: {
      completed: 276, total: 751, percentage: '36.75%',
      done: 276, partial: 25, active: 0, missing: 450,
    },
    changes: [
      'The game clock now uses Cycle throughout the console. ATC starts with Airspace Closed in Cycle 0 and shows the current open or closed status without outdated announcements returning.',
      'The ticker stays visible when replacing an old announcement in reduced motion. Reconnecting also preserves your seat when an older session needs its seat records repaired.',
      '276 of 751 planned items are complete (36.75%).',
    ],
  },
  {
    version: '0.4.9',
    implementationPrompts: [633],
    implementationProgress: {
      completed: 275, total: 751, percentage: '36.62%',
      done: 275, partial: 25, active: 0, missing: 451,
    },
    changes: [
      'If too many join attempts temporarily pause access, the console shows how long to wait. Connection errors give clearer guidance without automatically repeating your action.',
      '275 of 751 planned items are complete (36.62%).',
    ],
  },
  {
    version: '0.4.8',
    implementationProgress: {
      completed: 274, total: 751, percentage: '36.48%',
      done: 274, partial: 25, active: 0, missing: 452,
    },
    changes: [
      'The fleet ticker stays visible from joining at Cycle 0, including while scrolling and between broadcasts. ATC returns when the news ends, and new Press reports no longer get stuck behind ATC.',
      '274 of 751 planned items are complete (36.48%).',
    ],
  },
  {
    version: '0.4.7',
    implementationProgress: {
      completed: 274, total: 751, percentage: '36.48%',
      done: 274, partial: 25, active: 0, missing: 452,
    },
    changes: [
      'Air Traffic Control broadcasts appear as soon as you join at Cycle 0, before any news is published. Existing Cycle 0 sessions recover the missing dispatch automatically.',
      '274 of 751 planned items are complete (36.48%).',
    ],
  },
  {
    version: '0.4.6',
    implementationProgress: {
      completed: 274, total: 751, percentage: '36.48%',
      done: 274, partial: 24, active: 0, missing: 453,
    },
    changes: [
      'News stays visible while fonts load and returns after an alert ends. Dismissing newer news restores earlier active dispatches.',
      '274 of 751 planned items are complete (36.48%).',
    ],
  },
  {
    version: '0.4.5',
    implementationPrompts: ['594'],
    implementationProgress: {
      completed: 273,
      total: 751,
      percentage: '36.35%',
      done: 273,
      partial: 24,
      active: 0,
      missing: 454,
    },
    changes: [
      'Facilitator decisions now show their source, actor record, and recorded time wherever that metadata is available to the viewer.',
      'Private player rulings keep hidden actor identities private, while replacement decisions clearly mark unavailable actor and time metadata.',
      '273 of 751 planned items are complete (36.35%).',
    ],
  },
  {
    version: '0.4.4',
    implementationPrompts: ['609'],
    implementationProgress: {
      completed: 273,
      total: 751,
      percentage: '36.35%',
      done: 273,
      partial: 23,
      active: 0,
      missing: 455,
    },
    changes: [
      'Live updates now announce new phase, attack, parking, threshold, denial, and ending changes once without repeating the same listener snapshot.',
      '273 of 751 planned items are complete (36.35%).',
    ],
  },
  {
    version: '0.4.1',
    implementationPrompts: ['535'],
    implementationProgress: {
      completed: 272,
      total: 751,
      percentage: '36.22%',
      done: 272,
      partial: 21,
      active: 0,
      missing: 458,
    },
    changes: [
      'Facilitators can privately record the President’s response and their chosen consequence for Civil Unrest, linked to the teams’ current grievances.',
      '272 of 751 planned items are complete (36.22%).',
    ],
  },
  {
    version: '0.4.0',
    implementationPrompts: ['533', '534'],
    implementationProgress: {
      completed: 268,
      total: 751,
      percentage: '35.69%',
      done: 268,
      partial: 21,
      active: 0,
      missing: 462,
    },
    changes: [
      'Facilitators can privately record how they respond to religious zealotry, with saved decisions kept separate from later crises.',
      'Affected teams can write Civil Unrest grievances for their team and facilitators or share them publicly with the table.',
      '268 of 751 planned items are complete (35.69%).',
    ],
  },
  {
    version: '0.3.105',
    implementationPrompts: ['611a'],
    implementationProgress: {
      completed: 264,
      total: 751,
      percentage: '35.15%',
      done: 264,
      partial: 21,
      active: 0,
      missing: 466,
    },
    changes: [
      'Console access status now matches the CIC readout style and wraps cleanly on narrow screens.',
      '264 of 751 planned items are complete (35.15%).',
    ],
  },
  {
    version: '0.3.104',
    implementationPrompts: ['602a'],
    implementationProgress: {
      completed: 263,
      total: 751,
      percentage: '35.02%',
      done: 263,
      partial: 21,
      active: 0,
      missing: 467,
    },
    changes: [
      'Shuttle return controls lead to your owning console or safely return to role selection if that ship is unavailable, while preserving your role and queued actions.',
      '263 of 751 planned items are complete (35.02%).',
    ],
  },
  {
    version: '0.3.103',
    implementationPrompts: [530],
    implementationProgress: {
      completed: 262,
      total: 751,
      percentage: '34.89%',
      done: 262,
      partial: 21,
      active: 0,
      missing: 468,
    },
    changes: [
      'Facilitators can deliver outbreak reports naming affected ships, reported work restrictions, and escalation risks while keeping their notes private.',
      '262 of 751 planned items are complete (34.89%).',
    ],
  },
  {
    version: '0.3.102',
    implementationPrompts: [674],
    implementationProgress: {
      completed: 261,
      total: 751,
      percentage: '34.75%',
      done: 261,
      partial: 21,
      active: 0,
      missing: 469,
    },
    changes: [
      'GM ship viewing is now quiet and read only by default, without claiming a player Observer role or changing player console ownership.',
      'A two-step red confirmation grants server-authorized write access only to the selected ship and active GM browser instance, and leaving or changing ships revokes it.',
      '261 of 751 planned items are complete (34.75%).',
    ],
  },
  {
    version: '0.3.101',
    implementationPrompts: [406],
    implementationProgress: {
      completed: 260,
      total: 751,
      percentage: '34.62%',
      done: 260,
      partial: 21,
      active: 0,
      missing: 470,
    },
    changes: [
      'Players can privately discard one owned away-mission card before assignment, with overlapping mission hands kept separate.',
      'Facilitators can open the discard phase and see readiness without seeing player card identities or contents.',
      '260 of 751 planned items are complete (34.62%).',
    ],
  },
  {
    version: '0.3.100',
    implementationPrompts: [526, 527, 532, 536],
    implementationProgress: {
      completed: 259,
      total: 751,
      percentage: '34.49%',
      done: 259,
      partial: 21,
      active: 0,
      missing: 471,
    },
    changes: [
      'Players can read delivered scouting, Religious Zealotry and election introductions after reconnecting. Facilitator notes and secret loyalties remain private.',
      'Religious Zealotry also supports the alternate Wolf Cult setup.',
      'Election introductions make clear that voting procedures still need facilitator decisions.',
      '259 of 751 planned items are complete (34.49%).',
    ],
  },
  {
    version: '0.3.99',
    implementationPrompts: [628],
    implementationProgress: {
      completed: 256,
      total: 751,
      percentage: '34.09%',
      done: 256,
      partial: 21,
      active: 0,
      missing: 474,
    },
    changes: [
      'GM ship-console write access now follows the active GM browser instance, selected ship, and a revocable private grant.',
      'Observer mode stays read only until the server confirms the scoped write grant, including after reconnects and stale-instance cleanup.',
      '256 of 751 planned items are complete (34.09%).',
    ],
  },
  {
    version: '0.3.97',
    implementationPrompts: [668, 671],
    implementationProgress: {
      completed: 247,
      total: 751,
      percentage: '32.89%',
      done: 247,
      partial: 21,
      active: 0,
      missing: 483,
    },
    changes: [
      'Privacy and write-mode controls now look and behave like the other fleet buttons, with clear selected states.',
      'GM and settings actions use consistent focus and button styles, with larger census-save targets.',
      '247 of 751 planned items are complete (32.89%).',
    ],
  },
  {
    version: '0.3.96',
    implementationPrompts: [655],
    implementationProgress: {
      completed: 245,
      total: 751,
      percentage: '32.62%',
      done: 245,
      partial: 21,
      active: 0,
      missing: 485,
    },
    changes: [
      'The Press shredder clearly warns that shredded evidence also enters docked ship cockpits, with readable mobile controls.',
      'Reconnecting after firing the Press shredder no longer repeats the same firing request.',
      '245 of 751 planned items are complete (32.62%).',
    ],
  },
  {
    version: '0.3.95',
    implementationPrompts: [653, 598],
    implementationProgress: {
      completed: 241,
      total: 751,
      percentage: '32.09%',
      done: 241,
      partial: 21,
      active: 0,
      missing: 489,
    },
    changes: [
      'Ship controls no longer wait for fleet-wide session authorization; each action still follows its own permissions and game rules.',
      'Connected crews awaiting session authorization now see an accurate connection label, and obsolete console-lock notices disappear.',
      '241 of 751 planned items are complete (32.09%).',
    ],
  },
  {
    version: '0.3.94',
    implementationPrompts: [675],
    implementationProgress: {
      completed: 235,
      total: 751,
      percentage: '31.29%',
      done: 235,
      partial: 25,
      active: 0,
      missing: 491,
    },
    changes: [
      'Fleet clocks pause when everyone disconnects and continue from the remaining time when someone returns.',
      'Deliberate emergency pauses still require the GM to resume them.',
      '235 of 751 planned items are complete (31.29%).',
    ],
  },
  {
    version: '0.3.93',
    implementationPrompts: [673],
    implementationProgress: {
      completed: 234,
      total: 751,
      percentage: '31.16%',
      done: 234,
      partial: 25,
      active: 0,
      missing: 492,
    },
    changes: [
      'Ship jump maps now show the familiar galactic compass beside your navigation readout.',
      '234 of 751 planned items are complete (31.16%).',
    ],
  },
  {
    version: '0.3.92',
    implementationPrompts: [525],
    implementationProgress: {
      completed: 232,
      total: 751,
      percentage: '30.89%',
      done: 232,
      partial: 26,
      active: 0,
      missing: 493,
    },
    changes: [
      'Facilitators can move a crisis through its full lifecycle from the GM console, with private notes and durable audit history.',
      'Players receive safe crisis summaries after delivery without facilitator-only notes.',
      '232 of 751 planned items are complete (30.89%).',
    ],
  },
  {
    version: '0.3.91',
    implementationPrompts: [523],
    implementationProgress: {
      completed: 231,
      total: 751,
      percentage: '30.76%',
      done: 231,
      partial: 26,
      active: 0,
      missing: 494,
    },
    changes: [
      'Facilitators can record durable rule calls with the question, source, decision, and audience.',
      'Selected players can read their private facilitator ruling in the role brief.',
      '231 of 751 planned items are complete (30.76%).',
    ],
  },
  {
    version: '0.3.90',
    implementationPrompts: [676],
    implementationProgress: {
      completed: 231,
      total: 751,
      percentage: '30.76%',
      done: 231,
      partial: 25,
      active: 0,
      missing: 495,
    },
    changes: [
      'The ship navigation map’s moving scanline now passes behind markers and labels, keeping them clear.',
      '231 of 751 planned items are complete (30.76%).',
    ],
  },
  {
    version: '0.3.89',
    implementationPrompts: [681],
    implementationProgress: {
      completed: 229,
      total: 751,
      percentage: '30.49%',
      done: 229,
      partial: 25,
      active: 0,
      missing: 497,
    },
    changes: [
      'The GM map recovers its full coordinates after switching into GM mode. Ships keep their own knowledge limits, and old GM maps no longer reappear from saved browser data.',
      '229 of 751 planned items are complete (30.49%).',
    ],
  },
  {
    version: '0.3.88',
    implementationPrompts: [518],
    implementationProgress: {
      completed: 228,
      total: 750,
      percentage: '30.40%',
      done: 228,
      partial: 25,
      active: 0,
      missing: 497,
    },
    changes: [
      'Captains can approve a Commissar purge. The Commissar can then apply the population loss and lower unrest, once per ship per cycle.',
      '228 of 750 planned items are complete (30.40%).',
    ],
  },
  {
    version: '0.3.87',
    implementationPrompts: [512],
    implementationProgress: {
      completed: 227,
      total: 750,
      percentage: '30.27%',
      done: 227,
      partial: 25,
      active: 0,
      missing: 498,
    },
    changes: [
      'The GM can deliver private Wolf Cult intelligence to its current holder; changing either Wolf identity clears outdated information.',
      'Private Wolf intelligence and Arbour visions can arrive while the recipient is already connected, without a reload.',
      '227 of 750 planned items are complete (30.27%).',
    ],
  },
  {
    version: '0.3.86',
    implementationPrompts: [511],
    implementationProgress: {
      completed: 225,
      total: 750,
      percentage: '30.00%',
      done: 225,
      partial: 25,
      active: 0,
      missing: 500,
    },
    changes: [
      'The GM can send private visions to Universal Arbour members, who can read the current call in their role briefing.',
      '225 of 750 planned items are complete (30.00%).',
    ],
  },
  {
    version: '0.3.85',
    implementationPrompts: [510],
    implementationProgress: {
      completed: 224,
      total: 750,
      percentage: '29.87%',
      done: 224,
      partial: 25,
      active: 0,
      missing: 501,
    },
    changes: [
      'Friends can privately identify their partner’s role, including replacement roles, without exposing account identifiers.',
      '224 of 750 planned items are complete (29.87%).',
    ],
  },
  {
    version: '0.3.84',
    implementationPrompts: [509],
    implementationProgress: {
      completed: 223,
      total: 750,
      percentage: '29.73%',
      done: 223,
      partial: 25,
      active: 0,
      missing: 502,
    },
    changes: [
      'The Android can choose to reveal their non-Wolf proof to the session from their private loyalty card.',
      '223 of 750 planned items are complete (29.73%).',
    ],
  },
  {
    version: '0.3.83',
    implementationPrompts: [663],
    implementationProgress: {
      completed: 222,
      total: 750,
      percentage: '29.60%',
      done: 222,
      partial: 25,
      active: 0,
      missing: 503,
    },
    changes: [
      'The AEGIS Admiral can now find the Fleetwide Red Alert command across phone, landscape, and desktop console layouts.',
      'The alert command keeps its confirmation lock, keyboard access, readable guidance, and existing authority safeguards.',
      '222 of 750 planned items are complete (29.60%).',
    ],
  },
  {
    version: '0.3.82',
    implementationPrompts: [390, 248, 658],
    implementationProgress: {
      completed: 221,
      total: 750,
      percentage: '29.47%',
      done: 221,
      partial: 25,
      active: 0,
      missing: 504,
    },
    changes: [
      'Hummingbird’s Explorer can harvest during Coordination, choosing which of two dice supplies food and which supplies water to the shuttle.',
      'Vulcan’s Captain can use each charged Additional Labour console to help operate an eligible console on another ship.',
      'Seat confirmation now uses CIC language.',
      '221 of 750 planned items are complete (29.47%).',
    ],
  },
  {
    version: '0.3.81',
    implementationPrompts: [657],
    implementationProgress: {
      completed: 218,
      total: 750,
      percentage: '29.07%',
      done: 218,
      partial: 25,
      active: 0,
      missing: 507,
    },
    changes: [
      'Release history now uses clearer language while preserving past progress figures.',
      '218 of 750 planned items are complete (29.07%).',
    ],
  },
  {
    version: '0.3.80',
    implementationPrompts: [313, 337],
    implementationProgress: {
      completed: 217,
      total: 750,
      percentage: '28.93%',
      done: 217,
      partial: 25,
      active: 0,
      missing: 508,
    },
    changes: [
      'Each ship keeps its discovered-system history through setup changes and reconnects, with private navigation cleared when your role changes.',
      'Operational player lists are limited to your current fleet group, while authorized GMs retain the full roster.',
      '217 of 750 planned items are complete (28.93%).',
    ],
  },
  {
    version: '0.3.79',
    implementationPrompts: [245],
    implementationProgress: {
      completed: 217,
      total: 750,
      percentage: '28.93%',
      done: 217,
      partial: 23,
      active: 0,
      missing: 510,
    },
    changes: [
      'The Warrior Captain’s private briefing explains when Salvage Drones would be used and plainly says attack damage tracking and salvage rolls are not available yet.',
      '217 of 750 planned items are complete (28.93%).',
    ],
  },
  {
    version: '0.3.78',
    implementationPrompts: [361],
    implementationProgress: {
      completed: 216,
      total: 750,
      percentage: '28.80%',
      done: 216,
      partial: 23,
      active: 0,
      missing: 511,
    },
    changes: [
      'Shuttle and fighter-wing starting manifests now keep each enabled craft tied to its printed owner, mode, and authoritative host, while moved dockings survive setup edits and reconnects.',
      'Union craft with an unresolved initial docking stay disabled until the GM records an explicit current host.',
      '216 of 750 planned items are complete (28.80%).',
    ],
  },
  {
    version: '0.3.77',
    implementationPrompts: [190, '241e'],
    implementationProgress: {
      completed: 215,
      total: 750,
      percentage: '28.67%',
      done: 215,
      partial: 22,
      active: 0,
      missing: 513,
    },
    changes: [
      'Dione’s charged VIP Lounge can draw a private named card that its owner may keep or transfer during Coordination.',
      'Capybara’s charged Fuel Processor converts up to five ore into fuel in its docked host’s stores.',
      '215 of 750 planned items are complete (28.67%).',
    ],
  },
  {
    version: '0.3.76',
    implementationPrompts: ['241d'],
    implementationProgress: {
      completed: 213,
      total: 750,
      percentage: '28.40%',
      done: 213,
      partial: 22,
      active: 0,
      missing: 515,
    },
    changes: [
      'Base Capybara can use its charged Water Reclimator to add four water, or Hydroponics to convert one water into four food, in its docked host’s stores.',
      '213 of 750 planned items are complete (28.40%).',
    ],
  },
  {
    version: '0.3.75',
    implementationPrompts: ['435', '618a'],
    implementationProgress: {
      completed: 212,
      total: 750,
      percentage: '28.27%',
      done: 212,
      partial: 20,
      active: 0,
      missing: 518,
    },
    changes: [
      'The Wolf Commander can privately review targeting dice and reroll each eligible die once before AEGIS Command and Control.',
      'The GM console automatically recovers interrupted manifest updates and clears its connection error when fresh data returns.',
      '212 of 750 planned items are complete (28.27%).',
    ],
  },
  {
    version: '0.3.74',
    implementationPrompts: ['178'],
    implementationProgress: {
      completed: 208,
      total: 749,
      percentage: '27.77%',
      done: 208,
      partial: 19,
      active: 0,
      missing: 522,
    },
    changes: [
      'The Wing Commander can spend one material to build one fighter using a charged Construction Bay, up to the wing’s current capacity.',
      '208 of 749 planned items are complete (27.77%).',
    ],
  },
  {
    version: '0.3.73',
    implementationPrompts: ['284', '515'],
    implementationProgress: {
      completed: 206,
      total: 749,
      percentage: '27.50%',
      done: 206,
      partial: 19,
      active: 0,
      missing: 524,
    },
    changes: [
      'Player maps now receive only their own ship’s known locations; GMs retain the full organiser view.',
      'GMs can assign replacement roles with private briefs while safely releasing the player’s previous station and access.',
      '206 of 749 planned items are complete (27.50%).',
    ],
  },
  {
    version: '0.3.72',
    implementationPrompts: ['652c', '282a'],
    implementationProgress: {
      completed: 204,
      total: 749,
      percentage: '27.24%',
      done: 204,
      partial: 19,
      active: 0,
      missing: 526,
    },
    changes: [
      'The fleet ticker stays visible on small screens, with no Hide or Reveal button.',
      'GMs can choose and lock star chart A, B, or C before starting while keeping roster setup editable.',
      '204 of 749 planned items are complete (27.24%).',
    ],
  },
  {
    version: '0.3.71',
    implementationPrompts: ['432', '140d', '314', '286'],
    implementationProgress: {
      completed: 200,
      total: 747,
      percentage: '26.77%',
      done: 200,
      partial: 19,
      active: 0,
      missing: 528,
    },
    changes: [
      'GMs can declare a prepared Wolf attack once all craft have confirmed parking, with private targeting and a fleet announcement.',
      'Destroyed full-size ships leave active navigation while their escape-pod capacity, survivors, and retained craft remain recorded.',
      'Fleet membership now stays consistent when players join, return, or are removed, including in older sessions.',
      '200 of 747 planned items are complete (26.77%).',
    ],
  },
  {
    version: '0.3.70',
    implementationPrompts: ['427', '257', '273'],
    implementationProgress: {
      completed: 199,
      total: 747,
      percentage: '26.64%',
      done: 199,
      partial: 16,
      active: 0,
      missing: 532,
    },
    changes: [
      'GMs can privately prepare Wolf attack drafts together, including ship choices, targets, and notes.',
      'Capybara can run its Scrap Refinery. PDF fighter-wing and Wobbly references now describe their own operating rules.',
      '199 of 747 planned items are complete (26.64%).',
    ],
  },
  {
    version: '0.3.69',
    implementationPrompts: ['403', '282', '275'],
    implementationProgress: {
      completed: 191,
      total: 747,
      percentage: '25.57%',
      done: 191,
      partial: 14,
      active: 0,
      missing: 542,
    },
    changes: [
      'Mission setup now supports private starting cards for selected participants.',
      'The GM star map follows the session chart. Chacau and Ally correctly describe fuelled second-ship repairs, and AEGIS fighter-wing references use each wing’s own capacity and combat details.',
      '191 of 747 planned items are complete (25.57%).',
    ],
  },
  {
    version: '0.3.68',
    implementationPrompts: ['255', '256'],
    implementationProgress: {
      completed: 182,
      total: 747,
      percentage: '24.36%',
      done: 182,
      partial: 10,
      active: 0,
      missing: 555,
    },
    changes: [
      'Capybara crews can now run Advanced Hydroponics and Water Production with optional Scrap boosts, protected by the same charge, damage, upgrade, retry, and authority rules as the rest of maintenance. 182 of 747 planned items are complete (24.36%).',
    ],
  },
  {
    version: '0.3.67',
    implementationPrompts: ['167'],
    implementationProgress: {
      completed: 180,
      total: 747,
      percentage: '24.10%',
      done: 180,
      partial: 10,
      active: 0,
      missing: 557,
    },
    changes: [
      'Vessel-console actions now return one traceable result with the acting role, vessel, cycle, revision, retry identity, and audit reference, so a reconnect or retry preserves the same authoritative outcome. 180 of 747 planned items are complete (24.10%).',
    ],
  },
  {
    version: '0.3.66',
    implementationPrompts: ['266'],
    implementationProgress: {
      completed: 179,
      total: 747,
      percentage: '23.96%',
      done: 179,
      partial: 10,
      active: 0,
      missing: 558,
    },
    changes: [
      'The Blacksmith shuttle console now correctly describes its fuelled second-ship procedure as repair-only. The registration catalog also records the Black Sheep and Hummingbird evidence as complete. 179 of 747 planned items are complete (23.96%).',
    ],
  },
  {
    version: '0.3.65',
    implementationPrompts: ['263'],
    implementationProgress: {
      completed: 175, total: 747, percentage: '23.43%',
      done: 175, partial: 10, active: 0, missing: 562,
    },
    changes: [
      'The Philia shuttle console now shows its security-team cargo, permission-gated dismantling, and fuelled repair procedures for the Dione Engineer. 175 of 747 planned items are complete (23.43%).',
    ],
  },
  {
    version: '0.3.64',
    implementationPrompts: ['589b'],
    implementationProgress: {
      completed: 174,
      total: 747,
      percentage: '23.29%',
      done: 174,
      partial: 10,
      active: 0,
      missing: 563,
    },
    changes: [
      'The session code of conduct now gives a shorter, clearer reminder to treat fellow players with care. 174 of 747 planned items are complete (23.29%).',
    ],
  },
  {
    version: '0.3.63',
    implementationPrompts: ['264'],
    implementationProgress: {
      completed: 173,
      total: 747,
      percentage: '23.16%',
      done: 173,
      partial: 10,
      active: 0,
      missing: 564,
    },
    changes: [
      'The Maliades console now records its printed damage, repair, target-shift, and attack procedures and returns crew to the Dione Engineer console through a shared keyboard-accessible link. 173 of 747 planned items are complete (23.16%).',
    ],
  },
  {
    version: '0.3.62',
    implementationPrompts: ['252'],
    implementationProgress: {
      completed: 169,
      total: 747,
      percentage: '22.62%',
      done: 169,
      partial: 7,
      active: 0,
      missing: 571,
    },
    changes: [
      'Fleet screens now respect the saved base or expansion roster everywhere, so the full Capybara appears only in the 19- and 20-player expansion setup. 169 of 747 planned items are complete (22.62%).',
    ],
  },
  {
    version: '0.3.61',
    implementationPrompts: ['402'],
    implementationProgress: {
      completed: 168,
      total: 747,
      percentage: '22.49%',
      done: 168,
      partial: 7,
      active: 0,
      missing: 572,
    },
    changes: [
      'The away-mission foundation now keeps one 33-card mission deck on the server, using the printed card values and a private persisted order. 168 of 747 planned items are complete (22.49%).',
    ],
  },
  {
    version: '0.3.60',
    implementationPrompts: ['234a'],
    implementationProgress: {
      completed: 167,
      total: 747,
      percentage: '22.36%',
      done: 167,
      partial: 7,
      active: 0,
      missing: 573,
    },
    changes: [
      'Facilitators now see a reminder to consider roughly 3 additional Wolf damage capacity per attack for each extra role. The facilitator chooses the adjustment. 167 of 747 planned items are complete (22.36%).',
    ],
  },
  {
    version: '0.3.59',
    implementationPrompts: ['188', '189'],
    implementationProgress: {
      completed: 162,
      total: 747,
      percentage: '21.69%',
      done: 162,
      partial: 7,
      active: 0,
      missing: 578,
    },
    changes: [
      'Dione engineers can now resolve charged Hydroponics during maintenance, with live stores, upgrade yields, and an explicit skip choice under server authority.',
      'Dione engineers can now resolve charged Water Reclamation during maintenance with order-safe resource authority and recoverable skip choices. 162 of 747 planned items are complete (21.69%).',
    ],
  },
  {
    version: '0.3.58',
    implementationPrompts: ['234'],
    implementationProgress: {
      completed: 160,
      total: 747,
      percentage: '21.42%',
      done: 160,
      partial: 7,
      active: 0,
      missing: 580,
    },
    changes: [
      'Facilitators can now dock Gorgoneion, base Capybara, Warrior, and Vulcan with an active fleet host and run their four-step Team maintenance using the host ship’s food and water. The console keeps each small ship’s population and reactor capacity separate, shows when authoritative state is unavailable, and keeps expansion Capybara on its full-ship rules. 160 of 747 planned items are complete (21.42%).',
    ],
  },
  {
    version: '0.3.57',
    implementationPrompts: ['522'],
    implementationProgress: {
      completed: 159,
      total: 747,
      percentage: '21.29%',
      done: 159,
      partial: 7,
      active: 0,
      missing: 581,
    },
    changes: [
      'Facilitators can now run both printed responsibilities from one authorized GM session, while optional GMs can share or hand off lanes. Stale GM browser sessions expire independently without removing a live sibling. 159 of 747 planned items are complete (21.29%).',
    ],
  },
  {
    version: '0.3.56',
    implementationPrompts: ['275b'],
    implementationProgress: {
      completed: 158,
      total: 747,
      percentage: '21.15%',
      done: 158,
      partial: 7,
      active: 0,
      missing: 582,
    },
    changes: [
      'The SNN Press Officer Dispatch Desk is restored and usable during Cycle 0, so its claimed operator can publish and retire fleet dispatches while stale, duplicate, disabled, and unauthorized actions remain blocked. 158 of 747 planned items are complete (21.15%).',
    ],
  },
  {
    version: '0.3.55',
    implementationPrompts: ['122a'],
    implementationProgress: {
      "completed": 153,
      "total": 747,
      "percentage": "20.48%",
      "done": 153,
      "partial": 7,
      "active": 0,
      "missing": 587
    },
    changes: ["Reactor power-up now asks for confirmation and shows which consoles will be charged and which unused charges will be lost. You can cancel without changing anything. 153 of 747 planned items are complete (20.48%)."],
  },
  {
    version: '0.3.54',
    implementationPrompts: ['656'],
    implementationProgress: {
      completed: 135,
      total: 747,
      percentage: '18.07%',
      done: 135,
      partial: 7,
      active: 0,
      missing: 605,
    },
    changes: [
      'Returning players now go straight back to their current session after a refresh or reconnect, while a temporary connection problem keeps their recovery path available. The launcher will not create or join over an existing session, and a clear link returns to the last recognized station. 135 of 747 planned items are complete (18.07%).',
    ],
  },
  {
    version: '0.3.53',
    implementationPrompts: ['114'],
    implementationProgress: {
      completed: 134,
      total: 747,
      percentage: '17.94%',
      done: 134,
      partial: 7,
      active: 0,
      missing: 606,
    },
    changes: [
      'Maintenance screens now follow each active full vessel’s printed sequence: AEGIS handles Shuttle Bay Zeta and Shuttle Bay Omega as separate steps, while the other ships finish their six-step lane before closing the cycle. 134 of 747 planned items are complete (17.94%).',
    ],
  },
  {
    version: '0.3.52',
    implementationPrompts: ['652b'],
    implementationProgress: {
      completed: 134,
      total: 747,
      percentage: '17.94%',
      done: 134,
      partial: 6,
      active: 0,
      missing: 607,
    },
    changes: [
      'On phones, fleet broadcasts now stay pinned while you scroll, can be hidden and revealed with an accessible control, and automatically reappear for urgent Admiral or airspace notices before folding away after the latest notice. Wide screens keep the ticker visible, while reduced-motion screens keep one readable announcement surface. 134 of 747 planned items are complete (17.94%).',
    ],
  },
  {
    version: '0.3.51',
    implementationPrompts: ['111'],
    implementationProgress: {
      completed: 131,
      total: 747,
      percentage: '17.54%',
      done: 131,
      partial: 6,
      active: 0,
      missing: 610,
    },
    changes: [
      'Fleet resource ledgers now keep ore, fuel, food, water, materials, security teams, and expansion Scrap as whole, nonnegative values, so malformed or boundary updates cannot restore stock or make it disappear unexpectedly. 131 of 747 planned items are complete (17.54%).',
    ],
  },
  {
    version: '0.3.50',
    implementationPrompts: ['652a'],
    implementationProgress: {
      completed: 130,
      total: 747,
      percentage: '17.40%',
      done: 130,
      partial: 6,
      active: 0,
      missing: 611,
    },
    changes: [
      'Fleet broadcasts now keep every moving glyph visible through its painted exit, including after a resize or font update, while repeating copy extends smoothly across a wider frame without overlap. Reduced-motion screens keep one readable announcement surface. 130 of 747 planned items are complete (17.40%).',
    ],
  },
  {
    version: '0.3.49',
    implementationPrompts: ['652'],
    implementationProgress: {
      completed: 128,
      total: 747,
      percentage: '17.14%',
      done: 128,
      partial: 6,
      active: 0,
      missing: 613,
    },
    changes: [
      'Fleet broadcasts now keep each queued message on its own measured lane, so rapid updates do not duplicate or overlap moving copy while urgent notices retain their priority. Reduced-motion screens keep one readable announcement surface. 128 of 747 planned items are complete (17.14%).',
    ],
  },
  {
    version: '0.3.48',
    implementationPrompts: ['106c'],
    implementationProgress: {
      completed: 125,
      total: 747,
      percentage: '16.73%',
      done: 125,
      partial: 6,
      active: 0,
      missing: 616,
    },
    changes: [
      'Fleet broadcasts now keep automatic, Admiral, and Press transmissions in one shared server order, so urgent notices preempt lower-priority copy safely while every screen receives the same queue and visible tails finish at a steady speed. Red Alert stand-downs use a shared 60-second server window, and reconnects cannot resurrect dismissed or expired notices. 125 of 747 planned items are complete (16.73%).',
    ],
  },
  {
    version: '0.3.47',
    implementationPrompts: ['680'],
    implementationProgress: {
      completed: 124,
      total: 747,
      percentage: '16.60%',
      done: 124,
      partial: 6,
      active: 0,
      missing: 617,
    },
    changes: [
      "AEGIS crews and facilitators can now see each fighter wing's live strength, sourced capacity, and bay readiness separately, with GM-only count corrections when the table needs a manual update. 124 of 747 planned items are complete (16.60%).",
    ],
  },
  {
    version: '0.3.45',
    implementationPrompts: ['090'],
    implementationProgress: {
      completed: 118,
      total: 747,
      percentage: '15.80%',
      done: 118,
      partial: 7,
      active: 0,
      missing: 622,
    },
    changes: [
      'Players now receive only shared ship status when they join or reconnect, so private cards, bonuses, deck order, loyalty details, and facilitator notes stay out of public session projections. 118 of 747 planned items are complete (15.80%).',
    ],
  },
  {
    version: '0.3.44',
    implementationPrompts: ['088'],
    implementationProgress: {
      completed: 116,
      total: 747,
      percentage: '15.53%',
      done: 116,
      partial: 7,
      active: 0,
      missing: 624,
    },
    changes: [
      'Facilitator census and Wolf timing displays no longer roll back to an older update during reconnects. 116 of 747 planned items are complete (15.53%).',
    ],
  },
  {
    version: '0.3.43',
    implementationPrompts: ['086'],
    implementationProgress: {
      completed: 115,
      total: 747,
      percentage: '15.39%',
      done: 115,
      partial: 8,
      active: 0,
      missing: 624,
    },
    changes: [
      'Facilitators can now restore the hidden Wolf assignment and keep private census notes for the right player as the session reconnects or updates. 115 of 747 planned items are complete (15.39%).',
    ],
  },
  {
    version: '0.3.42',
    implementationPrompts: ['085'],
    implementationProgress: {
      completed: 114,
      total: 747,
      percentage: '15.26%',
      done: 114,
      partial: 9,
      active: 0,
      missing: 624,
    },
    changes: [
      'Reconnecting players no longer see another session member’s private role or loyalty details while their own assignment reloads. 114 of 747 planned items are complete (15.26%).',
    ],
  },
  {
    version: '0.3.40',
    implementationPrompts: ['075'],
    implementationProgress: {
      completed: 109,
      total: 747,
      percentage: '14.59%',
      done: 109,
      partial: 12,
      active: 0,
      missing: 626,
    },
    changes: [
      'Existing games with incomplete maintenance records now start safely and can continue maintenance without losing prepared ship state. 109 of 747 planned items are complete (14.59%).',
    ],
  },
  {
    version: '0.3.39',
    implementationPrompts: ['068'],
    implementationProgress: {
      completed: 106,
      total: 746,
      percentage: '14.21%',
      done: 106,
      partial: 15,
      active: 0,
      missing: 625,
    },
    changes: [
      'Players can now see the shuttles and fighter wings assigned to their printed role in their private brief. Ownership comes from the locked roster and stays server controlled. 106 of 746 planned items are complete (14.21%).',
    ],
  },
  {
    version: '0.3.38',
    implementationPrompts: ['064'],
    implementationProgress: {
      completed: 105,
      total: 746,
      percentage: '14.08%',
      done: 105,
      partial: 16,
      active: 0,
      missing: 625,
    },
    changes: [
      'Players keep their own private loyalty card and suspicion after reconnects, while facilitators can view the authorized loyalty census without exposing private card details. 105 of 746 planned items are complete (14.08%).',
    ],
  },
  {
    version: '0.3.36',
    implementationPrompts: ['062'],
    implementationProgress: {
      completed: 103,
      total: 734,
      percentage: '14.03%',
      done: 103,
      partial: 17,
      active: 0,
      missing: 614,
    },
    changes: [
      'Facilitators can now release a player’s printed role before game start; the old station opens with role, device, and private links cleaned up, while occupied stations and Press remain protected until their owner releases them. 103 of 734 planned items are complete (14.03%).',
    ],
  },
  {
    version: '0.3.34',
    implementationPrompts: ['057'],
    implementationProgress: {
      completed: 101,
      total: 734,
      percentage: '13.76%',
      done: 101,
      partial: 19,
      active: 0,
      missing: 614,
    },
    changes: [
      'Facilitators can now lock base Capybara, expansion Capybara, or neither before casting, keeping each session on one vessel definition from setup through start. 101 of 734 planned items are complete (13.76%).',
    ],
  },
  {
    version: '0.3.32',
    implementationPrompts: ['019'],
    implementationProgress: {
      completed: 99,
      total: 734,
      percentage: '13.49%',
      done: 99,
      partial: 20,
      active: 0,
      missing: 615,
    },
    changes: [
      'Shared activity records keep the information players need without exposing private details.',
    ],
  },
  {
    version: '0.3.31',
    implementationPrompts: ['015'],
    implementationProgress: {
      completed: 97,
      total: 734,
      percentage: '13.22%',
      done: 97,
      partial: 22,
      active: 0,
      missing: 615,
    },
    changes: [
      'Command failures now explain whether you need to sign in, wait for the right phase, refresh newer table state, reconnect, or leave a closed session, without exposing private server details.',
    ],
  },
  {
    version: '0.3.30',
    implementationPrompts: ['012'],
    implementationProgress: {
      completed: 96,
      total: 734,
      percentage: '13.08%',
      done: 96,
      partial: 23,
      active: 0,
      missing: 615,
    },
    changes: [
      'Retried setup actions now recover the original result when available and guide you to refresh before repeating an action, so delayed or older responses cannot create duplicate changes.',
    ],
  },
  {
    version: '0.3.29',
    implementationPrompts: ['014'],
    implementationProgress: {
      completed: 95,
      total: 734,
      percentage: '12.94%',
      done: 95,
      partial: 24,
      active: 0,
      missing: 615,
    },
    changes: [
      'Offline session details remain visible, while controls wait for a live connection so delayed updates cannot undo newer changes.',
    ],
  },
  {
    version: '0.3.28',
    implementationPrompts: ['055'],
    implementationProgress: {
      completed: 94,
      total: 734,
      percentage: '12.81%',
      done: 94,
      partial: 25,
      active: 0,
      missing: 615,
    },
    changes: [
      'Facilitators can assign the optional Intelligence Agent only while a valid Wolf remains, with private setup preserved through release and retry.',
      'Stale loyalty secrets no longer survive role release, and setup replay rejects actor or payload collisions without exposing hidden loyalties.',
    ],
  },
  {
    version: '0.3.27',
    implementationPrompts: ['106b'],
    implementationProgress: {
      completed: 90,
      total: 730,
      percentage: '12.33%',
      done: 90,
      partial: 25,
      active: 0,
      missing: 615,
    },
    changes: [
      'Cycle and finale transmissions now keep their accessible status visible until the moving tail actually clears, so lifecycle copy remains readable and replays at the correct transition.',
    ],
  },
  {
    version: '0.3.26',
    implementationPrompts: [109],
    implementationProgress: {
      completed: 89,
      total: 730,
      percentage: '12.19%',
      done: 89,
      partial: 25,
      active: 0,
      missing: 616,
    },
    changes: [
      'Live session updates now keep every player on the newest cycle and phase, so a delayed older update cannot bring back an action from a window that has already closed. — Roadmap progress: 89 of 730 planned items complete (12.19%).',
    ],
  },
  {
    version: '0.3.25',
    implementationPrompts: [602],
    implementationProgress: {
      completed: 86,
      total: 730,
      percentage: '11.78%',
      done: 86,
      partial: 25,
      active: 0,
      missing: 619,
    },
    changes: [
      'The finale disco ball now stays clear of the Back to roles navigation on compact portrait and landscape screens while preserving its full desktop presentation. — Roadmap progress: 86 of 730 planned items complete (11.78%).',
    ],
  },
  {
    version: '0.3.23',
    implementationPrompts: [141],
    implementationProgress: {
      completed: 86,
      total: 730,
      percentage: '11.78%',
      done: 86,
      partial: 24,
      active: 0,
      missing: 620,
    },
    changes: [
      'GMs can now open the normal airspace window through one server-authorized, retry-safe transition, so eligible craft can move only when the live phase permits it. — Roadmap progress: 86 of 730 planned items complete (11.78%).',
    ],
  },
  {
    version: '0.3.22',
    implementationProgress: {
      completed: 85,
      total: 729,
      percentage: '11.66%',
      done: 85,
      partial: 24,
      active: 0,
      missing: 620,
    },
    changes: [
      'CIC planning records now flag Wolf assignment authority for later review; no game behavior changed. — Roadmap progress: 85 of 729 planned items complete (11.66%).',
    ],
  },
  {
    version: '0.3.21',
    implementationPrompts: [92],
    implementationProgress: {
      completed: 84,
      total: 728,
      percentage: '11.54%',
      done: 84,
      partial: 24,
      active: 0,
      missing: 620,
    },
    changes: [
      'Cycle advancement now waits for the correct game phase. — Roadmap progress: 84 of 728 planned items complete (11.54%).',
    ],
  },
  {
    version: '0.3.20',
    implementationPrompts: [139],
    implementationProgress: {
      completed: 77,
      total: 723,
      percentage: '10.65%',
      done: 77,
      partial: 26,
      active: 0,
      missing: 620,
    },
    changes: [
      'Crew maintenance updates now show the useful result without exposing private game information. — Roadmap progress: 77 of 723 planned items complete (10.65%).',
    ],
  },
  {
    version: '0.3.19',
    implementationPrompts: ['138a'],
    implementationProgress: {
      completed: 74,
      total: 723,
      percentage: '10.24%',
      done: 74,
      partial: 27,
      active: 0,
      missing: 622,
    },
    changes: [
      'GMs can now safely retry an undo of the latest maintenance step during Team phase without duplicate effects, erasing damage, or changing maintenance history — Roadmap progress: 74 of 723 planned items complete (10.24%).',
    ],
  },
  {
    version: '0.3.18',
    implementationPrompts: [138],
    implementationProgress: {
      completed: 75,
      total: 721,
      percentage: '10.40%',
      done: 75,
      partial: 26,
      active: 0,
      missing: 620,
    },
    changes: [
      'Improved GM server logic so maintenance actions are safer and do not run twice.',
    ],
  },
  {
    version: '0.3.17',
    implementationPrompts: [177],
    implementationProgress: {
      completed: 74,
      total: 721,
      percentage: '10.26%',
      done: 74,
      partial: 26,
      active: 0,
      missing: 621,
    },
    changes: [
      'AEGIS crews can now rely on its printed 2 / 3 / 6 jump costs, upgrade discount, and damaged-drive limits while route failures and repeat jumps preserve their remaining fuel and charge.',
    ],
  },
  {
    version: '0.3.16',
    implementationPrompts: [98],
    implementationProgress: {
      completed: 73,
      total: 721,
      percentage: '10.12%',
      done: 73,
      partial: 26,
      active: 0,
      missing: 622,
    },
    changes: [
      'Connected consoles now converge on one airspace opening and one authoritative cycle handoff at each phase transition, so retries cannot replay either transition.',
    ],
  },
  {
    version: '0.3.15',
    implementationPrompts: ['603a'],
    implementationProgress: {
      completed: 72,
      total: 721,
      percentage: '9.99%',
      done: 72,
      partial: 27,
      active: 0,
      missing: 622,
    },
    changes: [
      'The session ticket now reserves its real space across the console, keeping Role Select and routed controls clear on phones and short screens; reduced-motion FleetBroadcast copy wraps in the same CIC instrument instead of clipping.',
    ],
  },
  {
    version: '0.3.14',
    implementationPrompts: [22],
    implementationProgress: {
      completed: 70,
      total: 719,
      percentage: '9.74%',
      done: 70,
      partial: 27,
      active: 0,
      missing: 622,
    },
    changes: [
      'Session creation now persists one redacted, request-bound audit record for authorized member reads, with retries safe and failed requests silent.',
    ],
  },
  {
    version: '0.3.13',
    implementationPrompts: [51, 54, 71, 75],
    implementationProgress: {
      completed: 69,
      total: 719,
      percentage: '9.60%',
      done: 69,
      partial: 28,
      active: 0,
      missing: 622,
    },
    changes: [
      'The production roster now reaches start only from the exact configured 8–20 core cast, canonical occupied seats, reciprocal live player pointers, and private loyalty state.',
      'Routine start now derives one Wolf at 8–13 core players or two at 14–20 on the server; a uniquely claimed Press Officer stays eligible as the distinct optional twenty-first player without adding a third Wolf.',
      'One live GM can now satisfy both facilitator responsibilities and start a ready session, while additional live GMs may collaborate without becoming a readiness dependency.',
      'Ordinary GM start now locks setup, writes audience-correct private results and a safe calculation receipt, and enters Cycle 1 exactly once with pursuit 2 and the existing timer and announcement.',
    ],
  },
  {
    version: '0.3.12',
    implementationPrompts: [21, 30, 51, 73],
    implementationProgress: {
      completed: 66,
      total: 713,
      percentage: '9.26%',
      done: 66,
      partial: 31,
      active: 0,
      missing: 616,
    },
    changes: [
      'Facilitators can now confirm one authoritative setup tuple for the settled 8–20 core roster, including chart, cycle limit, Dione, Capybara, and ordered active roles.',
      'Players can now claim and release stable core-role seats through the existing role route, with reconnect hydration preserving the server roster and seat state.',
      'Setup evidence now covers the owner-set 8–20 core composition while readiness, start, and the optional Press station remain outside this release boundary.',
      'A single GM can carry both printed facilitation responsibilities while optional additional GMs can share or hand off lanes; the optional Press station remains distinct and outside the core count.',
    ],
  },
  {
    version: '0.3.11',
    implementationPrompts: [4],
    changes: [
      'Facilitators can now stage an exact core-role roster for every player count from 8 through 20, including the source-authoritative Capybara Captain and Recycler pair at 19 and 20.',
    ],
  },
  {
    version: '0.3.10',
    implementationPrompts: ['275a', 598, 605],
    changes: [
      'SNN Press is default-enabled as an optional, authoritatively toggleable Independent Station: its distinct twenty-first player console stays outside the counted core roster, and its roster-derived starting host is AEGIS at 8–11 players or Dione at 12+ (the 19-player matrix remains open).',
      'Connection indicators now say exactly CONNECTED before a session and NOT CONNECTED — SESSION AUTHORIZATION PENDING only for a joined session before its first Cycle 1 snapshot.',
      'DRADIS now keeps every complete contact name inside the plot at the top, right, bottom, and left edges across compact, expanded, and reduced-motion views; broader group-local transit and parked-craft projection remains open.',
    ],
  },
  {
    version: '0.3.9',
    implementationPrompts: [4, 51],
    changes: [
      'Every supported table size now receives a complete printed-roster-compatible cast through lobby setup and game start, including the documented low-count AEGIS role decision.',
      'Facilitators can now apply an exact printed roster preset for each supported player count without a convenience role or a short start roster.',
    ],
  },
  {
    version: '0.3.8',
    changes: [
      'Wolf Pursuit Track countdowns now describe the remaining cycles instead of tracks.',
    ],
  },
  {
    version: '0.3.7',
    implementationPrompts: [18],
    changes: [
      'One-shot bridge confetti now rejects stale console authority and stale officer approvals before a dispenser can fire.',
    ],
  },
  {
    version: '0.3.6',
    implementationPrompts: [598],
    changes: [
      'Connection indicators now keep the connected state through the first 30 seconds of a disconnect and only reveal the disconnected icon after that window when the player had been continuously interacting for more than 30 seconds before the outage.',
    ],
  },
  {
    version: '0.3.5',
    implementationPrompts: [15, 18, 21, 22, 57, 58, 59, 60, 61, 62, 64, 65, 66, 67, 71, 72, 73, 74, 75, 77, 78, 84, 86],
    changes: [
      'Players and facilitators now receive stable, nonsecret command errors for authentication, permission, phase, revision, conflict, malformed input, service, and terminal-session failures.',
      'Actions now carry phase eligibility metadata, so a stale control cannot authorize a valid command in the wrong phase.',
      'Session setup rejects unsupported player counts, charts, expansions, cycle limits, duplicate options, and malformed fields before creating state.',
      'Creating a session now writes its lobby, facilitator metadata, configuration, join code, and opening event through one authoritative transaction.',
      'Setup now locks base Capybara, expansion Capybara, or neither as an explicit vessel mode before casting.',
      'Expansion setup now loads the Capybara Captain, Recycler, Scrap, Macaw, Boa, and full-ship rules without mixing base definitions.',
      'Players can now record nonbinding ship preferences while oversubscription and tie-breaking remain facilitator decisions.',
      'Facilitators can now assign eligible players to open ship roles while casting is unlocked.',
      'Casting now prevents duplicate role holders and multi-role players except for the printed Union pairing.',
      'Facilitators can now release and reassign pre-start roles without orphaning seats, craft, or private records.',
      'Private loyalty cards now initialize for players while the facilitator receives the authorized census view.',
      'Loyalty suspicion now initializes from the printed card rules for Loyalists, Wolves, Intelligence Agents, Arbour, Cult, Android, and Friend.',
      'Friend loyalties now pair privately so partners can identify one another without exposing unrelated links.',
      'Android players can now deliberately disclose their own proof without opening another player\'s loyalty record.',
      'Start readiness now reports precise nonsecret blockers for missing facilitators, seats, roles, loyalties, craft ownership, or configuration.',
      'Starting the game now locks casting and rejects lobby mutations after the authoritative start transaction.',
      'Setup now reports the two physical facilitator responsibilities independently of local GM mode.',
      'Only an active eligible facilitator or GM instance can authorize a ready game start.',
      'The start transaction now initializes lifecycle, cycle, phase, timers, ships, roles, resources, decks, pursuit, and the opening event together.',
      'Cycle 1 now initializes one server-owned pursuit value at 2 for each initial fleet group.',
      'Sessions now lock the printed six-to-eight-cycle limit and reject unsupported durations.',
      'Crew snapshots now expose permitted shared vessel state without another crew\'s private role or loyalty facts.',
      'Authorized facilitators can now regain census, suspicion, notes, and hidden resolution state while members remain denied.',
    ],
  },
  {
    version: '0.3.4',
    changes: [
      'Cycle 0 status messages now say Session Authorization Pending so players see the actual authentication gate.',
    ],
  },
  {
    version: '0.3.3',
    changes: [
      'A first-load motion-safety gate now explains the game\'s moving visuals and lets players choose reduced motion or the recommended normal motion, with a fresh acknowledgement required every 24 hours.',
    ],
  },
  {
    version: '0.3.2',
    changes: [
      'Jump consoles now accept locked four-digit destinations, power up across a full-width drive rail, protect the drive with a one-hour integrity lockout for bad coordinates, and restore only the ships that arrive together after the jump.',
    ],
  },
  {
    version: '0.3.1',
    changes: [
      'The pursuit tracker now identifies its warning readout as WOLF PURSUIT TRACK for a clearer view of the approaching threat.',
    ],
  },
  {
    version: '0.3.0',
    changes: [
      'Connection indicators now stay optimistically connected for the first five seconds before revealing the live connection state, while reconnect grace behavior remains unchanged.',
    ],
  },
  {
    version: '0.2.108',
    changes: [
      'GMs can now pause the game timer for emergencies only after completing a deliberate three-click disarm sequence, with the paused state clearly broadcast to the room.',
    ],
  },
  {
    version: '0.2.107',
    changes: [
      'GM reset of the Code of Conduct checklist now lives in the GM Console instead of global Settings.',
    ],
  },
  {
    version: '0.2.106',
    changes: [
      'DRADIS contacts now brighten and ping again when a recent sweep finds them, while contacts still under the movement cooldown hold position.',
    ],
  },
  {
    version: '0.2.105',
    changes: [
      'Cycle Zero now keeps game-state controls locked while allowing DRADIS and console viewing, and a solo session can start the Cycle One demo from Settings.',
    ],
  },
  {
    version: '0.2.102',
    changes: [
      'Pursuit panels now keep their apocalyptic countdown visible and sit directly beneath DRADIS on ship consoles at every screen size.',
    ],
  },
  {
    version: '0.2.100',
    changes: [
      'DRADIS contacts now show their gameplay range beneath each contact name, while unknown contacts recalculate that range from the viewing ship’s origin.',
    ],
  },
  {
    version: '0.2.99',
    changes: [
      'Connection indicators now show a disconnect immediately when the player was active within the previous 30 seconds; older activity keeps the last connected state during the 30-second reconnect window.',
    ],
  },
  {
    version: '0.2.98',
    changes: [
      'Connection indicators now give passive reconnects and page returns up to 30 seconds to recover, while an active player sees a disconnect immediately.',
    ],
  },
  {
    version: '0.2.97',
    changes: [
      'Closed-airspace ticker copy now keeps the lockdown directive visible until a newer AEGIS or SNN broadcast replaces it.',
    ],
  },
  {
    version: '0.2.95',
    changes: [
      'GMs can now add five minutes to the active Airspace Open or Airspace Closed window from the console after a deliberate confirmation.',
    ],
  },
  {
    version: '0.2.93',
    changes: [
      'Pursuit panels now show the shared Distance from Home Systems readout without redundant coordinate or scope labels.',
    ],
  },
  {
    version: '0.2.92',
    changes: [
      'Cycle handoffs now clear unused console charges and shuttle fuel after Coordination Phase, keep overrunning missions and their docking state in place, and show the numbered successor cycle with an AIRSPACE CLOSED, survivor, and OBJECTIVE // SURVIVE. transmission.',
      'GM fleet resource cards now show each ship’s current ship-relative pursuit tracker beneath its resource and census controls, using the shared galactic map even when the fleet is split.',
    ],
  },
  {
    version: '0.2.87',
    changes: [
      'Ship consoles now show a ship-relative pursuit tracker directly beneath shipboard DRADIS, using each ship’s live coordinate and the shared galactic map pursuit depth without exposing split-fleet positions.',
    ],
  },
  {
    version: '0.2.86',
    changes: [
      'GM Console now requires a second click to advance from Cycle 0, while Skip to Cycle 1 bypasses the fullscreen transmission and keeps its own wording independent.',
      'The former launcher hacking transmissions are restored as a future-ready capability, but remain disabled in the current opening experience until Wolf gameplay provides the context.',
    ],
  },
  {
    version: '0.2.85',
    changes: [
      'The Cycle 1 traitor reveal now lingers longer for a clearer read, and the final survivors slide fades out more deliberately.',
    ],
  },
  {
    version: '0.2.84',
    changes: [
      'The Code of Conduct now reminds everyone that every role has a human behind it, and asks players to say hello and debrief after the game—even when their roles are enemies.',
      'DRADIS contact acquisition is back on the established visible sweep rim, restoring predictable detections across the display.',
    ],
  },
  {
    version: '0.2.83',
    changes: [
      'DRADIS acquisition now follows the exact visible scan-disc radius, so the viewport sweep and its 3D contact boundary stay aligned at every display size.',
    ],
  },
  {
    version: '0.2.82',
    changes: [
      'DRADIS sweeps now use their finite 3D scan discs, so a contact is acquired only when its actual position intersects the scan volume—not when its screen projection merely overlaps it.',
    ],
  },
  {
    version: '0.2.81',
    changes: [
      'The Code of Conduct waiver now requires each regulation checkbox before the final confirmation becomes available.',
      'A ten-second review timer now separates the contract popup from its final confirmation, and logged-in GMs can reset the checklist from Settings.',
    ],
  },
  {
    version: '0.2.78',
    changes: [
      'The SNN Press Shuttle now starts docked to Dione in both client and server session manifests, including its initial visit history and DRADIS center.',
      'DRADIS acquisition now follows rendered 3D sweep-plane crossings against each target’s actual rig-space XYZ position instead of its projected screen position.',
    ],
  },
  {
    version: '0.2.77',
    changes: [
      'Ship jump consoles now include a non-GM navigation map with the current ship fix and the coordinates of that ship’s previous fixes, synced to the GM star map without exposing organiser site overlays.',
      'GMs can select a fleet ship, click a printed system, and move that ship there; the authoritative ship log records the stardate, navigational error, and nearby fleet jump-away or jump-arrival notices.',
      'Every ship now has a bounded, scrollable navigation log that excludes maintenance activity and uses a server-derived UTC stardate.',
      'Ship consoles can locally hide resource stores and unrest/population independently before showing a console to another ship.',
      'The ICN travel console lock is server-authorized and disables gameplay actions while engaged, with a release control for the ship’s active authority.',
      'First-time session access now opens a Code of Conduct waiver with the fleet’s ship-table role-play rule and CIC information-security regulation.',
      'Acknowledging the waiver keeps it cleared across sessions for 24 hours on the same device.',
      'The launcher now keeps Settings available, and creating or joining a session lands at the pre-role device connection screen after any current session has been disconnected.',
      'GMs can kick connected player browsers from the roster; the kicked browser is blocked from returning to that session, while its identity remains free to join another session.',
      'Cycle transmissions now close on one survivor-count beat before fading out, and the fleet survivor readout stays at the reduced total through the next cycle transition.',
      'Unknown ambient contacts now enter at LONG range, the expanded DRADIS view no longer carries a standalone range key, and the disco ball renders an illuminated rear facet surface.',
      'The mobile fleet ticker reserves the measured wrapped header height and keeps repeated copy in a single centred line box.',
    ],
  },
  {
    version: '0.2.76',
    changes: [
      'GM access now logs in from Settings, remembers the browser login for 24 hours, shows a lock-state emoji, and provides an explicit safety logout.',
      'GM registration now requires authenticated facilitator access before a device can enter the GM console, while Settings explains how legitimate product holders can request access.',
    ],
  },
  {
    version: '0.2.75',
    changes: [
      'GM registration now requires the facilitator access password before a device can enter the GM console, while Settings explains how legitimate product holders can request access.',
      'During Cycle 0, the fleet ticker now warns that consoles remain locked out until session authorization is complete, then drops that bulletin when Cycle 1 begins.',
    ],
  },
  {
    version: '0.2.74',
    changes: [
      'Live roster changes now immediately make removed ship and Press roles read-only, with server-side checks protecting maintenance, dispatch, alert, counter, and confetti actions.',
      'Expired presence leases no longer let stale crew block two-person confetti approvals, and legacy connected records remain consistent with session membership locking.',
    ],
  },
  {
    version: '0.2.73',
    changes: [
      'The Cycle 0 → Cycle 1 transmission now gives its closing PEOPLE and SURVIVE. beats more room to land, removes the stray dash, and fades out over a full second.',
      'GM Console can replay the latest transmission locally or across every connected console, with a codified danger-red second press for the setup skip command.',
    ],
  },
  {
    version: '0.2.72',
    changes: [
      'The GM starmap now reads as a deeper tactical navigation instrument, with highlighted jump corridors, a restrained scanning pass, and clearer perspective depth.',
      'Fleet fixes now carry their existing ship colors into the chart, while the live plot strip and accessible system labels make plotted ships easier to track.',
    ],
  },
  {
    version: '0.2.71',
    changes: [
      'GM Console DRADIS now uses the same square outlined instrument display as the ship consoles, with matching fleet-plot labeling and responsive sizing.',
    ],
  },
  {
    version: '0.2.70',
    changes: [
      'On phones, the expanded GM DRADIS keeps its combat-range key clear of the live airspace countdown.',
    ],
  },
  {
    version: '0.2.69',
    changes: [
      'GM Console now keeps the normal Advance to Cycle 1 command alongside the fast Skip to Cycle 1 shortcut during setup.',
    ],
  },
  {
    version: '0.2.68',
    changes: [
      'The shared Finale now lowers a true 3D disco ball with twin DRADIS sweeps, sending cyan and amber beams across the console to land on live interface instruments.',
      'The spectacle keeps its digital facet grid and scrolling confetti while using a bounded, phone-friendly light field that stays quiet and still when reduced motion is enabled.',
      'The Finale credit roll now correctly identifies the original Den of Wolves megagame.',
    ],
  },
  {
    version: '0.2.67',
    changes: [
      'The live Finale now scrolls a full credit roll for the original Den of Wolves creators, New Eden game design, and web app lead Emerald Fleur Pham through the fleet news ticker.',
    ],
  },
  {
    version: '0.2.66',
    changes: [
      'The Cycle 0 → Cycle 1 fleet transmission scan now travels all the way to the bottom edge of its instrument frame.',
    ],
  },
  {
    version: '0.2.65',
    changes: [
      'GMs can now inspect the printed 22-system star chart in a 3D console projection, switch between organiser charts A, B and C, and see each fleet ship’s current chart fix without exposing the instrument to players.',
    ],
  },
  {
    version: '0.2.64',
    changes: [
      'The New Eden Console can now be added to an iPhone or Android home screen as a standalone CIC app with a DRADIS ball icon.',
      'Mobile consoles now preserve their dark launch screen and safe-area spacing around browser and device hardware.',
    ],
  },
  {
    version: '0.2.63',
    changes: [
      'The Cycle 1 fleet transmission now delivers “There are traitors among us; that’s kind of sus” as one complete slide.',
      'GM Console now offers a Skip to Cycle 1 control during setup so you can start a live debug session faster.',
    ],
  },
  {
    version: '0.2.61',
    changes: [
      'Cycle transitions now arrive as a ruled fleet instrument, showing the exact handoff between cycles, transmission progress, live survivor count, and the Wolf pursuit status inside the same CIC visual language as the rest of the console.',
      'The transmission frame tightens cleanly for phones, short landscape screens, and reduced motion while keeping the life-or-death briefing readable, with eased handoffs between each message beat.',
    ],
  },
  {
    version: '0.2.60',
    changes: [
      'A returning or refreshed in-session console now keeps its Connected light steady for one second while it restores its uplink.',
      'The landing population estimate now uses a larger, more balanced readout size across wide and phone displays.',
    ],
  },
  {
    version: '0.2.58',
    changes: [
      'The Cycle 1 warning now identifies the Wolves and reveals “ARE TRAITORS.” in place after a tense pause.',
      'Survivor totals in fleet transmissions now read in bone-white, fall by one midway through their display, and update the fleet-wide total at the same time.',
    ],
  },
  {
    version: '0.2.57',
    changes: [
      'Fleet ships and their shuttlecraft now stay uncluttered on DRADIS without range indicators, while every other contact keeps its range readout.',
    ],
  },
  {
    version: '0.2.56',
    changes: [
      'The landing display now begins with a population estimate while CIC connects.',
    ],
  },
  {
    version: '0.2.55',
    changes: [
      'Local table hosts can now create and run an emulated session without production-only App Check blocking the console; public consoles keep their existing app-verification protection.',
    ],
  },
  {
    version: '0.2.54',
    changes: [
      'GMs can now start a shared Finale after a deliberate two-press confirmation, lowering a digital disco ball and a continuous confetti stream into every connected console.',
      'Retracting Finale stops the confetti stream immediately, while a blue “Debrief mode enabled” notice confirms the live effect for everyone already connected.',
    ],
  },
  {
    version: '0.2.53',
    changes: [
      'Returning after a closed, sleeping, or long-idle browser can now resume the same session and reclaim an open previous seat. If another player took it, you stay in the session and can choose another seat.',
      'Disconnect now asks for a red “ARE YOU SURE?” confirmation before this browser leaves the session.',
    ],
  },
  {
    version: '0.2.52',
    changes: [
      'GM fleet store, census, and unrest counters now answer immediately while rapid taps are sent together as one safe update.',
      'Crossing an unrest or population threshold still pauses the counter at that exact game event before any later tap can apply.',
    ],
  },
  {
    version: '0.2.51',
    changes: [
      'Airspace countdowns now stay at the lower left of compact and expanded DRADIS, while the compact ticker loops an Airspace Control bulletin until AEGIS or SNN sends newer copy.',
    ],
  },
  {
    version: '0.2.50',
    changes: [
      'Fleet red alerts now remain in all-capital lettering as they scroll across the console.',
      'Every active Admiral alert now begins with an ICSN ADMIRAL source prefix, including edited warnings.',
    ],
  },
  {
    version: '0.2.49',
    changes: [
      'Every fleet bulletin now begins with its source, including AEGIS airspace and alert notices alongside SNN Press dispatches.',
    ],
  },
  {
    version: '0.2.48',
    changes: [
      'Expanded DRADIS now keeps LONG, MEDIUM, and SHORT visible as a range key, while each return uses the same quick-read label.',
    ],
  },
  {
    version: '0.2.47',
    changes: [
      'GM roster setup now stages player-count and role changes locally, then sends one confirmed roster when you are ready.',
      'Joint Engineering Union stations now appear only in their printed low-count roster configurations and replace their paired Engineers instead of supplementing them.',
      'Union Engineers can run maintenance for either assigned ship and open only their own Wobbly or Ally shuttle, with a clear route back to the Union console.',
    ],
  },
  {
    version: '0.2.46',
    changes: [
      'The Cycle 0 connection light now reads “Connected, Session Authorization Pending,” and the live Cycle 1 briefing opens with “Fleet Link Authorized.”',
    ],
  },
  {
    version: '0.2.45',
    changes: [
      'DRADIS and live console instruments now stay more responsive during busy sessions while keeping the same scan behavior and visual effects.',
      'GM maintenance alerts still appear at their exact deadlines while the command console does less unnecessary redrawing.',
    ],
  },
  {
    version: '0.2.44',
    changes: [
      'DRADIS returns now identify their combat range, with every fleet ship reporting SHORT RANGE without changing its plotted position.',
      'Live-cycle instruments and shuttle procedures now say AIRSPACE RESTRICTED and AIRSPACE OPEN.',
      'SNN ticker lettering now has clear vertical room instead of clipping along its lower edge.',
    ],
  },
  {
    version: '0.2.43',
    changes: [
      'Cycle 1 now delivers its opening fleet briefing as clear, individually timed messages, giving everyone time to read the situation before play begins.',
    ],
  },
  {
    version: '0.2.42',
    changes: [
      'The top-right connection light now shows blue “Connected, Awaiting Uplink” while Cycle 0 systems boot, then returns to green when Cycle 1 begins.',
    ],
  },
  {
    version: '0.2.41',
    changes: [
      'The session join screen now stays focused on entering your code.',
    ],
  },
  {
    version: '0.2.40',
    changes: [
      'New games now begin at Cycle 0: players can choose and inspect stations while gameplay waits for the GM to start Cycle 1.',
      'Every live cycle start now opens with a fleet transmission, including the current survivor count and a longer Cycle 1 briefing.',
      'Cycle 1 begins with 10 minutes of restricted airspace and 20 minutes of open airspace; later cycles run 5 and 15 minutes. Airspace bulletins yield to the Press’s next dispatch.',
      'AEGIS can grant the Press an airspace exception from Systems control, and early GM cycle advances now require a red confirmation.',
    ],
  },
  {
    version: '0.2.39',
    changes: [
      'Newer consoles create six-digit session codes.',
      'After six code guesses in ten minutes, a console pauses briefly while other players sharing the venue network keep working normally.',
    ],
  },
  {
    version: '0.2.38',
    changes: [
      'Session connections now verify that each console comes from the companion app, helping keep shared games responsive during abusive traffic spikes.',
      'When service capacity is briefly full, console commands now wait safely for a reconnect instead of disappearing.',
    ],
  },
  {
    version: '0.2.37',
    changes: [
      'GM damage controls now keep every applied damage-card outcome visible as new cards are assigned.',
    ],
  },
  {
    version: '0.2.36',
    changes: [
      'Shuttle cargo rules now wrap in full at every console size instead of truncating the printed allowance.',
    ],
  },
  {
    version: '0.2.35',
    changes: [
      'Every printed shuttlecraft now has its own console, including the Capybara and Joint Engineering Union craft.',
      'Open your assigned craft from its ship-role workspace to read its live docking and fuel state alongside its printed operations, cargo limits, and mission rules.',
      'New sessions begin with the fleet’s standard shipboard shuttlecraft docked at their home ships and ready for refuelling.',
      'Wobbly and Ally stay off in the default 20/21-player roster until a GM enables their paired Joint Engineering Union role.',
    ],
  },
  {
    version: '0.2.34',
    changes: [
      'Console controls now remain read-only until the station assignment is confirmed, including ship, joint-engineering, and Press controls.',
      'Invalid console links now return safely without changing a player’s assigned role.',
      'Leaving during a reconnect now stays disconnected, and unavailable connections visibly disable DRADIS effects until service returns.',
      'GM rosters now stay readable if an older player record has a malformed name.',
    ],
  },
  {
    version: '0.2.33',
    changes: [
      'Crew now see the exact damage card and outcome wherever damage resolves, including armour absorption, failed riots, and destruction when no card remains.',
    ],
  },
  {
    version: '0.2.32',
    changes: [
      'The fleetwide red alert can only be raised once every 10 minutes, while standing down and updating an active alert remain available.',
      'Red-alert messages convert to uppercase as the Admiral types, including the restored default warning.',
      'Standing down lets the current alert finish its ticker pass, then runs the cancellation twice before all red-alert copy clears.',
    ],
  },
  {
    version: '0.2.31',
    changes: [
      'The Press console now keeps every active dispatch visible, adds new dispatches without replacing earlier reports, and lets the Press Officer dismiss each report separately.',
    ],
  },
  {
    version: '0.2.30',
    changes: [
      'Ticker messages now keep their natural scrolling pace when replaced or dismissed, with new copy following smoothly on the same track.',
    ],
  },
  {
    version: '0.2.29',
    changes: [
      'Returning to a console after at least one minute away now checks for an update and resumes the previous session without continuous background polling.',
    ],
  },
  {
    version: '0.2.28',
    changes: [
      'The landing-page motion control now matches the typography and display of the other session controls.',
    ],
  },
  {
    version: '0.2.27',
    changes: [
      'New console releases automatically reload connected players into the updated build and resume their previous session, page, role, and GM instance without announcing a dropout.',
    ],
  },
  {
    version: '0.2.26',
    changes: [
      'Red alerts gradually enter the ticker from the right, with a persistent RED ALERT indicator at the bottom left of DRADIS.',
      'Press dispatches continue scrolling alongside active red alerts.',
      'The Admiral can write and update a lowercase alert message, or restore the default warning.',
    ],
  },
  {
    version: '0.2.25',
    changes: [
      'The top press ticker now stays clear until the Press Officer releases the first fleet dispatch.',
    ],
  },
  {
    version: '0.2.24',
    changes: [
      'GMs can assign a random damage card, repair all ship damage, and roll back the last maintenance step from the ship’s maintenance panel.',
      'Crew can view their ship’s other consoles without changing roles, and operate them while the ship has an incomplete connected crew.',
      'GM observers can browse every console aboard their ship and use the Read / Write toggle to switch access; each visit starts read-only.',
    ],
  },
  {
    version: '0.2.23',
    changes: [
      'Shuttles now use the wider ship console layout, with the dispatch desk in the main role workspace and shuttle instruments in the side rail.',
    ],
  },
  {
    version: '0.2.22',
    changes: [
      'Starting a ship’s maintenance cycle now requires a red “ARE YOU SURE?” confirmation; subsequent steps remain one click.',
    ],
  },
  {
    version: '0.2.21',
    changes: [
      'The top press ticker now remains visible between fleet events, with clearer all-capital red-alert shelter instructions for non-crew.',
      'The Press Officer can write fleetwide SNN dispatches from the Press shuttle, beginning with “SNN // Your Trusted Partner.”',
      'The Admiral’s guarded red-alert command now keeps every label, status and error in all capitals.',
    ],
  },
  {
    version: '0.2.20',
    changes: [
      'Moving DRADIS contacts now hold their last detected position until a sweep reveals their next position.',
    ],
  },
  {
    version: '0.2.19',
    changes: [
      'Each ship can now perform maintenance once per cycle, with the cycle shown on every maintenance start control.',
      'The GM console now shows the current cycle and provides the authoritative control for advancing it.',
    ],
  },
  {
    version: '0.2.18',
    changes: [
      'Fleet alerts and press messages now run beside the session code without covering console controls, repeating seamlessly across their full readout.',
      'The AEGIS Admiral now raises and stands down red alert through the guarded bridge command control, with civilian shelter instructions included in every active warning.',
    ],
  },
  {
    version: '0.2.17',
    changes: [
      'Active GMs can trigger unknown DRADIS contacts without a communications error.',
    ],
  },
  {
    version: '0.2.16',
    changes: [
      'Active GMs can trigger shared effects from any expanded DRADIS display, including ship and observer consoles.',
      'Automatic unknown contacts now arrive on a shared random cadence of 20 to 30 minutes.',
    ],
  },
  {
    version: '0.2.15',
    changes: [
      'Long sessions use less browser memory, and slow mobile connections no longer pile up repeated connection checks.',
      'DRADIS runs with less repeated work while preserving its full animation and effects.',
    ],
  },
  {
    version: '0.2.14',
    changes: [
      'The GM console now uses the ship-role layout, with fleet oversight in the main workspace and DRADIS in a separate instrument rail.',
    ],
  },
  {
    version: '0.2.13',
    changes: [
      'The AEGIS Admiral can raise a fleetwide red alert that scrolls across every console until stood down.',
      'Standing down replaces the warning with two passes of the cancellation broadcast.',
    ],
  },
  {
    version: '0.2.12',
    changes: [
      'Wolf assignments now lock their checked roles in Setup and can be reset when the table needs a new selection.',
    ],
  },
  {
    version: '0.2.11',
    changes: [
      'Maintenance cycle commands now use the same clear, framed controls as the rest of the ship console.',
    ],
  },
  {
    version: '0.2.10',
    changes: [
      'Fleet DRADIS displays now receive sparse, shared ambient contacts that travel on precise vectors and identify only after a qualifying scan.',
    ],
  },
  {
    version: '0.2.9',
    changes: [
      'Maintenance cycle starts and completions now appear in the GM event log.',
      'The GM console flags any maintenance cycle still incomplete after five minutes.',
    ],
  },
  {
    version: '0.2.8',
    changes: [
      'You can now read what changed without leaving your session. Open Settings and choose View changelog.',
      'Release notes stay inside a compact scrolling panel, even as the history grows.',
    ],
  },
  {
    version: '0.2.7',
    changes: [
      'On phones and short landscape displays, ship-console content now starts below the compact DRADIS instead of overlapping it when session controls wrap.',
    ],
  },
  {
    version: '0.2.6',
    changes: [
      'Fleet engineers can run maintenance cycles, resolve checks in order, and track each ship’s damage deck.',
      'Ship consoles now show clearer damage and maintenance status during play.',
    ],
  },
  {
    version: '0.2.5',
    changes: [
      'GM ship-number controls share one clear write lock, helping prevent accidental changes to resources, population, and unrest.',
    ],
  },
  {
    version: '0.2.4',
    changes: [
      'The session header shows both GM and command rank when one player is filling both duties.',
    ],
  },
  {
    version: '0.2.3',
    changes: [
      'GMs can inspect a ship’s damage cards from role and observer views while cards remain concealed at rest.',
    ],
  },
  {
    version: '0.2.2',
    changes: [
      'Compact DRADIS displays no longer crowd the plot with galactic coordinates.',
    ],
  },
  {
    version: '0.2.1',
    changes: [
      'Joined ship consoles identify their fleet origin, nation, and abbreviation at a glance.',
    ],
  },
  {
    version: '0.2.0',
    changes: [
      'Shuttle crews can see their docking history, including their current berth and previous movements.',
    ],
  },
];
