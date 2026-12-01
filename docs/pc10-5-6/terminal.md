# PC10.5/PC10.6 lane `terminal` — F1, F3, F3A and L2.3/L2.4 evidence

Branch `lane/terminal-20261201`, worktree `dow-worktrees/lane-terminal`, based on
`integration/pc10-5-6-20261201` (tip `e26c6acf5` with the debrief lane's
`commitTerminal`, `beginSessionDebrief`, `closeSession` and closed-history read).
GitHub issues #119, #320, #321, #121, #245 and #246 remain the authority for each
definition; this file records the evidence.

**Evidence class.** Every result here is local proof, mostly through the real
built callables on Auth, Firestore and Functions emulators. The returning actor is
the app's own client stack (`src/lib` Auth, Functions and Firestore listeners);
the other actors call the callables over HTTP with Auth-emulator tokens. The
starting session state is a rules-disabled fixture, never the actor under test.
No CI, deployment, live Firebase or full browser gameplay is claimed.

**Command.** `node scripts/test-pc10-3-projection-reconnect.emulator.mjs <file>`
after `npm run emulators:configure -- auto` (row 1 was used). It builds
Functions and runs the selected `tests/reconnect/*.emulator.test.ts` under
`firebase emulators:exec`.

**Functional changes: none.** Every ticket here was met by current
implementation once a legitimate setup was used. The work is proof only: no
product source, callable, rule, trigger, threat-model anchor, version or
changelog changed. With no functional change there was no RED to observe;
the setup diagnoses below are recorded failures of illegitimate fixtures, not
product defects.

**Agreed test seams** (chosen from the tickets' testing boundaries, not asked
of the owner): the deployed callables plus the client's own listener/reader for
the returning actor (catches authority, replay, projection and reconnect
behaviour; misses rendered layout and real multi-browser timing), and one
rendered consumer check where a UI decides what the player sees (catches a
client-only label or a stale cache; misses server authority).

## F1.1 #119

**Built (proof).** `tests/reconnect/terminalLossReconnect.emulator.test.ts`:

- *Total fleet loss.* With Shepherd already destroyed and every Aegis damage
  card already drawn, the facilitator's ordinary `addShipDamage` (after the real
  `setGmShipConsoleWriteGrant`) exhausts the Aegis deck. That transaction commits
  `phase: 'failure'`, `gameOutcome.cause: 'total-fleet-loss'`, the survivor
  ledger and removes `turnPhase`. The member, offline during the draw, gets the
  failure as the first listener event after reconnecting. The exact retry
  returns the original draw, and new damage, `advanceTurn` and `requestScout`
  are refused without writing. `beginSessionDebrief` freezes a `failure-review`
  snapshot with cause `total-fleet-loss`, and `closeSession` closes it. The
  member's `resumeSession` reload is read-only and keeps the ending. The terminal
  draw still replays its original result after closure.
- *Pursuit 10.* With pursuit at 9 and the only ship's emergency jump spent, the
  GM's `advanceTurn` commits `pursuit-limit` failure in Cycle 4. The member
  reconnects to it, the exact advance replays, a further advance is refused, and
  `beginSessionDebrief` freezes it as `failure-review`. The accepted F2 Pursuit
  close/history at `2c2acd10` is retained and was not re-run.
- *Client-only label.* An `EndgameDialog` test checks that an active session
  holding a loss label and a destroyed ship shows no endgame and no loss copy.
  The same outcome under the committed `failure` phase shows the total-loss copy.

**Commits.** `84db72a73` (total loss + dialog), `710bd49dc` (Pursuit 10).

**Results.** Emulator file 3/3 pass;
`npx vitest run --project unit src/components/EndgameDialog.test.tsx` 6/6 pass.

**Setup diagnosis.** The first total-loss attempt was refused with "The
authoritative shuttle custody state cannot preserve craft during destruction."
The fixture listed an active role (`shepherd-captain`) with no holder and left
shuttle custody to be derived. A legitimate setup, where every active role is
held and the Starlight's custody belongs to the Wing Commander, destroys
normally. The first Pursuit attempt opened the emergency-jump window as
designed, because the ship had not spent its emergency jump. Neither is a
product defect. The earlier failed 100-draw run stays explained by AEGIS hull
recycling.

