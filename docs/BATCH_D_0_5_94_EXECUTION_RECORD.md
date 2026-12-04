# Batch D 0.5.94 execution record

Integration branch `integration/batch-d-20261203` at `48d19314b`. It already
contains `main` at the 0.5.93 release (`69795be38`, merged as `d5d61cc3d`),
and 0.5.93 is the live base. The release branch `release/0.5.94-batch-d` was
cut from the earlier integration head `16f6d90e7`; it adds the version, the
changelog entry and this record, and merges the integration head `48d19314b`
(the #617 notice repair, render baseline v24 and #666) as `cce70b5a6`; see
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

- **Mechanics explained beside their controls (#659).** The census says a ship
  at unrest 8 is in mutiny and cannot act until the facilitator installs a new
  captain. The emergency jump states its cost and why it is open. At pursuit
  10 the Jump Drive says the facilitator decides whether to offer an emergency
  jump and that a decline ends the game. The pursuit tracker counts the points
  left until 10, explains how the track moves and how many cycles remain with
  no progress, and no longer reads GAME OVER while the facilitator decides. The
  Deep Nebula loss screen explains Nebula preparation. Refusals show the
  server's specific reason, such as the pursuit pause.
- **Range combat in the open (#659).** Once an attack is declared, the attacked
  part of the fleet reads each Wolf contact card, and once a range is locked it
  reads every die rolled there: AEGIS, fighter, escort and support dice, with
  each roll's fighter losses and any damage a Maliades die did to the
  Maliades. The AEGIS range view states each weapon's dice, mark and damage,
  and why a weapon is not offered. While a Commander dial is pending, operator
  panels show the committed target with a pending note.
- **Every caught ship can jump (#665).** At pursuit 10 every eligible ship of a
  caught part takes its own emergency jump in one offered window, and each
  destination shows that ship's resulting pursuit, to its own crew and to the
  facilitator. The facilitator sees caught ships with no crew aboard.
- **Facilitator tools (#620).** Ruling notes beside a ship's counters reach its
  crew (population rulings show the survivors moved); a per-part pursuit
  receipt and each part's notes on the starmap; expired command text returns
  to its form; a setup hint for an unplaced Wobbly or Ally; a split electorate
  needs the facilitator's confirmation; a malformed crew escape record can be
  repaired, with a line to the player; the partition notice names each away
  mission arrival a regroup retired, and the Recycler's Boa panel says when a
  regroup cleared its choice. Regrouped fleets get exactly the missions an
  unsplit fleet would (see [Recorded assumptions](#recorded-assumptions)).
- **A full table stays live (#623).** The phase revision never moves
  backwards, so consoles no longer stop updating for the rest of a cycle;
  heartbeats run the full presence reconciliation far less often; a member's
  change signal follows only what that member can see; the fleet position
  panel reads again after a jump and retries a temporarily refused read.
  Dismantling consent binds to the ship's own state revision, not the session
  write time, and lapses at the cycle change. A captain's Commissar purge
  consent binds to the ship's unrest and survivors.
- **A refusal discloses nothing to a stranger (#660).** Member callables
  refuse a caller outside the session or part before any phase, roster or
  state check that could describe it.
- **A held cycle briefing explains itself, and the facilitator can always
  release it (#666).** Players on a held cycle briefing read that the
  facilitator clears it to resume the clock. The facilitator keeps the clear
  control when the device has lost its GM claim, and can sign in to GM access
  from the held screen. While held, the console underneath takes no taps,
  scrolling or keyboard focus.
- **Large text (#617).** Whole words and contained text at 200% on 320, 360
  and 390 px phones in Chromium and WebKit, across dialogs, the replayed
  transmission, `/gm` states, the grievance form, the candidate panel and the
  facilitator replacement panel. #617 also changes text at every size, not
  only at enlarged text: the loss and escape readouts (amber labels, cyan
  values; 0.5.93 mn2), the replacement actions' inline padding at 720 px and
  below, Nebula prose line-height 1.5, and a facilitator restyle (the event
  alerts' amber overline and sentence-case remedies, the receipt group
  headings at 0.75rem, and the election buttons in the console type). One
console notice takes at most half the screen, so the station chooser stays
reachable; two stacked notices (a connection error and the airspace notice)
both stay in view, as on 0.5.93 (#550).
- **Tooling, not player-facing:** runner table choices as pure, unit-tested
  functions and hermetic registry tests (#530); attack-reconnect runner repairs
  for the new public dice (#596); the large-text harness reports and can require
  WebKit; `endedTeamPhaseClock` for dev-clock runners; `lint:scripts`; the Z1A
  retained-evidence map (#129).

## Release metadata

| Commit | What |
|---|---|
| `2a842fd22` | `package.json` and root lockfile 0.5.93 → 0.5.94 |
| `2c94fa3d7` | `src/changelog.ts` 0.5.94 entry (14 lines); the 0.5.93 entry is frozen under its version. Copy consistency passed; the version, changelog, progress, copy-contract and header tests passed 155/155 |
| `a52097ae2` | the update line asks every device to reload before play (release security review S1) |
| `324ebeb22` | the default-size facilitator restyle from #617 (typography review n6) |
| `cce70b5a6` | merges `integration/batch-d-20261203` at `48d19314b`: the #617 notice repair, render baseline v24 and #666 |
| `ea9f58dad` | the #617 alert sentence names which alerts changed (typography review n7), and a #666 line tells players who releases a held cycle briefing. Copy consistency passed; the 13 changelog-reading test files passed 328/328 |
| `4921d6c19` | test only: the PC06 mission runner re-issues its held AEGIS move at the revision the delivery advanced (#623); see [Tests](#tests-added-changed-skipped-or-deleted-and-why) |
| `8f6123437` | test only: the PC09 crisis-election runner releases the Cycle 2 briefing before the President's page step (#666) |
| this record | `docs/BATCH_D_0_5_94_EXECUTION_RECORD.md` |
| same commit | `docs/PRODUCT_MILESTONES.md` "Batch D release candidate — 2026-12-03" |
| none | CI fingerprint: `npm run ci:fingerprint` matches `4fbfd681…`, recorded in batch D (`8c0235c12`) after the last `package.json` script change; the version bump is excluded by design |

Progress: 715 done, 15 partial, 0 active, 21 missing, 0 blocked of 751
(95.21%), from `docs/implementation-prompts.json`, unchanged since 0.5.92. No
prompt status changed in this batch; ticket closeouts follow deployment.

## Acceptance

| Ticket | Evidence | In this candidate | Gaps |
|---|---|---|---|
| #659 A player learns each mechanic from the text beside its control | handbacks learnable copy, range parity, range fixes, polish, Maliades | Met: E1, E2, E3, E6, E7 and mn-3 copy; E4 weapon profiles and unavailable reasons; E5 contact cards and locked faces for the attacked part, tolerant readers (F2), automatic-range dice (N6), one target per contact (N2), the pending-dial target (N1, D4-3), fighter, escort and Maliades losses (N7, D4-1, Maliades); N3 ordinary jump refused while the offer stands | Support-ship faces are not projected; the emergency-jump console count is stated as a rule, not projected; N8 (upgraded lasers) and D4-3 rest on recorded rulings; rendered states were injected, not driven live |
| #660 A refusal tells a caller nothing about a session or part it can't see | handbacks 660, 660 review-1 fixes | Met: requestScout, setSmallShipDocking, scout results, Endeavour reads, jumpVoyage33, dismantling, ship counters, Wolf range support and Battle Sheet refuse a stranger first; the pause refusal names only the caller's own part (main's `requirePursuitEmergencyWindowAbsent`, 0.5.91) | Corrupt-state only: 27 callables read fleet parts eagerly, so a malformed partition answers a stranger with a malformed-authority error (review 1 S4, follow-up) |
| #620 The GM console offers every facilitator step the server supports | handbacks facilitator receipts, review-2 fixes, missions (three rounds), GM tools, S4 | Met for this release: items A–E, per-part notes, escape record repair, regrouped-fleet missions and Boa picks; S4 proved natively (`test-pc06-fleet-groups`, session `pc06-split-election-85291`) | Release 2 of the Station removal (server stops sending P fields); optional reason field on the repair (620-GT-A3, owner); crews of a retired arrival get no line; D7-N3 carried pick can lapse in another part |
| #623 At a full table, unrelated writes never stale a consent, lock a transaction or flood reads | handbacks contention, revisions; reviews 5 and 6 | Met: S13 phase revision, reconciliation interval, read-only navigation read, change cursor, position panel; dismantling and purge consent bindings; per-ship revisions from every writer; the member `updatedAt` is the read time. Capybara lock timeouts 2 → 0 and refreshPresence p95 2054 → 38 ms in the lane | Reads still take 5–17 s at cycle boundaries under large writer transactions; writers that skip the per-ship revision miss a change-then-revert; one extra member read per poll (D5-12) |
| #617 Whole words and contrast at 200% text on phones, in Chromium and WebKit | handbacks large text, gaps (rounds 1–2), gm sweep (round 3), notice cap | Met for the listed routes, offline in the real app shell and live (`test-617-live-large-text`), in Chromium and WebKit 2336; mn1, mn2 and the line-height nit from 0.5.93. The notice cap repair keeps the #550 contract (both notices in view at 844x390) and, at 200% text, leaves the station chooser 5rem above two stacked notices | The transmission's lower lines fall below the fold at 360x740; the airspace chip overlays content at 200%; GM body paragraphs and counters outside the sweep can split; not checked on a real iPhone or the owner's Chrome |
| #530 The same commit gets the same verdict under load and on any runner | handback 530 runner dice | Partly met: pure runner choices with 10 unit tests; registry tests pass from main or a detached HEAD | Pursuit 10 is not yet rare in the Base runner (no refining loop); verify headroom on CI is not measured here |
| #596 A Wolf attack never stalls at boarding or targeting | runner repairs `8a46fe0bd`, `5b92ec800`, `d7a606d64` | The attack-reconnect proof passed 10/10 on `5b92ec800` and station-loss 10/10 on `998cfab65`; both rerun on the release head (S9) | Unseeded samples; no new stall path was found or fixed in this batch |
| #665 Every ship in a caught part can take its own emergency jump | handback 665 (three rounds); review 9 | Met: one window for every eligible ship; per-destination pursuit for the ship's crew and the facilitator; the Level 5 Planet holds a ship at 10 (S1); crewless caught ships named; the Base runner jumps every eligible ship | The stranded-ship and S4 runner branches have not run in a native game; S1 is proved by callable tests with a mocked transaction |
| #666 A held cycle briefing never strands the table | handback 666 (diagnosis and three rounds); risk review 10 | The stranding paths are fixed: players see who releases the hold; a facilitator device that lost its GM claim keeps the control; a device with no or expired GM access signs in from the held screen; the hold takes pointer input and the console under it is inert, with focus managed into and out of the hold. Proved by unit and App tests, the cycle-briefing render gate and live keyboard runs in the real app shell (Chromium and WebKit 26.6) | **The owner's exact instance is unconfirmed**: the single-player demo released itself in every Chromium and WebKit run and did not reproduce a hang, so this record does not claim the reported instance is fixed (review 10 S2). No physical iPhone, iOS lock-screen timer suspension or Dynamic Type |
| #129 Z1A Reconcile retained evidence before release work | `57f86b67d`, `f587cc13f`, `81f579def` | Met in docs: the 48 acceptances mapped to retained proof, gaps, owners and owner gates | The 23-prompt tracker batch runs at closeout, once the anchor is on `main` |

## Independent risk reviews

| Review | Head | Verdict | Outcome |
|---|---|---|---|
| 1 (#660) | `c0766e3d0` | APPROVED; S1–S4, N1–N4 | S1 met by main's `requirePursuitEmergencyWindowAbsent` at the 0.5.91 reconcile; S2, S3, N1, N2 repaired (`ticket/660-review-1-fixes`); S4 follow-up |
| 2 (#660 fixes, #620 receipts) | `f699d07d6` | APPROVED; S1–S5, N1–N8 | S1–S3, N1–N4, N6, N7 repaired (`ticket/620-review-2-fixes`); S4 proved natively (`ticket/620-s4-split-election`); S5 repaired by the runner triage (`491a32530`) |
| 3 (#659 range parity) | `3873cdabc` | APPROVED; F1, F2, N1–N8 | Repaired in `ticket/659-range-fixes`; F2 is the deploy-order note below |
| 4 (#659 range fixes) | `f9b612c34` | APPROVED; D4-1 to D4-5 | Repaired in `ticket/659-polish` |
| 5 (#623 contention) | `76ac5c23c` | CHANGES REQUESTED (D5-1) | Re-review APPROVED `d14288727`; D5-3 is a release note; D5-10, D5-11 done (`4e41de47a`, `f8323ef92`) |
| 6 (#623 revisions) | `9f68a5db1` | CHANGES REQUESTED (S1, Commissar consent) | Re-review APPROVED `80ae9be9f`; R-N1 to R-N5 handled in the polish lane (`79222b5f3`) |
| 7 (#620 missions) | `0813592bd` | CHANGES REQUESTED (D7-S1, S2, S3) | Re-review APPROVED `e58cfdad3` with D7R-N1 to N3; the polish check held at `79bcc3048`; D7P-N1, N2 done (`7e85b0a24`) |
| 8 (#620 GM tools) | `c0f7d31f2` | CHANGES REQUESTED (S1) | Re-review `34bbce9a6` CHANGES REQUESTED (B1); re-review 2 APPROVED `3e9258d03`; N13, N14 added as tests (`6c79a2905`, `13db112f1`); A3 is an owner question |
| 9 (#665, #596) | `f76a31b82` | CHANGES REQUESTED (S1, S2, N1–N8) | Re-review `398355003` CHANGES REQUESTED (R1); re-review 2 APPROVED `16f6d90e7` |
| Release security review (all of D, `origin/main..16f6d90e7`) | `16f6d90e7` | **APPROVED**, 0 blockers; S1, S2 (record lines); N1–N6 | S1 and S2 are [Deploy window](#deploy-window) items 1, 2 and 5; N1, N2, N4 and N6 are follow-ups; N3 is by design; N5: the reviewer also reviewed `d6137a60d` and `8d1b10f03` (review-2 server fixes) and found them sound |
| 10 (#666) | `cea222639` | CHANGES REQUESTED (B1); S1–S3, N1–N5 | Re-review APPROVED `6ed051a0b` (B1, S1, S3, N1–N5 closed; new S4, N6, N7, N8–N12); re-check APPROVED `48d19314b` (S4, N6, N7 closed; N13 added). The server's any-member clear is **accepted by design** (PC07-A1): the callable admits any active member, as before; only the consoles' presentation changed. S2 is the closure note below; N8–N13 are follow-ups |

The #617 notice repair (`35eddd89d`, `de4e5992e`) and the render baseline v24
(`d91a1692b`) change CSS and a CI budget, not shared session state, callables,
rules or deployment, so they need no risk review; the typography recheck of
the batch D UI at `48d19314b` covers the notice region. The release security
reviewer makes a bounded check of the release commits after the push; the
coordinator turns on auto-merge only after it and the typography review sign
off on the exact head.

### Typography review

**Signed off** at `2c94fa3d7` (the version and changelog on top of
`16f6d90e7`), against live 0.5.93 (`69795be38`), with no MJ findings. The
reviewer was independent (none of batch D was theirs). They used the real app
shell, Chromium and WebKit 26.6 (SF Mono, proved by its user agent), phones at
320 and 390, 1440x900 and 844x390, at default and 200% text. Fonts stay in the
CIC mono stack with no fallback face; no page scrolls sideways; new body text
is at least 6.3:1. Both 0.5.93 minors are fixed: the Nebula words fit in
WebKit (mn1), and the loss readouts are amber labels over cyan values (mn2).
Three minors and six nits go to the next release (see
[Follow-ups](#follow-ups)); n6, the release notes describing #617 as
enlarged-text work only, is corrected in this record and in the changelog
(`324ebeb22`).

**Recheck at `324ebeb22`: signed off.** Only `src/changelog.ts` changed. The
reviewer rendered the Settings changelog from a fresh build in Chromium and
WebKit 26.6 at 320x844, 390x844 and 844x390, at a 16 px and a 32 px root (12
renders, none failed). n6 is resolved. New nit n7: the #617 sentence joined two
changes that land on different alerts (the amber overline is on the lost-craft
and stranded-craft alerts; sentence-case remedies are on the critical alert).
`ea9f58dad` uses the reviewer's wording. At 320 with 200% text the update and
Nebula bullets add three words to the known changelog overrun class (recorded,
not counted).

**Recheck of the batch D UI at `48d19314b`: signed off, no MJ findings.** It
covered the #617 two-notice cap on the station chooser and the #666 hold UI:
the held Cycle 1 briefing live on an emulator, the player view with GM access
closed, open and refused, the facilitator view, and the release. Chromium 153
and WebKit 26.6, at 320x740, 390x844, 844x390 and 1440x900, at default and
200% text, with reduced motion: 64 states, no failures. The lowest text
contrast was 6.34:1. One minor (mn4) and four nits (n8–n11) go to the next
release, with review 10's N11–N13, which it confirmed (see
[Follow-ups](#follow-ups)). Its proof gaps: it used the dev server; no
successful sign-in with a real password; no physical device or VoiceOver;
WebKit button focus rings were not verified.

## Recorded assumptions

- **S1, the Level 5 Planet (coordinator ruling: the literal rule, fail
  closed).** The G system's rule card says that jump does not reduce pursuit.
  So a caught ship whose emergency jump lands on the Level 5 Survivable Planet
  stays at pursuit 10 for the rest of the window, whatever order its part's
  ships jump in. The protected window records it in `heldAtLimitShipIds`; the
  facilitator projection strips the field and shows the ship at 10.
- **#665 N4.** The game now ends in failure as soon as the last eligible caught
  ship has jumped while a caught ship remains. Before, that happened at the
  facilitator's split confirm or a later catch-up jump.
- **#620 regrouped-fleet missions, corrected wording.** A merged lineage gets
  exactly what an unsplit fleet would get in the same situation, at J/K and at
  ordinary sites alike. As first written, this claimed to hold "whichever group
  numbers survive a split or rejoin"; risk review 7 (D7R-N1, probe P5) showed
  that at a split it depended on which ship kept the parent's number. Since
  `4273c8ea3`, each part split off inherits the parent's played-site and J/K
  history as it stood at the split (`inheritedMissionStartIds`, server-only);
  starts the parent makes after the split are not inherited, so each part gets
  its own mission at a new site; a rejoin keeps the union. With that, the
  statement holds whichever group numbers survive.
- **620-GT-A1 and A2.** The facilitator's per-part notes view is read only.
  The escape repair keeps whatever part of the stored record still reads. The
  repair record is readable by the player, members of the same part and the
  facilitator, by design (review 8 N2; release security review N3); it is not
  server-only.
- **D4-3.** While a Commander dial is pending, the shared board shows the
  committed target with a pending note; the uncommitted dial target is never
  shown.
- **D5-2.** Dismantling consent expires at a cycle change (`currentTurn` is in
  the fingerprint).
- **R-N3.** A captain's purge consent lasts the cycle; a ruling that changes
  that ship's unrest or survivors pauses it, and it applies again if the values
  return within the cycle.
- **The member `updatedAt`.** Members now read the server read time instead of
  the root write time, so 0.5.91 tabs keep reconnecting; dropping the key needs
  a client release first.
- **The 0.5.91 reconcile.** Batch D's #659 tracker wording was re-pointed to
  main's 0.5.91 wording (coordinator decision).
- **PC07-A1, who clears a cycle briefing (#666, review 10 S3).** The server
  accepts a clear from any active member of the session, unchanged and
  accepted by design: a clear touches no secret, random result, seat or role,
  restores the preserved Team window, is visible to every console, and the
  facilitator can re-hold with the emergency pause. Consoles show the control
  only on facilitator devices: the current GM claim; a `gm` member whose device
  lost its claim; or a device signed in to GM access that is not seated or cast
  at a core station. Every other held console says the facilitator clears the
  briefing and offers the GM access sign-in. The PC07-A1 row,
  `PC07_PLAYTEST_REPORT.md` and the demo comment in `functions/src/index.ts`
  now state this contract (`4a55d3441`). A server-side facilitator-only clear
  would need a new admission requirement (role `gm` or an active server GM
  access record); neither existing requirement fits.
- **The notice cap trade-off (#617 and #550, coordinator decision).** The #550
  contract wins: two stacked notices both stay in view at default text, and
  the region may then pass half the screen, leaving the chooser all but 5rem
  plus the bottom inset (at 844x390 the region is 277 of 390 px). At 200%
  text two notices cannot both fit; the region scrolls and leaves the chooser
  5rem (160 px) above it. One notice keeps the half-screen cap. `:has()` needs
  Safari 15.4 or Chromium 105; older engines keep the old half cap.

## Render baseline v24

`d91a1692b` raises only the P637 landing gzip JavaScript ceiling, from 491,219
to 494,632 bytes (`config/render-performance-baseline.json` version 24, with
the paragraph in `docs/RENDER_PERFORMANCE_BASELINES.md`). **Reason:** the
release candidate `2c94fa3d7` measured 493,132 gzip bytes, 1,913 (0.39%) over
version 23, and failed the CI step; the growth is batch D's own player-facing
copy and code in the landing graph (the Jump Drive console changes and the
escape-record repair notice on the eagerly loaded escape route), not an import
mistake: batch D adds no dynamic import and no static import of a lazily
loaded module, and the changelog text is a precached display asset, not
bundled JavaScript. **Measured bytes** (local Node 22.12 Chromium): the #617
repair head 493,130 gzip and 1,820,258 raw across 34 landing chunks; the
ceiling is 1,500 bytes above the higher of the two measurements. The raw
ceiling (1,850,458), the largest-chunk limit (512,000) and every timing budget
are unchanged. On the release head `ea9f58dad`, after the #666
merge, the landing bundle measured **494,397 gzip bytes** (1,823,627 raw, 34
chunks, largest 338,348) locally, but CI measured 494,870 for the same head and failed
v24 (see [Render baseline v25](#render-baseline-v25)). #666
added about 1,270 gzip bytes after the calibration (the GM access sign-in is part of
the `CycleBriefingClearanceView` chunk, which is in the landing set, and the
hold's `inert` and focus handling is in `App.tsx`). The
next player-facing change to the landing graph will need a trim or a new
versioned calibration.

## Render baseline v25

PR #667's `verify` (run `47303591244`) failed v24: "Landing gzip JavaScript is
494870 bytes; budget 494632." The release head built locally measures 494,397
gzip and 1,823,627 raw bytes, with `VITE_CASTING_ENABLED=1` (as CI builds) and
without it alike. The flag does not reach the landing graph. The gap is the
CI host's gzip (Node 22.23.5 on Linux against local Node 22.12 on macOS), not
different JavaScript. The component harness bundle has the same content hash
and raw size on both hosts and gzips 1.4 kB larger on CI. Version 25 sets the
landing gzip ceiling to 496,370 bytes, 1,500 above the CI measurement, the same
margin as v24. The raw ceiling (1,850,458, 26,831 bytes clear) and every other
budget are unchanged. Later calibrations build with casting on and take the
gzip figure from the CI host.

## Deploy window

1. **Deploy order (F2).** Deploy between games, or while no Wolf attack is
   declared and no pursuit emergency window is open (release security review
   S2: mid-deploy, an updated `jumpShip` can write the window's new key while a
   not-yet-updated `advanceTurn` reads it).
2. **Every device reloads before play (release security review S1, #623
   R-N1).** Every device (each player, the Commissar, every captain and the
   facilitator) reloads to 0.5.94 before play continues: choose Apply update,
   then Reload console. A 0.5.93 tab stays broken until that device reloads,
   not only during the deploy, and nothing forces a reload: the version check
   runs only after a tab has been hidden for 60 s, and players watching an
   attack never hide it. Until it reloads, a 0.5.93 tab rejects the new attack
   keys, so it shows no Wolf attack status, DRADIS markers or range panels
   during an attack, and an Executive Officer on 0.5.93 cannot lock the dice,
   so the attack waits.
3. **Purge consent.** If the Commissar's Purge stays "Waiting" while the
   captain sees Consent recorded, the captain consents again if they can;
   otherwise the Commissar applies the update. Consent now holds through
   resource and damage writes.
4. **Dismantling.** A dismantling proposal pending at the deploy goes stale
   once: decline it and propose again.
5. **Rollback (D5-3).** Rolling Cloud Functions back below #623 blocks
   permissioned dismantling (Philia, Macaw and the other dismantling consoles)
   on every ship #623 touched, because the older code cannot read the per-ship
   target records. Roll back only between games, or delete that session's
   `permissionedDismantlingTargetStates` documents; the next proposal recreates
   them. Pending proposals need a decline and a fresh proposal. Rolling back
   below `80ae9be9f` returns purge consents to vessel-revision binding.
   **Rollback below #665 (release security review S2).** 0.5.93 Functions
   require exactly six keys in the protected pursuit emergency window, so a
   window holding a ship at the limit (`heldAtLimitShipIds`) makes every jump,
   offer and decline in that session refuse as malformed, and the game stalls.
   Roll Functions back below #665 only between games, or while no pursuit
   emergency window is open. If one is open, first remove `heldAtLimitShipIds`
   from `sessions/{id}/serverState/navigation.pursuitEmergencyWindow`.
6. **Old candidate panels (#623 N2).** A candidate panel on 0.5.93 or older
   blanks on every poll until it updates.
7. **Ships swapped under 0.5.91.** As in 0.5.92's step 5: for a role-printed
   craft on a ship that had a captain swap under 0.5.91, the current printed
   owner presses Reclaim control, or the facilitator hands the craft off.
8. **Stored formats.** The new fields (`heldAtLimitShipIds`,
   `inheritedMissionStartIds`, `shipCounterRulingNotes`, `pursuitPartReceipts`,
   contact cards and locked dice) are optional to their readers; the facilitator
   window keeps its six-key shape for old clients.

The changelog's update and facilitator lines cover items 1, 2, 3, 4, 6 and 7.
Item 5 and item 8 are release steps for the owner.

## Landing

This PR changes no workflow file. Auto-merge (merge commit) is turned on by
the coordinator after the independent release security review and the
typography review sign off on the exact head, not by the release preparer.
Closeout then verifies the deploy and the live version, closes the D tickets,
runs the 23-prompt tracker batch from the Z1A handback, closes #596 and #530 if
met, merges `main` into batch E and runs branch closeout.

## Tests added, changed, skipped or deleted, and why

Every functional change has a failing test committed before its code, with the
failure observed; the handbacks list each red result. One exception is
recorded (#665 N3): `536bb283b` changed `scripts/test-pc10-7-base-game.emulator.mjs`
in the same commit as the runner-choice code; history was already pushed, so it
is recorded, not rewritten. **No test was skipped or deleted.**

**Added, by ticket:**

- **#659:** `wolfAttackAudience.test.ts` (contacts and locked dice: audience,
  timing, shape, validator); `wolfAttackRangeCallable.test.ts` (profiles and
  unavailable reasons); rules tests for the attacked part's keys while
  declared; `WolfAttackStatusPanel`, range panel, `sessionService` and
  `JumpDriveConsole` consumer tests; the range-fix pins (F1, N1, N2, N4–N8,
  R4-N1) and the polish pins (D4-1 to D4-4); the Maliades self-damage test and
  its no-cost guard; `memberSessionLateJoiner.test.ts` D5-10.
- **#660:** non-member refusals in `scoutRequestCallable`, `smallShipCallable`,
  `scoutResultCallable`, the Endeavour writers, `voyage33MovementCallable`,
  `permissionedDismantlingCallable` and `jumpCallable` (13 ship-counter
  callables); review-1 pins for Wolf range support and the Battle Sheet.
- **#620:** outbox expiry and refill, Wobbly placement, split electorate,
  per-part pursuit receipt and public ruling notes (callable, projection,
  service, console and stylesheet tests); missions: planner, deal, writer, Boa
  and copy pins, the D7R-N1 split history in both numberings, D7R-N2, D7R-N3 and
  the D7P-N1 pins; GM tools: `readFacilitatorFleetGroupNotes`,
  `repairCrewEscapeRecord` (callable, rules, roster, console, stylesheet), the
  review-8 rounds and N13/N14; `test-pc06-fleet-groups` gains the split-electorate
  test (S4).
- **#623:** S13 server and client fences, the reconciliation interval, the
  read-only navigation read, the change cursor (D5-1), consent across a cycle
  (D5-2), the rate-limit race (D5-5), 30 per-ship revision writer tests and the
  dismantling end-to-end test, purge consent binding; the native
  `test-623-contention` runner.
- **#617:** real-shell large-text cases in `console-large-text.browser.test.mjs`
  (dialogs, WebKit whole words, transmission, `/gm` sweep, DRADIS, Nebula,
  readouts, replacement panel); the live runner `test-617-live-large-text`.
- **#530:** `runnerTableChoices.test.ts` (10 tests); "refuses to begin
  coordination work on main or a detached HEAD, and registers nothing".
- **#665:** `jumpCallable` (one window for every ship, refusals, P2/P3 orders,
  N1), `navigationProjection` (member lists, the Level 5 Planet),
  `pursuitEmergencyWindow` (held list), client parser, panel and Jump Drive
  tests, `emergencyJumpConsoleDestinations`, and the rendered check
  `scripts/prompt-665-render.mjs`.
- **Tooling:** `optionalProofEngine` cases and `scripts/dev-clock-fixture.test.mjs`
  in the proof preflight.

**Existing tests changed, and why:**

- **#617 notice cap, added.** `scripts/console-large-text.browser.test.mjs`
  gains "at 200% text on phones and in short landscape, two stacked notices
  still leave the station chooser 5rem above them (#617, #550)" (`e0f3e290a`,
  red against `35eddd89d`: 32 px left at 360x740, 390x844 and 844x390). Reason:
  the first repair let two notices cover the whole chooser at 200% text. The
  #550 check `console-notices.browser.test.mjs` and the #617 station-loss test
  are unedited; the #550 check was the red test for `35eddd89d`.
- **#666, added.** `TurnStartInterstitial.test.tsx`: the player explanation
  (table parity: the held screen says who releases it), the lost-claim
  facilitator keeps the control and the clear reaches the server, a GM-access
  device with no claim gets the control, five negative cases (foreign uid,
  other session, pending recovery, expired GM access, another session's member
  record) and the seated and cast core-station refusal (review 10 N1, N2).
  `App.test.tsx`, "App held cycle briefing": sign-in from the hold after GM
  access expires and after joining first (B1), the console and header `inert`
  while held (S1), Settings open when the hold arrives, a corner notice raised
  under the hold, the code of conduct closing over the hold, and focus after
  release on the routed screen's heading (S4, N6, N7).
  `useDialogFocus.test.tsx`: an inert modal neither swallows Tab or Escape nor
  pulls focus back, a live dialog earlier in the page stays active, and an
  opener that became inert is not refocused (S4). The CI gate
  `scripts/test-cycle-briefing-render.mjs`: a 320x740, 200% text case for both
  actors (the held transmission scrolls and a tap stays on the held screen),
  the margin probe beside the hold panel (N3, proven red with the layout rule
  reverted), and the sign-in reach case at three sizes and two text sizes (red
  at 320x740 200% before `6ed051a0b`). Each was red before its code.
- **#666, changed.** `35406fe31` replaces a TS2352 cast in the new App test
  with a typed copy (test-only). `8d17f7071` tightened the new release-focus
  test to require a heading, in its own red commit before `48d19314b`. The
  describe block gained an `afterEach` restoring real timers. The PC07 briefing
  layout harnesses `scripts/pc07-briefing-review.tsx` and
  `scripts/test-pc07-briefing-recovery-layout.mjs` (`c8e09bd48`, review 10 N5)
  are fixture repairs only: the actor now holds the facilitator's claim, and
  the recovery mock returns the current CommandResult error shape instead of
  throwing. Both were stale and timed out at base and head before; their
  assertions are unchanged. No existing assertion was weakened, skipped or
  deleted.
- **#596 `5b92ec800`.** The attack-reconnect proof asserted that the public
  audience carries no Executive Officer dice. After #659 E5 the attacked part
  legitimately reads locked faces, so it now reads the locked Long Range launch
  in the public audience and still finds none of the operator's private dice
  state: `hitSlots`, `rangeDecisions` and the lock receipt stay absent, and the
  launch appears only in `lockedDice`. `d7a606d64` (review 9 N8) pins the
  locked ranges to exactly `['long']` and each die's keys exactly. `8a46fe0bd`
  picks the missile launchers by the start of their name, because the label now
  carries the weapon profile.
- **#530 registry tests.** Five `emulatorResourceRegistry.test.ts` tests now
  begin their entries inside `inLaneCheckout`, a temporary repository on
  `tooling/registry-fixture`, so they pass from main or a detached HEAD; no
  assertion changed.
- **#665.** `80fcf39b8`: the stale-revision subcase asserted no write at all; a
  stale reply legitimately records its own receipt, so it now asserts only the
  receipt path is written (no game state). Two `runnerTableChoices` tests now
  expect every eligible ship to jump. Two projection tests changed 9 → 10 under
  the S1 ruling; each still differs from the distance-based value.
  `c532ac905` is a typing fix only.
- **#620 missions.** The `jumpCallable` clearance assertions were tightened
  with `groupId`; `a89a9a659` is a fixture fix; `062744e83` types the jump
  mock's `mergedGroupIds`.
- **#620 GM tools.** `d0343d2c7` is a fixture fix: the facilitator is listed
  in their own part's `memberUids`, as in live sessions. B1 replaced review 8's
  N4 test, and a cleared-line test
  moved from RoleSelect to SessionMode (`a9535ff42`), because the player returns
  to the stations screen, not the GM-only Roles route.
- **#620 receipts.** `a4c89780b` adds an `HttpsError` test double;
  `d263fb333` relaxed the lane's own new test before its code.
- **#617.** `d676d24fa` compares font family names without quotes, because
  engines quote them differently; the real red (the button not growing) was then
  observed. Row 10b of `consoleScroll` was fixed with no test edit; the
  replacement-panel defect was found by the existing round-2 sweep.
- **#659.** The ShipConsole unrest test and the JumpDriveConsole and
  PursuitTracker assertions follow the new copy; range fixes changed three
  expectations in test-only commits before their code (the N5 pre-target test,
  lasers "up to 2", the R4-N1 GM remedy) because the scope decision reversed
  what they pinned; polish `9fba3b479` replaced the N2 test with the D4-3
  committed-target test. `0de26c2a0` narrowed the leak check to the fixed
  redaction labels; the palette comment fix (`3873cdabc`, `d850ed4b6`) left
  `aesthetic.test.ts` untouched.
- **#623.** `a6db9f97b` narrowed an assertion; `673582298` folds the fake
  store's dotted keys (re-observed red on the pre-fix code); `ec10025a2` lets
  the join and resume fakes allow the new own-part candidate read;
  `dc36d2252` names the consent button "Consent recorded"; `9f68a5db1` adds a
  cast for the Functions typecheck. No assertion was weakened.
- **Runner triage.** `491a32530`, `86f333377` and `7db025b04` repair the
  projection-reconnect and Capybara runners' assumptions (review 2 S5).
- **The 0.5.91 reconcile.** Six #659 tracker tests and one
  `CommunicationError` expectation were re-pointed to main's 0.5.91 wording.
- **Tooling.** The pinned `test:proof-preflight` string in
  `scripts/proof-tooling-ci.test.mjs` gained `scripts/dev-clock-fixture.test.mjs`;
  `972759cdb` drops the Capybara runner's dev-clock exemption, because batch B's
  fix ends its turn entity with its clock; 23 runner files use
  `endedTeamPhaseClock`.
- **Release native repairs (runner mechanics only, no assertion weakened).**
  `4921d6c19` `scripts/test-pc06-mission-transaction.emulator.mjs`: the runner
  held an AEGIS move request at revision 0 across a delivery. Since #623 every
  ship-state writer advances the ship's action revision, so that request is
  now stale and moved nothing (`'6837' !== '0000'`). The runner now asserts the
  stale reply and that the AEGIS did not move, then re-issues the move at the
  reply's `currentRevision`; the exact-retry and arrival assertions are kept.
  `8f6123437` `scripts/test-pc09-crisis-election-http.mjs`: the runner opened
  the President's office while the Cycle 2 briefing still held the table. #666
  makes the routed screen inert under the hold, so typing into the decision
  record did nothing and the record button stayed disabled (it passes on
  0.5.93 main, where the screen under the hold still took input). The runner
  now asserts the hold and clears it through `clearTurnAdvanceInterstitial`
  as a player, as the other runners do, before the page step. Both pass on
  the final head.

## Follow-ups

- #660 S4: eager fleet-part reads answer a stranger with a malformed-authority
  error on corrupt state.
- #623: slow reads at cycle boundaries; revision-skipping writers; D5-4 (the
  member `updatedAt` key, after a client release); D5-8; D5-12.
- #620: Release 2 of the Station removal; the repair reason field (owner);
  player lines for a retired arrival; D7-N3; legacy unsuffixed J/K ids.
- #617: the transmission fold at 360x740; the airspace chip overlay at 200%;
  GM body paragraphs and counters; the WebKit default-size observer DRADIS
  overlap.
- #659: support-ship faces; the emergency-jump console count; an ordinary jump
  during `awaiting-gm-decision`.
- #665: the stranded-ship and S4 runner branches unrun natively.
- #530: a refining loop so pursuit 10 is rare in the Base runner.
- Typography review, to the next release:
  - mn1: the Wolf contact cards split words at 200% text on phones (ship
    status and the XO range panel; "Strikecarrie|r" at 390); give
    `.wolf-contact-board li` the results list's 4.375vw phone cap;
  - mn2: the starmap part-card receipts and notes split words at 320, even at
    default text (narrow cards, a pre-existing width);
  - mn3: the facilitator emergency window's red "Pursuit 10" label is 4.40:1,
    under 4.5:1;
  - n1: the new Jump Drive help lines split "facilitator" at 320 with 200%
    text; n2: WebKit breaks "Facilitator:" before its colon in the crew-side
    ruling note at 320 with 200% text; n3: the two emergency destination lists
    use different colour roles (one shared style: amber labels, cyan values);
    n4: the facilitator crew-note hint outgrows its label at 320 with 200%
    text; n5: the escape screen's repair note and the replacement panel's
    armed Repair button sit flush against the element above them.
- #666 (risk review 10), to follow-up issues:
  - S2: ask the owner which session stuck; if it was the single-player demo,
    open a follow-up for the demo and the iOS background or lock-screen timer
    suspension path;
  - N8: the typed password is mirrored into the field's `value` attribute and
    stays after a refusal (Settings behaves the same); clear it on refusal or
    use an uncontrolled field;
  - N9: a wrong password reads "This command is not available to the current
    station.", which does not say the password was wrong;
  - N10: a GM-access device seated or cast at a core station signs in and sees
    nothing change; one line should say the facilitator's device clears;
  - N11: the password field border is about 2.1:1 against the panel, under the
    3:1 non-text guideline (the Settings field is lower still);
  - N12: with the sign-in open the transmission row collapses (to 0 px at
    667x375 200% and 568x320) and the panel's corner brackets scroll with it;
  - N13: on a phone the fleet panel renders above `main`, so the heading that
    takes focus after release can be off screen (`preventScroll`);
  - the player's `/console` scrolls sideways at 320 px with 200% text
    (`contact-plot__parallel` and the role cards), pre-existing and outside the
    hold.
- #543: `loginGmAccess` has no attempt limit and its fixed digest is checked
  in. The held screen now offers the GM access form to every player device in
  every briefing, which raises #543's stakes (review 10; not a #666 finding).
- #617 notice cap: touch scrolling of the notice region (`pointer-events: none`
  on the region) is not proven; the two-notice large-text case and the
  real-shell probe ran in Chromium only.
- Typography recheck of the batch D UI (`48d19314b`), to the next release:
  - mn4: at 200% text on a 390x844 phone, two stacked notices cover the
    header's status boxes and the Settings button, because the 5rem clearance
    is measured from the top of the screen; dismissing the notices reveals the
    header;
  - n8: in WebKit, focus stays on the body after the code of conduct closes
    over the hold, so review 10's N7 is still open in WebKit;
  - n9: the refusal line sits flush under the button and says "not available
    to the current station" for a wrong password (as review 10's N9);
  - n10: the hold's GM access sign-in is styled differently from the one in
    Settings;
  - n11: the notice and refusal text are set tight;
  - the reviewer also confirmed review 10's N11 (both password field borders
    2.1:1), N12 (with the sign-in open the transmission collapses at 844x390
    and on phones at 200% text) and N13 (focus after release lands on an
    off-screen heading on phones).
- Release security review N1: the member change cursor is an unkeyed SHA-256
  over the part's candidate sites; key it with an HMAC and a server-only
  per-session secret, or digest only what the reader's workspace shows.
- Release security review N2: the admission row for `repairCrewEscapeRecord`
  is stale after review 8 N11 (a readable record for the player's current
  role, or none, is refused unchanged).
- Release security review N4: the S4 runner's outside-voter check accepts any
  refusal; pin the `split-electorate` refusal's code and reason.
- Release security review N6: the rules suite can time out in
  `initializeTestEnvironment` (10 s hook timeout) on a loaded machine; rerun
  it rather than counting a timeout as a rules failure.
- Stale native runners found by the S9 record (each fails before batch D or
  at a check that predates it; see [Native proofs](#native-proofs-s9)):
  - `test-pc09-composed-attack-http`: the Press aftermath allow-list lacks
    `audienceShipId` (#649);
  - the PC11 launch's source contract pattern for `assignRole`;
  - `test-pc07-unavailable-eo-press-http`: with no configured Wolf Commander
    the attack stays at targeting past the runner's 45 s wait;
  - `pc09-ordinary-return-rebuild-positive-proof`: a player page's automatic
    airspace opener races the runner's own and logs a 400, which fails the
    clean-console check; the runner, or the opener's handling of a lost race,
    needs a decision;
  - the PC08 boarding carryover, composed attack and DRADIS shuttle airspace
    runners, and the PC09 aftermath branches runner.

## Release validation

Every `run` step of the CI `verify` job ran locally on the code head
`ea9f58dad` (Node 22.12.0, clean tree, emulator row 2), 2026-12-04 07:01–07:35
UTC, and each exited 0. The commits after it change two native runner scripts
(`4921d6c19`, `8f6123437`; CI runs neither), this record and the milestone
entry; lint and the documentation steps were rerun on the final head (below).

- the contract steps: typography release gate, proof preflight, PT2A
  consumer contracts, branch cleanup, deploy batching, local CI handoff,
  automerge, tooling contracts, `roadmap:check`, the prompt tracker,
  `coordination:docs` and the threat model anchors;
- lint with 0 errors (24 pre-existing warnings); unit 4746/4746; Functions
  6801/6801; rules 221/221 on row 2;
- the build (`VITE_CASTING_ENABLED=1`), the built site-access check, font
  consistency, the Red Alert proof, PT2A browser checks, the typography
  browser gate, the production-built cycle briefing gate, the site access
  gate;
- console large text 119/119 with `CONSOLE_TEXT_REQUIRE_WEBKIT=1` and WebKit
  2336: **WebKit: 31 ran, 0 skipped**;
- console notices (#550) 1/1, unedited, which failed on `2c94fa3d7`;
- the ticker browser gate (normal and reduced motion lifecycle, 761 s);
- render performance on baseline v24, locally (see
  [Render baseline v24](#render-baseline-v24); CI failed it, see
  [v25](#render-baseline-v25)), bundle size, the Functions
  build and artifact check, and the PC10.1 emulator step (1/1, 1/1, 3/3);
- also run, outside the `verify` job: copy consistency, `git diff --check
  origin/main...HEAD`, `ci:fingerprint` (matches; no npm script changed) and
  the Station reselect browser check.

`npm run lint:scripts`, which CI does not run, still exits 1 with the
pre-existing script errors recorded in batch D's tooling lane. These are
local results, not GitHub CI.

### Native proofs (S9)

The set is `npm run proofs:affected` for `origin/main..8f6123437` (50 runners),
the #665 handback's S2 list (inside it), the #666 handback list and review 10's
ten "missed" runners. Every runner was rerun on the release code or waived
below. Runs are unseeded. Rows came from `npm run emulators:configure -- auto`
(rows 2, 4 and 8; never row 6). The light runners ran on `ea9f58dad`, whose
Functions and app code are identical to the final head; the runners repaired
since were rerun on the final head. "Base" means the same runner on 0.5.93
main (`69795be38`) in a scratch worktree, to tell a stale runner from a
regression.

**Ran and passed (59 runners):**

| Runner | Head | Result |
|---|---|---|
| Base game (`test-pc10-7-base-game`) | `ea9f58dad` | passed, 2849 s, unseeded |
| Capybara default (`test-pc10-8-capybara`) | `ea9f58dad` | passed, 2126 s |
| Capybara STAYS (`PC10_8_CAPYBARA_STAYS=1`) | `ea9f58dad` | passed, 2368 s (`capybaraStays: true` in its evidence) |
| `companion/firestore-boundary` | `ea9f58dad` | passed |
| `test-pc10-3-attack-reconnect` | `ea9f58dad` | passed |
| `test-pc10-3-mission-privacy` | `ea9f58dad` | passed |
| `test-pc10-split-wolf-attack` | `ea9f58dad` | passed |
| `test-command-receipt` (the three Functions emulator files: candidate paths, command receipt, member session; 107 tests) | `ea9f58dad` | passed |
| `test-617-live-large-text` (WebKit 2336) | `ea9f58dad` | passed |
| `test-ticker-live-short-landscape` (WebKit 2336) | `ea9f58dad` | passed |
| PC05 jump concurrency; PC06 demo, fleet groups, Gorgoneion support, jump system, maintenance refuel, scout taxi, Starlight refuel, voyage host sync, voyage maintenance; PC07 maintenance matrix | `ea9f58dad` | all passed |
| PC10.1 candidate discovery, explorer discovery, fieldwork reload/reconnect, scientist proof; PC10.2 attack scrap, Boa reclamation, wing mission | `ea9f58dad` | all passed |
| PC10.3 all-player disconnect, mission reconnect, projection reconnect, reconnect, role reassignment, stale actions, station loss | `ea9f58dad` | all passed |
| PC10.5 attack with unheld craft; PC10.6 Nebula, Ring v1; PC10.7 battlesheet Admiral, craft; PC10 scientist fieldwork | `ea9f58dad` | all passed |
| PC07 scene layout, briefing layout, briefing recovery layout, normal UI, airspace HTTP, split HTTP | `4921d6c19` | all passed |
| PC08 Union shuttle proof; PC09 DRADIS recovery HTTP, P-station producer auth proof; PC10.3 private audiences HTTP | `4921d6c19` | all passed |
| `test-pc06-mission-transaction` (repaired, `4921d6c19`) | `4921d6c19` | passed |
| `test-pc09-crisis-election-http` (repaired, `8f6123437`) | `8f6123437` | passed |
| PC10.5 station (720 s), PC09 authenticated recovery, #623 contention | `8f6123437` | all passed |
| Capybara isolation, Capybara sparse, Base sparse (725 s) | `8f6123437` | all passed |

**Waived, with the reason:**

| Runner | Reason |
|---|---|
| `test-pc07-unavailable-eo-press-http` | Stale before batch D. On the release head and on 0.5.93 main it fails identically: the automatic unavailable-EO attack stays at `targeting` (no configured Wolf Commander) past the runner's 45 s wait, "did not reach automatic ranges and boarding". Its hard-coded Vite origin (5174) was honoured on both runs. Everything before that step passed, including the Press docking and transit checks. |
| `test-pc08-boarding-carryover-http` | Stale before batch D: fails identically on 0.5.93 main (the private brief does not open within its timeout). |
| `test-pc08-composed-attack-http` | Stale before batch D: fails identically on 0.5.93 main ("The selected AEGIS action is not currently available"). |
| `test-pc08-dradis-shuttle-airspace-http` | Stale before batch D: fails identically on 0.5.93 main (its delivery-pressure policy step). |
| `test-pc09-aftermath-branches-http` | Stale before batch D: fails identically on 0.5.93 main ("The selected AEGIS action is not currently available"). |
| `test-pc09-composed-attack-http` | Stale allow-list, not a privacy change. The release run passed every step up to the Press aftermath check, which allows only eight event keys. Since #649 (0.5.91, on main) each stored Press entry also carries `audienceShipId`, the routing field Firestore Rules use to keep an entry inside its part. No batch D line touches the Press entry builders (`pressLogEvent.ts` is unchanged) or the writer in `index.ts`. The 0.5.93 main run failed earlier on a Macaw trip timing step, so it did not reach this check. Follow-up: add `audienceShipId` to the runner's allow-list. |
| `pc09-ordinary-return-rebuild-positive-proof` | Fails the same way on 0.5.93 main (run with its own Functions snapshot): every gameplay check passes and the attack resolves, then the final "free of console and page errors" check sees a 400 from a player page's automatic `beginOpenAirspacePhase`, which races the runner's own open. Release: two such 400s (Wing Commander and Press); main: one (Press). Batch D does not change that callable. |
| PC11 qualification (`pc11-normal-start-adapter`, `pc11-three-actor-trade-philia`, through `qualification/pc11-launch.mjs --run --allocated --slot 9`) | The launcher stops in its source contract preflight before it takes a row or starts emulators: 42 of 43 pass, and the failing check is a static pattern that expects `assignRole` to write `tx.update(sessionRef, { phase: 'casting'`. That pattern does not match `functions/src/index.ts` on 0.5.93 main either (checked against `69795be38`), so it was stale before batch D. The passing checks include the adapter's normal game start clearing the actual briefing. Follow-up: update the contract pattern, then run the launch. |
| `pc09-ordinary-return-rebuild-proof` | Pinned to an absent runtime (`/tmp/pc09-owner-functions-74ab27b1`) with a fixed hash, and recorded as a baseline failure; the positive proof above covers the same path. |
| `pc10-member-gm-lifecycle-ui-proof`, `pc10-base-gameplay-composed-post-combat` | Libraries with no runnable entry; their contracts ran in the CI mirror (PC10 base proofs and browser steps) and passed. |
| The tool's 64 "not analysed" writes, 30 not-analysed files and 51 client files | Judged by hand: every runner that can reach them is in the list above, and the client files are covered by the CI mirror's unit, build and browser gates. |
| `scripts/prompt-665-render.mjs`, `scripts/pc10-runner-table-choices.d.mts` | Carried from the #665 handback: a render helper and a type declaration, not runners. |

No dice-only failure occurred. No product defect was found.

## Proof gaps

- **Local only.** Exact-commit GitHub CI, the deployment and live-site
  gameplay are not verified here. The security reviewer's bounded check of the
  release commits and the typography reviewer's changelog check follow the push.
- **#666, the owner's instance.** The diagnosis names the stranding paths and
  each is fixed and tested; the owner's exact stranded session was not
  reproduced, so this record does not claim that instance is fixed.
- **Render baseline headroom.** v24 was calibrated locally and failed on the
  CI host (494,870 against 494,632). v25 allows 496,370, 1,500 bytes above the
  CI measurement. Its CI pass is not yet observed.
- **Native coverage.** Each native runner ran once, unseeded. The light lane
  and the Base game and Capybara default ran on `ea9f58dad`, whose Functions
  and app code match the final head. Twelve runners are waived (see the S9
  table): six fail the same way on 0.5.93 main; three (the PC09 composed
  attack and the two PC11 runners) stop at a check whose stale pattern or
  allow-list predates batch D; one is pinned to an absent runtime; two are
  libraries. So these
  paths have no passing native proof on this head: the PC08 boarding carryover,
  composed attack and DRADIS shuttle airspace; the PC09 aftermath branches, the
  rest of the PC09 composed attack after its Press allow-list check, and the
  ordinary-return rebuild's clean-console check; the PC07 automatic
  unavailable-EO attack; and the PC11 qualification launch. Each is a
  follow-up.
- **Typography.** The rechecks used the Vite dev server, not a deployed
  build; there was no successful real-password GM sign-in, no physical device
  or VoiceOver, and WebKit's button focus rings were not verified.
- **Tooling.** `npm run lint:scripts`, which CI does not run, still exits 1
  with pre-existing errors.
