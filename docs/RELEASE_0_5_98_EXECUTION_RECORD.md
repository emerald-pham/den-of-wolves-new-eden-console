# Release 0.5.98 execution record

Integration branch `integration/release-0598-20261205` at `b02fc6fe9`, which
includes `main` at the live 0.5.97 release (`26094bebe`, merged in
`eb2ffc0f0`). The release branch `release/0.5.98-fixes` is cut from
`b02fc6fe9` and adds the version, the changelog entry, the 0.5.97 record's
typography verdict and this record; see [Release metadata](#release-metadata).
GitHub issues remain the authority for each ticket's definition and state; this
record holds the evidence that does not fit an issue comment.

Deployment verified: 0.5.97, Deploy run 47579279100 (rules, Functions and Hosting), live build-version 0.5.97 at 2026-12-05T23:27Z.

That deployment ran rules, then 178 Functions, then Hosting. The rollback floor
for this release is 0.5.97, the merge on `main` `26094bebe`.

The lane handbacks, the independent risk review files and the native run logs
are session working files outside the repository; their findings and repairs
are summarised here. Evidence is local (callable and domain tests with
Firestore doubles, the rules emulator, Auth, Functions and Firestore emulator
runs, unit and UI tests and headless rendered checks) unless stated otherwise.
Exact-commit CI, deployment and live-site gameplay are not part of this record.

## What players get

- **Printed names (#645, raw values and raw fleet-group ids).** Away missions,
  mission cards and facilitator records name people by their name or role,
  ships by their printed names and missions by their system, and fleet
  messages speak of "your part of the fleet" or "the whole fleet". A member
  reads only their own part's ships (`fleetGroupReaderName`); another part
  reads "Another part of the fleet". The facilitator reads each fleet group by
  its ships ("Part with AEGIS and Dione", "Whole fleet") on the starmap, in
  mission and Wolf-threat controls, at the pursuit emergency and in the
  debrief. Client only.
- **The Wolf Cult card names the other agent (#645).** The server writes the
  agent's display name and role on the Cult holder's own card at delivery
  (`agentDisplayName`, `agentRoleId`); an older card reads "ask a facilitator
  to send your Wolf intel again" until a re-send. A mutiny that moves the
  agent's role (`resolveShipMutiny`, both paths) updates the card's role. The
  facilitator's form shows "Delivered Wolf intel" and prefills from it,
  keeping a field the facilitator changed. Scout taxi notes name the ship they
  came from ("Scout taxi from Quellon"). Functions and web; 645-WC-A1 is
  provisional.
- **Wolf attack deadline time left (#617).** Every Wolf attack deadline also
  shows how long is left ("9 min left", "under a minute left", then "deadline
  reached, awaiting the server"), for members and the facilitator, and names
  the hold while the clock is held. Client display only; the time source is
  assumption 617-A1, provisional pending the owner.
- **Large text (#617, follow-ups).** The 13 large-text items and the 0.5.97
  typography review's Q1–Q3 and N1: the replacement station, the GM fleet
  groups and starmap, ship sections and the AEGIS stores keep whole words at
  320 px with 200% text; the rank badge, role cards, console headers and
  `/brief` stay on screen; Back controls show whole in short landscape; the
  Fighter Wing away text reads at 0.78rem; WebKit's keyboard can scroll the
  ration table. CSS, one presentational hook option and tests.
- **The relay record keeps its part (#672).** The P.D.F. news relay record
  stores the sending part's ships at send time (`partShipIds`, `wholeFleet`),
  so a later regroup no longer renames it. Older records keep the current
  naming. Facilitator only; no rules change.
- **Not player-facing:**
  - #666, the briefing clear reads the connected members only for a clear
    that will commit (Functions only, no visible change);
  - #530/#657 runner reliability: bounded fresh-session retries for dice
    preconditions, runner repairs, the `BoardingSecurityTeamWorkspace` test
    wait, `proofs:affected` lists the HTTP runners, and CI fingerprint
    `a3eb96cb`;
  - #617/#645/#530 tooling hygiene: the render view filter, the `lint:scripts`
    item, `aesthetic.test.ts` reads every 42rem block, and `fire_emu_*.sock`
    status and guarded cleanup.

## Release metadata

| Commit | What |
|---|---|
| `cf5e4b03d` | `package.json` and root lockfile 0.5.97 → 0.5.98 |
| `e5b958087` | `src/changelog.ts`: the 0.5.98 entry (7 lines and the progress line, built from the lanes' latest proposed lines as the brief selects them); the 0.5.97 entry is frozen under its version. Copy consistency passed; the version, progress, header and changelog display tests passed 71/71 |
| `509cecfab` | docs only: the 0.5.97 record and milestone entry give the release typography review's final verdict, APPROVED on `36261f98a` |
| this commit | this record, and `docs/PRODUCT_MILESTONES.md` "Release 0.5.98 candidate — 2026-12-05" |

The version bump leaves the CI fingerprint unchanged (`npm run ci:fingerprint`:
`a3eb96cb…`, recorded by the runner reliability lane in `961ad3c4b`). No test
pins the current build or the newest changelog line, so no test changed.
Progress: 738 done, 5 partial, 0 active, 8 missing, 0 blocked of 751
(98.27%), from `docs/implementation-prompts.json`, unchanged since 0.5.95.

The changelog combines the #645 raw fleet-group ids and raw values rounds 1–3
into one player line (printed names and fleet wording) and one facilitator line
(fleet groups by their ships). The #617 large-text line is the lane's Revision
2 line; the deadline line is the lane's line (the no-break space does not
change it); the #672 line is the lane's line. The #645 Wolf Cult has the lane's
latest player line and one facilitator line built from its Round 3 release note
(re-send once; the form shows the intel last delivered; check it against
"Delivered Wolf intel"; a mutiny updates the card). No line for tooling
hygiene, the #666 held reads or runner reliability.

## Lanes and last approved heads

| Integration merge | Lane head | Ticket and lane | Last approved head |
|---|---|---|---|
| `c5c94a88c` | `d376b8237` | #617/#645/#530 tooling hygiene | coordinator-checked (tooling); the `aesthetic.test.ts` change was coordinator-checked as not a weakening |
| `ca47e49a7` | `b0e45ab13` | #666 briefing clear held reads | `cd97c77cc` (APPROVED); `b0e45ab13` test only (S1) |
| `eb2ffc0f0` | `26094bebe` | main (0.5.97) merged in | — |
| `4871df0aa` | `a8a137097` | #672 relay record stores the part's ships | `80c5581a8` (APPROVED WITH NOTES); `13de78940`, `546c9a000`, `02edce9ee`, `6c475bf3a` test only (S1, S2, N1, N2), coordinator-checked; `a8a137097` a merge |
| `623e313e6` | `5764439cc` | #645 raw fleet-group ids | coordinator (display); member secrecy through `fleetGroupReaderName`, with a unit test and a mutation proof |
| `6cd92cf3e` | `9e62d47b1` | #617 large-text follow-ups (13 items, the 0.5.97 typography Q1–Q3 and F6) | coordinator (CSS, presentational) |
| `79d0449cb` | `010a1cb4e` | #617 Wolf attack deadline time left | coordinator (client display); 617-A1 provisional |
| `2a17b43ce` | `b370455f6` | #645 raw values (F2, F3), rounds 1–2 | coordinator pin check |
| `5b1c6010f` | `7d72686c6` | #645 raw values, round 3 | coordinator pin check |
| `c4e17df40` | `7950d59f2` | #530/#657 runner reliability, rounds 1–3 | `7950d59f2` (NOT A WEAKENING, re-check 2) |
| `856596930` | `aa2fd1fbe` | #530 runner reliability, round 4 | coordinator not-a-weakening check (additions only) |
| `b02fc6fe9` | `8efe1754a` | #645 Wolf Cult card names the other agent; mutiny keeps its role; the facilitator form; the scout taxi note | `e03b54318` (re-check APPROVED WITH NOTES); round 3 (`2fe35cf90`…`8efe1754a`: client form, tests, docs; `functions/src/index.ts` and rules unchanged) coordinator-checked |

Post-approval commits on reviewed lanes:

- **#666 held reads.** `b0e45ab13` extends the lane's own P3 test with the
  review's S1 step (a second member's clear of a cleared hold reads no member);
  test only. M5 fails only that test (all 11 clearer kinds) and survived all
  132 lane tests before it.
- **#672.** `13de78940` (S1, a replay after a regroup), `546c9a000` (S2, five
  malformed records dropped, an empty list kept), `02edce9ee` (N1, the rules
  loops use the seated `captain`), `6c475bf3a` (N2, the runner's message). The
  lane ran the reviewer's mutant harness: S6b, C3, C4, C5 and C6 each killed
  only by the new tests.
- **#530 runner reliability, round 4.** `de855c7bf` (the Wing Commander UI
  build waits for the browser's AEGIS revision and records each reply),
  `095d9be54` (the reply record keeps outcome fields only), `7c934fcb1` (Note
  A: the drift assertion runs on every attempt that builds fighters). Runner
  only, additions only.
- **#645 Wolf Cult, round 3.** R2-S1 (red `2fe35cf90`, fix `01af70ac3`; the
  form follows a newer delivery and keeps a field the facilitator changed),
  R2-N1 (the code-word clear after an applied send is dropped), R2-N2
  (`ce70f30a6`, the card-level guards; mutants M1 and M2 killed), R2-N3 docs
  (`e376a4c7b`), R2-N4 (red `394ef9038`, fix `b76070264`, "Other Wolf agent,
  as named now"). `functions/src/index.ts` and the rules are as reviewed at
  `e03b54318`.

The integration merge resolutions:
- `5764439cc` (#645 raw fleet ids with #672): `src/lib/fleetPartName.ts` keeps
  #645's `fleetGroupPart`, `fleetGroupPartPhrase` and `fleetGroupReaderName`
  and #672's `fleetPartNameFromShips`, sharing one `inCatalogOrder` helper;
  both sides append to the large-text harness and both are kept.
- `db382cc1e` (the Wolf Cult lane with raw values round 3): both test blocks in
  `src/lib/personName.test.ts`; the replacement-role pin moved in `5d29bde7b`
  (below).
- The CI fingerprint: `961ad3c4b` records `a3eb96cb…` after `cdb78729c` adds
  three preflight test files to `test:proof-preflight`; no later merge changed
  a fingerprinted policy file (re-check 2 table).

## Independent risk reviews

| Review | Head | Verdict | Outcome |
|---|---|---|---|
| #666 briefing clear held reads (`risk-review-666-briefing-clear-held-reads.md`) | `cd97c77cc` | **APPROVED**; S1, S2, N1–N6 | S1 pinned in `b0e45ab13` (test only, M5 killed). S2 is the runner list carried below. N1 (the step's clock now comes before the members read, milliseconds) and N6 (the new lock order; contention can only fall) need no change. The lane's heavy runs after `HEAVY-OK` passed on `b0e45ab13`: `test:functions` 7,092/7,092, the #666 release-on-clear runner (Chromium 65 ms, WebKit 63 ms), `test-pc07-clock-http` (nine checks) |
| #672 relay record part ships (`risk-review-672-relay-record-part-ships.md`) | `80c5581a8` | **APPROVED WITH NOTES**; S1–S3, N1–N5 | S1 `13de78940`, S2 `546c9a000`, N1 `02edce9ee`, N2 `6c475bf3a`, test only and coordinator-checked. S3 is the proofs table carried below. N3 (a malformed pair hides the whole relay) and N4, N5 need no change |
| #530/#657 runner reliability (`review-0598-runner-reliability.md`) | `ca3492ae2`, `2485ceb49`, `7950d59f2` | NOT A WEAKENING WITH NOTES, twice; re-check 2 **NOT A WEAKENING on `7950d59f2`** | Round-1 F1–F3, F5, F6 and round-2 R1, R2, R4 resolved (mutations killed; R3 and the Bravo option declined, which the reviewer accepts). Round 4 (`7950d59f2..aa2fd1fbe`) is runner-only additions, coordinator-checked. The reviewer confirmed the fingerprint change `37f18f94…` → `a3eb96cb…` |
| #645 Wolf Cult agent name (`risk-review-645-wolf-cult-agent-name.md`) | `a1ec4b986`, `e03b54318` | **APPROVED WITH NOTES on `a1ec4b986`**; R1, S1–S4, N1–N8. Re-check **APPROVED WITH NOTES on `e03b54318`**; R2-S1, R2-N1–R2-N5 | R1: the merge and pin `5d29bde7b`. S1: mutiny moves the card's role (red `2755b5921`, fix `c44f8777f`). S2: long names (red `171e264ee`, fix `ff88ee914`, comment `bfa9f3858`). S3 and N6: the facilitator form (red `c2d0344d3`, fix `e54b58979`). S4: the scout taxi runner passed on `75cbc6852`. Round 3 repairs R2-S1, R2-N1, R2-N2, R2-N3, R2-N4 (above). R2-N5: the `resolveShipMutiny` runners are waived (below). Round 3 is coordinator-checked |
| Release security review (`origin/main..` release head) | — | pending | — |
| Release typography review (built candidate against live 0.5.97) | — | pending | — |

The #645 raw fleet-group ids and raw values lanes change display copy and
reads of data the reader already holds, so the coordinator checked them; the
member secrecy case (`fleetGroupReaderName`) has a unit test with a mutation
proof (`a73b10eed`). The #617 lanes change CSS, display and render checks only.
The tooling hygiene lane changes tooling, tests and docs. The release security
review covers every delta after each lane's last approved head and the
integration merge resolutions, including `fleetPartName.ts` in `5764439cc` and
the CI fingerprint change. The coordinator turns on auto-merge only after both
release reviews sign off on the exact head.

## Deploy window and rollback

1. **Prefer deploying between games.**
2. **Rollback floor.** 0.5.97, `main` `26094bebe` (Deploy run 47579279100:
   rules, 178 Functions, then Hosting). No rules file changes in this release,
   so a rollback is a revert of the release merge on `main`; Deploy then
   selects Functions and Hosting. The 0.5.97 rules floor (never below
   `e63058425` while an attack view may hold `lapseResults`) is unchanged.
3. **#672 relay record.** No rules change. Functions and Hosting are safe in
   either order: a 0.5.97 client ignores the two new fields, and a new client
   names a record without them by its group's ships now, as today. No
   migration or backfill (the historical ships were never stored). Rolling back
   Hosting shows today's naming for every record; rolling back Functions stops
   new records storing ships, and records written meanwhile keep their fields.
4. **#666 held reads.** Functions only, the `clearTurnAdvanceInterstitial`
   callable; any order. Rolling back to 0.5.97 brings back the members read for
   an admitted member who is then refused; outcomes and writes are identical.
5. **#645 Wolf Cult.** Functions (`deliverWolfCultIntelligence`,
   `sendScoutTaxiCourier`, `resolveShipMutiny`) plus web; either order is safe,
   and CI deploys Functions before Hosting. Older cards read "ask a facilitator
   to send your Wolf intel again" until a re-send; tell facilitators to re-send
   the Wolf Cult intel once after the update, and again after the agent is
   renamed, re-roled or killed and re-roled. Rolling back Functions stops new
   cards getting names (cards already named keep them, readable only by the
   holder); rolling back the web shows the uid on the card again. Older scout
   notes keep their lower-case ship id. No migration. The `resolveShipMutiny`
   runners are waived (review R2-N5, below).
6. **#645 raw values and raw fleet-group ids.** Client only. Rollback is
   reverting the lane merges.
7. **#617 deadline time left.** Client display only. Assumption 617-A1 (the
   time-left clock: the device clock, floored by the latest server instant) is
   provisional pending the owner. Rollback is reverting the lane merge.
8. **#617 large text, tooling hygiene and runner reliability.** CSS, tests and
   tooling; nothing to deploy beyond Hosting for the CSS.

## Tests added, changed, skipped or deleted, and why

Every functional change has a failing test committed before its code, with the
failure observed, except where stated below; the handbacks list each red
result. No unit, Functions, rules or browser test was skipped or deleted.

**Not test-first (recorded, not rewritten):**

- **Base-versus-fixed rendered checks:** #645 raw values `a859c9834` and
  `fc03847a8` (red against a build of the base, both engines, then green);
  #645 Wolf Cult `cedcd61fe` (red against the base client).
- **#617 deadline `52adcd4ab`:** the render's number-and-unit check was added
  before its fix but not run red; the unit red `aaecda003` is the failing
  check.
- **#645 raw fleet ids `a73b10eed`:** `fleetPartName.test.ts` covers the
  "Another part of the fleet" branch after `b3afb7afa`, a characterization
  test; its mutation proof (dropping the group check fails it) is recorded.
- **#645 raw fleet ids `87d031502`:** the proof bundle's PNG loader; the
  existing `src/proofPortBundles.test.ts` failure in the full run was the red.
- **#645 raw fleet ids `5a7c34d5e`:** a type-only fix caught by `tsc -b`.
- **#645 raw values `d0af14daf` before `31378067c`:** the `partnerLabel` fix
  landed before the Press holder pin, so that existing test was red at
  `d0af14daf` until the pin.
- **#530 runner reliability:** runner changes are proof tooling, red-first
  where a pure rule exists (`cb357fe2c`, `915e7fcc8`, `b6dd9bdd2`, `afdbe4a2e`,
  `0e39e7543`, `66f20e56f`, `3094d1155`, `2c568009a`, `96e9028bc`); the runner
  wiring and round 4's Note A (`7c934fcb1`) were not red-first and were
  reviewed as not weakening.
- **#666 `4e38b996f`** (P3, passes at base by design) and **`b0e45ab13`**
  (review S1): guards, each credited with its mutant.
- **The review-added pins**, each credited only with its mutation kill: #672
  `13de78940` (S6b), `546c9a000` (C3–C6); #645 Wolf Cult `ce70f30a6` (M1, M2),
  `75cbc6852` (the printed-name drift guard, passing on first run); #530
  `3b7fc7915` (M13), `84615b9e1` (the 2-versus-3 boundary).
- **Rules guards that pass at base** (the rules did not change): #672
  `d905a1eed`, #645 Wolf Cult `d19224a6d`.

**Corrected own unmerged assertions, each in a test commit:**

- #617 deadline `0d131c997`, `64a430367`, `33d046d98` (the lane's red tests'
  arithmetic and boundaries) and `ce9019384` (below).
- #645 raw values `e76df59a8`, `eba698184`, `dc8c26e07`, `19a861ba3`,
  `374ee5c97`, `623e2865d`, `0a0e3f91e`, `6296b4688`, `3297022b1`,
  `cbd26fc4c`, `e469f674e`, `7d72686c6`.
- #645 raw fleet ids `dc3feea68` (ship order) and `025a0d674` (screenshots).
- #645 Wolf Cult `394ef9038` (red: the round-2 agent line reads "as named
  now").
- #530 `f7f115253` (the ration fixture), `1cd467620` and `8a34c3c2a` (lint).

**Existing tests changed:**

- **#645 raw values pins** (each asserts the named replacement, exact text;
  coordinator pin check): `d306a20d5` (missions by "Away mission // system X",
  leader by role, ships by printed name, in the lifecycle, workspace, GM
  workspace, Explorer, PdfColonel tests and `pc10-base-gameplay-composed-post-combat.mjs`),
  `843faa7ec` (discard and PC06), `c4e2aa3c3` (start panel, PC04, the pc10
  script; round 2's `b370455f6` makes the runner's source paint exact again),
  `0324edaf9` (GM roster and attributions; round 2's `bd315eaf2` restores the
  exact actor line), `01fe7107b` ("Fleet communication", "Send note", "Refresh
  notes"), `ea258440c` (the rendered harness part lines, with a seat added to
  the fixtures), `5d58dcf86` ("Current fleet and location"), `1ffe995db` (the
  harness state key "Fleet notes could not be loaded."), `6fa6ddb8c` (the
  P.D.F. relay "whole fleet" pins and three runner regexes, exact),
  `0a3ebf58c` (the Endeavour foreign-target refusal, exact), `1837e4868`
  (printed ship names in Ring and sabotage lines), `31378067c` (the Press
  holder partner line, plus a no-uid assertion), `ef37a55b2` (escape "Dione
  VIP Host"). Reason for each: #645 removes the raw id or "fleet group"
  wording the pin asserted.
- **#645 raw fleet-ids pins:** `a5baf3aed` (`FleetGroupPanelRenderStability`
  heading and five `FleetGroupWorkspace` notice regexes), `52f18ba71` (eight
  starmap lookups), `df4137b49` (the pursuit emergency line), `c92f6b8e3` (the
  beacon receipt), `37187f14a` (mission start and `PC04ReviewScene`),
  `48ba297d7` (discard panel and `PC06ReviewScene`). Reason: #645 removes the
  `fleet-N` / `FLEET-N` ids these pins asserted; each now expects the readable
  name.
- **#645 Wolf Cult:** `250e86dda` (red before its fixes: the panel's "Other
  Wolf agent // u3" becomes the re-send line plus a no-uid assertion;
  `Scout taxi from quellon` becomes `Quellon` in the callable test and
  `scripts/test-pc06-scout-taxi.emulator.mjs:67`); `5d29bde7b` (review R1: the
  replacement-role case expects `Bea (Quellon Doctor)`, because raw values
  round 3's `roleTitle` names a replacement role with its ship).
- **#672:** `8c476beb1` (the first relay test's exact audit `toEqual` gains
  `partShipIds` and `wholeFleet`, in its own commit before the fix);
  `02edce9ee` (N1: the #672 rules loops use `captain`, a seated member).
- **#530 runner reliability:**
  - `e1adae87e`, `src/components/BoardingSecurityTeamWorkspace.test.tsx`: the
    three tests wait for the loaded totals before asserting. A wait only: the
    region rendered while its read was still loading (0.5.97's failure under
    load). The old file with a 200 ms delayed reply failed 3 of 4; the new one
    passes at 0, 1, 200 and 1000 ms, and a forced bad reply still fails.
  - `6afa8c595` (red, its own commit), `scripts/proof-tooling-ci.test.mjs`: the
    pinned `test:proof-preflight` command adds
    `dice-precondition-retry.test.mjs`, `runner-dice-preconditions.test.mjs`
    and `pc09-aftermath-proof.test.mjs` (review F2), so CI runs the retry
    rules; `cdb78729c` changes `package.json`, and `961ad3c4b` records CI
    fingerprint `a3eb96cb…`.
  - The runners `test-pc09-wolf-agent-detector-http` (builds the detector at
    its printed price), `test-pc09-composed-attack-http` (the `macawRepairs`
    read, the Dione/AEGIS miss, the Storage ration miss, the UI build wait),
    `test-pc09-aftermath-branches-http` and `test-pc10-8-capybara.emulator`
    (fresh-session retries). Claim counts before and after drop nothing; the
    review found them NOT A WEAKENING.
- **#617 deadline `ce9019384`:** the lane's own four round-1 exact pins
  (`'5 min left'` and three more) expect the no-break space. They were the
  lane's own pins, already merged in round 1, changed in their own commit
  before the round-2 fix.
- **Tooling hygiene `dc3c6bc10`:** `src/styles/aesthetic.test.ts` "uses the
  ship console viewport…" reads every 42rem phone block instead of the first.
  The old test missed a later block that set the rule back and failed falsely
  when a block was added before it (0.5.97). Mutation proof: the guarded case
  fails both; two mutations the old test missed fail the new one. Coordinator
  checked: not a weakening.
- **#617 large-text:** none. The class rename in `e61db358c` keeps the
  existing `aesthetic.test.ts` cap check unchanged.

**Changed in release validation:** see [Release validation](#release-validation).

## Native proofs carried from the lanes

**#666 held reads (review S2).** Thirteen runners reach the clear through the
session helper's default and were missing from every list. Each clears as an
admitted member with a valid held briefing, so each is waived on the review's
basis (same reads, one members query after the receipt read, the same reply and
byte-identical writes):
- the ten `*-http` runners that call the clear: `test-pc07-split-http`,
  `test-pc07-unavailable-eo-press-http`, `test-pc07-clock-http`,
  `test-pc08-boarding-carryover-http`, `test-pc08-composed-attack-http`,
  `test-pc08-dradis-shuttle-airspace-http`,
  `test-pc09-aftermath-branches-http`, `test-pc09-composed-attack-http`,
  `test-pc09-crisis-election-http`, `test-pc09-wolf-agent-detector-http`;
- `test-pc07-navigation-http`;
- `test-pc08-union-shuttle-proof`;
- `pc09-p-station-producer-auth-proof`.
The lane reran `test-666-player-release-on-clear` (Chromium and WebKit) and
`test-pc07-clock-http` on `b0e45ab13`. The release S9 record below reruns many
of these as positive evidence.

**#672 (review S3).** From `npm run proofs:affected -- ca47e49a7` on
`80c5581a8`:

| Runner or entry | Decision |
|---|---|
| `test-gm-pdf-news-relays.emulator.mjs` | rerun by the lane on `80c5581a8`, Chromium and WebKit: the stored `partShipIds` equal the ships in play, `wholeFleet: true` |
| `test-pc10-7-base-sparse.emulator.mjs` | waive: it checks the record count and the reply text, both unchanged |
| `test-pc10-3-projection-reconnect.emulator.mjs` | waive: it sends no relay; the parser change affects only records with the new fields |
| 16 runners reading `commandReceipts` or `actionAudits` | waive: none calls `relayPdfColonelNews`; the receipt is unchanged |
| `test-pc06-scout-taxi`, `test-pc06-voyage-host-sync` | waive: no relay; the group note and Press entry are unchanged |
| 8 not-analysed shared write sites | waive: unchanged writers |
| `PdfNewsRelayAuditLog.tsx`, `fleetPartName.ts` (client) | waive: only the GM console mounts the module and only the relay runner asserts its text |
| `console-large-text.browser.test.mjs` (#672 time label) | waive: it injects a 0.5.97-shape record, bypassing the parser |
| `pc10-specialist-gameplay.mjs` | waive: no runner drives its relay helpers |

**#645 Wolf Cult (review round 1 and R2-N5).** `test-pc06-scout-taxi` is a
required rerun (review S4; the lane passed it on `75cbc6852`, and the release
reruns it). Waived: `test-pc10-7-base-game`, `test-pc10-7-base-sparse` and
`pc10-pending-procedure-ui-proof`, which call `resolveShipMutiny` but enable no
Wolf Cult (base sparse sets `wolfCultEnabled: false`; the base game's 13-player
table has one agent), so they reach only the new read of an absent `current`;
`test-pc10-3-projection-reconnect` (listed through client imports); the
runners listed only through shared paths; and the not-analysed `cultCardMove`
write.

**#530 runner reliability: observed dice-miss rates.** The composed runner's
fighter-build precondition (two open AEGIS wing slots after combat) is met
about 54% of the time by design: 5 exposed fighters at a 1-in-3 loss each give
P(at least 2 losses) = 131/243. It was observed met in 3 of 14 attempts in the
review's sample (0.5.97 3 misses of 3, then the lane's runs). For every
recorded miss the reviewer found the stored wing counts equal the launch counts
minus the locked Short Range dice of 2 or less, so the bookkeeping matches the
dice; `fighterCountDrift` now fails any mismatch without a retry. The other
locked dice in those attempts gave chi-square about 10.8 on 5 degrees of
freedom (borderline, from crypto `randomInt`). Capybara STAYS missed once on
"no ship can make the second jump" for combat reasons alone, now a bounded
miss.

## Follow-ups

Not built here:
- **645-WC-A1 reading (c):** rewrite the holder's card on a rename,
  `assignReplacementRole`, or a death into awaiting a re-role
  (`commitPdfFighterAceCombat`, `reconcileWolfAttackBoardingSteps`); store the
  delivered name and role on the facilitator's record. The Wolf Cult form's
  status lines stay at 0.66rem. The GM sabotage observation still reads
  "`<uid>` // wolf-cult".
- **Raw values still shown:** the Wolf Commander's "Fleet N" target labels
  (an owner ruling: may the Commander read each part's ships?);
  `WolfAttackGmAftermathView` system and instance ids; the dismantling panel's
  console ids; the procedure receipts' actor uids; the member fleet panel's
  remaining "group" wording; `pc10-specialist-gameplay.mjs`'s stale "Message
  sent to your current fleet group." matcher; the Intelligence Bureau section
  overflows 15 px at 320 px with 200% text.
- **#617 deadline:** the lane's follow-ups 2 to 4.
- **#666:** none open (N3's second half is pinned).
- **#530:** committing all four Bravo fighters at Short Range would raise the
  fighter-build precondition to about 80%; R3 (fund the AEGIS so Storage damage
  cannot block full rations); the 40 existing lint errors in the Capybara
  runner and the repository's existing `lint:scripts` errors.

**Owner decisions** (recorded, not built): 617-A1 (the time-left clock
source); 645-WC-A1; the Wolf Commander's part labels; and the open items in the
0.5.97 record (#543 rotation, the #596 S2 crew-defence default, the PDF purge,
the private-source run in `1114ef281`).

## Release validation

Pending; recorded in a later commit.

## Proof gaps

- **Local only.** Exact-commit GitHub CI, the deployment and live-site gameplay
  are not verified here.
