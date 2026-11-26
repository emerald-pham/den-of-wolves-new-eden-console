# Den of Wolves: New Eden — Unofficial Companion Console

An in-person companion console for running *Den of Wolves: New Eden*. It
provides shared sessions, player stations, GM controls, ship and shuttle
consoles, and a live fleet display backed by server-authoritative Firebase state.

> Unofficial and unaffiliated. Fan project.

Live deployment: [dow-new-eden-console.web.app](https://dow-new-eden-console.web.app/)

## Status and documentation

The game is under staged development. GitHub issues are the mutable authority
for every open prompt, brief and refinement, owning both its definition and its
tracking state, using the sanitized
[crosswalk](docs/tracker/github-crosswalk.json). The [JSON catalog](docs/implementation-prompts.json)
and brief Markdown are offline snapshots regenerated from those issues; the
catalog also retains completion history, dependencies and release evidence. Its generated Markdown views are convenient
reading copies. Local green checks and a deployed build do not establish that
the entire game is complete.

Start with [CLAUDE.md](CLAUDE.md) for repository policy and the
[documentation map](docs/README.md) for the right contract, checkpoint or report.
The [product checkpoints](docs/PRODUCT_MILESTONES.md) own preparation and review;
the [completion plan](docs/CHECKPOINT_COMPLETION_PLAN.md) fixes their membership
and targets. The [implementation plan](docs/IMPLEMENTATION_PLAN.md) is generated
from the catalog's objectives and acceptance criteria.

For prompt readiness, `npm run coordination:dependencies -- --prompt NNN` is
read-only and creates no nonce or receipt. `NEXT` is a ready-work hint. Refresh
or update migrated issue state with `npm run prompt-tracker -- refresh` or
`npm run prompt-tracker -- update --issue NUMBER ...`; use
`npm run prompt-tracker -- export` to regenerate saved Markdown views offline.
`npm run prompt-tracker -- refresh --check` checks for stale snapshots. Ordinary
catalog consumers and CI remain offline. For definition changes, run
`npm run roadmap:generate`; `npm run roadmap:check` verifies the views. Freeze
accepted scope and queue unrelated additions.
The roadmap generator underneath is `node scripts/generate-prompt-views.mjs`.

The target is one 20-player game with up to 60 concurrent browser clients. The
normal core roster is 8–20; optional Press and GM holders do not count toward
it. [Approved deviations](docs/INTENTIONAL_DEVIATION_GUARDS.md) record the roster
policy; [capacity conclusions](docs/CAPACITY_CONCLUSIONS.md) state the measured
local envelope and remaining production limits. The
[abuse-protection handoff](docs/ABUSE_PROTECTION_HANDOFF.md) owns that workstream.

## Stack

| Layer | Choice |
|---|---|
| Build | Vite 6 |
| Language | TypeScript strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` |
| UI | React 18, Zustand |
| Shared state | Firestore Web SDK v12 modular, with live snapshots |
| Server | Cloud Functions for Firebase, 2nd gen, Node 22 |
| Routing | React Router `HashRouter` |
| Tests | Vitest, React Testing Library, Firestore rules emulator |
| Hosting | GitHub Actions → Firebase Hosting |

`HashRouter` supports deep links on the static host.
Keep TypeScript strict; do not hide errors with `any` or `@ts-expect-error`.

## Project map

```text
src/components/       shared controls and DRADIS instruments
src/data/              fleet, role, ship, and shuttle definitions
src/lib/               lazy Firebase and Firestore seams
src/routes/            route components and colocated tests
src/store/             local view state and server snapshots
src/types/             shared game and session shapes
functions/src/         callable functions and server policy helpers
firestore.rules        read model and client-write denials
tests/rules/           emulator-backed security assertions
```

Shared vessel composition belongs in [Console Architecture](docs/CONSOLE_ARCHITECTURE.md).
The [ship](docs/SHIP_TEMPLATE.md) and [shuttle](docs/SHUTTLE_TEMPLATE.md) templates
specify their respective surfaces. Printed sources stay outside this private
repository; [private source routing](docs/PRODUCT_MILESTONE_ASSUMPTIONS.md#private-source-routing)
records the private locators and routing rules. Preserve the
[rollback anchor](docs/PRESERVED_IN_AMBER.md).

## Quick start

Use Node.js 22 and npm. The root package accepts Node.js 20 or newer; Functions
target Node.js 22. The committed Firebase web configuration contains public
identifiers and needs no service-account credential for browser development.

```bash
npm ci
npm ci --prefix functions
npm run dev
```

For emulator work, select one complete free worktree row first:

```bash
npm run emulators:configure -- auto
# In separate terminals:
npm run emulators
npm run dev:emulators
```

Use that row's generated local configuration consistently. The
[coordination reference](docs/WORKTREE_COORDINATION.md#emulator-rows) owns the
port matrix, reservations and teardown rules. Coordination is optional and
protects actual shared hotspots. Never infer stale ownership from age alone.
The rules emulator requires Java; CI uses Java 21.

## Validation and security

Use focused, meaningful checks appropriate to the change:

```bash
npm test
npm run test:rules
npm run lint
npm run build
npm run build --prefix functions
```

A web build refuses to finish with `VITE_USE_EMULATORS=1` unless the project
ID is an explicit `demo-` project.

[CLAUDE.md](CLAUDE.md#testing-and-review) owns test-first, rendered QA and
independent-review requirements. Documentation uses `git diff --check` and
`npm run coordination:docs`; it does not change the product version or player
changelog. One owner carries implementation, review, repairs, validation,
merge, push and truthful deployment verification. Risk review collects all
findings; the owner repairs them in a bounded follow-up. Reconcile with current
`main` before one final appropriate validation. Rerun only after a meaningful
input changed, a failure or an unresolved concern.

Clients read entitled data and write only their own presence. Callable
Functions own claims, secrets, random results and other game mutations inside
transactions; Firestore rules deny privileged client writes. Never commit a
service-account key or App Check debug token. Production App Check, monitoring
and response guidance are in the [abuse-protection handoff](docs/ABUSE_PROTECTION_HANDOFF.md).

### GM access password

The GM access password is never stored in this repository. `loginGmAccess`
compares a SHA-256 digest of the submitted password with the server-only
Firestore document `serverConfig/gmAccess`, which Firestore rules deny to every
client. If that document is missing or malformed, every GM login is refused:
the server answers `failed-precondition`, and the app shows its generic "could
not be completed" notice. Remembered GM access already granted keeps working
until its seven-day window ends.

Choose a long random passphrase: five or six random words, or at least 20
random characters, and at most 128 characters. The digest is unsalted, so a
short or dictionary password could be guessed by anyone who sees a Firestore
export. Work out its digest on your own machine. This reads the passphrase
without echoing it or saving it to shell history; the server trims surrounding
spaces before checking, so type none:

```bash
read -rs GM_PW && printf '%s' "$GM_PW" | shasum -a 256; unset GM_PW
```

Then, in the Firebase console for `dow-new-eden-console`, go to Firestore
Database and open collection `serverConfig`, document `gmAccess`. Set its string
field `passwordSha256` to the 64 lowercase hex characters before the `-`. Never
commit or paste the password itself anywhere.

Order matters when this first ships or when the password changes:

1. Create or update `serverConfig/gmAccess` before the change that needs it
   deploys. Merging with the `automerge` label deploys straight away.
2. After deploy, check in production that the old password is refused and the
   new one is accepted.
3. If the password changed because it was exposed, delete every document in the
   `gmAccess` collection too. A digest change does not end remembered GM access,
   so this forces every GM to log in again with the new password.

## Session lifecycle

- Zustand holds local, per-browser view state only; Firestore holds shared
  authority. Snapshots land in the store and mutations go through callables.
- Persisted session snapshots render immediately, then `resumeSession` refreshes
  them from the server. Transient network failures keep the snapshot offline;
  `not-found`, `permission-denied`, and `failed-precondition` clear stale data.
- Presence heartbeats refresh every 10 seconds; the server expires a device
  after 45 seconds and releases only a seat still owned by that stale UID.
  Reconnect may reclaim an open seat, but must not overwrite a seat another
  player took.
- GM and Console are device modes, not freely selectable Firestore roles. Only
  a server-authorized `gm` may enter GM mode; Console is available to session
  members; GM Observer is read-only until its explicit write control is used.
- Disconnect queues or sends the server-aware presence update, clears local
  session/mode/route state, and returns to `/`. The visible Settings action uses
  the documented danger-red two-step confirmation.
- The authoritative session root is readable by current GMs and is never
  listable. Ordinary players and Press receive the actor-derived current-member
  callable projection; raw root reads cannot redact foreign group fields.
  Joining, resuming, seat claims, and releases remain callable and transactional.

Keep Firestore wiring in `src/lib/firestore.ts`; lazy imports protect the landing
bundle. Preserve the one-seat-per-player pointer checks, live shared snapshots,
outbox reconciliation, and bundle/dependency audits when changing this flow.

## Deployment

CI runs once for each pull request commit and never for a branch push, so a
branch has no hosted checks until its pull request is open. It selects checks by
changed paths; workflow guides and generated roadmap views can trigger
documentation verification. The main Deploy workflow selects
Firebase surfaces from the range since the last successful deployment and uses
a separate successful-verification baseline for risk checks. Documentation
alone does not require an application release; earlier undeployed changes can
still affect a later main workflow. Verify its actual result or deployed
behavior before reporting production success.

Functions deploy by name. `scripts/deployment-targets.mjs` reads the sources
at both ends of the range and selects each Function that uses, through
top-level declarations and imports, something the range changes. It also
selects an added or removed export, so the deploy creates or deletes it, and
every Function when a statement run at start-up changes. A new callable or
shared module needs no deployment edit, and a release needs no consumer audit.
A source shape it cannot attribute, such as a dynamic `import()`, stops the run
with an explanation. The pull request `deploy-targets` dry run prints why each
Function was chosen.

The [deployment setup handoff](docs/ci-deploy-setup.md) owns Workload Identity
Federation and repository variables. GitHub Actions uses short-lived
credentials. A manual deployment requires the Firebase CLI, an authenticated
session for the project in `.firebaserc`, and the clean-checkout procedure
under [When Actions minutes run out](#when-actions-minutes-run-out); never run
`npm run deploy` from a working checkout, whose `.env.local` may point the build
at the emulators.

### Merging a pull request

The repository runs on the GitHub Free plan. On a private repository that plan
offers no native auto-merge and does not enforce the `main` ruleset. The ruleset
stays in place and is enforced again automatically if the plan is upgraded.

To land a pull request into `main`, add its `automerge` label. Agents use the
label and never turn on native auto-merge. The Automerge workflow merges the
pull request with a merge commit once `verify`, `closing-keywords` and
`deploy-targets` have all passed on its head commit. It checks again when the
label is added, when a draft is marked ready, and whenever CI or PR body
finishes, so the label can go on before or after the checks. It skips drafts
and any pull request with a failed, pending or missing required check.

Before opening a pull request or editing its text, run `npm run pr:preflight -- --title TEXT --body-file PATH --base origin/BASE`, which applies the `closing-keywords` rules to the title, body file and branch commits.
Before opening a pull request or rerunning CI, run `npm run ci:minutes` for the Actions minutes left this month.

The label is only for pull requests into `main`, and it never merges the pull
requests below. Once their checks pass, the owner merges them in the GitHub web
UI, or says yes in chat for that pull request and an agent merges it with
`gh pr merge --merge` using the owner's own GitHub login, which may change
workflow files:

- a pull request into any other branch. Retargeting one to `main` keeps the
  `verify` it ran against the old base, so remove the label before retargeting;
- a pull request whose paths do not trigger CI, such as a documentation-only
  change, because it has no `verify` check;
- a pull request that adds, changes or removes a file under `.github/workflows/`,
  because the workflow token cannot be given the Workflows permission.

Never land a change by pushing to `main` directly. On GitHub Free a private
repository, as this one is, enforces no required checks, so
the label and an owner merge are the only landing paths.

A merge made by the workflow's token starts no push workflows, so Automerge then
dispatches Deploy with `after_automerge`. That run deploys like a push to `main`,
from the last deployment baseline. An ordinary dispatch from the Actions page is
still a manual full deployment, and an owner's own push to `main` still starts
Deploy directly.

The plan also gives 500 MB of Actions artifact storage per account, shared by
all of the owner's private repositories. Once it is full every upload fails, which breaks both pull request `verify` and
Deploy, so CI keeps the large rendered typography evidence only from failed
runs, for one day.

### When Actions minutes run out

The plan includes 2,000 Actions minutes a month for a private repository. The
Actions spending limit stays at the default $0, so Actions pauses instead of
billing when the minutes run out. A private repository also gets smaller hosted
runners than a public one, so pull request `verify` can run past 30 minutes and
has a 60-minute limit. Deploy skips its own verification of the merged commit
only when the pull request's CI run tested the identical tree and passed every
gate the release needs (`scripts/verification-reuse.mjs`; the log names the
reused run); otherwise, as after a manual dispatch or when `main` moved, each
merged pull request spends verification minutes twice. The typography gate is mandatory for every
player-facing deployment and a local run cannot replace it, so player-facing
releases wait for the monthly reset.

Before opening a pull request or rerunning CI, `npm run ci:minutes` reports the minutes used and left this month; without the token's `user` scope it names the owner's `gh auth refresh -h github.com -s user` step instead.

Only an urgent repair that changes nothing players see may be deployed by hand
in the meantime, and only the surfaces it touches. The owner works from a clean
checkout of the exact `origin/main` commit, never from a working checkout, whose
`.env.local` may set `VITE_USE_EMULATORS=1` and point every player at
`127.0.0.1` without App Check. Exported variables take precedence over `.env`
files, and CI builds with `VITE_CASTING_ENABLED=1`. The build refuses to
finish with the emulators on, and `deploy-firebase-surfaces.mjs` refuses a
Hosting release whose `dist` was built without that flag. The Firebase CLI must be
signed in to the project, and `gcloud` must be authenticated for it, because the
Functions capture and the deployment check call `gcloud`.

First select the targets, from the commit of the last Deploy run whose `deploy`
job succeeded to `origin/main`:

```bash
git fetch origin main
after=$(git rev-parse origin/main)
before=$(gh run list --workflow deploy.yml --branch main --status success --limit 50 \
    --json databaseId,headSha --jq '.[] | "\(.databaseId) \(.headSha)"' |
  while read -r id sha; do
    job=$(gh run view "$id" --json jobs --jq '[.jobs[] | select(.name == "deploy") | .conclusion][0] // ""')
    if [ "$job" = success ]; then echo "$sha"; break; fi
  done)
git worktree add --detach ../dow-manual-deploy "$after"
cd ../dow-manual-deploy
git diff --stat "$before" "$after"
node scripts/deployment-targets.mjs --before "$before" --verification-before "$before" \
  --after "$after" | tee ../dow-manual-targets.txt
```

Stop there unless the range holds only the urgent non-player-facing repair, the
output says `has_targets=true` and `unknown_files=[]`, and you have run the
repair's focused checks. Then deploy and verify exactly the printed selection.
`deploy-firebase-surfaces.mjs` uses the pinned Firebase CLI, named Functions and
at most ten Functions per batch:

```bash
value() { sed -n "s/^$1=//p" ../dow-manual-targets.txt; }
targets=$(value targets); deploy_only=$(value deploy_only); function_names=$(value function_names)
npm ci && npm ci --prefix functions
export VITE_USE_EMULATORS=0 VITE_CASTING_ENABLED=1
if [[ ",$targets," == *,hosting,* ]]; then npm run build; fi
verify_args=(--targets "$targets" --project dow-new-eden-console \
  --version "$(node -p "require('./package.json').version")")
if [[ -n "$function_names" ]]; then
  node scripts/verify-deployment.mjs --capture-functions "$function_names" \
    --project dow-new-eden-console --output ../dow-manual-functions.json
  verify_args+=(--function-names "$function_names" --function-revisions-file ../dow-manual-functions.json)
fi
node scripts/deploy-firebase-surfaces.mjs dow-new-eden-console "$deploy_only"
node scripts/verify-deployment.mjs "${verify_args[@]}"
```

Remove the worktree and the two `../dow-manual-*` files afterwards.

## License

This unofficial fan project is not currently offered under an open-source
license. See [LICENSE.md](LICENSE.md) for rights and third-party boundaries.