**Proof limits.** The starting state is a fixture, and the debrief is the
result-only `failure-review` form. Only the dialog was rendered for the label
check; no full browser game ran.

## F3.1 #320

**Built (proof).** `tests/reconnect/arrestRecoveryReconnect.emulator.test.ts`.
The returning facilitator is the app client. It calls the real
`calculateArrestPosse` and `resolveArrestPosse` for two targets (wolf agent and
wolf cult, suspicion 14, three present players). It follows the case with
`subscribeGmArrestPosseCalculation` and `subscribeGmArrestCase`, the listeners
`GmConsole` uses. After a transport drop, listener stop and real `resumeSession`,
the listeners return the same pending case: `pending-resolution`, turn 3,
`deadlineCycle` 4, revision 1, 3/3 players. The original posse request replays
its committed result. A second arrest of the same prisoner is refused, and the
stored case is unchanged byte for byte. The lawful next action, the prisoner
ruling, is refused as "due in the next Team Phase". A non-facilitator cannot
rule or re-run the arrest.

**Commit.** `7d689daf8`. **Result.** Part of the emulator file below, 3/3 pass.

**Retained.** The arrest-proof contracts already on main
(`scripts/pc10-political-crisis-arrest-proof*.mjs`, from the preserved candidate
`aa9dca78`) are unchanged and remain contract-level. The accepted sparse
acting-command mutiny (F2 `2c2acd10`) and the unfinished-candidate continuation
(`b000cbe3`/`42910152`) are retained exactly. No abandonment endpoint or refund
was invented.

## F3.2 #321

**Built (proof).** Same file. The real `advanceTurn` to Cycle 4 holds the timer
at the cycle briefing (`turn-interstitial`). The real
`clearTurnAdvanceInterstitial` then starts the deadline Team Phase. A
facilitator reconnect and `resumeSession` leave `currentTurn` 4 and
`turnPhase.teamPhaseEndsAt` unchanged, so the timer was not restarted and the
deadline was not moved. An in-time `released` ruling commits `deadlineMet: true`
once; its exact retry replays, and a different ruling for the same case is
refused. For the second prisoner, the deadline passes, the real
`beginOpenAirspacePhase` lifts airspace, and the facilitator reconnects again.
An ordinary release is then refused ("After the next Team Phase deadline…").
A reasoned `facilitator-resolution` commits `deadlineMet: false` once and
replays exactly. A new arrest of a prisoner with a terminal outcome is refused.

**Commit.** `7d689daf8`. **Result.** Emulator file 3/3 pass.

