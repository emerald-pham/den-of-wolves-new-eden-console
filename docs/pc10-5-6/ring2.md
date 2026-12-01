# PC10.5 + PC10.6 lane `ring2` evidence

Lane branch `lane/ring2-20261201`, cut from `integration/pc10-5-6-20261201` at
`70a78236b` (the Ring lane merged). The integration tip `e26c6acf5` (debrief
lane, E1/E2) was merged at `7c2d87957`. Tickets: Y1.1–Y1.3 (#255–#257),
follow-ups #584, #582, #583, #585, the R2.3 #223 ending, and V1 #116.

Seams tested: the candidate callable adapter (`createCandidateCallables` with the
in-memory transaction fake, and with the real Firestore emulator), the craft
callables through their existing handler fixtures, the client player parser
(`subscribeSessionState`), and the ordinary panel consumers.

## #584 Ring actions on the shared command receipt with the GM procedure record

**Built:** `executeCandidateAction` and `selectCandidateEdition` run through the
command-receipt module (`runCommandReceipt`) at
`sessions/{id}/commandReceipts/{requestId}`. Both `ownReceipt` rows in
`functions/src/actionAdmission.ts` and both `OWN_RECEIPT_EXCEPTIONS` entries are
removed. Ring contributions (`ring-repair-contribution`, server rules), passage
(`ring-passage`, server rules) and far-side sabotage (`ring-sabotage`,
facilitator) each write the standard `actionAudits/{requestId}` record and the
facilitator-only `actionAuditDetails/{requestId}` (choice, reply, calculation and
ship consequences). Rules already limit both collections to the GM
(`tests/rules/firestore.rules.test.ts`, actionAuditDetails cases); no rules change.

**Commits:** `29fcb6aa6` (RED), `c6b5d27e7` (implementation).

**RED observed:** the two new callable cases found no `commandReceipts` receipt
or audit; the adoption test failed "declares, with its reason, each action that
keeps its own receipt path" (16 declared vs 14 listed) and "leaves no
hand-written command receipt" (`candidatePathsCallable.ts`).

**Behaviour kept:** exact replay, foreign actor (`permission-denied`) and changed
payload (`failed-precondition`) are unchanged in the existing R1.2/R2.1/R2.3
cases. A moved revision is still refused (`Candidate revision changed`) rather
than stored as a stale reply: the stale hook throws, so nothing is written.

**Changed by design (assumption A1):** the module's declared order checks the
Wolf-attack hold and the revision before the domain step. A *fresh* request for
an already crossed ship is therefore refused during an unresolved attack or at a
stale revision instead of recovering the crossing; at the current revision it
still recovers the original crossing, now stored as a no-op receipt so its own
retry replays. The row already says a fresh action is refused during an attack.

**Tests changed (reasons):** `commandReceiptAdoption.test.ts` drops the two
exception entries (the change under test). `candidatePathsCallable.emulator.test.ts`
counts `commandReceipts` instead of `candidateActionReceipts`, the same one-receipt
assertion at the shared location. No assertion was weakened.

**Focused results:** `candidatePathsCallable.test.ts`, `commandReceiptAdoption`,
`terminalFreezePolicy`, `actionAdmission`, `actionAudit`: 136 pass. Functions
suite: 305 files, 5722 pass.

## Y1.1 #255 Recover a committed Ring contribution

**Proof only** (on the #584 module path). **Commit:** `fcf04bfbb`.
The Admiral's materials contribution commits; the acknowledgement is lost; the
player disconnects (retry refused `permission-denied`, nothing else changes),
reconnects with a fresh server presence timestamp and retries: the original
receipt replays exactly, the ship keeps 6 materials, the site 4, revision 1, one
procedure audit. A changed amount and a foreign actor are refused.

## Y1.2 #256 Recover a committed Ring fuel payment

**Proof only.** **Commit:** `fcf04bfbb`. Two ships pay their own five fuel
(20→15 and the exact 5→0); both crews disconnect and reconnect; each exact retry
returns its original per-ship fuel result with no second charge and one audit each.

## Y1.3 #257 Recover committed Ring passage

**Proof only.** **Commits:** `fcf04bfbb`, `e3fcec325`.

- Callable fake: an exact retry and two copies of a fresh request (the client
  lost its original id) all return the original crossing; one charge, one
  `candidateVesselOutcomes` entry, revision unchanged, one audit. After the
  session moves to `debrief` the fresh request still replays; a foreign actor is refused.
- Emulator (row 2): the original request twice and a fresh request race for one
  ship. Exactly one commits; the loser read the old revision and is refused with
  no charge; the winner's exact retry and a fresh request at the current revision
  both recover the crossing; fuel 15, one outcome, revision 4, one audit.
  The first run of this case expected the loser to replay; it was refused at its
  old revision instead (A1). The expectation was corrected in `e3fcec325`; the
  failure is kept here.
- Panel consumer (`CandidatePreparationPanel.ringRecovery.test.tsx`): after a
  reload the panel offers only "Retry original candidate request", keeps new
  choices disabled, resends the saved attempt unchanged and shows
  `ORIGINAL RESULT // …`.

Emulator command: `node scripts/test-command-receipt.emulator.mjs
functions/src/candidatePathsCallable.emulator.test.ts` — 5/5 pass (R1.3 four
cases unchanged on the module, plus Y1.3).

## R2.3 #223 ending

The debrief lane wires `commitTerminal` and the survivor ledger into
`createCandidateCallables` in `functions/src/index.ts` (verified, not re-added).
**Proof only.** **Commit:** `2fb341423`. With the real `commitTerminal` from
`sessionDebrief.ts`: in a single-group game the last paid crossing leaves the
session active; the GM's far-side sabotage moves it to `debrief` with
`gameOutcome` `candidate-complete`, and the snapshot carries the Ring path
(repair, AEGIS crossing with five fuel, sabotage), the human call and the
left-behind Shepherd. An exact sabotage retry and the crossing retry replay; a
second sabotage is refused; no document changes after the ending.

## #582 A Ring-consumed Engineering Shuttle cannot act again

**Built:** `requireCandidateCraftNotConsumed` in `candidateAvailability.ts`,
called for fresh commands only (so earlier receipts still replay) in shuttle
movement (`requireMissionMovementAvailable`: departure, transit, retarget, scout
taxi), control transfer, cargo, recharge, evacuation, arrival, and the Philia,
Blacksmith, Macaw, Chacau and Ally repairs. Reason: "This Engineering Shuttle
was used to repair the Ancient Jump Ring and cannot act again."

**Commits:** `59ac6535d` (RED), `20ab845ff`.

**RED observed:** no reachable path accepted the consumed shuttle (the Ring
undocks it), but every path refused it as a docking fault: Philia repair "Philia
repairs require one authoritative docked host", departure "The shuttle has no
legal local origin dock". The RED is the untrue reason; unconsumed craft stay
covered by the existing suites (Functions 305 files pass).

## #583 Crews left behind by the Ring are told privately

**Built:** the client keeps the player's own server-written
`candidateDisposition` (exact `code`/`outcome`/`cycle`, anything else dropped).
`CandidateRevealPanel` shows a left-behind crew one private region, "Left behind
at the Ancient Jump Ring", saying the ship stayed behind after the far-side
sabotage, that its New Eden actions are over and its result stays in the debrief,
to ask the GM what the crew does next, a Return to Roles link and Acknowledge.
Acknowledgement is a per-viewer convenience in local storage; a retry or
reconnect re-renders the same single notice until acknowledged, and never after.

**Commits:** `977750d07` (RED), `bf0ace092`.

**Assumption A2:** "shows the message once, not again" is read as one notice,
not repeated, and gone once acknowledged. No server write was added: the
disposition is already on the player's own record, readable only by the group
(players rules), which already sees the Ring result in the workspace.

## #585 One Cycle 6 prompt and the true refusal reason

**Built:** the discovery panel keeps the single Cycle 6 prompt and passes
`planPrompt={false}` to the embedded preparation panel (its standalone default is
unchanged, as its existing test expects). A crossed ship's fresh action is
refused with "This ship has already crossed the Ring. Its original result is
retained." (`settledOutcome` on the ship authority).

**Commits:** `a032de607` (RED), `1b9e50b5b`. `npm run test:copy-consistency` passes.

## V1 #116 Ring end-to-debrief native proof

Pending in this file until the run is recorded below.

## Lane-wide validation

- `npm test` after the last code commit: 713 files; 10004 pass, 5 fail, all in
  `src/config/implementationProgress.test.ts` (catalog versus changelog totals).
  This lane changes no catalog, changelog or tracker file; the same failure is
  recorded on the integration branch in `ring.md`.
- `npm run build` and `node scripts/check-bundle-size.mjs` pass; `session-runtime`
  is 510,505 B against 512,000 B (+513 B from #583's notice and parser).
- Ticker browser gate: see below.

## Unresolved acceptance and limits

- **Airspace closure with a consumed standard shuttle (follow-up, not fixed):**
  by code reading, `resolveAirspaceClosureShuttleParking` and Wolf-attack parking
  expect every enabled standard shuttle (Philia, Blacksmith, Black Sheep, Condor,
  Chacau, Macaw) to have a dock or transit. After the Ring consumes one, the next
  closure would throw "Every represented shuttle must have exactly one parking
  source". Not reproduced in a run; it blocks continued play after Ring repair
  in a multi-group game.
- No Nebula (O) or Station (P) procedure audit: those codes are excluded from
  this callable and have their own paths.

## Assumptions

- **A1:** the module's shared order (hold, revision, then the step) applies to a
  fresh request for an already crossed ship; at the current revision it recovers
  the crossing.
- **A2:** see #583.
