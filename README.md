# Den of Wolves: New Eden — Unofficial Companion Console

An in-person companion console for running *Den of Wolves: New Eden*. It
provides shared sessions, player stations, GM controls, ship and shuttle
consoles, and a live fleet display backed by server-authoritative Firebase state.

> Unofficial and unaffiliated. Fan project.
>
> **You need the original game first.** Before running a session with this
> console as GM, you must own a copy of *Den of Wolves: New Eden* by John
> Keyworth (Kiwi Game Design). The console is a companion to the published
> game, not a replacement for it.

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
specify their respective surfaces. Printed sources stay outside this public
repository; [private source routing](docs/PRODUCT_MILESTONE_ASSUMPTIONS.md#private-source-routing)
records the private locators and routing rules.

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
  `not-found`, `permission-denied`, and `failed-precondition` from resume clear
  stale data. A denied or missing session listener cannot tell an expired
  member from a removed one, so it marks the view offline and the next paced
  resume decides: its refusal clears the session, its acceptance restores it.
  A refused private projection is different: the first refusal of a player's
  own brief, or a refusal of the facilitator-only setup receipt, clears that
  projection and leaves a live view live. A resume still marks the view
  connecting from cache until its reply lands, but nothing after that reply
  takes it offline again: the new connection generation is not an actor
  change, and a listener the App restarts after the reply inherits the member
  actor an earlier listener confirmed. A changed group, role, console or seat still withdraws
  freshness until the new member read confirms it (#666). A resume that began
  on a live, server-fresh view (a return to the tab) is recorded as
  `resumingLiveView` until the attempt settles. The view stays unverified, but
  the header shows Reconnecting rather than Offline, and the fleet panel stays
  mounted, keeping its draft and focus, with its commands held; once the
  resume is confirmed it re-reads its notes in place. A connect attempt waits
  at most 15 s (`RESUME_REPLY_WAIT_MS`) for its resume reply. An attempt with
  no reply by then ends: the view goes offline unless the listeners have
  already returned it live and server-fresh, the resume stays outstanding for
  the paced retry, and the abandoned call's late reply or failure is ignored.
  While resumes go unanswered the retry backs off to 16, 32, then 64 s, with
  jitter; a resume that fails fast leaves no call open and does not advance
  the back-off, and an accepted resume resets it. The first answer from the
  server after it could not be reached (a heartbeat reply or refusal, a denied
  listener, or the listeners turning live) starts one resume at the next tick
  once no attempt is in flight, without waiting out that pace and keeping the
  back-off for the resumes after it. An answer starts at most one resume per
  back-off step, so a slow server whose heartbeats only look lost keeps the
  back-off.
  A resume the server refuses for its rate limit holds that session's resumes
  until the server's retry time: a live view stays live, the resume stays
  owed, and the reconnect notice counts down to that time, when the app sends
  the reclaiming resume (#692).
  The server may still apply that call and advance the connection generation;
  the player's own snapshot carries the new generation, which is what a
  disconnect is fenced on.
- A periodic heartbeat sent from a recovering view applies its station-loss answer to that
  unverified view only when the same session and member are still shown, no session snapshot
  was accepted after it was sent, and the browser is online; an answer sent before an accepted
  snapshot is dropped (#530).
- Presence heartbeats refresh every 10 seconds; the server expires a device
  after 45 seconds and releases only a seat still owned by that stale UID,
  keeping the player's seat pointer.
- One server rule decides whether an open seat is still a returning player's,
  for `resumeSession`, `joinSession` (rejoin by code) and `refreshPresence`
  alike: the seat their own pointer names is reclaimed when it is open with no
  holder and bound to their console, and only for an ordinary player (never a
  facilitator or a player escaping a destroyed ship). A seat another player
  took is never reclaimed, and a seat the facilitator released is not
  reclaimed, because a facilitator release clears the holder's pointer whether
  or not their presence had lapsed; either sends the player to station select.
- A closed session is retained history: the client sends it no heartbeat, and
  the server's `refreshPresence` writes nothing for one and refuses a station
  claim on it.
- A console route's station entry ends when the route is left, but not on a
  React StrictMode remount (the dev server and browser proofs), which keeps
  the entry the first mount started; leaving ends only that route's own entry,
  never one a newly mounted console for the same role started. While a
  station-loss notice is up, only a station link chosen on the chooser for that
  notice is a deliberate reselect, and any other station route is sent back to
  the chooser; screens that are not stations (Roles, Brief, GM, Escape) open
  under the notice. A stale seat claim puts back the notice it replaced only
  for the same session and member.
- GM and Console are device modes, not freely selectable Firestore roles. Only
  a server-authorized `gm` may enter GM mode; Console is available to session
  members; GM Observer is read-only until its explicit write control is used.
- Disconnect queues or sends the server-aware presence update, clears local
  session/mode/route state, and returns to `/`. The visible Settings action uses
  the documented danger-red two-step confirmation.
- Leave session and Settings Disconnect both call `disconnectFromSession` with
  the connection generation, so both are a Leave. It always clears the
  replacement role. A cast player with no pending replacement and no Press
  state also loses their role, seat and console; with a pending replacement
  they keep their role and seat pointer (Leave still opens any seat they hold
  claimed), and a Press Officer's Press console is released instead. Every Leave writes the Leave marker
  `leftSessionGeneration` (the generation left at); a stale generation, a call
  with no generation and a live sibling GM tab write nothing. Only that callable
  writes it, the rules deny every client write, and `joinSession` and
  `resumeSession` clear it. `hasLeftSession` (`functions/src/actor.ts`) reads a
  record as departed only while it is disconnected and the marker equals its
  current `connectionGeneration`; a transport drop, a lapsed lease, the presence
  sweep and a released Press console never write it. Ship destruction reads it:
  a departed player holds no shuttle, so one they held parks on a living ship
  (its custody entry still names them until the facilitator reclaims it, or a
  connected printed owner reclaims or hands off the craft) or is lost with none
  (596-A11). Settings tells a shuttle holder this before they
  disconnect.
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
selects an added export, so the deploy creates it, and every Function when a
statement run at start-up changes. An export the range removes is printed as
`delete_functions`, never named for deployment: the pinned Firebase CLI refuses
to deploy a name source no longer has. Deploy deletes those Functions by name
before its named batches, and an owner's manual full deployment deletes every
Firebase-deployed Function that source no longer exports. A new callable or
shared module needs no deployment edit, and a release needs no consumer audit.
A source shape it cannot attribute, such as a dynamic `import()` or an
entrypoint that writes `exports` directly, stops the run with an explanation;
that includes a manual full deployment. The pull request `deploy-targets` dry
run prints why each Function was chosen.

Deletion comes first, so the live web release can still call a removed callable
until the release finishes: stop calling a callable one release before removing
it. If a Deploy run fails after its log shows `Deleting deployed Functions gone
from source`, re-run it, or dispatch a manual full deployment, before reverting
that removal. A later release does not re-create a Function whose source never
changed across its range, but every release that deploys Functions now fails
its verification, naming each Function source exports that production lacks.
It reads this from the production listing verification already makes.

The [deployment setup handoff](docs/ci-deploy-setup.md) owns Workload Identity
Federation and repository variables. GitHub Actions uses short-lived
credentials. A manual deployment requires the Firebase CLI, an authenticated
session for the project in `.firebaserc`, and the clean-checkout procedure
under [When Actions minutes run out](#when-actions-minutes-run-out); never run
`npm run deploy` from a working checkout, whose `.env.local` may point the build
at the emulators.

### Deploy order

Every release deploys Firestore rules and indexes first, then its named
Functions in batches, then Hosting. Neither order is safe for every rules
change, so the order fixes one and rules are written to suit it:

- **Rules accept both shapes.** A key the new Functions start writing to a
  member-readable document must already be allowed, so widen the rules' key
  allowlist in the same release; it lands before any new Function writes. Rules
  must also accept every document the old Functions write, and wrote before the
  release: do not require a field that only the new Functions write unless
  denying the old shape is the intended fail-closed reading. Otherwise treat a
  missing field as the old shape, as `audienceGroupId` and `audienceShipIds` do.
- **Narrowed member reads break open tabs.** A release that narrows what members
  may read, as #649 does for split-fleet records, denies the old client's
  queries. Pages opened before the release fail those reads until they reload,
  whatever the order. Because Hosting lands last, pages loaded while the
  Functions deploy also run the old client and fail them too. That is the
  trade chosen: the other order denies every member, old client or new, each
  document that carries a newly allowed key until the rules land. When players
  may be connected, ship narrowed client queries one release before the rules
  that require them.
- **Client parsers stay exact.** Many projection parsers, in
  `src/lib/firestore.ts` and the `src/lib/*Service.ts` readers, reject keys they
  do not know. A tab opened before a release that adds such a key rejects that
  document until it reloads. Tolerating unknown keys would change every one of
  those parsers, so they stay exact; a newer-server reload prompt is the
  smaller remedy if this proves to matter.

A failed rules deployment stops the release before any Function or Hosting
changes. A failed Function batch leaves the new rules live with mixed
Functions, which the both-shapes rule makes safe; re-run the release.

### Merging a pull request

The repository is public, on the GitHub Free plan, which enforces repository
rulesets on public repositories. The `main` ruleset requires `verify`,
`closing-keywords` and `deploy-targets` to pass. It refuses a push to `main`
unless those checks have already passed on the pushed commit, and the
repository administrator's role bypasses it. Never add a job-level `if:` to
those three jobs: GitHub counts a skipped required check as passed.

While the repository is public, land a pull request into `main` by turning on
GitHub's native auto-merge with a merge commit: run `gh pr merge --auto --merge`
with the owner's GitHub login, or use the desktop app's auto-merge switch. Turn
it on only for the final reviewed candidate, once any owner step its ticket
names is done. This overrides any standing instruction to turn auto-merge on
when a pull request opens. GitHub holds the pull request while a required check
is outstanding and merges it once they all pass on its head commit; if they
have already passed, turning on auto-merge merges it immediately. A failed
check leaves it waiting until a fix is pushed or the check is re-run. Use
auto-merge or the `automerge` label on a pull request, not both. The
repository's "Allow auto-merge" setting stays on.

If the repository becomes private again, GitHub Free stops enforcing the
ruleset and offers no native auto-merge, so `gh pr merge --auto` would merge at
once with nothing checked. Land with the `automerge` label instead.

Before opening a pull request or editing its text, run `npm run pr:preflight -- --title TEXT --body-file PATH --base origin/BASE`, which applies the `closing-keywords` rules to the title, body file and branch commits.
While the repository is private, run `npm run ci:minutes` before opening a pull request or rerunning CI, for the Actions minutes left this month.

Never turn on auto-merge for the pull requests below. Once their checks pass,
the owner merges them in the GitHub web UI, or says yes in chat for that pull
request and an agent merges it using the owner's own GitHub login:

- a pull request into any other branch. No ruleset holds it, so auto-merge
  would merge it at once. Retargeting one to `main` keeps the `verify` it ran
  against the old base, and a re-run repeats that same test, so push a commit
  or close and reopen the pull request to test it against `main`;
- a pull request from a fork, because its CI runs the fork's own copy of the
  workflows;
- a pull request whose every changed path is excluded by the `pull_request`
  paths in `.github/workflows/ci.yml`. It never gets a `verify` check, so
  auto-merge would wait forever. Some Markdown files, such as CLAUDE.md and
  this README, are not excluded and do get `verify`. Confirm on the pull
  request's checks that no `verify` exists for its head commit and that
  `closing-keywords` and `deploy-targets` passed. Only then may the
  administrator's bypass merge it, through the web UI's bypass option or
  `gh pr merge NUMBER --merge --admin --match-head-commit SHA`;
- a pull request that adds, changes or removes a file under `.github/workflows/`,
  because its own CI runs the changed workflows, which could weaken `verify`.

Without `--auto` or `--admin`, `gh pr merge --merge` refuses a pull request
into `main` that is still missing a required check.

Never land a change by pushing to `main` directly.

Auto-merge merges as the account that turned it on, so its push to `main`
starts Deploy directly, as an owner's own push does. An ordinary dispatch from
the Actions page is still a manual full deployment.

The `automerge` label and its workflow still work as a fallback. The Automerge
workflow merges a labelled pull request into `main` with a merge commit once
`verify`, `closing-keywords` and `deploy-targets` have all passed on its head
commit. It skips drafts, the pull requests listed above, and any pull request
with a failed, pending or missing required check. A merge made by the
workflow's token starts no push workflows, so Automerge then dispatches Deploy
with `after_automerge`. That run deploys like a push to `main`, from the last
deployment baseline.

The plan also gives 500 MB of Actions artifact storage per account, shared by
the owner's private repositories. GitHub's documentation does not say whether a
public repository's artifacts count against it. Once it is full every upload fails, which breaks both pull request `verify` and
Deploy, so CI keeps the large rendered typography evidence only from failed
runs, for one day.

### When Actions minutes run out

Standard GitHub-hosted runners are free and unlimited on a public repository,
so while this repository is public its runs use none of the plan's included
Actions minutes. The minutes matter only if it becomes private again. The
Actions spending limit stays at the default $0, so Actions would then pause
instead of billing when the minutes run out. The typography gate is mandatory
for every player-facing deployment and a local run cannot replace it, so
player-facing releases would then wait for the monthly reset.

A public repository also gets larger hosted runners than a private one: 4 CPUs
and 16 GB of memory on Linux, against 2 CPUs and 8 GB. On the private runners,
pull request `verify` ran past 30 minutes. On the public runners 0.6.2's
passing run took about 52 minutes and the 0.6.3 integration branch's steps 3,613 s,
past the old 60-minute limit, so `verify` now has an 80-minute limit
([CI verify time limit](docs/AGENT_EXECUTION_POLICY.md#ci-verify-time-limit)). Deploy skips its own verification of the merged commit
only when the pull request's CI run tested the identical tree and passed every
gate the release needs (`scripts/verification-reuse.mjs`; the log names the
reused run); otherwise, as after a manual dispatch or when `main` moved, each
merged pull request runs verification twice.

While the repository is private, run `npm run ci:minutes` before opening a pull request or rerunning CI. It reports the minutes used and left this month; without the token's `user` scope it names the owner's `gh auth refresh -h github.com -s user` step instead.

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
at most ten Functions per batch. It first deletes the printed `delete_functions`,
which needs an authenticated `gcloud` for the project. Keep that argument:
without it a removed callable stays live and verification still passes:

```bash
value() { sed -n "s/^$1=//p" ../dow-manual-targets.txt; }
targets=$(value targets); deploy_only=$(value deploy_only); function_names=$(value function_names)
delete_functions=$(value delete_functions)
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
node scripts/deploy-firebase-surfaces.mjs dow-new-eden-console "$deploy_only" \
  ${delete_functions:+--delete-functions "$delete_functions"}
node scripts/verify-deployment.mjs "${verify_args[@]}"
```

Remove the worktree and the two `../dow-manual-*` files afterwards.

## License

This unofficial fan project is not currently offered under an open-source
license. See [LICENSE.md](LICENSE.md) for rights and third-party boundaries.