**Proof limits.** Real time cannot pass a 5-minute Team Phase inside the test, so
one fixture write moves only `turnPhase.teamPhaseEndsAt` into the past, as
elapsed time. The server's own callable then lifts airspace. The GM console was
not rendered; its listener inputs were used. A first attempt without a seeded
`serverState/navigation` was refused at `advanceTurn` ("Pursuit authority is
malformed"). A lazily created navigation record had no entry for the existing
fleet group. The fixture now seeds navigation as a real game start does; see
the follow-up below.

## F3A #121

**Built (proof).** `tests/reconnect/rulingRecoveryReconnect.emulator.test.ts`
uses the existing `authorFacilitatorRuleCall` committed-ruling path, with its
recorded `source` interpretation and no pending-call state. The GM commits a
`selected-player` ruling while the recipient (app client) is offline. On
reconnect, the recipient's own `subscribeSessionState` `onFacilitatorRuleCall`
listener delivers the exact ruling (call id, revision 1, ambiguity, source,
decision). The exact GM retry adds no revision (`gm-current` stays revision 1).
A stale-scope call (revision 0), a player author and a foreign author are
refused. A foreign player cannot read the recipient's copy or `gm-current`.
The next legal change is a superseding call at revision 1. That call withdraws
the recipient's copy (the listener receives `null`) and links
`supersededByCallId`.

**Commit.** `09817ce95`. **Result.** Emulator file 3/3 pass.

**Recovery binding for F3/P650 accounting.** The recipient copy is
`sessions/{id}/facilitatorRuleCalls/recipient-{uid}`, read through the session
listener. Replay is bound to the receipt keyed by `requestId` and the actor.

**Proof limits.** A ruling has no game-state consequence beyond its recorded
decision. The "next legal action" shown is the facilitator's supersede path. No
rendered recipient UI.

## L2.3 #245

**Built (proof).** `tests/reconnect/candidateEndingReconnect.emulator.test.ts`
runs one continuous Ring (N) session through the real `executeCandidateAction`
and `readCandidateWorkspace`. The returning member (Admiral, app client) pays 6
Aegis materials, then goes offline. The Shepherd Scientist pays 4 materials and
the five research tracks, and the Engineer commits the Philia (revision 4,
Ring repaired). On reconnect, the member's workspace read returns revision 4
with 10/10 materials, 5/5 research, shuttle committed, repaired, and no private
calculations. The member's original paid request replays as `replayed` without
a second debit (Aegis materials 4). A stale new contribution is refused, and a
non-member's read is `PERMISSION_DENIED`. Consumer check:
`CandidatePreparationPanel` drops its pre-disconnect "6/10" readout while
offline and re-reads on reconnect. It then shows the current repaired workspace
with no contribution control and sends no action.

**Commit.** `d5e4818af`. **Results.** Emulator file 3/3 pass;
`npx vitest run --project unit src/components/CandidatePreparationPanel.test.tsx`
21/21 pass.

**Retained.** The PC10.3 reveal proof
(`candidateProjectionReconnect.emulator.test.ts`) and the R1.3 contention proof
are unchanged.

## L2.4 #246

**Built (proof).** Same session. Both ships pay their passage. The member goes
offline while the GM's far-side `sabotage-ring` settles the last group through
`commitTerminal` (`phase: 'debrief'`, `source: 'candidate'`, success, N). The
member's first listener event after reconnecting is the debrief. Its own
`getCurrentMemberSession` returns the member projection: N requirements met,
the recorded far-side sabotage call, and no group ids or audience markers. The
member's original passage replays its original result, and new candidate
actions are refused. After the GM's `closeSession`, the member's
`resumeSession` returns `closed` with a blank join code and the same explained
snapshot. It carries none of `shipResources`, `shuttleControl`,
`shuttleDockings`, `turnPhase` or `activeRoleIds`. The workspace read reports
"Gameplay is complete", and actions stay refused.

**Commit.** `d5e4818af`. **Result.** Emulator file 3/3 pass.

**Retained.** The debrief lane's final-cycle reconnect and closed-read proof
(`debriefProjectionReconnect.emulator.test.ts`) is unchanged. This adds the
candidate-explained closed read that lane left at the reader seam.

**Proof limits.** Fixture start, one fleet group (foreign-group withholding is
the debrief lane's reader-seam proof), no rendered endgame dialog in this run.

## Shared checks

Final results after merging the integration tip are listed in the lane report:
the five emulator files together, the two unit files, `npm run lint`,
`npm run build`, `node scripts/check-bundle-size.mjs` and `git diff --check`.
Functions source did not change, so the Functions build ran only inside the
emulator script.

## Assumptions (fail-closed choices)

1. For F3A, the "next legal action" after a committed ruling is the
   facilitator's superseding call at the current revision. The recipient gains
   no new action from a ruling.
2. For F3.2, the deadline is the deadline cycle's Team Phase end. A reconnect
   must not change `teamPhaseEndsAt`. After it passes, only a reasoned
   facilitator resolution is legal, as the callable enforces.
3. Elapsed time in F3.2 is represented by moving only the stored Team Phase end
   time; the transition itself is the server's own callable.

## Follow-ups (not filed)

- A lazily created `serverState/navigation` record can hold
  `pursuitGroups: {}` for a session whose fleet group already exists, after
  which `advanceTurn` refuses with "Pursuit authority is malformed". This was
  seen only with a fixture that skipped the game-start navigation seed.
  Investigate which writer creates the empty record. It does not block these
  tickets.
- The member session projection derived `activeVesselIds` including `dione`
  from an active `dione-engineer` role, while the stored session listed only
  Aegis and Shepherd (a fixture copied from R1.3). Check whether the projection
  should follow the stored vessel list. It does not block these tickets.
