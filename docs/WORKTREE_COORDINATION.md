# Worktree and coordination reference

[`CLAUDE.md`](../CLAUDE.md) is the canonical workflow. This page keeps the
small set of commands that help concurrent tasks share a Mac safely. The
coordination ledger is host-wide; set `CODEX_COORDINATION_FILE` only when every
participating project is intentionally using the same absolute file. Never
create a per-repository ledger or act on another project's entry by guesswork.

## Start a task

From the checkout that will be edited or run:

```bash
pwd -P
git rev-parse --show-toplevel
git branch --show-current
git status --short --branch
git worktree list --porcelain
```

Use a short-lived, attached non-`main` branch and preserve any existing work.
Run `npm run storage:status` before adding worktrees or dependencies, and follow
[local storage and safe cleanup](LOCAL_STORAGE.md) when accumulation is reported.
Install dependencies only when needed:

```bash
npm ci
npm ci --prefix functions
```

For prompt-driven work, start from the matching GitHub issue, found through
[`github-crosswalk.json`](tracker/github-crosswalk.json) or the
[refinement publication table](tracker/EXECUTION_REFINEMENTS_20261028.md), and
then read its JSON snapshot in
[`implementation-prompts.json`](implementation-prompts.json). GitHub
issues are the mutable authority for open definitions and tracking state; the snapshot
and generated implementation Markdown keep offline consumers useful. Use the
optional dependency check; it is read-only and produces no local nonce or goal receipt:

```bash
npm run coordination:dependencies -- --prompt NNN
```

Use `npm run prompt-tracker -- refresh` to update the saved snapshot and views
from GitHub, `npm run prompt-tracker -- update --issue NUMBER ...` for normal
field-scoped updates, and `npm run prompt-tracker -- export` to rebuild views
offline. `npm run prompt-tracker -- refresh --check` reports whether the saved
snapshot is current. For prompt definition changes, use
`npm run roadmap:generate`; `npm run roadmap:check` verifies generated views.
The underlying roadmap generator is `node scripts/generate-prompt-views.mjs`.

`NEXT` is a ready-work hint. A hard prerequisite or decision reserved to the
product owner blocks only the affected work; record the gap and continue
independent ready work. Freeze accepted scope; queue unrelated additions and
make only directly blocking defect fixes inside the accepted task.

## Optional coordination

Coordination is optional. Use it when it clarifies ownership or protects a shared hotspot. It is
not a universal registration gate, and an `Implementation-Prompt` commit
trailer is not required for every tooling or documentation change.

```bash
npm run coordination:begin -- \
  --intent "Describe the bounded change." \
  --work-type "product|tooling|documentation|investigation" \
  --implementation-prompt "NNN" \
  --scope "advisory paths or file context" \
  --resources "central-release-or-emulator-slot"
npm run coordination:status
```

The prompt value is optional. `coordination:status` is the current source for
owner, worktree, process, and reservation state. Use it before touching shared
session/callable/rules code, deploy or authentication infrastructure, release
metadata, or an emulator row. Claim only the actual hotspot; do not reserve
every leaf file or a whole directory by default. Preserve other tasks' claims,
processes, and port reservations. An old timestamp, missing live process, or
empty reservation does not prove that another task is safe to stop. Never infer
stale ownership or safety from age alone.

`coordination:status` ends with a "Stalled automerge pull requests" section:
open, non-draft PRs into `main` labelled `automerge` or with native auto-merge
on, whose latest `verify` finished without success (cancelled, timed out or
failed), each with the command that unblocks it. A labelled PR whose head is
behind `main` is listed too, because the label workflow waits for an
up-to-date head; a native auto-merge PR is not, because the `main` ruleset
does not require one. It makes one read-only GitHub GraphQL query and prints a
one-line warning if GitHub cannot be read.
`npm run coordination:status -- --no-github` skips that read, for offline work.

`--scope` is advisory context. Use `--resources` (or the supported singular
`--resource` form) for an exclusive shared-resource reservation; central claims
remain separate from the descriptive scope.

