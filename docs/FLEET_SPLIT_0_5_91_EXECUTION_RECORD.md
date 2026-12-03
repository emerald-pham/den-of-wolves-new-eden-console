# Fleet split 0.5.91 execution record — batch A

Integration branch `integration/fleet-split-2-20261202`, built on the first
fleet-split branch `integration/fleet-split-20261202` (tickets #644–#649) and
reconciled with `main` at the 0.5.90 release (`6cfe25a58`). The release
version, changelog entry and CI fingerprint were set by the release preparer
in three commits on top of the merged lanes. GitHub issues remain the
authority for each ticket's definition and state; this record holds the
evidence that does not fit an issue comment.

Each lane wrote its own record under [fleet-split/](fleet-split/). The
handbacks, the independent risk review files and every native run's evidence
JSON are session working files outside the repository; their findings and
repairs are summarised here. Evidence is local (callable and domain tests with
Firestore doubles, the rules emulator, Auth, Functions and Firestore emulator
runs, unit and UI tests and headless rendered checks) unless stated otherwise.
Exact-commit CI, deployment and live-site gameplay are not part of this record.

Commit `92a35fe41` (a #502 station-choice test) belongs to batch C
(`integration/batch-c-20261203`), not to this batch, so it does not appear
here.

## What players get

- **The fleet split follows the rules.** When ships separate, the facilitator
  confirms the new parts before the next cycle, and new or replacement crew
  join the part their ship is in.
- **Press, broadcasts and records stay in their part.** Press dispatches, the
  Admiral's red alert, announcements, crisis reports, grievances, laws,
  elections, damage cards and seats reach only the reader's own part.
- **Wolf attacks stay in the attacked part,** and the other part keeps
  playing: its shuttle movement, transfers, scouting and Hummingbird harvests
  go ahead during the attack. Ship moves, jumps, partition changes and the
  cycle clock stay fleet-wide.
- **Commands stay in their part.** A command that names another ship, player
  or craft works only inside the actor's part; a scout taxi is the only way
  across.
- **Late joiners are held for placement.** A roleless player during a split
  reads no part until the facilitator places them, and the Press card on Roles
  shows as closed with the server's reason.
- **Refusals name the part.** The pursuit emergency pause, the facilitator's
  attack summary, the GM DRADIS control and the GM cycle control say which
  part they concern.
- **Safer deploy order.** Firestore rules deploy first, Functions next and
  Hosting last, and post-deploy verification fails when an exported Function
  is missing from production or when the verifier is given incomplete inputs.
- **Mutiny recovery is proven in a full Base game.** The runner now installs a
  captain the server accepts, and the recovered crew goes back to work.

## Acceptance

| Ticket | Lane record | In this candidate | Gaps |
|---|---|---|---|
| #644 Press and ship broadcasts reach only their part | [ticker](fleet-split/ticker.md) | Met at the callable, projection and rules seams | Independent review: risk reviews 1 and 2 |
| #645 Every cross-ship interaction follows the split (spec) | [inventory](fleet-split/inventory.md) | Inventory, slices and the review repairs below | Open items under [Follow-ups](#follow-ups) |
| #646 A split takes effect when ships separate | [splitlife](fleet-split/splitlife.md) | Met: the cycle holds at Advance until the partition is confirmed; joiners go to their ship's part | — |
| #647 Commands stay inside the actor's part | [splitauth](fleet-split/splitauth.md), [splitauth2](fleet-split/splitauth2.md), [splitauth3](fleet-split/splitauth3.md) | Met for the three ship-console choke points, role consoles and small-craft Captains | Philia and Macaw console repair and the Fighter Ace permission are group-checked only through their host ([splitauth](fleet-split/splitauth.md#unresolved-acceptance-partly-met)) |
| #648 Wolf attacks stay inside the attacked part | [splitwolf](fleet-split/splitwolf.md) | Met; native split attack run under #651 | — |
| #649 Announcements and public records stay inside their part | [splitrecords](fleet-split/splitrecords.md) | Met; risk review B1 and S3 repaired | Unheld union seats are hidden from members during a split |
| #639 Safe deploy order and exported-Function check (absorbs #558) | README "Deploy order", [ci-deploy-setup](ci-deploy-setup.md) | Met at the script seam (`node --test`) | First real proof is this release's deployment |
| #651 Native runs: mutiny recovery and a split Wolf attack | handback only (runner scripts) | Met: Base `base3` and split `split8` passed; also the spared-part product fix | Final-candidate reruns below |
| #654 Late joiners and small-craft Press entries | [latejoin](fleet-split/latejoin.md) | Met, widened to the discovery projection and fleet plot, plus the Press card | A held member who types the Press route still reaches the console and gets the server refusal |
| #655 Refusals, summaries and GM controls name the part | [inventory](fleet-split/inventory.md#rules-reading-the-pursuit-emergency-pause-while-the-fleet-is-split-655) | Met | Three-part disclosure and wording nits (risk review 2) |
| #656 A closeout needs no test edits | handback only (validator and tests) | Met, with the released-version gate | Risk review 2 N9 gaps |

### The #645 repairs

Two independent repair rounds answered the risk reviews, test first:

- **Round 1** (risk review 1): B1 re-attaches `broadcastAudience` in the
  client's second projection; S1 narrows the late-joiner exemption to players
  with no role history; S2 adds the part check to Joint Engineering and VIP
  Host maintenance; S3 adds an own-seat holder listener for union seats; N1
  makes the combined ticker GM-only; N2 scopes `shipConfetti` reads to the
  reader's part; N4 migrates ticker copy in every part's stream; N5 matches
  DRADIS and pursuit markers through the group's lineage. N3 (no limit on the
  split Press intake query) was accepted: the log is bounded by game length
  and an index would add a deploy-order dependency.
- **Round 2** (risk review 2): SF1 lets the facilitator keep their own group's
  notes while split (`isUnplacedSplitJoiner` requires `role == 'player'`); SF2
  refuses the Press station to a held newcomer and sends a current Press holder
  through the part check; SF3 recreates `FleetGroupWorkspace` when a held
  member is placed in the same group; the `FIRESTORE_RULES` threat-model
  anchors were hardened as the review proposed and the evidence digest
  re-recorded; N4 labels AEGIS as "in the other part" only for a well-formed
  part list; N8 retitles a non-discriminating rules test.
- **Later #654 rounds:** the Press card for a held member, N7 (the deploy test
  checks the verifier's option builder by behaviour) and a verifier guard that
  refuses missing or unknown inputs instead of printing a pass.

## Independent risk reviews

### Risk review 1 (first fleet-split branch at `cc6c0673e`)

Scope #644–#649. One blocker (B1), three should-fix (S1–S3) and five nits
(N1–N5); all repaired or accepted as above. The reviewer ran three client test
files only and reasoned the rules from source.

### Risk review 2 (`6772a7690`, then `4e2ac68b1`)

Scope #639, #654, #655, #656 and the round-1 repairs. No blockers; four
should-fix:

- SF1–SF3: repaired in round 2.
- **SF4, the deploy window for split sessions live at release time:** an owner
  decision, not code. This release ships the #649 narrowed rules together with
  the narrowed client queries. While Functions deploy (about 40 minutes),
  members of a session that is already split keep the old console, and its
  unfiltered queries are denied until Hosting lands and they reload. Nothing
  leaks beyond today. The changelog asks facilitators whose fleet is split
  while the update lands to have everyone reload. Checking production for live
  split sessions before deploying stays with the owner.

The reviewer judged the threat-model anchor change acceptable and verified
B1, S1, S2, N1, N2, N4 and N5 as fixed and S3 as fixed for every holder who
can exist. #656 does not weaken the changelog-totals check at release time.

### Risk review 3

_Pending. Risk review 3 reported blocker F1 (`terminalFreezePolicy.test.ts`
could no longer see `rollHummingbirdHarvest`'s terminal-phase guard), repaired
in `197ef0489` with the other release fixes merged at `906e7794e` and
`14842d363`. Its full findings and the bounded re-check (risk review 4) are to
be recorded here._

### Release validation on `14842d363`

A local run of the CI `verify` steps affected by the repairs, on a clean tree:
`test:proof-preflight`, `test:pc10-base-proofs` (22/22) and its browser checks
(6/6), lint (0 errors), `test:unit` (4,480 passed), `test:functions` (6,263
passed), both builds, the Functions artifact and built-site checks, bundle
size, the typography gate, the large-text check (49/49), the ticker browser
gate with both lifecycle proofs, `coordination:docs`, the threat model, the CI
fingerprint check, copy consistency and `git diff --check` all passed. The
first full run on `5685e97e8` had found the proof-preflight pin, the flag-image
bundling through `commandErrors` and F1; all three were repaired by
`bbfc616d4`, `b1e2d5d12` and `197ef0489`.

## Native proof runs

All runs were local emulator runs with the compiled Functions; none is
deployed or production gameplay. Evidence JSON stays in the session
scratchpad, outside the repository.

| Proof | Source | Result |
|---|---|---|
| Full Base game with mutiny recovery, `scripts/test-pc10-7-base-game.emulator.mjs` | `2ae1a25f5` | `base3` passed (real clock, 13 players and a facilitator, two Chrome members): six recoveries in Cycles 4–6, each crew back in play; the final advance waited for the facilitator to confirm three groups, then entered the debrief. `base1` failed at that hold before the runner confirmed partitions (`07c4d7b9d`) |
| Split-fleet Wolf attack, `scripts/test-pc10-split-wolf-attack.emulator.mjs` | `2ddb93c3d` | `split8` passed (18 HTTP players): only the attacked part saw and defended the attack, damage reached only its ships, and the other part moved shuttles, handed off and reclaimed the Philia and rolled and allocated a Hummingbird harvest during the attack |
| Fleet groups, `scripts/test-pc06-fleet-groups.emulator.mjs` | SF1 repair | passed after the SF1 fix (red before it) |
| Rules suite, `npm run test:rules` | lanes | 216 passed after the round-1 and round-2 repairs |

`base3` predates the later Functions changes (the `c32646e3c` merge and
#651's own spared-part admission), so all three runners were run again on the
release candidate after the risk review 3 repairs (`14842d363`, clean tree,
emulator row 7):

| Proof | Result on `14842d363` |
|---|---|
| Split-fleet Wolf attack | Passed (session `cIA22hlSfjsQu0A9rlD5`, 220 s), every check including the other part's play during and after the attack |
| Fleet groups | Passed, 1/1 |
| Full Base game | **Failed at Cycle 4, a runner gap.** Two Cycle 3 drive failures left the Dione and the Shepherd behind; the facilitator confirmed two groups; the runner then declared the later Wolf attack without naming a fleet group, and the server correctly refused: "Select the fleet group whose independent pursuit will govern this Wolf attack." That refusal is unchanged since 0.5.90; no earlier run had split before an attack. Session `5Ply9DBbPS6APzLqTqsZ`, 35 minutes, real clock |

The test-only runner fix is on `ticket/651-base-runner-split` (`3b51a46c4`): when
more than one fleet group exists, the runner sets the attack window for the
group holding the AEGIS, read from the server's fleet groups; with one group
the request is unchanged. The full Base game is to be run once more, with that
fix, on the final head after the table-parity lane (#655) merges.

## Recorded assumptions

Fail-closed readings where the rules are silent. Each lane record lists its
own; the main ones are:

- **Split marker.** `fleetPartitionRevision` marks a fleet that has ever split;
  groups are read only then. Rejoined means one part holds every active ship.
- **Ships that left play do not hold the cycle,** and every cycle advance,
  overrides included, waits for a confirmed partition.
- **A held member is any roleless player during a split,** whether they joined
  before or after it. They read no part's records, announcements or alarms,
  but keep their own record and their own mission knowledge.
- **Elections, the Presidential Address and office holders** belong to the
  part holding the Dione. Crisis reports reach the Dione's part and the parts
  of the affected ships. Pre-split reports stay readable; pre-split Press news
  from the other part's ships is hidden.
- **Rejoin unites Press audiences,** so a running dispatch reaches the
  reunited fleet.
- **A craft Captain stands with the craft's host ship;** an undocked craft
  with no determinable part is refused during a split.
- **The pursuit emergency pause holds the whole fleet** and names the paused
  part (rules reading in the [inventory](fleet-split/inventory.md#rules-reading-the-pursuit-emergency-pause-while-the-fleet-is-split-655)).
- **The spared part of a Wolf attack** gets its open airspace back only when
  the attack is declared, locked and current, its part is well formed, every
  ship the command reaches is outside it and the window is live. Ship moves,
  jumps, partition changes and the cycle clock stay fleet-wide.
- **Facilitator direct edits are exempt;** anything they publish or record
  for players follows the split.
- **Deploy order:** no single order is safe for a rules file that both widens
  and narrows. Rules go first, with the authoring contract that rules accept
  both shapes; client parsers that reject unknown keys were not loosened, so
  open consoles need a reload.

## Tests changed and why

New tests were added for every behaviour and seen failing first; the
handbacks and lane records list them. Existing tests changed:

- **#639** `scripts/deploy-firebase-surfaces.test.mjs`: three tests pinned the
  old order (Functions, then Hosting and rules together); they now assert rules
  first and Hosting last, and a failed Function batch still publishes no
  Hosting.
- **#654** the same file: the check that the verifier reads the exported
  Functions now tests the exported option builder's behaviour instead of a
  regex over source text (risk review N7).
- **#656** `src/config/implementationProgress.test.ts`,
  `src/components/AppHeader.test.tsx`, `scripts/prompt-tracker-consumers.test.mjs`
  and `scripts/github-prompt-tracker.test.mjs`: pinned catalog totals and live
  issue numbers were replaced by counts derived from the catalog and the
  current release entry and by issues picked from the saved snapshot, so a
  closeout no longer needs test edits. Negative controls show the derived
  checks still catch a real mismatch.
- **#645 round 2** `scripts/test-pc06-fleet-groups.emulator.mjs`: it had been
  changed (`9c9916404`) to expect the facilitator's group-notes refusal, which
  locked in the SF1 regression; it now expects the facilitator's read to
  succeed. `tests/rules/splitFleetLateJoiner.rules.test.ts`: one test retitled
  as a GM-only-root guard, assertion unchanged (N8).
- **#649** the `events` member-read assertion became a denial with a
  facilitator read, because the ticket makes `events` facilitator-only; the
  stored relay entry now includes its `audienceShipId`.
- **#646** cross-part rows for a player with a role history moved from this
  lane's own test to #647's test after the merge.
- Test doubles in several callable files gained `fleetGroups`, query and
  `FieldValue.delete` support; no assertion changed.

No test was skipped or deleted.

## Follow-ups

Folded into existing slice candidates:

| Issue | What was folded | Source |
|---|---|---|
| #617 | At 200% text on a 360px phone the GM DRADIS effects overlay is squeezed to about 44px wide (pre-existing) | #655 rendered check |
| #620 | A facilitator view of every part's group notes while split | Risk review 2 SF1 |

Recorded here and not filed:

- A placed late joiner who dies is held again until re-roled (risk review 2
  N2; fails closed).
- The GM DRADIS note and the server can disagree on whether the fleet is split
  when one group has no active ship (N5).
- With three or more parts, the pause refusal tells every part which part is
  paused; "decides whether to offer" stays after the offer (N3).
- A failed rules deploy does not stop requested Function deletions, which run
  before the rules batch (N6); the README says otherwise.
- #656 gaps (N9): released-ness is judged by version alone; `missing` to
  `blocked` moves read as a closeout; the live assertion fails in a clone
  without `origin/main`; the notice omits `active` and `blocked`.
- A held member can open the Press route directly and gets the server refusal
  there.
- Stored attack records still carry `no-current-*` reasons for an AEGIS in the
  other part; only the facilitator summary translates them.
- Whether the spared part may jump mid-attack is a rules question; it waits.
- `scripts/verify-deployment.d.mts` does not declare `verificationOptions` or
  `deploymentInputProblems`.

## Proof gaps

- Risk review 3's full findings and risk review 4 are not yet recorded here.
- The full Base game has not passed on the final head: its last run stopped on
  a runner gap (see [Native proof runs](#native-proof-runs)), and the run with
  the runner fix waits for the final head.
- `security/threat-model.json` and its validator changed, so
  `scripts/validation-profile.mjs` asks for an exact-head independent security
  review receipt naming the final head.
- No independent typography review of the built candidate is recorded for the
  new Press card state, the GM DRADIS status line or the cycle warning; the
  lanes' rendered checks used headless Chromium on temporary fixtures, not
  authenticated sessions.
- SF4 (live split sessions during the deploy) rests on the owner's choice and
  the changelog's reload line.
- The deploy order and exported-Function check are proven by script tests;
  production behaviour is proven only by this release's deployment.
- Exact-commit CI, deployment and gameplay on the live site are not yet
  verified.
