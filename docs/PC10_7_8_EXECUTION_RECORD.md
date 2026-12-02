# PC10.7 + PC10.8 execution record — Complete Base game, Complete Capybara game and Nebula ending

Integration branch `integration/pc10-7-8-20261201` (base: the 0.5.89
candidate `90294d47d`); this record was written against integration tip
`a687a96e4`, the 0.5.90 candidate with the #628 Battle Sheet change. The
release version and its changelog entry were set by the orchestrator
(`2301659ae`, and the #628 line in `cfeba8585`).
Activation: [PRODUCT_MILESTONES.md](PRODUCT_MILESTONES.md#pc107-and-pc108-execution-activated-together--2026-12-01).
GitHub issues remain the authority for each brief's and child's definition and
state; this record holds the evidence that does not fit an issue comment.

Each lane wrote its own evidence file under [pc10-7-8/](pc10-7-8/), one `##`
heading per ticket. The independent review findings files, the typography
review's screenshots and every run's evidence JSON are session working files
outside the repository; their findings and repairs are summarised under
[Independent review](#independent-review). Evidence is local (callable and
domain tests with Firestore doubles, the rules emulator, Auth, Functions and
Firestore emulator runs, unit and UI tests, headless rendered checks and real
Chrome members on the Vite dev server) unless stated otherwise. CI, deployment
and live-site gameplay are reported under [Deployment verified](#deployment-verified).

## What players get

- **A full Base game and a full Capybara game.** Each plays from setup through
  maintenance, jumps, scouting, a mission, Wolf attacks and the ending to an
  explained debrief, in one session. The Capybara game continues to the Deep
  Nebula: one ship is lost there and the rest reach New Eden.
- **Pursuit follows the rules.** A fleet group's score changes once per jump,
  by how far the group has moved from 0000, so a fleet that lingers or falls
  back is caught up. A rise to 10 always gives the facilitator the emergency
  decision, whether it comes from a jump, a failed jump or a facilitator move,
  and a ship that already jumped that cycle can still take the emergency jump.
- **The Admiral operates the AEGIS Battle Sheet when no Executive Officer is
  seated.** At 8–12, 14 and 16 players, or whenever that seat is empty, the
  Admiral fires the AEGIS weapons, uses Command and Control and enriched
  warheads, and takes the AEGIS boarding reroll. This is the owner's decision
  of 2026-12-01.
- **Wolf attacks that cannot continue say why.** The facilitator sees a hold
  with its cause and a remedy that works during the attack. The dice already
  drawn are kept, so fixing the cause never rolls them again. A craft aboard a
  destroyed ship parks on the nearest surviving ship of its fleet group, and a
  ship lost in the Nebula no longer strands its craft.
- **Endings explain every route.** An ending reached by the Ring and the Nebula
  explains both, with each crew's results and the facilitator's dice. People
  who gave their Reactor to a Station that never came online are counted as
  stranded.
- **Mission rewards always reach a ship.** The facilitator can deliver a
  reward when the leader has no ship left to take it, including when every
  drop-off ship has moved away.
- **Returning players get back in.** Station entry works under every console
  route, the station chooser's other links work while a station-loss notice is
  shown, and a facilitator release clears the old seat. A reconnected
  Executive Officer always sees the locked hit slots.
- **Base games count their own survivors.** A Base game no longer adds the
  expansion Capybara's 20,000 survivors to its fleet report.
- **Easier reading.** Console text uses a deliberate monospace on Apple
  devices, faction blue text is easier to read, and dialogs, the Roles screen
  and the AEGIS console fit enlarged text.

## Acceptance matrix

Verdicts are met, partly met or not met. "Met" is at the evidence class named
in the lane file; its limits are stated there and summarised in the last column.

### PC10.7 children

All eleven are one Base game or the sparse runner's sessions, each in fresh
sessions with nothing stitched. The full-table game ran before the pursuit
change (#626) and the Battle Sheet change (#628); see
[Native proof runs](#native-proof-runs) for the rerun on the candidate.

| Ticket | Title | Verdict | Evidence | Gap or note |
|---|---|---|---|---|
| G1.1 #322 | Start the authentic Base full table | met | [base.md](pc10-7-8/base.md#g11-322-start-the-authentic-base-full-table) | 13 players, the smallest printed table where every battle-table choice had an owner before #628. |
| G1.2 #323 | Complete Base maintenance in that session | met | [base.md](pc10-7-8/base.md#g12-323-complete-base-maintenance-in-that-session) | Six cycles by each ship's own crew. |
| G1.3 #324 | Complete the Base jump in that session | met | [base.md](pc10-7-8/base.md#g13-324-complete-the-base-jump-in-that-session) | Includes a failed jump the facilitator ruled. |
| G1.4 #325 | Complete Base scouting in that session | met | [base.md](pc10-7-8/base.md#g14-325-complete-base-scouting-in-that-session) | |
| G1.5 #326 | Complete the Base mission in that session | met | [base.md](pc10-7-8/base.md#g15-326-complete-the-base-mission-in-that-session) | |
| G2.1 #327 | Complete Base combat in that session | met | [base.md](pc10-7-8/base.md#g21-327-complete-base-combat-in-that-session) | Two attacks; two ships destroyed in the second. |
| G2.2 #328 | Complete Base deduction in that session | met | [base.md](pc10-7-8/base.md#g22-328-complete-base-deduction-in-that-session) | The Wolf clue rolled "nothing", so no clue reached a player. |
| G2.3 #329 | Complete the Base crisis in that session | met | [base.md](pc10-7-8/base.md#g23-329-complete-the-base-crisis-in-that-session) | |
| G2.4 #330 | Finish that Base game through debrief | met | [base.md](pc10-7-8/base.md#g24-330-finish-that-base-game-through-debrief) | Final-cycle ending, closed and reread. |
| G3.1 #331 | Qualify Base sparse-roster continuation | met | [base2.md](pc10-7-8/base2.md#g31-331-qualify-base-sparse-roster-continuation) | Played to Cycle 2 maintenance, not to an ending. Found and repaired a boarding stall for unplaced Union craft (`da7a4fea2` → `3004e85b0`). |
| G3.2 #332 | Qualify remaining Base role and draft recovery | met | [base2.md](pc10-7-8/base2.md#g32-332-qualify-remaining-base-role-and-draft-recovery) | Native dropout of the P.D.F. relay draft and the union console; the L/T proofs are retained. |
| G3.3 #333 | Qualify optional-GM Base mutation races | met | [base2.md](pc10-7-8/base2.md#g33-333-qualify-optional-gm-base-mutation-races) | Mutiny and failed-jump races did not arise in the run. |

### PC10.8 children

| Ticket | Title | Verdict | Evidence | Gap or note |
|---|---|---|---|---|
| C4A.1 #303 | Start the authentic Capybara full table | met | [capy.md](pc10-7-8/capy.md#c4a1-303) | 20 core roles, a claimed Press Officer and two facilitators. |
| C4A.2 #304 | Complete Capybara maintenance in that session | met | [capy.md](pc10-7-8/capy.md#c4a2-304) | |
| C4A.3 #305 | Complete Capybara production in that session | met | [capy.md](pc10-7-8/capy.md#c4a3-305) | |
| C4A.4 #306 | Complete the required Capybara bay operation | met | [capy.md](pc10-7-8/capy.md#c4a4-306) | Met on the reading that the charged Fighter Bays launching at the combat table is the bay operation (accepted as an assumption). |
| C4B.1 #307 | Use Macaw in the retained Capybara session | met | [capy.md](pc10-7-8/capy.md#c4b1-307) | Consent went stale once and was re-proposed (#623). |
| C4B.2 #308 | Use Boa in the retained Capybara session | met | [capy.md](pc10-7-8/capy.md#c4b2-308) | Recycling was refused truthfully for lack of fuel (owner question below). |
| C4B.3 #309 | Use Scrap in the retained Capybara session | met | [capy.md](pc10-7-8/capy.md#c4b3-309) | |
| C4B.4 #310 | Complete the Capybara mission composition | met | [capy.md](pc10-7-8/capy.md#c4b4-310) | |
| C4.1 #311 | Complete Capybara targeting and combat | met | [capy.md](pc10-7-8/capy.md#c41-311) | Found and repaired a Maliades retry refusal (`5a8709051` → `332a1f5e7`). |
| C4.2 #312 | Complete the Capybara jump | met | [capy.md](pc10-7-8/capy.md#c42-312) | In the accepted run the Capybara's drive was damaged, so the ships that could jump did; earlier run r2 shows the Capybara's own second jump. Accepted as an assumption. |
| C4.3 #313 | Reconnect the retained Capybara game | met | [capy.md](pc10-7-8/capy.md#c43-313) | |
| C4.4 #314 | Reconcile the complete Capybara vertical proof | met | [capy.md](pc10-7-8/capy.md#c44-314) | Run r6; replayed again as the prefix of capy2's r2. |
| H1 #125 | Expansion full-table setup and Scrap loop | met | [capy2.md](pc10-7-8/capy2.md#h1-125) | |
| H2 #126 | Expansion combat, jump and candidate path | met | [capy2.md](pc10-7-8/capy2.md#h2-126) | The facilitator topped up fuel, food and water and repaired drives with the ordinary GM controls (57 recorded uses); a reviewer may judge this too heavy. |
| V2 #117 | Nebula loss and success proof | met | [capy2.md](pc10-7-8/capy2.md#v2-117) | Found and repaired a Nebula loss that stranded docked craft (`04db2ad16` → `1d30da6e3`). |
| H3.1 #334 | Qualify expansion sparse-roster continuation | met | [capy2.md](pc10-7-8/capy2.md#h31-334) | Four-player table and a zero-occupied table. |
| H3.2 #335 | Qualify remaining expansion role and clock recovery | met | [capy2.md](pc10-7-8/capy2.md#h32-335) | |
| H3.3 #336 | Qualify optional-GM expansion mutation races | met | [capy2.md](pc10-7-8/capy2.md#h33-336) | |
| C5.1 #315 | Isolate base and expansion roles | met at the test boundary | [capy2.md](pc10-7-8/capy2.md#c51-315) | Unit, callable and rules evidence plus an authenticated read pair; no played isolation scenario. |
| C5.2 #316 | Isolate base and expansion stores and damage | met at the test boundary | [capy2.md](pc10-7-8/capy2.md#c52-316) | Found and repaired the Base survivor count (`5aa8fe229` → `2ab772695`), player-facing. |
| C5.3 #317 | Isolate base and expansion jumps | met at the test boundary | [capy2.md](pc10-7-8/capy2.md#c53-317) | The small-ship jump harness stubs one of the two mode guards. |
| C5.4 #318 | Isolate base and expansion targeting and craft | met at the test boundary | [capy2.md](pc10-7-8/capy2.md#c54-318) | Existing evidence plus the read pair. |
| C5.5 #319 | Keep optional observers outside roster math | met at the test boundary | [capy2.md](pc10-7-8/capy2.md#c55-319) | |

P585, which C5 serves, still asks for the isolation to be shown in played
gameplay: a Base session and an expansion session with Press toggles and extra
facilitators. That played scenario is owed
([capy2](pc10-7-8/capy2.md#c5-unresolved-acceptance-and-limits)).

### PC10.3 leftovers

| Ticket | Title | Verdict | Evidence | Gap or note |
|---|---|---|---|---|
| L1.4 #242 | Recover station loss with a safe draft | met | [sessfix.md](pc10-7-8/sessfix.md#verdict-for-l14-242-and-t21-252) | Station loss 10 of 10 on the merged tip; with two earlier batches 28 of 30, and neither failure was a stall. b2clientfix reran it 3 of 3 twice after its repairs. |
| T2.1 #252 | Recover a stale action after station loss | met | [sessfix.md](pc10-7-8/sessfix.md#verdict-for-l14-242-and-t21-252) | Shares the station-loss series above. |
| T2.2 #253 | Recover a stale action after roster change | met | [sessfix.md](pc10-7-8/sessfix.md#repeated-proof-runs-l14-242-t21-252-t22-253) | Role reassignment 10 of 10 twice. Already closed after the previous batch. |
| L2.2 #244 | Refresh attack projection on reconnect | met | [attack2.md](pc10-7-8/attack2.md#l22-244-refresh-attack-projection-on-reconnect) | Story 42 passed 20 of 20, then 10 of 10 on a later tip. |
| L3.1 #247 | Complete the remaining role dropout checks | met | [sessfix.md](pc10-7-8/sessfix.md#l31-247-complete-the-remaining-role-dropout-checks), [attack2.md](pc10-7-8/attack2.md#l31-247-complete-the-remaining-role-dropout-checks) | The P.D.F., cargo and union cases are route tests, not emulator or browser runs. |

### Candidates built in this batch

#626, #627 and #628 were filed by lane `pursuit` from lane `base`'s
follow-ups, and #620–#622 from earlier lanes' follow-ups; all six were built
here. #607 and #616 were carried into the batch and not worked.

| Ticket | Title | Verdict | Evidence | Gap or note |
|---|---|---|---|---|
| #605 | Every resolved mission can finish its drop-off, and the battle table follows the rules for arrived ships | met | [endings.md](pc10-7-8/endings.md#605-every-resolved-mission-can-finish-its-drop-off-and-the-battle-table-follows-the-rules-for-arrived-ships) | The GM button for the moved-away case came with #620. No rendered viewport inspection; no new markup. |
| #606 | An edition change reaches open panels, and boarding after a Ring repair is proven natively | met | [craft.md](pc10-7-8/craft.md#606-an-edition-change-reaches-open-panels-and-boarding-after-a-ring-repair-is-proven-natively) | Endeavour research was a prepared input. |
| #608 | Early Cloud Task deliveries retry quietly, and Station fighter launches are proven natively | met | [craft.md](pc10-7-8/craft.md#608-early-cloud-task-deliveries-retry-quietly-and-station-fighter-launches-are-proven-natively) | How early individual deliveries arrived was not measured. |
| #609 | A mixed-route ending explains every route, and Reactor ships are counted by a recorded rule | met | [endings.md](pc10-7-8/endings.md#609-a-mixed-route-ending-explains-every-route-and-reactor-ships-are-counted-by-a-recorded-rule) | Callable evidence; no played mixed-route ending. |
| #610 | A reconnected Executive Officer always sees the locked hit slots, and proof teardown is bounded | met | [craft.md](pc10-7-8/craft.md#610-a-reconnected-executive-officer-always-sees-the-locked-hit-slots-and-proof-teardown-is-bounded), [attack2.md](pc10-7-8/attack2.md#610-a-reconnected-executive-officer-always-sees-the-locked-hit-slots) | Fix by craft; 20 of 20 and 10 of 10 natively by attack2. |
| #611 | Every ship destruction path handles unheld craft and shows the facilitator any blocker | met | [craft.md](pc10-7-8/craft.md#611-every-ship-destruction-path-handles-unheld-craft-and-shows-the-facilitator-any-blocker) | Reworked by five review findings (below). The native craft proof was not rerun after the parking record moved. Remaining cases are #624, #630, #632 and #633. |
| #612 | The Roles screen's nation line has readable contrast and its search hint fits at 200% text | met | [uinext.md](pc10-7-8/uinext.md#612-the-roles-screens-nation-line-has-readable-contrast-and-its-search-hint-fits-at-200-text) | The AEGIS console's blues followed in #621. |
| #613 | Settled-fleet debriefs show their rolls, loss ledgers use current population, and dead Station path code goes | partly met | [endings.md](pc10-7-8/endings.md#613-settled-fleet-debriefs-show-their-rolls-loss-ledgers-use-current-population-and-dead-station-path-code-goes) | Rolls, population and the server's dead Station code are done. The client's Station code went with #620 release 1; the server still sends the Station fields until #620 release 2. |
| #614 | The AEGIS jump drive fits 200% text on desktop, and Apple platforms get a deliberate monospace | met | [uinext.md](pc10-7-8/uinext.md#614-the-aegis-jump-drive-fits-200-text-on-desktop-and-apple-platforms-get-a-deliberate-monospace) | Safari was not rendered in the lane; the typography review's WebKit findings were repaired by typofix3, and the rest are #631. |
| #615 | A reselect racing a resume never stalls, closed sessions refuse presence, and a release clears the seat pointer | met | [sessfix.md](pc10-7-8/sessfix.md#615-a-reselect-racing-a-resume-never-stalls-closed-sessions-refuse-presence-a-release-clears-the-pointer) | The raced branch is proven at the route seam; no native run hit it. Client review findings 1–4 repaired it further. |
| #617 | Every dialog and ship route keeps whole words at 200% text on phones | partly met | [uinext.md](pc10-7-8/uinext.md#617-every-dialog-and-ship-route-keeps-whole-words-at-200-text-on-phones) | Every dialog a prepared session can open, and the Icebreaker route at 390, are met. Not checked: the candidate panel on its real route and the GM-only dialogs that need live GM authority (carried in #621). The Icebreaker route at 320 was repaired by #621. |
| #618 | Station entry survives React StrictMode, and the final review's session nits are closed | met | [sessfix.md](pc10-7-8/sessfix.md#618-station-entry-survives-react-strictmode-and-the-final-reviews-session-nits) | All five items. |
| #620 | The client stops carrying Station candidate code, and the GM sees the moved-away mission delivery | partly met | [misc.md](pc10-7-8/misc.md#620-the-client-stops-carrying-station-candidate-code-and-the-gm-sees-the-moved-away-mission-delivery) | Release 1 (the client) and the GM's moved-away delivery are built. Release 2, where the server stops sending the Station fields, is still to come. |
| #621 | AEGIS console blues pass contrast, and the Icebreaker route and GM dialogs fit 200% text | partly met | [misc.md](pc10-7-8/misc.md#621-aegis-console-blues-pass-contrast-and-the-icebreaker-route-fits-200-text) | Blues and the Icebreaker route at 320 are met. The GM DRADIS expanded view, the observer write confirmation and the candidate panel's real route were not checked; each gap is recorded with its reason. The lane's ticker gate was not proven under load; later lanes passed it. |
| #622 | Emulator rows own their Eventarc and Cloud Tasks ports, and resume does not contend with member reads | met | [misc.md](pc10-7-8/misc.md#622-emulator-rows-own-their-eventarc-and-cloud-tasks-ports-and-resume-doesnt-contend-with-member-reads) | The new heal timing ran once, not as a repeated batch. A worktree reconfiguring its own row is #625. |
| #626 | Pursuit changes once per fleet-group jump by the change in distance from 0000 | met | [pursuit.md](pc10-7-8/pursuit.md#626-pursuit-changes-once-per-fleet-group-jump-by-the-change-in-distance-from-0000) | Corrected by final review findings 3–6 and verification R3 and R6. Two readings are open owner questions. No full game was replayed in the lane. |
| #627 | The facilitator sees the real reason Command and Control was unavailable after targeting | met | [pursuit.md](pc10-7-8/pursuit.md#627-the-facilitator-sees-the-real-reason-command-and-control-was-unavailable-after-targeting) | The `undamaged` case is #629. |
| #628 | The Admiral operates the AEGIS Battle Sheet when no Executive Officer is seated | met (owner decision) | [battlesheet.md](pc10-7-8/battlesheet.md#628-the-admiral-operates-the-aegis-battle-sheet-when-no-executive-officer-is-seated), [bsfix.md](pc10-7-8/bsfix.md#r1-a-replacement-role-ends-aegis-battle-sheet-operation-and-ownership), [sparsefix.md](pc10-7-8/sparsefix.md) | Owner decision, option 1. A 12-player native attack and the 8-player Base sparse game with the Admiral as operator; the warhead purchase is proven by callable test only. The independent risk review's blocker and should-fixes were repaired by bsfix (below). |
| #634 | A replacement role ends a player's ownership of Wing Commander, PDF Colonel and Dione Engineer attack choices | met | [bsfix.md](pc10-7-8/bsfix.md#634-a-replacement-role-vacates-wing-commander-pdf-colonel-and-dione-engineer-choices) | Found by the #628 risk review; one failing test per owner. The same shared check covers the escort, fighter range and Ace source-commander paths ([bsfix2](pc10-7-8/bsfix2.md#shared-owner-predicate-escort-range-coverage), [bsfix3](pc10-7-8/bsfix3.md#re-roled-owner-coverage-fighter-range-and-ace-source-commander)). |
| #636 | The Wolf Commander targeting panel fits phones at enlarged text | met | [typofix5.md](pc10-7-8/typofix5.md#636-wolf-commander-targeting-panel-at-enlarged-text) | Found by typofix4. Also removes a 5 px sideways scroll the role brief already had at 320 px with default text. |
| #637 | Facilitator Wolf attack preparation labels wrap between words at enlarged text | met | [typofix5.md](pc10-7-8/typofix5.md#637-facilitator-wolf-attack-preparation-words-at-enlarged-text) | Found by typofix4. Slash compounds such as "Engineering/service" still break at the slash, which the existing checks accept. |
| #638 | A re-roled custody holder no longer holds a Wolf range open for Highwall or Boa | met | [bsfix2.md](pc10-7-8/bsfix2.md#638-a-re-roled-highwall-or-boa-custody-holder-no-longer-holds-a-wolf-range-open) | Found by the risk recheck; verified independently. |
| #640 | A Wolf range waits on a support craft's holder only while they hold its owner console | met | [bsfix3.md](pc10-7-8/bsfix3.md#640-a-wolf-range-waits-on-a-support-craft-holder-only-while-bound-to-its-owner-console) | Found by the verification of bsfix2; verified independently. |
| #641 | Facilitator voting, Wolf Cult and New Eden headings wrap between words at enlarged text | met | [typofix6.md](pc10-7-8/typofix6.md#641-facilitator-election-wolf-cult-and-new-eden-headings-at-enlarged-text) | Found by the typography recheck. The section-title cap also covers GM titles the issue did not name. |
| #642 | The facilitator's election workspace is styled on a fresh /gm load | met | [uifix7.md](pc10-7-8/uifix7.md#642-the-facilitators-election-workspace-is-styled-on-a-fresh-gm-load) | Found by typofix6. One shared stylesheet; `/election` screenshots byte-identical. |
| #643 | Battle Sheet range target labels cause no sideways scroll in Safari at enlarged text | met | [uifix7.md](pc10-7-8/uifix7.md#643-battle-sheet-range-target-labels-cause-no-sideways-scroll-in-safari) | The cause was the range hit selects, on the real route as well as the harness. Its real-WebKit check runs only where WebKit is installed. |
| #650 | The facilitator's election workspace fits phones at enlarged text, with its checkbox beside its label | met | [uifix8.md](pc10-7-8/uifix8.md#650-the-facilitators-election-workspace-fits-phones-at-enlarged-text-with-its-checkbox-beside-its-label) | Found by uifix7. Phones get a custom select that wraps its chosen text; desktop keeps the native select. Later election states are #652. |
| #530 | A full npm test passes under load with no ignored timeouts | partly met | [infra.md](pc10-7-8/infra.md#530-a-full-npm-test-passes-under-load) | Two clean full runs, but at a median load of about 30, not 40 to 60; the last run in that band failed one facilitator console test. The synchronous-script guard is only partly met. |
| #522 | Shared server abilities and Scientist checks are defined once | partly met | [infra.md](pc10-7-8/infra.md#522-shared-server-abilities-and-scientist-checks-are-defined-once) | The two Repair Drone callables and the two console-repair callables stay separate, because their authorization differs. |

## Parent briefs and prompts

Each brief's children come from
[EXECUTION_REFINEMENTS_20261028.md](tracker/EXECUTION_REFINEMENTS_20261028.md)
and its prompt scope from the brief file. "Atomic" briefs are their own single
child. Completion in the prompt catalog is unchanged by this record.

| Brief | Title | Prompt scope | Children | Every child met? |
|---|---|---|---|---|
| [G1](pc10-tickets/47-g1.md) #122 | Base-game authentic setup and early loop | P641 | G1.1–G1.5 | yes |
| [G2](pc10-tickets/48-g2.md) #123 | Base-game combat through debrief | P641 | G2.1–G2.4 | yes |
| [G3](pc10-tickets/49-g3.md) #124 | Base-game sparse roster and GM concurrency | P641 | G3.1–G3.3 | yes; base2 reconciles G1–G3 against P641 |
| [C4A](pc10-tickets/12a-c4a.md) #86 | Capybara full-table setup and production | P584 | C4A.1–C4A.4 | yes |
| [C4B](pc10-tickets/12b-c4b.md) #87 | Capybara Macaw, Boa and Scrap mission composition | P584 | C4B.1–C4B.4 | yes |
| [C4](pc10-tickets/12-c4.md) #85 | Capybara combat, jump and reconnect proof | P584 | C4.1–C4.4 | yes |
| [C5](pc10-tickets/13-c5.md) #88 | Base and expansion isolation | P585 | C5.1–C5.5 | yes at the test boundary; P585's played scenario is owed |
| [H1](pc10-tickets/50-h1.md) #125 | Expansion full-table setup and Scrap loop | P642 | atomic | yes |
| [H2](pc10-tickets/51-h2.md) #126 | Expansion combat, jump and candidate path | P642 | atomic | yes |
| [H3](pc10-tickets/52-h3.md) #127 | Expansion recovery and GM concurrency | P642 | H3.1–H3.3 | yes; capy2 reconciles H1–H3 against P642 |
| [V2](pc10-tickets/42-v2.md) #117 | Nebula loss and success proof | P648 | atomic | yes |

PC10.3 parents touched by this batch: [L1](pc10-tickets/24-l1.md) #99,
[L2](pc10-tickets/25-l2.md) #100, [L3](pc10-tickets/26-l3.md) #101 and
[T2](pc10-tickets/28-t2.md) #103. Their children in this batch are all met;
whether each parent is complete depends on its other children, which this
record does not reassess.

## Independent review

Every review below was by an agent other than the implementer and returned
all of its findings together; the repairs went to bounded lanes, each
test-first (a failing test committed before the code). The reviews ran in
waves as lanes landed: a server and a client review of the first wave, a
bounded review of each later range, a verification of each repair lane, and
an independent typography review of the built candidate.

### Server review (at `99a1df047`)

Covered lanes craft, endings, infra, sessfix and uinext. One blocker, a
privacy leak. Repair lane: [b2srvfix](pc10-7-8/b2srvfix.md).

| # | Severity | Finding | Repair |
|---|---|---|---|
| 1 | blocker (privacy) | The record of craft parked off a destroyed ship sat on the damage draw every connected member can read, revealing other groups' craft and positions. | [moved to the facilitator-only Shuttle control audit](pc10-7-8/b2srvfix.md#finding-1-blocker-privacy-unheld-craft-parking-left-the-member-readable-damage-draw) (`739b71931` → `3026a0d2b`); a rules test proves members cannot read it |
| 2 | should-fix | A boarding hold threw away the server's damage draws and drew again. | [the hold keeps the drawn result and reuses it](pc10-7-8/b2srvfix.md#finding-2-a-boarding-hold-threw-away-the-servers-damage-draws) (`f8503d280` → `2ac8ab02e`); a first approach was reverted unpushed, with its reason recorded |
| 3 | should-fix | A Ring sabotage repeated in a merged group made the frozen debrief unreadable, so the game could not end. | [one sabotage call per group](pc10-7-8/b2srvfix.md#finding-3-a-duplicated-ring-sabotage-call-made-the-frozen-debrief-unparseable) (`af92f03e8` → `b66a73438`) |
| 4 | nit | Two admission records were out of date. | [updated and pinned](pc10-7-8/b2srvfix.md#finding-4-admission-record-text-out-of-date) (`6dcad552e` → `6b4703d3e`) |
| 5 | nit (history) | A test-only commit (`ddd464ae8`) also deleted production code. | recorded; the tip is clean |
| 6 | nit | Holds were not re-checked after the remedy, and the remedy could not be made during an attack. | [partly met](pc10-7-8/b2srvfix.md#finding-6-holds-were-not-re-checked-after-the-remedy): the facilitator may hand off a held craft during the hold, and the attack is re-checked at once (`94804e283` → `c74ace139`). A targeting hold after a corrected maintenance record is still re-checked only on the next attack or player change (#624) |
| 7 | nit | An unheld craft could park on a ship that had left play. | [closed ships excluded](pc10-7-8/b2srvfix.md#finding-7-an-unheld-craft-could-park-on-a-ship-that-had-left-play) (`942753da4` → `e79e9ffc5`) |
| 8 | check | A Ring total loss might pass the wrong ending code. | [not reachable](pc10-7-8/b2srvfix.md#finding-8-a-ring-total-loss-passes-code-n); no change |

### Client review (at `99a1df047`)

No blocker. Repair lane: [b2clientfix](pc10-7-8/b2clientfix.md), all four.

| # | Severity | Finding | Repair |
|---|---|---|---|
| 1 | should-fix | While a station-loss notice was up, the chooser's links to the brief, Roles, escape and GM screens bounced back with no feedback. | [non-station screens open](pc10-7-8/b2clientfix.md#finding-1-chooser-links-to-other-screens-work-while-a-station-loss-notice-is-up) (`ebde2764d` → `de445ba8c`) |
| 2 | should-fix (low) | A stale claim could put back another session's notice after the player moved sessions. | [same session and member only](pc10-7-8/b2clientfix.md#finding-2-a-stale-claims-put-back-belongs-to-the-same-session-and-member) (`4fe79ee61` → `7e7a236d8`) |
| 3 | nit | Moving between the two Press routes cancelled the new route's station entry. | [each route cancels only its own entry](pc10-7-8/b2clientfix.md#finding-3-leaving-a-console-route-cancels-only-that-routes-own-entry) (`ee2dbaef5` → `a911c332d`) |
| 4 | nit (test gap) | No route test proved a real unmount sends no claim. | [test added](pc10-7-8/b2clientfix.md#finding-4-route-level-test-for-a-real-unmounts-deferred-cancel) (`ae1617589`) |

### Late bounded review (`99a1df047..103c868c4`)

Covered b2srvfix, b2clientfix, misc, capy and attack2. No blocker. Repair
lane: [b2fix3](pc10-7-8/b2fix3.md), all five.

| # | Severity | Finding | Repair |
|---|---|---|---|
| 1 | should-fix | The held boarding draw was still drawn again when unrelated maintenance ran or the clock paused during the hold. | [only the draw's own inputs count](pc10-7-8/b2fix3.md#finding-1-the-held-boarding-draw-was-re-rolled-during-ordinary-play) (`ee5f5d652`, `03536d7b5` → `1dfda47c8`) |
| 2 | nit | The facilitator's transfer during a hold was wider than the remedy. | [only a craft aboard a ship the held draw destroys](pc10-7-8/b2fix3.md#finding-2-the-facilitators-team-phase-transfer-was-wider-than-the-remedy) (`be581302c` → `98ce3d76e`) |
| 3 | nit | A player's transfer could overwrite the facilitator-only parking record. | [an id players cannot produce](pc10-7-8/b2fix3.md#finding-3-audit-document-ids-could-collide-in-shuttlecontrolaudit) (`c39496d35` → `b50691601`) |
| 4 | nit | The remedy text named an action the screen did not offer. | [names Hand off control](pc10-7-8/b2fix3.md#finding-4-the-remedy-text-did-not-match-the-ui) (`06cdde611`, `e0b6010a4` → `f780375a5`) |
| 5 | nit | The facilitator's drop-off list used a read-write transaction. | [read-only](pc10-7-8/b2fix3.md#finding-5-the-drop-off-ship-read-used-a-read-write-transaction) (`f58b11a2a` → `753284eeb`) |

### Final bounded review (`103c868c4..536a53901`)

Covered base, base2, b2fix3, pursuit and capy2. No blocker in authorization,
rules, secrets or privacy. Repair lane: [b2fix4](pc10-7-8/b2fix4.md), all
seven.

| # | Severity | Finding | Repair |
|---|---|---|---|
| 1 | should-fix | A shuttle handoff that moved a craft to another ship wrote no visit, which then wedged every boarding read; it hit ordinary handoffs too. | [the handoff writes its visits](pc10-7-8/b2fix4.md#finding-1-a-handoff-that-re-docked-a-craft-wrote-no-visits-wedging-boarding) (`0ebb375b3` → `802705414`; wording `907355095` → `c84d9c1e5`); during a hold the remedy was later changed to keep the craft where it is (verification R1) |
| 2 | should-fix | A lost Nebula roll that met a custody refusal was thrown away and rolled again, and the refusal revealed the loss. | [custody checked before the roll](pc10-7-8/b2fix4.md#finding-2-a-lost-nebula-roll-that-hit-a-custody-refusal-was-re-rolled) (`163668fdd` → `2f3c656ee`) |
| 3 | should-fix | A mid-cycle rise to 10 ended the game with no decision when the group's other ships had already jumped that cycle. | [the emergency jump is once per game, not per cycle](pc10-7-8/b2fix4.md#finding-3-a-mid-cycle-rise-to-10-ended-the-game-when-the-other-ships-had-jumped) (`de58df6b3`, `827ab8e25` → `967042bcd`) |
| 4 | should-fix | The Level 5 Planet blocked rises as well as reductions. | [arrival still applies a rise](pc10-7-8/b2fix4.md#finding-4-the-level-5-planet-was-handled-asymmetrically) (`6bad5208e` → `ef1d12ccf`); the round trip and the clamp at 0 became owner questions |
| 5 | should-fix | A facilitator move could raise a group to 10 with no decision. | [the move runs the decision](pc10-7-8/b2fix4.md#finding-5-a-facilitator-move-could-raise-a-group-to-10-with-no-decision) (`cb4b27906`, `9da48a89f` → `7b5da8042`) |
| 6 | nit | A failed-jump ruling judged the ships left in play before the jump's damage. | [after the damage](pc10-7-8/b2fix4.md#finding-6-adjudicatefailedjump-read-the-left-play-rule-before-the-jumps-damage) (`68cea2515` → `ca50e0e1d`) |
| 7 | nit | The custody refusal did not say the handoff happens in the Coordination Phase. | [names the phase outside a Wolf hold](pc10-7-8/b2fix4.md#finding-7-the-shared-custody-refusal-did-not-name-the-phase-of-its-remedy) (`bd94d98ba` → `ecbb5bce4`) |

The review's pre-existing item, an unheld craft with no living legal host
blocking the next Team Phase, was filed as #630.

### Verification of b2fix4 (`2301659ae..f11b7f658`)

No blocker. Repair lane: [b2fix5](pc10-7-8/b2fix5.md).

| # | Severity | Finding | Repair |
|---|---|---|---|
| R1 | should-fix | A remedy handoff that moved the Pallas changed the boarding inputs, so the held attack drew again and the ship could survive. | [the remedy changes custody only](pc10-7-8/b2fix5.md#r1-a-remedy-handoff-that-moved-an-unpinned-pallas-re-drew-the-held-attack) (`d5c4bbd8f` → `577a2433f`) |
| R2 | should-fix | A remedy on a support craft reopened boarding choices, which could change the draw. | [boarding stays closed under a held draw](pc10-7-8/b2fix5.md#r2-a-remedy-on-a-support-craft-re-opened-boarding) (`b09ad632b` → `492813ac8`) |
| R3 | nit | A failed-jump ruling's decision missed the unrest and mutiny its own hit caused. | [overlaid](pc10-7-8/b2fix5.md#r3-the-adjudicated-jumps-decision-missed-the-hits-unrest-and-mutiny) (`caeca77f0` → `4bf6b29de`) |
| R4 | record | The G round trip and the clamp at 0 are known differences, not the rule. | [recorded as owner questions](pc10-7-8/b2fix5.md#r4-recorded-as-owner-calls) (`b387e1e58`) |
| R5 | older | The riot and failed-jump rulings still roll before their custody check. | filed as #632 |
| R6 | nit | Window handling in the facilitator move could never run. | [removed](pc10-7-8/b2fix5.md#r6-the-move-paths-open-window-carry-forward-could-never-run) (guard `5014c6c68`, removal `5bfac7d1c`) |

### Verification of b2fix5

The reviewer verified lane b2fix5 and found the candidate ready to release
0.5.90 from the Functions side. Two remaining Wolf-hold gaps it found were
filed as #633: a Union craft's hold cannot be remedied by handoff when no
connected player in its owner's group is aboard a permitted host, and a
support craft whose custody names the wrong printed owner stalls with no
visible hold.

### Risk review of #628

The Battle Sheet operator rule changes callable authorization for nine Battle
Sheet reads and commits and the Wolf attack lifecycle
([battlesheet](pc10-7-8/battlesheet.md#changed-authority-checks-for-the-independent-review)).

An independent reviewer (not an implementer) reviewed the change at
`a687a96e4`, then verified each repair round.

| Round | Findings | Repair |
|---|---|---|
| Review of [battlesheet](pc10-7-8/battlesheet.md) | **Blocker:** a player given a replacement role still counted as holding their old Battle Sheet role, so at 12 players every later attack waited for an Admiral who could never open the console, and a re-roled Executive Officer kept the Admiral out. **Should-fix:** the ruling promised a facilitator recovery for locked range dice that does not exist; the Admiral's console read the seat records, so it could show the sheet while the server refused every action. Nits: stale admission wording, wrong player counts, a misleading "No Admiral configured" reason. | [bsfix](pc10-7-8/bsfix.md): the operator and the shared attack-owner check both apply the replacement-role rule; the operator is projected to members and the console renders from it; the ruling now says the range stays held (follow-up #635); nits fixed. The shared check also closes #634 (Wing Commander, P.D.F. Colonel and Dione Engineer). |
| Recheck of bsfix | Nothing blocking. **Should-fix:** a re-roled Highwall or Boa custody holder still held a range open (#638). **Should-fix (deployment):** see the deployment note below (#639). Nit: the shared check's other paths were untested. | [bsfix2](pc10-7-8/bsfix2.md): the custody-holder check applies the replacement-role rule; the reviewer agreed that its own suggested repair would have dropped the rightful holder of a Highwall docked elsewhere. One escort test added. |
| Verification of bsfix2 | Nothing blocking. **Should-fix:** a holder handed the craft by the facilitator, but without its owner console, still held the range open (#640). Nit: fighter range and Ace paths untested. | [bsfix3](pc10-7-8/bsfix3.md): the holder must hold the shuttle's owner console; fighter range and Ace source-commander tests added. |
| Verification of bsfix3 | **Nothing blocks release.** Every new test fails on the pre-fix code; no new reads, authorization or transaction problems. | None needed. |

**Deployment note (#639).** The deploy script publishes every changed Function
before Firestore rules and Hosting. 0.5.90 adds `battleSheetOperator` to the
member Wolf attack view and widens the rules to accept it, so if a Wolf attack
is live while the release deploys, members cannot read that attack's view
until the rules land. Tabs opened before 0.5.90 also reject the new key and
the facilitator summary's new reasons until they reload. Both clear on their
own (rules) or with a reload. #639 decides the deploy order for releases like
this one.

### Independent typography review (0.5.90 candidate)

The review measured the built candidate in Chromium and in real WebKit with
200% text. Repair lane: [typofix3](pc10-7-8/typofix3.md); every repair is
stylesheet-only and was preceded by a failing rendered check.

| Finding | Problem | Repair |
|---|---|---|
| F1 (high) | Safari and iOS paint the monospace as SF Mono, which is wider, so ship titles, fleet-card names, console tabs and system labels split mid-word. | [sizes fitted to SF Mono's width, checked in Chromium with an SF Mono-width face](pc10-7-8/typofix3.md#f1-high-safari-and-ios-word-splits-from-sf-monos-width) (`915c26473`, `7185782db`, `7956c49fc`, `17543a33f` → `2547cd035`, `531c1824c`, `307cf62ee`) |
| F2 (medium) | The Roles AEGIS card's console status and arrow used the low-contrast blue. | [the readable text shade](pc10-7-8/typofix3.md#f2-medium-icn-blue-text-on-the-roles-aegis-card) (`52719db21` → `0f7364b79`) |
| F3 (medium-low) | The AEGIS jump drive's coordinates overlapped its steppers at 1440x900 with 200% text. | [the readout never narrows below its coordinates](pc10-7-8/typofix3.md#f3-medium-low-jump-drive-readout-overlap-at-1440x900-200-text) (`439701762` → `bb618010e`) |
| F4 (low) | The facilitator's Wolf attack preparation and hold notice split letter by letter on phones with 200% text. | [insets and labels capped](pc10-7-8/typofix3.md#f4-low-facilitator-wolf-attack-preparation-on-phones-at-200-text) (`bf2de109f` → `e75c9c287`; `17543a33f` → `307cf62ee`) |

Still splitting in real WebKit only, with 200% text: one GM checkbox label,
the AEGIS airspace unlock label and four GM labels and headings, plus a fixed
GM panel that covers content while scrolling at 320 px. Filed as #631.

**Rechecks of the 0.5.90 candidate.** The same reviewer then measured the
candidate three more times in Chromium and real WebKit (320, 390, 1440×900 and
844×390, default and 200% text):

| Pass | Result | Repair |
|---|---|---|
| At `a687a96e4` | F1–F4 resolved. **B1 (blocker):** the Battle Sheet's warhead and Command and Control panels overflowed at 320 with 200% text. **F5:** Battle Sheet text in px did not grow. | [typofix4](pc10-7-8/typofix4.md), which also capped the phone gutters and buttons and fixed an older range-button overflow; follow-ups #636 and #637 built in [typofix5](pc10-7-8/typofix5.md) |
| At `d17134753` | B1, F5, F4 and #637 resolved. **Blocker:** the Wolf Commander's reroll button pushed the role brief 13–17 px past a 320 px screen. Pre-existing GM heading splits filed as #641. | [typofix6](pc10-7-8/typofix6.md); then #642 and #643 in [uifix7](pc10-7-8/uifix7.md) and #650 in [uifix8](pc10-7-8/uifix8.md) |
| At `4d3b048cb` | **Release-ready.** Every gate passed, including the large-text suite with real WebKit (51 of 51). Default text is pixel-identical to the previous candidate everywhere except the intended election workspace. | none; two pre-existing items moved to #652 and #631 |

### Governance verdict

One `firestore.rules` change: member reads of the Wolf attack view now accept
a `battleSheetOperator` key whose value is only `executive-officer` or
`admiral` (bsfix, independently reviewed); client writes to that document stay
denied. No `security/threat-model.json`, threat-model digest, workflow or
package script changed in the batch, and no client write was added. Authority changes for the reviews: the facilitator's transfer during a
held boarding (b2srvfix finding 6, narrowed by b2fix3 finding 2 and b2fix5
R1), the Battle Sheet operator rule (#628) and the replacement-role owner checks (#634, #638, #640), the new facilitator-only read
`readFacilitatorDropOffShips` (#620), and the closed-session presence refusal
and seat release pointer (#615). No callable or trigger was renamed or removed.

## Native proof runs

All runs were local emulator runs with the compiled Functions; none is
deployed or production gameplay, and none exercised App Check. Browser members
ran on the Vite dev server (React StrictMode). Evidence JSON and screenshots
stay in the session scratchpad, outside the repository.

| Proof | Lane | Emulator row | Accounts and browsers | Runs |
|---|---|---|---|---|
| Full Base game, `scripts/test-pc10-7-base-game.emulator.mjs` | [base](pc10-7-8/base.md#the-accepted-run) | 4 | 14 Auth accounts (13 players, 1 facilitator); Admiral and Shepherd Scientist in installed Chrome 158; 12 HTTP actors | final2 passed on clean `4995d729e`, real clock, 698 callable calls; final1 and 11 diagnostic runs kept with their causes |
| Base sparse roster, dropout and GM races, `scripts/test-pc10-7-base-sparse.emulator.mjs` | [base2](pc10-7-8/base2.md#the-accepted-run) | 11 | Sparse session 8 accounts (6 players, 2 facilitators), P.D.F. Colonel and union engineer in Chrome; zero-eligible session 1 account | final2 passed on clean `2a5c7cb5a`; all-player disconnect 2/2 |
| Capybara vertical, `scripts/test-pc10-8-capybara.emulator.mjs` | [capy](pc10-7-8/capy.md#accepted-run-r6) | 12 | 23 accounts (20 core, 1 Press, 2 facilitators); Capybara Captain and Recycler in Chrome | r6 passed on clean `7c939e1c9`, real clock; r2 also passed; r1, r3–r5 and 14 dev attempts kept |
| Capybara to the Deep Nebula ending, same runner extended | [capy2](pc10-7-8/capy2.md#accepted-runs) | 9 | Same cohort | r2 passed on clean `2b8ccd956`, cycles 1–6 through the closed debrief; r1 stopped when combat destroyed the Capybara |
| Capybara sparse, `scripts/test-pc10-8-capybara-sparse.emulator.mjs` | [capy2](pc10-7-8/capy2.md#h31-334) | 10 | Four-player table (2 Chrome) and a zero-occupied table | s1 passed on `2b8ccd956` |
| Unheld craft and Ring boarding, `scripts/test-pc10-7-craft.emulator.mjs` | [craft](pc10-7-8/craft.md#611-every-ship-destruction-path-handles-unheld-craft-and-shows-the-facilitator-any-blocker) | 1 | 18-player HTTP session, no browser | craft-r1 passed first attempt; not rerun after the parking record moved |
| Station fighter launches | [craft](pc10-7-8/craft.md#608-early-cloud-task-deliveries-retry-quietly-and-station-fighter-launches-are-proven-natively) | 1 | 11-player roster; Shepherd Scientist and Admiral in Chrome | r4 passed on `209e8686b`; r1–r3 failed on proof-script defects |
| Attack reconnect, `npm run test:pc10-3:attack-reconnect` | [craft](pc10-7-8/craft.md#610-a-reconnected-executive-officer-always-sees-the-locked-hit-slots-and-proof-teardown-is-bounded), [attack2](pc10-7-8/attack2.md#counted-series-20-of-20-consecutive-passes) | 1, then 7 | 18-player roster; Executive Officer and Wing Commander in Chrome | 10/10 on `209e8686b`; then 20/20 on `676d654e8` and 10/10 on `bce0660a5` |
| Station loss and role reassignment | [sessfix](pc10-7-8/sessfix.md#repeated-proof-runs-l14-242-t21-252-t22-253) | 3 | Real Chrome members, real callables | Station loss 9/10, 9/10, then 10/10 on `a3f84b84e`; role reassignment 10/10 twice |
| Station loss after the client repairs | [b2clientfix](pc10-7-8/b2clientfix.md#validation) | 8 | As above | 3/3 on `b3f8054e3`, 3/3 on `16417f639` |
| Station loss with the new heal timing | [misc](pc10-7-8/misc.md#wing-commander-proof-margin) | 5 | As above | 3/3 cases, one run |
| Member read and resume contention, `functions/src/memberSessionCallable.emulator.test.ts` | [misc](pc10-7-8/misc.md#getcurrentmembersession-and-resume-contention) | 5 | Firestore emulator | 1/1 |
| 12-player attack with the Admiral as operator, `scripts/test-pc10-7-battlesheet-admiral.emulator.mjs` | [battlesheet](pc10-7-8/battlesheet.md#12-player-native-attack) | 3 | 12 HTTP actors, no Executive Officer, no browser | passed |
| Pursuit and jump emulator scripts | [pursuit](pc10-7-8/pursuit.md#626-pursuit-changes-once-per-fleet-group-jump-by-the-change-in-distance-from-0000), [b2fix4](pc10-7-8/b2fix4.md#commands-run) | 14, then 1 | Firestore and Functions emulators | Terminal F1 3/3 twice; jump concurrency 2/2 after a recorded seed change; jump system, voyage host sync, fleet groups and Nebula each passed |
| Rules suite, `npm run test:rules` | [b2srvfix](pc10-7-8/b2srvfix.md#commands-run), [capy2](pc10-7-8/capy2.md#c5-base-and-expansion-isolation-88-p585-how-this-slice-was-proved) | 2, 10 | Rules emulator | 186, then 187 passed |
| Ticker browser gate, `npm run test:ticker:browser` | [b2clientfix](pc10-7-8/b2clientfix.md#validation), [typofix3](pc10-7-8/typofix3.md#validation) | none | Playwright | passed in both; not proven in uinext and misc under heavy load |

The accepted lane runs above predate #626, #628 and the later Wolf-hold repairs;
both full games were run again on the candidate, below.

**Full Base and Capybara games on the candidate ([rerun](pc10-7-8/rerun.md)).**
Both full-game runners were run again, in one fresh session each on a clean
tree, emulator row 2, real clock:

- On `f11b7f658` the Base game first failed: with no fuel to jump in Cycles 4
  and 5, pursuit reached 10 and the facilitator's emergency-jump decision
  correctly paused play, which the runner did not handle. This follows #626's
  corrected pursuit rule. A test-only runner change (`0c4294b45`) lets the
  facilitator offer the jump and a crew member take it; no assertion changed.
  Base then passed (session `RtvXGwqWPbUmJyM10jBC`).
- On `3ab693e58` (with b2fix5, battlesheet, bsfix, bsfix2 and bsfix3) the full
  Base game passed (session `o2fEpH7Jkh4C6XzI7Zs1`): the AEGIS took the
  emergency jump at pursuit 10, and the game reached its final-cycle ending
  with 105,110 survivors and closed; 652 calls, no browser errors.
- On `e94d81ecc` (the same server code plus stylesheet and test changes) the
  full Capybara game passed (session `u6QWVrSHqbfjPvu0D1c5`): C4A through H3 in
  one session with 20 active players, the Capybara lost in the Nebula in
  Cycle 4 with its retry replayed, the fleet won at the Deep Nebula in Cycle 5
  with 169,250 survivors, and both facilitators raced the close with one
  replay and an unchanged debrief.

Later commits changed only stylesheets, a stylesheet import, tests and docs, so
neither game was run again. Limits: local emulator runs with automated actors,
one dice trajectory each; the Base runner's mutiny recovery offered the AEGIS's
own printed captain, which the server correctly refused, so the AEGIS stayed
in mutiny to the ending (a runner gap, not a product defect).

**8-player Base sparse game with the Admiral as operator
([sparsefix](pc10-7-8/sparsefix.md)).** With #628 the Admiral operates the
Battle Sheet at this table, and the unchanged runner stalled at Medium Range
on `a687a96e4` (session `FbfhriPH0WbSkxapcCNL`), as #628 intends. After a
test-only runner change that reads the operator from the server's decision
summary, the run passed on `59d4aa559` (emulator row 4, real clock; sparse
session `EXBbnHfkwPR55HpD9qJk`, zero-eligible session `fgSQrcVAOidK9qEUzPHh`):
the Admiral fired at all three ranges and took the AEGIS boarding reroll, each
recorded as `admiral`, and every base2 check held. Limits: Command and Control
was uncharged and no warheads were available in that scene, and no ship was
destroyed. The later replacement-role repairs (bsfix, bsfix2, bsfix3) do not
touch this table, where no role is replaced.

## Recorded assumptions

Fail-closed readings taken where the rules source was silent. Each lane file
holds the full wording; owner-level entries are in
[PRODUCT_MILESTONE_ASSUMPTIONS.md](PRODUCT_MILESTONE_ASSUMPTIONS.md).

- **Base game.** The full table is 13 players; ration, charge, cargo and
  ballot choices follow a simple runner policy; failed jumps are ruled
  "nothing happens" ([base](pc10-7-8/base.md#assumptions)). The sparse cohort
  is the printed 8-player roster with six seated, and a Union craft the
  facilitator never placed is out of play
  ([base2](pc10-7-8/base2.md#assumptions)).
- **Capybara game.** The C4A.4 and C4.2 readings were accepted by the
  orchestrator: the charged Fighter Bays launching at the combat table is the
  bay operation, and the ships that can jump make the ordinary paid jump
  ([capy](pc10-7-8/capy.md#assumptions), [capy2](pc10-7-8/capy2.md#assumptions)).
  "Without manual arithmetic" allows recorded facilitator provisioning with the
  ordinary GM controls; any distance of 3 or more is a long jump; craft aboard
  a ship lost in the Nebula take the destroyed-ship route; Wolves are drawn
  only from occupied roles, so an empty table has none (capy2). A claimed Press
  Officer may be drawn as a Wolf without changing the count, and the survivor
  report counts only the session's own ships
  ([capy2 C5](pc10-7-8/capy2.md#c5-assumptions)).
- **Endings.** The earliest arrival names the success; a ship whose Reactor
  powers a Station that never activates is stranded; the facilitator may
  deliver when no frozen drop-off ship is left at the mission's system; a craft
  whose ship left play is not at the battle; a malformed route record refuses
  the ending ([endings](pc10-7-8/endings.md#assumptions-fail-closed)). The
  stranded reading answers the previous batch's owner question 5.
- **Wolf attacks and craft.** A custody record naming no player fails closed,
  and an unheld craft hit by jump damage parks only in the destination system
  ([craft](pc10-7-8/craft.md#611-every-ship-destruction-path-handles-unheld-craft-and-shows-the-facilitator-any-blocker)).
  The facilitator may transfer a held craft during the hold (B2SRVFIX-A1),
  only a craft aboard a ship the held draw destroys (B2FIX3-A1, A2); a handoff
  writes visits only when a history is stored (B2FIX4-A3); a remedy handoff
  needs a recipient whose ship could host the craft, though it does not move,
  and boarding is closed while a held draw stands (B2FIX5-A1, A2).
- **Pursuit.** A group's distance is its furthest ship's, and falling back
  raises pursuit (PC10.7-626-A1, A2,
  [pursuit](pc10-7-8/pursuit.md#626-pursuit-changes-once-per-fleet-group-jump-by-the-change-in-distance-from-0000)).
  The emergency jump is once per game per ship (B2FIX4-A1). The per-jump model
  through the Level 5 Planet and the clamp at 0 are kept but are owner
  questions (PC10.7-B2FIX5-A1, A2).
- **Battle Sheet.** Owner decision PC10.7-628: the Admiral operates it while no
  Executive Officer is seated. A seat counts as filled while claimed, held or
  bound to any unkicked player without a pending replacement; the operator is
  read again in every read and commit; locked range dice stay with the player
  who locked them ([battlesheet](pc10-7-8/battlesheet.md#seat-changes-mid-attack-fail-closed-recorded)).
- **Returning players.** Every facilitator release clears the released
  holder's pointer (the ticket's default reading); a heartbeat on a closed
  session writes nothing and a station claim is refused; a station link is a
  link to a ship, shuttle, union, replacement or Press route
  ([sessfix](pc10-7-8/sessfix.md#assumptions), [b2clientfix](pc10-7-8/b2clientfix.md#assumptions)).
  The 20 counted attack-reconnect runs start after the port fix
  ([attack2](pc10-7-8/attack2.md#assumptions)).
- **Screens and tooling.** 4.5:1 is the contrast for blue text; vw caps on
  phones stay above default text; SF Mono is the widest monospace worth
  designing for ([uinext](pc10-7-8/uinext.md#assumptions),
  [misc](pc10-7-8/misc.md#assumptions), [typofix3](pc10-7-8/typofix3.md#assumptions)).
  The member read keeps one consistent snapshot without locks, and the GM
  offers no moved-away delivery until the server answers (misc). The Wolf
  Agent Detector keeps its own admission ([infra](pc10-7-8/infra.md#assumptions)).

### Owner policy questions

Recorded only; behaviour is unchanged until the owner rules.

1. Station activation ends the game for every fleet group at once, while Ring
   and Nebula endings wait for every vessel to settle (carried from 0.5.89).
2. The facilitator's drop-off may deliver to a ship in another fleet group;
   the new facilitator list only orders the mission's own group first (carried
   from 0.5.89).
3. Facilitator counter edits and corrections stay available on a ship that
   has left play (carried from the PC10.5 + PC10.6 out-of-play readings).
4. Pursuit through the Level 5 Planet follows the app's per-jump model, which
   can end 1 higher than a full recalculation after a round trip
   (PC10.7-B2FIX5-A1).
5. Pursuit stays clamped at 0, so a retreat from a group far ahead rises from 0
   (PC10.7-B2FIX5-A2).
6. Boa recycling needs fuel in the Team Phase that a full fleet rarely has
   after its first jump, so recycling was refused in every Capybara run
   ([capy F4](pc10-7-8/capy.md#follow-up-candidates-not-filed)).

Decided in this batch: who operates the AEGIS Battle Sheet without an
Executive Officer (#628, option 1). #461 owner decision 1 (players never learn
the secret roll, PC10.3-Q3.2) stays provisional as before. Offline local play
(the OFF family) stays paused by the owner since 2026-12-01.

## Follow-up tickets for the next batch

Filed on GitHub during the batch and not built here. Titles are as on GitHub
without their `Candidate:` prefix.

| Issue | Title | Source |
|---|---|---|
| #623 | Dismantling consent survives unrelated writes, and the member fleet position panel stays current | [capy F1, F2](pc10-7-8/capy.md#follow-up-candidates-not-filed); seen again in capy2 |
| #624 | Every Wolf attack stall shows the facilitator a hold with a working remedy | [b2srvfix finding 6](pc10-7-8/b2srvfix.md#finding-6-holds-were-not-re-checked-after-the-remedy) |
| #625 | A worktree can reconfigure its own emulator row, and stale replies never notify another session | [attack2](pc10-7-8/attack2.md#tooling-note-follow-up-candidate), [b2clientfix](pc10-7-8/b2clientfix.md#follow-ups) |
| #629 | Pursuit decisions follow facilitator moves and fleet splits, and C&C reports no targets truthfully | [pursuit](pc10-7-8/pursuit.md#follow-up-candidates-not-filed); its first item was since repaired by b2fix4 finding 5 |
| #630 | An unheld craft with no living legal host never strands the fleet before the next Team Phase | [final bounded review](#final-bounded-review-103c868c4536a53901), [b2fix4](pc10-7-8/b2fix4.md#pre-existing-filed-as-a-candidate) |
| #631 | GM and AEGIS labels keep whole words in Safari at 200% text, and the airspace panel never covers GM controls | [typofix3](pc10-7-8/typofix3.md#unresolved-webkit-only-200-text) |
| #632 | Riot, failed-jump and Nebula destruction never roll before a refusal that would reveal the result | [b2fix5 R5](pc10-7-8/b2fix5.md#r5-filed-as-candidate-issue-632) |
| #633 | Every Wolf custody hold, Union craft included, can be fixed by the facilitator | [verification of b2fix5](#verification-of-b2fix5) |
| #635 | The facilitator can release a Wolf range held after a Battle Sheet operator change | [risk review of #628](#risk-review-of-628) |
| #639 | Releases that widen member-readable projections deploy without a read gap | [risk review of #628](#risk-review-of-628), deployment note |
| #651 | The full Base game runner recovers a mutiny with a captain the server accepts | [rerun](pc10-7-8/rerun.md#limits) |
| #652 | Every facilitator election state fits phones at enlarged text | [uifix8](pc10-7-8/uifix8.md#follow-up-candidates), final typography sign-off |

Still open with their gaps from this batch: #613 and #620 (the server's
Station fields, release 2), #617 and #621 (the GM-only dialogs and the
candidate panel's real route), #530 (load band and the synchronous-script
guard) and #522 (the repair callables). Carried and not worked: #607 and #616.

Lane follow-ups not yet filed:

- A facilitator hint when the Union craft (Wobbly, Ally) are unplaced at start
  ([base2](pc10-7-8/base2.md#follow-up-candidates-not-filed)).
- Firestore lock timeouts at a 23-account table while every heartbeat refreshes
  the attack summary ([capy F3](pc10-7-8/capy.md#follow-up-candidates-not-filed)).
- The craft of a ship lost in the Nebula are retained by holders whose consoles
  closed, and the facilitator's live debrief shows no dice until the close
  ([capy2 G1, G2](pc10-7-8/capy2.md#follow-up-candidates-not-filed)).
- Whole-App StrictMode route tests, which the test runner's double lazy import
  prevents today ([sessfix](pc10-7-8/sessfix.md#follow-ups)).
- P585's played Base and expansion isolation scenario
  ([capy2](pc10-7-8/capy2.md#c5-unresolved-acceptance-and-limits)).

## Deployment verified

**Final validation.** One run mirroring every CI `verify` step passed on
`4d3b048cb` after the last code merge: locked installs, the typography release
gate, proof preflight and Base proofs, branch cleanup, deploy surfaces, the
local CI hand-off, the automerge and tooling tests, the roadmap, the prompt
tracker (68 of 68), the documentation validator, the threat model, lint (0
errors), unit (4,442), Functions with their type-check (6,044), rules on an
emulator row (188), the web build and site-access dist check, font
consistency, the red-alert, Base, typography, cycle-briefing, site-access,
large-text, notice and ticker browser gates, the render-performance baselines,
the bundle size, the Functions build and artifact, the endgame continue proof
and `git diff --check`. An earlier run on `17b75bb88` found four tracker tests
that hard-coded issues #91–#94 as open briefs, which the 0.5.89 closeout had
closed; a test-only commit (`170f9fee6`) makes them pick still-open briefs
from the saved snapshot. Only this record changed after the final run.

**Pull request and CI.** [#653](https://github.com/emerald-pham/den-of-wolves-new-eden-console/pull/653)
opened from `integration/pc10-7-8-20261201` with native auto-merge (merge
commit). The first `verify` run, at `e1d93feef`, failed in the large-text
check: on Linux, headless Chromium hinted fonts fully and rounded every glyph
advance to a whole pixel, so the SF Mono-width face painted 0.620em and the
width guard stopped twelve SF Mono-width checks before any layout was
measured. A test-only commit (`4fe695c16`) launches that check's Chromium
with `--font-render-hinting=none`; no assertion changed. `verify`,
`closing-keywords` and `deploy-targets` then passed at `4fe695c16`.

**Merge and deploy.** Auto-merge merged #653 at 2026-12-02 04:51 UTC as
`6cfe25a58`. The `push` Deploy run 46812901698 on that commit succeeded
(targets selected, the verified tree reused, deploy green), and
`https://dow-new-eden-console.web.app/build-version.json` reports `0.5.90`.
Gameplay on the live site was not played.

**Tracker.** Closed through the tracker with this record as evidence: briefs
G1 #122, G2 #123, G3 #124, C4A #86, C4B #87, C4 #85, H1 #125, H2 #126, H3 #127
and V2 #117, and the PC10.3 parents L1 #99, L2 #100, L3 #101 and T2 #103,
whose children are all closed. P648 (#70) is done; P584 (#56), P641 (#67) and
P642 (#68) are partial because PT2 #135 is still open, and P585 (#57) is
partial because C5's played scenario is owed, so C5 #88 stays open. The
catalog reads 715/751. Closed with evidence comments: the refinement children
G1.1–G3.3, C4A.1–C4.4, H3.1–H3.3 and C5.1–C5.5 (met at their test boundary;
the remaining gap lives on #88), the PC10.3 leftovers #242, #244, #247 and
#252, and the met candidates #605, #606, #608–#612, #614, #615, #618, #622,
#626–#628, #634, #636–#638 and #640–#643 and #650. #596 stays open: the
fleet-split work found that a Wolf attack on a split fleet stalls at
targeting, fixed by #648 on `integration/fleet-split-20261202` and not yet
released.