If an owner must pause, record a simple parked status and a concrete next action
with the supported `coordination:park` command. Retain the owner's resource
reservation until it is explicitly released. Do not run a status/heartbeat
polling loop. Optional goals belong in chat or the normal session record; no
immutable goal artifact, digest comparison, one-shot provenance chain, or
exact-SHA ancestry ritual is required. Close an entry with
`coordination:finish` when one was opened, recording landed, preserved,
discarded or, for a removed lane, closed-landed truthfully. When a lane's worktree has already been removed and its
branch landed through an integration branch, run
`npm run coordination:finish -- --id <entry-id>` from any checkout of this
repository: it records the entry as landed once `main` contains the lane's
branch (its local or `origin/` ref, or `--branch-sha <sha>` only when both are
gone). It does not re-run the lane's check plan, but it requires what a normal
landed finish requires: a passing `coordination:validate` result recorded at
that exact commit and, when the profile derived from the lane's own diff or
its recorded profile needs one, the exact-head security review receipt below.
It refuses while the lane worktree still exists, while `main` lacks the
branch, when the local and `origin/` refs both exist and differ (delete or
update the stale one), when either requirement is missing, or when it cannot
derive the lane's profile (no recorded `startBranchSha`, or a diff it cannot
read). Finish before the remote branch is deleted: once origin's ref is pruned,
a lone local ref is trusted even when it is stale, and the entry records that
stale commit.

A removed lane whose own `coordination:validate` never passed at its landed
commit cannot be validated again without a checkout of its branch and its whole
check plan. Once `main` contains its branch, close it instead with
`npm run coordination:finish -- --id <entry-id> --outcome closed-landed --reason "<where it landed and why its validation is not recorded>"`
from any checkout. The entry is recorded as `closed-landed`, not `landed`, and
its `closure` field keeps the reason, whether the lane's own validation passed,
and the profile derived from its diff, so it claims no lane validation. It
refuses while the worktree exists, while `main` lacks the branch, when the
local and `origin/` refs differ, or when the profile cannot be derived. It is
stricter than a removed-lane landed finish in one way: it takes no
`--branch-sha`, because no recorded validation ties a supplied commit to the
lane. The landed commit must come from a surviving lane ref, local or
`origin/`; when both are gone, the owner decides how to retire the entry. A lane
whose profile needs the exact-head security review receipt below still needs
that receipt. Unlike
`landed`, it does not clean up the lane branch. It is refused from the lane's own
checkout, which validates and finishes as usual.

The runtime threat-model manifest and its validator are a narrow security-
governance exception. A registered change to `security/threat-model.json` or
`scripts/validate-threat-model*.mjs` cannot complete coordination validation
with a free-form review note. `coordination:validate` requires a JSON receipt
whose `kind` is `independent-security-review`, reviewer is `gpt-6.1-sol` at
`xhigh`, outcome is `approved`, and `commitSha` is the exact candidate HEAD;
the receipt also carries a non-empty summary and ISO `reviewedAt` timestamp.
`coordination:finish` checks that same receipt against the landed commit,
including for a removed lane finished from another checkout. CI
validates the manifest and mappings, but does not manufacture this review
receipt. Coordination remains optional for ordinary work.

## Emulator rows

Never share a configured row between worktrees. Select one complete free row
atomically, then use its generated ignored configuration for every emulator
command:

```bash
npm run emulators:configure -- auto
npm run emulators
npm run dev:emulators
npm run test:rules
```

