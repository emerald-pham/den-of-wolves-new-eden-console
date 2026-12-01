# PC10.5 + PC10.6 lane `ring` evidence

Lane branch `lane/ring-20261201`, cut from `integration/pc10-5-6-20261201`
(main `b61c68ce5`). Tickets R1.1–R2.3 (#218–#223), parents R1 (#91) and R2 (#92).

## Source and what was imported

Main had candidate discovery and reveal projections but no candidate action
path: no planner, callable, client service or action panel. The preserved
candidate `aa9dca78` (Ring at `1cccdb6c`, passage recovery `522447d4`,
negatives `39b5a43d`) holds that family as one shared N/O/P module set, so the
lane imported it once:

| File | Import |
| --- | --- |
| `functions/src/candidatePaths.ts` (+ test) | Byte-identical. The test's research-cross case was adapted in its own commit (see R1.1). |
| `functions/src/candidateStationLiberation.ts` | Byte-identical (read by the shared callable for Station P). |
| `functions/src/candidatePathsCallable.ts` | Adapted: admission through main's actor module (`admitActor`, `requireSignedInUid`); no standard procedure audit (main's audit system differs); no player-removal alert (module absent on main); local `CandidateDebriefPathStep` type instead of the unported `sessionDebrief.ts`. The private `candidateCalculationAudits` receipt and the request-bound `candidateActionReceipts` stay. |
| `functions/src/candidateAvailability.ts` | Adds the Engineering Shuttle catalog and craft-reservation parser/reserver. |
| `functions/src/index.ts` | Exports `readCandidateWorkspace`, `executeCandidateAction`, `selectCandidateEdition`. No `commitTerminal` is wired (see assumptions). |
| `functions/src/actionAdmission.ts` | Admission rows for the three callables, with `ownReceipt` for the two writers. |
| `src/lib/candidateService.ts`, `src/components/CandidatePreparationPanel.tsx/.css` (+ tests) | Imported, then adapted to main's callable command transport, `ClientGuardError` and `caughtErrorMessage`. |
| `src/components/CandidateRevealPanel.tsx`, `src/routes/GmConsole.tsx` | Mount the panel in the player's discovery section and in GM Console. Existing reveal content is kept. |

Accepted evidence kept at its original source and class: the paid Ring success
and displayed ending (`1cccdb6c`), original-request passage recovery
(`522447d4`) and the 60-case source negatives (`39b5a43d`). None of it is
recreated or relabelled here. The outer private/public observer timeout from that
run is still failed. P647's explicit P559 prerequisite is unchanged: nothing
here touches Station liberation authority.

Seams tested: the pure planner (`candidatePaths`), the callable adapter
(`createCandidateCallables`, with an in-memory transaction fake and with the
real Firestore emulator), the rules (`tests/rules/candidatePrivacy`), the
client projection (`candidateService`) and the ordinary panel consumer.

## R1.1 #218

**Built:** the Ring family import above. The ordinary Ring view lists each
missing prerequisite from the current entitled server state, and an unready
passage is refused with no fuel, receipt or state change.

**Commits:** `c817efa81` (tests: RED), `781687b2f` (test adaptation), `e300dfa39`
(governance declarations: RED), `5e97cba52` (implementation), `bb779c1f0`
(client transport repair: RED was the existing `functionsSdkBoundary` and
`panelErrorCopy` checks failing in the full suite).

**RED observed:** `CandidateRevealPanel.ringReadiness.test.tsx` failed on its
assertion: the discovery panel had no live Ring readiness. The domain, callable
and client tests failed because their modules were missing. The governance
tests failed because no admission row or source existed.

**Test adaptation:** the imported case "uses canonical printed crosses…" asserted
the candidate's unported pre-cross research model. Main stores printed crossed
boxes (0–5), so the Home four-cross and Deluxe completion limits are asserted
at 4 and 5. The legacy-overflow sub-case is candidate-only and was removed.
**Governance tests extended, not weakened:** `terminalFreezePolicy.test.ts`
classifies the read as read-only and the two writers as delegated active-phase
guards. `commandReceiptAdoption.test.ts` declares the candidate receipt as an
own-receipt exception, which needs review.

