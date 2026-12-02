# Lane bsfix3: support-craft holder console and re-roled owner coverage

PC10.7 + PC10.8 batch, release 0.5.90. Branch `lane/bsfix3-20261201`, worktree
`../dow-worktrees/lane-bsfix3`, from `origin/integration/pc10-7-8-20261201` at
`b12c50e69` (still the tip at merge time). No emulator row used.

Seams under test: the public callables `getWolfRangeActionChoice`,
`commitWolfRangeActionChoice`, `getWolfRangeSupportActionChoice`,
`commitWolfRangeSupportActionChoice`, `commitWolfEscortRangeActionChoice`,
`grantPdfFighterAcePermission` and `commitPdfFighterAceCombat`, all in
`functions/src/wolfAttackRangeCallable.test.ts`.

## #640 A Wolf range waits on a support craft holder only while bound to its owner console

**Status: met.**

Shuttle custody can pass to any connected player, but only the Icebreaker
Miner or Capybara Recycler console can commit the Highwall or Boa range
choice. The custody-holder check in `wolfRangeSupportAvailability`
(`functions/src/index.ts`) now also requires
`boundCoreConsoleRole(assignedRoleId, seatId)` to be the shuttle's owner role,
as the reviewer proposed. A holder bound to another console is treated as no
current owner: the source is recorded as an automatic pass and the range
proceeds.

Commits: test `263ee9211`, fix `7a6887b55`.

Red observed on `263ee9211` (pre-fix code): both cases failed. With the
Icebreaker Captain holding the Highwall, or the Capybara Captain holding the
Boa, the holder's own support commit was refused, but the Executive Officer's
range view stayed `waiting`. Green after `7a6887b55`: the view stops waiting,
the Executive Officer locks Short Range, the attack reaches boarding, and the
lock audit lists the source in `automaticSourceIds`. The Highwall and Boa share
one code path; the test covers both because they check different owner roles.

Controls (acceptance criterion 2):

- An owner-role holder away from the console (`activeConsoleRoleId: null`) is
  still waited for. This is the first assertion of the #640 test. To check
  that it catches a regression, I temporarily replaced the new check with
  `activeConsoleRoleId === roleId`. Both cases then failed at this
  assertion. The change was reverted and never committed.
- A Highwall docked at Dione, with its Miner aboard Dione, still waits for the
  Miner, who sees an eligible support choice. bsfix2 had no Dione-docked test
  to extend; it only argued this case in prose. So this is a new test. It
  passes on the pre-fix and fixed code. To check that it catches a regression,
  I temporarily applied the reviewer's earlier alternative (`ownerUid` only
  when the holder is in `owners`). This test then failed. The change was
  reverted and never committed.

The bsfix2 #638 tests and the existing disconnected-holder and
fresh-console tests are unchanged and green.

Player note: `e572f48e7` extends the existing 0.5.90 replacement-role line:
a Wolf attack also no longer waits for a Highwall or Boa held by anyone other
than its Miner or Recycler. No new line was added. `npm run
test:copy-consistency` passed.

## Re-roled owner coverage: fighter range and Ace source commander

**Status: met.** Test `629a857c3`, one test each:

- A re-roled Wing Commander no longer holds a launched AEGIS wing's Medium
  Range choice open. The Executive Officer's view stops waiting, and the lock
  audit lists `fighter-wing-alpha` as automatic. A control first asserts that
  the Wing Commander holds the range open before the re-role.
- A Fighter Ace action is refused (`permission-denied`, source commander
  message, no writes) when the Wing Commander who granted the permission later
  took a replacement role.

These test existing behaviour from bsfix (`1109251be`), so both passed on
arrival. I added them because no test reached these paths. To check that
each one catches a regression, I temporarily restored the pre-bsfix predicate
in `currentWolfRoleOwners` (`replacementStatus` only). Then:

- the fighter range test failed with the view still `waiting`;
- the Ace test failed because the action was `committed`.

The restoration was reverted and never committed.

Assumption (recorded): on the Ace path the officer's console check runs
before the shared predicate. `assignReplacementRole` clears the console, and
console activation refuses a re-roled player. So in today's data, only a
record that kept the Wing Commander console after the replacement reaches the
predicate. The Ace test models that record. The predicate on this path is
therefore defence in depth, not a reachable player bug today.

## Checks

After merging the integration tip:

- `npm run test:functions` (type-check included): 306 files, 6044 tests passed.
- `npm run lint`: 0 errors, 23 existing warnings.
- `npm run build --prefix functions`: clean.
- `npm run build`: clean.
- `npm run test:copy-consistency`: passed.
- `src/repositoryGuidance.test.ts`: passed.
- `git diff --check`: clean.

Not run:

- `npm run test:rules`: no rules changed.
- `npm run test:ticker:browser`: no app chrome, route, projection or style
  changed.

No CSS changed. Deployment surface: through a shared helper, the behaviour of
these existing functions changes: `commitWolfRangeSupportActionChoice`,
`getWolfRangeSupportActionChoice`, `getWolfRangeActionChoice`,
`commitWolfRangeActionChoice` and the `advanceWolfAttackLifecycle` trigger. No
callable or trigger was added or renamed.
