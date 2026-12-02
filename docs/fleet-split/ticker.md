# Fleet split lane: ticker

## #644 Press and ship broadcasts reach only their own part of the fleet

Status: met, pending independent risk review. No version, changelog,
tracker or workflow file was edited.

### What was built

- **One ticker stream per part.** `fleetTicker.split` (on the
  facilitator-only session root) holds a stream for each fleet group while the
  fleet is split. Every existing reducer (`publishFleetTicker`,
  `dismissFleetTicker(Source)`, `retireAirspaceFleetTicker`,
  `recoverActivePressMessages`, `reconcileFleetTicker`) now runs once per
  stream, so each part follows the unchanged pool, priority, Stand Down and
  handoff contract. The root fields stay the facilitator's combined stream. A
  fleet that has never split has no `split` and behaves exactly as before.
- **Audience.** A transmission with `audienceGroupId` reaches only that part
  (plus the combined stream). Press uses the Press Officer's fleet group;
  the Admiral's warning and AEGIS Stand Down use the part holding AEGIS
  (`split.aegisGroupId`, set at each partition). All other sources are
  fleet-wide (readings below).
- **Partition.** `confirmFleetPartition` now calls `repartitionFleetTicker`:
  first split seeds each part from the shared history, keeping Press copy only
  in the Press holder's part and red-alert copy only in AEGIS's part; a further
  split copies the stream of the group its ships came from; parts that rejoin
  merge (withdrawn dispatches stay withdrawn); one group drops `split`. Empty
  parts receive the current ATC baseline. Dispatch records running in no stream
  are pruned.
- **Projection.** `getCurrentMemberSession` gives a member only its own part's
  stream, only the dispatches on that stream (revision visible to the Press
  holder only, otherwise 0), and `fleetRedAlert` only if the reader's group
  holds AEGIS. It adds `broadcastAudience: { vesselIds }` while the fleet has
  more than one group. Facilitators reading through the projection get the
  combined stream without the split key.
- **Side channels closed.** Split message identities are a SHA-256 of a
  server-only salt and a counter (dependency-free, because `memberSession.ts`
  is also bundled for the browser), so a part cannot count another part's
  messages; per-part revision and sequence counters move only with that part.
  A part-scoped publish, withdrawal or warning no longer flips the shared
  `turnPhase.airspace.tickerActive` flag and writes no `events/fleet-ticker-*`
  entry (that collection is listable by every member).
- **Withdrawal.** While split, Press may withdraw only a dispatch running in its
  own part; the withdrawal changes only that part and the combined stream. A
  copy still running in another part keeps its record until that part rejoins.
- **Press console.** While split (and once the parts have their own
  streams), the desk shows
  `FLEET SPLIT // DISPATCHES REACH AEGIS, DIONE ... ONLY`.
- `docs/TICKER_BEHAVIOR.md` gains "Split fleet audiences".

### Source readings (rules through the `den-of-wolves-new-eden` skill)

| Source | While split | Reading |
| --- | --- | --- |
| Press | Press Officer's part | Split fleet: players may not communicate between parts |
| Admiral warning, AEGIS Stand Down | AEGIS's part | Ship-originated; follows its source |
| ATC Cycle 0 | Every part | Fleet cannot be split at Cycle 0 |
| ATC airspace phase | Every part | "Facilitators announce phase and turn changes"; one shared server clock |
| ATC Wolf attack closure / reopening | Every part | Facilitators declare the attack and all players dock; one shared server airspace state |
| Fleet clocks on hold / emergency pause | Every part | Facilitator clock control |
| Finale credits | Every part | End of game for the room |

### Commits (test before code)

| Behaviour | Failing test | Implementation |
| --- | --- | --- |
| Per-part streams, split, merge, rejoin | `de999e899` | `ba7118851` |
| Member projection | `e4895ebba` | `5954b49b5` |
| Facilitator projection without key | `f46e91805` | `f6aea5861` |
| Press publish/withdraw, Admiral warning/Stand Down | `78ee143de` (+ test fixes `798bd5efa`, `556a1e446`) | `b44b93ac3` |
| Partition seeding and rejoin | `32d57a8e7` | `ed7e3d544` |
| Press console reach line | `8d3946adb` | `f5d56bbd0` |
| Member event stream | `dc035402a` | `b0dfaf8d1` |
| Reach line only once streams are split | `2a07601d4` | `64f814ce3` |
| Browser-safe reducer (existing bundle-privacy and proof-port tests failed) | existing tests | `76a2904fc` |
| Rules pin (no rule change needed; passed first run) | `b5af02391` | — |
| Contract | — | `90891f435` |

