# Batch C lane `ticket-502`: stale replies, facilitator data and private projections

Candidate [#502](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/502)
and brief Q3 [#109](https://github.com/emerald-pham/den-of-wolves-new-eden-console/issues/109),
both serving prompt P629. Branch `ticket/502-private-projections`; worktree
`../dow-worktrees/ticket-502`; emulator row 2; base
`integration/batch-c-20261203`. Every functional change below has a failing
test committed before its code, in a separate commit, with the red observed,
except where this record says otherwise.

Evidence class: local unit, rules-emulator, Functions-emulator and headless
Chromium checks. None of this is deployed gameplay, CI or production
evidence.

## #502 checklist

| Item | Result | Commits (test → code) |
|---|---|---|
| Loss of GM authority stops every facilitator listener, clears every facilitator slice and drops replies sent under an older authority (issue body and both owner comments) | Built | `dcdf835fb` → `a38d03d76` |
| A stale reply to a request from another session or uid records no notice (#625 item, direct send) | Built | `a2a148790` → `a2f30c107` |
| The same, for a queued command replayed by the outbox | Built | `b65dd8f9b` → `4f81ce54e` |
| `subscribeSessionState` clears on `permission-denied` and `not-found` | Met by design before this lane: a denied or missing listener marks the view offline and the next paced resume clears or restores ([session lifecycle](../../README.md#session-lifecycle); `b2a41c99b`) | — |
| `applyTurnAdvanceReply` builds the projection after removing the announcement and `turnState` | Already fixed by the #461 lane | — |
| Reconciliation captures `basis` before the callable await | Already fixed (`93d46755a`); the three feature-reply callers also read it before the await | — |
| Stories 48–49 | Built, see below | `43f0fd061` → `0e176c50d`; `65388e391` → `4432f0d15` |
| Stories 50–51 | Recorded, see below | docs only |
| Story 39 (owner decision 1) | Owner-only. It stays provisional with its fail-closed default: players never learn the secret roll. Not changed here. | — |

## Story 48: the notice's wording matches when the action was queued

**Defect.** The station-loss notice always added "A queued action from before
the change was not completed", even for an action queued after the station
was lost.

**Fix.** The reselect instruction now records when it was raised
(`issuedAt`). When a queued action is reported inside it, the store compares
the action's `createdAt` with that time. Only an action known to predate the
notice keeps the "from before the change" sentence. One queued afterwards, or
at an unknown time, shows "A queued action was not completed. Review the live
state before retrying." `src/lib/stationReselect.ts` now keeps a deliberate
station choice with its notice through any annotation-only update, because the
notice can now be annotated twice.

**Tests.** `src/lib/stationLossOutbox.test.ts` drives the real reconnect and
outbox and reads the rendered alert by role and text (red `43f0fd061`, green
`0e176c50d`). The existing tests there, which queue before the loss, still
show the original sentence. `src/lib/stationReselect.test.ts` gained a test
(`92a35fe41`) that the choice survives a before-then-after annotation. That
test was written after the `stationReselect.ts` line it covers, which went in
with `0e176c50d`. Its red was then observed against the earlier subscription,
so this one change is not test-first.

## Story 49: on a short landscape screen the notice covers no station

**Defect.** The station-loss notice stays up while the player chooses. It sits
in the fixed bottom-right notice region, and the chooser has no room below its
last stations. So the last ship's stations (the Refinery 124 captain, engineer
and PDF colonel) could never be scrolled clear of it, even on a phone.

**Fix.** `CicNotice` takes `reserveSpace`. While a notice with it is shown,
the notice publishes `--cic-notice-clearance`, the height the notice region
covers from the bottom of the viewport. `CommunicationError` sets it only for
the station-loss notice. The chooser (`.fleet-roster`) and a ship's station
picker (`.ship-role-select`) add that clearance to their bottom padding, so
every station can scroll clear of the notice.

**Rendered check.** `npm run test:station-reselect:browser`
(`scripts/station-reselect-notice.browser.test.mjs` with its harness) mounts
the real chooser and notice through Vite. At 375×812, 1440×900 and 740×360 it
scrolls each station link into view and requires the link, not the notice, to
be the element under it. It also checks the notice stays in the viewport and
the page has no horizontal overflow. Red (`65388e391`): three Refinery 124
stations covered at phone size. Green after `4432f0d15`. The existing
`test:console-notices:browser`, `test:font-consistency` and
`test:typography:browser` gates pass.

The check uses headless Playwright Chromium rather than the owner's Chrome. It
is a scripted regression check that follows the existing
`console-notices.browser.test.mjs` harness and needs no sign-in. Wiring it into
CI needs a `.github/workflows/` change, which lanes do not make.

## Story 50: the 28 generic stale-error actions, classified (owner decision 2 default)

The PC10.3 inventory is already attached to T1 #102 (comment of 2026-11-10).
Each row was re-checked against current `functions/src/index.ts`. All 28
still answer a stale request only with the generic `stale-revision` error and
no request-bound `status: 'stale'` reply. Under owner decision 2's default
(classify and record only), no reply envelope is added. Rows are grouped by
what a player loses when the error arrives.

| Class | Rows (inventory numbers) | What a stale rejection costs the player | Disposition under the default |
|---|---|---|---|
| Typed text | 1 `submitCivilUnrestGrievance` (L17534), 2 `publishPressDispatch` (L49183), 3 `publishWolfCommanderAddress` (L25529), 4 `submitWolfIntelligence` (L38943), 5 `publishAdmiralDirectiveCommand` (L47864), 6 `recordPresidentActionCommand` (L48008), 7 `setFleetRedAlert` (L49047) | Retyping, unless the panel keeps its draft | Generic error and live refresh. Row 1 is proven (T1.1/T1.2) and keeps its draft. Draft retention on rows 2–7 has not been audited per panel. |
| One political or loyalty choice | 8 `updatePoliticalCapital` (L48889), 9 `castPresidentialBallot` (L48558), 10 `createWolfAmnestyOffer` (L25635), 11 `respondToWolfAmnesty` (L25760), 12 `investigateAsIntelligenceAgent` (L39181), 13 `submitWolfSupplySabotage` (L37926), 14 `commitWolfCommanderAttackDial` (L25218) | Re-choosing one or two values after the live state refreshes | Generic error and live refresh |
| Wolf attack lifecycle | 15 `grantPdfFighterAcePermission` (L15352), 16 `commitPdfFighterAceCombat` (L15559), 17 `applyWolfCommanderTargetRerolls` (L31347), 18 `applyWolfCommanderRangeTargetAdjustment` (L31585), 19 `applyAegisCommandAndControl` (L31955), 20 `commitAegisEnrichedWarheadChoice` (L32406), 21 `launchAegisFighterWing` (L32731), 22 `commitWolfRangeActionChoice` (L33336), 23 `assignWolfRangeTargets` (L33529), 24 `commitWolfFighterRangeActionChoice` (L33866), 25 `commitWolfEscortRangeActionChoice` (L34154), 26 `commitWolfRangeSupportActionChoice` (L34453), 27 `commitWolfForceFieldChoice` (L34950), 28 `commitWolfBoardingDefenceChoice` (L35613) | Re-making a timed combat choice against a moving attack revision | Generic error and live refresh. If the owner wants envelopes, one attack-revision envelope could serve the whole family, because it shares the attack-revision helpers. |

Line numbers are each callable's `export const` at this lane's head. The
inventory's own open question still stands: whether any row's live listener
ends on a rules denial while its document is absent, as Civil Unrest's did.
Answer that before relying on live refresh for a row.

## Story 51: owning prompts reconciled against current proof

Each prompt's open GitHub issue is the authority. No catalog status or
definition is changed here.

| Prompt | PC10.3 briefs | State now | What this means for the prompt |
|---|---|---|---|
| P618 reconnect (#59) | L1 #99, L2 #100, L3 #101 | All closed with their children | The catalog description cites releases up to 0.5.33 and says nothing of PC10.3. It can be brought up to date through the tracker. Status stays partial until the owner accepts the evidence. |
| P620 stale recovery (#61) | T1 #102, T2 #103 | T2 closed. T1 open on owner decision 2 (story 50 above). | Partial until decision 2 is taken, or recorded as final at its default. Its catalog description cites releases up to 0.5.50 and says nothing of PC10.3. |
| P629 private projections (#62) | Q1 #107, Q2 #108, Q3 #109 | Q1 and Q2 closed. Q3's acceptance has current local evidence (below). The coordinator closes #109 at the verified deployment. | Partial. The catalog's "coverage of all hidden rolls/bonuses … remains incomplete" is now met locally; CI and deployment evidence remain. |

## #109: P629 boundaries, entitled and denied

| Boundary | Rules pair | Real read or result path, re-run in this lane | Replays, errors, events |
|---|---|---|---|
| Loyalty | `secrets` loyalty documents | `test-pc10-3-private-audiences-http.mjs`: the holder reads its own card only after the game starts; a foreign card is denied | Resume reply, refusal and member projection name no loyalty kind; members are denied the event log, and the facilitator's copy names none |
| Wolf identity | Wolf roster, Cult intelligence, suspicion history, clue disclosure, detector report and, new here, the detector test allowance (`809ad9ea7`) | Same proof: the roster stays GM-only across reconnect | A refusal is identical for a Wolf and a loyal target |
| Organiser chart | `gmDiscovery`; chart writes denied | Same proof: the GM reads it; the player chart omits organiser fields | — |
| Mission hands | Away-mission hands and pointers, VIP hands, Gorgoneion faces | `test-pc10-3-mission-privacy.emulator.mjs` Q3.1: the participant and current GM read the hand; others are denied, also after a reload | A wrong-actor error carries no card |
| Hidden rolls | Mission records are server-only | Same proof, Q3.2: only the current GM reads the committed roll | Replies, replays, pointers, events and errors carry no threshold |
| Hidden bonuses | Pointers carry the aggregate only | Same proof, Q3.3 | The per-craft breakdown is in no member read, reply, event or error |
| Notes | Loyalty census GM-only; player discoveries; courier group notes | Private-audiences proof: the census note is GM-only, recoverable and replay-safe | A refused replay and the event log omit the note |

Both proofs had drifted since #649 made the event log GM-only: they still read
it as a member. `1f82fd2ce` makes them assert the member denial and check the
facilitator's copy for secrets instead.
