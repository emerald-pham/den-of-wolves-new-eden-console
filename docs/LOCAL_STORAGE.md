# Local storage and safe cleanup

Each checkout can have its own root and Functions `node_modules`, build output,
browser evidence, and emulator logs. Hundreds of finished checkouts can consume
substantial storage even when Git shares its object database.

## Prevent accumulation

Before creating additional worktrees or installing dependencies, run
`npm run storage:status` from an existing checkout. It is a fast, read-only
filesystem/headcount check with advisory warnings below 20 GiB available or
above 20 registered worktrees, and it counts leftover
[Functions emulator sockets](#functions-emulator-sockets). It does not block CI,
install hooks, remove files, or certify cleanup safety. `npm run storage:status -- --sizes` measures registered
checkouts individually; it may take several minutes. APFS clones can make summed
directory sizes larger than the physical space deletion would reclaim.

Use the task's existing assigned checkout rather than creating redundant copies.
Install only dependencies needed for its checks. At task closeout, either remove
the eligible checkout using the procedure below or state why it is retained and
who owns the next action. Parked work is retained with its concrete resume path.
Do not leave a finished checkout indefinitely merely as a precaution, and do not
delete one merely because it is old. Review accumulation when the warning fires.

Every delegated worker's final handoff includes its absolute worktree path,
landed commit, required local-file preservation, and either cleanup eligibility
or a concrete retention reason and owner. Once the worker is terminal, its
coordinator carries out eligible cleanup at that boundary. A task cannot remove
its own working directory while it still needs it; give the cleanup handoff to
the owning coordinator instead. Retention is for specific work or evidence,
not an indefinite default. These instructions apply to current workers as well
as newly started tasks.

## Automatic branch closeout

After verifying a task's merge and push, clean up its finished branch as part of
normal completion, without asking the owner again. A landed
`npm run coordination:finish -- --id <entry-id>` invokes the guarded cleanup
after recording completion. Coordination remains optional: an unregistered task
runs `npm run task:closeout` from its own checkout. Use `-- --branch <name>` when
the finished branch needs to be named explicitly.

`npm run branches:cleanup` previews the deletion decision without removing branches.
Both commands target one finished branch; they leave other tasks and worktrees
in place. A clean current checkout can detach at the verified main commit so its
own merged branch can be removed. Ignored local files remain protected.

The command fetches `origin/main`, queries origin's live default branch, and
checks exact ancestry, open PRs, the shared coordination ledger, resource
ownership, and registered checkouts. Same-origin owners in separate clones
remain protected. Active or parked ownership, another checkout, unique
commits, changed tips, or unavailable safety information retain the branch with
a concrete reason. Metadata commands are bounded and noninteractive. Main and
the remote default branch are protected.

A ledger entry missing its id, status, branch or worktree is malformed.
`npm run coordination:status` lists each one with its task id, branch,
worktree, ledger location and a repair hint. Closeout retains the branch when a
malformed entry names it or the current checkout, or when the entry's branch or
checkout is unknown and its repository cannot be proven to have a different
origin. An entry that names another branch, or a detached checkout with a known
other worktree, owns no branch closeout touches. A malformed entry with no
worktree also retains the branch unless it belongs to this repository: Git lists
every checkout of this repository, so recovery isolation can still be checked,
but another repository's checkout could be anywhere. Any other malformed entry
is reported under `warnings` and closeout continues.

Before deleting refs, the command saves a private recovery bundle and manifest
outside all registered working trees and proves restoration in an independent
empty repository before accepting the backup. Remote deletion
uses an exact-SHA lease; local deletion rechecks ownership and compares the exact
expected tip after verifying merged ancestry. During deletion, Git HEAD locks
protect other registered checkouts; existing or stale locks retain the branch,
and cleanup never reclaims them. Repeating closeout is safe. Keep
the reported recovery location and retention reasons in the task handoff.

`npm run test:branch-cleanup` exercises these safeguards against temporary Git
repositories. CI runs it on every verification, including tooling-only work.

## Review before worktree deletion

1. Inspect `git worktree list --porcelain`, current task status, and
   `npm run coordination:status`. Protect the current and main checkouts,
   active or parked tasks, and any configured or reserved emulator worktrees.
   Missing ledger entries do not prove that a task is terminal.
2. Confirm the owner task is finished. Check for live processes using the target
   path (including terminals, servers, watchers, browsers, and emulators).
   A process may use files outside its working directory. If process inspection
   is unavailable or ambiguous, retain the checkout; never kill it to enable
   cleanup. Repeat these checks immediately before removal.
3. Inspect `git -C <absolute-checkout> status --short --untracked-files=all` and
   `git -C <absolute-checkout> ls-files --others --ignored --exclude-standard`.
   A clean status does not include ignored local configuration, reports, source
   references, or artifacts. Preserve valuable ignored files explicitly.
4. Fetch the current remote state and verify the checkout's HEAD is an ancestor
   of `origin/main` using `git -C <absolute-checkout> merge-base --is-ancestor
   HEAD origin/main`. Verify the command succeeds; a squash merge or unmerged
   branch needs a separate owner-reviewed preservation decision. Preserve all
   uncommitted/untracked work and unique commits. Never assume a pushed feature
   branch is merged, or that an archived task means its work was landed.
5. Remove only the exact reviewed checkout with `git worktree remove
   <absolute-checkout>`, from a different retained checkout. Do not use `--force`,
   broad `rm -rf`, wildcard deletion, `git clean -fdx`, or automatic age-based
   pruning. If Git refuses, investigate and preserve the reason. Keep branch refs
   unless separately reviewed; do not delete the shared Git directory.
6. Compare filesystem free space before and after. Report actual reclaimed
   space and retained work separately. Directory size is only an estimate.

## Smaller cleanup when a checkout must be retained

For a terminal, inactive checkout, its exact root `node_modules` and
`functions/node_modules` directories can be considered separately after checking
they contain no locally modified packages, linked development packages, or needed
artifacts. Inspect incoming dependency symlinks from other checkouts too; retain
shared targets even when their owning task is finished. Keep lockfiles and source. Restore with `npm ci` and
`npm ci --prefix functions` before resuming work. Do not remove dependencies
under active processes or another owner's active/parked task without coordination.

Build output, logs, and test evidence require an explicit review of whether they
are still needed for debugging or release proof. Preserve `.env*`, Firebase local
configuration, private references, Git state, task history, and user documents.
Do not treat every ignored file or everything under `.codex` as a cache.

## Functions emulator sockets

The Functions emulator binds one `fire_emu_<hex>.sock` socket per runtime
worker in the OS temp folder (`$TMPDIR` on macOS) and leaves it behind when the
worker ends, so thousands can accumulate. `npm run storage:status` reports how
many there are and how many are older than 24 hours.

To remove the leftovers, preview first, then remove:

```bash
npm run storage:status -- --remove-stale-emulator-sockets --dry-run
npm run storage:status -- --remove-stale-emulator-sockets
```

It removes only sockets in the temp folder itself whose names match
`fire_emu_<hex>.sock`, that are older than 24 hours, and that no live process
holds open, as `lsof` reports. A running emulator's sockets are kept whatever
their age. If `lsof` cannot answer, it removes nothing. Do not remove these
sockets by hand or with a wildcard: another task's emulator may be using them.

macOS-wide cleanup (simulators, app caches, backups, containers, and snapshots)
is separate from repository cleanup. This repository does not delete those.
