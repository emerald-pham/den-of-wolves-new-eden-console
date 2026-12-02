# Lane bsfix: repairs from the #628 independent risk review

PC10.7 + PC10.8 batch, release 0.5.90. Branch `lane/bsfix-20261201`, worktree
`../dow-worktrees/lane-bsfix`, from `origin/integration/pc10-7-8-20261201` at
`3a14c1108`, later merged with the integration tip `7e850e35b`. Emulator row 5.

## R1 A replacement role ends AEGIS Battle Sheet operation and ownership

**Status: met.**

`assignReplacementRole` clears `seatId` and `activeConsoleRoleId` but keeps
`assignedRoleId` and the AEGIS berth. Two predicates in
`functions/src/index.ts` ignored that:

- `aegisExecutiveOfficerSeated` now applies `replacementAuthorityAllowsRole`
  (the existing pattern), so a re-roled Executive Officer leaves the seat
  vacant and the Admiral operates the sheet (failure B).
- The shared owner predicate `currentWolfRoleOwners` applies the same check.
  That covers every Battle Sheet owner gate (targeting warheads, Long Range,
  facilitator recovery's warhead gate, the summary), so a re-roled Admiral at
  12 players no longer holds an attack (failure A). It is the same predicate
  #634 needs; see below.

Commits: tests `3e663cef5`, then `2e978b78c` (test-only: my targeting test
first asserted that targeting ends after one trigger run, which Command and
Control's wait for a Wolf Commander prevents in that fixture; it now asserts
the warhead hold itself, still red on the unfixed code). Fixes `139eea7b3`
(Executive Officer) and `1109251be` (shared owner predicate, which also
carries #634). Test-only `e0ab4f541`: the R2 boarding row `'replaced'` now
expects `no-current-admiral`, like the removed and kicked rows.

Red observed: all three R1 tests failed (Long Range stayed at `long-range`;
the warhead hold stayed at revision 4 with the re-roled Admiral as a pending
actor; the Admiral was refused "The active AEGIS Executive Officer console is
required."). After `139eea7b3` only the Executive Officer test passed; after
`1109251be` all passed.

## #634 A replacement role vacates Wing Commander, P.D.F. Colonel and Dione Engineer choices

**Status: met.** Tests `4ebc09784` (one per owner, red observed: Wing
Commander and Colonel launches waited with no choice recorded; the Maliades
choice was recorded with the owner's eligibility reason `uncharged`, not
`no-current-role-owner`). Fixed by the shared predicate in `1109251be`. The
implementation commit is shared with R1 because it is one predicate; the test
commits are separate per claim. The same predicate also feeds the escort and
fighter range owner checks, the Ace source commander check and the Highwall/Boa
ambiguity check, none of which this lane tested. It did not cover the
Highwall/Boa range choice itself, which waits on the shuttle's custody holder
through a separate check: correction, see [lane bsfix2](bsfix2.md) (#638).
Players with no replacement role are unchanged (whole Functions suite green). Player note: one line in the top 0.5.90 entry (`355703663`).

## R2 No in-app recovery for a held locked range (docs)

**Status: met.** `c37c2ade4` corrects `PC10.7-628` and
`docs/pc10-7-8/battlesheet.md`: the attack stays held with no in-app recovery
yet (`advanceWolfAttackToLongRange` only moves targeting to Long Range),
follow-up candidate #635. Test-only `7eaff0807` retitles the test that
promised a recovery; its assertions are unchanged.

## R3 The Admiral's console follows the server's operator

**Status: met.** The facilitator's `decisionSummary` is GM-only, so I added
the smallest member-readable projection: `battleSheetOperator`
(`'executive-officer' | 'admiral'`) in the member attack audience
(`wolfAttackAudience/current`), copied from the summary while the attack is
declared. `syncWolfAttackAudienceProjection` already rewrites the audience on
every attack-state write, including player-change summary refreshes, so no
new writer, callable or trigger. `firestore.rules` admits only those two
values in that key (a rules change). `FleetConsoleWorkspace` subscribes to
the audience on the Admiral's AEGIS console and shows the Battle Sheet only
when it names the Admiral. No client write.

Commits: tests `314ec41d8` (projection unit, rules, consumer render; all red
observed, rules 1 of 188 failed), test-only `086fcb791` (the existing
vacant-seat render test now also receives an audience naming the Admiral, as
production will), fix `05570cc69`.

Assumption (fail closed): between attacks the Admiral's console shows no
Battle Sheet notice, because the server publishes the operator only for a
declared attack; every Battle Sheet action happens inside one.

Rendered check: Claude in Chrome was not connected (two attempts), so the
locked Playwright Chromium rendered a scratch page (not committed) with the
real `FleetConsoleWorkspace`, the Executive Officer seat record open, and a
stubbed audience. Operator `admiral`: notice, warheads and Command and
Control shown. Operator `executive-officer`: none shown. At 375×812,
1440×900 and 812×375, and at 200% root font size: no horizontal overflow, no
page errors. Fonts are the shared `ui-monospace` stack (14px body, 16px
heading). The first Tab reaches the return link. No CSS changed.

Native proof: the #628 12-player Admiral attack script, rerun from a scratch
copy with one extra Admin SDK read, on row 5 with Functions built from this
branch: **pass** (session `osDAZxQOR4PFWCXvmyW9`). The audience at targeting
carried `battleSheetOperator: 'admiral'`, the Wing Commander was refused, and
the Admiral fired every range and took the AEGIS reroll.

## Nits

- `34aca781e`: two `actionAdmission.ts` rows named the Executive Officer
  console for the AEGIS reroll; they now name the Battle Sheet operator.
- In `c37c2ade4`: the 11-player preset seats an Executive Officer, so the
  ruling and `battleSheet.md` now say 8–10, 12, 14 and 16 players.
  `docs/pc10-7-8/base.md` and `pursuit.md` keep the older wording (other
  lanes' records).
- Range summary reason: tests `a6921d271`, test-only `746cbdfaf` (my parser
  test lacked the required Command and Control entry, so it was refused for
  the wrong reason; with it, it fails only on the new reasons), fix
  `6acb2ecb2`. A configured but absent operator now reads "No Admiral at the
  current AEGIS command post". The client parser accepts both no-current
  range reasons. The server and client should deploy together.

## Checks

`npm run test:functions` (type-check included): 306 files, 6036 tests passed.
After merging the integration tip: `npm run test:unit` 425 files, 4442
tests passed; `npm run build` and `npm run build --prefix functions` clean;
`npm run test:copy-consistency` passed; `git diff --check` clean;
`src/repositoryGuidance.test.ts` passed. Earlier on the same code:
`npm run test:rules` 188 passed, `npm run lint` 0 errors (23 existing
warnings, none in touched files). Not run: `npm run test:ticker:browser` (no app chrome, route,
session projection or global style changed).