The configure command checks all Firebase ports plus Vite while holding the
coordination lock. With `auto` it takes the lowest row that no other worktree
has reserved, that is not known to be unusable, and whose ports are all free.
A port counts as taken when `lsof` lists a listener or when something accepts
a connection on `127.0.0.1` or `::1`, because `lsof` cannot see every process.
The output names each unusable or listening row it passed over and the port
that blocked it, for example `Skipped emulator slot 1: port 5174 is already
listening.` Row 6 is never chosen automatically: Node `fetch` refuses its
Functions port 5061 and Hosting port 5060. Do not scan first and select later, mix rows, or release a
reservation owned by another worktree. A configured row stays unavailable while
its worktree exists, even if no process is listening. Every configure run,
`auto` or an explicit slot, first prunes each row whose worktree directory is
gone and prints `Pruned emulator slot N: its worktree … no longer exists.`
`coordination:begin`, `coordination:amend` and `coordination:claim` also drop such rows when they
write the registry. A row is dropped only when its worktree path reports
`ENOENT` and no live process reserves it; a path it cannot check keeps its row.
Rerunning configure in a worktree that already holds a row regenerates that
row's files: an explicit slot keeps the row, and `auto` keeps it too while its
ports are free. To give back the row of a worktree that still exists, such as
a finished lane kept on disk, run
`npm run emulators:configure -- release`, or
`npm run emulators:configure -- release --worktree <path>` for another
finished checkout. Release refuses while emulators started from that worktree
are still running, and removes that worktree's generated
`firebase.local.json` and `.env.emulators.local`. Never release the row of a
worktree whose owner is still working. A
failed configure step returns only the row it created, restores the worktree's
displaced row when that slot is still free, and restores only the local files
it replaced. For a specific free row,
use `npm run emulators:configure -- <slot 0-14>` only after checking the whole
row; an explicit slot skips the unusable-row exclusion, so do not pick row 6. The wrapper that creates a process reservation owns its teardown and must
forward signals only to its own child process group.

The repository provides these complete rows; each row increments every port by
10. Auth, Functions, Firestore, Firestore WebSocket, Hosting, UI, Hub, Logging,
Eventarc, Cloud Tasks and Vite are kept together. The Functions emulator starts
Eventarc and Cloud Tasks itself, so a row that omitted them would bind their
shared defaults (9299 and 9499) and collide with every other row:

| Slot | Auth | Functions | Firestore | Firestore WS | Hosting | UI | Hub | Logging | Eventarc | Tasks | Vite |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 9099 | 5001 | 8080 | 9300 | 5000 | 4000 | 4400 | 4600 | 9299 | 9499 | 5173 |
| 1 | 9109 | 5011 | 8090 | 9310 | 5010 | 4010 | 4410 | 4610 | 9309 | 9509 | 5174 |
| 2 | 9119 | 5021 | 8100 | 9320 | 5020 | 4020 | 4420 | 4620 | 9319 | 9519 | 5175 |
| 3 | 9129 | 5031 | 8110 | 9330 | 5030 | 4030 | 4430 | 4630 | 9329 | 9529 | 5176 |
| 4 | 9139 | 5041 | 8120 | 9340 | 5040 | 4040 | 4440 | 4640 | 9339 | 9539 | 5177 |
| 5 | 9149 | 5051 | 8130 | 9350 | 5050 | 4050 | 4450 | 4650 | 9349 | 9549 | 5178 |
| 6 | 9159 | 5061 | 8140 | 9360 | 5060 | 4060 | 4460 | 4660 | 9359 | 9559 | 5179 |
| 7 | 9169 | 5071 | 8150 | 9370 | 5070 | 4070 | 4470 | 4670 | 9369 | 9569 | 5180 |
| 8 | 9179 | 5081 | 8160 | 9380 | 5080 | 4080 | 4480 | 4680 | 9379 | 9579 | 5181 |
| 9 | 9189 | 5091 | 8170 | 9390 | 5090 | 4090 | 4490 | 4690 | 9389 | 9589 | 5182 |
| 10 | 9199 | 5101 | 8180 | 9400 | 5100 | 4100 | 4500 | 4700 | 9399 | 9599 | 5183 |
| 11 | 9209 | 5111 | 8190 | 9410 | 5110 | 4110 | 4510 | 4710 | 9409 | 9609 | 5184 |
| 12 | 9219 | 5121 | 8200 | 9420 | 5120 | 4120 | 4520 | 4720 | 9419 | 9619 | 5185 |
| 13 | 9229 | 5131 | 8210 | 9430 | 5130 | 4130 | 4530 | 4730 | 9429 | 9629 | 5186 |
| 14 | 9239 | 5141 | 8220 | 9440 | 5140 | 4140 | 4540 | 4740 | 9439 | 9639 | 5187 |

