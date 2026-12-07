# Release 0.5.99 execution record

Integration branch `integration/release-0599-20261205` at
`3528502644a5402d6d58552d6d3a6c343ef487af`, which includes `main` at the live
0.5.98 release (`76b3c7a25`, merged in `256b0369f`). The release branch
`release/0.5.99-fixes` is cut from that head and adds the CI fingerprint, the
version, the changelog entry and this record; see
[Release metadata](#release-metadata). GitHub issues remain the authority for
each ticket's definition and state; this record holds the evidence that does
not fit an issue comment.

Deployment verified: 0.5.98, Deploy run 47653037045, live build-version 0.5.98 at 2026-12-06T18:20Z

The rollback floor for this release is 0.5.98, the merge on `main`
`76b3c7a25`.

The lane handbacks, the independent risk review files and the native run logs
are session working files outside the repository; their findings and repairs
are summarised here. Evidence is local (callable and domain tests with
Firestore doubles, the rules emulator, Auth, Functions and Firestore emulator
runs, unit and UI tests and headless rendered checks in the real app shell)
unless stated otherwise. Exact-commit CI, deployment and live-site gameplay are
not part of this record.

## What players get

- **Timed actions follow the cycle clock on the server (#679, with the #617
  client gates).** Once the Coordination window closes, the server refuses
  player ship jumps (a player's failure-based emergency jump included), Deep
  Nebula attempts, small-craft jumps, Voyage 33-0 jumps and the AEGIS Press
  unlock, even before the facilitator advances the cycle. Once the Team clock
  runs out it refuses player Team Phase actions and, unless a Wolf attack holds
  movement, Voyage 33-0 docking. Shuttle cargo, service recharges, scouting
  requests, Hummingbird harvest rolls and Vulcan Additional Labour close at the
  Coordination end; each check runs after receipt replay and before any write,
  and the Hummingbird roll is checked again in its effect transaction, so an
  exact retry of an uncertain request still works. Repairs, Macaw dismantling,
  Boa recycling, Endeavour field upgrades and Capybara cargo and recharges stay
  open while the facilitator holds the clock with Coordination time left. While
  a pursuit emergency holds the fleet, 119 of the 164 callables refuse with the
  pause line (census below). Each console disables the closed control and says
  which window closed (#617 timer floor rounds 4–7). Functions and web; no
  rules change. A session in the legacy phase shape fails closed.
- **Countdowns use the server's time (#617 timer floor).** Airspace timers and
  clearance, shuttle departures and arrivals, ship and shuttle phase actions,
  the fleet alert cooldown, the jump-drive integrity lock and the Voyage 33 and
  Wolf amnesty deadlines count against the server-time floor, through a
  read-only module-level store subscription in `src/lib/useServerClock.ts`. A
  held attack deadline shows the time left when the hold began. The presence
  lease stays on the device clock. Client only; 617-A1 stays provisional.
- **Docked craft Security Teams defend a boarded ship (#596).** The crew picks
  teams from the ship and from each docked craft; survivors and losses stay
  with the craft they came from, and the attack results say whose teams rolled
  and were lost. A facilitator raise mid-boarding resolves, and each boarding
  hold names its record and the in-app remedy. Functions and web; no rules
  change and no client write. 596-A4 to A8 are provisional.
- **Plain-language rewording (#681 slices A, B and C).** Ship, shuttle and
  console effects, role briefs, away-mission tasks and the facilitator's Wolf
  clue instructions are reworded in plain language with the same rules. Away
  missions under way keep working and take the new task wording at their next
  step; a role brief dealt before the update keeps its earlier wording until
  the role is dealt again; Wolf clue records from earlier games still parse and
  show. The facilitator's sabotage alert stays on screen and takes no room while
  it is still checking, and the Wolf action receipt keeps its labels whole.
  Functions and web.
- **Facilitator records name things in words (#645 raw values rounds 1–4,
  Macaw rounds 4–6).** Wolf ships, damaged consoles, the people behind each
  automatic procedure and each fleet note's author are named; procedure choices
  and results print by name; dismantling requests name the craft and console;
  the Wolf amnesty offer, Repair Drones results, New Eden candidate paths and
  small-craft Jump Drive readings name ships, craft, consoles and results by
  their printed names. The facilitator console reads players through a
  GM-only `subscribeSessionPlayers` listener in `FleetGroupWorkspace`
  (`07122d23a`, rules line 819). Web, plus the candidate path `nextActor`
  string in Functions.
- **"Facilitator", not "GM", on player screens (#681, Macaw rounds 7–8).**
  Player screens, the fleet ticker and the player-read server refusals say
  "facilitator". Functions strings changed: `FLEET_TICKER_COPY.emergency`, the
  eight player-read refusals (two in round 7, six in round 8) and the candidate path
  `nextActor` (round 5). Fleet ticker entries stored before the update keep
  their earlier text.
- **The Wolf Cult card follows the agent (#645).** A replacement role, a death
  or a mutiny that moves the Wolf agent's role updates the leader's card;
  facilitators re-send the intel only after a rename. 13 Functions plus
  Hosting (the N5 separator). Existing cards are not migrated. 645-WC-A1 stays
  provisional.
- **Consoles re-read after a reload or reconnect (#682).** The Endeavour
  research panel, the small-craft Jump Drive workspace and the Deep Nebula
  long-jump panel wait for the live session (`useCanReadLiveSession`: a live
  server snapshot and `navigator.onLine`) and read once it returns. Research
  choices stay closed until then; a small craft whose projection failed offers
  Refresh. Client only.
- **Large text (#617).** The private loyalty cards and the Wolf Cult card fit a
  phone at 200% text; the facilitator's Wolf Cult form, the Wing Commander's
  doctrine and craft cards and the facilitator's small-ship host select read
  whole; every single-line select keeps a 44 px touch target in Safari with a
  shared drawn arrow (`cic.css`); the Maliades and failed-jump selects reach
  44 px; the dismantling panel, Gorgoneion Captain's brief, small-craft Jump
  Drive readings and the facilitator's Voyage 33-0 controls keep whole words;
  the facilitator's Fleet DRADIS keeps its readouts off the globe on phones and
  in short landscape, and its backdrop is opaque. CSS, render checks and tests.
- **Not player-facing:**
  - tooling hygiene (#617, #530, #596): the Lint scripts gate in CI verify and
    the local handoff, the Deploy reuse fixture, the PC08 DRADIS runner's
    console-entry evidence (`afterEntryMs` ≥ 250 and the F2 fields), the PC07
    full attack runner's origin, the PC08 scene check, the free-port helper for
    twelve layout scripts and the PC08 composed runner's Dione receipt guard and
    reconnect row wait; CI fingerprint `c86fa633…`;
  - the #645 split-fleet gate scene's hook index and named hooks.

## Release metadata

| Commit | What |
|---|---|
| `8c76ea8c7` | `scripts/local-ci-handoff.mjs`: CI fingerprint `b32278df6e6870a1f2d69993615fbbd6f8f8303a932213e3ed1677cb2221c7d6` → `c86fa633ddd831841b85a5ee4a1b6789864cd2387abd49f95d8f9b4ee4b2ada9`, for the two render scripts the Macaw lane added to `package.json` (`test:render:dismantling-words`, `test:render:phone-scenes`) |
| `ff20517dd` | `package.json` and root lockfile 0.5.98 → 0.5.99 |
| `d9b232168` | `src/changelog.ts`: the 0.5.99 entry (13 lines and the progress line); the 0.5.98 entry is frozen under its version. `npm run test:copy-consistency` passed; `changelogDisplay.test.ts` 8/8, `changelogDisplayProjection.test.ts` 1/1 and `playerCopyContract.test.ts` 2/2 in the unit run |
| `f16541237`, `a42483ffc`, `936bc54ce` | three release-validation test repairs, no product code; see [Changed in release validation](#tests-added-changed-skipped-or-deleted-and-why) |
| `23ee542dc` | P637 render baseline v29: landing gzip 503,484 → 507,998 and raw 1,850,458 → 1,856,482 (`config/render-performance-baseline.json`, `docs/RENDER_PERFORMANCE_BASELINES.md`); the description fix with it is in the record commit |
| the record commit | this record, and `docs/PRODUCT_MILESTONES.md` "Release 0.5.99 candidate — 2026-12-06" |

The fingerprint commit changes only the one pinned value in
`scripts/local-ci-handoff.mjs` (one line; release security review N5), and the
version bump leaves the fingerprint unchanged: `npm run ci:fingerprint` on the
release head reports "Supported CI fingerprint matches:
c86fa633ddd831841b85a5ee4a1b6789864cd2387abd49f95d8f9b4ee4b2ada9". Progress: 738 done, 5 partial, 0 active, 8
missing, 0 blocked of 751 (98.27%), from `docs/implementation-prompts.json`;
`implementationProgress` and the catalog are unchanged since 0.5.95.

The changelog combines the #679 RR-S1, round 4 and rounds 7–15 lines with the
timer-floor round 3 sentence (each console disables and says which window
closed) into three entries; the Voyage 33-0 jumps in the pause list are the
facilitator's. The server-time line is the timer floor's round 2 line. #596 has
its round 3 line. #681 has one entry for slices A, B and C, using the slice C
reviewer's sentence on missions under way and earlier role briefs. The
facilitator records line is the #645 raw values round 4 line with clauses from
the Macaw rounds 4–6 lines. The "facilitator" line is the Macaw rounds 7–8
line. The Wolf Cult has one facilitator line and no player line. #682 has its
round 2 line. Large text has the large-text round 4 line with the round 6 select
sentence, the Macaw rounds 1–3 line, and one facilitator line combining the
Macaw Voyage 33-0 clause, the slice A alert and receipt, and both GM DRADIS
rounds. No line for tooling hygiene, the split-fleet gate, #596 round 4 or #679
round 15.

## Lanes and last approved heads

| Integration merge | Lane head | Ticket and lane | Last approved head |
|---|---|---|---|
| `d83c8bd49` | `bf30ad7fd` | #617 timer floor, rounds 1–2 | coordinator (client display; read-only store subscription) |
| `310945aab` | `94bb784ec` | #645 raw values, rounds 1–2 | coordinator pin check |
| `187d13427` | `e3d69bbe1` | #617 timer floor, round 3 | coordinator (client display) |
| `d42139850` | `aefe22d56` | tooling hygiene, rounds 1–2 (#617 #530) | `aefe22d56` (NOT A WEAKENING WITH NOTES) |
| `e66a0a92a` | `d1775daec` | tooling hygiene, round 3 | coordinator-checked (F1: `afterEntryMs` ≥ 250) |
| `035973557` | `705368134` | #645 Wolf Cult follows the agent | `90562883b` (APPROVED WITH NOTES); re-check `705368134` (APPROVED WITH NOTES) |
| `7114345c4` | `9d2749ddb` | #679 timed windows, rounds 1–3, the repair and a 679-A2 wording edit | `99e1e1a8e`, `8ccc331d9`, repair re-check `9aba32e8a` (each APPROVED WITH NOTES); `9d2749ddb` docs only |
| `da978ac39` | `c793e405a` | #617 timer floor rounds 4–5, the #679 client gates | `3079d079a` (client gates, APPROVED WITH NOTES); round 5 `c793e405a` (APPROVED WITH NOTES) |
| `7b51cfff4` | `fa8563462` | #617 timer floor, rounds 6–7 | coordinator (client display) |
| `68dad4560` | `426d19b32` | #645 raw values, round 3 | coordinator pin check |
| `eba3cf0cb` | `c2ffc7437` | #679 round 4 (cargo, recharge, scouting, Hummingbird, Vulcan) | `c2ffc7437` (APPROVED WITH NOTES) |
| `4b29e9361` | `286d5def8` | #679 round 5 | `286d5def8` (APPROVED WITH NOTES) |
| `c9c423bb6` | `93abf9fd6` | #679 round 6 | checked in the round 7 review (R7-N4) |
| `44f7174eb` | `d91b2b880` | #645 raw values, round 4 | coordinator pin check; runner `d91b2b880` additions only |
| `f39472231` | `6bb114298` | #679 round 7 | `6bb114298` (APPROVED WITH NOTES) |
| `a6206b3ee` | `b26c60a6c` | #681 slice A clue wording, round 1 | `b26c60a6c` (APPROVED WITH NOTES) |
| `a4c9385eb` | `62f7e6c86` | #681 slice B console copy, round 1 | `62f7e6c86` (APPROVED WITH NOTES) |
| `b01dfe855` | `0868f1026` | #681 slice A and round 4 | slice A consistency `ae841e85c` (APPROVED WITH NOTES); round 4 `686602459` coordinator-checked (review guard) |
| `f623780b5` | `a41f423fb` | #679 rounds 8–9 | `a41f423fb` (APPROVED WITH NOTES) |
| `c1c115319` | `295fe194e` | #681 slice A, round 5 | coordinator (docs) |
| `1bee91ec9` | `444a883ee` | #681 slice B, rounds 2–3 | round 2 `ed48627fc` (CHANGES NEEDED); round 3 `444a883ee` (APPROVED WITH NOTES) |
| `8c876bf56` | `af2edac61` | #681 slice C cards and briefs, rounds 1–2 | `d2c7cfb81` (CHANGES REQUESTED); round 2 `af2edac61` (APPROVED WITH NOTES) |
| `256b0369f` | `76b3c7a25` | `main` (0.5.98) merged in | — |
| `e7d4c8435` | `3679f4c74` | #679 rounds 10–12 | `3679f4c74` (APPROVED WITH NOTES) |
| `d101e6e76` | `59c91417d` | #681 slice A rendered check and the sabotage alert fix (`5874ae930` → `2610fbe88`) | coordinator |
| `13618d4d7` | `a38e8e4ae` | #681 slice A, round 6 (receipt labels) | coordinator (CSS) |
| `4a3dbea27` | `67d310cdd` | tooling hygiene, reuse fixture (#617) | coordinator-checked, not a weakening |
| `84fac546b` | `164725f2b` | #679 round 13 | `164725f2b` (APPROVED WITH NOTES) |
| `c6c4694b1` | `ab01e7e6d` | #681 slice C, rounds 3–5 | rounds 3–4 `d422272eb` (CHANGES REQUESTED, R34-M1 only); round 5 `477d76691` coordinator-checked (the reviewer's preferred one-line copy) |
| `62b78fa82` | `06441807c` | #645 split-fleet gate (`0b8156b8a`) | coordinator, not a weakening (index fix) |
| `7f9f8b189` | `f6de92f5e` | #617 Macaw word breaks, round 1 | coordinator (CSS) |
| `8692ba0ab` | `effbe3ed5` | tooling hygiene, PC07 full attack runner origin (#596) | coordinator-checked |
| `823cd5b66` | `e3f804e5b` | #645 split-fleet gate follow-ups (`8a12b971b`, `ab771dab2`, `7a371b7b2`) | coordinator, not a weakening (stricter) |
| `1a1eb6250` | `68a20ac65` | #596 docked craft boarding, rounds 1–2 | `c35fb0ccd` (CHANGES NEEDED); round 2 `68a20ac65` (APPROVED WITH SHOULD-FIX AND NOTES) |
| `2934dec87` | `1d0ce1e75` | #681 slice A, round 7 (`9ed3b6639`, the checking state takes no room) | coordinator |
| `d67197221` | `d1888ed04` | #679 round 14 (Voyage 33-0 jumps pause) | `d1888ed04` (APPROVED WITH NOTES; no must-fix or should-fix) |
| `ffcdf4757` | `a9578be39` | #679 round 15 (ordering pins, the R14-N1 note) | coordinator (four test-only pins and docs) |
| `b54fabdfb` | `5303668ed` | #617 Macaw, round 2 | coordinator (CSS) |
| `119994dbb` | `318f1d05a` | #596 round 3 | `318f1d05a` (APPROVED WITH SHOULD-FIX AND NOTES) |
| `d0ecf00ab` | `b2896e643` | #596 round 4 | coordinator (tests, comments, docs) |
| `b8c9f4033` | `834a50998` | #617 Macaw, round 3 | coordinator (display) |
| `2715ed1dc` | `28dc782cf` | #617 large text, rounds 1–4 | runners `c5c233fdb` and round 3 to `da0873f7d` (NOT A WEAKENING WITH NOTES); round 4 coordinator-checked |
| `6f24e3756` | `c35f483c7` | Macaw round 4 (#645 printed names) | coordinator (display) |
| `0985e6811` | `81393bfa4` | Macaw round 5 (#645 candidate results in words, `nextActor`) | coordinator (display, copy) |
| `041fcfefc` | `28488b406` | Macaw round 6 (#645) | coordinator (display, copy) |
| `df2c60121` | `82572eb4b` | #682 reconnect re-read, round 1 | coordinator (client only) |
| `a3d442721` | `8446ee5e9` | #617 large text, round 5 | coordinator (CSS) |
| `bffd1099b` | `26176909f` | tooling hygiene, PC08 runners (#617 #596) | `7efcc4ef2`, `17a56f2ac`, `a394e0abc`, `8ce64884b`, `26176909f` (NOT A WEAKENING WITH NOTES) |
| `396e4ae8b` | `decf9964b` | #682 round 2 | coordinator (client only) |
| `3a0da0786` | `13c5d5ec9` | Macaw round 7 (#681 "facilitator", the ticker hold, two refusals) | coordinator (copy) |
| `b2ae7a1ef` | `f9d281999` | tooling hygiene, PC08 review notes N1, N3, N4, N5 | coordinator-checked (additive or relocation) |
| `711fe263a` | `59fe739e9` | Macaw round 8 (#681, six refusals) | coordinator (copy) |
| `fcb893207` | `bdfb15751` | #617 GM DRADIS large text, round 1 | coordinator (CSS under `.gm-dradis-modal`) |
| `6deb5e809` | `b12f25674` | #617 large text, round 6 (the shared select rule) | coordinator (CSS) |
| `4535953b8` | `a0247a9df` | #617 large text, round 7 | coordinator (CSS, additive test) |
| `352850264` | `8eb85562f` | #617 GM DRADIS, round 2 | coordinator (CSS under `.gm-dradis-modal`) |

Post-approval commits on reviewed lanes:

- **#679 round 15** (`a9578be39`, `72c999696`, `4bc844914`, `c3e95bbfb`,
  `17eae4904`): four test-only ordering pins (a Voyage 33-0 jump off the roster
  gets the admission refusal before the pause line; the facilitator's Voyage
  33-0 jumps get the fleet pause line; a Team Phase jump gets the pause line
  before the phase and deadline refusals; the facilitator's host docking stays
  open during Team Phase in a pursuit emergency) and the 679-A7 (5) note.
- **#681 slice A after `ae841e85c`:** round 4's review guard `686602459` kills
  mutants C2, C3 and C7; round 5 docs; the rendered check and the alert fix
  (`5874ae930` → `2610fbe88`); round 6 CSS (`a38e8e4ae`); round 7 `9ed3b6639`
  (the alert's checking state is visually hidden).
- **#681 slice C round 5** (`477d76691`): the one-line copy the reviewer
  preferred for R34-M1 (`SessionMode.test.tsx:276`).
- **#596 round 4** (`b2896e643`): tests, comments and docs; the ship-record
  remedy is pinned through the console at the dice lock and while finishing a
  held draw (`7319249fd`); mutants RN2-b and RN2-b2 killed; 596-A6 and A8 record
  the front line fixed at the commit.
- **#645 Wolf Cult** after `90562883b`: S1 guard `3e78a532c` (mutants M4, M5) and
  N2 guard `c82f036e0` (M1); the re-check on `705368134` found nothing new.
- **#617 large text rounds 4–7:** additive tests and CSS, coordinator-checked.
- **Tooling PC08 repairs** `f9d281999` (`e259af406`, `b04cdf975` → `455820af2`,
  `fa9e4ddc7`, N5): coordinator-checked.

The integration merge resolutions:

- `256b0369f` (`main` at 0.5.98): a conflict in the `GmConsole.test.tsx` homing
  beacon fixture, resolved to #681's wording; `roleTitle` and `shipRoleName`
  agree; 252/252 in that file.
- `c6c4694b1` (#681 slice C rounds 3–5): a hand-resolved conflict in
  `functions/src/smallShipJump.test.ts`; both appended tests kept (#679's pause
  block, then #681's mutiny row); 118 passed. The merge script's merge-tree
  check now aborts with `||` on a conflict.
- No other merge needed a resolution: the release security review rebuilt
  each of the 56 first-parent merges with `git merge-tree --write-tree`; 54
  produce the same tree, and the two above are the hand resolutions, both
  verified (N7).

## Independent risk reviews

| Review | Head | Verdict | Outcome |
|---|---|---|---|
| #679 timed windows, rounds 1–2 (`risk-review-679-timed-window-server.md`) | `99e1e1a8e` | **APPROVED WITH NOTES**; S1–S3 | repaired in round 3 |
| #679 round 3 | `8ccc331d9` | **APPROVED WITH NOTES**; R3-S1, R3-S2, R3-N1–N5 | repaired; repair re-check below |
| #679 repair re-check | `9aba32e8a` | **APPROVED WITH NOTES**; RR-S1, RR-S2 | RR-S1 gives the changelog's first line |
| #679 client gates (#617 round 4) | `3079d079a` | **APPROVED WITH NOTES**; C-S1–C-S3, N1–N5 | C-S1 (`28c0d32b0` red, `216eb2c00` fix: the window hook caps its timer at the 32-bit limit); C-S2 and C-S3 in round 5 |
| #617 round 5 | `c793e405a` | **APPROVED WITH NOTES**; R5-S1, three notes | rounds 6–7 |
| #679 round 4 | `c2ffc7437` | **APPROVED WITH NOTES**; R4-S1, R4-N1–N4 | R4-N2: `a5426d9b2` (the Vulcan retry label) |
| #679 round 5 | `286d5def8` | **APPROVED WITH NOTES**; R5-S1, R5-N1, R5-N2 | round 6 |
| #679 round 7 (round 6 checked under R7-N4) | `6bb114298` | **APPROVED WITH NOTES**; R7-S1, R7-N1–N5 | R7-S1: prose in `actionAdmission.ts` fans the deploy out to about 168 Functions; the coordinator kept the prose, since full Functions deploys are routine |
| #679 rounds 8–9 | `a41f423fb` | **APPROVED WITH NOTES**; R89-S1, R89-N1–N6 | R89-S1 row in round 12 (`20152a570`); the amnesty offer stays fail-closed |
| #679 rounds 10–12 | `3679f4c74` | **APPROVED WITH NOTES**; R1012-S1, N1–N4 | R1012-S1 (eight callables without a pause check) in round 13; 215 Functions |
| #679 round 13 | `164725f2b` | **APPROVED WITH NOTES**; R13-S1, R13-N1–N3 | R13-S1 (`jumpVoyage33`) in round 14; 219 Functions |
| #679 round 14 | `d1888ed04` | **APPROVED WITH NOTES**; no must-fix or should-fix; R14-N1–N3 | 219 Functions plus Hosting from `76b3c7a25`; R14-N1 accepted in 679-A7 (5); R14-N3 is a rollback note; the Endeavour re-read gap the review judged plausibly real became #682 |
| #645 Wolf Cult follows the agent (`risk-review-645-wolf-cult-follows-agent.md`) | `90562883b` | **APPROVED WITH NOTES**; S1–S4, N1–N6 | S1 `3e78a532c`; N2 `c82f036e0`; S3 the facilitator note (Deploy and rollback, #645 Wolf Cult detail); S4 an owner ruling; N4 docs `3ed604859`; N5 the separator (Hosting) |
| #645 Wolf Cult re-check | `705368134` | **APPROVED WITH NOTES**; no new finding | — |
| #681 slice A clue wording (`risk-review-681-clue-wording.md`) | `b26c60a6c` | **APPROVED WITH NOTES**; S1–S3 | S1 guard `686602459`; S2 is the owner-decision history run; S3 the operator notes (Deploy and rollback, items 1–3) |
| #681 slice A consistency | `ae841e85c` | **APPROVED WITH NOTES**; S1, S2 (docs), N1–N4 | N1: the deploy grows from 174 to 215 Functions in 22 batches |
| #681 slice B console copy (`review-681-console-copy.md`) | `62f7e6c86` | **APPROVED WITH NOTES**; S1, N1–N8 | S1 sent to #596 |
| #681 slice B round 2 | `ed48627fc` | **CHANGES NEEDED**; M1 | M1 (gain wording) fixed in round 3; N2 (a server damaging cap) folded into #522 |
| #681 slice B round 3 | `444a883ee` | **APPROVED WITH NOTES** | — |
| #681 slice C cards and briefs (`risk-review-681-cards-briefs.md`) | `d2c7cfb81` | **CHANGES REQUESTED**; M1, S1–S3, N1–N7 | M1 (the `startCallable` pin) fixed in round 2 (`78ee661cf`) |
| #681 slice C round 2 | `af2edac61` | **APPROVED WITH NOTES**; R2-N1–N7 | R2-N3 and R2-N6 are owner choices |
| #681 slice C rounds 3–4 | `d422272eb` | **CHANGES REQUESTED**; R34-M1 only, R34-N1–N3 | R34-M1 fixed by round 5 `477d76691`, coordinator-checked; R34-N2 rendered |
| #596 docked craft boarding (`risk-review-596-docked-craft-boarding.md`) | `c35fb0ccd` | **CHANGES NEEDED**; M1, M2 | fixed in round 2 |
| #596 round 2 | `68a20ac65` | **APPROVED WITH SHOULD-FIX AND NOTES**; R2-S1, R2-S2, N1–N8 | R2-S2 guard `e2b9cea98`; `cb2969a2d` judged a legitimate existing-test change; 220 Functions plus Hosting, no rules |
| #596 round 3 | `318f1d05a` | **APPROVED WITH SHOULD-FIX AND NOTES**; R3-S1, R3-N1, R3-N2 | R3-S1 rows `7319249fd` (round 4); R3-N1 is the owner's front-line reading |
| Tooling hygiene (`review-0599-tooling-hygiene.md`) | `aefe22d56` | **NOT A WEAKENING WITH NOTES**; N1–N5 | round 3, the reuse fixture and the PC07 origin coordinator-checked |
| PC08 runners (`review-0599-pc08-runners.md`) | `7efcc4ef2`, `17a56f2ac`, `a394e0abc`, `8ce64884b`, `26176909f` | **NOT A WEAKENING WITH NOTES**; N1 (should-fix), N3–N5 | repairs `f9d281999` coordinator-checked |
| #617 large-text runners (`review-617-large-text-runners.md`) | `c5c233fdb`, round 3 to `da0873f7d` | **NOT A WEAKENING WITH NOTES**; N1–N5 | N3 (host select clip) fixed in round 5; N5: local WebKit is `webkit-2336` |
| Independent release security review, Opus max (`release-security-review-0599.md`, `origin/main..` the candidate) | `3528502644` | **APPROVED WITH NOTES**; no must-fix; S1 (the record item, carried in [Deploy and rollback](#deploy-and-rollback)); N1–N10 in the review file | S1 carried here; N5 (the fingerprint repin) is `8c76ea8c7`; the bounded re-check of the release-branch delta `3528502644..e7a208ec2` holds **APPROVED WITH NOTES** on `e7a208ec2` (S1 and N5 resolved; RC-N1 and RC-N2 are optional wording, RC-N2 taken below) |
| Independent release typography review, Opus xhigh (`release-typography-review-0599.md`, the built release head against live 0.5.98, real shell, Chromium and WebKit) | `e7a208ec2` | **APPROVED WITH NOTES**; no must-fix; S1–S5, N1–N11 | S1 and S2 are new in 0.5.99 and S3 is new text in an existing pattern: all three go to 0.6.0 (#617, #679); S4 and S5 are already in 0.5.98 and go to 0.6.0 (#617); see [Follow-ups](#follow-ups) |

**Coordinator checks.** No independent review was needed for these, because
they change client display, CSS, copy or tests only:
- **#617 timer floor rounds 1–3 and 6–7:** client display; the clock is a
  read-only module-level subscription to the store; the facilitator gates
  (`EmergencyTimerPauseControl`, the GmConsole clock) and the presence lease
  stay as they were; `serverClockAudit` lists every clock read.
- **#645 raw values rounds 1–4:** each pin swap asserts the exact new text;
  the facilitator listener is GM-only and members never open it; the runner
  change `d91b2b880` is additions only.
- **#645 split-fleet gate:** `0b8156b8a` moves the scene's notice hook from
  index 4 to 5; the follow-ups `8a12b971b`, `ab771dab2` and `7a371b7b2` are
  stricter (named hooks against a declared layout).
- **#617 Macaw rounds 1–8:** CSS, display and copy; round 5, 7 and 8 also
  change Functions strings (`nextActor`, `FLEET_TICKER_COPY.emergency`, the
  refusals).
- **#682 rounds 1–2:** client only.
- **#617 GM DRADIS rounds 1–2:** CSS under `.gm-dradis-modal`, one AESTHETICS
  sentence and a browser test.
- **#617 large text rounds 4–7**, **#681 slice A rounds 4–7**, **#681 slice C
  round 5**, **#596 round 4** and **#679 round 15**: as listed above.

The release security review covers every delta after each lane's last approved
head, the integration merge resolutions and the CI fingerprint change. Its
focus items are listed in full under [Release review focus](#release-review-focus).
The coordinator turns on auto-merge only after both release reviews sign off on
the exact head.

### Release review focus

- **#617 timer floor rounds 1–3:** the read-only module-level store
  subscription in `src/lib/useServerClock.ts`; the facilitator gates
  (`EmergencyTimerPauseControl`, the GmConsole clock); the presence lease stays
  on the device clock; the `serverClockAudit` list.
- **#645 raw values:** the GM-only `subscribeSessionPlayers` listener in
  `FleetGroupWorkspace` (`07122d23a`), gated on role `gm` (rules line 819).
  Members must never open it.
- **#679 and #645 Wolf Cult:** their reviews above.
- **Wolf Cult record items:** 13 Functions plus Hosting; the S3 facilitator
  wording; the S4 owner ruling on split-fleet disclosure; whether the N5
  separator gets a player note.
- **Tooling:** fingerprint `b32278df…` on the integration branch (now
  `c86fa633…`); the S9 CI steps include Lint scripts and the two tooling
  contract files; the PC08 DRADIS `afterEntryMs` ≥ 250 and the F2 fields.
- **#679 round 4** (merged `eba3cf0cb`, reviewed on `c2ffc7437`):
  - the five checks (cargo, recharge, scouting, Hummingbird roll, Vulcan
    Additional Labour) each sit after receipt replay and before any write;
    the Hummingbird roll is checked again in the effect transaction;
  - the 10-minute-seed runner risk: PC07 split, PC08 and PC09 composed attack,
    PC09 authenticated recovery, PC10.3 reconnect and stale actions, and the
    split Wolf attack (`wolf-attack-driver.mjs:62`). A refused slow run is
    fixed with a longer seed or a facilitator extension, never a looser
    server;
  - rendered checks of the closed notices are required.
- **#681 operator notes:** carried in [Deploy and rollback](#deploy-and-rollback)
  (items 1–3 and the #681 detail). Rendered checks are in each #681 handback.
- **#682:** `useCanReadLiveSession.ts` (a live server snapshot plus
  `navigator.onLine`) and its three consumers (`EndeavourResearchPanel`,
  `SmallShipJumpWorkspace`, `NebulaJumpPanel`). Check that no read is sent
  while not live, at most one read per return to live (no read storm), and
  that Refresh closes with its reason. Hosting only.

## Deploy and rollback

This is the one place for the cross-lane deploy and rollback rules (release
security review S1). The rollback floor is 0.5.98, `main` `76b3c7a25` (Deploy
run 47653037045). Once any 0.5.99 Functions write lands, rollback is no longer
symmetric.

1. **Deploy between games, and reload every open console once Hosting lands.**
   CI deploys Functions in batches, then Hosting last. Until a console is
   reloaded:
   - **#681:** a facilitator console on the old build shows empty Wolf clue
     panels and a hacking-alert error that reconnecting does not clear.
   - **#596:** a crew tab on the old build cannot refresh a boarding defence
     ("Could not refresh boarding defence.") while a craft docked at the
     boarded ship carries Security Teams; its exact parser rejects
     `dockedCraftSecurityTeams`.
   - **During the Functions batches** an old acknowledger may refuse a new
     alert, and an old and a new Wolf attack lifecycle can briefly handle the
     same attack (#596 R2-N8). A retry after the batches works. This is why the
     deploy goes between games, or at the least between attacks.
2. **Roll forward, not back.** If 0.5.98 must return, roll back Functions and
   Hosting together, between games only, and never Functions alone:
   - **#679:** consoles stay open where the old server refuses (a hold with
     time left, the dismantling retries during a pause). The player sees a
     refusal and nothing is written.
   - **#596:** a boarding with committed craft teams either holds silently or
     moves the craft teams to the ship. After any rollback during a boarding,
     check ship and craft Security Teams once the attack ends. Ship counts can
     be corrected with `adjustShipResource`; craft counts have no tool.
   - **#645 Wolf Cult:** a re-send strips the names from the card. Display
     only.
3. **0.5.98 Functions refuse records that 0.5.99 wrote:** Wolf clue records
   and hacking alerts in the new wording (#681 slice A) and away-mission
   pointers in the new task wording (#681 slice C). A session holding any of
   them stays broken under 0.5.98 until it rolls forward.
4. **A native runner refused by a #679 deadline** gets a longer seed or a
   facilitator extension, never a looser server (#679 round 4 review).
5. **Owner questions that ship provisionally:**
   - 679-A7's six callables (`completeShuttleArrival`,
     `commitAwayMissionLifecycleCommand`, `discardPrivateMissionCard`,
     `chooseBoaMissionReclamationOpportunity`, `dockVoyage33`,
     `executeCandidateAction`);
   - 679-A3 to A5, a timer hold with time left (release security review N1);
   - 596-A8, the Militia front line, including a facilitator raising teams
     mid-boarding;
   - #645 Wolf Cult S4, split-fleet disclosure.
6. **Deploy set.** Hosting plus 241 of 254 Functions, no deletions, no rules
   deploy: `firestore.rules`, indexes, Storage rules and `firebase.json` are
   unchanged. Two selector runs agree:
   - the release security review's, on the candidate `3528502644`
     (`deploy-targets-76b3c7a25-3528502644.txt`, `functions-deployed-241.txt`);
   - mine, on the release branch: `node scripts/deployment-targets.mjs
     --before 76b3c7a25… --verification-before 76b3c7a25… --after <head>
     --current-main-tip <head>` gives `targets=hosting,functions`,
     `delete_functions=` (empty), `unknown_files=[]`, and the same 241 names,
     identical by sorted `diff`.
     On `6239d6f62` (`validation-logs/deploy-targets-76b3c7a25-6239d6f62.txt`)
     the selector gives the same targets and the same 241 names. The record
     commit adds only documentation.
     Rerun on the record commit, it gives the same targets and the same 241
     names.

   The 13 Functions not deployed keep their 0.5.98 code
   (`getAncientStationReactorView`, `listGmScoutResolutionLog`,
   `listMyScoutReports`, `listPendingScoutRequests`,
   `parkShuttlesAtAirspaceClosure`, `readMyScoutDiscoveryNote`,
   `readPrivateScoutResult`, `reconcileAirspaceClosureTasks`,
   `resolveMaliadesMedium`, `resolveMaliadesShort`,
   `scheduleAirspaceClosureParking`, `setActiveRoleConfiguration`,
   `syncWolfAttackAudienceProjection`); the selector found none reaches a
   changed declaration (N9). The lanes counted 219–220 Functions; later wording
   edits in shared declarations (`MAINTENANCE_OFFICER_REQUIRED`,
   `VULCAN_CAPTAIN_OR_GM_REQUIRED`) raise it to 241. A prose edit in
   `actionAdmission.ts` alone fans out to about 168 Functions (#679 R7-S1), so
   full Functions deploys are routine.

**Per-lane detail.**

- **#679 timed windows.**
  - Never roll the server back alone (item 2). Revert the 679-A5, A6 and A7
    docs with the server.
  - Prefer a whole-release rollback. The #617 client gates (`da978ac39`) must
    land with #679 or after it.
  - Reverting "#679 alone" on a roll-forward means rounds 1–15, newest first:
    round 15 (`a9578be39`, `72c999696`, `4bc844914`, `c3e95bbfb`,
    `17eae4904`); round 14's ten (`d1888ed04`, `7fa35c535`, `aa29113d9`,
    `1be879462`, `15a9be280`, `c49f24c33`, `1b5c13eaf`, `c5adfd554`,
    `b05fbbb08`, `4425033f4`); round 13's seventeen (`a435bcfee` goes with
    `623920220`; keeping `b32ad920c` conflicts with reverting `f2b60b7c7`);
    then round 12 (`630780a59` with `20152a570`), round 11, rounds 10 to 7,
    and rounds 1–6 (49 commits).
  - R14-N3: reverting `24114f232` conflicts in
    `functions/src/smallShipJump.test.ts` beside #681's mutiny row
    (`0f80b34f2`). Keep #681's row; the file then passes 26/26.
  - A session in the legacy phase shape fails closed.
- **#681 plain-language rewording.** Roll forward only (review S3), between
  games, with every facilitator console reloaded (item 1). A Functions
  rollback strands touched away missions until roll-forward (item 3; "touched"
  is defined in slice C N5). A role brief dealt before the deploy keeps its
  earlier wording until dealt again. Clue records from earlier games still
  parse and show.
- **#596 docked craft boarding.** No rules change and no client write. A
  Functions-only rollback resolves a boarding only when every offered craft
  committed all its teams (survivors move silently to the ship); otherwise it
  holds silently (item 2). A Hosting-only rollback rejects views with the new
  fields.
- **#645 Wolf Cult follows the agent.**
  - Its 13 Functions (`advanceWolfAttackLifecycle`, `assignReplacementRole`,
    `commitPdfFighterAceCombat`, `commitWolfEscortRangeActionChoice`,
    `commitWolfFighterRangeActionChoice`,
    `commitWolfRangeSupportActionChoice`, `launchAegisFighterWing`,
    `launchDioneMaliades`, `launchPdfEscortWing`,
    `passWolfFighterLaunchChoice`, `recheckWolfAttackHold`,
    `refreshWolfAttackDecisionSummaryOnPlayerChange`,
    `transferShuttleControlCommand`) are in the 241, plus Hosting for the N5
    separator. Existing cards are not migrated.
  - Rollback: the previous Functions stop moving the role on the card; roles
    already written stay correct; a web rollback brings back the doubled
    separator.
  - Facilitator note (review S3): the card keeps the agent's role current; a
    replacement role or a mutiny updates it; after a Fighter Ace or front-line
    death the card shows the name alone until a replacement role is assigned;
    re-send only after a rename, or once for an older card.
- **Functions strings that changed with player copy:**
  `FLEET_TICKER_COPY.emergency`, the eight player-read refusals that now say
  "facilitator" and the candidate path `nextActor`. Fleet ticker entries
  stored before the deploy keep their earlier text. The eight are worded for a
  player reader, but today no console prints them: `normalizeCommandError`
  replaces a callable's refusal text with the command client's own guidance,
  so a refused command shows that generic line (release security review
  RC-N2).
- **Web only:** #617 timer floor (rounds 1–3 and 6–7), #645 raw values, #682,
  #617 large text, Macaw rounds 1–4 and 6 CSS and display, and the GM DRADIS.
  The timer floor's client gates go with #679.

## Tests added, changed, skipped or deleted, and why

Every functional change has a failing test committed before its code, with the
failure observed, except where stated below; the handbacks list each red
result. No unit, Functions, rules or browser test was skipped or deleted, except
the lane's own reverted fixture test below (#617 large text).

**Not test-first (recorded, not rewritten):**

- **Base-versus-fixed rendered checks:** the #645 raw values and #682
  real-shell harnesses (red against the base build, then green).
- **GM DRADIS `6b71a8da3`:** red on the base CSS, but written after a draft fix
  had failed it at 1440x900; recorded as a regression check from a draft, not
  test-first for the final fix.
- **#617 large text, the president select sweep:** it passes on the base and
  is kept as a guard.
- **The review-added guards**, each credited only with its mutation kill or as
  a guard: #681 `686602459` (slice A S1; C2, C3, C7) and `b26c60a6c` (catalog
  parity); #645 Wolf Cult `3e78a532c` (S1; red only under M4 and M5) and
  `c82f036e0` (N2; M1); #596 `e2b9cea98` (R2-S2, the 596-A8 reading) and
  `7319249fd` (R3-S1 rows; RN2-b, RN2-b2); #679 `45afef464`, `6b56ea9fb`,
  `31bde8da0`, `63cff2312`, `a41f423fb`, `1b5c13eaf` and `a435bcfee` (guards
  written after their code); #679 round 15's four ordering pins.
- **Runner and tooling changes** are proof tooling, red-first only where a pure
  rule exists. The PC07 origin `effbe3ed5` has no red (no contract covers
  runner origins); the PC08 composed runner's reconnect wait cites its failure
  screenshot, since a race cannot be shown red first.

**Corrected own unmerged assertions, each in a test commit:**

- #679 `062146cbd` (the Deep Nebula wrong-crew case expects the declared order:
  crew refused inside the window, the phase refusal after it) and `9ebd4e2a8`
  (the Coordination Wolf attack maintenance case proves refusal by no write,
  since `runMaintenance` draws its fixed inputs before the transaction).
- #617 timer floor `c607de475` (the round 5 emergency jump case expects its own
  closed reason).
- #645 raw values `427a9a26a` and `426d19b32`.
- #596 `5ed453bb8` (the round 1 refusal split into two fixtures; the
  committed-view read the crew never reaches is dropped), `01aaf642b` (the
  facilitator-count row reads the callable's reply type, no assertion change)
  and `318f1d05a` (typing only).
- No other lane reported an own-test correction.

**Existing tests changed:**

- **#679 timed windows:**
  - Runner and fixture phase clocks (`0d8aa10cf`, `e61cc0ce2`, `92e6c0d0c`,
    `ee70df27f`, `b33fd053b`, `ec5c9cf78`, `5af49d784`, `cf18ab8b0`,
    `435b6c87d`): runners and fixtures that seeded a legacy phase with no
    deadlines now carry a whole phase clock, as the server stores it, because
    the closed-window check fails closed without one.
  - `4bd9f9444`: replaces the lane's own round 2 case that kept a player's
    failure-based emergency jump open after the deadline; the reviewer
    recommended closing it (679-A1 (2), pending the owner).
  - `b66ffa90a`, `d896a8287`, `94063f36c`: the Blacksmith, Philia, Capybara
    cargo and Gorgoneion paused-window pins now hold a window with no time
    left, because a hold with time left now stays open (rounds 7–8).
  - `2aaad54dc` (round 11): engineering dismantling consent closes during a
    pursuit emergency; the round 10 row is extended.
  - `20152a570` (round 12, R89-S1): the closed Macaw apply says it opens during
    Coordination Phase rather than "wait for the next cycle".
  - `f2b60b7c7` (round 13): a dismantling request or consent retry stays open
    during a pursuit emergency only while its last outcome is unknown; the
    consent-retry row's first failure becomes an unknown outcome, because a
    confirmed refusal now closes the retry with the pause line (R1012-N1).
  - `a5426d9b2` (R4-N2): the round 4 Vulcan case expects "Retry same order"
    after the window closes, as other consoles name their retries.
- **#617 timer floor:** `588bc7bd3` pins each exemption from the closed
  windows and requires the player's failure-based emergency jump and a held
  small-craft jump to close; `d94be515a` gives the Team-action fixtures a whole
  far-future phase clock (no assertion change; same results on the unfixed
  consoles).
- **#681 rewording pins** (strings only, each asserting the new wording
  exactly): `7aedda557`, `198204056`, `cab588c3a`, `c281f34a1`, `8784dce1c`,
  `9fec0593f`, `e8fe0f280`, `e906cf409`, `d0c2e404e`, `78ee661cf` (slice C M1,
  the `startCallable` pin), `e9e97cba3`, and `c34c6a433` (the Comms Officer
  scouting procedure reads "no more than one jump from AEGIS"; red on the old
  line). Reason: #681 rewrites the copy these pins asserted.
- **#645 raw values pins:** `8849974e9`, `086481bce`, `2bd81d0a4`,
  `a33d31966`, `3dd2931b1`, `a83ecd4c8` (`test-pc10-7-base-sparse.emulator.mjs:707`,
  a regex of the two audiences' exact notices), `02f966744`, `328f059a3` (a
  mock), `94bb784ec`, `93a8cfa2a`, `80af93424`, `08d919279`, `d91b2b880` (the
  runner, additions only), and `f84cebe71`, `d92c72319`, `15d098727` (the
  `pc10-specialist-gameplay.mjs` matcher). Reason: #645 replaces raw ids and
  "GM" labels in facilitator records with names; each pin expects the named
  text exactly.
- **#617 Macaw, existing pins changed in red commits:**
  - `dbf8c601c` (round 4): `GorgoneionRepairDronesPanel` (two) and
    `ringPassage` expect printed names, not ids;
  - `6465ea840` (round 5): the `ringPassage` row, the Deluxe rules and
    `candidatePathsCallable.test.ts:186` expect results in words and
    "facilitator";
  - `94d48ffe2` (round 6): three facilitator pins expect printed names and
    "facilitator";
  - `da8ab4b0c` (round 7): the player-read pins, including the browser scripts
    `test-pc09-crisis-election-http.mjs` and `test-site-access-browser.mjs`,
    which selected on the old pregame and site-password strings;
  - `f83865349` (round 8): new tests only; no existing assertion changed.
- **#682:** no existing assertion changed. `df3075362` edits an import line in an
  existing test file; `9621651b3` is the lane's own new phone-scenes check (red
  at 320 px with 200% text). Git shows no existing-pin change in #682's red
  commits.
- **#596:**
  - `cb2969a2d` (round 2): boarding counts only committed craft teams for the
    Militia Leader, and goes on after a docked craft's ledger changes
    mid-attack; the reviewer judged the change legitimate.
  - `4c988f597`: the crew panel's front-line sentence wording (no break at its
    hyphen at 320 px with 200% text) and a wait for the cycle transmission
    before each sweep.
  - `2e530e0e0` (round 3): the add-back row reads the released hold's record
    at its older revision, as for any lifted hold, and checks the resolution.
  - `ffea82acc` (round 3): the ship-record rows raise the AEGIS teams through
    the facilitator resource control with its current vessel revision, as that
    control requires.
- **#645 split-fleet gate:**
  - `0b8156b8a`: the scene puts its partition notice in the fleet workspace's
    notice again (the sixth state hook since the facilitator roster hook
    arrived, index 4 → 5); its expectations are unchanged;
  - `8a12b971b`, `ab771dab2`: the scene loads its two long-name notes under the
    workspace's current key (with the ended-role part) and requires both on
    screen before measuring;
  - `7a371b7b2`: the scene sets notes and notice by name against a declared
    hook layout and reports an added, removed or reordered hook.
  The hook-position injection stays brittle (Follow-ups).
- **#617 large text:**
  - `ba0caf07e`: the private card check covers the Wolf Cult card and 390 px
    phones (0.5.98 typography S2);
  - `6dbcf3018` and `68ce4df3d` (a pinned-card PC07 fixture and its test),
    reverted by `73fa87b0e` and `323c38fdd`, because ordinary setup refuses an
    explicit Wolf card; the live runner pins cards through the optional Wolf
    Cult setup instead (`7c30f1e7f`, `2c29d37ec`, which also re-measure a
    replaced region and bound the teardown);
  - `1633b25b0`, `1631ec661`: the Deep Nebula locators find the preparation
    note by its role and heading, since the panel now also holds the
    closed-window notice;
  - `6d53a36ab`: the #645 round 3 loyalty scene checks its layout again, now
    that the card fits;
  - `7061d9ca6`: the select sweep reaches the Maliades range, failed-jump and
    president selects (red on 41.6 px and 36 px).
  Reviewed NOT A WEAKENING (runners, reverts and locators); rounds 4–7
  coordinator-checked.
- **#617 GM DRADIS:** `d1dc2c22a` and `6b71a8da3` add the dialog check;
  `2c6634885` lifts the 844x390@32 skip in the names-clear rule and adds the
  overlap, Close DRADIS and bleed checks.
- **Tooling hygiene:**
  - `d2facdb14`: mechanical lint repairs in runners;
  - `347f98a1b`: CI verify and the local handoff lint the scripts right after
    the application lint. It did not update the Deploy reuse fixture, which
    then failed `deployVerificationReuse.test.ts` 10 of 24; `67d310cdd`
    repairs it: the fixture's passing verify run reports the Lint scripts gate,
    and a run without it or with it skipped is never reused (coordinator: not a
    weakening);
  - `f12e89b13`, `aefe22d56`: fingerprint pins;
  - `b22bd1c17`, `a963a0469`, `69fe0f3c8`, `6bddf4387`, `4aa8c9999`: the PC08
    DRADIS runner's evidence and logging; `d1775daec`: F1, `afterEntryMs` ≥
    250 ms;
  - `effbe3ed5`: the PC07 full attack runner's origin;
  - `17a56f2ac`, `26176909f`, `f9d281999`, `fa9e4ddc7`: the PC08 scene check,
    the free-port helper and the composed runner (reviewed NOT A WEAKENING;
    repairs coordinator-checked).
- **Import- or comment-only edits** (no assertion changed): `455820af2`,
  `b04cdf975`, `df3075362`, `24114f232`, `e9b4d548b`, `34f438cdc`,
  `5edb62c7b`, `1afdc9012`, `3088ec4ba`, `eff4d0901`, `653423473`,
  `0dd13efa3`, `4e30f79c5`.

**Changed in release validation.** Five commits change tests, runners or
gates; no product code and no assertion changed. The independent review of all
five (Opus xhigh, `review-0599-release-test-changes.md`) is **NOT A WEAKENING
WITH NOTES**.

- `8c76ea8c7` (`scripts/local-ci-handoff.mjs`): the CI fingerprint repin, one
  line. Reason: the candidate's only fingerprinted change since the last pin is
  two additive `package.json` render scripts (release security review N5).
  NOT A WEAKENING.
- `f16541237` (`scripts/test-pc05-jump-concurrency.emulator.mjs`): the CI
  proof preflight (`dev-clock-fixture.test.mjs`, "no runner moves a Team Phase
  deadline into the past without its turn entity") failed on the candidate,
  159 of 160. The guard has been on `main` since `db5b4bbbd`; #679's
  `e61cc0ce2` seeded this runner with a literal past `teamPhaseEndsAt`.
  Reason: the seed now builds the same clock through the shared
  `endedTeamPhaseClock` fixture step (Team Phase ended, Coordination open for
  20 minutes), as the guard requires. NOT A WEAKENING.
- `a42483ffc` (`scripts/proof-tooling-redalert.proof-bundle.mjs`,
  `scripts/pc10-base-maintenance-readiness.proof-bundle.mjs`): the Red Alert
  browser proof (0 of 1: its region never rendered) and the PC10 base browser
  proof (11 of 12: "useSessionStore.getState is not a function") failed.
  Reason: both bundles stub the session store as a bare selector function, and
  #617's `useServerClock` module now calls `useSessionStore.getState` and
  `subscribe`; the stubs gain a read-only `getState` and a no-op `subscribe`.
  NOT A WEAKENING. Red Alert then passed 1/1.
- `936bc54ce` (`scripts/pc10-base-maintenance-readiness.proof-bundle.mjs`):
  the PC10 base maintenance case still failed, 11 of 12 (completed=[]).
  Reason: #617's `usePhaseWindowClosed` fails closed on a session with no
  phase clock, a state the server never writes for an eligible session (game
  start writes `startTurnPhase(1)`, and `runMaintenance` refuses without a
  clock). The fixture session now holds an open Cycle 1 Team Phase clock.
  NOT A WEAKENING WITH NOTES: the reviewer's mutation check shows the test red
  without the clock and green with it; the fixture's Coordination end is
  20 minutes out where a real Cycle 1 start writes 30, which the restricted
  window gate this proof reads does not use (optional: build it from
  `startTurnPhase(1)`). The PC10 base browser proof then passed 12/12.
- `23ee542dc` (`config/render-performance-baseline.json`,
  `docs/RENDER_PERFORMANCE_BASELINES.md`): P637 baseline v29. Reason: the
  release head's landing JavaScript, 506,025 gzip and 1,854,982 raw bytes over
  37 chunks, exceeded both v28 ceilings; the growth since 0.5.98 `main` is the
  two new landing chunks `phaseWindow` and `useServerClock` and the lanes'
  client copy, not an import mistake (the reviewer built `76b3c7a25` and found
  no lazy chunk moved into the landing graph). Gzip 507,998 (local + 473 for
  the CI host + 1,500, as v25–v28); raw 1,856,482 (local + 1,500, which is
  500 bytes looser than the v18–v20 raw margin of 1,000; strict parity would
  be 1,855,982). Every other budget is unchanged. NOT A WEAKENING WITH NOTES:
  the CI headroom may be about 1,489 rather than 1,500 bytes, and any later
  `src/` change needs a fresh measurement.

## Native proofs carried from the lanes

Most lanes worked in light mode until `HEAVY-OK` existed, so their native
runner lists were handed to release validation.

- **#679:** no native runner ran in the lane. Rounds 1–4 and 7 list the runners
  that call the changed callables; the release reruns them or waives each with
  a reason. The 10-minute-seed runners need a quiet machine (Release review
  focus). From round 9 onward no native runner drives the new pause checks
  (`repairWarriorWithDrones` has none; none drives a gated console or a
  dismantling retry while a pursuit emergency is open). Rendered checks in the
  real shell: round 13, 21 cases per engine, 42 passed (Highwall mining, the
  Macaw proposer retry, the Condor recharge, at 320 px with 200% text,
  1440x900 and 844x390); round 14 covered 15 views, including the facilitator's
  Voyage 33-0 panel. Component tests only: the Macaw apply notes and consent retry, the
  detector, small-craft jump, mission support, aftermath and trade consoles,
  and the stale cargo and recharge retries. Round 14 `npm run test:functions`:
  322 files, 7394 passed.
- **#596:** on `e91a5ea2f` (PC08 boarding also on `44a255e75`), all passed:
  PC08 boarding carryover, PC07 unavailable EO and Press, PC09 composed attack,
  PC09 aftermath branches, PC09 authenticated recovery, PC10.3 attack
  reconnect, PC10.5 attack unheld craft, PC10.7 craft, PC10.7 Battle Sheet
  Admiral, PC10.7 base game (47 min), PC10.8 Capybara, the split Wolf attack
  and the PC07 attack choice layout. PC07 full attack passed on a copy with only
  the port changed (now fixed by `effbe3ed5`). PC08 composed attack failed once
  at its line 488 (no Maliades state in the EO's member session) and passed on
  rerun on `29007eb7b`. PC08 scene layout failed the same way on the
  integration tip without the lane (now handled by the PC08 runner repairs).
  `npm test` on `44a255e75`: 12798 of 12799 (the one failure was fixed by
  `477d76691`). Round 3 `npm run test:functions`: 323 files, 7444 passed.
- **#681:** slice B rendered 80 cases in the real shell (10 targets, 4 sizes,
  2 engines); its console large-text gate run (WebKit 81 ran) had five
  failures, all on the integration tip and owned by #617 and #645, since
  repaired by `1633b25b0`, `1631ec661` and the split-fleet gate. Slice C
  rendered 29 of 30 cases; the one failure (WebKit, Warrior brief, 320 px at
  200%, 176 px sideways scroll) is the known contact-plot overflow, the same
  without the slice. Slice C's eight new refusals are never drawn: the command
  client shows its generic line. Slice A rendered the facilitator's Wolf clue
  panels, the alert and the receipt in the real shell. Slice C's full unit run
  at `ab01e7e6d` had 10 failures, all in `deployVerificationReuse.test.ts`,
  since fixed by `67d310cdd`.
- **#645 Wolf Cult:** heavy runs pending at handback (`test:functions`, full
  `npm test`, the `test:rules` re-run, the native runners that call
  `assignReplacementRole` and the Wolf attack callables, and the N5 card
  render). Release validation ran all of them on the candidate:
  `test:functions` 7,461/7,461, unit 5,407/5,407, rules 247/247, the Wolf
  Cult agent card render and the facilitator Wolf Cult form render (Chromium
  and WebKit, four viewports, default and 200% text), the replacement-role and
  Wolf attack native runners (Release validation).
- **#617 timer floor:** the full `npm test` and the rendered checks (the frozen
  hold line, a DRADIS and AEGIS timer, the airspace status line and the
  jump-drive lockout) were pending at handback. Release validation ran the
  full unit suite (5,407/5,407) and rendered the closed-window gates, 19/19
  per engine; the frozen hold line, the DRADIS and AEGIS timers, the airspace
  status line and the jump-drive lockout were not rendered separately (Proof
  gaps).
- **#682:** full `npm test` on `77f67d5c9`: 791 files, 12,844 passed. The
  real-shell checks in both engines; a first Chromium Nebula failure was the
  harness's pre-live state, fixed in the harness.
- **Tooling:** the PC08 DRADIS native run passed on the first attempt with no
  dice retries; the PC07 full attack runner passed on `effbe3ed5` through its
  own Vite origin (70 s, all 11 checks); the PC08 composed runner passed on
  `26176909f` (187 s) and `f9d281999` (178 s), one attempt each, all 20 checks
  (logs under `0599-tooling-hygiene/native-pc0*`).
- **#617 GM DRADIS:** the full console gate on `8eb85562f` (merged tip
  `6deb5e809`): 253 of 253, "WebKit: 93 ran, 0 skipped"; `test:render:pc05:dradis`
  12 PASS; the typography browser gate passed.

## Follow-ups

Not built here; each is folded into its ticket.

- **#679:**
  - the six 679-A7 (4) owner questions, callables whose pause treatment needs
    a ruling: `completeShuttleArrival`, `commitAwayMissionLifecycleCommand`,
    `discardPrivateMissionCard`, `chooseBoaMissionReclamationOpportunity`,
    `dockVoyage33`, `executeCandidateAction`;
  - 679-A6 item 3: the Wolf amnesty offer (`createWolfAmnestyOffer`) is a
    whole-live-cycle action; it refuses during any hold (fail-closed) and its
    console has no window gate. Open: how a hold should count for a
    whole-cycle action;
  - R14-N1: in a split fleet the facilitator's Voyage 33-0 panel shows the
    awaiting or offered line while the server refuses with the split line.
    Text only; accepted in 679-A7 (5);
  - the WebKit role-brief size and Voyage mid-word breaks found in round 14 are
    fixed by Macaw round 2; the Endeavour re-read became #682.
- **#596:**
  - **N2, record holds with no in-app remedy** (corrupt records only): craft
    cargo `shuttleCargo.{craftId}.securityTeams`, the stored choice
    `boardingDefenceChoices.{shipId}`, and `boardingLockedDefence` /
    `heldFinalization.receipt`. Options: a facilitator craft-cargo control, or
    a settle-by-hand callable (a new authority surface);
  - **S4b, the craft holder's own notice**, especially for a holder away in
    the other part of a split fleet;
  - a dead committed-view branch. Receipt lines naming holders are done (S4a).
- **#617:**
  - timer floor: render-time airspace gates (1); withhold the figure when the
    deadline differs (4); a backward clock step shows more time; N4, the
    facilitator's Voyage 33-0 dock during an attack, is skipped and fails
    closed;
  - Macaw: the raw-id fallbacks (unreachable, listed); about 44 "GM" strings in
    facilitator-only views (recorded on #681 as 0.6.0 scope); the copy guard is
    not extended;
  - large text: the failed-jump panel buttons are 36 px (the 0.6.0 button
    touch-target sweep);
  - GM DRADIS: in short landscape at 200% the plot column scrolls, and WebKit
    cannot focus it by keyboard (the clock and compass are below the fold; for
    the typography review); the 20 s contacts timeout is a watch item;
  - #679 round 13 note, the Macaw panel's `overflow-wrap: anywhere`: cleared
    by Macaw round 1 (`f6de92f5e`; the dismantling panel now uses
    `break-word`, so only a token longer than a line breaks). On the release
    head the round 13 pause lines render whole at 320 px with 200% text in
    both engines (Release validation), and `test:render:dismantling-words`
    checks the panel.
- **#645:**
  - Wolf Cult: renames still need a re-send; an optional guard in the authority
    doc;
  - raw values: the review harness's "current group" (3); `UNKNOWN-VESSEL` (6);
    the composed and sparse runners pending (7); `roleTitle` could call
    `shipRoleName` (10);
  - split-fleet gate: hook-position injection is brittle.
- **#681:**
  - console copy: `hummingbird.ts:30` and `macaw.ts:22` differ in form; a
    redundant Short Range heading;
  - cards and briefs: the docking mutiny sentence at `index.ts:47955` differs;
    `normalizeCommandError` never shows server refusal text, so players see
    the generic line (check that each console disables these actions first);
    the WebKit contact-plot 176 px scroll (existing);
  - clue wording: private-source runs in untouched non-clue lines, triaged into
    slices A, B and C.
- **#530 tooling:** the PC09 composed runner could take the same Dione receipt
  guard.
- **#682:** none open after round 2.
- **Release validation** (each diagnosed under Release validation):
  - #679 round 4 closed notices, for the release typography review: Hummingbird
    and Condor break mid-word at 320 px with 200% text ("Coordinatio/n",
    "availabl/e", the "Recharg/e" label); several notices are 13.6–14 px at
    desktop and short landscape, and `.hummingbird-harvest` is a fixed 14 px;
    the fighter build and "Move N fighters" controls have no
    `aria-describedby` to their notice;
  - #681: the WebKit Warrior brief contact plot measured 191 px of sideways
    scroll at 320 px with 200% text on this head (176 px in slice C);
  - PC10.3 station loss T2.1 (#252): one intermittent miss in which the
    heartbeat's reselection did not reach the chooser; investigate the
    authority-checkpoint gate on `refreshPresence`'s reply with
    `PC10_3_DIAGNOSE=1`;
  - runner gaps (#530): the Capybara runner checks a destroyed ship only before
    each ship's maintenance, not between steps; the PC09 aftermath runner
    routes Macaw or Boa to the ship it already docks at; its run 1 met a stale view on the first
    `launchAegisFighterWing` just after the asynchronous
    `advanceWolfAttackLifecycle` reconcile (did not recur in run 3); the split Wolf attack and PC08 boarding runners do not retry a dice
    outcome that blocks them (a shuttle bay hazard, a population alert);
  - stale runners on `main` (#530): `prompt-592-render.mjs` waits for a heading
    removed in `75d7471ae`; the `prompt-620-render-*` runners seed the session
    waiver as a bare timestamp rather than the `termsVersion` record;
  - from the not-a-weakening review: one shared inert proof-bundle store stub,
    and the PC10 base fixture could call `startTurnPhase(1)`.
- **Release typography review** (`release-typography-review-0599.md`, for
  0.6.0; none blocks 0.5.99):
  - S1 (new): on the player DRADIS timer during a hold at 844x390, "required"
    in "Facilitator resume required" sits under the ZOOM button; at 320 px
    with 200% text both releases hide a word under it;
  - S2 (new): the Wing Commander craft cards split "Constructio/n" at 320 px
    with 200% text (28 px values in a 201 px column); the gate's fixture shows
    only awaiting values;
  - S3 (new text, existing pattern): the #679 closed notices split words on
    Hummingbird and Condor, as 0.5.98 already does elsewhere;
  - S4 (existing): the facilitator's failed-jump panel overflows its column
    (selects off-screen on desktop; 498 px sideways scroll in WebKit on a
    phone), though its selects now keep 44 px;
  - S5 (existing): `.hummingbird-harvest` is a fixed 14 px and ignores larger
    text;
  - N2 to N4: the 13.6–14 px notices inherit their panel's size, the missing
    `aria-describedby` is an existing pattern, and the WebKit Warrior plot
    scroll was already in 0.5.98.
- **Release:** the next release is 0.6.0 (the patch limit is 99).

**Owner decisions** (recorded, not built):
- 617-A1, the time-left clock source (provisional);
- 679-A1 (facilitator and emergency jumps keep their timing; a hold keeps the
  time left), F2-Q1 (built as recommended; revert `afb5ff082` and `21f2bfeee`
  if ruled otherwise), F2-Q2 (a hold stopping core and Nebula jumps), 679-Q3
  (Voyage 33-0 docking during an attack), the six 679-A7 (4) callables and
  679-A6 item 3;
- 596-A4 to A7 (provisional); 596-A8 (the Militia count is the ship's own teams
  plus committed craft teams; kept-back craft teams are out of the fight; the
  ship's own uncommitted teams still count, a narrowing); the round 3
  front-line reading (R3-N1): the front line is fixed at the commit, so teams
  the facilitator adds later are never at risk, which also changes how losses
  fall below the Militia cap. The decision includes whether a facilitator's
  mid-boarding raise puts the added teams at the front line;
- 645-WC-A1 (provisional) and the S4 ruling on split-fleet disclosure; whether
  the N5 separator gets a player note; raw values item 9 (should the server
  record a part's ships in the audit detail);
- #681: past changelog runs, the 34 private file-name citations in
  `docs/PC08_RANGE_ASSUMPTIONS.md`, snapshots, the S2 history run in
  `94178323e`, `1114ef281`, and slice C R2-N3 and R2-N6;
- from 0.5.98: #543 rotation, the PDF purge.

## Release validation

Local only, on Node 22.12.0, with emulator row 4 from `emulators:configure -- auto`
(Vite 5177). Heavy suites and natives ran one at a time under `nice -n 19`,
each started below a 1-minute load of 8 with the release's heavy-slot locks.
Every native run started at a load between 1.70 and 7.37. Raw logs are in the
session notes (`validation-logs/` and `validation-logs/s9/`).

**Heads.** The CI mirror steps ran on the commits named below, from
`d9b232168` to `23ee542dc`. The S9 native record ran on `23ee542dc` until
22:19Z, then on `6239d6f62`. `6239d6f62` changes only the P637 v29 paragraph in
`docs/RENDER_PERFORMANCE_BASELINES.md`. Every run from `6239d6f62` onward
started with this record untracked in the tree. No `src/` or `functions/`
change followed `23ee542dc`, so P637 was not re-measured.

**CI mirror (`verify` steps).** Steps 3–17 ran on `d9b232168`, steps 18–28 on
`f16541237`, and steps 29–34 on `936bc54ce`. Steps 35–42 ran on `23ee542dc`.
Three steps failed, and each was diagnosed and repaired before its rerun on
`23ee542dc`:
- proof preflight, 159 of 160: the jump-concurrency seed (`f16541237`);
- Red Alert, 0 of 1, and the PC10 base browser proofs, 11 of 12: the proof
  bundles' store stub and the fixture clock (`a42483ffc`, `936bc54ce`);
- P637 against v28 (below), recalibrated to v29 in `23ee542dc`.

All three repairs are under Test history. The reruns also covered the
fingerprint, unit and `git diff --check`. Every step then passed:
- **contract suites:**
  - typography release gate 14/14;
  - proof preflight 160/160;
  - PC10 base proofs 22/22;
  - branch cleanup 39/39;
  - deploy batching 32/32;
  - CI handoff 85/85;
  - automerge 108/108;
  - tooling 84/84;
- **tracker and policy checks:**
  - `roadmap:check`: 751 prompt views current;
  - prompt tracker 68/68;
  - `coordination:docs`: 738 of 751, 5 partial, 8 missing, as on `main`;
  - the threat model: 8 threats mapped to 12 controls;
  - `ci:fingerprint`: `c86fa633…`, matching;
  - copy consistency;
- **lint:** 0 errors and 24 existing warnings. `lint:scripts` passes.
- **unit and server suites:**
  - unit: 468 files, 5,407/5,407 (on `f16541237` and again on `23ee542dc`);
  - Functions: 323 files, 7,461/7,461;
  - rules: 10 files, 247/247;
- **builds:** the casting build, verify-deployment and font consistency 69/69;
- **browser gates:**
  - Red Alert 1/1;
  - the PC10 base browser proofs 12/12;
  - the typography browser gate: 56 PC01 cases, 7 surfaces, 8 Voyage renders,
    4 viewports;
  - cycle briefing: 6 renders, 2 held 200% scroll checks and 6 GM reach checks;
  - site access 10/10;
- **console large text:** 248/248, with "WebKit: 93 ran, 0 skipped" and no
  `large-text-panels-vite-*` folder leaked.
  - The brief's 253 is these 248 plus the five vite-cache tests the npm script
    adds. CI runs this file alone, and the vite-cache tests pass in the tooling
    step.
  - This is the full console gate on a head that carries #617 round 7 and GM
    DRADIS round 2 together.
  - The GM Fleet DRADIS check passed on the first run. The 20 s contacts flake
    did not recur.
- **console notices and ticker:** console notices 1/1. The ticker browser gate
  passed both lifecycle proofs, normal and reduced (760 s).
- **closing steps:**
  - bundle size;
  - the Functions build and artifact check;
  - PC10.1 emulator 1/1, 1/1 and 3/3;
  - `git diff --check`;
  - the PC11 live base contract 20/20.

Beyond `verify`, on `23ee542dc`:
- `test:render:dismantling-words` and `test:render:phone-scenes`, each
  "Chromium: 9 ran // WebKit: 9 ran // 0 problems";
- the PC08 scene check 2/2, including review N1's docked tags above 512 px.

**P637.** Built with `VITE_CASTING_ENABLED=1`.
- **Against v28** (`936bc54ce`): it failed.
  - Landing raw was 1,854,982 bytes against a 1,850,458 ceiling.
  - Landing gzip was 506,025 bytes against 503,484.
  - There were 37 chunks, two of them new (`phaseWindow`, `useServerClock`),
    and the largest was 345,481 bytes.
- **The v29 rule:** `23ee542dc` sets each ceiling to local + 473 + 1,500, giving
  gzip 507,998 and raw 1,856,482. `6239d6f62` corrects the growth wording.
  - Growth from the final 0.5.98 `main` (`76b3c7a25`: 502,933 gzip and
    1,848,464 raw) is 3,092 gzip and 6,518 raw bytes.
  - The raw margin of 1,500 is 500 bytes looser than versions 18–20.
- **Rerun on v29** (`23ee542dc`): it passed. The p95 figures were:
  - landing 124.73 ms and route 134.71 ms;
  - DRADIS 33.4 ms (2,174 label reads);
  - attack 34.9 ms and mission hand 34 ms;
  - mobile frame 16.8 ms, with 0 long frames.

**Rendered checks** (`renders/`, on `f16541237`, real app shell):
- **#679:**
  - round 13: 21 per engine, all passed;
  - round 14: 15 per engine, all passed;
  - the round 4 closed notices: 13 of 15 per engine (below);
- **#681:**
  - the console copy 80/80;
  - the cards and briefs: 47 of 48. The one failure is the known WebKit Warrior
    brief at 320 px with 200% text: a 191 px sideways scroll in the contact
    plot, the same as without the release.
- **#682:** the reload 12/12 per engine;
- **#617:** the timer-floor gates 19/19 per engine;
- **#645:** the Capybara labels 6/6 per engine.

**#679 round 4 closed notices, the two failures.**
- **Mid-word breaks.** Hummingbird and Condor at 320 px with 200% text split
  words mid-word: "Coordinatio/n", "Coordina/tion", "availabl/e" and the
  "Recharg/e" label.
- **Small text.** At desktop and short landscape several notices draw under
  16 px:
  - scout 13.76 px;
  - harvest, labour and jump 14 px;
  - small craft 13.6 px;
  - fighter build and wing exchange 14 px.

  `.hummingbird-harvest` is a fixed 14 px.
- **No description link.** The fighter build and "Move N fighters" controls have
  no `aria-describedby` to their notice.

These are findings for the release typography review, not repaired here.

**S9 native record.** Runs are unseeded.
- **What ran.** `proofs:affected` names 84 entries, 63 writes it cannot trace,
  46 files it cannot analyse and 114 client files. Every listed runner ran
  except the seven waived below. Added by hand:
  - the HTTP and browser runners it does not list;
  - the brief's always-run set and its quiet list (#679's 10-minute-seed
    runners);
  - the #645 and #596 render checks;
  - the 16 layout and render scripts this release changed.
- **The quiet list ran first,** on a machine at a load of 1.7 to 3.3.

| Runner | Result | Time | Notes |
|---|---|---|---|
| PC09 composed attack, PC08 composed attack, PC07 split, PC09 authenticated recovery, PC10.3 reconnect and stale actions | pass | 261 s, 169 s, 41 s, 181 s, 83 s, 35 s | quiet list; #679's 10-minute seeds held |
| PC08 DRADIS shuttle airspace (HTTP) | pass | 464 s | `afterEntryMs` 989 (≥ 250), the F2 fields present, 7 pings, 6 during the morph |
| **Split Wolf attack** | **failed (dice); passed on rerun** | 35 s; 114 s | below |
| PC07 unavailable EO and Press, PC07 clock, PC09 positive | pass | 120 s, 23 s, 228 s | — |
| **PC08 boarding carryover** | **failed (dice); passed on rerun** | 61 s; 66 s | below |
| **PC11 launch** | **refused (tree not clean); passed on rerun** | 0 s; 93 s | below |
| **PC09 aftermath branches (HTTP)** | **failed twice, differently; passed on run 3** | 322 s; 133 s; 318 s | below |
| Wolf Agent Detector (HTTP), PC06 scout taxi, #666 release on clear | pass | 33 s, 16 s, 101 s | — |
| Command receipt (the three `functions/src/*.emulator.test.ts` files) | pass | 54 s | 3 files, 109 tests |
| GM P.D.F. news relays; #681 GM Wolf clue render | pass | 60 s; 98 s | — |
| #596 boarding lapse, docked craft panel, GM range section and range wait renders | pass | 158 s, 81 s, 88 s, 551 s | — |
| #645 Wolf Cult agent card and GM Wolf Cult form renders, Chromium and WebKit | pass | 14–40 s each | four viewports, default and 200% text |
| Base game (`test-pc10-7-base-game`) | pass | 3088 s | session `DCG7o1burh3n8C1aEGCn`; the facilitator closed it after the debrief |
| **Capybara, default** | **failed (dice, runner gap); passed on rerun** | 720 s; 2034 s | below |
| Capybara, STAYS | pass | 2018 s | debrief reached, closed history read |
| PC07 member history (HTTP) | pass | 23 s | stale on `main` in 0.5.98; passes here |
| **PC10.3 station loss** | **failed once (subtest 2); passed on rerun** | 122 s; 108 s | below |
| 50 other `proofs:affected` and HTTP runners | pass | 9–706 s | the list below |
| 12 layout and browser scripts this release changed (the shared free-port start, `26176909f`, and lint edits), plus PC10 election GM navigation 4/4 | pass | 3–108 s | the list below |
| **#592 render; #620 Macaw and Maliades renders** | **fail: stale runners on `main`; waived** | 14 s, 33 s, 33 s | below |

The 50 other runners:
- the P station producer auth proof;
- #617 live large text;
- 623 contention;
- GM facilitator responsibility;
- PC05 jump concurrency;
- PC06: demo, fleet groups, jump system, maintenance refuel, Starlight refuel,
  voyage host sync, voyage maintenance, Gorgoneion support and mission
  transaction;
- PC07: airspace, full attack, navigation, normal UI and maintenance matrix;
- PC08: tour session recovery and union shuttle proof;
- PC09: crisis election, deduction prelude, DRADIS recovery, executive
  workspace, threats and Voyage hooks;
- PC10.1: explorer discovery and scientist proof;
- PC10.2: attack scrap, Boa reclamation and wing mission;
- PC10.3: all-player disconnect, attack reconnect, mission privacy, mission
  reconnect, private audiences, projection reconnect and role reassignment;
- PC10.5: attack unheld craft and station (706 s);
- PC10.6: nebula and Ring v1;
- PC10.7: base sparse (696 s), Battle Sheet Admiral and craft;
- PC10.8: Capybara isolation and sparse;
- the ticker live short landscape check;
- the companion Firestore boundary.

The layout scripts:
- PC06: scene, jump keyboard, scout taxi and security locations;
- PC07: attack choice, briefing, briefing recovery (108 s), intervention and
  scene;
- PC09 scene;
- GM ship access;
- motion safety.

**Failed runs and their diagnoses.** No failure points to a defect introduced by
this release. Each was diagnosed before any rerun. No runner was changed in
this validation.
- **Split Wolf attack, run 1:** a dice outcome.
  - A Cycle 2 maintenance hazard damaged Quellon's shuttle bay, and the runner
    then met "Damaged shuttle bay cannot refuel".
  - `maintenance.ts` is unchanged here.
  - Run 2 passed.
- **PC08 boarding carryover, run 1:** a dice outcome, after all 12 of its checks
  had passed.
  - Fleet damage took AEGIS survivors from 2,500 to 0, which raised a population
    alert. Cycle 3 maintenance was then refused with "A facilitator must
    acknowledge the ship alert first."
  - Only the wording of that refusal changed here (#681, `59fe739e9`).
  - Run 2 passed.
- **PC11 launch, run 1:** refused at start because the tree held this record's
  uncommitted documentation edits. `6239d6f62` committed them and the
  milestone draft was set aside. Run 2 passed on a clean tree.
- **PC09 aftermath branches, run 1** (322 s): attempts 1 and 2 were dice
  precondition misses (fighter build, 0 of 2), which the runner retries itself.
  - Attempt 3 failed on the first `launchAegisFighterWing`, with a stale view.
  - That read began just after the asynchronous `advanceWolfAttackLifecycle`
    reconcile, so it was likely a race with it.
- **PC09 aftermath branches, run 2** (133 s): attempt 1 was a dice precondition
  miss. Attempt 2 failed with `requestShuttleDeparture` "Choose a different
  ship in the holder's current fleet group."
  - In one fleet group that refusal means the destination is the shuttle's
    current dock.
  - Macaw and Boa start docked at Capybara. The runner routes them to the
    damaged host without checking whether they are already there, so a
    Capybara with 3 or more damage routes a shuttle to itself. The server's
    refusal is correct.
  - `shuttleDeparture.ts`, `shuttlecraft.ts` and the runner are unchanged here.
    This is a dice-dependent runner gap; a follow-up is filed.
  - **Run 3 passed** on `6239d6f62` (attempt 1 a dice miss, attempt 2 complete).
    - It completed all eight branches, fighter build included.
    - Run 1's stale view on `launchAegisFighterWing` did not recur.
  - **Verdict: not a 0.5.99 regression on present evidence.** #645 touched the
    reconcile path. Run 1's race is listed under Follow-ups, since one passing
    run does not rule it out.
- **Capybara default, run 1** (720 s): a dice outcome, and a runner gap.
  - Attack 1 dealt Icebreaker 8 damage. A Cycle 2 maintenance damage draw then
    destroyed it after 5 committed steps.
  - The server correctly refused the next step: "Flee the destroyed ship before
    taking another ship action."
  - The runner checks whether a ship is out only before each ship's
    maintenance, not between steps. This is a follow-up.
  - Run 2 passed on `6239d6f62`.
- **PC10.3 station loss, run 1:** subtests 1 and 3 passed. Subtest 2 (T2.1 #252,
  the presence heartbeat answers before the resume) failed: the Wing Commander
  never reached the station chooser in 20 s.
  - **The server answered correctly.**
    - The held-first `refreshPresence` answered 200 and cleared the lost seat
      (`seatId` and `activeConsoleRoleId` null, the seat held by the rival).
    - `resumeSession` then answered 200 with no `stationSelectionRequired`,
      since there was nothing left to clear.
    - The replayed `releaseSeat` was refused 403, as the test expects.
  - **The client stayed** on the Wing Commander console route, read-only, with
    the header "Connected // Awaiting CIC authentication".
  - **What did not fire.** Neither the heartbeat reply's reselection nor the
    listener's fallback moved it:
    - `requireStationReselection` is gated on the authority checkpoint taken
      before the call;
    - `reconcileStationRelease` is gated on a live connection and server
      freshness.
  - **Unchanged here:** `refreshPresence`, `resumeSession` and
    `reconcileReturningSeat` (one copy change only), the store, the listener,
    the presence parts of `sessionService.ts`, and the runner. It passed in
    0.5.96 to 0.5.98.
  - Run 2 passed on `6239d6f62`, with the store log on, under the same ordering: the heartbeat answered first (the resume held 4.3 s, as in run 1), the resume reply carried no `stationSelectionRequired`, and the heartbeat reply alone took the Wing Commander to the chooser.
  - **Verdict: intermittent, not a 0.5.99 regression.** The likely cause is a pre-existing client race in which the heartbeat's reselection is dropped when its authority checkpoint goes stale in flight. Run 1 has no store log, so the cause is not proven. Run 1's evidence is kept with the session notes; flagged under Follow-ups.
- **#592 render; #620 Macaw and Maliades renders:** stale on `main`.
  - **#592.** It waits for a "Connect this device" heading, which left `src/` in
    `75d7471ae` (2026-09-28).
  - **#620.** Each runner seeds the session waiver as a bare timestamp. Since
    `a6f477a84` (2026-10-07), `sessionWaiver.ts` reads only a JSON record with
    `termsVersion`. The waiver gate therefore intercepts every click.
  - **Release changes.** This release changes these scripts only by lint edits
    (`d2facdb14`, `a9ab66d46`). The waiver and shell code are unchanged.
  - **Not rerun or repaired.** A runner repair would need its own
    not-a-weakening review. Repinning them is a follow-up.
  - **Coverage this release.** The Macaw and Maliades consoles are covered by
    the #679 round 13 and 14 rendered checks and the typography review's
    Macaw list.

**Waived, with reasons:**
- **`proofs:affected` entries not run:**
  - The three `functions/src/*.emulator.test.ts` files: run by the command
    receipt runner, 109/109.
  - PC10.1 candidate discovery, fieldwork reload reconnect and the scientist
    fieldwork proof: `test:pc10-1:emulator`, step 35.
  - `scripts/proofs-affected.mjs`: the tool itself, covered by the tooling
    contracts.
- **The 63 untraced writes:** each is reached by a runner or suite that passed.
  - The `commandReceipt.ts` envelope, its replay audit and the receipt test
    cases: the command receipt runner, 109/109.
  - The session-level writes:
    - `advanceTurn` and its settlement and session writes;
    - `reconcilePresenceTimer` and `ensureFleetTickerBaseline`;
    - airspace closure parking;
    - `commitTerminal` in the debrief.

    These are reached by the base game and Capybara STAYS runs, which play
    every cycle, open and close airspace and reach the debrief.
  - The Wolf attack writes:
    - the `advanceWolfAttackLifecycle` and
      `refreshWolfAttackDecisionSummaryOnPlayerChange` triggers;
    - `reconcileWolfAttackBoardingSteps` and `resolveLockedWolfRangeStep`;
    - `persistWolfEscortState`;
    - the `declareWolfAttack` carryover;
    - `commitPdfFighterAceCombat`;
    - `writeWolfArrivalPressureForMovement`.

    The triggers run in the emulator on every attack. These writes are reached
    by:
    - the PC07 full attack, PC08 and PC09 composed attack, split Wolf attack
      and PC08 boarding carryover runners;
    - the base game run.
  - **The #645 `cultCardMove` writes** (in `assignReplacementRole`,
    `resolveShipMutiny`, boarding and Fighter Ace combat): the Functions suite,
    7,461/7,461, which holds the lane's tests, and the role reassignment
    runner.
  - **The other `resolveShipMutiny` writes:** no native runner drives a mutiny.
    They are waived as in 0.5.98 (R2-N5), on the Functions suite.
  - **The presence writes** (`refreshPresence`, `disconnectFromSession`,
    `expireStalePlayers`): the PC10.3 reconnect, all-player disconnect,
    projection reconnect and station loss runs. Subtests 1 and 3 of station
    loss passed in run 1.
  - **The rest** (away missions, Boa reclamation, candidate paths, discovery
    projection, permissioned dismantling, Voyage 33-0 movement, the Ancient
    Station, `popShipConfetti`, the group notes and command writes,
    `dealPrivateInitialCards`, `startGame`, `assignRole`, the Press Wolf role
    and recovery, legacy missions, and ship escape): reached by the base game
    and Capybara runs, PC06 mission transaction, PC10.2 Boa reclamation, the
    PC10.1 runners, PC06 voyage host sync and maintenance, scout taxi, PC11
    launch and #666 release on clear.
- **The 46 unanalysed files:**
  - Configuration, the lockfile and the workflow: the CI mirror.
  - The test and tooling scripts: their contract suites and `lint:scripts`.
  - The libraries the base game and Capybara runners import (the composed
    post-combat, specialist gameplay, two-browser gameplay, member resume and
    demo helpers): those runs. They change only by lint edits.
  - The layout scripts: run above.
  - `console-large-text.browser.test.mjs` and its harness: the large-text
    gate, 248/248.
- **The 114 client files:** judged by hand against the browser runners above,
  the CI mirror's browser gates and the rendered checks. No browser-member
  runner failed on a client change.

**Private-source check.** The seven-word check
(`dow-notes/release-0597/private-source-ngram-check.py`) ran over
`origin/main..HEAD`, the commit messages, this record and the milestone file.
- **Results.**
  - Commit messages and this record: 0 runs.
  - The release diff: 2 runs, both in `docs/PC08_RANGE_ASSUMPTIONS.md` lines
    21 and 37. They are private library file names cited as sources, not
    library text, and are already an owner decision (#681, Follow-ups).
  - The milestone file: 2 runs, at lines 176–179. These are older lines that
    list reference file names, not part of this entry.
- **Library text.** None was added.

**Final checks on the record commit.** This record and the milestone entry change only documentation. Run on that
tree, the following passed:
- `git diff --check`;
- `ci:fingerprint`: `c86fa633…`, matching;
- copy consistency and the player copy contract;
- `coordination:docs`: 738 of 751;
- `src/repositoryGuidance.test.ts`, 44/44.

No `src/` change, so no web build or P637 re-measure.

## Proof gaps

- **Local only.** Exact-commit GitHub CI, the deployment and live-site gameplay
  are not verified here.
- **#679 rendered checks:** the round 4 closed notices and the "Retry same
  order" label, and the round 13 component-only consoles (the Macaw apply
  notes and consent retry, the detector, small-craft jump, mission support,
  aftermath and trade consoles, the stale cargo and recharge retries).
  Release validation rendered them in the real shell in both engines: round 13
  21 per engine and round 14 15 per engine, all passing, and the "Retry same
  order" label whole at 320 px with 200% text. The round 4 closed notices
  passed 13 of 15 per engine; the two failures and the small notice text are
  open for the typography review (Follow-ups).
- **#679 native:** no runner drives the pause checks during an open pursuit
  emergency window.
- **#617 timer floor rendered checks:** the closed-window gates rendered
  19/19 per engine. The frozen hold line, the DRADIS and AEGIS timers, the
  airspace status line and the jump-drive lockout were not rendered separately;
  their logic is covered by the unit suite.
- **#645 Wolf Cult heavy runs:** closed by release validation (Functions, unit,
  rules, both renders in both engines, the role reassignment and Wolf attack
  runners). No native runner drives a mutiny, so the `resolveShipMutiny` card
  move rests on the Functions suite.
- **The full console gate:** closed. It ran 248/248 ("WebKit: 93 ran") on
  `936bc54ce`, which carries #617 round 7 and GM DRADIS round 2 together.
- **Waived runners:** `prompt-592-render.mjs` and the `prompt-620-render-*`
  Macaw and Maliades runners are stale on `main` and were not repaired here
  (Release validation, Follow-ups). No runner was left failing on a release
  change.
- **PC10.3 station loss T2.1:** one intermittent miss, which passed on rerun.
  The suspected client race is unproven (Follow-ups).