Test changes: `798bd5efa` corrects my own new test's expected casing (the
callable keeps typed text); `556a1e446` types my new test's request helper.
New tests were appended to `jumpCallable.test.ts`, `PressDispatch.test.tsx` and
`firestore.test.ts`; no existing test was changed, skipped or deleted.

### Focused commands and results

- `npm run test:functions`: 309 files, 6065 tests passed (pre-merge).
- `npm run test:rules` on emulator row 7 (ports 8150/5071/9169): 8 files,
  192 tests passed, including `tests/rules/splitFleetBroadcast.rules.test.ts`
  (GM reads the split record; the other part's member, and Press, are denied
  the raw root; members cannot write it).
- `npm run test:unit`: first run had 4 failing files (bundle privacy, proof
  ports) because `node:crypto` entered the browser bundle through
  `memberSession.ts`; fixed in `76a2904fc`; those files then passed.
- `npm run lint`, `npm run test:copy-consistency`,
  `npx vitest run --project unit src/repositoryGuidance.test.ts`: passed.
- Render inspection (temporary uncommitted page rendering the real
  `PressDispatch`, Playwright Chromium because Claude in Chrome was not
  connected): 320px phone, 390px phone at 200% text, 1440px desktop and
  844x390 short landscape, normal and reduced motion. The reach line wraps,
  keeps the desk's mono font (9.92px, same as dispatch copy), no horizontal
  overflow, fonts loaded; absent for a whole fleet. No route, return control or
  navigation changed.

- `npm run test:ticker:browser` (pre-merge, at `76a2904fc`): every
  turn-zero and Press case at 320/390/844x390/1440 in normal and reduced
  motion passed, plus the AEGIS and Stand Down two-pass lifecycle proofs and
  their reduced-motion proof; harness self-test 47/47. The unsplit ticker is
  unchanged.

### Final validation (after merging the integration tip; latest merge `ae627113d`)

- Merge conflict only in `functions/src/jumpCallable.test.ts` (both lanes
  appended tests); resolved by keeping both, no line removed.
- `npm run test:functions`: 310 files, 6095 tests passed; after the second
  merge (Functions and docs only), 310 files, 6107 tests passed, with lint and
  the Functions build passing again.
- `npm run test:unit`: 425 files, 4447 tests passed.
- `npm run lint`, `npm run build`, `npm run build --prefix functions`,
  `node scripts/check-bundle-size.mjs`, `npm run test:copy-consistency`,
  `git diff --check`: passed.
- Not rerun: the rules suite and the ticker browser smoke. The merge brought
  no change to `firestore.rules`, the member projection, the ticker, global
  styles or app chrome.

### Gameplay and emulator proof, and its limits

Proof is callable/reducer level with mocked Firestore plus the rules
emulator. No live multi-browser split-fleet session was played; the member
feed polls the same `getCurrentMemberSession` projection tested here.

### Assumptions

1. **Rejoin unites the audiences.** The rules restrict communication only
   between separate fleets; once parts rejoin the players share one table, so
   still-running dispatches from either part reach the reunited fleet. Chosen
   over fail-closed because a fail-closed rejoin leaves dispatches that no
   remaining Press view can see or withdraw. A dispatch withdrawn in any part
   stays withdrawn.
2. ATC airspace and Wolf attack airspace stay fleet-wide (readings above).
3. At the first split, pre-split Press copy stays only in the Press holder's
   part; with no holder it stays in no part until rejoin.
4. Sessions already split before this deploy keep the fleet-wide stream until
   the next `confirmFleetPartition`, which seeds the parts.
5. A part-scoped broadcast writes no member-listable ticker event; the
   facilitator keeps the combined stream on the root.

### Unresolved acceptance

- Independent risk review (session projection, rules, callables).

### Player-facing changelog line

While the fleet is split, Press dispatches and the Admiral's red alert reach
only the ships in their own part of the fleet, and the Press desk shows which
ships that is.
