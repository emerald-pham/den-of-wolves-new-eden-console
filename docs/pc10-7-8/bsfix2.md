# Lane bsfix2: repairs from the bsfix independent risk recheck

PC10.7 + PC10.8 batch, release 0.5.90. Branch `lane/bsfix2-20261201`, worktree
`../dow-worktrees/lane-bsfix2`, from `origin/integration/pc10-7-8-20261201` at
`412e6f849` (still the tip at merge time). No emulator row used.

## #638 A re-roled Highwall or Boa custody holder no longer holds a Wolf range open

**Status: met.**

The Highwall and Boa range choices wait on the shuttle's custody holder
(`wolfRangeSupportAvailability` in `functions/src/index.ts`). That check
refused a pending replacement (`replacementStatus`) but ignored an applied one
(`replacementRoleId`), so a re-roled Icebreaker Miner or Capybara Recycler
kept every range waiting for a choice `commitWolfRangeSupportActionChoice`
refuses. The holder check now applies `replacementAuthorityAllowsRole` for the
shuttle's owner role, as `currentWolfRoleOwners` does. A re-roled holder is
treated as no current owner, like a vacant seat: the source is recorded as an
automatic pass and the range proceeds.

Commits: test `297876ca4`, fix `aff87fb9f`.

Red observed on `297876ca4` (pre-fix code): both cases (Highwall, Boa) failed
because the Executive Officer's range view stayed `waiting` after the holder
took a replacement role. Green after `aff87fb9f`: the Executive Officer locks
Short Range, the attack reaches boarding, and the lock audit lists the source
in `automaticSourceIds`.

Control: the same test first asserts that, before the re-role, a holder with
no replacement role still holds the range open (`waiting`). It passed on the
pre-fix code and still passes. The existing disconnected-holder test is
unchanged and green.

Choice of repair (assumption, recorded): the reviewer suggested setting
`ownerUid` only when the holder is in `owners`. I did not, because `owners`
requires membership on the shuttle's home vessel (Icebreaker or Capybara),
while the holder check requires membership on the shuttle's current docking
host. A Highwall docked at another ship would then lose its legitimate holder.
Applying the replacement predicate to the holder meets the acceptance
criterion without changing the host rule. Highwall and Boa share one code
path; the test covers both because they check different owner roles.

Player note: `10b3fa7e3` extends the existing 0.5.90 replacement-role line
with the Icebreaker Miner and Capybara Recycler. No new line was added.

## Shared owner predicate: escort range coverage

**Status: met.** Test `b246d4d59`: a re-roled P.D.F. Colonel no longer holds
the escort wing's Medium Range choice open. The Executive Officer's view stops
waiting, and the lock audit lists `pdf-escort-fighter-wing` as automatic.

This is a new test of existing behaviour (bsfix's `1109251be`), so it passed
on arrival. I added it because bsfix's change to `currentWolfRoleOwners` also
decides the escort and fighter range owners and the Ace source commander, and
no test reached those paths. I chose the escort range as the path most likely
to regress. I checked that it catches a regression by temporarily restoring
the old predicate (`replacementStatus` only): it then failed with the view
still `waiting`. The source change was reverted and never committed. The
fighter range and Ace source-commander paths are still untested for re-roled
players.

## Documentation correction

`86fe44a3c` corrects `docs/pc10-7-8/bsfix.md`. bsfix claimed its predicate
covered the Highwall/Boa support owners. In fact that predicate feeds only
the ambiguity check for those shuttles. The record now points here.

## Checks

After merging the integration tip:

- `npm run test:functions` (type-check included): 306 files, 6039 tests passed.
- `npm run lint`: 0 errors, 23 existing warnings.
- `npm run build --prefix functions`: clean.
- `npm run build`: clean.
- `npm run test:copy-consistency`: passed.
- `src/repositoryGuidance.test.ts`: passed.
- `git diff --check`: clean.

Not run:

- `npm run test:rules`: no rules changed.
- `npm run test:ticker:browser`: no app chrome, route, projection or style changed.

No CSS changed. Deployment surface: the behaviour of the existing
`commitWolfRangeSupportActionChoice`, `getWolfRangeActionChoice`,
`commitWolfRangeActionChoice` and the `advanceWolfAttackLifecycle` trigger
changes through a shared helper. No callable or trigger was added or renamed.
