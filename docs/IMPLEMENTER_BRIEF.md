# Implementer brief

The standing brief for an implementer subagent. The coordinator's dispatch
names the ticket `<N>`, a branch slug `<slug>`, the base branch `<base>` (an
integration branch, or `main`), the evidence-file path, for a functional change
the agreed seams, and any line below this
task changes; the rest applies as written. [CLAUDE.md](../CLAUDE.md) and the
[agent execution policy](AGENT_EXECUTION_POLICY.md) still bind.

## Setup

1. From the primary checkout run `git fetch -q origin`, then
   `git worktree add -b ticket/<N>-<slug> "../dow-worktrees/ticket-<N>" origin/<base>`,
   or the worktree path the dispatch names.
2. Confirm `git merge-base --is-ancestor origin/<base> HEAD`, and reset onto
   `origin/<base>` if it fails. Run the identity checks in CLAUDE.md "Before
   editing".
3. Use Node 22, the version CI runs. If `node --version` reports another, the
   dispatch names where Node 22 lives.

Setup is done when the identity checks show your own worktree, on
`ticket/<N>-<slug>`, containing `origin/<base>`.

## Scope

Read the ticket and its parent spec with
`gh issue view <N> --json title,body,labels`; the plain form fails on the
deprecated classic Projects field. Scope is frozen to the ticket. Extra work you
find goes to the open items of your handback.

## Test-first

A functional change follows
[subagent briefs for functional changes](AGENT_EXECUTION_POLICY.md#subagent-briefs-for-functional-changes)
and CLAUDE.md "Testing and review": a test commit you watched go red, then the
code commit. Use the `mattpocock-skills:tdd` skill at the ticket's agreed
seams, which the dispatch names, and read its `tests.md` and `mocking.md`
before the first test; they sit beside `SKILL.md` in the skill's base
directory. If the seams are missing or wrong, ask the coordinator instead of
choosing your own.
Guidance-only work takes a consistency review instead.

## Commits and branch

- Messages read `test: …`, `refactor: …`, `fix: …`, `tooling: …` or `docs: …`
  and end with a plain `(#<N>)`. The PR body workflow fails any closing keyword
  (fixes, closes, resolves) in the range, because the tracker closes issues.
- Bump the version and add a changelog entry only when the ticket is
  player-facing.
- Push `ticket/<N>-<slug>` to origin. PRs, merges and issue closure belong to
  the coordinator.

## Checks

Run the focused checks for what you changed, chosen from the typical checks in
CLAUDE.md "Testing and review".
Several implementers share this machine, so run the full `npm test` only when
the ticket needs it. A failure that passes when its file runs alone still goes
in the handback: one line in the final reply naming its file and test name, and
the load conditions (what else ran, and how) in the evidence file. It is never
dropped silently.

When the ticket changes how an existing check reads its result, run the check
before and after the change. Run the before-run from a separate clean checkout
at the base, never your own worktree mid-change, and record each verdict. The
contrast-check paragraph under
[routine responsive UI acceptance](AGENT_EXECUTION_POLICY.md#routine-responsive-ui-acceptance)
gives the command. A verdict that changes is reported, not adjusted.

Before handing back, run `git fetch origin && git merge origin/<base>`, resolve
conflicts, rerun the checks the merge affected and push. Checks are done when
the pushed branch contains `origin/<base>` and each check you ran has a result.

After that merge, run `npm run lane:evidence -- origin/<base>` on the pushed
head and put its whole block in the evidence file. Its RESULT line goes in the
final reply. [Lane evidence](AGENT_EXECUTION_POLICY.md#lane-evidence) describes
the block. It carries the `proofs:affected` list, and the coordinator reruns or
waives each runner it names
([native proofs a change affects](AGENT_EXECUTION_POLICY.md#native-proofs-a-change-affects)).
Fix a FAIL before handing back, or name it as a decision for the coordinator.
The private-source section reads the library path from local configuration
(`git config dow.privateSourceLibrary <dir>`, set once on a machine that holds
the library). The RESULT line names every SKIPPED section, as in
`RESULT: PASS, 1 SKIPPED (private source 7-word runs)`. Report each one as an
open item; a skipped check is not a pass.

## Handback

The handback has two parts. Uncapped reports once pushed a coordinator into
compaction mid-batch, so the reply stays small and the detail stays on disk.

1. **Evidence file.** Write the evidence file outside the checkout, at the
   path the dispatch names (normally `handback-<N>.md` in the coordinator's
   notes folder or the session scratchpad). It holds everything the
   coordinator may later need: commands and their output, the failing-first
   proof, the reason for each test added, changed, skipped or deleted, and
   review notes. The coordinator reads it only when it needs the detail.
2. **Final reply.** Your final reply is at most 20 lines, or the dispatch's
   lower cap:
   - branch and head SHA;
   - one line per commit;
   - one line per check, pass or fail;
   - decisions the coordinator must make;
   - open items, and the evidence file's path.