**Focused results:** `candidatePaths.test.ts` 31 pass; `candidatePathsCallable.test.ts`
R1.1 4 pass; client: `candidateService` 7, `candidateWorkspaceAuthority` 19,
`CandidatePreparationPanel` 20, `CandidateRevealPanel` 14 + ring readiness 1, all pass.

## R1.2 #219

**Proof only.** The imported transaction passed on arrival, and no defect was found.
**Commit:** `972ec6915`. Three callable cases: the Admiral (AEGIS materials),
the Shepherd Scientist holding Endeavour (five four-cross tracks) and the Philia
holder each complete repair through the ordinary callable. Materials are debited
once, research is not consumed, Philia is reserved and undocked, three private
calculation receipts are written, and the workspace then shows the Ring repaired
with passage available. A non-Scientist, a non-holder, a foreign ship and an
under-crossed track are each refused with no state change. An exact retry
replays, and a changed or foreign retry is refused.

## R1.3 #220

**Proof only, real emulator contention.** **Commit:** `a730839b7`,
`functions/src/candidatePathsCallable.emulator.test.ts`, run with
`node scripts/test-command-receipt.emulator.mjs functions/src/candidatePathsCallable.emulator.test.ts`
on emulator slot 10: 4/4 pass (16.4 s).

- Two distinct same-revision material requests: one commits, one is refused, with one debit.
- Overlapping research tracks: one commit, and no duplicate track.
- Two Engineering Shuttle commits: one reservation.
- Three concurrent duplicates of one request: one commit and two replays, with one debit.

**Limit:** ship-counter authority from `index.ts` is stubbed in this table. It
is covered by its own tests. The source-level fake-transaction concurrency
negatives at `39b5a43d` remain a separate evidence class.

## R2.1 #221

**Proof only.** **Commit:** `b581963fa`. Each ship pays five of its own fuel
once, and an exact five-fuel ship crosses to 0. An unfuelled ship (4) is refused
with no charge and stays awaiting, with the workspace reason "Five fuel
required.", while a fuelled ship still crosses. Neither an exact retry nor a
fresh request for a crossed ship charges again, and another crew's ship is
refused. Panel consumer: the unfuelled ship's Cross Ring control is disabled
with its reason, and a fuelled ship sends its own `ring-passage` choice.

## R2.2 #222

**Proof only.** **Commit:** `411ee064c`.

- Passage records one durable `candidateVesselOutcomes` entry and a `candidateDisposition` for that ship's crew only.
- The member workspace shows crossed, fuel spent and "Original result retained." with no private arithmetic. Only a verified GM instance reads the calculation receipt.
- Another fleet group's workspace contains nothing about the Ring result, and its player cannot read fleet 1.
- The crossed crew is refused a fresh choice. After the session moves to `debrief`, the exact receipt still replays and the workspace stays readable with "Gameplay is complete".

## R2.3 #223

**Proof only.** **Commit:** `b31c22a55`.

- An ordinary player's sabotage is refused, and so is a GM with no instance or a foreign one, each with no change.
- Sabotage before any paid crossing is refused.
- After a real paid crossing, the facilitator choice records `sabotagedAt` and the group outcome once. That covers the blocked Wolf pursuit summary for Home, the crossed ship, and the left-behind ship and crew disposition. The calculation (`opposite-side-sabotage`) stays GM-private.
- The other fleet group sees nothing of the sabotage. An exact retry replays. A second sabotage is refused as "already committed", and a foreign actor replaying the request is refused.
- When this is the last group, the injected ending handler is called exactly once with the candidate input (`ring-far-side-sabotage` human call, left-behind loss).
- With no ending handler wired, the sabotage fails closed and writes nothing.
- Panel: a player never sees the choice; the GM sees it, with the ships that will stay behind, and sends `sabotage-ring`.

Rules: `tests/rules/candidatePrivacy.rules.test.ts` denies raw client get,
list and set on `serverState/candidates`, `serverState/candidateStationLiberations`,
`candidateActionReceipts`, `candidateCalculationAudits` and `deepNebulaScans` to
an actor, a peer and the GM. `npm run test:rules`: 6 files, 183 tests pass.
No `firestore.rules` change was needed.

## Lane-wide validation

