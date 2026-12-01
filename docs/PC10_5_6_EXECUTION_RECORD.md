# PC10.5 + PC10.6 execution record — Station, Ring, Nebula and terminal recovery

Integration branch `integration/pc10-5-6-20261201` (base main `b61c68ce5`);
this record was first written against integration tip `3c08442eb` and
completed against `75c1a44f5`, the 0.5.89 candidate. The release version and
its changelog entry are set by the orchestrator.
Activation: [PRODUCT_MILESTONES.md](PRODUCT_MILESTONES.md#pc105-and-pc106-execution-activated-together--2026-12-01).
GitHub issues remain the authority for each brief's and child's definition and
state; this record holds the evidence that does not fit an issue comment.

Each lane wrote its own evidence file under [pc10-5-6/](pc10-5-6/), one `##`
heading per ticket. The independent review findings files and the typography
review's screenshots are session working files outside the repository; their
findings and repair owners are summarised under
[Independent review](#independent-review). Evidence is local
(callable and domain tests with Firestore doubles, the rules emulator, Auth,
Functions and Firestore emulator runs, unit and UI tests, and headless rendered
checks) unless stated otherwise. CI, deployment and live-site gameplay are
reported under [Deployment verified](#deployment-verified).

## What players get

- **The Ancient Space Station.** A fleet that jumps to the Station fights its
  Wolf guard. Surviving Wolves attack again in the same cycle and keep the
  damage they took, so the fleet can win by combat. Once the last Wolf falls the
  Station is liberated for every fleet group. Crews then give their ships'
  Reactors (a ship that does so can no longer move, jump or use its consoles).
  At 18 charge the Station comes online as New Eden Station and the game ends
  with an explained debrief.
- **The Ancient Jump Ring.** Crews repair the Ring with materials, five research
  tracks and an Engineering Shuttle (which is used up). Each ship pays five fuel
  to cross. The facilitator can sabotage the Ring from the far side. Crews left
  behind are told privately, and their people are counted as lost.
- **The Deep Nebula.** A ship at the Nebula can attempt the long jump. The
  server rolls in secret; scouting helps, and under the Home rules each ship
  already lost there helps too. A ship that fails is lost with all hands.
  The Deluxe rules (8 or more, no loss bonus) apply when Deluxe is selected.
- **Ships that reach New Eden leave play.** They take no further actions, are
  no Wolf target, receive no deliveries, consents or drop-offs, and a fleet
  group whose ships have all left play is no longer chased by pursuit.
- **Endings and closed history.** Every ending freezes one explained debrief:
  route, requirements, rolls, losses and recorded facilitator calls, each shown
  only to its audience. The facilitator freezes and closes the session, and
  players can still read their closed history later.
- **Reconnect recovery.** A lost acknowledgement or reload returns the original
  committed result for Ring payments and passage, Nebula results, Station
  Reactor contributions and activation, arrests, rulings and pursuit or
  total-loss endings. Listeners that died while a player was away reopen on
  their return, and a station entry waits for the live session. A member
  whose own seat opened while they were away gets it back the same way
  whether they resume, rejoin by code or simply stay connected.
- **Fewer stalls.** A Wolf attack no longer stops at boarding when a ship
  carrying an unheld shuttle is destroyed, or at targeting when Dione has not
  run maintenance. Escape screens have a route back to Roles, and Roles fits a
  phone at 200% text, as do the debrief, the candidate panel and the
  Commissar's target-ship choice.

## Acceptance matrix

Verdicts are met, partly met or not met. "Met" is at the evidence class named
in the lane file; its limits are stated there and summarised in the last column.

### PC10.5 children

| Ticket | Title | Verdict | Evidence | Gap or note |
|---|---|---|---|---|
| PT2C.1 #229 | Qualify the authenticated Station attack read | met | [station.md](pc10-5-6/station.md#pt2c1-229) | Native run used HTTP actors for the choice reads, not the proof's browser readers ([station3 V3](pc10-5-6/station3.md#v3-118-station-arrival-to-debrief-proof-and-the-harness-callable)). |
| PT2C.2 #261 | Qualify contribution acknowledgement recovery | met | [station-recovery.md](pc10-5-6/station-recovery.md#pt2c2-261) | Client half here; native lost-ack, reload, exact replay and stale and foreign denials in [station2 Y3.2](pc10-5-6/station2.md#y32-262) and station3 r1. |
| PT2C.3 #299 | Qualify the private ending consumer | met | [station-recovery.md](pc10-5-6/station-recovery.md#pt2c3-299) | Native read in station2 r6 and station3 r1. |
| PT2C.4 #300 | Qualify the endgame Continue route | met | [station-recovery.md](pc10-5-6/station-recovery.md#pt2c4-300) | Short-landscape Continue fixed by [#600](pc10-5-6/station3.md#600-the-ending-debrief-names-its-destination-and-fits-short-landscape). Harness is not wired into CI. |
| A1.1 #230 | Qualify remaining Station arrival combat | met | [station.md](pc10-5-6/station.md#a11-230) | Native arrival in station2 r6 and station3 r1. |
| A1.2 #231 | Repeat Station combat against survivors | met | [station.md](pc10-5-6/station.md#a12-231) | station3 r1 ran six attacks (five repeats). |
| A2.1 #232 | Liberate the Station once | met | [station.md](pc10-5-6/station.md#a21-232) | Liberation by combat proven natively by [#599](pc10-5-6/station3.md#599-the-fleet-can-liberate-the-station-by-combat-across-repeated-attacks) and station3 r1. |
| A2.2 #233 | Contribute valid Reactor capacity | met | [station.md](pc10-5-6/station.md#a22-233) | Five Reactors natively (4/3/3/4/5). |
| A2.3 #234 | Activate New Eden Station | met | [station.md](pc10-5-6/station.md#a23-234) | Explained debrief through `commitTerminal` in [station2](pc10-5-6/station2.md#a23-station-activation-commits-the-explained-debrief). |
| E1.1 #235 | Qualify candidate result explanations | met | [debrief.md](pc10-5-6/debrief.md#e11-235) | A mixed-route ending explains only the finishing route (follow-up #609). |
| E1.2 #236 | Enter debrief under competing requests | met | [debrief.md](pc10-5-6/debrief.md#e12-236) | Competition proven with a serialized transaction double, not two real browser GMs. |
| E2.1 #237 | Qualify remaining authoritative closure boundaries | met | [debrief.md](pc10-5-6/debrief.md#e21-237) | Rules and emulator close checks included. |
| E2.2 #238 | Recover candidate history after closure | met | [debrief.md](pc10-5-6/debrief.md#e22-238) | Candidate-explained closed read natively in [terminal L2.4](pc10-5-6/terminal.md#l24-246) and station3 r1. |
| Y3.1 #260 | Recover Station combat after reconnect | met | [station2.md](pc10-5-6/station2.md#y31-260) | Revision continuity across same-cycle repeats. |
| Y3.2 #262 | Recover a Station contribution | met | [station2.md](pc10-5-6/station2.md#y32-262) | |
| Y3.3 #263 | Recover committed Station activation | met | [station2.md](pc10-5-6/station2.md#y33-263) | |
| V3 #118 | Station arrival-to-debrief proof | met | [station3.md](pc10-5-6/station3.md#v3-118-station-arrival-to-debrief-proof-and-the-harness-callable) | No prepared step. Emulator, not production or App Check. Fighter launches were passed every attack (follow-up #608). |

### PC10.6 children

| Ticket | Title | Verdict | Evidence | Gap or note |
|---|---|---|---|---|
| R1.1 #218 | Expose current Ring repair readiness | met | [ring.md](pc10-5-6/ring.md#r11-218) | |
| R1.2 #219 | Qualify the remaining Ring repair transaction | met | [ring.md](pc10-5-6/ring.md#r12-219) | Proof only. |
| R1.3 #220 | Prove distinct Ring contribution contention | met | [ring.md](pc10-5-6/ring.md#r13-220) | Real emulator contention, 4/4. |
| R2.1 #221 | Qualify remaining per-ship Ring fuel boundaries | met | [ring.md](pc10-5-6/ring.md#r21-221) | Proof only. |
| R2.2 #222 | Qualify remaining Ring passage outcomes | met | [ring.md](pc10-5-6/ring.md#r22-222) | Proof only. |
| R2.3 #223 | Qualify Ring sabotage authority and audiences | met | [ring.md](pc10-5-6/ring.md#r23-223) | Ending through the real `commitTerminal` in [ring2](pc10-5-6/ring2.md#r23-223-ending). |
| N1.1 #224 | Accumulate private Nebula scouting | met | [nebula.md](pc10-5-6/nebula.md#n11-224) | Native scout markers are labelled fixture inputs; the producer is retained main evidence. |
| N1.2 #225 | Attempt a Nebula jump | met | [nebula.md](pc10-5-6/nebula.md#n12-225) | |
| N1.3 #226 | Commit a Nebula ship loss | met | [nebula.md](pc10-5-6/nebula.md#n13-226) | Population lost counted truthfully by [#581](pc10-5-6/nebula2.md#581-a-ship-lost-in-the-nebula-is-counted-and-explained-truthfully). |
| N2.1 #227 | Commit Nebula threshold success | met | [nebula.md](pc10-5-6/nebula.md#n21-227) | Ending now enters debrief ([nebula2](pc10-5-6/nebula2.md#nebula-endings-through-the-terminal-debrief)). |
| N2.2 #228 | Lock repeated Nebula attempts | met | [nebula.md](pc10-5-6/nebula.md#n22-228) | |
| Y1.1 #255 | Recover a committed Ring contribution | met | [ring2.md](pc10-5-6/ring2.md#y11-255-recover-a-committed-ring-contribution) | Proof only. |
| Y1.2 #256 | Recover a committed Ring fuel payment | met | [ring2.md](pc10-5-6/ring2.md#y12-256-recover-a-committed-ring-fuel-payment) | Proof only. |
| Y1.3 #257 | Recover committed Ring passage | met | [ring2.md](pc10-5-6/ring2.md#y13-257-recover-committed-ring-passage) | Emulator race included; the first expectation was corrected and the failure kept. |
| Y2.1 #258 | Recover a committed Nebula failure | met | [nebula.md](pc10-5-6/nebula.md#y21-258) | Proof only. |
| Y2.2 #259 | Recover committed Nebula success | met | [nebula.md](pc10-5-6/nebula.md#y22-259) | Proof only. |
| V1 #116 | Ring end-to-debrief proof | met | [ring2.md](pc10-5-6/ring2.md#v1-116-ring-end-to-debrief-native-proof) | No reload ([ring3 #590](pc10-5-6/ring3.md#590-a-candidate-reveal-reaches-an-open-player-page-without-a-reload)) and no Refresh ([ring4 #602](pc10-5-6/ring4.md#602-an-open-candidate-panel-shows-another-crew-members-contribution-without-a-refresh)). Research crosses are a labelled prepared input; the GM acted over HTTP and its browser debrief and Close were not exercised. |
| F1 #119 | Terminal pursuit and total-loss authority | met | [terminal.md](pc10-5-6/terminal.md#f11-119) | Proof only; fixture start; result-only `failure-review` debrief. |
| F3.1 #320 | Recover an interrupted arrest | met | [terminal.md](pc10-5-6/terminal.md#f31-320) | Proof only. |
| F3.2 #321 | Recover an arrest deadline | met | [terminal.md](pc10-5-6/terminal.md#f32-321) | Elapsed time represented by moving the stored Team Phase end. |
| F3A #121 | Recover a committed facilitator ruling | met | [terminal.md](pc10-5-6/terminal.md#f3a-121) | No rendered recipient UI. |

### PC10.3 leftovers

| Ticket | Title | Verdict | Evidence | Gap or note |
|---|---|---|---|---|
| L1.4 #242 | Recover station loss with a safe draft | partly met | [session.md](pc10-5-6/session.md#l14-242), [session2.md](pc10-5-6/session2.md#repeated-proof-runs) | Story 18 is fixed in the real browser ([session2](pc10-5-6/session2.md#story-18-in-the-real-browser-wing-commander-queued-release-461-gates-l14-242-and-t21-252)). On the final head `2bf055945` the station-loss proof passed 9 of 10: Wing Commander 10/10, uncast Scientist 10/10, Quellon reselect 9/10 (run 9 stalled after a stale claim with no retry). The final review attributes the residual stall to a development-only React StrictMode double mount (#618); #615 tracks it. |
| L2.2 #244 | Refresh attack projection on reconnect | partly met | [session.md](pc10-5-6/session.md#l22-244) | The boarding stall is fixed by #596, but story 42 failed in 3 of 20 attack-reconnect runs: a reconnected Executive Officer saw "Dice are already locked by the server." with no hit-slot legends ([attack.md](pc10-5-6/attack.md#emulator-proof)). Follow-up #610. |
| L2.3 #245 | Refresh candidate projection on reconnect | met | [terminal.md](pc10-5-6/terminal.md#l23-245) | Proof only. |
| L2.4 #246 | Refresh debrief projection on reconnect | met | [terminal.md](pc10-5-6/terminal.md#l24-246) | One fleet group; no rendered dialog in this run. |
| L3.1 #247 | Complete the remaining role dropout checks | not met | none | No lane in this batch produced L3.1 evidence. Its blockers L1.4 (partly met) and L2.1 #243 (not in this batch) are not all met. |
| T2.1 #252 | Recover a stale action after station loss | partly met | [session.md](pc10-5-6/session.md#t21-252), [session2.md](pc10-5-6/session2.md#repeated-proof-runs) | The T2.1 heartbeat-first case passed 10 of 10 on `2bf055945`, but it shares the station-loss series with L1.4, which passed 9 of 10 (Quellon reselect stall, #615, attributed to #618). |
| T2.2 #253 | Recover a stale action after roster change | met | [session.md](pc10-5-6/session.md#t22-253), [session2.md](pc10-5-6/session2.md#repeated-proof-runs) | Role reassignment 10 of 10 on the final head `2bf055945` (and 10/10 at `ba40d4a3e`). |
| Q3.2 #270 | Protect hidden random results | met | [session.md](pc10-5-6/session.md#q32-270) | Owner decision 1 (story 39) stays at its fail-closed default; two-browser seam not run. |

### Candidates built in this batch

#579 is a merged documentation pull request, not a ticket. #605 was filed
as a follow-up and not built (see [Follow-up tickets](#follow-up-tickets-for-the-next-batch)).

| Ticket | Title | Verdict | Evidence | Gap or note |
|---|---|---|---|---|
| #461 | Returning players can still be dropped, stranded or shown stale private data after PC10.3 | met (remainder) | [session.md](pc10-5-6/session.md#461-built-in-this-lane), [session2.md](pc10-5-6/session2.md#461-remainder) | Stories 1–33 met as listed: the session lane built or confirmed most ([listener audit](pc10-5-6/session-listeners.md#inventory)); session2 built story 8, story 16 for the player's grievance (facilitator text drafts are #616) and story 18 in the browser. Stories 45–47 are met as #597. Not done, with reasons in [session.md](pc10-5-6/session.md#unresolved-461-stories): 39 (owner decision 1 stays provisional), 48–51, 55–56 (needs a workflow change) and 58 (#616). |
| #577 | A liberated Station stays liberated when another fleet group jumps there | met | [station2.md](pc10-5-6/station2.md#577-a-liberated-station-stays-liberated-for-every-fleet-group) | |
| #578 | A ship that gave its Reactor to the Station stops acting as if it still has one | met | [station2.md](pc10-5-6/station2.md#578-a-ship-that-gave-its-reactor-to-the-station-stops-acting) | Native in station2 r6 and station3 r1. |
| #580 | A ship that reaches New Eden stops taking fleet actions | met | [nebula2.md](pc10-5-6/nebula2.md#580-a-ship-that-reaches-new-eden-stops-taking-fleet-actions) | |
| #581 | A ship lost in the Nebula is counted and explained truthfully | met | [nebula2.md](pc10-5-6/nebula2.md#581-a-ship-lost-in-the-nebula-is-counted-and-explained-truthfully) | The missing route to Roles noted there was added by [#588](pc10-5-6/nebula3.md#588-escape-screens-have-a-route-back-to-roles-and-fit-a-phone-at-200-text) and [client finding 7](pc10-5-6/clientfix.md#finding-7-roles-gave-an-escaping-player-no-route-back-to-the-escape-step). |
| #582 | An Engineering Shuttle consumed by the Ring repair cannot act again | met | [ring2.md](pc10-5-6/ring2.md#582-a-ring-consumed-engineering-shuttle-cannot-act-again) | |
| #583 | Crews left behind by the Ring are told privately | met | [ring2.md](pc10-5-6/ring2.md#583-crews-left-behind-by-the-ring-are-told-privately) | |
| #584 | Ring actions use the shared command receipts and leave the GM procedure record | met | [ring2.md](pc10-5-6/ring2.md#584-ring-actions-on-the-shared-command-receipt-with-the-gm-procedure-record) | |
| #585 | The candidate panel shows each prompt once and gives the true refusal reason | met | [ring2.md](pc10-5-6/ring2.md#585-one-cycle-6-prompt-and-the-true-refusal-reason) | |
| #586 | The Nebula follows the Deluxe edition's rules when Deluxe is selected | met | [nebula2.md](pc10-5-6/nebula2.md#586-the-nebula-follows-the-deluxe-edition-when-deluxe-is-selected) | An edition change does not yet reach open panels (follow-up #606). |
| #587 | A ship that reached New Eden by the Ring or the Nebula is out of play | met | [nebula3.md](pc10-5-6/nebula3.md#587-a-ship-that-reached-new-eden-by-the-ring-or-the-nebula-is-out-of-play) | Callable and unit evidence; no emulator run. |
| #588 | Escape screens have a route back to Roles and fit a phone at 200% text | met | [nebula3.md](pc10-5-6/nebula3.md#588-escape-screens-have-a-route-back-to-roles-and-fit-a-phone-at-200-text) | |
| #589 | The candidate panel carries no unreachable Nebula code | partly met | [nebula3.md](pc10-5-6/nebula3.md#589-the-candidate-panel-carries-no-unreachable-nebula-code) | The unreachable code is gone, but the session-runtime chunk did not shrink (510,742 B before and after): that code was never in it. #593 supplied the headroom instead. |
| #590 | A candidate reveal reaches an open player page without a reload | met | [ring3.md](pc10-5-6/ring3.md#590-a-candidate-reveal-reaches-an-open-player-page-without-a-reload) | |
| #591 | Airspace closure and Wolf-attack parking survive a shuttle consumed by the Ring | met | [ring3.md](pc10-5-6/ring3.md#591-airspace-closure-and-wolf-attack-parking-survive-a-shuttle-consumed-by-the-ring) | Callable doubles only. |
| #592 | Ships left behind by the Ring are not counted as survivors | met | [ring3.md](pc10-5-6/ring3.md#592-ships-left-behind-by-the-ring-are-not-counted-as-survivors) | Native ledger in ring3 run 3. |
| #593 | The session runtime chunk keeps working headroom under the per-chunk limit | met | [bundle.md](pc10-5-6/bundle.md#593-the-session-runtime-chunk-keeps-working-headroom) | |
| #594 | No pending consent, delivery or attack changes a ship after it reaches New Eden | met | [nebula4.md](pc10-5-6/nebula4.md#594-no-pending-consent-delivery-or-attack-changes-a-ship-after-it-reaches-new-eden) | Callable evidence; no emulator run. |
| #595 | Views stop offering drop-offs and consents for a ship that reached New Eden | met | [nebula5.md](pc10-5-6/nebula5.md#595-views-stop-offering-drop-offs-and-consents-for-a-ship-that-reached-new-eden) | Its doubled closure line on the AEGIS console was repaired by [lane polish](pc10-5-6/polish.md#release-blocker-the-aegis-console-stated-a-ships-closure-twice). |
| #596 | A Wolf attack never stalls at boarding or targeting | partly met | [attack.md](pc10-5-6/attack.md#596) | No stall in any run, but criterion 3 (10 consecutive clean passes of both proofs) was not reached: attack reconnect 17/20 (story 42, follow-up #610) and station loss 7/10 (teardown hang and a T2.1 replay miss). Other destruction paths still refuse unheld craft (follow-up #611). |
| #597 | Resume, rejoin and heartbeat agree on whether an open seat is still the member's | met | [session2.md](pc10-5-6/session2.md#597-resume-rejoin-and-heartbeat-agree-on-an-open-seat) | One server predicate for all three paths; `refreshPresence` now writes the member's own seat claim in its transaction. Callable evidence; rules unchanged. The final review's seat-rule test gaps are #618, and a facilitator release of a stale holder keeping its pointer is #615. |
| #598 | Shuttles and resolved missions never get stuck on a ship that reached New Eden | met | [nebula6.md](pc10-5-6/nebula6.md#598-shuttles-and-resolved-missions-never-get-stuck-on-a-ship-that-reached-new-eden) | Missions with no closed ship in their way are follow-up #605. |
| #599 | The fleet can liberate the Station by combat across repeated attacks | met | [station3.md](pc10-5-6/station3.md#599-the-fleet-can-liberate-the-station-by-combat-across-repeated-attacks) | |
| #600 | The ending debrief names its destination and fits short landscape | met | [station3.md](pc10-5-6/station3.md#600-the-ending-debrief-names-its-destination-and-fits-short-landscape) | |
| #601 | The automatic P.D.F. choice does not make players' attack choices stale | met | [station3.md](pc10-5-6/station3.md#601-the-automatic-pdf-choice-does-not-make-players-attack-choices-stale) | Narrowed to automatic `unavailable` records by [server finding 14](pc10-5-6/srvfix.md#finding-14-automatic-launch-records-and-stale-fighter-choices). |
| #602 | An open candidate panel shows another crew member's contribution without a Refresh | met | [ring4.md](pc10-5-6/ring4.md#602-an-open-candidate-panel-shows-another-crew-members-contribution-without-a-refresh) | The panel catches up on the next 5 s header read. |
| #603 | No server path expects a dock for a shuttle the Ring consumed | met | [ring4.md](pc10-5-6/ring4.md#603-no-server-path-expects-a-dock-for-a-shuttle-the-ring-consumed) | Boarding after a Ring repair is not yet proven natively (follow-up #606). |
| #604 | Pursuit never threatens a fleet group whose ships have all left play | met | [nebula7.md](pc10-5-6/nebula7.md#604-pursuit-never-threatens-a-fleet-group-whose-ships-have-all-left-play) | Extended to destroyed and mixed groups by [server finding 3](pc10-5-6/srvfix.md#finding-3-groups-with-no-ship-left-in-play-607-second-half). |

## Parent briefs and prompts

Each brief's children come from
[EXECUTION_REFINEMENTS_20261028.md](tracker/EXECUTION_REFINEMENTS_20261028.md)
and its prompt scope from the brief file. "Atomic" briefs are their own single
child. Completion in the prompt catalog is unchanged by this record.

| Brief | Title | Prompt scope | Children | Every child met? |
|---|---|---|---|---|
| [R1](pc10-tickets/16-r1.md) #91 | Repair and contribute to the Ancient Ring | P544–P546 | R1.1–R1.3 | yes |
| [R2](pc10-tickets/17-r2.md) #92 | Fuel and resolve Ring passage | P547–P549 | R2.1–R2.3 | yes |
| [N1](pc10-tickets/18-n1.md) #93 | Nebula scouting, attempt and loss | P550–P552 | N1.1–N1.3 | yes |
| [N2](pc10-tickets/19-n2.md) #94 | Nebula threshold and repeat lock | P553, P554 | N2.1, N2.2 | yes |
| [A1](pc10-tickets/20-a1.md) #95 | Station arrival and repeated combat | P555, P556 | A1.1, A1.2 | yes |
| [A2](pc10-tickets/21-a2.md) #96 | Station liberation, Reactor and activation | P557–P559 | A2.1–A2.3 | yes |
| [E1](pc10-tickets/22-e1.md) #97 | Explain results and enter debrief | P563, P564 | E1.1, E1.2 | yes |
| [E2](pc10-tickets/23-e2.md) #98 | Authoritative closure and later debrief read | P565, P566 | E2.1, E2.2 | yes |
| [Y1](pc10-tickets/29-y1.md) #104 | Ring retry after reconnect | P619 | Y1.1–Y1.3 | yes |
| [Y2](pc10-tickets/30-y2.md) #105 | Nebula retry after reconnect | P619 | Y2.1, Y2.2 | yes |
| [Y3](pc10-tickets/31-y3.md) #106 | Station retry after reconnect | P619 | Y3.1–Y3.3 | yes |
| [V1](pc10-tickets/41-v1.md) #116 | Ring end-to-debrief proof | P647 (P559 prerequisite) | atomic | yes |
| [V2](pc10-tickets/42-v2.md) #117 | Nebula loss and success proof | P648 | atomic | **no**: not worked. It is blocked by H2 #126 (the Capybara same-session Nebula ending), which was outside this batch. |
| [V3](pc10-tickets/43-v3.md) #118 | Station arrival-to-debrief proof | P649 | atomic | yes |
| [F1](pc10-tickets/44-f1.md) #119 | Terminal pursuit and total-loss authority | P650 | atomic | yes |
| [F3](pc10-tickets/46-f3.md) #120 | Interrupted control and candidate recovery | P650 | F3.1, F3.2 | yes |
| [F3A](pc10-tickets/46a-f3a.md) #121 | Recover a committed facilitator ruling | P650 | atomic | yes |
| [PT2C](pc10-tickets/56c-pt2c.md) #134 | Qualify the repaired Station read and recovery consumers | P619, P649, P651 | PT2C.1–PT2C.4 | yes |
| [PT2](pc10-tickets/56-pt2.md) #135 | Run focused PC10 regressions before gameplay rehearsals | P641, P642, P649, P651 | atomic | **no**: not worked. It is blocked by PT2A #132 and PT2B #133, and the PT2C checks are not yet wired into an npm entry point or CI. |

PC10.3 parents touched by this batch, for the rows above only:
[L1](pc10-tickets/24-l1.md) #99, [L2](pc10-tickets/25-l2.md) #100 and
[L3](pc10-tickets/26-l3.md) #101 (P618), [T2](pc10-tickets/28-t2.md) #103
(P620) and [Q3](pc10-tickets/34-q3.md) #109 (P629). Each also has children
outside this batch (L1.1–L1.3, L2.1, L3.2–L3.3, T2.3, Q3.1), so none of
these parents is complete on this batch's evidence.

## Independent review

Five independent risk reviews ran against the integration branch, each by an
agent other than the implementer (the first three were Opus max reviews),
and an independent typography review checked the built candidate. Each
returned every finding together; the repairs went to bounded lanes, each
test-first.

### Server review (at `ae8c967ec`, addendum at `7050de259`)

No blocker in authorization, privacy or rules, and no threat-model drift.
Repair lane: [srvfix](pc10-5-6/srvfix.md), all fifteen findings.

| # | Severity | Finding | Repair |
|---|---|---|---|
| 1 | should-fix | A fleet that reached New Eden by two routes, or gave a Reactor, never ended; a Ring left-behind ship that later reached New Eden by the Nebula counted as lost. | [one shared `fleetSettlement`](pc10-5-6/srvfix.md#finding-1-one-fleet-settlement-rule-for-every-route) (`a91f63d93` → `8108d32e5`); completed by follow-up finding 1 |
| 2 | should-fix | The Nebula jump and Reactor ignored an open pursuit emergency window. | [Reactor refuses; the decision clears an empty window](pc10-5-6/srvfix.md#finding-2-the-emergency-window-and-ships-leaving-play-607-first-half) (`43a86bdbd` → `b0ce3553e`); the Nebula half was already guarded |
| 3 | should-fix | A group whose ships were all closed or destroyed still failed pursuit. | [destroyed counts as left play](pc10-5-6/srvfix.md#finding-3-groups-with-no-ship-left-in-play-607-second-half) (`47d00c63c` → `12fa32c74`) |
| 4 | should-fix (low) | The Reactor skipped the shared mutiny and closure guard. | [`requireUsableShip`](pc10-5-6/srvfix.md#finding-4-the-station-reactor-runs-the-shared-ship-guard) (`8245ed0dd` → `fc8c49524`) |
| 5 | nit | A recovered Ring crossing wrote fresh receipts after the ending. | [stored receipt only](pc10-5-6/srvfix.md#finding-5-after-the-ending-only-a-stored-receipt-replays-a-crossing) (`4aad14dbc` → `8f6981076`) |
| 6 | nit | Research and shuttle candidate actions skipped the closure check. | [closure guard](pc10-5-6/srvfix.md#finding-6-research-and-shuttle-candidate-actions-check-the-closure-guard) (`0d38aff9a` → `af7d606e5`) |
| 7 | nit | The Nebula exemption covered every arrival, not only the ship's own. | [own result only](pc10-5-6/srvfix.md#finding-7-the-nebula-exemption-covers-only-the-ships-own-result) (`af58657e3` → `b01ccb735`) |
| 8 | nit | Closed `resumeSession` read before its rate limit. | [rate-limit first](pc10-5-6/srvfix.md#finding-8-rate-limit-before-the-closed-history-read) (`566bf4789` → `fb0b9a915`) |
| 9 | nit | Every candidate transaction read the calculation audits. | [GM read only](pc10-5-6/srvfix.md#finding-9-calculation-audits-are-read-only-for-the-gm-read) (`77b38e6b1` → `41d58bf09`) |
| 10 | nit | Facilitator drop-off listed every group's ships unordered. | [mission's group first](pc10-5-6/srvfix.md#finding-10-the-facilitator-drop-off-lists-the-missions-group-first) (`49f0022fc` → `d27eb0602`); cross-group delivery stays an owner question |
| 11 | edge | A pending Station repeat for a group that left play stopped cycles. | [settled with a recorded reason](pc10-5-6/srvfix.md#finding-11-a-pending-station-repeat-for-a-group-that-left-play) (`2defe124b` → `d94fe6131`) |
| 12 | pre-existing (security) | `runWolfAgentDetectorTest` was built before the global options: no instance cap, App Check not enforced. | [explicit runtime options and a built-endpoint test](pc10-5-6/srvfix.md#finding-12-the-wolf-agent-detector-callables-runtime-options) (`d08a77641` → `95ae6e6bc`); threat-model digest re-recorded (`41efb082f`) |
| 13 | should-fix (deploy boundary) | A Station repeat finalized before carried damage existed could never be declared. | [no record reads as no damage](pc10-5-6/srvfix.md#finding-13-a-station-repeat-finalized-before-carried-damage-existed) (`2c202c802` → `4a5e864ad`) |
| 14 | nit | Automatic `launched` records were skipped by the stale-choice check. | [`unavailable` only](pc10-5-6/srvfix.md#finding-14-automatic-launch-records-and-stale-fighter-choices) (`bd894eb41` → `574f60d5b`) |
| 15 | nit | The GM summary hid a malformed boarding roster. | [shown as malformed](pc10-5-6/srvfix.md#finding-15-the-gm-summary-names-a-malformed-boarding-roster) (`02dfa8ecb` → `c91124c20`) |

### Client review (at `b07e26d09`)

Two blockers. Repair lanes: [clientfix](pc10-5-6/clientfix.md) for findings
1, 7 and 8; session2 for findings 2 to 6.

| # | Severity | Finding | Repair |
|---|---|---|---|
| 1 | blocker | One refused candidate action locked the player out of every Ring choice for the session. | [cleared on a definitive refusal](pc10-5-6/clientfix.md#finding-1-a-refused-candidate-action-locked-the-player-out-of-ring-choices) (`52c828cbd` → `3d5a77db9`, `9b7c10ca0` → `ebc59e7e0`) |
| 2 | blocker | A closed session kept heartbeat, reconnect and GM reconcile timers running. | [no heartbeat or reconcile on a closed session; the retry stops once the server returns it; the GM claim drops](pc10-5-6/session2.md#client-review-finding-2-closed-history-stops-the-reconnect-timers-blocker) (`4459c44af`, repaired by `6ab7f3b71`, → `0a7f4e779`); a server refusal of `refreshPresence` on a closed session is #615 |
| 3 | should-fix | A station entry kept running after its console route unmounted. | [each console route cancels its own entry](pc10-5-6/session2.md#client-review-finding-3-a-station-entry-ends-with-its-console-route) (`638cef345` → `edfaa75bc`); its StrictMode interaction is final review item 1 (#618) |
| 4 | should-fix (low) | A queued action's wait had no upper bound once the connection returned. | [15 s bound after the return](pc10-5-6/session2.md#client-review-finding-4-a-queued-actions-age-bound-after-the-return) (`82e644168` → `187c18413`) |
| 5 | nit | Station entry overwrote other notices set during an in-flight claim. | [restores only its own refusal](pc10-5-6/session2.md#client-review-finding-5-station-entry-restores-only-its-own-refusal) (`6e60abdd1` → `57b425941`) |
| 6 | nit | A heartbeat refused before an accepted resume forced an extra resume. | [only a heartbeat sent at or after the latest resume counts](pc10-5-6/session2.md#client-review-finding-6-a-heartbeat-sent-before-an-accepted-resume) (`cc36db47d` → `e2bf89f92`) |
| 7 | nit | Roles gave an escaping player no route back to the escape step. | ["Your ship" region on Roles](pc10-5-6/clientfix.md#finding-7-roles-gave-an-escaping-player-no-route-back-to-the-escape-step) (`1bd171c98` → `dac6e48a3`) |
| 8 | nit | An unknown closure reason could throw while rendering; resume replies were unparsed. | [total lookup and parse on resume](pc10-5-6/clientfix.md#finding-8-an-unknown-closure-reason-could-throw-while-rendering) (`a26dcb3f4` → `c7446f8d7`, `ba93f4b18` → `c2035aeac`) |

### Follow-up review (at `f4285a5fb`)

No blocker. Repair lane: [srvfix2](pc10-5-6/srvfix2.md), all seven findings.

| # | Severity | Finding | Repair |
|---|---|---|---|
| 1 | should-fix | Server finding 1 is only partly closed: Wolf finalization, `totalFleetLossTerminalPatch` and a below-18 Reactor contribution never check fleet settlement, so a settled fleet can reach only a neutral final-cycle debrief. | [a fully settled fleet ends wherever its last ship settles](pc10-5-6/srvfix2.md#finding-1-a-fully-settled-fleet-ends-wherever-its-last-ship-settles) (`171a5b185` → `a4b0bcdf3`); completed by srvfix2 review findings 1 to 3 |
| 2 | nit (latent) | A stored `cannibalised` outcome counts as reaching New Eden; the candidate P branch is dead. | [a cannibalised Reactor is not an arrival](pc10-5-6/srvfix2.md#finding-2-a-cannibalised-reactor-is-not-an-arrival) (`1b181f0f3` → `c17318d57`); the dead P branch was deleted by srvfix2 review finding 5 |
| 3 | nit | A settled Station repeat is not durable. | [stays settled](pc10-5-6/srvfix2.md#finding-3-a-settled-station-repeat-stays-settled) (`86732f5b7` → `98e78d7c3`) |
| 4 | nit | Ring sabotage marks a ship that already reached New Eden by the Nebula as left behind. | [only ships still in play are left behind](pc10-5-6/srvfix2.md#finding-4-ring-sabotage-leaves-behind-only-ships-still-in-play) (`e9b00f519` → `facfa5a88`) |
| 5 | nit (client) | Saved candidate attempts refuse new choices after a group or GM-slot change with no Retry. | [an unrecoverable saved request no longer blocks](pc10-5-6/srvfix2.md#finding-5-a-saved-request-that-cant-be-recovered-here-doesnt-block-new-choices) (`330ece30b` → `885f5689f`); one assertion that pinned the defect was removed in the test commit, with its reason recorded there |
| 6 | nit | The Reactor admission note omits the pursuit-window and `requireUsableShip` refusals. | [admission record names them](pc10-5-6/srvfix2.md#finding-6-the-reactor-admission-record) (`a6acdafb3`, text only) |
| 7 | nit | A `vi.stubEnv` in `runtimeOptions.test.ts` runs after the import it should affect. | [the test imports the index fresh under the stub](pc10-5-6/srvfix2.md#finding-7-the-built-endpoint-check-runs-in-the-deployed-environment) (`e93eb7eee`, test only); the test name, threat-model anchors and digest are unchanged |

Unheld-craft parking outside Wolf finalization was noted as already filed (#611).

### srvfix2 review (`17b2f9c2b..eff4d759f`)

No blocker: two should-fix findings, one latent should-fix and four nits.
Repair lane: [srvfix3](pc10-5-6/srvfix3.md), all seven findings.

| # | Severity | Finding | Repair |
|---|---|---|---|
| 1 | should-fix | The settled-fleet debrief read ship groups from a session-root field production never writes, so every such ship fell into `fleet-1` and a split fleet's member lost its candidate section. | [groups from the fleet-group documents](pc10-5-6/srvfix3.md#finding-1-settled-fleet-debrief-groups-come-from-the-fleet-group-documents) (`77100c28a` → `78559767b`) |
| 2 | should-fix | A Nebula loss that settled the fleet named route O when no ship reached New Eden by the Nebula. | [names the real route](pc10-5-6/srvfix3.md#finding-2-a-nebula-loss-with-no-nebula-arrival-names-the-real-route) (`e85ac876c` → `cf0116f73`) |
| 3 | should-fix (latent) | Failed-jump adjudication and the emergency window could overwrite a frozen success. | [a damage ending is final](pc10-5-6/srvfix3.md#finding-3-a-damage-ending-is-final-over-pursuit-and-the-emergency-window) (`0083b8579` → `d9b3662ed`) |
| 4 | nit | Damage and maintenance settled-fleet ledgers used the pre-damage population. | [post-damage population](pc10-5-6/srvfix3.md#finding-4-damage-and-maintenance-ledgers-use-the-post-damage-population) (`902a493fe` → `59a33a809`) |
| 5 | nit (latent) | The dead candidate P branch would commit total fleet loss on Station activation. | [branch deleted](pc10-5-6/srvfix3.md#finding-5-the-candidate-paths-dead-station-reactor-branch-is-deleted) (`088ed9c00` → `7f7785818`); two resolver tests that asserted the dead branch were retired in the test commit against named surviving tests, recorded there |
| 6 | nit (client) | A GM submitting in another group dropped a saved request it could still recover. | [kept across a group change](pc10-5-6/srvfix3.md#finding-6-a-gms-recoverable-request-is-kept-across-a-group-change) (`334a253b5` → `84096e0e5`) |
| 7 | nit | A recovery test's title no longer matched its assertions. | [title matches](pc10-5-6/srvfix3.md#finding-7-the-recovery-tests-title-matches-its-assertions) (`bbc071f69`, test only) |

srvfix3's own follow-up candidates (a Nebula O ending after an earlier Ring
crossing, and the remaining unreachable client P code) are listed under
[Follow-up tickets](#follow-up-tickets-for-the-next-batch).

### Final review (at `67f36c90a`)

The final independent risk review of the 0.5.89 candidate found no blocker.
Its five items were filed together as #618:

1. Should-fix, development builds and dev-server proofs only: under React
   StrictMode the unmount cancel added for client finding 3 cancels the
   station entry that the first mount started, and the re-run does not start
   a new one, on all three console routes. Production builds are unaffected.
   This probably explains the remaining 1-in-10 station-loss stall (#615).
2. Nit: pursuit-limit failure ledgers use the pre-hit population.
3. Nit: a facilitator's saved candidate request survives its group being
   merged away and then refuses every new choice.
4. Nit: #597's facilitator and escape cases lack tests, and the missing-seat
   repair branch claims for any role (unreachable today).
5. Nit: story 8's deliberate choice resets only when the notice kind changes,
   and any chooser link marks it.

### Independent typography review

Platform: macOS, Playwright 1.63.0, headless Chromium 153.0.8010.12, reduced
motion; 200% text means a 32px root font applied before first layout. Results
and screenshots for each pass stay in the session scratchpad
(`typography-0.5.89/`), outside the repository.

| Pass | Candidate | Built dist tree | Verdict |
|---|---|---|---|
| First review | `7735e2026` | `02cf80322ba05dfb` | did not pass: F1, F2, F4, L1, L2; pre-existing F3 and P1 |
| Recheck | `dc953fb68` | `badb1752981adf86` | did not pass: R1 |
| Final recheck | `75c1a44f5` | `8ac7fbfe7bf2dcd8` | passed |

| Finding | Problem | Repair |
|---|---|---|
| F1 | The debrief split words and survivor numbers on phones at 200% text. | [insets capped, counts kept whole](pc10-5-6/typofix.md#f1-debrief-splits-words-and-survivor-numbers-on-phones-at-200-text) (`7743cd9fb` → `46b459be5`); other dialogs are #617 |
| F2 | The Commissar target-ship variant scrolled sideways at 320 px. | [one-column specification list and a fitted select](pc10-5-6/typofix.md#f2-commissar-target-ship-variant-scrolls-sideways-at-320-with-200-text) (`d12e89237`, `500b68da3` → `aa65ba4d6`, `fcc595239`) |
| F4 | The candidate preparation panel split words at 320 px. | [insets and text capped](pc10-5-6/typofix.md#f4-candidate-preparation-panel-splits-words-at-320-with-200-text) (`30f1a6f57`, `ca3503735` → `7126e454c`) |
| L1 | The debrief reading window was tight at 844×390. | [Continue's bands capped](pc10-5-6/typofix.md#l1-debrief-reading-window-is-tight-at-844390-with-200-text) (`6f25327ac` → `e3f170520`) |
| L2 | The GM heading "Secret roll // facilitator only" split at 320 px. | [insets capped](pc10-5-6/typofix.md#l2-gm-heading-secret-roll--facilitator-only-splits-at-320-with-200-text) (`30f1a6f57` → `114f0f671`) |
| R1 | F1's capped inset clipped the debrief's route step numbers. | [numbers placed inside each step](pc10-5-6/typofix.md#r1-debrief-route-step-numbers-clipped-with-200-text-lane-typofix2) (`cf44b313d`, `71d4cecf6` → `266990f60`) |
| F3 | Pre-existing in 0.5.88: the AEGIS jump drive and console workspace clip controls and readouts at 1440×900 with 200% text. | not repaired; #614 |
| P1 | Pre-existing in 0.5.88: Apple platforms render the monospace stack in Courier, a path the Linux CI gate never measures. | not repaired; #614 |

Every repair is CSS only and leaves default-text screenshots byte-identical.

### Governance verdict

The only threat-model change in the batch is server finding 12's
`security/threat-model.json` evidence binding: the new built-endpoint test was
added to the `testChecks` of `CALLABLE_APPCHECK` and `CALLABLE_INSTANCE_CAP`,
and `CONTROL_EVIDENCE_CONTRACT_SHA256` in `scripts/validate-threat-model.mjs`
was re-recorded from `41d5d35a…` to `01a653b2…` (commit `41efb082f`). No
source anchor, control id or mode changed, and `npm run security:threat-model`
passes. The follow-up review approved this governance change. Later lanes
left the threat model alone: srvfix2 finding 7 kept the cited test name, and
session2 states its anchors are untouched.

## Native proof runs

All runs were local emulator runs with the compiled Functions; none is
deployed or production gameplay, and none exercised App Check. Evidence JSON
and screenshots stay in the session scratchpad, outside the repository.

| Proof | Lane | Emulator row | Accounts and browsers | Runs |
|---|---|---|---|---|
| Station arrival to closed debrief, `scripts/test-pc10-5-station.emulator.mjs` | [station3](pc10-5-6/station3.md#v3-118-station-arrival-to-debrief-proof-and-the-harness-callable) | 8 (Auth 9179, Functions 5081, Firestore 8160, Vite 5181) | 12 Auth accounts: facilitator and the printed 11-player roles (no Dione). Browser members Shepherd Scientist and Admiral in installed Chrome 158 headless, two contexts at 390×844 with reduced motion; six HTTP actors with their own tokens | r1 passed first time on clean `ea8640c6d`, 176 callable calls, no prepared step |
| Same script, earlier runner | [station2](pc10-5-6/station2.md#native-proof-station-arrival-to-the-closed-debrief) | 14 | Same cohort | r6 passed with a prepared liberation (superseded by station3 r1); d1, d2, r1–r5 kept with their causes |
| Ring V1, `scripts/test-pc10-6-ring-v1.emulator.mjs` | [ring2](pc10-5-6/ring2.md#v1-116-ring-end-to-debrief-native-proof) | 2 | Two Playwright Chromium contexts (Shepherd Scientist, Shepherd Engineer) joined through the landing page; one HTTP GM; seven HTTP crew of the 9-player roster | Run 8 passed on clean `2668a3768` (each browser needed one reload); runs 1–7 kept failed or dirty |
| Ring V1, no reload | [ring3](pc10-5-6/ring3.md#590-a-candidate-reveal-reaches-an-open-player-page-without-a-reload) | 4 | Same cohort | Accepted run 3 on `a6e9648bd`; runs 4–6 passed after later merges; diagnostic run and run 1 kept |
| Ring V1, no Refresh | [ring4](pc10-5-6/ring4.md#602-an-open-candidate-panel-shows-another-crew-members-contribution-without-a-refresh) | 3 | Same cohort | Runs 1 and 2 passed; accepted run 2 on `3d7cfff48` |
| Ring contention and passage recovery, `functions/src/candidatePathsCallable.emulator.test.ts` | [ring](pc10-5-6/ring.md#r13-220), [ring2](pc10-5-6/ring2.md#y13-257-recover-committed-ring-passage) | 10, then 2 | Firestore emulator, callable actors | 4/4, then 5/5 |
| Nebula, `npm run test:pc10-6:nebula` | [nebula](pc10-5-6/nebula.md#y22-259), [nebula2](pc10-5-6/nebula2.md#nebula-endings-through-the-terminal-debrief) | 11, then 3 (Firestore only) | Compiled handlers in-process, real server die; no Auth or Functions emulator, no browser | 1/1 twice, then 1/1 with the debrief ending |
| Terminal and recovery suites, `scripts/test-pc10-3-projection-reconnect.emulator.mjs` (total loss, pursuit, arrest, ruling, candidate ending) | [terminal](pc10-5-6/terminal.md#f11-119) | 1 | Returning actor on the app's own client stack; other actors over HTTP with Auth-emulator tokens | Each emulator file 3/3 |
| Closed debrief reconnect, `debriefProjectionReconnect.emulator.test.ts` | [debrief](pc10-5-6/debrief.md#e22-238) | Row with Functions port 5121 | Returning member on the app's client stack | 2/2 |
| Total-loss regression after #604 | [nebula7](pc10-5-6/nebula7.md#checks) | 5 | As the terminal suite | 3/3 |
| Station loss and role reassignment (real Chrome members) | [session](pc10-5-6/session.md#repeated-proof-runs) | 7 | Real Chrome members, real callables | At `ba40d4a3e`: role reassignment 10/10, station loss 7/10 (superseded by session2's final series) |
| Station loss and role reassignment, final head, `scripts/test-pc10-3-station-loss.emulator.mjs` and `scripts/test-pc10-3-role-reassignment.emulator.mjs` | [session2](pc10-5-6/session2.md#repeated-proof-runs) | 11 (row 1 before it) | Real Chrome members, real callables; a watchdog counts a run hung in teardown as a tooling failure | 10 consecutive runs of each on `2bf055945` (contains integration `7735e2026`): station loss 9/10 (Wing Commander 10/10, uncast Scientist 10/10, Quellon reselect 9/10; run 9 stalled), role reassignment 10/10, no teardown hang. Earlier batches on `fad905ead` (station loss 7/10) and `3b2968abd` (station loss 6/8 plus 2 hangs; role reassignment 8/8 plus 2 tooling failures) kept |
| Attack reconnect, unheld craft, station loss | [attack](pc10-5-6/attack.md#emulator-proof) | 2 | Two real Chrome members (Executive Officer, Wing Commander) for attack reconnect; no browser for the unheld-craft proof | Unheld craft: red on base, green on fixed and merged heads. Attack reconnect 8/10 then 9/10, no stall. Station loss 7/10 |
| Mission privacy, `scripts/test-pc10-3-mission-privacy.emulator.mjs` | [session](pc10-5-6/session.md#q32-270) | 7 | Compiled callables, real rules | 4/4 |
| Rules suite, `npm run test:rules` | [srvfix](pc10-5-6/srvfix.md#checks) | 10 | Rules emulator | 7 files, 185 pass |

## Recorded assumptions

Fail-closed readings taken where the rules source was silent. Each lane file
holds the full wording.

- **Station.** Liberation is recorded on server state and belongs to the
  group that destroyed the last Wolf ([station](pc10-5-6/station.md#a21-232)).
  A malformed Station record does not block movement; a cannibalised ship can
  no longer move, jump or use its consoles, and its crew stay
  ([station2](pc10-5-6/station2.md#assumptions)). Surviving Station Wolves
  keep their damage between same-cycle repeats; ordinary attacks start
  undamaged ([station3](pc10-5-6/station3.md#assumptions)). A group that left
  play never gets its pending Station repeat
  ([srvfix](pc10-5-6/srvfix.md#assumptions-fail-closed)).
- **Endings and recovery.** The ending shape follows the preserved candidate's;
  reload recovery is per tab
  ([station-recovery](pc10-5-6/station-recovery.md#assumptions-fail-closed-readings)).
  The original GM keeps the facilitator audit after closure, members never see
  group ids or GM-audience entries, and closing does not disconnect anyone
  ([debrief](pc10-5-6/debrief.md#assumptions-fail-closed-choices)).
  A settled fleet's success names its earliest arrival's route, and a settled
  fleet that reached nowhere ends as total fleet loss
  ([srvfix2](pc10-5-6/srvfix2.md#assumptions-fail-closed)); a ship's debrief
  group is its current fleet group, and a Nebula ending with a Nebula arrival
  keeps code O ([srvfix3](pc10-5-6/srvfix3.md#assumptions-fail-closed)).
- **Ring.** With no ending handler a settling action fails closed; a fresh
  request for a crossed ship follows the shared receipt order
  ([ring](pc10-5-6/ring.md#assumptions), [ring2](pc10-5-6/ring2.md#assumptions)).
  A left-behind ship did not reach New Eden and its population is lost
  ([ring3](pc10-5-6/ring3.md#assumptions)). A consumed shuttle is left out of
  the GM's security-team list ([ring4](pc10-5-6/ring4.md#assumptions)).
- **Nebula.** A damaged Jump Drive cannot attempt the long jump; a lost ship
  goes with all hands and its stores; the edition is public configuration and
  locks at the first committed long jump
  ([nebula](pc10-5-6/nebula.md#assumptions-fail-closed),
  [nebula2](pc10-5-6/nebula2.md#assumptions-fail-closed),
  [nebula5](pc10-5-6/nebula5.md#assumptions-fail-closed)).
- **Ships out of play.** A ship that reached New Eden takes no action, is no
  Wolf target and receives nothing from other players; facilitator corrections
  stay available ([nebula3](pc10-5-6/nebula3.md#assumptions-fail-closed)). An
  attack keeps the target ring it was declared with, and pending deliveries
  are refused rather than withdrawn ([nebula4](pc10-5-6/nebula4.md#assumptions-fail-closed)).
  No shuttle docks at a closed ship, and the facilitator delivers a mission's
  rewards only when every leader choice is closed
  ([nebula6](pc10-5-6/nebula6.md#assumptions-fail-closed)). A group with no
  ship in play holds its pursuit, whether its ships are closed, destroyed or
  both; a malformed closure gives no relief
  ([nebula7](pc10-5-6/nebula7.md#assumptions-fail-closed),
  [srvfix](pc10-5-6/srvfix.md#assumptions-fail-closed)). A Reactor ship counts
  as settled, not as an arrival.
- **Wolf attacks.** An unheld craft at a destroyed host parks on the nearest
  living ship of its group (PC10.5-596-A1); missing Dione maintenance means the
  Maliades is uncharged (PC10.5-596-A2) ([attack](pc10-5-6/attack.md#assumptions)).
  Only the server's automatic `unavailable` launch records for a different
  source are ignored by the staleness check
  ([station3](pc10-5-6/station3.md#assumptions), server finding 14).
- **Returning players and terminal recovery.** Owner decisions 1–3 of #461
  stay at their fail-closed defaults; a queued action is judged at the moment
  the server answered again; station entry tries for 30 s and 4 attempts
  ([session](pc10-5-6/session.md#assumptions)). Only a member's own seat
  pointer makes an open seat theirs, a facilitator release of a live member is
  not undone, a GM never reclaims a player seat, and a live server snapshot
  counts as the connection returning ([session2](pc10-5-6/session2.md#assumptions)).
  The F3A next legal action is the
  facilitator's superseding call; the F3.2 deadline is the deadline cycle's
  Team Phase end ([terminal](pc10-5-6/terminal.md#assumptions-fail-closed-choices)).
  A refused retry of a request that had actually committed clears its saved
  copy ([clientfix](pc10-5-6/clientfix.md#finding-1-a-refused-candidate-action-locked-the-player-out-of-ring-choices)).

### Owner policy questions

Recorded only; behaviour is unchanged until the owner rules.

1. Station activation ends the game for every fleet group at once, while Ring
   and Nebula endings wait for every vessel to settle
   ([srvfix](pc10-5-6/srvfix.md#owner-policy-questions-recorded-only-behaviour-unchanged)).
2. The facilitator's drop-off may deliver to a ship in another fleet group;
   only the order was changed (server finding 10).
3. #461 owner decision 1 (players never learn the secret roll after
   resolution, Q3.2 story 39) is still provisional; decisions 2 (no new
   stale-reply envelopes) and 3 (fleet-split jump log unchanged) stand at
   their defaults ([session](pc10-5-6/session.md#unresolved-461-stories)).
4. Which reading wins when resume, rejoin by code and the heartbeat disagree
   on an open seat (#461 stories 45–47) became #597, built with the
   fail-closed rule above ([session2](pc10-5-6/session2.md#597-resume-rejoin-and-heartbeat-agree-on-an-open-seat)).
   Whether every facilitator release should also clear a stale holder's seat
   pointer is still open (#615).
5. Whether people aboard a Reactor ship count as survivors if the Station
   never activates has no recorded rule (follow-up #609).

## Follow-up tickets for the next batch

Filed on GitHub during the batch; none is built here. Titles are as on
GitHub without their `Candidate:` prefix.

| Issue | Title | Source |
|---|---|---|
| #605 | Every resolved mission can finish its drop-off, and the battle table follows the rules for arrived ships | [nebula6](pc10-5-6/nebula6.md#assumptions-fail-closed) |
| #606 | An edition change reaches open panels, and boarding after a Ring repair is proven natively | [ring4](pc10-5-6/ring4.md#assumptions) |
| #607 | The pursuit emergency window and destroyed groups follow one recorded rule | [nebula7](pc10-5-6/nebula7.md#follow-up-candidates-not-filed); both halves repaired by server findings 2 and 3 in this batch, so it may close on that evidence |
| #608 | Early Cloud Task deliveries retry quietly, and Station fighter launches are proven natively | station3 native run |
| #609 | A mixed-route ending explains every route, and Reactor ships are counted by a recorded rule | [srvfix finding 1](pc10-5-6/srvfix.md#finding-1-one-fleet-settlement-rule-for-every-route) |
| #610 | A reconnected Executive Officer always sees the locked hit slots, and proof teardown is bounded | [attack](pc10-5-6/attack.md#emulator-proof) |
| #611 | Every ship destruction path handles unheld craft and shows the facilitator any blocker | [attack](pc10-5-6/attack.md#unresolved-acceptance-and-limits) |
| #612 | The Roles screen's nation line has readable contrast and its search hint fits at 200% text | [polish](pc10-5-6/polish.md#roles-screen-console-scrolled-sideways-at-320-px-with-200-text) |
| #613 | Settled-fleet debriefs show their rolls, loss ledgers use current population, and dead Station path code goes | [srvfix2 finding 1](pc10-5-6/srvfix2.md#finding-1-a-fully-settled-fleet-ends-wherever-its-last-ship-settles); its population and dead-code items were repaired by srvfix3 findings 4 and 5, so it may narrow to the rolls |
| #614 | The AEGIS jump drive fits 200% text on desktop, and Apple platforms get a deliberate monospace | [typography review](#independent-typography-review) F3 and P1, both pre-existing in 0.5.88 |
| #615 | A reselect racing a resume never stalls, closed sessions refuse presence, and a release clears the seat pointer | [session2](pc10-5-6/session2.md#follow-ups); the final review attributes the stall to #618's StrictMode item |
| #616 | Expired facilitator text returns to its form, and emulator rows prune removed worktrees | [session2](pc10-5-6/session2.md#follow-ups) |
| #617 | Every dialog and ship route keeps whole words at 200% text on phones | [typofix F1](pc10-5-6/typofix.md#f1-debrief-splits-words-and-survivor-numbers-on-phones-at-200-text) |
| #618 | Station entry survives React StrictMode, and the final review's session nits are closed | [final review](#final-review-at-67f36c90a) |

The session listener's handling of `permission-denied`
([session-listeners](pc10-5-6/session-listeners.md#follow-up-the-session-listener-never-clears-on-permission-denied))
needs no ticket: session2 found it already met and proved it
([session2](pc10-5-6/session2.md#session-listener-permission-denied--not-found-2026-11-18-comment-item-1)).
Lane follow-ups not yet filed: the empty `serverState/navigation` record and
the member projection's vessel list ([terminal](pc10-5-6/terminal.md#follow-ups-not-filed)),
a Nebula O ending after an earlier Ring crossing and the remaining
unreachable client P code ([srvfix3](pc10-5-6/srvfix3.md#follow-up-candidates)),
and the pre-existing unit failures and load-flaky test session2 noted
([session2](pc10-5-6/session2.md#follow-ups)).

## Deployment verified

- PR #619 merged to `main` as `0455e1e20` on 2026-12-01 at 19:29 UTC. Its
  `verify` job passed after one test-only fix (`a4b8362e4`, a frozen clock for
  the reconnect-window expiry test); `closing-keywords` and `deploy-targets`
  passed.
- The Deploy workflow (run 46727017189) completed successfully for
  `0455e1e20` at 20:05 UTC. It reused CI's verification of the identical tree.
- The live `build-version.json` at `dow-new-eden-console.web.app` reports
  `0.5.89`.
- Closed on this evidence, each with a comment pointing here:
  - 38 refinement children: PT2C.1–4, A1.1–A2.3, E1.1–E2.2, Y3.1–3, R1.1–R2.3,
    N1.1–N2.2, Y1.1–3, Y2.1–2, F3.1, F3.2, L2.3, L2.4, T2.2 and Q3.2.
  - 25 candidates: #577, #578, #580–#588, #590–#595 and #597–#604.
  - 17 briefs, closed through the tracker: #91–#98, #104–#106, #116, #118–#121
    and #134.
- Left open with their gaps:
  - L1.4 #242 and T2.1 #252 (station loss 9 of 10; #615, #618);
  - L2.2 #244 (#610);
  - L3.1 #247 (not worked; it is in the PC10.7 + PC10.8 batch);
  - #589 (the chunk did not shrink);
  - #596 (no 10 consecutive clean runs; #610, #611);
  - #461 (stories 39, 48–51, 55–56 and 58 are not done);
  - V2 #117 (PC10.8), PT2 #135 (its checks are not wired into CI), and the
    PC10.3 parent briefs L1 #99, L2 #100, L3 #101, T2 #103 and Q3 #109.
- Prompt status: P550–P559 meet their acceptance now that this deployment is
  verified. Moving them to done changes the catalog from 704 to 714 of 751, so
  the move is recorded with the next player-facing release's changelog entry
  and its pinned-count test updates, not against the shipped 0.5.89 entry.
  P544–P549, P563–P566, P619 and P647 wait on P541 (partial); P648 waits on
  V2, P649 on PT2, P650 on P565, and P651 on all of them.
