# Lane splitrecords: announcements and public records stay inside their part

## #649 Announcements and public records stay inside their part of a split fleet

Slice 4 of the [fleet split inventory](inventory.md#recommended-slices). Branch
`lane/splitrecords-20261202`, started from `integration/fleet-split-20261202` at `5676164ae`
and merged with the tip `b6d4f2853` (lane splitwolf, #648) before the final checks.

**Rules reading.** This paraphrases the `den-of-wolves-new-eden` skill (Facilitator's Guide,
split fleet). While the fleet is split, players may not talk between the parts. A scout
taxi is the only crossing. The rules say nothing about crises, elections, the turn-start
announcement or the Press intake, so this lane uses the fail-closed readings below.

### What was built

**Shared rule.** Every read below uses one rule in `firestore.rules`. A fleet that has never
split (no `fleetPartitionRevision`) reads exactly as before. After a split, a member reads a
record only for ships in their current part. Their part is the fleet group named by their
player record, and that group must also list them. Once the parts rejoin and one part holds
every active ship again, the member reads everything. The new helpers are
`fleetNeverSplit`, `readerPart`, `isReaderPartMember`, `readerPartHoldsWholeFleet`,
`readerSeesWholeFleet`, `readerPartHasShip` and `readerPartHasAnyShip`.

| Record | Server | Rules | Client |
|---|---|---|---|
| Crisis report | During a split, `transitionCrisis` stores `audienceShipIds`: the Dione plus the affected ships. For an outbreak these are its ships; for Civil Unrest, every civil-unrest ship. | Readable by a part holding any audience ship. A report without the field (unsplit, or written before the split) is unchanged. | `CrisisReportPanel` reopens its listener 15 s after the rules end it. |
| Public grievances | `submitCivilUnrestGrievance` also writes `civilUnrestPublic/ship-{shipId}` (or deletes it when the grievance goes private) and applies the #647 part check. The crisis draft or close retires the copies. | Members read `current` only while they see the whole fleet. A per-ship copy is readable by its ship's part. A private team grievance is readable only from its ship's part. | During a split the panel reads its part's copies, speaks only for its part's ships and labels public text "Public — your part of the fleet". |
| Turn-start announcement | — | — | Projection: the formal announcements (the President's laws and the election result) reach only the part holding the Dione. The survivor total is the sum of the part's own ships. A formal-only announcement is not shown to the other part. |
| Election | `castPresidentialBallot` accepts ballots only from the Dione's part. | (ballots were already server-only) | Projection: `presidentialElection`, the ballot flag and `presidentialOffices` reach only the Dione's part. The President keeps their own office. |
| Press intake | Every `pressLog` entry stores `audienceShipId`: the vessel, the evacuation source, the purged ship, `dione` for the President, `refinery-124` for the Colonel. The Colonel's hand-off is refused while the Press Officer is in another part. | The Press reads an entry only while its audience ship is in the Press part. | `PressEventLog` and `subscribePressLog` query `audienceShipId in` part ships and sort on the client. |
| `events` | — | Facilitator-only. The only reader is the facilitator feed (`subscribeSessionEvents` in `facilitatorFeed.ts`). | — |
| `damageDraws` | — | A member reads only draws for ships in their part. | The ship console queries `shipId ==` its ship and sorts on the client. |
| `seats` | — | A member reads seats whose `factionId` is in their part, and their own seat. | The member seat listener starts with each accepted projection and queries `factionId in` part ships while split. |

The client takes the part's ships from `readerFleetPartShipIds` (`src/lib/fleetPart.ts`). It
reuses the #644 `broadcastAudience` and otherwise the `memberSessionScope`. It is not a second
projection mechanism. The part-scoped queries need no composite index, so
`firestore.indexes.json` is unchanged.

**Folded-in leaks.**
- *Mid-split joiner* (splitlife). A member with no role, replacement role, seat or console,
  joining while the fleet has more than one group, gets no group notes (`groupNoteAuthority`).
  They also get no ship of the initial group in the projection (`isUnplacedSplitJoiner`).
- *Read-only console views* (splitauth2). `getCommissarPurgeAuthority` and the stored
  Commissar views show only the viewer's part. A captain whose console ship is in another
  part is refused. `getGorgoneionMissionSupportProjection` is refused during a split, like
  apply. `readBoaMissionReclamationWorkspace` and `getSmallShipJumpWorkspace` apply the #647
  console rule.
- *Session `updatedAt`.* Assessed and **not fixed**. No member UI renders it. It only
  re-triggers a DRADIS re-sample (`useFleetGroupNavigation`) and a candidate-workspace
  re-read, whose results stay part-scoped. It shows up only as callable timing or response
  data in developer tools. Dropping it makes the client set a fresh time on every poll
  (`iso` fallback), which re-samples more often. A real fix needs a per-part change cursor
  (follow-up).

### Changed paths for the independent risk review

- **Callables:** `transitionCrisis`, `submitCivilUnrestGrievance`, `castPresidentialBallot`,
  `relayPdfColonelNews`, `readFleetGroupMessages`, `sendFleetGroupMessage` (shared
  `groupNoteAuthority`), `getCurrentMemberSession`, `getCommissarPurgeAuthority`,
  `consentCommissarPurge` and `applyCommissarPurge` (stored views),
  `getGorgoneionMissionSupportProjection`, `readBoaMissionReclamationWorkspace`,
  `getSmallShipJumpWorkspace`. Every writer through `writePressLogEvent` now stores
  `audienceShipId`. No callable or trigger was added.
- **Rules:** `seats`, `crisisReports`, `civilUnrestGrievances`, `civilUnrestPublic`
  (`current` and `ship-*`), `events`, `pressLog`, `damageDraws`.
- **Projection:** `memberSessionProjection` (`projectSplitFleetRecords`) and
  `memberSessionCallable` (unplaced joiner).
- **Client:** `subscribeSessionState` (seats), `subscribeDamageDraws`,
  `subscribeCivilUnrestPublicShips` (new), `subscribePressLog`, `CrisisReportPanel`,
  `CivilUnrestGrievancePanel`, `PressEventLog`, `ShipConsole`.
- Not changed: `security/threat-model.json`, `firestore.indexes.json`, workflows, version
  and changelog. Wolf targeting and airspace (#648) were not touched.

### Commits (test before code)

| Behaviour | Failing test | Code |
|---|---|---|
| Rules for every record | `12f62c5ea`, `18c5a5412` | `d971a6cc1` |
| Read-only console views | `af5d4c662` | `96b663453` |
| Press intake, relay hand-off, joiner notes | `d8fc8813b`, `5ff4d7abe` | `711b94e4c` |
| Crisis audience, grievance copies and part check, ballots | `0f7760d12` | `0dfb77c07` |
| Announcement, election, joiner ships (projection) | `8d4845944` | `09fc7f328` |
| Member listeners (seats, damage cards, Press, grievances, crisis reopen) | `56bb0e4b0`, `1f5c2a83e` | `08fd12319` |
| Private team grievance rule | `ce5510905` | `2a3b3adff` |

Each new test was seen failing for the stated reason before its code. **Existing tests
changed (reasons):**
- `18c5a5412`: the `events` member-read assertion became a denial, with a facilitator read
  added. The ticket makes `events` facilitator-only.
- `5ff4d7abe`: the exact stored relay entry now includes `audienceShipId: 'refinery-124'`.
  The no-identity check still holds.
- `0f7760d12`: the crisis test double gained collection reads. No assertion changed.
- `1f5c2a83e`: corrects my own new test's draw type.

No test was skipped or deleted.

### Focused commands and results

- `npm run test:rules` on emulator row 10 (pre-merge): 9 files, 204 tests passed. The new
  file is `tests/rules/splitFleetRecords.rules.test.ts`, which asserts both the allowed and
  the denied read for every record, plus the `in`-query shapes the client uses.
- `npm run test:functions` (after merge): 312 files, 6162 tests passed, including the
  Functions test type-check.
- `npm run test:unit` (pre-merge): 430 files, 4460 tests passed.
- `npm run lint`: 0 errors, 24 warnings, none in files this lane changed.
- `npm run build`, `npm run build --prefix functions`, `npm run test:copy-consistency` and
  `git diff --check`: passed.
- `npm run test:ticker:browser` (after the merge): passed — harness self-test 47/47, 24
  turn-zero and Press smoke cases at 320/390/844x390/1440 in normal and reduced motion, and
  the AEGIS and Stand Down two-pass lifecycle proofs plus the reduced-motion proof.
- After the merge: `npm run test:rules` 9 files, 205 tests; `npm run test:unit` 430 files,
  4462 tests; `npm run coordination:docs` passed.

### Rendered UI inspection

Claude in Chrome was not connected (two attempts), so Playwright Chromium was used instead.
It rendered a temporary uncommitted page holding the real `CivilUnrestGrievancePanel` on the
Vite dev server with the app CSS, as a union engineer in a split part. Sizes: 320×700 phone,
390×844 at 200% text, 1440×900 desktop, and 844×390 short landscape with reduced motion,
plus an unsplit desktop control.

- No page or fieldset horizontal overflow.
- The label wraps on a phone and uses the panel's monospace stack, 16px (32px at 200%),
  `rgb(228,236,238)` on the dark frame.
- The unsplit control still reads "Public — all session members".

No route, navigation or return control changed.

### Gameplay and emulator proof, and its limits

The proof is rules-emulator tests plus callable, projection and client tests with doubles.
No live multi-browser split session was played.

### Assumptions (fail-closed readings)

1. The President's formal announcements, the election (ballots, tally, candidates) and the
   office holders belong to the part holding the Dione. With no Dione in play, no part gets
   them.
2. The per-part survivor total is the live sum of the part's own ships. The fleet-wide
   cycle adjustment (+42 and −1) is not split across parts.
3. A crisis report reaches the Dione's part and the parts of its affected ships. Civil Unrest
   affects every civil-unrest ship, so it reaches every part. Grievances stay per part.
4. Pre-split records keep their pre-split audience. A report or grievance list written
   before the split stays readable, because it was shared knowledge. Press entries are
   scoped by ship, so pre-split news from the other part's ships is hidden.
5. Small-craft Press entries name the craft, which is in no part, so they are hidden during
   a split.
6. Joint-union seats are hidden from list reads during a split, except the reader's own. A union
   seat names no part vessel, so the member seat listener also reads the reader's own seat by its
   holder when that seat's faction is outside the part (risk review S3). The Press reader keeps
   its part through the client's second projection, which re-attaches `broadcastAudience`
   (risk review B1).
7. A late joiner is a member with no role, replacement role, seat or console.

### Unresolved acceptance

- Independent risk review (rules, callables, projection, session listener).

### Follow-up candidates (not filed)

- **Per-part session change cursor.** Replace the shared `updatedAt` signal for members.
  Not blocking.
- **Late joiner's remaining fleet-1 reads.** The roster rule, the fleet-1 ticker stream and
  `broadcastAudience` still follow the holding group. A holding group would close these.
  Not blocking.
- **Small-craft Press entries.** Tag them with the host ship at write time. Not blocking.

### Player-facing changelog line

While the fleet is split, crisis reports, public grievances, the cycle briefing's survivor
count and laws, elections, the Press intake, damage cards and seats stay inside your own part
of the fleet.