- `npm test` (unit + functions) at `5e97cba52`: 9876 pass, 3 fail. Those three were the transport and error-copy checks, fixed in `bb779c1f0` and rerun green.
- After merging integration tip `8cdf3e49e` (docs only): focused Ring and governance tests pass (functions 150, unit 68). The final `npm test` passes: 702 files, 9892 tests.
- `npm run lint`: 0 errors. `npm run build` and `npm run build --prefix functions` pass, and `node scripts/check-bundle-size.mjs` passes. `npm run test:copy-consistency` and `test:font-consistency` (63) pass. `git diff --check` is clean.
- `npm run test:ticker:browser`: the first run timed out at `press/ready/normal/1440x900`, with the Press view showing offline. That run overlapped other local test runs on this host. The rerun with nothing else running passed: 47/47 node checks, 24 smoke cases and both lifecycle proofs.

Rendered inspection used a throwaway Vite harness: the real panel and CSS with
a stubbed service, removed afterwards. Chromium ran headless through the locked
Playwright install. That was chosen for scripted viewport and 200% text
emulation on an inert component with no sign-in context. Two scenes were
captured: a player with Ring repair pending, and the GM with the Ring repaired,
mixed ship results and sabotage. The sizes were 320×844, 844×390, 1440×900 and
320×844 at 200% root text, all with reduced motion.

- No horizontal overflow (scrollWidth equals clientWidth everywhere), and no clipped control or text.
- Every button, select, number input and research-track label is at least 44 px tall. Keyboard Tab reaches the controls.
- Fonts are the CIC mono stack: h3 18.72 px, body 16 px, buttons 11.52 px (main's shared `.cic-action-button` size).
- Screenshots are in the session scratchpad, `ring-render-out/`.

**Limit:** this is not a native gameplay run. It is not an actual-build
typography review, and it is not the composed in-session layout.

After merging the advanced integration tip (station lanes), with the Station
exclusion applied: lint passes, both builds pass, the bundle check passes, the
Functions test typecheck passes and `git diff --check` is clean. `npm test`:
703/704 files and 9914/9919 tests pass. The 5 failures are all in
`src/config/implementationProgress.test.ts` (catalog versus changelog totals).
Every input of that test is identical to the integration tip, because this lane
changes no catalog, changelog or tracker file. The failure comes from the
integration's tracker snapshot refresh, and the orchestrator owns that metadata.
The ticker gate was not rerun after this merge.

## Integration repair: Station stays on its own path

After merging the station lane, the integration had two Station paths: its
own `serverState/ancientStation` liberation and Reactor path, and the imported
candidate-path P branch. The candidate branch could offer a second Station
Reactor contribution, counted in a separate store. The RED test is
"Station P stays on its own Reactor path", committed alone. The fix makes the
candidate callable ignore P discoveries, so it shows no P view and refuses any
P action. Integration merge `a997a02d6`, test commit, then fix commit
(see the lane log).

## Unresolved acceptance and limits

- **Ending wiring:** `commitTerminal` belongs to the debrief family (E1). Until integration wires it, an action that would settle every active vessel fails closed and keeps its choices for an exact retry. In a single-group game that includes the final Ring sabotage. R2.3 is proven at the callable seam with an injected handler only.
- **No fresh native gameplay run.** All new evidence is focused callable, emulator, rules or component evidence. Continuous-game proof stays with V1 and the PC10.6 release.
- **Consumed Engineering Shuttle:** it is undocked and reserved. On main, other craft callables do not check `candidateCraftReservations`; the candidate's cross-callable exclusion was not imported.
- **Removed from the port:** player-removal alerts for left-behind crews, the standard procedure audit, and an `actionAudits` record for candidate actions.
- **Duplicate prompt:** at Cycle 6 a player sees the plan encouragement twice, once from the discovery panel and once from the preparation panel.
- **Refusal copy:** a crossed ship's fresh contribution is refused with the planner's "lost or destroyed ship" message. Main's error normaliser shows players generic guidance for failed-precondition refusals, so the workspace reasons carry the player explanation.

## Assumptions

- **A1:** with no ending handler, the settling candidate action fails closed and does not invent a success ending on main.
- **A2:** the Engineering Shuttle catalog (`philia`, `blacksmith`, `black-sheep`, `condor`, `chacau`, `wobbly`, `ally`, `macaw`) is taken from the accepted candidate, not re-derived.
- **A3:** the own-receipt exception keeps the accepted `candidateActionReceipts` shape rather than moving it onto the command-receipt module. That migration is a follow-up.
