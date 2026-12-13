# PC08 Range Assumptions

This note records the narrow rule resolutions used by PC08. The canonical catalog and printed-source text remain unchanged.

## Boa target validity

The Capybara expansion lets Boa spend one Scrap at each Long, Medium, and Short Range step to deal one damage to a Wolf ship (the private source library's v1.1 Capybara A4 duplex print PDF, printed p. 4; its routed private Capybara expansion summary, Wolf-attack section, lines 141–151). The same derivative’s ambiguity list, AMB-06 in the source-routing inventory, says the rules do not specify whether Boa may target an already-destroyed Wolf.

For PC08 automatic play, a Boa target is selected from the contacts that are alive and legal at the start of that range. A Wolf destroyed before the range cannot be selected. If there is no legal target, the Recycler passes and no Scrap is spent. This is a bounded product assumption needed to make the requested normal range action playable; it does not settle other AMB-06 cases.

## Fighter target shifts and expansion ring

The Alpha/Bravo and PDF fighter sheets print a ±1 target-number adjustment with wraparound (the private source library's v1.1 base-game A4 single-sided print PDF, printed p. 36, and its v1.1 base-game A4 double-sided print PDF, printed p. 81; the private source index records matching SHA-256 entries). The routed derivatives are the private library's summaries of roles and loyalties and of Wolf attacks. For the six-target ring, wrapped endpoints 0 and 7 resolve to Refinery 124 and AEGIS; a later shift normalizes that endpoint before applying its own adjustment. When Capybara is included as the seventh target, all fighter shifts wrap over the configured seven-target ring, so 7 denotes Capybara rather than the six-target AEGIS endpoint. The attack stores each shift in an immutable range receipt and carries the resulting target forward without rewriting the original targeting receipt.

## Medium shifts and same-range destruction

The Alpha/Bravo and PDF pages above give a Medium Range choice between attacking and shifting, and list a destruction effect for each Wolf ship card by range. The owner-set digital ordering is: lock all range attack dice, preserve the complete pre-range target snapshot, apply the committed Medium shifts, then assign that range's destruction effects to each destroyed ship's resulting current target. Therefore a Long destruction effect keeps its Long target, while a Medium shift may change the Medium destruction target in that same range. This records the ordering selected for PC08 automation without changing printed card data.

## Whole-wing Medium pass

The Alpha/Bravo sheet lets every fighter act in both the Medium and the Short Range steps, then says each Medium fighter can “either” shift one Wolf target's number or roll one die for damage (the private source library's v1.1 base-game A4 single-sided print PDF, printed p. 36; the private source index records its checksum). It does not expressly say whether a Wing Commander may decline all Medium actions. The owner-set digital extension provides an explicit whole-wing Medium pass; it draws no dice and causes no fighter losses. A committed action still gives each selected fighter exactly one attack or one target shift, and the pass does not skip another range source's pending decision.

## Short Range Fighter Wing coverage

The base-game player guide's Short Range example (the private source library's v1.1 player guide PDF, printed p. 13 / physical PDF p. 15; its SHA-256 is recorded in the private source index) and the routed private Wolf-attack summary (Short Range rule, lines 57–58) establish Fighter Wings as the first Short Range damage recipients. The owner's bounded digital ordering is to assign enough aggregate hits to lethally cover every live Wing before assigning any remaining distinct hits to other eligible Wolf ships. This corrects the earlier overrestrictive implementation, which treated non-Wing ships as unavailable whenever any Wing survived. Short Range target contacts now include all live non-Battlestation ships; the combined batch rejects a Transport assignment if any live Wing would remain uncovered. Battlestations remain excluded by their printed immunity.

For sources choosing a fixed contact before the shared dice lock, Short Range
offers live Wings while any remain. Otherwise a fixed non-Wing choice could
consume an immutable action before sufficient Wing hits exist, leaving no valid
completion. Once rolls are locked, the EO's aggregate assignment still admits
other legal contacts after mandatory Wing coverage. This distinction preserves
the printed priority without drawing replacement dice or changing a committed
source choice.

## Connected Highwall, Gorgoneion, and Boa actions

The base v1.1 A4 duplex print identifies Highwall's fuelled Wolf-attack use at Medium and Short Range as one die on 5+, dealing three damage on a hit (printed p. 75). The same print gives Gorgoneion's charged Missile Array three dice in every range step (Long, Medium and Short), with the 6+/5+/4+ thresholds and one hit per target at that range (printed p. 23). The routed derivatives are the private shuttle summary for Highwall and the private ship summary for Gorgoneion; both primary pages belong to the v1.1 base-game A4 double-sided print PDF (SHA-256 in the private source index).

The Capybara expansion's Boa sheet says it may choose one Wolf ship at each range, spend one Scrap, and deal one damage (printed p. 4 of the v1.1 Capybara A4 duplex print PDF; SHA-256 in the private source index; routed derivative: the private Capybara expansion summary, lines 148–149). PC08 presents these optional source actions as an explicit use/pass choice for each range. A pass and an unavailable action draw no dice and spend no Scrap. A Boa use selects one current opaque legal contact and commits its single Scrap debit with that choice; exact request retry cannot debit it again. Highwall's fuelled state and Gorgoneion's current Missile Array charge remain server-owned prerequisites, while all selected rolled actions join the same range lock and receipt as the fleet's other actions.

An assigned source holder who is disconnected or away from the active console remains pending for that choice. The current connected console holder can commit it; removed, replaced, or no-longer-aboard holders are unavailable and recorded for automatic progression. This is the existing PC08 source-choice lifecycle applied to the three live support actions, not a change to printed damage or resource costs.
