# Batch B 0.5.93 execution record

Integration branch `integration/batch-b-20261203`, reconciled with `main` at
the 0.5.92 release (`ddb337bb1`, merged as `3b0e4785f` with no conflicts).
0.5.92 is the live base: deploy run 47182064326 succeeded and the live
`build-version.json` reads 0.5.92. The
release branch `release/0.5.93-batch-b` adds the version, the changelog entry
and this record on top of `3b0e4785f`; see
[Release metadata](#release-metadata). GitHub issues remain the authority for
each ticket's definition and state; this record holds the evidence that does
not fit an issue comment.

The lane handbacks, the independent risk review files and the native run logs
are session working files outside the repository; their findings and repairs
are summarised here. Evidence is local (callable and domain tests with
Firestore doubles, the rules emulator, Auth, Functions and Firestore emulator
runs, unit and UI tests and headless rendered checks) unless stated otherwise.
Exact-commit CI, deployment and live-site gameplay are not part of this record.

## What players get

- **Each ship's Deep Nebula die is rolled in the open.** The crews of the part
  of the fleet that jumps see each ship's die face and what it did, on the
  Deep Nebula panel and in the debrief, live and after the session closes.
  The scouting bonus, its count, the earlier-loss count and the total stay
  server-only; another part of a split fleet sees none of it (#613,
  613-A-parity, table parity B1).
- **Nebula preparation is explained where players meet it.** The Deep Nebula
  panel says each ship rolls in the open and that each scouting mission flown
  into the nebula adds 1 to every ship's roll; the scout report and the
  debrief explain the same rule. The panel's two labels now read at the
  0.75rem System reference size and double with 200% text (#613).
- **The crew of a ship lost in the Deep Nebula sees why.** Its loss screen
  names the face it rolled, the mark it needed (9 at home, 8 deluxe) and why it
  fell short, and keeps it after a reload, whether the Capybara jumped or was
  left behind (#613).
- **The facilitator's live debrief shows every die face** before the session
  closes, as the closed debrief already did (#613).
- **A player held for placement while the fleet is split** reads no part's
  Deep Nebula results, in the Nebula workspace and in the debrief, live or
  closed (#613, risk review 2 S7; this also closes batch C's R4-S1 for 0.5.93).
- **No change for crews otherwise.** The candidate path no longer parses the
  dead Station Reactor action; a crafted call is refused as an unknown action
  instead of a missing discovery (#589). No client sends it.
- **Tooling, not player-facing:** `npm run proofs:affected` names the native
  proofs a change affects (#657); emulator rows are pruned, released and
  regenerated safely, and CI runs the three Firestore-only PC10.1 native
  proofs when Functions change (#625); the PT2B and PT2C consumer contracts
  run in the proof preflight and the PT2 browser step (#135); a native run
  plays a Base and a Capybara expansion session side by side (#88, C5).

## Release metadata

| Commit | What |
|---|---|
| `95e16cd49` | `package.json` and root lockfile 0.5.92 → 0.5.93 |
| `048e52d94` | `src/changelog.ts` 0.5.93 entry (8 lines); the 0.5.92 entry is frozen under its version. Copy consistency passed; the unit suite passed 4,609/4,609 with it |
| this record | `docs/BATCH_B_0_5_93_EXECUTION_RECORD.md` |
| next | `docs/PRODUCT_MILESTONES.md` "Batch B release candidate — 2026-12-03" |
| none | CI fingerprint: already current at `40ed8658…`, recorded by PT2 (`01ca46a9a`) after the last `package.json` script change; the 0.5.92 merge changed no policy file, and the version bump is excluded by design |

Progress: 715 done, 15 partial, 0 active, 21 missing, 0 blocked of 751
(95.21%), from `docs/implementation-prompts.json`, unchanged since 0.5.92. No
prompt status changed in this batch; ticket closeouts follow deployment.

## Acceptance

| Ticket | Evidence | In this candidate | Gaps |
|---|---|---|---|
| #613 Every debrief shows its committed dice to the right audience, live and closed | handbacks for `ticket/613-debrief`, `613-table-parity`, `613-parity-followups`, `613-nebula-loss-face`, `613-review-2-fixes`, `613-capybara-left-behind` | Met: live facilitator debrief audit (`7796d74e2`); open faces in the jump reply, the workspace and the member debrief (`e81b9fb92`, `34e77582a`); the lost crew's face on its loss screen (`bd97f1531`, `49dd2ae93`, `9574d2813`); held joiners read none (`7a706567a`); Nebula labels (`811bdd186`); loss ledgers at the population at loss were already on the base (srvfix3 finding 4) | Owner call open: whether the closed debrief reveals how the scouting bonus was made up (audit B1; overlaps #380 and #216); debriefs frozen before this release keep GM-only faces |
| #589 The candidate path carries no unreachable Nebula or Station code | `ticket/613-debrief` handback | Met for Release 1 on the server: the dead `contribute-reactor` action and P source branch are gone (`6d5960a1f`); the client part landed earlier (#620 release 1) | Release 2 (the server stops sending the P workspace fields) waits for clients without P reading; "the session-runtime chunk gets smaller" cannot be met by this ticket, because no candidate code was in that chunk (coordinator to reword or mark not applicable) |
| #657 A change names the native proofs it affects, and each is rerun or waived | handbacks 657, review fixes, 657-3, 657-4 | Met: `npm run proofs:affected`, its contract in the proof preflight, the guide's blind spots (S8, S11, S12 and N14–N20 repaired); this release's rerun-or-waiver record is [S9](#native-proofs-s9) | Named blind spots: callable names built at run time, references built in callbacks, unknown writer names, structural-only paths, factories four or more deep |
| #625 Every native proof gets its own emulator row locally, in cloud sessions and in CI | handback 625 and review fixes | Met locally and in CI: configure regenerates its own row, prunes only absent worktrees, releases on request; the typography check takes an OS-chosen port; removed-lane `coordination:finish` needs passing validation and the exact-head review receipt; CI runs `npm run test:pc10-1:emulator` when Functions change (`ba7de9d44`, `4e665dc4d`) | Not proven in a cloud session (documented path only); `fieldwork-reload-reconnect` test 3 fails on the full Functions stack (trigger race), so CI runs Firestore-only; the CI step does not trigger on changes to the three scripts alone |
| #135 PT2 Run focused PC10 regressions before gameplay rehearsals | handback 135-pt2 | Met at the source and mounted boundary: PT2B and PT2C contracts in `test:proof-preflight`, their mounted consumers in `test:pc10-base-proofs:browser`, retained failures shown red by reverted repairs | Native qualification of the repaired paths: see [S9](#native-proofs-s9) (Base, Capybara, Station) |
| #88 C5 Base and expansion isolation (P585) | handback 88-c5, run r1 | Met: one native run of a Base and an expansion session sharing display names, with Press toggled and a post-start facilitator; every cross-definition command refused with no write; roster, readiness, loyalty, Wolf roles and census unchanged (`2ed484071`) | No positive base Capybara jump was played, because no destination had been scouted (see [Recorded assumptions](#recorded-assumptions)) |
| #654 follow-up (closed): held joiners and the Deep Nebula | handback review-2 fixes | The Nebula workspace and debrief candidate groups refuse or omit for a held reader (`7a706567a`); batch C's `5400d6795` already refuses the candidate workspace | — |

## Independent risk reviews

| Review | Head | Verdict | Outcome |
|---|---|---|---|
| 1 | `5939c96d1` | NOT APPROVED: B1 (stale CI fingerprint, landing), B2 (removed-lane finish fails open on the review receipt); S1–S6, N1–N7 | B1, B2, S1–S4, S6, N1, N2, N4, N7 repaired (`ticket/625-review-fixes`, `f06736295`) |
| 2 | `a68cfcceb` | APPROVED; S7 (held joiner reads die faces), S8 (`proofs:affected` silent "none"), S9 (release reruns); N8–N13 | S7, S8, N8–N12 repaired (`ticket/613-review-2-fixes`, `fe0a3bb9d`); N13 below |
| 3 | `c5dd66610` | APPROVED; S10 (held joiner reads the candidate workspace, #654), S11; N13–N17 | S10 fixed on batch C (`5400d6795`, in 0.5.92); S11, N14–N16 repaired (`193ece923`) |
| 4 | `193ece923` | APPROVED; S12 (blind-spot wording); N18–N20 | Repaired (`40d50cc8b`) |
| 5 | `0b03b67b9` | APPROVED; S13 (turn-entity fallback can move the phase revision backwards); N21–N23 | S13 routed to batch D (#623); N21–N23 recorded only; S9 adds `test-pc10-3-projection-reconnect` |
| 6 (release) | `3b0e4785f` | **APPROVED**, 0 blockers. No semantic conflict between batch B and 0.5.92; the workflow change adds no exposure and keeps the gates and deploy order; the deploy window is compatible in both directions. S14 (rerun Capybara in both shapes at the merged head); N24–N26 | S14: both shapes rerun (see [S9](#native-proofs-s9)). N24: the version, changelog and record commits need no re-review (the fingerprint ignores the version). N25, N26: follow-ups and proof gaps below |

S9 (every listed native runner is rerun or waived at release) and N13 (test
chronology, below) were carried to this record.

### Typography review

**Signed off** at `226a7e0af`, against live 0.5.92 (`ddb337bb1`), before
auto-merge was turned on. The reviewer was independent (none of this was
theirs). They used the real app shell, four viewports at 16 px and 32 px root
(193 renders, 0 failures), and Chromium (Menlo) and WebKit 26.6 (SF Mono, proved
by its user agent and 0.618em advance). There was no Times or Courier fallback,
and contrast was at least 6.1:1. No must-fix finding.

- mn1: in WebKit at 320 px with 200% text, "preparation," and "Hummingbird,"
  ran 5.2 px past their paragraph into the panel padding. Nothing was clipped.
- mn2: the loss screen's "Die rolled" and "Needed" rows rendered as a browser
  default list, because `dl.session-mode__readouts` had no CSS.
- Nits only: the scout hint and changelog words break mid-word at 320 px with
  200% text (as on baseline), and the Nebula panel prose had normal line height.

mn1, mn2 and the line-height nit are fixed in batch D (#617 round 3,
`ticket/617-gm-sweep`). The batch D release typography review rechecks them.
Not checked here: the live emulator path, GM views, real devices and page zoom.

## Recorded assumptions

- **613-A-parity.** Each ship's Deep Nebula die is open to the whole part of
  the fleet that jumps, because ships jump in sequence and each loss changes
  the next roll; another part of a split fleet gets nothing. The scouting
  bonus, its count, who scouted, the earlier-loss count and the total stay
  server-only (Away Mission booklet v1.1, O — Deep Nebula; the facilitator
  note keeps only the accrued scouting bonus secret). The field is `face`,
  matching the debrief's existing field. Recorded in
  `docs/PRODUCT_MILESTONE_ASSUMPTIONS.md`.
- **The lost crew's face travels in the member read.**
  `getCurrentMemberSession` adds `currentMemberNebulaLoss` (`shipId`, `face`,
  `edition`) only for a reader whose escape ship is one of its own vessels and
  holds a well-formed `lost-in-nebula` closure; `edition` comes from the
  attempt's stored threshold. A malformed attempt omits the field.
- **C5 (coordinator decision).** C5's acceptance is isolation, not the fuel
  price. The cross-definition jump refusal and the base Capybara charging its
  own drive were played natively; the base 1/1/2 jump price is proved at the
  unit level (`functions/src/smallShipJump.test.ts:385`). So P585, C5 #88 and
  C5.1–C5.5 (#315–#319) close after batch B deploys. The proof gap stays: no
  positive base Capybara jump was played, because no destination had been
  scouted.
- **#625 workflow change.** The owner authorized agents to merge workflow
  changes; `.github/workflows/ci.yml` gains setup-java for Functions changes
  and the PC10.1 native emulator step.
- **#657 preflight wiring.** `scripts/proofs-affected.test.mjs` runs inside
  `test:proof-preflight`, which CI already runs, so no workflow edit was needed
  for it; risk reviews 1 to 4 reviewed it in place.
- **#589 bundle line.** Not achievable by removing candidate code (above);
  for the coordinator to reword at closure.

## Deploy window

1. **Debriefs recorded before the deploy** keep their die faces with the
   facilitator-only audience; they are not migrated. The changelog's
   facilitator line says so.
2. **Tabs on 0.5.92** keep working: their parsers ignore the new `face` in the
   jump reply and workspace and the new `currentMemberNebulaLoss`, and their
   debrief already renders a member entry's face. They show the new rules copy
   and the loss-screen face only after a reload.
3. **A held joiner on an old tab** gets the new workspace refusal ("Deep
   Nebula results open once the facilitator gives you a role in your part of
   the fleet.") instead of the holding part's results.
4. **0.5.93 tabs against 0.5.92 Functions** (a failed Functions batch, a
   rollback, or traffic moving between revisions): the new parsers treat
   `face` and `currentMemberNebulaLoss` as optional, and a replayed reply
   stored under 0.5.92 returns its outcome without a face. Batch B adds no
   stored field and changes no stored format, so mixed Functions revisions read
   each other's writes (risk review 6, answer 4).
5. **CI.** Once merged, `verify` also runs the three PC10.1 native emulator
   proofs whenever Functions change. It sets up Java, downloads firebase-tools
   and the emulator, and builds Functions three times inside verify's 60-minute
   limit, Deploy's verify included when it cannot reuse a PR record (N26).

## Landing

This PR changes `.github/workflows/ci.yml` (#625, `ba7de9d44`, `4e665dc4d`).
The owner's direct chat authorization ("you are authorized to merge
everything", 2026-12-03) covers this PR's workflow change. Auto-merge is turned
on by the coordinator after the reviews, not by the release preparer.

## Tests added, changed, skipped or deleted, and why

Every functional change has a failing test committed before its code, with the
failure observed; the handbacks list each red result. One exception is
recorded (N13): `3c82676e9` completed the exact member roll arrays the old
tests asserted after the server fix already existed locally; its red was
re-observed by reverting the patch (7 failed, 180 passed), which does not
establish test-first chronology. No test was skipped.

**Deleted (retired), with its intent kept:**
`functions/src/candidatePaths.test.ts` "refuses a Reactor contribution, which
the Station takes on its own Reactor path (srvfix3 finding 5)" asserted the
refusal stub #589 removed. Its intent is kept by the new parse test "accepts no
candidate-path Reactor contribution…", by `candidatePathsCallable.test.ts`
"offers no candidate-path Station view or Reactor contribution…" and by the two
live Reactor tests in `ancientStationReactorCallable.test.ts`.

**Added, by lane:**

- **#613 debrief:** `memberSessionCallable.test.ts` "gives the live
  facilitator the GM-only die faces during debrief while a member reads only
  its own results (#613)".
- **#589:** `candidatePaths.test.ts` "accepts no candidate-path Reactor
  contribution: the Station takes Reactors on its own path (#589)".
- **613-A-parity:** `nebulaJumpCallable.test.ts` block "Each ship rolls its
  Deep Nebula die in the open" (reply, workspace and debrief faces, plus a
  boundary guard for non-members and other groups); client tests in
  `NebulaJumpPanel.test.tsx`, `EndgameDialog.debrief.test.tsx` and
  `PC01ReviewScene.test.tsx`.
- **Loss face:** `nebulaJumpCallable.test.ts` "The crew of a ship lost in the
  Nebula reads the face that lost it (#613)"; `EscapeState.test.tsx` (three
  tests); `firestore.test.ts` (parse and drop malformed or secret-bearing
  values; keeps the face through the scoped member read's local projection,
  `75f6cc9b3`); `console-large-text.browser.test.mjs` "a ship lost in the Deep
  Nebula shows its crew the face it rolled…" in the real app shell.
- **Nebula labels:** a large-text harness scene and test "the Deep Nebula
  panel labels read at least 0.75rem, and its text doubles with a 200% root
  font (#613)".
- **S7:** `nebulaJumpCallable.test.ts` "gives a member held for placement
  mid-split no face…"; `memberSessionLateJoiner.test.ts` live and closed
  held-reader tests. N10–N12 add assertions (the Capybara debrief readers sit
  in different groups; fleet 2's projection has no `aegis`, `dione` or
  `"face"`; the pre-parity fixture is named).
- **#625:** `emulatorResourceRegistry.test.ts` (regenerate own row, refuse
  another's, auto keeps its row, prune removed worktrees, release on request,
  refuse release while running, removed-lane finish ×3, then the review-fix
  cases for receipts, `--branch-sha`, unstat-able paths and symlinks);
  `typographyViteServer.test.ts` (never on an emulator row's port).
- **#657:** `scripts/proofs-affected.test.mjs`, 29 tests across the rounds.
- **#135:** no new files; two existing assertions extended (below).
- **#88:** the new native runner `scripts/test-pc10-8-capybara-isolation.emulator.mjs`.

**Existing tests changed, and why:**

- `nebulaJumpCallable.test.ts`, `shipDamageCallable.test.ts` and
  `candidatePathsCallable.test.ts` (613-A-parity): the member debrief now
  carries the open die entries and the facilitator audit's die audience is
  `members`; "facilitator only" names were renamed. The Ring group still
  asserts no face, and the bonus regexes stay.
- `NebulaJumpPanel.test.tsx`: the privacy regex
  `/scout|modifier|threshold|roll|total/` became `/modifier|threshold|total/`,
  because the panel must now say "roll" and "scouting" to teach the rule; the
  hidden bonus is guarded on the server. Edition lines follow the new copy.
- `PC01ReviewScene.test.tsx`: the scout report's O hint copy.
- `candidatePathsCallable.test.ts` (#589): the refusal for a Reactor action is
  now `invalid-argument` "known candidate action" instead of
  `failed-precondition`; it still asserts the refusal and an unchanged store,
  and now the message too. The `candidatePaths.test.ts` `command()` helper
  drops its `'P'` branch, which no longer type-checks.
- `memberSessionCallable.test.ts` (`763c67d32`): a type cast for the Functions
  test typecheck; no assertion changed.
- `nebulaJumpCallable.test.ts` (`416c5989c`): the `Timestamp` mock became a
  class so the member read's `instanceof` runs; no assertion changed.
  `65b962068`: whitespace only (N16).
- `scripts/test-pc10-8-capybara.emulator.mjs`: asserted that a crew never reads
  a die face, the GM-only contract 613-A-parity replaced. It now checks each
  committed face for the jumping group and none for another group, keeps every
  secret-field negative, waits for the panel line or the loss screen
  (`60b6439c5`), reads the loss face through a crew in the Capybara's group and
  splits the debrief readers across groups (`5df6813d8`, `9138a095a`, from
  batch D's runner triage), and ends the Team Phase turn entity with its dev
  clock and adds the left-behind shape (`ee6b9e8c9`).
- `src/config/deployVerificationReuse.test.ts` (`2e8eaa20c`): the fixture now
  reports the PC10.1 step #625 added after Build functions, and the skipped-gate
  case names it; that case fails against batch C's gate list, so it protects
  the gate staying required.
- `scripts/local-ci-handoff.test.mjs` "functions scope": expects the PC10.1
  step after Build functions, because the local plan mirrors the workflow.
- `scripts/proof-tooling-ci.test.mjs`: the exact `test:proof-preflight` string
  gained `scripts/proofs-affected.test.mjs` (#657, `ba4e2fc82`), then the
  PT2B/PT2C files, and the PT2A title names all three families (#135,
  `0f3865aac`); the same exact-equality assertions.
- `scripts/proofs-affected.test.mjs` (`174f559af`): a round-2 test asserted no
  not-analysed entry for a literal fallback write, which pinned the silencing
  review 3 named as S11(b); it now requires the write printed as partly
  resolved, keeps the runner assertion and the exact entry list, and drops
  `?:` from its title (`?:` has its own test). `db4112399` corrects a comment
  (N20).
- `emulatorResourceRegistry.test.ts`: the `landedLaneFixture` records a passing
  validation at the lane tip and its real start, because a landed finish now
  needs one (review 1 B2); its assertions are unchanged. The `rowFixture`
  helper moved to module scope with no assertion change.

## Follow-ups

- #613: the owner call on revealing the scouting bonus breakdown in the closed
  debrief (audit B1, #380, #216); other 0.58rem eyebrow labels (a typography
  call); the `sessionReconciliation.ts` group-change projection drops the loss
  face (acceptable: a lost crew keeps its group).
- #589 Release 2: the server stops sending the P workspace fields.
- #625: a cloud-session proof of the full stack; `fieldwork-reload-reconnect`
  test 3 on the full Functions stack; a CI trigger for changes to the three
  scripts alone; the CI step name "PT2A Base consumer browser checks" now also
  carries PT2B/PT2C.
- #657: the named blind spots above.
- Risk review 5: S13 (#623, batch D); N22 (three edge writers can leave the
  turn entity out of context); other runners carry the same latent dev-clock
  `turnState` gap; the Capybara runner can fail when combat destroys a ship
  during maintenance.
- C5: a runner step that scouts a destination and plays a positive base
  Capybara jump.
- Owner rules question from S9: one part of a split fleet that is caught at
  pursuit 10 ends the whole game as a failure. The Base game runner either
  needs the owner's ruling reflected in the server, or must accept a
  `pursuit-limit` ending as a valid outcome.
- Risk review 6: N25, the three PC10.1 runners use project IDs without the
  `demo-` prefix (`dow-new-eden-pc10-*-test`); N26, the PC10.1 CI step has
  never run on GitHub, and an npm or emulator download outage would block
  every Functions deploy's verify.
- Lint: `npm run lint` covers only `.ts` and `.tsx`; the changed `.mjs` runners
  carry pre-existing errors (batch D adds `lint:scripts`).

## Release validation

Every `run` step of the CI `verify` job ran locally on the metadata head
`3ac09d274` (Node 22.12.0, clean tree), and each exited 0:

- unit 4609/4609, Functions 6406/6406, rules 218/218 and lint with 0 errors;
- the build, the Functions build and artifact, deployment-target and threat
  model checks, the prompt tracker, `coordination:docs` and copy consistency;
- the PC10.1 emulator step (#625): 1/1, 1/1 and 3/3;
- the browser checks: typography, the ticker (normal and reduced motion), PT2
  consumers 12/12, cycle briefing, site access, console notices, the Red Alert
  proof and Station reselect;
- large text 63/63 with none skipped; 6 WebKit cases ran (WebKit 2336);
- render performance, bundle size, the CI fingerprint (unchanged, since no npm
  script changed) and `git diff --check`.

`pr-closing-keywords` passed on the commit range. These are local results, not
GitHub CI.

### Native proofs (S9)

**How the runners were chosen.** `npm run proofs:affected -- origin/main`
on `3b0e4785f` (merge base `ddb337bb1`) lists 46 entries: 44 native runners,
which are every `scripts/*.emulator.mjs` runner in the repository, and two
Functions emulator tests (`candidatePathsCallable`, `memberSessionCallable`)
that `test-command-receipt` runs. It also prints 26 writes it cannot trace, 16
files it does not analyse and 6 client files.

**Where they ran.** On `3b0e4785f`, the reviewed code head: the metadata
commits after it change only the version, the changelog and documentation.
Clean trees, Node 22.12.0, at most two runners at a time: emulator row 5 in the
release worktree and row 7 in a second detached worktree at the same commit.
The two reruns ran on row 5 at the metadata head `3ac09d274`, which changes no
code.
Runners that write evidence record `sourceCommit` `3b0e4785f…` and
`worktreeClean: true`. The Demo and the maintenance matrix ran inside an outer
`emulators:exec`, PC09 with its own Vite on its row, and the live ticker with
WebKit 2336.

| Runner | Result on `3b0e4785f` |
|---|---|
| test-command-receipt (with the `commandReceipt`, `candidatePathsCallable` and `memberSessionCallable` emulator tests) | 107/107 |
| test-pc10-3-projection-reconnect (review 5's S9 item) | 23/23 |
| test-pc10-6-nebula | 1/1 |
| test-pc10-7-craft | pass, #606 and #611 (sessions `1DxE7buO7KPaCOhd7jlB`, `QM4CtLpavXXrZ9h7Xft8`) |
| test-pc10-split-wolf-attack | pass (session `2KWl2C7xXLqQEXZX1Aoq`) |
| test-pc10-7-battlesheet-admiral | pass |
| test-pc10-5-attack-unheld-craft | pass |
| test-pc10-6-ring-v1 | 1/1 |
| PC10.3: attack-reconnect 1/1, reconnect 3/3, mission-reconnect 1/1, all-player-disconnect 2/2, role-reassignment 2/2, stale-actions pass, station-loss 3/3, mission-privacy 4/4 | pass ×8 |
| PC06: jump-system 1/1, fleet-groups 1/1, mission-transaction 1/1, voyage-host-sync 3/3, voyage-maintenance 1/1, maintenance-refuel 1/1, starlight-refuel 1/1, scout-taxi 1/1, gorgoneion-support 1/1; PC05 jump-concurrency 2/2 | pass ×10 |
| PC10.1: explorer-discovery 3/3, candidate-discovery 1/1, fieldwork-reload-reconnect 3/3, scientist-proof 4/4, scientist-fieldwork 1/1 | pass ×5 |
| PC10.2: attack-scrap 2/2, boa-reclamation 2/2, wing-mission 1/1 | pass ×3 |
| test-pc07-maintenance-matrix | pass, 12/12 printed paths |
| test-pc06-demo | pass |
| test-ticker-live-short-landscape | 3/3 |
| test-pc10-8-capybara, default shape (S14) | run 1 failed (session `iLQqYBM8GfCt7GcSR5QL`): combat destroyed Refinery-124 in attack 1 and the server correctly refused its crew's cargo transfer ("Flee the destroyed ship…"), the known runner fragility; rerun on `3ac09d274` passed, debrief in Cycle 6 (session `LLyXXMYfWx2TGPHbWV8b`) |
| test-pc10-8-capybara, `PC10_8_CAPYBARA_STAYS=1` (S14) | pass, debrief in Cycle 6 (session `7l163pCm0s3FdLOHyKaR`) |
| test-pc10-8-capybara-isolation | pass |
| test-pc10-8-capybara-sparse | pass (session `AiSOGbLNmaDOL7hgK8Wc`) |
| test-pc10-7-base-sparse | pass |
| test-pc10-5-station | pass |
| test-pc09-authenticated-recovery | pass (session `cPSyvkHKqMZjAtBjPQfy`) |
| test-pc10-7-base-game | **not passed**: both runs ended at the Cycle 6 pursuit limit instead of the debrief (see below) |

**The full Base game.** Run 1 on `3b0e4785f` (session
`XWz0hJHNqKTXwnp4kVxM`) and run 2 on `3ac09d274` (session
`JIoUxHPeim9EqrOQteeK`) both failed the same assertion, "Advancing the final
cycle enters the debrief", with the phase at `failure`. In Cycle 6 the
fleet-wide pursuit reached 10 and each confirmed split opened another pursuit
emergency (#629/#655). Every confirmed split re-bases each part's pursuit from
its distance (`rebaseSplitPursuit`, #629), so the ships left behind stay at
10. Once a part at 10 has no eligible crewed ship, because its emergency jumps
are used or it is destroyed, the facilitator can only decline, and the server
ends the game for the whole fleet (`pursuit-limit`). No batch B commit changes
pursuit, partition or movement code. The same runner reached the debrief once
on main (0.5.92 record, session `UzagbpB2VW3M2JOMbt7P`). So this is the
shipped rule meeting a runner that assumes every game reaches the debrief, not
a batch B regression, and it is not counted as a pass. Batch B's debrief
changes were reached by both Capybara shapes. The owner rules question is in
the follow-ups. A third unseeded run was not attempted, because it could only
add a lucky sample.

**Not-analysed writes (26), waived with a reason.** Every one sits in
`functions/src` code that the runners reach through callables, triggers or
schedulers. Because the list already holds every native runner in the
repository, and each was rerun above, no runner that could reach these writes
was left out. Paths no runner exercises (for example a Station repeat
settlement or a malformed write plan) rest on the Functions suite on the final
head.

**Not-analysed files (16), judged by hand.** `.github/workflows/ci.yml`,
`package.json` and the tooling scripts (`configure-emulator-slot`,
`emulator-resource-registry`, `local-ci-handoff`, `proofs-affected`,
`verification-reuse`, the typography Vite server and the large-text harness)
change no runner behaviour beyond row selection. Every runner above claimed its
row through the changed `emulators:configure`, and their contracts ran in the
CI mirror ([Release validation](#release-validation)).

**Client files (6).** `EndgameDialog.tsx`, `NebulaJumpPanel.tsx`,
`ScoutResultPanels.tsx`, `index.css`, `nebulaJumpService.ts` and
`EscapeState.tsx` are reached by browser members only in the Capybara runners
(the Recycler's Nebula panel and loss screen, the debrief readers) and the
Base game's debrief, all rerun above. They are also covered by unit tests and
by the large-text test in the real app shell.

**Base-proofs browser checks** (`test:pc10-base-proofs:browser`) run in the CI
mirror below.


## Proof gaps

- Exact-commit CI on GitHub, the deployment and gameplay on the live site are
  not verified; every result above is local.
- The full Base game did not reach the debrief on this candidate (two runs,
  both at the Cycle 6 pursuit limit; see S9).
- The PC10.1 CI step has never run on GitHub (N26), and its three runners use
  project IDs without the `demo-` prefix (N25).
- No runner plays a positive base Capybara jump (C5).
- The Base runner assumes every game reaches the debrief, and the Capybara
  runner can fail when combat destroys a ship that it then asks to act. Both
  runner gaps are recorded, not repaired, here.
- The independent typography review signed off after this record was written
  (see [Typography review](#typography-review)).
- Native runs are unseeded: each pass is one sample, not proof of every dice
  path.

## Deployment verified

Recorded at the 0.5.93 closeout on 2026-12-04 (UTC). The proof gaps above are
the pre-release record and stay as written.

- PR #664 merged at head `226a7e0af` as `69795be38` on 2026-12-03 at 22:55
  UTC, after `verify`, `closing-keywords` and `deploy-targets` passed on that
  head.
- Deploy run 47222407657 on `69795be38` succeeded. It reused the pull request's
  verified artifacts and deployed Hosting plus the 25 affected Functions; batch B
  changed no rules or indexes. The live `build-version.json` reported `0.5.93`
  at 00:10 UTC. Gameplay on the live site was not played.
- Closed with evidence: #135 PT2 and #88 C5 (through the tracker), and #613 and
  #657. #589 stays open for Release 2, and #625 for its open items. The
  Base-debrief proof gap is a runner gap, repaired in batch D under #530
  (`ticket/530-runner-dice`); the emergency-jump limit it exposed is #665.