Before a manually selected row, verify every port with
`lsof -nP -iTCP:<port> -sTCP:LISTEN`. Do not commit port-only configuration.
A `firebase.local.json` written before the Eventarc and Cloud Tasks columns
existed has neither port; rerun `npm run emulators:configure -- <your slot>`
in that worktree before its next emulator start.

### Emulators in cloud sessions

The full local stack (`npm run emulators`: Auth, Functions, Firestore,
Hosting and the UI) starts on a developer Mac. CI runs only the three
Firestore-only PC10.1 native proofs (`npm run test:pc10-1:emulator`) on
GitHub's Ubuntu runner, and only when Functions change. The stack is not proven
in a Claude Code cloud session: there `npm run emulators` has failed with
`Unable to parse JSON ... 'upstream r...'`, most likely a network-proxy reply
where firebase-tools expected a download or API response, so agents could
start only the Firestore emulator. Until a cloud
environment proves the stack, the supported path is:

1. In a cloud session, run only the Firestore-only native proofs: the runners
   that pass `--only firestore` to `emulators:exec`, start their own Firestore
   emulator and call the compiled callables in process. They are
   `scripts/test-command-receipt`, `test-pc06-fleet-groups`,
   `test-pc06-gorgoneion-support`, `test-pc06-jump-system`,
   `test-pc06-maintenance-refuel`, `test-pc06-mission-transaction`,
   `test-pc06-scout-taxi`, `test-pc06-starlight-refuel`,
   `test-pc06-voyage-host-sync`, `test-pc06-voyage-maintenance`,
   `test-pc10-1-candidate-discovery`, `test-pc10-1-explorer-discovery`,
   `test-pc10-1-fieldwork-reload-reconnect`, `test-pc10-1-scientist-proof`,
   `test-pc10-2-attack-scrap`, `test-pc10-2-boa-reclamation`,
   `test-pc10-2-wing-mission`, `test-pc10-3-mission-privacy`,
   `test-pc10-6-nebula` and `test-pc10-scientist-fieldwork` (each
   `.emulator.mjs`). Other `scripts/test-pc10-*` runners are not
   Firestore-only: `test-pc10-3-projection-reconnect` and
   `test-pc10-3-stale-actions` start Auth and Functions, and the runners built
   on `pc10-3-reconnect-harness.mjs` start the app's full local stack.
2. Run anything that needs the Functions or Auth emulator locally on a
   configured row. CI does not cover it: its native-proof step runs only
   `npm run test:pc10-1:emulator`, so pushing proves nothing about the others.
3. To try the full stack in a cloud environment, cache the emulator binaries
   in its setup script and allow the hosts the failing request names, then
   record the result here.

## Validate and land

Choose focused checks that prove the changed behavior. For documentation-only
work, review rendered Markdown, links, examples, and the final diff:

```bash
git diff --check
npm run coordination:docs
```

For code, run the relevant unit/component, rules, lint, and build checks. Risky
shared session, callable/rules, deploy, or auth changes get one independent
review with all findings returned together; the task owner repairs findings and
then runs one final appropriate validation after reconciliation with `main`.
Rerun only after a meaningful input change, a failure, or an unresolved concern.

One owner carries the change through implementation, review, commit, merge, push,
and deployment verification. A successful push is not proof of a completed production deploy;
check the workflow or live behavior separately. Do not claim capacity proof from
local tests. Product changes update version metadata and the player changelog;
tooling and docs do not.

After a landed branch is pushed, its worktree may be cleaned up when the task is
terminal, no live process uses it, no uncommitted or untracked files remain,
and no unique unmerged work would be lost. No 48-hour retention wait is needed.
Do not clean another active task or infer that a branch is disposable from age.
At closeout, deliberately remove eligible worktrees or record the retention
reason and owner. Include ignored files and live processes in the review; follow
[the safe cleanup procedure](LOCAL_STORAGE.md). The storage report never deletes.
