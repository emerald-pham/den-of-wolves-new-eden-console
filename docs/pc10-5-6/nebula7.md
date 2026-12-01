# PC10.6 Nebula follow-up lane (nebula7) evidence

Lane `nebula7`, branch `lane/nebula7-20261201`. It was built on
`integration/pc10-5-6-20261201` at `b07e26d09`. It merged the tip again at
`0d4579518` (ring4) before reporting.

## #604 Pursuit never threatens a fleet group whose ships have all left play

### Rules reading

The `den-of-wolves-new-eden` rules skill was used (core rules, pursuit track;
star chart pursuit values). The rules say:

- pursuit rises by 2 each turn and falls by 1 for each system away from 0000;
- at 10 the game ends in failure, and an emergency jump is offered;
- the Ion Nebula does not raise it;
- a split fleet keeps one pursuit score for each part.

The rules say nothing about a part of the fleet whose ships have all left play.
The reading here (assumption 1) does not punish such a group. Its score is held,
and it never causes a pursuit failure or an emergency decision.

### Built: pursuit

- **`fleetGroupLeftPlay`** (`functions/src/shipActionClosures.ts`). A group has
  left play when it has at least one ship and every ship holds a well-formed
  closure: reached New Eden (Ring or Nebula), lost in the Nebula, or Reactor
  given to the Station.
- **Cycle advance.** `advancePursuitForCycle` takes the left-play group ids and
  holds their scores, as it already does for a group in the Ion Nebula.
  `writeTurnPursuitState` derives them from the session's closures.
- **Failure.** The cycle advance now ends the game in pursuit failure only for
  an at-limit group that still has a ship in play (`pursuitThreatGroupIds`). The
  same rule applies after a move or emergency jump
  (`pursuitEmergencyDecisionAfterMovement`). If the only at-limit group left
  has left play, the open window is cleared and play goes on.
- **Unchanged.**
  - The window's group identity (`pursuitEmergencyGroupIds`) still lists
    every at-limit group, so the GM decision and the projection rebuild match
    as before.
  - The emergency-eligible ship list from #598 is unchanged.
- Commits: `4040e643d` (RED), `5504aefc0` (implementation).
- **RED observed** in `functions/src/jumpCallable.test.ts`, describe "pursuit
  never threatens a fleet group whose ships have all left play (#604)":
  - For each of the four closures, a group whose only ship had left play went
    from 8 to 10, and the game ended in pursuit failure.
  - A left-play group already at 10 ended the game at the next advance.
  - After the in-play group's emergency jump, a left-play group still at 10
    ended the game.
- **Controls, passing before and after:**
  - A group with one ship in play beside one that left play still advances
    (8 to 10) and fails when no ship can jump.
  - A group whose only closure record is malformed still advances and can fail
    (assumption 2).
  - The in-play group beside a left-play group advances normally (2 to 4).

### Built: drop-off status line

- `shipActionClosureDropOffStatus` (`src/lib/shipActionClosureStatus.ts`) has
  one row for each closure reason. A new reason without a row is a type error.
  The Mission Leader's line in `AwayMissionLifecycleWorkspace` now uses it.
  - Reactor closure: "AEGIS gave its Reactor to the Ancient Space Station in
    Cycle 2 // It takes no mission drop-off."
  - Reached New Eden and lost in the Nebula: the text is unchanged.
- Commits: `ff241a00e` (RED), `e441eeabc` (implementation).
- **RED observed.** The Reactor case rendered "AEGIS reached New Eden in Cycle
  2 …". The existing #595 tests pass unchanged.

### Checks

| Command | Result |
| --- | --- |
| `npx vitest run --project functions` on every functions test file that mentions pursuit (35 files, including `jumpCallable`, `navigationProjection`, `fleetPartition`, `nebulaJumpCallable`, `candidatePathsCallable`) | 35 files, 1,455 pass |
| `npx vitest run --project unit src/components/AwayMissionLifecycleWorkspace.test.tsx src/lib/shipActionClosureStatus.test.ts` | Pass |
| `node scripts/test-pc10-3-projection-reconnect.emulator.mjs tests/reconnect/terminalLossReconnect.emulator.test.ts` (row 5) | 3/3 pass. The F1 pursuit-limit failure still commits. |
| `npm run test:copy-consistency` | Pass |
| `npm run lint` | 0 errors, the existing 23 warnings |
| `npm run build`, `npm run build --prefix functions`, `npm run typecheck:functions-tests` | Pass |
| `node scripts/check-bundle-size.mjs` | Pass |
| `git diff --check` | Pass |

Final checks after the last merge are listed in the report. Not run:

- the rules suite: `firestore.rules` is unchanged;
- the ticker browser gate: no app chrome, joined route, session projection or
  global style changed.

### Rendered inspection

- Chromium was driven through the repository's Playwright. Claude in Chrome was
  not used.
- The page was a throwaway harness on the built CSS, copying the leader's line
  markup inside the Role Brief frame. The harness has been removed.
- Sizes: 320x844, 1440x900 and 844x390, at default text and with a 32 px root
  (200% text), in reduced motion. The line is in CIC mono, light on the dark
  background, and the back link stays visible.
- The line wraps with no overflow at every size. At 320 px with 200% text, the
  harness page overflowed because of its placeholder heading "WING COMMANDER".
  With that heading shortened, the page was 320 px wide and the line ended at
  252 px.
- Screenshots are in the session scratchpad, in `nebula7-render/`.

### Limits

- No emulator or deployed proof shows a left-play group being held. The proof
  is the callable-level tests; the emulator run covers only the F1 regression.
- The harness line is a copy of the component's markup. The live text is
  covered by the unit test.
- The GM decision on an open emergency window (offer or decline) is unchanged
  (follow-up 1). A group can leave play while a window is open, and then "offer"
  with no eligible ship, or "decline", still ends the game. Ring passage already
  refuses while a window is open.

### Assumptions (fail-closed)

1. **A group with no ship left in play** holds its pursuit score. It never ends
   the game in pursuit failure and never opens an emergency decision. The rules
   are silent, and this is the reading that does not punish a group that has
   left play.
2. **A malformed closure record gives no relief.** Only well-formed closures
   count towards a group having left play. A group holding a malformed record
   still advances and can fail. Elsewhere a malformed record still closes the
   ship's own actions, as before.
3. **A destroyed ship with no closure counts as in play** for this rule, so
   pursuit for such groups is unchanged (follow-up 2).

### Follow-up candidates (not filed)

1. **The GM pursuit decision clears a window whose groups have all left play.**
   A window can be open when its last threatened group leaves play. "Offer"
   then finds no eligible ship, and "decline" ends the game. It does not
   block #604.
2. **Pursuit for a group whose ships are all destroyed, or are destroyed
   alongside ships that left play.** The ticket covers closures only. It does
   not block #604.
