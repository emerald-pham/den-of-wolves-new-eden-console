# Source-backed rules assumptions

When a printed rule is ambiguous during an approved milestone build, use the
best reading supported by the rulebook and keep building. Record the decision
here **before the dependent behavior is claimed complete**. This is not a
request to wait for the product owner. Do not invent a source passage; the
[private source routing](#private-source-routing) covers an unavailable source.

For each assumption, record:

| Field | Required record |
|---|---|
| ID and milestone | Stable assumption ID and affected playtest milestone. |
| Source passage | Exact rulebook/component title, edition, page/card/section, and a concise paraphrase of the relied-on passage. Do not copy private source wording into Git. |
| Ambiguity and alternatives | What the passage leaves open and the plausible readings. |
| Chosen reading | The best source-backed interpretation and why. |
| Product effect | Which player action, result, prompt IDs, and tests rely on it. |
| Review state | New, accepted, corrected, or superseded, with the linked product-owner feedback note and cooldown evidence when resolved. |

List each checkpoint's **new** assumptions at the very top of its nontechnical
end report, including ID, short reading, and rulebook citation. A correction
from the owner enters [feedback](PRODUCT_MILESTONE_FEEDBACK.md) and is fixed in
the cooldown pass before a new milestone build. Do not retroactively rewrite
the original assumption; append the resolution so the decision is traceable.

## Private source routing

Consult the authorized private source library outside this repository and the
source it routes to for the affected mechanic. Start with the local-only source index at
`/Users/emeraldpham/.codex/private-reference/den-of-wolves-new-eden-console/docs/reference/README.md`;
its authorized Markdown summaries are under
`/Users/emeraldpham/.codex/private-reference/den-of-wolves-new-eden-console/docs/reference/den-of-wolves-new-eden/`.
These paths are recorded as locators for this single-machine workflow only.
[CLAUDE.md](../CLAUDE.md#private-source-boundary) owns the rule that keeps
private content out of the repository. Printed component sheets control their
named ship, shuttle, fighter wing, console, card, value, or owner when they
conflict with a generic guide. For ambiguity, cite and paraphrase the precise
passage in an entry below, choose the best reading, and continue. If a routed
source leaves a gap or is unavailable, report it and work independently; stop
only when no useful progress remains.
The owner-only archive is outside Git at
`/Users/emeraldpham/.codex/private-reference/den-of-wolves-new-eden-console/`;
do not touch it in routine repository work.

## Entries

### PC06-A1 — Keep vessel rules bound to the printed craft

| Field | Record |
|---|---|
| ID and milestone | PC06-A1; vessel movement and away missions, Prompts 202, 210, 222, 232, 236, 241a, 251, and 259. |
| Source passage | Player's Guide v1.1, printed pp. 9–10; base A3 ship sheets v1.1, printed pp. 3–6; base A4 duplex card pack v1.1, PDF pp. 23 and 25; base A4 single-sided pack v1.1, PDF p. 38 (Voyage 33-0); Capybara expansion v1.1, complementary A3 ship sheet and A4 rules. The sheets give each craft's own jump cost, charge/damage behavior, and fuel source. The base small-ship Capybara draws fuel from its current host; Voyage 33-0 uses fuel from its docked host at 1/1/2; the separate expansion ship has its own drive and 3/6/12 costs. The Icebreaker's charged Ram Scoop yields 10/15/20 ore by jump length and the upgrade adds five. |
| Ambiguity and alternatives | The same Capybara name refers to two different craft. A generic jump-cost fallback or merging the two states would contradict the printed sheets. A transit animation must also not imply arrival before the server commits it. The Icebreaker sheet says “When you FTL jump” without a separate emergency-jump exception, while the emergency callable follows a distinct transaction path. |
| Chosen reading | Dispatch by the server-validated craft and explicit mode. Apply the exact sheet cost and source of fuel; preserve the existing common charge, damage, authorization, and retry contract. A committed jump alone changes arrival state. The base small craft and full expansion ship never share one behavior or inventory. Treat a successful emergency FTL as an FTL jump for Ram Scoop: evaluate charge and damage against the Icebreaker's pre-movement state, then apply its printed gain atomically with the jump. This resolves digital timing; the source supplies no emergency exception. |
| Product effect | Vessel jump audits, host-fuel movement, Ram Scoop yield, and transition UI use one authoritative result; invalid mode or malformed host state fails closed. Tests distinguish every assigned craft and both Capybara modes. |
| Review state | New under explicit PC06 authorization; source pages and derivatives were visually checked while shaping. |

### PC06-A2 — Keep blind-jump selection private and server-owned

| Field | Record |
|---|---|
| ID and milestone | PC06-A2; blind jump, Prompt 679. |
| Source passage | No blind-jump procedure is printed in the v1.1 rulebooks. The deliberate product extension is explicitly required by the assigned Prompt 679 acceptance and evidence `E-679`. |
| Ambiguity and alternatives | A client-selected neighbor, leaked candidate list, or UI scramble coupled to gameplay randomness could reveal or influence hidden chart state. Omitting the feature would fail the assigned prompt. |
| Chosen reading | The authenticated server reads the current node and locked chart, selects one directly adjacent destination, and passes that destination through ordinary jump authority once. Bind it to the request receipt so retries cannot redraw. The animated digits are cosmetic, never announce a preview, and stop on commit, denial, or cancellation; reduced motion displays a stable, readable pending state. |
| Product effect | Prompt 679 tests prove adjacency, no neighbor/chart leak, normal fuel and consequence handling, exact replay, arrival knowledge, timer cleanup, cadence, and separation between cosmetic digits and the server's draw. |
| Review state | New product extension under explicit PC06 authorization; never represented as printed source authority. |

### PC06-A3 — Preserve the printed away-mission card sequence and privacy

| Field | Record |
|---|---|
| ID and milestone | PC06-A3; Prompts 237, 401, 404, 405, and 407–408. |
| Source passage | Player's Guide v1.1, printed pp. 14–15, Away Missions; Facilitator's Guide v1.1, printed p. 13; base A4 card pack v1.1, Gorgoneion Captain sheet on printed p. 23. The participant team chooses one leader; each player receives a secret initial card; the leader assigns extra cards face down without learning their values; players may request a count without revealing why; each secretly discards one card and places every remaining card face down at no more than one per opportunity. The Gorgoneion Captain's support rearranges the top five deck cards before the deal. |
| Ambiguity and alternatives | The printed procedure does not authorize a facilitator or leader to view participant hands or card values before reveal. It does not state a numeric passenger capacity from the recommendation to send several shuttles. A pre-deal support action cannot be replayed after the deal. |
| Chosen reading | Reuse the source-bound participant and leader selection already recorded by PC04-A1; bind all hands and choices to that immutable mission, participant, and revision. Only the entitled participant reads their hand; the leader can see request counts, not reasons or values. Apply Gorgoneion support only for an already admitted craft with its current entitled Captain, before the first card is dealt. Where the source does not order cards assigned to the same end, preserve their relative order from the inspected top five; this digital tie-breaker adds no extra card-order choice. Do not turn the source's shuttle recommendation into a capacity rule. |
| Product effect | Private deal, blind distribution, request, discard, placement, support, and retry tests keep cards and request reasons private and reject stale or duplicate actions. |
| Review state | New under explicit PC06 authorization; earlier PC04-A1 remains the authority for recording the team's roster and leader choice. |

### PC06-A10 — Use existing Gorgoneion admission for one private pre-deal support action

| Field | Record |
|---|---|
| ID and milestone | PC06-A10; Gorgoneion mission support, Prompt 237. |
| Source passage | Player's Guide v1.1, printed pp. 14–15, Away Missions; base A4 card pack v1.1, Gorgoneion Captain sheet on printed p. 23. The inspected rule lets the Gorgoneion Captain rearrange the top five mission cards before the deal. |
| Ambiguity and alternatives | The rule does not define a digital admission record, who may submit the action, how the Captain inspects a shuffled deck, how retries work, or whether the command mutates only the top five or can reorder the whole deck. Treating Gorgoneion as a normal active core vessel would broaden its printed status. |
| Chosen reading | Use the existing server-owned small-craft docking state as admission: Gorgoneion must be docked to a current active core host, and the connected actor must hold the current `gorgoneion-captain` replacement role with no pending replacement. Do not add Gorgoneion to `activeVesselIds` or make it an away-mission carrier. Before the first mission card in a session is dealt, the entitled Captain may submit one exact partition of the inspected top five into top and bottom groups. Preserve relative order inside each group and leave the deck tail between them. Return the rank/suit faces only to that Captain; other members and the GM receive no projection. The support transaction and first-deal transaction serialize on the same private mission-deck document. A stable command receipt replays only the exact accepted action; a second action, post-deal action, stale projection, or lost admission fails without changing the deck. |
| Product effect | Prompt 237 exercises the already-existing optional-craft docking and replacement-role authority without silently enabling a vessel. Tests cover private projection, actor/admission changes, exact partition, one-use/dealt-state guards, stable replay/collision, and concurrency with the initial deal. The UI may display the five authorized card faces to the entitled Captain; deck order, other hands, and card faces remain private from other readers. |
| Review state | Owner interpretation under the standing PC06 authorization and the user's direction to use judgment for unresolved digital mechanics. Source provenance was already verified in the PC06 audit; this record does not copy private source material. |

### PC06-A11 — Bind Bulk Haulage to the admitted base Capybara at mission start

| Field | Record |
|---|---|
| ID and milestone | PC06-A11; base Capybara Bulk Haulage, Prompt 241b. |
| Source passage | Base A4 small-craft sheet v1.1, printed p. 25, Capybara Captain; Player's Guide v1.1, printed pp. 14–15, Away Missions. The Capybara Captain has a Bulk Haulage benefit, and away-mission cards are assigned to specific participants and opportunities. |
| Ambiguity and alternatives | The rules do not specify how a digital mission proves the Capybara's presence, whether an expansion Capybara shares this base-craft benefit, or how the benefit follows a contributed card across multiple opportunities. A role label alone could grant the benefit after the small craft has moved or lost admission. |
| Chosen reading | Bind participant role and craft eligibility in the immutable P403 start receipt. A selected `capybara-small-captain` participant receives the base-craft binding only when strict base Capybara admission succeeds and its docked host belongs to the opportunity group at that opportunity's coordinate at start time. When that participant assigns a card to an opportunity, add one unit of each resource type whose successful reward amount is positive for that opportunity. An empty or failed opportunity grants none. Carrier availability remains a separate list, and the full expansion ship never qualifies as the base small craft. These are digital product rules, not additional printed text. |
| Product effect | Prompt 241b rewards only the eligible participant's committed contribution to the matching opportunity; the immutable binding survives later role, docking, and movement changes. Tests cover malformed admission, wrong group/coordinate, expansion mode, contribution, failed/empty outcomes, and exact per-resource reward changes. |
| Review state | New under the standing PC06 authorization and the user's direction to use judgment for unresolved digital mechanics; optional owner feedback may correct it during the checkpoint cooldown. |

### PC06-A4 — Use each opportunity's printed outcome threshold

| Field | Record |
|---|---|
| ID and milestone | PC06-A4; Prompts 409–413, 243, 334, and 335. |
| Source passage | Player's Guide v1.1, printed p. 14; Facilitator's Guide v1.1, printed p. 14, Away Mission Rewards; selected chart's printed mission card. Card values are rank-based, shuttle/role bonuses apply only after a participant contributes, and mission cards may give distinct success and critical-success numbers and rewards. The Facilitator's Guide says an empty opportunity receives no extra card and automatically fails. |
| Ambiguity and alternatives | Treating every critical success as an invented fixed margin, adding a facilitator card to an empty pile, or applying a shuttle bonus without its participant's contribution can create an outcome the source does not permit. |
| Chosen reading | The server calculates from the committed assignments and the selected chart's exact success and critical thresholds, applies only a qualifying contribution bonus, and resolves success and critical reward branches separately. It deals/shuffles an extra card only for nonempty opportunities; an empty opportunity fails without a draw. Exact source outcomes update authoritative state once and are logged with inputs, modifiers, outcome, delta, revision, replay identity, and recovery. |
| Product effect | Prompts 409–413 and 243 cover deterministic totals, special Warrior salvage, empty failure, critical reward, and Mission Leader custody; 334 records only the D reward's two valid chart targets, while 335 restricts the Athena Wolf reveal to valid L/M systems. Reward knowledge does not create a ship arrival or duplicate visit event. |
| Review state | New under explicit PC06 authorization; source outcome branches and printed reward page were visually checked while shaping. |

### PC06-A5 — Keep mission play active through an overrun

| Field | Record |
|---|---|
| ID and milestone | PC06-A5; Prompts 414, 415, and 622. |
| Source passage | Facilitator's Guide v1.1, printed pp. 13–14, Away Missions: if a mission crosses into Team Phase, the mission continues with its shuttles and players until complete; rewards are given to the Mission Leader, who may drop them at one ship when their shuttle cannot carry them. |
| Ambiguity and alternatives | A digital phase change must not silently release mission participants or their craft for incompatible movement, duplicate the reward, or let a retry redirect its recipient. |
| Chosen reading | Keep the same mission, participants, and committed craft in the overrun state until its source-deterministic resolution completes. The Mission Leader retains the reward; if a source-limited drop is needed, bind the chosen legal ship and exact reward to a single revision-checked action. |
| Product effect | Prompt 414 blocks conflicting movement during the overrun; Prompt 415 verifies one legal drop-off and no duplication; Prompt 622 hydrates only each participant's private hand/choices plus the current public mission state. |
| Review state | New under explicit PC06 authorization; exact overrun and custody procedure is printed, with the receipt as its digital product representation. |

### PC06-A6 — Preserve independent split-fleet state

| Field | Record |
|---|---|
| ID and milestone | PC06-A6; Prompts 151 and 307. |
| Source passage | Facilitator's Guide v1.1, printed p. 16, Split Fleet: each separated part maintains its own pursuit score and players are restricted from communicating between fleets. |
| Ambiguity and alternatives | A shared fleet-level pursuit value or general cross-group messaging would erase the printed split boundary. The scout-taxi exception is separate and is not part of these two assigned prompts. |
| Chosen reading | Key pursuit changes and ordinary message authorization by the current server-owned group identity. A group's action cannot update another group's pursuit or audience. Keep taxi transport on its distinct authorization path and leave taxi/rejoin implementation to its assigned later tranche. |
| Product effect | Prompts 151 and 307 test group-local messages and pursuit, malformed or stale group denial, and the separate taxi-path discriminator without claiming PC07 work complete. |
| Review state | New under explicit PC06 authorization; the source page was rendered and visually checked. |

### PC06-A7 — Limit dismantling permission to the printed target-ship consent

| Field | Record |
|---|---|
| ID and milestone | PC06-A7; permissioned dismantling, Prompt 385. |
| Source passage | Base A4 card pack v1.1, printed engineering-shuttle sheets, including the Gorgoneion/Warrior and other engineering-craft rules: an engineering craft may damage a target console for its printed materials/scrap benefit only with permission from at least one player on that target ship. |
| Ambiguity and alternatives | The paper rule says whose permission is needed but does not define a digital consent lifetime, pending-request queue, refusal flow, revocation window, or replay binding. A self-approved dismantle or general ship-wide standing permission would be broader than the printed action. |
| Chosen reading | Require a different active player currently assigned to the target ship to approve the exact proposed craft, target ship, console, and source cost. The server binds one-use consent to the current target revision and craft-control revision, then consumes it atomically with damage and resource changes. While pending, the target player may decline; after approval, that player may revoke until the craft holder applies it. Declined or revoked requests are terminal and require a new proposal. Keep at most one pending or consented request in each target ship's inbox; a new target revision makes the old request stale and prevents its consent from applying. |
| Product effect | Prompt 385's accepted action is source-limited to an eligible console and exact printed cost. The allowlisted inbox is readable only by the current target-ship player and original proposer, cannot be listed or client-written, and exposes only the decision status and consent ID needed by those players—not the private consent record or raw damage/resource state. Tests cover wrong ship, inactive or self authority, missing/revoked/declined or stale consent, duplicate/replay, insufficient resources, and atomic no-change failures. |
| Review state | New under explicit PC06 authorization. The consent lifetime, decline/revoke choices, single-open-request rule, and inbox audience are digital product decisions recorded here, not printed timing or authority rules. |

### PC06-A8 — Limit two-system mission rewards to knowledge, not travel

| Field | Record |
|---|---|
| ID and milestone | PC06-A8; mission map rewards, Prompts 334–335. |
| Source passage | Facilitator's Guide v1.1, printed p. 14: the D mission can reward exploring two star systems, and the Athena mission's Wolf-system reward names systems L or M. Prompt 334/335 acceptance further requires chart-valid reveals without arrival-only effects or duplicate discoveries. |
| Ambiguity and alternatives | “Explore” does not identify a digital viewer, disclose private map state, or say that the ship physically arrives. Recording an arrival would silently trigger unrelated travel and new mission eligibility. |
| Chosen reading | Record only chart-valid knowledge in the mission's entitled audience, never a ship position, jump receipt, arrival event, or a second discovery of a known coordinate. Athena's list is restricted to systems labeled L/M by the selected chart. |
| Product effect | Prompt 334 tests two distinct eligible reveals without travel or duplicate discoveries; Prompt 335 rejects non-L/M and chart-mismatched targets. |
| Review state | New under explicit PC06 authorization; the catalog acceptance supplies the digital limit beyond the printed reward. |

### PC06-A9 — Represent same-table trades as bilateral transfers of held tokens

| Field | Record |
|---|---|
| ID and milestone | PC06-A9; same-table trades, Prompt 112. |
| Source passage | Player's Guide v1.1, printed p. 5, Resources: five resource types are represented by tokens or resource sheets; they may be exchanged at a ship's table, while moving them between tables requires a capable shuttle. Security Teams move between ships and shuttles as resources. |
| Ambiguity and alternatives | The printed rule does not define digital inventory owners, starting inventory values, consent, exact exchange amounts, or retry behavior. A shared ship-store transfer would not represent one participant handing held tokens to another and could bypass the separate shuttle requirement for cross-table movement. |
| Chosen reading | Keep a distinct personal inventory for the physical tokens each active player holds. Before enabling trade, the active facilitator records the existing tabletop counts for each participant; this attests current tokens rather than granting stock from a ship. One participant proposes exact typed quantities to another; only that recipient may accept that exact proposal, and the server commits both sides atomically only while both remain active aboard the same ship/table. An assigned replacement role with no pending replacement status determines the current table and supersedes the historical printed seat; a player awaiting reassignment or holding a role with no mapped vessel has no current trade table. Reject overdraw, stale or changed proposals, wrong-table participants, and exact-replay duplication without changing either inventory. Only ore, fuel, food, water, materials, and Security Teams are tradeable. This feature cannot move tokens between tables; require the printed shuttle path. Inventory, identity, consent, and receipt details are digital product choices, not printed rules. |
| Product effect | Prompt 112 uses server-owned per-player balances, facilitator-attested baseline counts, exact bilateral consent, current table membership, atomic balance checks, and stable receipts. Ship stores remain separate. Tests prove overdraw, stale, replay, and wrong-location failures are no-ops. |
| Review state | New under the standing PC06 authorization and the user's instruction to use judgment on unresolved digital contracts. Source checked directly; the chosen digital representation remains subject to ordinary review and later owner feedback cooldown. |

### PC04-A1 — Mission Leader selection is recorded, not decided, by the GM

| Field | Record |
|---|---|
| ID and milestone | PC04-A1; exploration and split-fleet map. |
| Source passage | Player's Guide v1.1, printed pp. 10 and 14–15, Away Missions: the players decide who joins each mission and select one participant as Mission Leader before the facilitator deals the mission cards and resolves the procedure. Facilitator's Guide v1.1, printed pp. 13–14, Away Missions: the facilitator runs the mission procedure, records its result, and handles any reward. A4 card pack v1.1, printed shuttle and ship sheets: ordinary away-mission carriage comes from active printed craft. The inspected away-mission procedure recommends at least three shuttles but does not print a numeric passenger capacity for those craft. |
| Ambiguity and alternatives | The printed rules require the team to select the Mission Leader but do not name the digital actor who enters that already-made choice. Plausible digital readings are participant self-service, a leader claim, or a facilitator record. The source also does not create a default participant, a mission without eligible transport, a numeric passenger cap, or general permission for optional vessels whose separate admission rules are unfinished. |
| Chosen reading | The participating team still makes the choice; the active GM only records one connected participant roster and its single selected leader. The server rejects an empty roster, a leader outside that roster, a participant outside the bound fleet group, or a start without currently eligible, usable, colocated active craft. A connected same-group participant does not need to own that craft personally, and no passenger number is invented from the source's shuttle recommendation. Optional Gorgoneion, Capybara, Warrior, Union, and other separately governed craft are excluded until their own canonical admission rules are complete. |
| Product effect | Prompt 401 binds mission start to the exact opportunity, fleet group, coordinate, cycle, roster, and selected leader. The authoritative transaction may then automate the source-deterministic initial deal from Prompt 403 and append the GM-log receipt required by PC03-F05. Focused domain, callable, privacy, replay, stale-revision, rules, and projection tests rely on this reading. |
| Review state | Accepted with the owner's explicit PC04 authorization on 2026-09-28. A later correction still enters cooldown. |

### PC01-A1 — Receiving ship for a shuttle's scanned coordinate

| Field | Record |
|---|---|
| ID and milestone | PC01-A1; Shepherd science station. |
| Source passage | A4 card pack v1.1, general shuttle rules and R.S.S. Endeavour sheet: shuttle docking follows its holder's current ship, and Endeavour scouts a system during Coordination. Player's Guide v1.1, Scouting section: the requesting scout receives the facilitator's system lookup and may take notes. |
| Ambiguity and alternatives | The printed rules do not define which digital ship map gains a coordinate when the shuttle is docked away from its owning role's ship. Plausible recipients are the role's home ship, the docked ship when the request is made, or the ship where the shuttle happens to be when the facilitator reveals the result. |
| Chosen reading | Record the shuttle's valid parked host at request time as the receiving ship for map-coordinate knowledge. Keep the private result and note with the requesting player and role's current valid group, including after a legitimate same-ship fleet split. Later docking movement cannot redirect a pending scan. |
| Product effect | Scout receipts and resolved coordinate knowledge bind to the request-time host; a different ship cannot read that coordinate merely because the craft later moves. This affects Prompts 321, 328–330, and 677, with request, replay, result, and two-ship projection tests. |
| Review state | New; pending explicit PC01 checkpoint authorization or a later owner correction. A UI walkthrough is optional. |

### PC01-A2 — Hidden Deep Nebula scouting progress

| Field | Record |
|---|---|
| ID and milestone | PC01-A2; Shepherd science station. |
| Source passage | Away Mission booklet v1.1, O — Deep Nebula, with Facilitator's Guide pp. 13–15, 19 context: each scouting mission there affects eventual ship jump rolls, while the accumulated bonus is withheld from players in advance. |
| Ambiguity and alternatives | The printed instruction does not specify what a digital scout receipt should say about accumulating progress. Showing the count, showing no feedback, and giving a nonnumeric hint are plausible UI readings. |
| Chosen reading | Persist one server-only marker per committed Deep Nebula scout result and show the requester a qualitative progress hint. Do not include a numeric total in the result, note, map, or hint. The later jump resolver may count the markers when its separate checkpoint implements that action. |
| Product effect | Prompt 332 records exact-once hidden scans; Prompt 333 gives the Scientist useful feedback without exposing the accrued modifier. Replay, wrong-recipient, and no-total checks cover the boundary. |
| Review state | New; pending explicit PC01 checkpoint authorization or a later owner correction. A UI walkthrough is optional. |

### PC02-A1 — Departed core stations remain vacant without facilitator rerole

| Field | Record |
|---|---|
| ID and milestone | PC02-A1; setup, fleet board, and session continuity. |
| Source passage | Facilitator's Guide v1.1, printed p. 12, and routed role reference: a facilitator may give a player who dies or needs a new role another role, with extra ships available for removed or late players. The source does not define automatic takeover of a departed player's core station. |
| Ambiguity and alternatives | After a deliberate midgame departure, the vacated seat could remain open for facilitator action, automatically pass to another player, or be reclaimed by the departing identity. The printed rerole instruction does not authorize an automatic transfer. |
| Chosen reading | Deliberate Leave Session ends that member's role and seat authority and clears their private projection. The active game continues for everyone else. A temporary connection loss keeps the same member's assignment for resume; a deliberate leave does not. Do not add a generic midgame core-seat claim without a separate source-backed casting rule. |
| Product effect | PC01-F05 and PC01-F10 use separate leave and resume paths across every supported non-GM role. Callable and composition tests cover the continuing session, released authority, exact-seat vacancy, private-state removal, and same-member transient recovery. |
| Review state | Accepted with the owner's explicit PC02 checkpoint authorization on 2026-09-28. A later correction still enters cooldown. |

### PC05-A1 — Facilitator-selected failed-jump damage

| Field | Record |
|---|---|
| ID and milestone | PC05-A1; gameplay completion, Prompt 299. |
| Source passage | Facilitator Guide v1.1, printed p. 16, Jump Failures (physical PDF p. 18), visually checked 2026-09-28: fuel shortage, damaged-drive failure, or incorrect entered coordinates may be adjudicated as a completed jump with damage determined by a six-sided die. The facilitator may alternatively leave the ship in place. |
| Ambiguity and alternatives | This is a facilitator choice rather than an automatic penalty. The source also offers half-die damage and wrong-location outcomes, but does not define half-point rounding or a digital selection procedure. |
| Chosen reading | Keep the ordinary failed attempt stationary and resource-preserving. An authenticated active facilitator may deliberately select the full-die damage option against that exact unresolved failed attempt; the server rolls once, uses the common damage-draw path, records the adjudication and completes the chosen legal movement atomically. Do not silently apply damage, allow the client to choose randomness, or invent half-die rounding. |
| Product effect | The P299 implementation must bind authority, failure receipt, destination, revision and request replay, prevent duplicate movement/damage, and provide an audience-safe result. This is a source-backed implementation decision under the owner's standing autonomous PC05 authorization; implementation and live proof remain required. |
| Review state | New; owner may correct during optional feedback/cooldown. No completion or deployment credit claimed. |

### PC05-A2 — Fuel spent on an adjudicated fuel-starved jump

| Field | Record |
|---|---|
| ID and milestone | PC05-A2; gameplay completion, Prompt 299. |
| Source passage | Facilitator Guide v1.1, printed p. 16, Jump Failures: a facilitator may let a fuel-starved ship reach its destination with die-determined damage. The paragraph does not state the fuel debit for this exception. |
| Ambiguity and alternatives | Charging the normal amount would make inventory negative; waiving all spending would make the exceptional jump free; spending the available balance uses the resources the ship actually possesses. |
| Chosen reading | An explicitly selected full-die adjudication consumes all available fuel when the failed attempt was fuel-starved. This is a conservative product inference, not an asserted printed fuel formula. It grants no fuel, permits no negative balance and does not reset the once-per-cycle limit. A changed revision or intervening fuel transfer requires a fresh decision. |
| Product effect | The GM exception completes the movement, spends fuel and any charge, applies common-path damage and records the outcome atomically against the exact failure. Replay cannot repeat spending, damage or movement. Ordinary denied attempts remain resource-preserving. |
| Review state | New under standing autonomous PC05 authorization; subject to optional owner correction/cooldown. |

### PC05-A3 — Mutiny recovery in a roster without a Captain seat

| Field | Record |
|---|---|
| ID and milestone | PC05-A3; gameplay completion, Prompts 136–137. |
| Source passage | Facilitator Guide v1.1, printed p. 17: a ship at mutiny is unusable until a new captain is appointed; the facilitator reduces unrest by one to three, normally two. The printed procedure allows replacing or swapping the former captain. |
| Ambiguity and alternatives | A sparse digital roster may contain real officers but no canonical Captain seat. The source does not define how such a roster records command. Adding a seat would alter the confirmed roster and its station and craft entitlements. |
| Chosen reading | Where an occupied canonical Captain seat exists, retain the actual authorized role swap. Otherwise the facilitator may appoint a real active same-ship officer as acting captain, with a durable server-private command identity exposed only in the authorized GM projection. Keep the locked roster, seat ownership, craft manifest and console entitlements unchanged. A subsequent replacement must choose someone other than the recorded acting captain; with no eligible replacement, recovery remains unavailable. This sparse-roster representation is a product inference, not an asserted printed digital rule. |
| Product effect | Recovery applies the source-range unrest reduction atomically with the appointment and releases the mutiny lock. Public projections must not disclose the private command identity. Authority, candidate eligibility, stale requests, replay and canonical-seat consistency require focused tests. |
| Review state | New under standing autonomous PC05 authorization; subject to optional owner correction/cooldown. Implementation and ordinary gameplay evidence remain required. |

### PC05-A4 — Command replacement on optional small craft and Voyage 33-0

| Field | Record |
|---|---|
| ID and milestone | PC05-A4; gameplay completion, Prompts 136–137. |
| Source passage | Facilitator Guide v1.1, printed p. 17 (physical p. 19), applies the unrest-eight mutiny lock until a new captain is installed and permits a facilitator-selected one-to-three unrest reduction, normally two. The optional vessel sheets give the four base small craft and Voyage 33-0 their own unrest and maintenance. |
| Ambiguity and alternatives | Base small craft have printed Captain replacement roles in the digital catalog; Voyage 33-0 has no player Captain role. The source does not prescribe digital command transfer or an account for its crew captain. Host-operated maintenance cannot by itself stand in for command replacement. |
| Chosen reading | For a player-commanded base craft, transfer its actual Captain replacement role from its current holder to a different real, active player with valid replacement eligibility, using the established re-role and core-seat release boundary. The former holder awaits re-role without regaining historical core authority. For Voyage 33-0, require explicit authenticated facilitator attestation of an in-world crew captain replacement; create no player, seat or role and grant no user authority. These are documented digital product inferences. |
| Product effect | Each craft has a durable mutiny lock that guards fresh operations before spending or randomness. Recovery binds the exact craft, revision and request, installs the replacement or records the Voyage attestation atomically with the source-range reduction, and preserves private identities, canonical seats and host ledgers. Authorized exact receipt replay cannot repeat the transfer or reduction. |
| Review state | New under standing autonomous PC05 authorization; subject to optional owner correction/cooldown. Implementation, independent review and ordinary gameplay proof remain required. |


### PC05-A5 — Preserve the existing jump-distance bands

| Field | Record |
|---|---|
| ID and milestone | PC05-A5; gameplay completion, Prompt 287. |
| Source passage | The routed guide and component material describe short, medium and long jumps. The PC05 source pass did not locate a primary numeric legend defining their graph-distance boundaries. |
| Ambiguity and alternatives | Changing an unverified boundary would change fuel and legality without stronger source evidence. The existing console uses one graph edge for short, two for medium and three or more for long. |
| Chosen reading | Preserve those existing one/two/three-plus distance bands as a bounded compatibility assumption. This is not a claim that the printed rules specify those numbers. Keep the server and displayed cost on the same policy; correct both together if primary evidence or owner feedback establishes another boundary. |
| Product effect | Prompt 287 uses one authoritative classification for ordinary jumps and their fuel readout. Tests cover each boundary and the actual route; source uncertainty remains visible in the checkpoint report. This does not alter the separate Deep Nebula procedure in P551. |
| Review state | New under standing autonomous PC05 authorization; subject to optional owner correction/cooldown. Implementation and ordinary gameplay proof remain required. |

### PC05-A6 — Resolve the optional pursuit-ten emergency before final failure

| Field | Record |
|---|---|
| ID and milestone | PC05-A6; gameplay completion, Prompt 300 and pursuit lifecycle. |
| Source passage | Facilitator Guide v1.1, printed p. 16, Emergency Jump: reaching pursuit ten permits an optional facilitator offer of an emergency jump, once per game per ship, regardless of fuel or drive charge. |
| Ambiguity and alternatives | The paper procedure leaves the timing of the optional offer to the facilitator. Immediate irreversible digital failure prevents that choice; letting a ship move after final failure without resolving the outcome does not provide a useful escape. |
| Chosen reading | At the pursuit-ten transition, persist a server-owned decision window before final failure. Suspend unrelated fresh gameplay. An active facilitator explicitly offers the emergency opportunity or declines it; decline commits the existing pursuit-limit outcome. Offered emergency moves retain all printed costs and once-per-game limits. Existing navigation and pursuit rules determine whether any groups remain at the limit and whether play can resume; add no special pursuit reduction. Provide a deterministic terminal path when no eligible vessel remains. This decision-window representation is a digital product inference. |
| Product effect | The GM decision and each ship operation need exact authority, revision and replay binding, visible waiting/decision controls, and no stranded window. Successful escape must be evaluated before a permanent outcome, rather than preserving failure regardless of movement. |
| Review state | New under standing autonomous PC05 authorization; implementation, independent review and ordinary gameplay proof remain required. Subject to optional owner correction/cooldown. |

### PC06-A12 — Preserve Warrior's material reward and salvage restriction

| Field | Record |
|---|---|
| ID and milestone | PC06-A12; Prompt 243, Warrior Reclamator. |
| Source passage | Base A4 duplex card pack v1.1, Warrior card, physical PDF page 27; SHA-256 checked against the private provenance index and the rendered page read on 2026-09-30. The ability replaces the whole hand's assignment to one salvage opportunity and grants material plus food or water for each discarded card. |
| Ambiguity and alternatives | The printed wording does not specify a digital choice control or whether one food/water choice must cover the whole hand. The previous implementation incorrectly offered material as an alternative and permitted other opportunity types. |
| Chosen reading | Require the admitted Warrior participant and a salvage opportunity. Discard every remaining owned card, granting one material for each plus that card's food or water selection. Per-card choices are the digital representation; a material-only choice is invalid. Preserve the hidden card-to-choice association on the server and participant's private projection. |
| Product effect | The player sees the material component explicitly; server validation and authoritative reward custody retain both components. The same source pass binds Endeavour, Highwall and PDF printed contribution bonuses alongside Starlight and Hummingbird. No source card or extracted private text is stored in Git. |
| Review state | Implementation correction under standing PC06 authorization; local tests pass. Independent review, deployment and ordinary gameplay proof remain required. |

### PC06-A13 — Keep rescued survivor counts exact within printed capacity

| Field | Record |
|---|---|
| ID and milestone | PC06-A13; Prompts 412–413 reward delivery and its existing population/evacuation consumers. |
| Source passage | Athena mission reward specifies numeric survivor amounts. Facilitator Guide v1.1, printed p. 17 (physical PDF p. 19), visually checked against its private indexed SHA-256 on 2026-09-30, caps a ship at its starting survivor population and replaces ration tables by population bands. |
| Ambiguity and alternatives | An exact rescue amount can land between physical population markers. Rounding on delivery loses or invents survivors; rejecting the resulting ledger strands rations, counters and evacuation. The printed procedure does not specify that digital edge. |
| Chosen reading | Preserve the exact integer amount and reject a delivery exceeding the destination's starting capacity without changing custody or balances. Select the existing printed ration band containing the exact count. A subsequent explicit population step moves to the adjacent marker in the requested direction; no rounding occurs at delivery. When evacuation starts between markers, preserve exact arithmetic and offer bounded transfers to adjacent source/destination markers or the remaining allowance. Ordinary transfers starting on both markers retain the existing evacuation marker intersection. |
| Product effect | Reward delivery, destination balance, mineral cargo and its durable receipt share the mission transaction. Minerals remain separately named cargo, never silently converted to ore. Changed malformed-state fixtures now exceed printed capacity instead of using a newly legal exact rescue count; malformed, negative, fractional and overflow rejection remain tested. |
| Review state | Source-backed digital integration choice under standing PC06 authorization. Local recovery, capacity, ration, counter and evacuation checks pass; independent risk review and production proof remain required. |

### PC06-A14 — Confirm physical fleet partitions from current server coordinates

| Field | Record |
|---|---|
| ID and milestone | PC06-A14; the connected minimum for Prompts 151 and 307, extending PC06-A6. |
| Source passage | Facilitator's Guide v1.1, printed p. 16, Split Fleet; the same visually checked primary source as PC06-A6 requires separate pursuit and communication after a split. |
| Ambiguity and alternatives | The printed procedure does not define when a digital app commits a partition while ships resolve individual departures. Automatic partitioning after every first ship jump could split a fleet still performing its agreed common jump. |
| Chosen reading | A live facilitator explicitly confirms separated groups after ordinary movement. The server partitions each existing group by authoritative current core-vessel coordinates, clones its current pursuit score into the resulting parts, and preserves unrelated groups. Players follow their current authoritative vessel or docked host; members without a core host retain the original group. No browser chooses a partition, recipient group, or pursuit score. |
| Product effect | Ordinary short group notes use authenticated send/read calls with server-owned group membership. Joining, reconnecting, and kicking a member preserve the existing partition. The client hides notes after authority or audience changes. Existing independently moving small craft retain their communication group until a governed partition/rejoin; they are not added to the core-vessel navigation map. Taxi transport, scheduling partial fleet arrivals, pursuit merge/rejoin clocks, and broader message workflows remain in their assigned later tranches. |
| Review state | New digital timing assumption under explicit PC06 authorization. Connected local candidate and rendered review evidence exist; independent risk review, deployment, and ordinary gameplay proof remain pending. No outside prompt receives completion credit. |

### PC06-A15 — A separate scout-taxi courier visit for P151

| Field | Record |
|---|---|
| ID and milestone | PC06-A15; the minimum separate communication exception required by P151. Parent scope decision on 2026-10-01 retains the fixed 49 IDs and authorizes necessary taxi prerequisites; broader P343 remains PC07. This narrowly supersedes the taxi deferral in PC06-A6/A14. |
| Source passage | Facilitator Guide v1.1, printed pp. 16–17, Split Fleet and Scout Taxis (physical PDF pp. 18–19); full pages rendered from the privately indexed primary archive on 2026-10-01. A scout shuttle may spend a scouting attempt on a round trip carrying up to two players or instead up to two fuel tokens. Starlight's primary single-sided sheet, physical PDF p. 35, supplies its two-jump range; Hummingbird's primary duplex sheet, physical PDF p. 79, supplies its three-jump range. |
| Ambiguity and alternatives | The physical rule supplies a communication exception but no digital trip timing or rider landing/assignment model. Endeavour's unlimited sensors do not establish an unlimited physical taxi radius. A general cross-group channel or permanent reassignment would broaden this acceptance. |
| Chosen reading | Provide one explicit courier visit by the current Starlight or Hummingbird owner, represented as a completed round trip with one bounded note delivered to the selected core host's current group. The operator returns to the origin; no player, role, seat or group is reassigned and no fuel/cargo is transported. Consume one existing current-cycle scouting attempt without creating a chart-reveal request. Require the craft at its printed anchor, current holder/role/seat authority, legal Coordination airspace, server-derived separate groups and positions, printed range, and fresh cycle/control/navigation revisions. This bounded note representation and immediate round-trip completion are digital product inferences under autonomous PC06 authorization. |
| Product effect | The separate authenticated taxi action atomically delivers only the submitted note and records its attempt/receipt. Ordinary note reads remain restricted to the reader's current group; the courier receives no destination notes or hidden chart facts. Pursuit, ship locations, knowledge and the shared clock remain unchanged. Broader passenger transport/landing, fuel payloads, Endeavour physical range, rejoin/merge consequences and P343's remaining acceptance stay in PC07, with no additional catalog closure credit. |
| Review state | Minimum scope authorized by the parent; implementation, independent authority/privacy review, release gates and ordinary taxi proof remain required. Subject to optional owner correction. |

### PC06-A17 — Docked Voyage accompanies a moving host

| Field | Decision |
|---|---|
| ID and milestone | PC06-A17; bounded repair within unchanged P250/P251, recorded 2026-10-02. |
| Source passage | Voyage 33-0 primary A4 single-sided v1.1 sheet, PDF p. 38; private archive checksum `4e3ce6b500716fe139440d669aeae2e7fb4ab85071c98801f28144305f60f8d3` verified with the routed page and ship summary. The sheet specifies docking for Team maintenance and docked-host fuel for Voyage's own jumps, but does not state what happens when the host departs. |
| Chosen reading | A physically docked Voyage accompanies its host's committed movement until Voyage makes its own independent jump and clears docking. This departure behavior is a digital inference, not a claimed printed sentence. |
| Implementation boundary | Ordinary, emergency, adjudicated and manual authoritative host movement synchronize Voyage's recorded coordinate atomically and advance its movement revision. Preserve maintenance, population, production charge, docking and own-jump cycle state; stale commands and replay cannot move a later detached or re-docked Voyage. |
| Audience boundary | Existing A6/A14 and the implementation contract still prohibit disclosure of another fleet group's location. Canonical Voyage coordinates must remain server-only, with the existing GM workspace receiving a private GM projection. Migration must preserve legitimate movement and replay history while removing legacy public coordinates; this is required for the bounded host repair, not additional PC07 scope or catalog credit. |
| Evidence and limits | A real AEGIS arrival left docked Voyage at the old coordinate after normal reload and blocked its movement UI. Repair requires test-first, native transaction, independent authority/privacy review and ordinary deployed proof. No broader vessel mechanic or extra catalog credit is authorized. |

### PC06-A16 — Voyage population markers, rations and reactor choices

| Field | Record |
|---|---|
| ID and milestone | PC06-A16; source-backed repair within unchanged P250/P251, recorded 2026-10-01. |
| Source passage | Voyage 33-0 primary single-sided v1.1 sheet, PDF p. 38; Facilitator Guide printed p. 17/PDF p. 19; existing PC05 P118/P121 and PC06-A13. Full primary page inspected privately. |
| Chosen reading | Voyage uses its printed 40,000-survivor track and the corresponding population-dependent ration bands. A failed riot result moves that many adjacent downward markers, capped at zero; this die-to-marker conversion is a digital inference consistent with PC06-A13, not literal survivor subtraction. The zero transition adds the existing two unrest and skips charging. Exact reward counts between markers remain protected by A13. |
| Product effect | Fund rations from the current docked host using the vessel's current band. Its one reactor charge selects only Water Reclimator or Hydroponics and remains available after maintenance completion. Its printed Jump Drive has no charge prerequisite: legal Coordination movement retains server host, route, fuel, audience, mutiny, cycle and replay checks. Core vessel/craft charging contracts remain distinct. |
| Review state | Focused red/green and native Firestore production-handler evidence retained; independent review, release and ordinary corrected-path verification required. No additional prompt or catalog credit. |

### PC09-A1 — One minimal VIP Host visit attestation

| Field | Record |
|---|---|
| ID and milestone | PC09-A1; future PC09 only; recorded 2026-09-30. |
| Source passage | Home-printing A4 single-sided pack v1.1, PDF p. 21, VIP Host replacement role, Hosting. The inspected full-page card permits a ship other than Dione to reroll one die in its maintenance cycle when the Host spends Team Time there. |
| Ambiguity and alternatives | The physical card does not specify who enters that visit in a digital console. Alternatives are Host self-declaration, destination captain confirmation, or a minimal GM attestation. Console browsing and shuttle docking do not prove that the player spent Team Time there. |
| Chosen reading | The one active GM records the factual Team Time visit once, bound to Host, destination, cycle and current authority. This is a digital confirmation assumption, not a printed GM requirement. It needs no second GM, destination captain acknowledgement or manual calculation. |
| Product effect | P517 provides this explicit attestation and automatically grants the eligible ship its one-die reroll for the corresponding maintenance cycle; granting and consuming it use durable once-only receipts. Reject Dione, wrong timing/role, stale or duplicate claims and reuse of the benefit. Keep ordinary navigation read-only. This replaces the historical unresolved digital-actor question under standing execution authorization; no implementation or closure is claimed. |
| Review state | New source-backed digital assumption under FUTURE-F01/FUTURE-F03 authorization, subject to optional owner correction at PC09. State it first in the PC09 report. PC06 is unaffected. |

### PC09-A2 — Presidential Visit uses Coordination and its printed cost

| Field | Record |
|---|---|
| ID and milestone | PC09-A2; future PC09 only; recorded 2026-09-30. |
| Source passage | Home-printing A4 single-sided pack v1.1, PDF p. 37, Office of the President, Presidential Visit. The inspected full-page card allows one political capital to reduce one ship's unrest by one during Coordination. The separate address on that card occurs at Team start. |
| Ambiguity and alternatives | P524c's old Team Time wording conflated the visit with the VIP Host ability. Digital implementations might require a route/docking visit, a separate GM confirmation, or the President's authoritative action. The card gives phase, cost and effect without printing a shuttle or docking requirement. |
| Chosen reading | Correct the visit to Coordination. The current President selects an eligible ship and commits the printed action; the server validates authority, phase, political capital and destination, then applies cost and unrest together. Do not invent a docking, console-browsing or second-GM prerequisite. A genuine physical ruling or intervention can use the existing GM path if needed. |
| Product effect | P524c uses one replay-safe transaction and private GM receipt for the cost/effect, with entitled outcome/news projections. It does not borrow P517's Team Time confirmation or P524b's address timing and does not grant arbitrary resource or GM authority. No runtime behavior or completion is claimed. |
| Review state | New source correction and digital action assumption under FUTURE-F01/FUTURE-F03 authorization; subject to optional owner correction at PC09 and reported first. PC06 is unaffected. |

### PC09-A3 — Record failed-jump alternatives before their bound resolution

| Field | Record |
|---|---|
| ID and milestone | PC09-A3; P523c; recorded 2026-10-04. |
| Source passage | Facilitator's Guide v1.1, PDF p. 18, printed p. 16, Jump Failures. The printed emergency jump keeps its once-per-ship/game restriction, spends all fuel, damages the drive and half the remaining consoles rounded up. The failed-jump discussion separately offers no movement/delay, full or half d6 damage, and a normal jump to a facilitator-selected wrong location. |
| Ambiguity and alternatives | The difficulty discussion does not supply a replacement emergency-cost formula. Wrong location does not itself require damage. The half-d6 alternative does not specify rounding for an odd roll; floor or ceiling are plausible digital choices. A free-form severity note that cannot affect resolution would not satisfy the assigned prompt. |
| Chosen reading | Preserve the fixed printed emergency jump. Before resolving a failed jump, bind an explicit facilitator choice to that failure and its revision: no jump/delay; correct destination with full or half d6 damage; normal jump to a valid selected-chart wrong location; or that wrong location combined with an explicitly chosen full/half damage branch. Use rounded-down half-d6 damage, label it in the control and audit it. This rounding is an implementation assumption, not quoted source authority. |
| Product effect | P523c's current-context transaction records the choice before mutation and applies exactly the selected branch. The server owns the random draw, damage, destination validation and immutable receipt. Odd-roll, wrong-location-only, combined-branch, stale/change and retry regressions distinguish the alternatives. No general jump redesign or different emergency price is inferred. |
| Review state | New source-backed assumption under the PC09 dispatch. Exact source was inspected by the crisis worker; implementation and proof are in progress. Independent review, final validation and release remain required. |

### PC09-A4 — Apply the printed exhausted-deck catastrophe in combat

| Field | Record |
|---|---|
| ID and milestone | PC09-A4; P476 and its finalization consumers; recorded 2026-10-04. |
| Source passage | Player's Guide v1.1, printed p. 6 (PDF p. 8), Ships / Consoles / Damage. A required damage draw with no remaining card destroys the ship; engineering craft provide repairs. The passage supplies no separate Capybara exception. |
| Ambiguity and alternatives | The existing implementation treats exhausted Capybara damage as a pending facilitator ruling. Keeping that exception during attack finalization would block the assigned P476 acceptance. Rewriting every noncombat caller would expand the checkpoint. |
| Chosen reading | A combat finalization explicitly applies the printed exhausted-deck destruction to every required fleet draw, including Capybara, within its committed result. Keep the older default ruling path for noncombat callers within this bounded change. The retained noncombat implementation is not presented as a printed exception or awarded new closure credit. |
| Product effect | P476 destruction, cards, casualties, escape implications and audience projections share the finalization transaction. Armour still follows its printed recycling and casualty protection. Regressions distinguish combat catastrophe from the unchanged noncombat ruling path; no card/deck contents enter the member view. |
| Review state | New scope clarification under the PC09 dispatch. Root visually verified the primary damage page and failed-jump page for PC09-A3. Implementation, independent review, full gameplay and release evidence remain pending. |

### PC09-A5 — Keep Approaching Vessel judgment explicit and privately bound

| Field | Record |
|---|---|
| ID and milestone | PC09-A5; P537–P540; recorded 2026-10-04. |
| Source passage | Home Printing A4 SS v1.1 PDF p. 12 supplies the Approaching Vessel card and four response postures. Facilitator's Guide v1.1 PDF p. 12 / printed p. 11 delegates the vessel's truth, trap and response to the facilitator according to the fleet's performance; PDF p. 11 / printed p. 10 supplies difficulty judgment. Exact sources were inspected by the crisis worker; the page number above corrects its earlier handoff. |
| Ambiguity and alternatives | The printed event does not define an automatic posture-to-trap algorithm or a universal pressure adjustment. Inventing one would change the rules. Merely storing a note without delivering the chosen consequence would leave the assigned event incomplete. |
| Chosen reading | Record the facilitator's real/trap judgment, response, timing/deadline, pressure consequence and rationale against the current event before resolving it. Preserve the four printed choices. Approved public instructions reach their entitled audience; hidden truth, pressure reasoning and private receipt stay facilitator-only. A real vessel follows the existing Voyage admission path when that is the recorded ruling. |
| Product effect | P537–P540 use current-event authority, immutable choice/receipt binding and once-only application. No client-invented global pressure or secret data is added to the member session. Retry, stale judgment and audience tests distinguish this explicit policy from automatic invented rules. |
| Review state | Source-backed bounded assumption under the PC09 dispatch; native and authenticated proof, independent review and release remain required. |

### PC09-A6 — Configure election policy before ballots and keep offices separate from seats

| Field | Record |
|---|---|
| ID and milestone | PC09-A6; P524b–P524d and P528/P529; recorded 2026-10-04. |
| Source passage | Home Printing A4 SS v1.1 PDF p. 12 supplies Presidential Election; PDF p. 37 supplies President Powers. The crisis worker inspected the exact pages. The table must settle electorate, voting procedure, timing, campaigning and supply use. Printed offices do not supply a Vice President console or automatic succession rule. |
| Ambiguity and alternatives | The catalog requires configurable voting, tally and lawful successor authority, while existing core roles contain President and no Vice President seat. Replacing a core seat or inventing Vice President powers would expand scope. An election that changes a label without transferring the bounded President authority would be incomplete. |
| Chosen reading | Fix a facilitator-authored policy before opening ballots. Resolve eligible active voters, optional one-ship/population weighting and tally on the server; keep voter identifiers and ballots private and expose opaque candidate labels. Follow the configured tie rule, retaining explicit facilitator resolution where selected. Campaign/supply policy records do not themselves spend unpriced resources. Publish elected offices in a session-scoped projection separate from core seat assignments. The elected President can use existing bounded President powers; the previous office holder loses that office authority. No Vice President powers or automatic succession are inferred. |
| Product effect | P524b–P524d and P528/P529 connect secret once-only ballots, server tally, current elected authority and formal next-Team announcement. Office assignment grants neither GM/private access nor generic resource writes. Press publication remains optional and distinct from mandatory formal announcements. |
| Review state | Source-backed bounded assumption under the PC09 dispatch; authority/ballot privacy, native and authenticated proof, independent review and release remain required. |

**Owner resolution, October 4, 2026:** the owner approved the parent's explicit
proposal to take the runner-up from the **VP ballot** when one UID uniquely wins
both offices. Preserve the President winner and select the next eligible
candidate from the VP tally. Existing configured tie handling still controls a
tie among eligible VP candidates; no ordering is guessed. If no other eligible
candidate exists, require an explicit in-game decision by the current GM before
the election can finish. Do not invent an automatic replacement. An explicit
recorded decision to leave VP vacant must explain that outcome in-game and must
not silently change the configured procedure or confer new office powers.
This is an owner-directed election policy, not a claimed printed rule. The
parent forwarded approval from user message
`Sentinel_003dede4c2448191b4ae98ee1b5255aa` ("yes to election fix") in response to
the VP-ballot/no-other-candidate proposal
`Sentinel_7584eace61c48191b3dd1c944e39e15c`. Implementation, regression, current
authenticated proof and the existing independent review remain required. The
broader future diegetic-rules PC11 does not enlarge this repair.

### PC09-A7 — Choose one Fighter Ace action per attack

| Field | Record |
|---|---|
| ID and milestone | PC09-A7; P520 and finalization consumers; recorded 2026-10-04. |
| Source passage | Home Printing A4 single-sided pack v1.1, PDF p. 19, PDF Fighter Ace replacement card. Root checked the extracted passage and full-page image. It grants one fighter with the commander's permission and one choice among its Long, Medium and Short options. The optional extra Short damage can hit the same or a different enemy. |
| Ambiguity and alternatives | A per-range action allowance would multiply the printed single choice. The layout groups the later-range alternatives without supplying an additional action budget. Treating only the visible member result as damage would leave the authoritative roster and finalization inconsistent. |
| Chosen reading | Commit one selected Ace action per attack, bound to its current range and actual fighter authority. Preserve all printed options, including repeated or distinct extra Short targets. Server rolls and resulting damage, target shifts, fighter loss and pilot death or escape follow the chosen option. The digital action commits before that range's ordinary roll lock; revision checks decide a race, and late actions cannot rewrite locked dice or assignments. This ordering is an implementation assumption, not a printed additional rule. |
| Product effect | The private singular attack-bound receipt participates before its selected range in ordered combat finalization without editing an immutable range receipt. The current Wing Commander explicitly permits an AEGIS Alpha/Bravo fighter, or the current PDF Colonel permits a Refinery fighter, with the source and fighter slot bound to the named Ace and attack. Launching a wing alone does not authorize the pilot. Reserve that fighter from ordinary same-range use; persist actual source losses and the actual Ace actor's death or escape once. Replay returns the original action; a new request cannot grant another action in the same attack. Native and authenticated tests must distinguish real roster damage from presentation-only results. |
| Review state | Literal source reading within assigned PC09 scope; independent review and normal authenticated proof remain required. |

### PC09-A8 — Preserve the printed Wolf Fortress attack strength

| Field | Record |
|---|---|
| ID and milestone | PC09-A8; P492 and existing P323 arrival pressure; recorded 2026-10-04. |
| Source passage | Facilitator's Guide v1.1, PDF p. 17 / printed p. 15, Active Wolf Fortress M. Root checked the primary passage; the threat worker visually checked the page. M requires at least two Battlestations plus 25 other damage capacity. L retains one Battlestation plus 20, as does the separate Station entry contract. |
| Ambiguity and alternatives | P492's earlier minimum of one Battlestation plus 20 was weaker than the source and released P323 pressure schedule. Reducing M would change existing gameplay. The stronger printed composition also meets that weaker minimum. |
| Chosen reading | Preserve two plus 25 for M and correct the catalog acceptance to state its exact requirement. Do not change L or Station strength or award new closure credit. |
| Product effect | Generated and facilitator-authored M attacks reject insufficient strength. A separate test-only correction flags the earlier new fixture, followed by a product-only implementation commit. Existing pressure, later-attack and group-local authority remain consistent. |
| Review state | Directly blocking source/catalog reconciliation within the frozen 49 IDs; proof, independent review and release remain required. |

### PC07-A1 — Preserve the server clock behind a cycle briefing

| Field | Decision |
|---|---|
| ID and checkpoint | PC07-A1, P103a and airspace recovery. |
| Source | Player Guide printed p. 5/PDF p. 7 supplies Team/Coordination timing; the complete primary page was visually inspected. P103a explicitly supplies the interstitial hold and one clear action. |
| Chosen reading | Every newly committed, non-skipped cycle briefing captures its current Team window with a server-owned interstitial pause. The server accepts a clear of the exact cycle/pause identity, for every console, from any one currently connected session member. Consoles show the clear control only on a facilitator device: the current GM claim, a GM member whose device lost its local claim, or a device signed in to GM access that is not seated or cast at a core station. Every other held console says the facilitator clears the briefing and offers facilitator GM access sign-in, because the hold covers Settings and GM join (#666). An explicit skipped briefing keeps the existing schedule. The single-player demo's Cycle 1 start is not held either: a lone player has no facilitator device to clear from, so its transmission releases itself (#516). A replay of an already cleared transmission is presentation and never refreezes the clock. |
| Alternatives and limits | Requiring only a GM to clear on the server would add an unnecessary operator step and strand a facilitator whose device lost its claim or GM access. Showing the control to every participant would hand a facilitator decision to the players' consoles; the facilitator-only control is a presentation choice over the any-member server rule (#666). Per-browser clock holds would violate the shared session clock. These clear authority and identity choices are digital product assumptions, not printed rules. Emergency and empty-session holds keep their distinct end conditions. |
| Effect | Current member authority, exact transition, receipt/replay and atomic session/event ownership prevent a stale clear, retry, reconnect or competing device from resuming twice or changing a newer deadline. Every timing field remains server-owned. |

### PC07-A2 — Targeting when the printed small roster removes Dione

| Field | Decision |
|---|---|
| ID and checkpoint | PC07-A2, P428/P431/P432; owner integration decision, 2026-10-02. |
| Source | Facilitator Guide v1.1 printed p. 5/PDF p. 7 removes Dione below twelve players; the full primary page was visually inspected. The base targeting table gives six vessels without a reduced-roster adaptation. |
| Ambiguity and alternatives | The recovered preflight rejected every otherwise valid eight-to-eleven-player attack. Leaving that denial blocks supported gameplay; rerolling an unavailable printed result or compressing the active ordered ring both need a digital rule. |
| Chosen reading | For a valid reduced roster only, filter Dione from the canonical ordered ring and draw uniformly from those five active targets. Target shifts wrap within that configured ring. This is a deliberate digital assumption, not a printed five-sided die instruction. |
| Limits and proof | Six-target base and seven-target expansion behavior remains unchanged. Other missing required core vessels or malformed configurations remain denied. Red tests, actual native handler proof and independent authority review must cover the reduced roster; no foreign or inactive target may leak into member projections. |

### PC07-A3 — Preserve pursuit conservatively when groups rejoin

| Field | Decision |
|---|---|
| ID and checkpoint | PC07-A3, P346–350; recorded 2026-10-03 under PC07 authorization. |
| Source | Facilitator Guide v1.1 printed p. 16, Split Fleet, requires group-local pursuit and communication but does not specify the pursuit score after groups rejoin. |
| Chosen reading | When current server positions permit rejoining, retain the highest input pursuit score. The lowest numeric fleet identifier survives, with membership merged atomically and input/result scores recorded in the private GM audit. |
| Alternatives and limits | Averaging, choosing the lowest score, or asking the GM each time would add a rule or operator step. This conservative digital tie-breaker cannot grant a pursuit reduction just by regrouping. Existing individual chart knowledge and historical identities remain intact. |
| Effect | Exact retries produce no second membership rewrite, message or pursuit result. [The split-fleet note](PC07_SPLIT_SHARING_ASSUMPTIONS.md) explains the connected route audience and knowledge boundaries. |

### PC07-A4 — A taxi pilot remains at its launch ship

| Field | Decision |
|---|---|
| ID and checkpoint | PC07-A4, P343–345; recorded 2026-10-03 under PC07 authorization. |
| Source | Facilitator Guide v1.1 printed p. 17/PDF p. 19 permits the scout-taxi round trip carrying up to two players or one or two fuel, within the craft's printed range and scouting allowance. It supplies no replacement-pilot procedure. |
| Chosen reading | The current shuttle owner remains at the launch ship and cannot select themself as a passenger. Other currently connected players physically at that launch ship may travel within the printed limit. The server commits payload, destination and group membership together. |
| Alternatives and limits | Moving the pilot would invent a control handoff and could strand the round trip. The taxi carries passengers or fuel, never both, and does not expose destination-group chart facts or notes to the pilot. |

### PC07-A5 — Use current charged readiness for the Gorgoneion projector

| Field | Decision |
|---|---|
| ID and checkpoint | PC07-A5, P437; owner integration decision, recorded 2026-10-03 under PC07 authorization. |
| Source | Base A4 duplex v1.1 pack, PDF p. 23, Gorgoneion Captain sheet. The complete primary page was visually inspected privately. The Captain chooses one ship before targeting; its Force Field reduces that ship's final damage by two. |
| Chosen reading | The current admitted Captain makes the genuine use/pass and eligible local ship choice before targeting begins. The recovered server-owned current-cycle projector charge supplies readiness; current physical host/group, positive population and mutiny gates still apply, and any recognized explicit damage/destruction denial wins. |
| Ambiguity and limits | The recovered small-ship state has no separate damage deck or projector-damage model. Adding one would expand PC07. This readiness foundation is an explicit digital assumption, not a claim that the printed projector ignores damage. No later damage mechanic receives closure credit. |
| Effect and proof | A GM draft checkbox cannot fabricate this Captain choice. A configured disconnected Captain remains pending; an unavailable source action is recorded as unavailable. Current host/group privacy, stale offers, genuine choices, exact retries and the final two-point reduction require native composed proof and independent review. |

### PC07-A6 — Retain successful hits beyond legal target capacity

| Field | Decision |
|---|---|
| ID and checkpoint | PC07-A6, P438–440/P444; recorded 2026-10-03 under PC07 authorization. Future P447/P448/P455 consume this bounded engine rule within their own printed target limits. |
| Source | Player's Guide v1.1 printed pp. 12–13 and the source-specific attack sheets govern range ordering and each action's legal target limits; the attack worker visually checked the primary pages. [The attack-engine source note](PC07_ATTACK_ENGINE_ASSUMPTIONS.md) records the routed mechanics. |
| Ambiguity and alternatives | The printed distinct-target constraint does not define a digital assignment when successful hits exceed the remaining distinct live legal contacts. Reusing a target, inventing a contact or rerolling would alter the committed source result. |
| Chosen reading | For each action whose printed rules limit hits to distinct targets, retain every committed die and success, accept no more assignments than its printed limit and current live legal contacts permit, and record every remainder as unused. With no legal contacts, retain the result without fabricating assignment or damage. |
| Limits and proof | This is a digital excess-hit policy, not a new printed rule. It does not impose a shared limit across independent actions or change another action's printed target semantics. Private audit retains full generated and unused counts; entitled player controls explain unused hits. Exact retry samples no new dice and repeats no damage. Native proof, the current controls and independent review remain required. |

### PC08-A1 — Explicit Union craft starting hosts

| Field | Decision |
|---|---|
| ID and checkpoint | PC08-A1, P423/P644; root integration decision, October 3, 2026. |
| Source | Base A4 double-sided v1.1 pack, physical PDF pp. 68 and 70, Union Engineer briefings, and p. 83, Wobbly/Ally sheets. The full craft sheet was visually inspected privately. The sheets name Union ownership and abilities but supply no initial host. The existing role roster pairs Quellon/Refinery and Shepherd/Icebreaker and the existing craft policy requires facilitator-controlled initialization. |
| Chosen reading | After confirming an enabled Union replacement station, a current authenticated facilitator explicitly chooses one active host from its existing pair. No arbitrary default is inferred. Ordinary game start derives the printed Union role holder as owner and current controller. |
| Alternatives and limits | Picking a host automatically would invent an initial placement; admin seeding would fail the normal gameplay proof. The paired-host restriction is the existing digital roster contract, not a printed host list on the craft card. This setup path does not add unrestricted travel, a new crew operator or a post-start GM override. |
| Effect and proof | One transaction binds the live GM instance, setup revision and exact request, validates the private manifest, and commits only initial docking/history and manifest. Exact replay cannot duplicate visits or control. Malformed, disabled, stale, foreign-host and locked-setup requests fail closed. Native tests and the complete authenticated eight-player scenario must establish the ordinary start and recovery path. |

### PC08-A2 — Current-range target shifts and immutable earlier damage

| Field | Decision |
|---|---|
| ID and checkpoint | PC08-A2, range actions and P469–470; root seam decision, October 3, 2026. |
| Source | Player Guide v1.1 printed pp. 12–13 describes simultaneous damage rolls followed by target assignment and current-range destroyed-ship effects. Alpha/Bravo and PDF component sheets give the target-number choice at Medium Range (A4 single-sided p. 36 and double-sided p. 81). The precise digital ordering against the combined damage batch is not spelled out. |
| Chosen reading | Collect genuine source choices, preserve the ordered pre-range target snapshot, and replay that range's committed shifts before attributing its destruction effects. A Medium shift therefore changes Medium and later target consequences, while the Long receipt retains its own damage target. |
| Alternatives and limits | Applying shifts after all current damage would defer a Medium choice to Short; using the final target map for all ranges would rewrite Long. Neither preserves this immediate-effect reading. Snapshot validation, ordered shift receipts and next-range/final-roster comparison must reject fabricated or inconsistent carry-forward. |

### PC08-A3 — Launch decisions before automatic range progression

| Field | Decision |
|---|---|
| ID and checkpoint | PC08-A3, independent fleet fighter launch and connected range actions; root integration decision, October 3, 2026. |
| Source | The AEGIS Alpha/Bravo and PDF component sheets define independent launch and combat abilities (A4 single-sided p. 36 and double-sided p. 81). They do not prescribe an asynchronous digital choice window. The connected attack already makes targeting the launch boundary. |
| Chosen reading | Hold targeting for every eligible source with an entitled assigned holder until its durable launch-or-pass choice is committed. A genuinely unassigned, removed, replaced, dead or invalid holder, or an ineligible source, receives a server-recorded unavailable outcome. Independent wings do not consume each other's choice. |
| Alternatives and limits | Advancing immediately would make a launch depend on racing the server trigger. An arbitrary delay would be unreliable. An entitled assigned holder who disconnects or navigates elsewhere remains pending; heartbeat expiry is not a pass. Fresh connected console authority is still required to commit. This digital timing policy does not add a printed range action, consume a bay charge on pass, or give clients control over dice or advancement. Authenticated proof must exercise pending/reconnect choice and exact retry. |

### PC08-A4 — Short Range priority within a simultaneous batch

| Field | Decision |
|---|---|
| ID and checkpoint | PC08-A4, P443 and connected Short Range actions; root source reconciliation, October 3, 2026. |
| Source | Player Guide v1.1 printed pp. 12–13 (physical PDF pp. 14–15) rolls damage simultaneously, then assigns targets; its Wolf Fighter Wing card requires Short Range damage to reach Wings first. |
| Chosen reading | Validate the combined committed assignments: every live Wolf Fighter Wing must receive lethal assigned damage before any non-Wing receives a hit. If that coverage is unavailable, all assigned hits stay on Wings. A source choosing a fixed contact before rolling selects live Wings while any remain, so an immutable choice cannot deadlock the later batch. Post-lock EO assignments may select other live Short-legal contacts once coverage is satisfied; Battlestations remain immune. |
| Alternatives and limits | The earlier Wings-only contact filter discarded a second distinct hit even when the sole remaining Wing was already covered. This correction preserves the printed priority without that extra restriction. Fixed one-target damage is not split, and each action retains its distinct-target limit, committed rolls and unused-hit policy. The whole-batch check is the digital expression of simultaneous resolution, not a new printed action. |

### PC08-A5 — Boa targets a currently eligible live Wolf ship

| Field | Decision |
|---|---|
| ID and checkpoint | PC08-A5, P459; bounded target-validity reading recorded in the range worker's source notes. |
| Source | Capybara A4 duplex v1.1 expansion, printed p. 4, Boa Wolf Attack ability; the routed Capybara reference flags already-destroyed target validity as ambiguity AMB-06. Exact private provenance and routing remain in the source library. |
| Chosen reading | At each range, the Recycler may choose one currently alive, range-legal Wolf contact and spend one Scrap for one damage. If there is no legal contact, record a pass and retain Scrap. |
| Alternatives and limits | Selecting a previously destroyed ship would spend a resource without a defined new effect. This bounded reading does not settle other AMB-06 cases, waive Short Range Wing priority or Battlestation immunity, add a second use, or draw damage again on retry. The connected transaction and normal authenticated proof remain required. |


### PC08-A6 — Consume surviving Wings in a later facilitator-selected attack

| Field | Decision |
|---|---|
| ID and checkpoint | PC08-A6, P469–P470; acknowledged by the owner during connected implementation. |
| Source | Facilitator Guide v1.1 printed p. 10 (physical PDF p. 12) makes the frequency and size of one or two additional attacks a facilitator difficulty choice; the Wolf Fighter Wing card returns an undestroyed Wing in the next attack. Private source provenance remains in the routed library. |
| Chosen reading | After complete prior resolution, the current live facilitator may select a new due window through an authenticated audited command. Surviving Wings occupy mandatory Fighter Wing slots within the selected composition's printed capacity, with a durable prior-instance-to-new-slot mapping. An undersized preparation fails. The next declaration consumes that exact carryover once and excludes destroyed Wings. |
| Alternatives and limits | A saved return list without a declaration consumer cannot satisfy P470. There is no automatic frequency schedule, extra capacity above the printed composition, mutation of a prior final receipt, or reopening of an unresolved attack. The Battlestation's separate immediate-repeat consequence remains outside this minimal return consumer. |

### PC08-A7 — Explicit Medium Range wing pass

| Field | Decision |
|---|---|
| ID and checkpoint | PC08-A7, P396/P398/P450–P451/P457; a bounded digital extension selected by the owner. |
| Source | Alpha/Bravo A4 single-sided v1.1 printed p. 36 says fighters can act at both ranges, with an either/or Medium attack or target shift. Its explicit up-to wording appears at Short Range. The PDF Escort Wing sheet supplies its corresponding independent choice. |
| Chosen reading | Give the entitled wing holder an explicit whole-wing Medium pass when declining its available actions. Preserve one attack-or-shift per committed fighter. Record the pass against the current attack and revision before advancing. |
| Alternatives and limits | The Medium whole-wing pass is a recorded digital choice where the sequence is silent; it is not attributed to explicit printed pass wording. It draws no dice, causes no losses, and cannot bypass another source's pending action. Source-owned validation and authenticated proof remain required. |

### PC08-A8 — Durable optional Maliades range pass

| Field | Decision |
|---|---|
| ID and checkpoint | PC08-A8, P397/P453; bounded choice under the owner's full PC08 execution authorization. |
| Source | The named Maliades component supplies an optional Medium attack/target adjustment and up to two Short attacks, with their printed self-risk and three-damage destruction. Its incomplete digital sequencing does not specify a persisted pass marker. Source routing remains in the private library and PC08_RANGE_ASSUMPTIONS. |
| Chosen reading | The current Engineer and Maliades holder may explicitly decline all actions at either range. Persist that zero-action choice for the current attack and revision; it participates in the same locked range batch as the other sources. |
| Alternatives and limits | A pass consumes no dice, causes no self-damage, and cannot bypass another source's pending choice. A disconnected or away assigned owner stays pending; only a genuinely unavailable holder receives an audited automatic zero-action result. The explicit durable marker is a digital extension, not quoted printed pass text. |

### PC10.1-A1 — Scientist science-device construction quotes

| Field | Decision |
|---|---|
| ID and checkpoint | PC10.1-A1, S1/215b Scientist device construction; recorded 2026-10-17 under the existing PC10.1 authorization. |
| Source | *R.S.S. “Endeavour” Research Lab (Shepherd Scientist)*, Base v1.1 A4 single-sided component sheet, PDF p. 2, Science Devices panel. It distinguishes each device's Built state and construction price: ECM progresses through 18/13/9/7/5 materials; the Detector's first two construction positions are unavailable, followed by 18/12/10. |
| Ambiguity and alternatives | The routed derivative `REFERENCE_ONLY_SHIPS.md` gives a conflicting Detector construction sequence and omits its printed unavailable span. The existing generic research `currentMaterialCost` is separately labeled as a field-upgrade cost in the Scientist workspace. |
| Chosen reading | The printed component governs device construction in S1. Quote and atomically debit the left-most available printed construction price; leave existing research-track progression and its separate field-upgrade prices unchanged. |
| Effect and limits | This affects the private build quote, the enabled/disabled build control, Shepherd material debit, durable Built state, and exact purchase replay. Existing completed-track requirements for ECM activation and Detector tests remain in force. This does not change research progression or general field-upgrade pricing. |
| Review state | Applied under the settled print-over-derivative source precedence. The parent confirmed this bounded S1 correction; no new product rule was introduced. |


### PC10.1-A1 resolution — retain the final ECM purchase quote

The owner expressly resolved the unbuilt/completed-track ambiguity on
2026-10-17: an unbuilt ECM remains purchasable for **five materials** after
all five research marks. This supplements, rather than rewrites, PC10.1-A1's
printed price-lane interpretation. Existing completed-track use requirements,
authority and receipt replay remain. See [owner feedback](PRODUCT_MILESTONE_FEEDBACK.md#pc101-completed-research-ecm-and-bounded-browser-privacy-repair--2026-10-17).

### PC10-C1 — Macaw dismantling, including its Capybara host, with distinct-player consent

| Field | Record |
|---|---|
| ID and checkpoint | PC10-C1; PC10.2 ticket C1 (issue #82), Prompt 576. Owner decision, 2026-11-05. |
| Source passage | Capybara Expansion v1.1: the Macaw shuttle rule in the A4 card pack, with the Capybara A3 ship sheet for the target consoles. Paraphrase: instead of repairing, Macaw may damage a console with the permission of at least one player on that ship and gain one Scrap; when fuelled it may act on a second ship. The routed private source was checked for this decision; no source wording is reproduced here. |
| Ambiguity and alternatives | The print source names no exception for the Capybara host, and it does not define digital consent. Readings: (a) block the host target; (b) allow it, with the holder able to approve it; (c) allow it with consent from a different Capybara player. The ledger that receives the Scrap, and whether dismantling shares the repair allowance, are also not spelled out digitally. |
| Chosen reading | Reading (c). The host is a valid target. Consent must come from a different active player currently assigned to the target ship (PC06-A7). The Macaw holder can never approve, decline or revoke their own request. Each approval is bound to the exact target and craft-control revisions and applies once. The Scrap goes to main's existing Macaw Scrap ledger, the Capybara inventory (`shipResources.capybara.scrap`, as in P575 repairs). Because the rule says "instead of repairing", a dismantled console uses Macaw's per-cycle repair allowance: two consoles per ship, a second ship only when fuelled, during the live Coordination window. |
| Product effect | The Macaw holder can request one-Scrap dismantling on its docked ship, including the Capybara. Another player on that ship approves or declines. Only the holder can apply a live approval: one console is damaged and Capybara Scrap rises by one, exactly once. If the holder is the only active Capybara player, host dismantling is impossible by design. Covered by the domain, callable, rules, service, panel and route tests for C1. |
| Review state | **Accepted: owner decision, 2026-11-05.** The product owner approved this ruling. Noted for later: the C3 Wolf-attack pickups credit Macaw cargo (`shuttleCargo.macaw`), while this entry and P575 credit the Capybara inventory. |

### PC10.2-P2.2 — P.D.F. Colonel news relay with an explicit Press hand-off

| Field | Decision |
|---|---|
| ID and checkpoint | PC10.2-P2.2, P233b PDF news relay (#207, parent P2 #81). Owner decision, approved 2026-11-05. |
| Source | The P.D.F. Colonel role summary in the authorized private library says only that the Colonel relays messages and news outside attacks (the public role brief carries the same intent). It does not define audiences or publication. The Press-publication contract in [PC07_PC10_ALIGNMENT](PC07_PC10_ALIGNMENT.md) says a Press hand-off is not automatic publication. |
| Chosen reading | Only the current P.D.F. Colonel may relay, and only to their own current fleet group; the server checks the role and group and denies a relay during an active Wolf attack. A separate, default-off "Also hand to the Press" choice forwards only that message text to the Press intake, and the Press still decides whether and how to publish it. The choice is hidden, and refused by the server, while the Press is not enabled. |
| Audiences | The current fleet group receives the message as a group note. The Press receives only the handed-off text, with no sender or group details. The facilitator receives a private record of the relay and the hand-off choice. |
| Alternatives and limits | No relay to other fleet groups, no automatic publication, and no relay during an attack. The relay reuses the existing fleet-group note store; the global fleet-group panel stays visible on the Colonel route. |

### PC10.2-C2 — Boa reclamation halves odd difficulty rounding up (owner decision)

| Field | Record |
|---|---|
| ID and checkpoint | PC10.2-C2, ticket C2 (issue #83, Prompt 579) Boa reclamation choice and result; recorded 2026-11-05 under the PC10.2 execution activation. |
| Source | Capybara expansion v1.1, Boa shuttle component sheet, Reclamation (away mission). Paraphrase: before mission cards are dealt, choose one opportunity; its difficulty is halved and its reward becomes one Scrap, with no critical bonus. |
| Ambiguity and alternatives | The sheet does not say how to halve an odd difficulty (for example 17). Alternatives are rounding down (8), rounding up (9), or comparing against the exact half-point (8.5). With integer card totals, the exact half-point and rounding up give the same outcome; rounding down makes one more total succeed. The October 8 half-loss house rule rounds *losses* down and was expressly not applied to this difficulty. |
| Chosen reading | Owner decision, 2026-11-05: a halved odd difficulty **rounds up** (17 → 9). The server stores and displays the integer and records `rounding: 'up'` on the private mission-start receipt. The printed critical threshold is unchanged; a critical result still pays only the one Scrap. |
| Effect and limits | Affects only the one task chosen with Boa reclamation before the deal: its success comparison, its reward (one Scrap to Boa cargo instead of the printed reward, effects and Bulk Haulage), and the Boa choice panel's displayed difficulty. A single helper (`halvedBoaReclamationDifficulty`) owns the rounding. No other mission arithmetic changes. A choice never blocks the location's mission (coordinator ruling, 2026-11-05): if, at the deal, Boa control changed, the Recycler is not active, or the Recycler is not on the mission with the Boa, the choice lapses, the mission is dealt without halving or Scrap replacement, and the GM receipt and the Recycler's Boa view record the lapse and its reason. |
| Review state | **Accepted — owner decision, 2026-11-05** (the product owner approved the PC10.2 coordinator's proposal that Boa's halved difficulty rounds up). |

### PC10.3-Q3.2 — Secret K difficulty stays hidden from players after resolution (provisional)

| Field | Record |
|---|---|
| ID and checkpoint | PC10.3-Q3.2, refinement Q3.2 (issue #270, parent Q3 #109, Prompt 629); recorded 2026-11-10. |
| Source | Base game v1.1, away-mission card K (Abandoned Wolf Supply Outpost) and its reward row, through the authorized private library. Paraphrase: the player-facing card shows the difficulty as unknown; the facilitator secretly rolls a d6 (X); success needs 5X and a critical needs 5X + 10; success pays 2X food, water and fuel and X materials, and triggers a Wolf attack unless critical. No source wording is reproduced here. |
| Ambiguity and alternatives | The source does not say whether the facilitator tells players X, the difficulty or the critical threshold after the cards resolve. Readings: (a) reveal the numeric difficulty and threshold after resolution; (b) keep them hidden and let only the outcome, total and delivered rewards reach players. |
| Chosen reading | Reading (b), fail closed. Member projections (participant replies, exact replays and hand pointers) carry `difficulty: null` and `criticalThreshold: null` for K. The server record keeps 5X for resolution and rewards. Other sites keep their printed thresholds. |
| Effect and limits | The printed reward still reaches the fleet, so a success or critical reveals X through the reward amounts; a failure does not. That follows from the reward rule and is not redacted. The outcome and total also bound X, as at the table. Since PC10.5/6 the facilitator reads the committed X and both thresholds through `readAwayMissionSecretRoll` (current GM of that session with a live facilitator instance only) from a "Show secret roll" control on the GM away-mission workspace; players, participants and other sessions' GMs are refused, and that read rewrites any pre-0.5.77 member pointer still holding the thresholds to the redacted projection. |
| Review state | **Provisional; awaiting owner confirmation.** |

### ENG-478-A1 — Keep every action's current admission while the declaration table records disagreements (provisional)

| Field | Record |
|---|---|
| ID and checkpoint | ENG-478-A1, engineering candidate #478 (parent specs #469 actor module and #470 action policy); recorded 2026-11-22. |
| Source | Facilitator's Guide v1.1, destroyed ships, through the authorized private library. Paraphrase: when a ship is destroyed its players take to the escape pods, flee, keep their shuttles and may scavenge the wreck's resources. The guide gives no list of which other actions a fleeing player may still take. No source wording is reproduced here. |
| Ambiguity and alternatives | The inventory in `functions/src/actionAdmission.ts` shows actions of the same kind admitting different callers: some craft, Wolf-combat and Commander actions refuse an escaping player and their neighbours do not; some refuse a pending replacement and their neighbours do not; a few GM paths check the GM role without a live GM instance. Readings: (a) settle each pair now from the source and change admissions; (b) keep every action's current admission, record each disagreement on its row, and settle them one decision at a time. |
| Chosen reading | Reading (b). The source names only shuttles and scavenging, and it does not say whether a player who has fled still operates a shuttle from its console. Several craft actions (Ally, Repair Drones, shuttle arrival, Maliades) refuse a pending or fled escape state. That tension with the guide is recorded for an owner decision rather than changed here, because widening or narrowing admission is a player-facing change. No admission changes in #478; each row's `openQuestion` names the disagreement. A later change needs its own rules reading here, a failing test committed first and a player changelog note. The one presence-clock difference is resolved without a player effect: Maliades no longer accepts a plain date as presence, because the stored value is always a Firestore timestamp and no test fixture relied on it. |
| Effect and limits | No player-visible change and no version bump. The split-out craft actions now take their uid and active-player answers from `functions/src/actor.ts` with their existing messages. The main callables file keeps its own checks until the migration tickets. |
| Review state | **Provisional; awaiting owner confirmation.** |

### ENG-474-A1 — Boa reclamation needs exactly one docking, as the callable does

| Field | Record |
|---|---|
| ID and checkpoint | ENG-474-A1, engineering candidate #474 (shared vessel abilities, parent spec from the 2026-11-14 architecture review); recorded 2026-11-23 for review finding SP-c1. |
| Source | Player's Guide v1.1, printed p. 9, general shuttle rules, and the S.A.N.S. "Capybara" expansion v1.1 Boa shuttle sheet, Reclamation, through the authorized private library. Paraphrase: a shuttle is docked at the one ship its holder is standing at, and every shuttle is docked somewhere during the Team Phase; Boa reclamation is chosen before the mission is dealt. No source wording is reproduced here. |
| Ambiguity and alternatives | #474 asks for one station predicate shared by the Boa panel and its action module, and by default adopts the action module's reading: the first docking row the docking helper finds. The panel and the server callable instead required exactly one Boa docking row. The source does not address a session that records two docking rows for one shuttle. Readings: (a) take the first row, as the helper does; (b) require exactly one row and refuse otherwise. |
| Chosen reading | Reading (b). The source puts a shuttle at exactly one ship, so two rows are a malformed state rather than a second valid station. Taking the first row would let the panel offer a choice for a host the callable then refuses, which is the disagreement #474 exists to remove. The shared predicate (`src/lib/boaReclamationStation.ts`) mirrors the callable's exactly-one rule, and the agreement test covers docked once, docked twice and undocked. |
| Effect and limits | No player-visible change: the panel already required one docking and the callable never accepted two, so no changelog note. A Boa recorded at two ships shows the station-unavailable copy until the facilitator corrects the docking. |
| Review state | **Provisional; awaiting owner confirmation.** |

### PC10.7-B2FIX5-A1 — Pursuit through the Level 5 Planet follows the app's per-jump model (owner decision needed)

| Field | Record |
|---|---|
| ID and checkpoint | PC10.7-B2FIX5-A1, PC10.7 + PC10.8 batch, lane `b2fix5` (verification finding R4 on lane `b2fix4` finding 4); recorded 2026-12-01. |
| Source | Player's Guide v1.1, Pursuit Track, and the exploration rules for site G (the Level 5 Planet), through the `den-of-wolves-new-eden` rules skill. Paraphrase: the pursuit score is recalculated after every jump from the turn count and the fleet's distance from 0000; the jump to the Level 5 Planet does not reduce the track. No source wording is reproduced here. |
| Ambiguity and alternatives | The app changes a group's score by the distance each jump gains or loses, and a jump into G withholds its reduction (`adjustPursuitForMovement`). A full recalculation after every jump gives different totals once G is involved. Worked example with depths 4454 = 3, G 6964 = 4, 0853 = 5: 4454 → G → 4454 nets 0 under recalculation, the app gives +1; 4454 → G → 0853 nets −2 under recalculation, the app gives −1. Readings: (a) keep the per-jump model, where G's withheld reduction is never paid back; (b) recalculate from the current distance after every jump and treat only the jump into G as not reducing. |
| Chosen reading | Reading (a), unchanged: the app's behaviour since b2fix4. It never lowers pursuit below what recalculation gives, so it is the fail-closed reading. This is a known difference from the printed recalculation, not the rule itself; `docs/pc10-7-8/b2fix4.md` finding 4 calls the +1 "the cost of the G jump the rule describes", which this entry corrects. |
| Effect and limits | A fleet that visits G and then leaves can end 1 higher than a full recalculation gives. Changing to reading (b) changes shared pursuit state and every cycle rise, split and ECM that reads it, so it needs its own failing test, a player changelog note and the owner's decision. |
| Review state | **Open owner policy question; provisional.** |

### PC10.7-B2FIX5-A2 — Pursuit stays clamped at 0 (owner decision needed)

| Field | Record |
|---|---|
| ID and checkpoint | PC10.7-B2FIX5-A2, PC10.7 + PC10.8 batch; recorded by lane `b2fix4` as B2FIX4-A2 and moved here as an owner call by lane `b2fix5` (verification finding R4), 2026-12-01. |
| Source | Player's Guide v1.1, Pursuit Track, through the rules skill. Paraphrase: the score is a calculation from the turn count and the fleet's distance from 0000; the rules say nothing about values below the track's start. No source wording is reproduced here. |
| Ambiguity and alternatives | When a group is far enough ahead, the calculation gives a value below 0. Readings: (a) store the score clamped at 0, so a later retreat rises from 0; (b) store the unclamped value, so a fleet far ahead keeps a hidden buffer that absorbs a retreat. |
| Chosen reading | Reading (a), unchanged: fail-closed, and the app has always clamped. Storing an unclamped value would change cycle rises, ECM, splits and Wolf attack sizing, which all read the stored score. |
| Effect and limits | A retreat from a group whose formula value is below 0 raises pursuit from 0 rather than from the negative value. Changing it needs a failing test, a changelog note and the owner's decision. |
| Review state | **Open owner policy question; provisional.** |

### PC10.7-628 — The Admiral operates the AEGIS Battle Sheet when no Executive Officer is seated (owner decision)

| Field | Record |
|---|---|
| ID and checkpoint | Candidate #628, found by lane `base` in the PC10.7 + PC10.8 batch; built for release 0.5.90 by lane `battlesheet`. Owner decision, 2026-12-01. |
| Source | Facilitator's Guide v1.1 (Game Roles, Game Setup), the AEGIS Admiral, Executive Officer and Wing Commander briefings and the AEGIS Battle Sheet, through the authorized private library and the `den-of-wolves-new-eden` skill. Paraphrase: the Battle Sheet is the Executive Officer's and is taken to the battle table during Wolf attacks. The app's printed casting presets (`functions/src/roleConfiguration.ts`, `src/data/rolePresets.ts`) seat an Executive Officer at 11, 13, 15, 17 and 18 players. No source names who operates the sheet without one. No source wording is reproduced here. |
| Ambiguity and alternatives | At 8–10, 12, 14 and 16 players, or whenever the Executive Officer seat is vacant, the sheet had no operator. Options put to the owner: (1) the Admiral; (2) the Wing Commander; (3) any AEGIS crew member, first come; (4) keep the fail-closed reading (no Executive Officer, no AEGIS weapons, Command and Control, enriched warheads or boarding reroll). |
| Chosen reading | Owner decision, 2026-12-01: option 1. While an Executive Officer is seated, only the Executive Officer operates the Battle Sheet; while none is seated, the seated Admiral takes every Battle Sheet choice the Executive Officer takes (enriched warheads, Command and Control redirect or pass, the range weapons and their targets, the AEGIS boarding reroll) through the same server authority, aboard AEGIS with the Admiral console open. Fail closed on "seated": the seat counts as filled while its seat record is claimed or held, or while any unkicked player record with no pending or applied replacement role is bound to it, including a disconnected Executive Officer, one away from the console and one off AEGIS. A dead Executive Officer awaiting a new role, or one already given a replacement role, has an open seat and no longer holds it. Likewise a replacement role ends an Admiral's ownership of the sheet (lane `bsfix`, risk review R1). |
| Seat changes mid-attack | The rules do not cover a seat filling or emptying during an attack (a facilitator call). Fail closed: the operator is read again inside every Battle Sheet read and commit. A committed choice stands and records the role that made it (`actorRoleId` `executive-officer` or `admiral`). An uncommitted choice belongs to whoever operates the sheet at commit; the former operator is refused, even on an exact retry. Locked range dice are bound to the player who locked them: if the operator changes before their targets are assigned, the former operator is refused by the console check and the new operator by the lock's owner check, so the range holds rather than handing already-rolled hits to someone else. There is no in-app recovery for that hold yet: the facilitator's attack progress recovery (`advanceWolfAttackToLongRange`) only moves targeting to Long Range, so the attack stays held. Follow-up: candidate #635. |
| Effect and limits | Player-facing: at 8–10, 12, 14 and 16 players the fleet now has the AEGIS weapon choices in every Wolf attack, and the attack waits for the Admiral's choices as it waits for an Executive Officer's. The Admiral's console shows the Battle Sheet only while a Wolf attack is declared and the server names the Admiral as its operator (published in the member attack audience, lane `bsfix`, risk review R3); the facilitator's attack summary names the operator. The Executive Officer's shuttle Pallas and its boarding reroll are not part of the Battle Sheet and are unchanged. |
| Review state | **Accepted: owner decision, 2026-12-01.** |

### 613-A-parity — Each ship's Deep Nebula die is rolled in the open; only the scouting bonus stays hidden

| Field | Record |
|---|---|
| ID and checkpoint | 613-A-parity; candidate #613 (debrief dice), table-parity repair on `integration/batch-b-20261203`, from the [table parity](AESTHETICS.md#table-parity) rule and audit finding B1. |
| Source | Away Mission booklet v1.1, O — Deep Nebula, with the Facilitator's Guide New Eden candidates context, through the authorized private library and the `den-of-wolves-new-eden` skill. Paraphrase: each ship makes a long jump and rolls one die, adding one per scouting mission performed there and (Home printing) one per ship already lost there; a high enough total reaches New Eden, otherwise the ship is lost. The facilitator note withholds only the accrued scouting bonus from players in advance, because a Wolf agent may lie about having scanned. No source wording is reproduced here. |
| Ambiguity and alternatives | The source has each ship roll, and keeps only the bonus secret, but does not say who in the room watches another ship's roll. Readings: (1) the face is the rolling ship's alone; (2) the face is open to the fleet that jumps together, as rolls at a shared table are; (3) faces stay facilitator-only (the earlier console behaviour, which hid more than the table does). |
| Chosen reading | Reading 2. Ships jump into the Nebula one after another, and each loss changes the next ship's roll, so the fleet that jumps together watches every roll. Every member of a fleet group reads each of its ships' committed face with the outcome and fuel, live (the Nebula workspace and the jumping crew's own result) and in that group's debrief. A different fleet group in a split fleet reads none of it, as before: communication between parts is restricted. The scouting bonus, its count, who scouted, the earlier-loss count and the total stay server-only for the facilitator, and the console never states them as numbers. A face with its outcome lets players bound the bonus after the fact; the table allows the same inference from watching earlier rolls. |
| Product effect | `attemptNebulaJump` replies carry `face`; `getNebulaJumpWorkspace` results carry `face` for each committed ship of the reader's group; the settled-fleet debrief records the die entry for members. The Nebula panel says what each roll did against the printed mark and explains Nebula preparation (what it is, what it costs, why it matters); the scout report and the debrief explain it too. A debrief frozen before this change keeps its GM-only face entries. Tests: `functions/src/nebulaJumpCallable.test.ts` ("Each ship rolls its Deep Nebula die in the open"), `src/components/NebulaJumpPanel.test.tsx`, `src/components/EndgameDialog.debrief.test.tsx`. |
| Review state | New. Owner call still open (audit B1): whether the closed debrief reveals the bonus breakdown; the rules are silent and it stays hidden. |

### 645-R2-S2 — An ended role reads no part's ship positions, jump transitions or New Eden candidates (provisional)

| Field | Record |
|---|---|
| ID and checkpoint | 645-R2-S2; candidate #645, item "start-projection re-check R2-S2", for the 0.5.96 integration on `ticket/645-ended-role-visibility`; recorded 2026-12-04. |
| Source | Player's Guide v1.1 (re-roling after a death or a mutiny), the Facilitator's Guide v1.1 replacement roles, endgame and candidate tracking, the Wolf Commander replacement brief, and the Away Mission booklet's New Eden candidates, through the authorized private library and the `den-of-wolves-new-eden` skill. Paraphrase: a dead or deposed player swaps roles or is given a replacement role; the Wolf Commander commands the armada, may address the fleet briefly, may talk to players but must leave a conversation when asked, and chooses ships to target; the facilitator tracks which candidates the fleet has found and whether it has a plan by turn 6; scouting results are shown privately to the scout and the fleet shares them by talking. No source wording is reproduced here. |
| Ambiguity and alternatives | No source says what a player whose role has ended (awaiting a re-role, or now the Wolf Commander) still sees of the part they served: where its ships are, their last jumps, and the candidates it found. Nor does any source say the Wolf Commander is kept from them. Readings: (a) an ended role keeps the part's view, as a player at the table remembers what they learned; (b) fail closed: an ended role reads none of it until a new role places them in a part. |
| Chosen reading | Reading (b), fail closed. One predicate (`functions/src/endedRole.ts`, mirrored by `playerHasEndedRole` in `firestore.rules`) names an ended role: `replacementStatus` is set, or the replacement role has no vessel in the replacement catalog (today the Wolf Commander), or the replacement role is unknown. A member with no role at all, the Press holder and a joint engineer have not ended a role; a roleless member of a whole fleet keeps the group's data (#654). For an ended role: the fleet plot returns no ship, shuttle transit, docking or fighter wing, and the console stops sampling it and says plainly that the role no longer serves a ship, on the stations page and on the console DRADIS, which marks no fallback ship at its centre (review N8 and F4); the rules refuse the part's shuttle departures; the member session header carries no ship's jump transition, shuttle docking or shuttle visit, nor any of the part's craft in flight (holder, owner or cargo), and neither its change cursor, which also ignores the part's candidate work, nor that header moves on a launch (review N6); the candidate and Deep Nebula workspaces refuse them; their own discovery projection omits the part's candidates and the rules refuse a projection that names any; the stations page shows no candidate discoveries and no cycle-6 plan prompt; and a known-system share is sent only as the ship their own projection names, so a kept berth sends nothing. They keep the group id, the part's vessel ids, the pursuit and its receipt, and the mission craft. |
| Effect and limits | A player re-roled into a ship role gets their new part's view at the re-role. A dead player or a Wolf Commander loses on screen what they may remember from the table (owner note below). Sessions in play at deploy keep a stored candidate list until the next publication; the rules refuse it meanwhile, so that player's projection is unreadable until a reload republishes it; a jump does not restore it (review N1). |
| Owner note | A re-roled player may lose knowledge they had at the table. If the owner rules that an ended role keeps the part's positions or candidates, this entry changes to reading (a) with a failing test first. Provisional, pending the owner (review S5): the Wolf Commander and a member awaiting a re-role still see the part's resources and damage, read as open at the table, and its group notes are unchanged; this ticket does not change them. |
| Review state | **Provisional; awaiting owner confirmation.** Independent risk review round 1: changes required; round 2 repairs on the same branch. |

### 645-SP-O2 — A taxi passenger or craft captain sees the navigation of the ship they are aboard (provisional)

| Field | Record |
|---|---|
| ID and checkpoint | 645-SP-O2; candidate #645, item "start-projection review SP-O2", for the 0.5.96 integration on `ticket/645-plot-views`; recorded 2026-12-04. |
| Source | The Facilitator's Guide v1.1 split-fleet and scout-taxi adjudications, the shuttle sheets' general rules and the facilitation setup (which roles hold a star map), through the authorized private library and the `den-of-wolves-new-eden` skill. Paraphrase: during a split, the two parts cannot speak to each other; by using one of its scouting attempts, a scout shuttle can carry at most two people across, letting them confer with that part or bringing them back to safety; whoever holds a shuttle has it docked at the ship where that holder is; every team's table keeps that ship's sheet, and only certain roles are given a star map. No source wording is reproduced here. |
| Ambiguity and alternatives | The sources settle that a ferried player, and a craft's holder, stand with the ship they are aboard and may talk to that part. They do not say whether a visitor reads the host ship's position, jump log and scanned systems, nor what they still know of their own ship in the other part. Readings: (a) the visitor sees what the host's crew can tell them, the host ship's navigation; (b) the visitor sees no ship's navigation until they return; (c) the visitor keeps their own ship's navigation. |
| Chosen reading | Reading (a), within limits. The server already names the ship a member is aboard (their berth) in their own discovery projection while their role serves a ship (645-R2-S2 and SP-O1), and the client now shows it: a taxi passenger's console Navigation page shows the host ship's chart and ship log and says why, and a craft captain's client holds the host's navigation and part context. The client shows the named ship only when it is the role's own ship, or a ship of the projection's own part when the projection is for the member's own part. Fail closed where the sources are silent: nothing of the member's own ship in the other part (reading c is refused, as communication between parts is restricted); an ended role sees no ship's navigation (645-R2-S2); no jump control, emergency destination, scanned-system share or other operation of the host ship is offered to the visitor, whose console stays their own role's. The stations page offers "Share a scanned system" only when the projection names the role's own ship (review F1). The console DRADIS stays the console ship's: when the part the member reads does not hold that ship, it says it has no local fix and that the ship is not in their part of the fleet, rather than centring the host (review F2). Centring the host would put a host-ship instrument on the member's own console, which the sources do not settle, so it fails closed. |
| Effect and limits | The console's telemetry names the ship the visitor is aboard (0.5.97, `ticket/645-aboard-ship`): an "Aboard" reading, that ship's coordinates in place of the console ship's unknown 0000, the console ship's fuel and damage marked unavailable, and a line saying why. The resource stores and census panels lower on the console still read the console ship's printed defaults (a follow-up). When the parts rejoin and the merged part holds the visitor's role ship, `confirmFleetPartition` moves their berth back to it (review F3), so the projection names their own ship again; a berth whose role ship is not in the merged part is kept, so the scout-taxi exception stands. A berth is also kept when the role ship has left play: a destroyed ship stays in its part's vessels, so a passenger whose ship was destroyed while they were away stays on the host that carried them until the escape re-role re-berths them (review S1, CB-O2). A member whose role has ended, or whose role has no ship (the Wolf Commander), keeps the taxi berth too. Server limit kept until the owner rules on SP-O2: `shareKnownSystemDetails` still accepts a taxi passenger's direct share and records it as from the host ship (their berth), as `functions/src/scoutTaxiCommunicationCallable.test.ts` pins ("still sends a taxi passenger's share as the host ship they are berthed on", f61494033). Only the client stops offering it; a server refusal is a callable change with its own review. A craft captain's console has no Navigation page, so the craft captain sees the change through the part context and controls that need it (for example the Gorgoneion Missile Array's part check). Tests: `src/lib/sessionReconciliation.test.ts` ("the berth the server names", including a member awaiting a re-role), `src/components/ShipNavigationWorkspace.test.tsx` (including the post-rejoin berth), `src/components/FleetGroupWorkspace.test.tsx` (no share for a passenger or craft captain), `src/components/ShipPlotLocalAuthority.test.tsx` (no local fix outside the part), `scripts/prompt-645-plot-views-render.mjs` (real app shell with a served part plot, Chromium and WebKit). |
| Review state | **Provisional; awaiting owner confirmation.** The independent risk review of 1114ef281 asked for F1 and F2 above, which are done. |

### 645-AS-O4 — A console with no ship under it marks no ship on its DRADIS (provisional)

| Field | Record |
|---|---|
| ID and checkpoint | 645-AS-O4; candidate #645, item "plot-views re-check O4", for the 0.5.97 integration on `ticket/645-aboard-ship`; recorded 2026-12-04. |
| Source | The shuttle summary's general rules and the roles-and-loyalties summary (Joint Engineering Union), through [private source routing](#private-source-routing). Paraphrase: a docked shuttle travels with the ship where the player holding it stands; a Union Engineer serves two assigned ships and moves freely between them during team time. The DRADIS is the app's own instrument, so no source says where it centres. No run of seven or more source words is reproduced here (checked with the release's private-source overlap check). |
| Ambiguity and alternatives | A shuttle console whose craft has no docking (in flight, or not docked in the reader's part), the Press shuttle the same way, and the union console stand on no single ship. Readings: (a) centre a default ship (the AEGIS, or the Dione for the Press), as before; (b) centre one of the Union Engineer's two ships; (c) mark no ship and say why. |
| Chosen reading | Reading (c), fail closed. Reading (a) names a ship the player may not be on; reading (b) needs the app to know which of the two ships the engineer stands at, which it does not record. The console DRADIS marks no ship at its centre, draws no contacts, offers no attack or GM effect controls, and says why: compactly "No local fix. This shuttle is not docked." or "No local fix. This console has no ship.", and expanded with the craft's name or the union console named. A docked craft's console still stands on its host ship. Screens that are not consoles keep the AEGIS-centred plot behind them. A member held for placement who types the Press route sees the closed Press card and no console DRADIS. |
| Effect and limits | `src/lib/consoleDradisViewer.ts` picks the DRADIS ship; `ShipPlot` takes no viewer and a reason. With no ship it also draws no automatic unknown contact during the ambient windows (review M1). The owner extended the rule on 2026-12-05 (review R4, lane `ticket/645-passenger-console-truth`): no unknown contact, automatic or facilitator-triggered, crosses a console DRADIS unless it shows the reader's own ship's live position. So an ended role's DRADIS ("No positions…"), a console whose ship is in another part of the fleet ("…is not in your part of the fleet") and a console still without its local fix draw none. A screen that is not a console keeps its plot behind it as before. Tests: `src/App.test.tsx` ("a console DRADIS with no ship under it", the held Press route), `src/components/ShipPlotAmbientContact.test.tsx` (R4), `scripts/prompt-645-aboard-ship-render.mjs` and `scripts/prompt-645-passenger-console-truth-render.mjs` (real app shell, Chromium and WebKit). |
| Review state | **Provisional; awaiting owner confirmation.** The R4 extension is the owner's decision. If the owner wants the union console centred on one of its ships, the app needs a record of where the engineer stands, which is new state. |

### 645-CP-A1 — A shuttle repair and a Fighter Ace permission stay inside the actor's own part (provisional)

| Field | Record |
|---|---|
| ID and checkpoint | 645-CP-A1; candidate #645, item "(from #647) Philia and Macaw console repair, and the Fighter Ace permission, check the actor's part directly", release 0.5.97 lane `ticket/645-craft-part-check`, 2026-12-04. |
| Source | The authorized private library, through [private source routing](#private-source-routing): the facilitation summary's split-fleet and scout-taxi adjudications, the shuttle sheets for the Philia and the Macaw, and the Wolf attack summary's P.D.F. Fighter Ace. Paraphrase: while the fleet is split, players may not communicate between the parts, and a scout shuttle may spend a scouting attempt to ferry up to two players (or two fuel) between them as one round trip; the Philia and the Macaw repair consoles on the ship they are docked with; the Fighter Ace flies one AEGIS or Refinery 124 fighter with its commander's permission. No source wording is reproduced here. |
| Ambiguity and alternatives | No source says whether a shuttle's holder may repair through a shuttle docked with a ship in the other part, or whether a commander may authorize an Ace who stands in the other part. Readings: (a) allow them, since the shuttle and the fighter belong to the actor's ship; (b) fail closed: each needs the actor, the console's ship, and the shuttle's host or the Ace in one part. |
| Chosen reading | Reading (b). A repair is the holder flying and working the shuttle, and a permission is spoken to the Ace; both cross the split otherwise. The shared rule (`requireFleetPartAdmitted`, anchored on the actor) now checks the shuttle's docked host and the one current Fighter Ace directly, as well as the console's ship (#647). The scout taxi stays the only crossing: it is a round trip whose pilot and shuttle stay at the launch ship ([PC07-A4](#pc07-a4--a-taxi-pilot-remains-at-its-launch-ship)), so no shuttle or console ever counts as aboard the taxi or in a passenger's part; a passenger carried back aboard their console's ship, or an Ace carried aboard Refinery 124 in the commander's part, may act again. |
| Effect and limits | Refusals, in the crew's words: "Your shuttle is docked with another part of the fleet. Its repairs wait until the fleet rejoins." and, for the Fighter Ace permission, the two own-part refusals that [645-AV-A1](#645-av-a1--every-shuttle-command-and-both-fighter-ace-views-follow-the-actors-part-provisional) now records (the 0.5.97 risk review, M1, replaced this lane's single "Ace in another part" refusal, whose taxi advice could not be followed when Refinery 124 itself was in the other part). An unsplit fleet reads no more state and behaves as before. In this lane (2026-12-04) the Fighter Ace permission view and combat were unchanged; 645-AV-A1 has since changed both. Tests: `functions/src/philiaRepairCallable.test.ts` and `functions/src/macawRepairCallable.test.ts` ("checks the holder's own part of a split fleet"), `functions/src/wolfAttackRangeCallable.test.ts` ("Fighter Ace permission … split fleet (#645)"). |
| Review state | **Provisional: chosen by the implementer, pending independent risk review and the owner.** |

### 645-AV-A1 — Every shuttle command and both Fighter Ace views follow the actor's part (provisional)

| Field | Record |
|---|---|
| ID and checkpoint | 645-AV-A1; candidate #645, items "(craft-part-check review S2)" and "(craft-part-check review N5)", release 0.5.97 lane `ticket/645-ace-view-part-check`, 2026-12-05. |
| Source | The same private sources as [645-CP-A1](#645-cp-a1--a-shuttle-repair-and-a-fighter-ace-permission-stay-inside-the-actors-own-part-provisional), and the #648 audience rule already in the app: while the fleet is split, only the attacked part fights, and reads, a Wolf attack. No new source question arises and no source wording is reproduced here. |
| Ambiguity and alternatives | 645-CP-A1 settled the Philia and Macaw repairs and the Fighter Ace permission. Five sibling shuttle commands (cargo transfer, host recharge, Blacksmith repair, Chacau repair, Endeavour upgrade) already refused a shuttle docked across the split, through the holder's group record, as a conflict in "fleet group" words. The two Fighter Ace views read the attack without asking whose part it is. Readings: (a) leave them; (b) route every one through the shared part rule, and give the views the #648 audience. |
| Chosen reading | Reading (b). The shared rule (`requireFleetPartAdmitted`, anchored on the actor) checks each command's docked host, and the Endeavour's target ships, against the actor's part. Cargo, recharge and Blacksmith need no console aboard a particular ship, so a holder a scout taxi carries to the shuttle's part may use it there, as before; Chacau and Endeavour stay bound to their Refinery 124 and Shepherd consoles (#647), so their work waits for the rejoin. The permission view checks the officer's console ship as the grant does, and refuses an officer whose ship the attack spares, as the defenders' own views do (#648). The Ace's combat view gives an Ace aboard a spared Refinery 124 the waiting view with no attack, so it reveals nothing of the other part's attack. The permission's waiting reason, and the grant's refusal, are decided from the officer's own part only (0.5.97 risk review M1): Refinery 124 in the other part, or no current Fighter Ace aboard Refinery 124 in this part. Neither says where an Ace is, and neither changes as the other part's players come, go or disconnect, since members may not see the other part's players. A scout taxi cannot carry an Ace to a Refinery 124 that is not in the officer's part, so the copy names the requirement (Refinery 124 in this part) rather than a taxi; it promises no wait, since a lost Refinery 124 never returns. |
| Effect and limits | Refusals, in the crew's words: "Your shuttle is docked with another part of the fleet. Use it there once a scout taxi carries you across, or once the fleet rejoins." (cargo, recharge, Blacksmith), the 645-CP-A1 repair refusal (Chacau), "Your shuttle is docked with another part of the fleet. Its upgrades wait until the fleet rejoins." (Endeavour), and the shared target refusal for an Endeavour target in the other part. The permission panel says "Refinery 124 is with another part of the fleet. Fighter Ace permission needs Refinery 124 in your part of the fleet." or "No Fighter Ace is ready aboard Refinery 124. Fighter Ace permission needs a connected Fighter Ace aboard Refinery 124.", and the grant refuses with "Refinery 124 is with another part of the fleet. Fighter Ace permission needs Refinery 124 in your part of the fleet." or "No Fighter Ace is aboard Refinery 124 in your part of the fleet. Fighter Ace permission needs a Fighter Ace aboard Refinery 124.". Each line states what permission needs rather than promising a wait (re-check R-S1), so it stays true if Refinery 124 is lost, when no rejoin or scout taxi can bring a Fighter Ace back. Players see the client's fixed guidance for each refusal, not these server words. No command that could commit before now commits; an unsplit fleet reads no more state. |
| Review state | **Provisional: chosen by the implementer, pending independent risk review and the owner.** |

### 645-WC-A1 — The Wolf Cult card names the other Wolf agent by name and role, as at delivery (provisional)

| Field | Record |
|---|---|
| ID and checkpoint | 645-WC-A1; candidate #645, item "raw-values follow-up, server", release 0.5.98 lane `ticket/645-wolf-cult-agent-name`, 2026-12-05. |
| Source | The roles-and-loyalties summary in the authorized private library, through [private source routing](#private-source-routing) and the `den-of-wolves-new-eden` skill. Paraphrase: the Wolf Cult leader's card carries intelligence, filled in by a facilitator, that includes which player is the other Wolf agent and a recognition word; the Wolf agent's own card says they know of no other operative. No source wording is reproduced here. |
| Ambiguity and alternatives | The sources say the leader learns who the agent is, not how the person is named, nor whether the card changes later. The card showed the agent's account id. Readings: (a) the client resolves the id from data the leader already reads; (b) the server records the agent's name and role on the leader's private card at delivery; (c) as (b), and the server also rewrites the card whenever the agent is renamed or re-roled. |
| Chosen reading | Reading (b). A member reads only connected players in their own part of the fleet, so (a) cannot name an agent who is disconnected or in the other part, and widening that read would leak the roster across a split. Under (b) the server writes the agent's trimmed display name (1 to 40 characters, else null) and current role (replacement role first, then assigned role, else null) onto the leader's own card only. The facilitator's projection, the callable's reply, the agent's own card and every other reader stay as they were. Like a filled-in paper card, the names are those at delivery; a facilitator who re-sends the intel after a rename or re-role records the new ones. A card that names neither (a card delivered before this change, or malformed data) says to ask a facilitator to send the intel again, and never shows the id. Review round 2 (S1) takes part of reading (c): a mutiny captain swap or small-craft Captain transfer that moves the named agent's role rewrites the card's role in the same transaction, read with the mutiny's other reads before any write, at the same revision; a card naming someone else is untouched. A rename, a re-role through Facilitator replacement roles (`assignReplacementRole`), and the two deaths that leave the agent awaiting a re-role (a fighter ace combat, `commitPdfFighterAceCombat`, and a Wolf boarding, `reconcileWolfAttackBoardingSteps`) still leave the card as delivered, and are a follow-up; a delivery is refused while the agent awaits a re-role, so the facilitator re-sends once the replacement role is given. The facilitator's delivery form shows the delivered facts and starts from them; a newer delivery from another facilitator device replaces the fields the form filled and keeps what the facilitator typed (S3, R2-S1). Its agent line names the agent as named now, from the roster, since the facilitator's record holds no name (R2-N4). |
| Effect and limits | Fields `agentDisplayName` and `agentRoleId` on `sessions/{id}/wolfCultIntelligence/{holderUid}`; no rules change (the card was already readable by its holder alone). The card reads "Other Wolf agent // Name (Role)". Tests: `functions/src/wolfCultIntelligenceCallable.test.ts`, `functions/src/mutinyCallable.test.ts` (the card follows the agent's role after a mutiny), `src/routes/GmConsole.test.tsx` (the delivery form), `src/lib/firestore.test.ts`, `src/components/PrivateLoyaltyPanel.test.tsx`, `tests/rules/firestore.rules.test.ts` ("readable by the Cult holder alone"), `scripts/prompt-645-wolf-cult-agent-render.mjs` and `scripts/prompt-645-gm-wolf-cult-form-render.mjs` (real app shell, Chromium and WebKit). |
| Review state | **Provisional: chosen by the implementer; independent risk review approved with notes (round 2 addressed S1 to S4, round 3 R2-S1 and R2-N1 to R2-N4); pending the owner.** |

### 671-A1 — A Press claimed after the start gets the generic brief and no loyalty (provisional)

| Field | Record |
|---|---|
| ID and checkpoint | 671-A1; candidate #671, review items S2 and N1, release 0.5.96 lane `late-press`, 2026-12-04. |
| Source | The authorized private library, through [private source routing](#private-source-routing): the roles-and-loyalties summary (replacement roles), the facilitation summary (extra ships and roles) and the core rules. Paraphrase: the printed game has no Press role, so no source covers a late Press claim. For players re-roled or introduced mid-game, the facilitation guidance asks that they get to use their new role and pursue its goal; it says nothing about dealing a loyalty to a latecomer. The Press is the app's optional extension ([intentional deviations](INTENTIONAL_DEVIATION_GUARDS.md)). No source wording is reproduced here. |
| Ambiguity and alternatives | Three choices the sources leave open: (1) whether a late claimant is dealt the generic Press Officer brief; (2) whether a late claimant is dealt a loyalty; (3) whether turning the Press off withdraws the brief. |
| Chosen reading | (1) Yes: the claim deals the same generic brief the start deals, once, in the claim's transaction. This matches the latecomer guidance that a new role comes with what is needed to play it. (2) No: a player keeps whatever loyalty they already hold; dealing one mid-game would change the Wolf balance the start set. (3) Today's behaviour stays: turning the Press off releases the holder and deletes Press-only loyalty, and keeps the brief, which the rules let only the server-recorded holder read. |
| Effect and limits | A late Press holder sees the brief link. A Press holder who released the Press (losing Press-only loyalty) and re-claims it gets their brief back, but no loyalty. Changing any of the three needs the owner's decision, a failing test and a changelog note. Known gap for the owner's ruling (pre-existing, found in review): when a player takes over the Press from a holder whose connection lapsed, the lapsed holder's Press state is cleared without removing `press-officer` from the Wolf assignment, while the new holder is dealt no loyalty. If the lapsed holder's Press role was a Wolf role, the Wolf assignment and the new holder's loyalty then disagree. The owner's 671-A1 decision should say which record wins. Tests: `functions/src/sessionLifecycleCallable.test.ts` ("a Press claimed after the start", including a lapsed-holder takeover and a Capybara game), `src/lib/sessionListener.test.ts` ("Press holder listener authority"), `src/App.test.tsx` ("re-claims the Press"). |
| Review state | **Provisional: defaults from the dispatch, pending the owner.** |

### 596-A1 — A Wolf range reads the Battle Sheet operator as targeting does

| Field | Record |
|---|---|
| ID and checkpoint | 596-A1; candidate #596 (consolidated scope, from the #530 stale-runner lane, PC07 N9), release 0.5.96 lane `range-wait`, 2026-12-04. |
| Source | The authorized private library, through [private source routing](#private-source-routing): the Wolf attack summary (the AEGIS Battle Sheet is the Executive Officer's and is taken to the battle table; the range steps and their weapons) and the facilitation summary (the facilitator runs the attack, and overruns should come from the players' own dawdling). Paraphrase: no source says what happens when the player holding the Battle Sheet walks away from the battle table, or who acts for them. No source wording is reproduced here. |
| Ambiguity and alternatives | Targeting already treats a Battle Sheet operator who released the console as absent (Command and Control is recorded unavailable), but each range waited for any entitled operator, console or not, so the facilitator summary said "No Admiral at the current AEGIS command post" while the range waited for that Admiral indefinitely. Readings: (1) the range reads the operator as targeting does, console-aware; (2) the range keeps waiting and the facilitator gets a new control to go on without the operator; (3) both. |
| Chosen reading | Reading 1, with the facilitator told what to do in the one case that still waits. An entitled operator (seated, aboard AEGIS, no replacement role, not removed or escaping) holds a range only while their console is the operator console. Release role is the player's own step away from the Battle Sheet, so the range goes on without the AEGIS weapons, recorded unavailable with the existing absence reason, and every player reads that the operator left the AEGIS console before choosing them. A dropped connection, a reload or a hidden tab keeps the console, so a player who only switches tabs never loses the range: the range waits, and the GM console says who it waits for, why, and that a player who has left the game is recorded removed and given a replacement role in Facilitator replacement roles (an Admiral seated aboard AEGIS then takes the sheet; with none, the range goes on without the AEGIS weapons). No new facilitator control or callable. |
| Effect and limits | Applies to the AEGIS Battle Sheet's range weapons only. Every other range source keeps [PC08-A3](#pc08-a3--launch-decisions-before-automatic-range-progression) and [PC08-A8](#pc08-a8--durable-optional-maliades-range-pass): its holder is waited for while away or offline. Dice already locked keep the 635-A2 rule: the seated operator who locked them still holds them while away. Two Battle Sheet waits still read ownership without the console, so a seated operator who released it is still waited for: the enriched-warhead choice at targeting, and the AEGIS boarding reroll, which the reviewed R2 boarding rule keeps (`functions/src/wolfBoardingCallable.test.ts`, "R2 retains assigned EO reroll entitlement"). Aligning them with this reading is an open decision for the coordinator and owner; until then the facilitator calls the operator back to the console for them. Tests: `functions/src/wolfAttackRangeCallable.test.ts` ("goes on without the AEGIS weapons once the … releases the console", "keeps a range waiting for an offline …"), `src/routes/GmConsole.test.tsx` ("#596 says a range waits for the offline …"). Native: `scripts/test-pc07-unavailable-eo-press-http.mjs`, with the Admiral releasing the console after targeting, no removal, and returning to the console to pass the AEGIS boarding reroll. |
| Review state | **Provisional: chosen by the implementer from the dispatch's options, pending independent risk review and the owner.** |

### 596-A2 — A range does not wait on an operator whose seat the server released

| Field | Record |
|---|---|
| ID and checkpoint | 596-A2; candidate #596, release 0.5.96 lane `range-wait`, 2026-12-04, from the coordinator's decision on the lane's rendered findings. Amends [596-A1](#596-a1--a-wolf-range-reads-the-battle-sheet-operator-as-targeting-does). |
| Source | The same private library sections as 596-A1, through [private source routing](#private-source-routing). Paraphrase: the sources say nothing about a player whose device stops answering. No source wording is reproduced here. |
| Ambiguity and alternatives | Under 596-A1 a range waited for an offline operator who kept the console, and the GM section named a replacement-role remedy. Once the presence sweep finds an expired 45 s lease it opens that player's seat, and every remedy is then refused (`assignReplacementRole`: the station pointer is stale; `releaseRole` and Kick need a connected player), so the attack stalled until the player came back. Readings: (1) the range treats an operator whose seat the server opened as absent and goes on, as after a release; (2) the replacement callable accepts a player whose seat the sweep opened, and the range goes on after the facilitator's step. |
| Chosen reading | Reading 1. It matches the app's meaning of "live" (the 45 s lease, as #672 uses it), needs no facilitator step, and changes no authority path. Reading 2 would widen a facilitator callable (shared authority) to rescue a state the server already settled. An entitled Battle Sheet operator who is not an active member while the server holds their seat open (the sweep opens a seat only once its holder's lease lapsed) no longer holds the range: it goes on without the AEGIS weapons, and every player, the operator on return included, reads "the Admiral/Executive Officer lost their fleet link before choosing them". A drop inside the lease, or before the sweep, keeps the seat and the choice. The GM section offers no remedy: it says the range waits while the server holds the seat and goes on by itself once the seat is released. The AEGIS weapons line now also shows in each member's Wolf attack status and in the facilitator's "AEGIS weapons at each range" (table parity: AEGIS's own crew and the facilitator read why their weapons did not fire, not only other ships' DRADIS). |
| Effect and limits | Range weapons only. Dice already locked keep 635-A2, and the "Range held" section (#635) still names the replacement remedy, which the server refuses for a lease-expired lock holder: left for the coordinator. A missing seat record names no one (legacy and fixture data keep waiting). The warhead choice and the boarding reroll keep 596-A1's limits. Tests: `functions/src/wolfAttackRangeCallable.test.ts` ("goes on without the AEGIS weapons once the server opened the seat …", "keeps a range waiting for an offline … whose seat the server still holds", "names an Admiral whose seat the server opened …"), `src/routes/GmConsole.test.tsx` ("#596 says a range waits for the offline …", "#596 shows the facilitator why the AEGIS weapons did not fire"), `src/components/WolfAttackStatusPanel.test.tsx` ("AEGIS weapons unavailable at a range"). Rendered: `scripts/prompt-596-range-wait-render.mjs`. |
| Review state | **Decided by the coordinator (reading 1 preferred); pending the bounded independent re-check and the owner.** |

### 596-A3 — Locked dice, the boarding reroll and Enriched Warheads follow the operator's seat

| Field | Record |
|---|---|
| ID and checkpoint | 596-A3; candidate #596, release 0.5.97 lane `boarding-wait` (cut for 0.5.96, moved to 0.5.97), 2026-12-04, from the coordinator's decisions on the range-wait re-check (R-S1, S2, N6); widened the same day by lane `boarding-lapse` to every boarding wait, Command and Control and the support-only range (review N3, S3). Extends [596-A2](#596-a2--a-range-does-not-wait-on-an-operator-whose-seat-the-server-released). |
| Source | The same private library sections as 596-A1, plus the Pallas's printed component and the roles summary, through [private source routing](#private-source-routing). Paraphrase: the Pallas is the Executive Officer's assault shuttle, which that officer operates in attacks. It helps the ship it is docked with, with Security Teams and up to three boarding rerolls. A fuelled Pallas relocates at the start of boarding. The Wolf Commander's lead, the Militia Leader's dice, the boarding rerolls, a fuelled relocation, Command and Control, Enriched Warheads and the Commander's targeting rerolls are each something a player may use, never something they must. Boarding defence is framed differently: the boarded ship is defended by its Security Teams, and its crew may commit fewer than all of them (review S2). None of the sources say anything about a player whose device stops answering. No source wording is reproduced here. |
| Ambiguity and alternatives | After 596-A2, three choices still waited on an operator whose seat the presence sweep had opened: dice the operator locked (635-A2's "Range held"), the AEGIS boarding reroll (the reviewed R2 rule) and the Enriched Warheads choice at targeting. Release range, a replacement role and Kick were all refused for that player, so the attack stalled until they came back. Separately (S2, N6), an operator who released the console but still holds the seat keeps the reroll and the warhead choice. Readings for S2 and N6: (1) the reroll and the warheads follow 596-A1, so a released console ends them; (2) they keep R2: the seat holder keeps the choice, and the facilitator is told what boarding waits for and the remedy. The `boarding-lapse` lane then found the other boarding waits (fuelled relocation, Commander, crew defence, Militia) and Command and Control at targeting still held for any lapsed player (review N3 names the lapsed Executive Officer with a fuelled Pallas). Readings: (a) keep waiting and give the facilitator a remedy; (b) record each choice as not taken, which fails closed for the optional abilities. For crew defence, no teams is the most damaging result for the ship, not a withheld bonus, so its default is chosen separately (review S2): no teams, every available team, or reading (a). |
| Chosen reading | One rule for every Battle Sheet choice: a seat the server opened after the holder's lease lapsed ends the wait, as 596-A2 does for a range. The server reads the operator role's seat inside the same transaction and drops a lapsed holder. Locked dice then read `lock-holder-not-operator`, so Release range opens and commits. The AEGIS boarding reroll is recorded unavailable and boarding goes on. The Pallas belongs to the Executive Officer's role, so its reroll is not waited for either when that holder is the lapsed operator; the rendered check found that stall. When boarding moves past either reroll for this reason, the server records the skip in the same transaction (review S1): a pass with no dice, marked unavailable with its reason, on the attack state, plus an audit record. When the attack resolves in that same run, only the audit record is written. So the operator's return cannot reopen a reroll after a later step acted, such as another holder's Pallas reroll or a facilitator ruling. The `boarding-lapse` lane chose reading (b) for the other waits, with the same predicate widened to every boarding holder: a core role holder is lapsed when the server opened their seat, and a replacement-role holder (Wolf Commander, Rosal Militia Leader), who has no seat, when the sweep marked them disconnected. A lapsed Commander leads no boarding. A lapsed holder's fuelled Pallas or Chepu stays docked. A lapsed Militia Leader's dice go unused. Lapsed crew drop out of their ship's defence. **Provisional, pending the owner's ruling on #596 (review S2):** a ship whose crew all lapsed defends with every available Security Team. That is reasoning, not source text (re-check RC-N2): the sources frame defence as the ship's Security Teams defending it, with fewer only by the crew's choice, and say nothing about an absent crew, so a crew that all lapsed is read as having made no such choice; the server commits them as a crew commit would (out of the ship's inventory, `status: 'defaulted'`, `reason: 'crew-lapsed'`, listing the lapsed players). A ship that never had a current crew still defends with none (`no-current-crew-actor`). Each other skip is a server record marked unavailable with its reason, written after the transaction's last read, so a return cannot reopen it. Command and Control at targeting is recorded unavailable (`no-current-executive-officer`) once every current operator has lapsed, and the GM summary then names no lapsed operator under it. Targeting stops waiting for the Enriched Warheads choice of a lapsed operator in the same way. The Wolf Commander's targeting rerolls are recorded unused once every assigned Commander lapsed (with two Commanders, one current Commander keeps the window open); rerolls already applied stay in the receipt, and the line then says only the rest went unused (review S4): a server finish marker closes the window for good, an audit record names the lapsed Commander, and the GM summary reads the Commander as unavailable. A seat holder still keeps every choice (R2). Where the loss is recorded (review S3): the attack state and server audit, and a committed attack result line for every lost choice (the Commander's targeting rerolls, Command and Control and Enriched Warheads the operator could still have used (review N8), both boarding rerolls, the Commander lead, a relocation, the Militia dice and a defence made for a lapsed crew). The line is written in the same run, so every member's attack view and the facilitator's new "Targeting // choices lost to a lapse" and "Boarding // choices lost to a lapse" lists read which choice was lost and that its holder lost their fleet link. A lost Commander lead or Targeting choice names no target, because none was chosen; the member projection accepts a targetless line only for those four sources (the Commander lead, the Commander's targeting rerolls, Command and Control and Enriched Warheads), each once. Table parity therefore treats the loss as visible. The facilitator's reroll section still disappears once the seat is open. The GM summary's boarding crew leave out lapsed crew. A support-only range (review N3) already went on when the operator's seat was opened, because the range reads its operators through 596-A2; a characterization test pins that. The GM summary now gives that wait its own reason, `support-targets-pending` ("Support weapons need targets from the Battle Sheet operator"), instead of automatic progress. Because the deploy lands Functions before Hosting, and an open GM tab built earlier rejects a summary with an unknown reason (and with it the whole attack), the server stores the summary with the general reason and sends the support wait beside it in `decisionSummaryRangeReason`, which older tabs ignore. For the same reason the member projection sends the lapse lines older member tabs cannot read (no target, or at Targeting) in `lapseResults`, a field older tabs drop; the member DRADIS names each lapse line by its holder. `firestore.rules` must allow that field, or no member of any version can read the attack view (review M1): the rules allow it as a list of one to four lines, a static test keeps the rules allowlist equal to the projection's fields, and the rules ship first in the deploy. The rules must never roll back below this change while a view may hold the field. Kick also marks a replacement-role holder disconnected, so a kicked Commander or Militia Leader counts as lapsed and their line reads as a lost fleet link (review N7). A callable can act in the seconds between the presence sweep and the reconcile it triggers; a holder who returns inside that window can find their stage open again after a later step acted (review N9). After a Functions-only rollback, an older server rewrites the summary but leaves `decisionSummaryRangeReason`, so a current GM tab can read a support-only wait for a range the older server calls automatic progress until the range moves on (review N5). For S2 and N6 the coordinator kept R2, so reading 2: an Executive Officer or Admiral who still holds the seat keeps the reroll and the warhead choice, offline or off the console. The facilitator's new "Boarding waiting for the AEGIS reroll" section names the operator, whether they are choosing, away or offline, and the remedy, which works while they hold the seat (a replacement role). When they are offline, it says the server releases the seat within about a minute and boarding then goes on. It says the Battle Sheet chooses up to three of the locked dice (review N2). It no longer names a holder who awaits a new role or is fleeing a destroyed ship (review N1). A kicked holder, or one berthed off AEGIS, can still be named, because the client cannot see those checks. "Range held" now also says that Release range opens if an offline holder stays offline. The pending reroll is read from the GM-only attack state that the client already receives. No server summary field was added for that section, so a client older than the Functions deploy keeps parsing the summary. |
| Effect and limits | The Battle Sheet operator's choices (locked dice, the AEGIS reroll, Enriched Warheads), the Pallas reroll, the fuelled relocations, the Commander lead, crew defence, Militia dice and Command and Control. Not covered: a support-only range waiting on another support holder still reads automatic progress; the GM console shows no pending section for the relocation, Commander or Militia waits; a member tab built before 0.5.97 shows the targeted lapse lines with their raw source ids and "Committed effect recorded", and none of the targetless or Targeting lines, until it reloads; that holds only once the widened rules are live, which the deploy order (rules first) ensures; a kicked Commander or Militia Leader's line still says they lost their fleet link (follow-up). A missing seat record names no one. The deploy lands rules, then Functions, then Hosting. A GM tab opened before it keeps the whole summary and reads a support-only wait as automatic progress, with the Commander's lost rerolls as unavailable and no lapse lists, until it reloads; play goes on in every open tab. A returning player reclaims their open seat (#597). They can choose again only a choice the server did not already record as skipped: a range still waiting, or a reroll the reconcile has not yet moved past. Tests: `functions/src/wolfAttackRangeCallable.test.ts` ("names an offline lock holder whose seat is …", "releases dice locked by an operator whose seat the server opened …", "reads the Enriched Warheads choice of an offline EO whose seat is …"), `functions/src/wolfBoardingCallable.test.ts` ("records the AEGIS reroll unavailable once the server opened the seat …", "resolves boarding without the Pallas reroll of an EO whose seat the server opened", "keeps the facilitator ruling open when an EO whose seat the server opened returns …", "keeps the AEGIS reroll for an offline EO whose seat the server still holds"; review-added pins, not test-first: "offers and admits the Pallas reroll of a current holder …", "waits for the Pallas reroll of a holder outside the operator role …", "waits for the Pallas reroll of an offline EO whose seat the server still holds", "records the skipped AEGIS reroll of an Admiral who operates the Battle Sheet …", and the ruling row's skip-audit assertions), `src/lib/firestore.test.ts` ("reads the pending AEGIS boarding reroll from …"), `src/routes/GmConsole.test.tsx` ("#596 says when Release range opens …", "#596 names the … the boarding AEGIS reroll waits for …", "#596 shows the AEGIS reroll wait for an offline Executive Officer whose seat …", "#596 says how many of … locked AEGIS dice the reroll can take", "#596 shows no AEGIS reroll wait for an operator who …"). `functions/src/terminalFreezePolicy.test.ts` (`33082b030`) is an existing structural test, updated for the boarding snapshot's new argument; it was not written test-first. Rendered: `scripts/prompt-596-range-wait-render.mjs` scenario C. The `boarding-lapse` lane added, test-first: `functions/src/wolfBoardingCallable.test.ts` ("#596 boarding choices of a player whose seat the server opened": the relocation, Commander, Militia and crew-defence skips, the four "tells the table …" result-line rows and "names only the current crew in the GM summary …"; "reads every lapsed seat before any write …" is a characterization pin), `functions/src/wolfCommandAndControlCallable.test.ts` ("goes on to Long Range without Command and Control …", "keeps targeting waiting for the Command and Control of an offline EO …"), `functions/src/wolfAttackRangeCallable.test.ts` ("tells the facilitator a support-only range waits …"; "goes on past a support-only range …" is a characterization pin), `src/components/WolfAttackStatusPanel.test.tsx` ("boarding choices lost to a lapse"), `src/routes/GmConsole.test.tsx` ("#596 shows the facilitator which boarding choices were lost to a lapse"), `src/components/GmWolfDecisionSummary.test.tsx` and `src/lib/firestore.test.ts` (the support-only reason), `functions/src/wolfCommandAndControlCallable.test.ts` ("records the Wolf Commander targeting rerolls unused …", "names no lapsed operator under Command and Control …"; "keeps targeting waiting for a Wolf Commander the server has not marked disconnected" and "reads everything before it records the lapsed Commander rerolls unused" are characterization pins), `functions/src/wolfAttackAudience.test.ts` ("publishes the targetless lines of Wolf Commander choices lost to a lapse", with its rejection rows), `functions/src/wolfBoardingCallable.test.ts` ("names no target for a Commander lead that never happened …"), `src/components/WolfAttackStatusPanel.test.tsx` ("… targeting rerolls were lost to a lapse, under Targeting") and `src/routes/GmConsole.test.tsx` ("#596 shows the facilitator the Wolf Commander targeting rerolls lost to a lapse"). `functions/src/terminalFreezePolicy.test.ts` was updated again (`aa2d07ba8`) for the snapshot's lapsed-holder argument. After its independent risk review, test-first: `functions/src/wolfAttackAudience.test.ts` ("lets members read every field the projection writes …", "rejects a member view that repeats a lapse line source", "publishes the targeting lines of the Battle Sheet operator choices …"), `tests/rules/firestore.rules.test.ts` ("lets members read the choices lost to a lapse …"), `functions/src/wolfCommandAndControlCallable.test.ts` ("tells the table that Command and Control was lost to a lapse …", "tells the table the rest of the Wolf Commander targeting rerolls went unused …"), `functions/src/wolfAttackRangeCallable.test.ts` ("tells the table that Enriched Warheads were lost to a lapse") and `functions/src/wolfBoardingCallable.test.ts` ("defends with every available Security Team …", whose two sibling rows changed with it); characterization pins that kill the review's surviving mutants: the review S1 rows (a non-operator crew member, a seat claimed by another player, a Colonel's Chepu), the N1 rows (a Commander whose lease lapsed before the sweep, at targeting and boarding), N2 (one of two Commanders), N3 (validator lists), N4 (same-run audits) and N5 (summary markers, and `src/lib/firestore.test.ts` "keeps every other stored range reason …"). The boarding and Command and Control suites now mock `Timestamp` as a class so a player can carry a stale lease. |
| Review state | **Decided by the coordinator (seat rule for R-S1; R2 kept for S2 and N6). Independent risk review approved at `d89a296a7`, with no must-fix; its S1, S2, S3 (docs) and N1, N2 were repaired in this lane. The re-check approved `0676489c7` with no must-fix or should-fix; its optional RC-N1 (this wording) and RC-N2 (audit pins) were added after. The `boarding-lapse` widening (reading b, result lines, support-only reason) is chosen by the implementer from the sources' silence. Its independent risk review at `02e1cf3b3` requested changes (M1, S1, S2, S4, N1 to N11); they were repaired in this lane, and the rules change needs its own independent review. The crew-lapsed defence default is provisional, pending the owner's ruling on #596. Pending the owner.** |

### 617-A1 — A Wolf attack deadline's time left is a display of the server's deadline, never a decision

| Field | Record |
|---|---|
| ID and checkpoint | 617-A1; candidate #617, attack-status follow-up 1, release 0.5.98 lane `deadline-countdown`, 2026-12-05. |
| Source | No rule question. The deadline is a server value every Wolf attack screen already shows as a clock time; this adds how long is left. The private library was not needed: nothing here changes who decides an outcome or what is visible. The repository docs (the player copy contract, the aesthetics guide, the session lifecycle) are silent on countdown text, time sources and announcements, so the five choices below are the implementer's, from the code's evidence. |
| Ambiguity and alternatives | (1) Time source: the client holds no server clock offset (the airspace timers and the fleet alert cooldown read the device clock), but the member Wolf attack projection carries `serverTime` and the facilitator's session root carries a server-written `updatedAt`. (2) Tick rate. (3) Screen reader announcements. (4) Text at or after the deadline. (5) Clean-up, hidden tabs and the shared clock's holds. |
| Chosen reading | (1) The device clock, raised to a floor: the server's clock had reached a server-written instant before this device received it, so "now" is at least that instant plus the time since it arrived. A device clock that runs behind is corrected; one that runs ahead is kept, which only shortens the time shown. Members use the projection's `serverTime`; the facilitator uses the session's `updatedAt`. No offset is invented and no field is added. (2) Whole minutes, rounded down ("2 min left", "1 min left"), then "under a minute left". The clock is read every second, but the text re-renders only when the words change, and it adds no motion, so reduced motion shows the same text with no flashing. (3) No announcements at all: the time left is never in a live region, so a screen reader reads its current value when it reaches the line. The facilitator's live declaration announcement keeps only the clock time, and the time left sits on its own line below it. (4) "deadline reached, awaiting the server", with no outcome named, until the projection changes. (5) The timer stops on unmount, once the deadline passes, while the shared clock is held and when the attack resolves (no countdown is shown for a resolved attack). When a hidden tab becomes visible it reads the clock at once; the text always comes from the clock, never from counted ticks. While the shared clock is held the line names the hold ("emergency hold", "session hold", "cycle briefing hold", the airspace timer's own words) instead of counting, because the server moves the deadline when the hold ends. |
| Effect and limits | Client-only and display-only: no Firestore field, callable or rules change. The floor corrects a slow device clock only as far as the latest server-written time; a device whose clock runs fast shows less time left than the server would. The four member choice panels (Boarding defence, Force Field, range actions, range support actions), the member Wolf attack status and the facilitator's declaration line and private receipt show it. Tests: `src/lib/deadlineTimeLeft.test.ts`, `src/components/DeadlineTimeLeft.test.tsx`, the "time left" rows in `src/components/Wolf{BoardingDefence,ForceFieldChoice,RangeAction,RangeSupportAction,AttackStatus}Panel.test.tsx` and `src/routes/GmConsole.test.tsx` ("shows the facilitator the time left …"). |
| Review state | **Provisional: chosen by the implementer from the dispatch's options, pending the coordinator.** |
