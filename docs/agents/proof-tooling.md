# Proof tooling

Read this when preparing an allocated local proof, choosing an authority read,
testing a callable's fresh action and exact retry, or finding the native proofs
a change affects. Use the existing runner
for that behavior; its source defines its cohort, deadlines and evidence.
The [execution policy](../AGENT_EXECUTION_POLICY.md) owns authorization, review,
test-first work and acceptance. [Worktree coordination](../WORKTREE_COORDINATION.md)
owns shared resources and emulator rows.
For browser UI proof, follow the
[browser tooling policy](../AGENT_EXECUTION_POLICY.md#browser-tooling-for-ui-proof)
for tool choice, evidence and resource handback.

## Preflight commands

Run the cheap source contracts before allocating a gameplay runtime:

```bash
npm run test:proof-preflight
```

For Red Alert controls or their proof selectors, also run the actual-component
Playwright smoke (install the locked Playwright Chromium browser if needed):

```bash
npx playwright install chromium
npm run test:proof-redalert-browser
```

CI runs the source preflight after dependency installation and the browser smoke
under its existing unit-risk profile, including the exact-main verification path.
The smoke exercises DOM selection with inert service ports and blocked network;
it does not establish authenticated gameplay, layout or deployment behavior.

Before a long Base, Capybara or Station rehearsal, also run the PC10 consumer
regressions (PT2). The source preflight already includes the Capybara
population-alert binding and the Station source reinspection contracts:

```bash
npm run test:pc10-base-proofs           # Base source contracts
npm run test:pc10-base-proofs:browser   # Base, population-alert and endgame Continue mounted checks
```

CI runs the first beside the preflight and the second under the unit-risk
profile. A failure stops the affected long run until it is repaired. These are
source and mounted consumer checks, not native gameplay proof.

A browser harness `scripts/NAME.browser.test.mjs` keeps its esbuild options and
inert ports in `scripts/NAME.proof-bundle.mjs`. The unit suite bundles every one
of them without a browser (`node scripts/proof-port-bundles.mjs` runs the same
check), so a port missing an export its component now imports fails locally.

## Native proofs a change affects

CI runs only three native emulator proofs, the Firestore-only PC10.1 runners
in `npm run test:pc10-1:emulator` (`test-pc10-scientist-fieldwork`,
`test-pc10-1-candidate-discovery` and `test-pc10-1-fieldwork-reload-reconnect`),
and only when the change touches Functions. Every other native proof runs only
when someone runs it locally, so a server change can break one without any
signal (#628 stalled the sparse Base proof's attack). List the runners a change
can affect:

```bash
npm run proofs:affected -- origin/main   # or the branch the change lands on
npm run proofs:affected -- origin/main --json
```

It compares the working tree with the merge base of `<base>` and `HEAD`
(untracked files are not included) and prints each affected runner with its
reasons, then the changed callables, projection path segments and Functions
modules. A runner is `scripts/**/test-*.emulator.mjs`, an HTTP runner
`scripts/test-*-http.mjs`, `functions/src/**/*.emulator.test.ts` or
`companion/**/*.emulator.mjs`. A top-level script built on the shared session
factory `createPc07AuthenticatedSession` (directly or through a module it
imports) is a runner too, whatever its name, unless another script imports it:
such as `test-pc08-union-shuttle-proof.mjs`, `test-pc07-normal-ui.mjs`,
`pc09-p-station-producer-auth-proof.mjs` and the `prompt-596-*` renders. The
factory clears the cycle 1 briefing by default, so a briefing change lists them
all. A wrapper runner that starts Vitest with a config (such as
`test-pc10-3-projection-reconnect` with its `tests/reconnect/**/*.emulator.test.ts`)
owns the proof files the config's literal `include` names. The local modules
the runner and those proof files import count as part of it: scripts (such as
`pc10-3-reconnect-harness.mjs`), `.ts` harnesses and the `src/` client modules
they reach, relatively or through `@/`. A runner is listed when:

- **calls X**: it names a changed callable `X` as a whole word. Runners drive
  callables by name (`S.accepted(role, 'getWolfRangeActionChoice', …)`,
  `require('../functions/lib/index.js').jumpShip`). A callable is changed when
  an edited top-level declaration in `functions/src` reaches its export in
  `functions/src/index.ts` through the declarations that use it, in any module
  and through imports. An edit confined to rows of a table keyed by callable
  name, such as `ACTION_ADMISSION`, changes only those rows' callables, plus
  any code that enumerates the whole table (`Object.keys(ACTION_ADMISSION)`,
  `Object.values`, `Object.entries`, `for … in`), such as the command-receipt
  cases.
- **reads S**: a string or template literal in it names Firestore path segment
  `S`, and a changed declaration may write a path with that segment. A write is
  a reference given to `set`, `update`, `create`, `delete` or `add`, passed
  to any call that is not a read (`get`, `where` and similar), or named by the
  `reference` of a write plan (`{ kind: 'update', reference, fields }`);
  variables, reference helpers such as `navigationStateRef` and path-string
  helpers such as `db.doc(choicePath(id))` are followed. So are a helper built
  from another, a module-level string constant, a reference helper called by
  bare name with
  its path as an argument (`doc(db, inboxPath(id))`), a helper that names one
  segment inside a template (`` `sessions/${id}/${recordsCollection(kind)}` ``),
  a local function or `map` that returns references, and each side of a
  fallback (`??`, `||`, `?:`) that resolves. A fallback with one side that
  resolves to nothing, such as `` input.receiptPath ?? `sessions/…` ``, is
  traced through the other side and also printed below. A changed declaration
  also writes what the helpers it calls by bare name write, in any module,
  transitively; a helper called through a property is not followed (see the
  blind spots).
  Code that only reads a path does not mark it changed. `sessions`, `players`,
  `current` and `serverState` are too common to name a projection and are left
  out; the `serverState` document id (`navigation`, `pdfEscortWing`) is kept.
- **loads M**: it imports or requires a changed Functions module directly, from
  source or as compiled `functions/lib/M.js`.
- **changed F**: the runner, a proof file it owns, or a module either imports
  changed.
- **every runner**: `firestore.rules`, `firestore.indexes.json`,
  `firebase.json` or the Functions package or TypeScript configuration changed.

The analysis prefers listing too many runners to missing one: a name that only
collides with a local variable still counts. A write it recognises but cannot
trace, and a changed file it cannot analyse, it prints under the headings
below, and each of those needs a rerun or a waiver by hand. The known blind
spots after them are neither traced nor printed, and the list may not be
complete. When nothing is traced but
something is printed, the runner list reads "none traced" and points to it:

- **Not analysed — must rerun or waive**: each entry names the changed
  declaration and its file.
  - A write whose reference resolves to nothing: a `.doc()` or `.collection()`
    path such as `db.doc(p.deck)`; a snapshot's `seat.ref`; a reference
    parameter or list element (`tx.update(holder, …)`, `ref.set(…)`); or a
    bare-name helper whose return and arguments name no path
    (`doc(db, input.path)`).
  - A write whose path is only partly resolved: one side of a fallback resolves
    to nothing, as `input.receiptPath` does in `commandReceipt`. Its callers
    name their own receipt collections, which the tool does not follow.
  - A changed scheduler or trigger export (`onSchedule`, `onDocumentWritten`,
    `onTaskDispatched` and similar, directly or through up to three factories)
    that writes a `sessions` or `players` document, which no runner calls by
    name and whose segments name no projection.

- **Emulator proofs with no runner found**: an `*.emulator.*` proof file that
  is not a runner and that no wrapper's Vitest `include` names.
- **Not analysed**: a changed file outside the Functions graph and every
  runner's imports, such as a harness or configuration script.
- **Client files not analysed**: changed `src/` files no runner imports. Judge
  runners with browser members (the Vite app calls callables the runner never
  names) against them. A server change that changes a callable prints the same
  browser-member reminder.

Known blind spots, which the command neither traces nor prints:

- A callable whose name a runner builds at run time is not matched.
- A script outside the runner names above that reaches the emulators without
  the session factory (its own `fetch` to a callable URL) is not a runner.
- A reference built inside a callback handed to another function (such as
  `(path) => db.doc(path)`) is not seen as a write.
- An unresolved reference is printed only in a write's reference position: the
  first argument of a writer named `tx`, `txn`, `transaction`, `batch`,
  `writeBatch`, `bulkWriter`, `writer` or `writes`, or a parameter typed
  `Transaction`, `WriteBatch`, `BulkWriter` or `DomainWriter`; or, as the
  receiver or first argument of `set`, `update`, `create`, `delete` or `add`, a
  reference that is `x.ref`, named `ref`, `…Ref` or `…Reference`, or a
  parameter typed `DocumentReference` or `CollectionReference`. A write outside
  those names and types, such as `w.set(target, …)`, is dropped when it does
  not resolve. Types are read from parameter annotations only, so a local
  variable such as `const t: Transaction = input.transaction` counts only by
  its name. The guard is a naming convention, not a type check: a writer with
  an unlisted name and an untyped reference, such as
  `runTransaction(async (t) => t.set(target, …))`, slips through.
- A write method other than those five, such as
  `db.recursiveDelete(session.ref)`, is not seen as a write.
- A path whose only literal segments are `sessions`, `players`, `current` or
  `serverState`, with the collection named by a parameter or property
  (`` `sessions/${id}/${kind}/${x}` ``), counts as a structural write. It is
  printed only for a scheduler or trigger. The same holds for a collection
  named inside a template span by a local constant, an inline condition or an
  inline fallback: `` `sessions/${s}/${c}/${x}` `` with
  `const c = 'alphaRecords'` in the function,
  `${kind === 'a' ? 'alphaRecords' : 'betaRecords'}` or
  `${input.c ?? 'alphaRecords'}`. Inside a span only a helper call and a
  module-level constant are traced.
- A write helper called through a property, such as
  `helpers.record(tx, s, id)` or the one-line wrappers in
  `functions/src/index.ts` that call `awayMissionLifecycleCallables.…(request)`
  or `candidateCallables.…(request)`, is not followed. Editing only the caller
  lists its callable but neither traces nor prints what the helper writes. A
  change to the helper object or its factory marks that declaration, whose
  writes are then visited.
- A scheduler or trigger built through more than three factories is treated as
  a callable.

An unlisted runner is therefore not waived: if the change can reach it, rerun
it or record a waiver with a reason like any listed one.

Rerun every listed runner on the candidate, or waive it with a reason (for
example, its only reason is a path segment the change writes in a document the
runner never reads). The [execution policy](../AGENT_EXECUTION_POLICY.md#native-proofs-a-change-affects)
says where the list and each rerun or waiver are recorded.

## Runtime plan and return

Reuse these existing tools rather than copying their implementation into a
new invocation. This page adds guidance, not automation or a new evidence schema.

| Existing tool | Already automated | Owner still checks |
| --- | --- | --- |
| `npm run storage:status`, `npm run coordination:status` | Read-only storage and host-wide ownership inventory. | The assigned checkout, current permission, and whether another owner still needs its resources. |
| `npm run emulators:configure -- auto` | Atomically selects and configures a complete free row. | The run is authorized and its commands use that same configuration. This command allocates resources. |
| [run-emulator-command.mjs](../../scripts/run-emulator-command.mjs) | Reserves wrapper ports, records its child, forwards signals to its owned child group and releases its process reservation on return. | All owned descendants, including separately launched browsers/admin helpers, have stopped; all allocated ports are free before releasing the configured row. Wrapper exit alone is insufficient. |
| [proofRuntimeFromViteSource / validateProofRuntime](../../scripts/pc10-full-game-demo-proof-helpers.mjs) | Checks the served Vite project and Auth/Functions/Firestore emulator ports against the supplied loopback demo plan. | The expected plan belongs to this allocation and matches the source and compiled Functions actually loaded. |
| [runProofTestCommand `runtime` / inspectOwnedRuntime](../../scripts/proof-test-invocation.mjs) | After teardown, inspects only the run's recorded processes (with start identity), their descendants/process group and allocated ports. Prints a short summary with the original result and writes scoped detail to `runtime-return-*.json` beside the log. Missing ownership, a failed probe or unwritten evidence is never a clean return. `--inspect-runtime RECORD.json` checks a saved emulator reservation; live record PIDs without identity stay ambiguous. | The run recorded every separately launched helper and allocated port. It never stops processes or releases reservations: the owner resolves foreign or ambiguous entries. |
| [PC11 launchPlan / checkServedEnvironment](../../scripts/qualification/pc11-launch.mjs) | Builds a PC11-specific plan and validates served local-GM settings. Its allocated launcher records source/index bindings, bounds work and teardown, checks its recorded service ports and releases configuration on clean return. | PC11's cohort and budget fit the requested claim. Extra processes/ports and the complete imported Functions artifact tree are covered by the run's evidence. This is not a generic PC10 launcher. |

The PC11 source-only path creates neither runtime nor evidence directory:

```bash
node scripts/qualification/pc11-launch.mjs --check --gm-only \
  --project demo-pc11-source-check --evidence /tmp/pc11-source-check
```

For an allocated run, keep one plan and one final return record in its existing
report. Before launch, bind the absolute checkout, commit and clean/dirty status;
the actual compiled Functions files, including imported modules; the
demo project, complete row and any extra owned ports; served browser environment;
wrapper/child ownership; and the original work/cleanup deadline. Record actual
process IDs when each child starts. An index hash
alone does not bind imported artifacts. Reuse the runner's existing fields and
add only missing facts needed for this run. A source-only plan grants no allocation.

Freeze those source/runtime inputs until the owner receives the strict return.
On success, failure or cancellation, retain the primary result, close owned
browsers and helpers, stop the owned service groups, and verify the recorded
descendants and listeners are absent. Release only this run's reservations and
configuration after those checks. Record the stop time, remaining resources and
any incomplete cleanup. Let the owner resolve a remaining resource before reuse;
do not treat the next available row as proof that the last run returned cleanly.

Diagnostic instrumentation binds a separate artifact/hash and earns diagnostic
evidence only. Restore and verify the candidate's artifacts before an acceptance
run. Keep failed attempts failed, and distinguish process return, source tests,
mounted fixtures and authenticated gameplay in the existing report.

## Point reads and projection waits

Choose the read from the consumer's claim, not from a method's name or metadata.
`fromCache: false` and `hasPendingWrites: false` do not by themselves establish
that a snapshot includes a particular just-committed change.

| Consumer needs | Contract |
| --- | --- |
| One authoritative inspection after an action/denial | Bind the exact entitled document and original actor/session/role/group/lease. Use the proved server read path within the existing deadline, then recheck the original authority and document shape. An error, late result or contradictory state remains a failure. |
| A mounted projection to catch up | Keep the existing bounded waiter. Return only after its exact expected marker/revision and current identity/hydration/SDK/berth conditions hold. An older matching-scope projection remains pending; it gains no action or acceptance credit. |

The integration-only boarding repair is a concrete example of the first row.
At published source `dbc5da69`, `readCurrentWolfAttackFromServer` in
[pc10-two-browser-gameplay.mjs](../../scripts/pc10-two-browser-gameplay.mjs)
still uses `getDocFromServer`. Candidate `8fcf0c9f` changes its browser SDK read
to `runTransaction(database, tx => tx.get(exactReference), { maxAttempts: 1 })`
and bounds the outstanding evaluation by the original deadline. The transaction
callback reads only: it uses the selected normal GM Auth client, the exact current
attack document, no writes, no application retry or cache fallback, and unchanged
authority/metadata/shape checks. This is a candidate implementation example, not
a released generic strong-read API or permission to read private GM data.

An existing exact-marker waiter can already handle an old snapshot safely.
The integration Nebula own-player waiter, for example, accepts only the expected
code, outcome **and cycle**, then requires the actual loss rendering and locks.
An older marker is pending within its original bound. That source assessment
did not establish a defect or justify replacing its read with a transaction.

For navigation, capture the original document, UID, profile, session, role/group/
seat, server generation and mounted hydration/SDK state before the transition.
Exercise the actual listener → ordinary App resume → accepted hydration ordering.
The App owns any retry; the proof observes it. A parsed HTTP200 reply alone is
not current SDK authority. Keep a withdrawn intermediate epoch unqualified only
where the actual consumer proves normal recovery inside the original deadline;
changed scope, failed/late resume or unmatched final generation remains terminal.

## Fresh-action and exact-replay tests

Extend the callable's existing handler/transaction fixture. Useful published
examples are [Highwall mining](../../functions/src/highwallMiningCallable.test.ts),
[Boa recycling](../../functions/src/boaRecyclingCallable.test.ts) and
[Hummingbird harvest](../../functions/src/hummingbirdHarvestCallable.test.ts).
Use the real callable consumer and its transaction reads, not a duplicate guard
or a fixture starting only in the final accepted state.

| Case | Required observation |
| --- | --- |
| Current authorized fresh action | Its ordinary effect commits once with the source cost, revision and any natural random result. |
| Fresh action after actor disposition, authoritative home-vessel settlement or current-host settlement | Reject before an effect write, resource spend or random draw. Cover each applicable scope; a current host can differ from the actor's home vessel. |
| State changes after preflight but before the effect transaction | Re-read the authoritative documents inside that transaction and reject the fresh effect. Use the fixture's existing transaction boundary to inject the transition. |
| Exact committed receipt retried after settlement/control or cycle changes | Authenticate the same entitled actor, recover the exact matching receipt before fresh-action availability checks, and return the original domain result without another write, cost or random draw. |
| Foreign actor/scope, altered payload/request fingerprint or malformed receipt | Reject; a replay label or known request ID does not bypass authorization or exact receipt matching. |

Apply only the cases the callable's source contract supports; an uncommitted
pending roll is not an already committed allocation receipt. Preserve privacy,
client-write denials and the original server-owned transaction boundary. Observe
the discriminating behavioral RED before implementation, retain its test-only
commit, then implement and run the affected focused suites.

The October 16 candidate repairs `ac8b9c31` (tests) → `6bd9d6a5` (source) applied
this pattern to Highwall, Boa mission reclamation and Hummingbird allocation:
seven intended RED failures, then 92/92 focused callable tests and a Functions
production TypeScript check. These are candidate mocked-handler results, not
released behavior, emulator/Rules proof or native gameplay. Reuse the contract
and existing fixtures; do not import the candidate's unpublished modules or
require its test count as a new release gate.

## Dice preconditions in native runners

Random results stay on the server: no client, runner or emulator-only seam
chooses or seeds a die. When a runner's later claims need a dice outcome (the
Capybara surviving its first attack, open fighter slots after combat), use
[`scripts/dice-precondition-retry.mjs`](../../scripts/dice-precondition-retry.mjs).
The runner throws `DicePreconditionMiss` with the dice it saw before it asserts
any claim that needs the outcome. The helper records that attempt as
"precondition not met" and starts a fresh session, up to a cap the runner
states. A failed claim ends the run at once, and a run whose attempts all miss
fails. Each claim is asserted only on the attempt that meets the precondition.

- In-process attempts (`retryOnDicePreconditionMiss`) suit an HTTP runner whose
  per-session state is small, such as `test-pc09-aftermath-branches-http.mjs`,
  which lists its attempts in its evidence's `attempts`.
- Fresh child processes (`retryInFreshProcesses`) suit runners that hold
  browsers or start a whole emulator row, such as
  `test-pc09-composed-attack-http.mjs` and `test-pc10-8-capybara.emulator.mjs`.
  The child writes its miss to the file the parent names, so only this
  attempt's own miss is retried. Attempts are listed in
  `dice-precondition-attempts.json` beside the runner's evidence.

Throw each miss just before the first step that needs the outcome, so every
claim that does not need it still runs on that attempt. Keep the decision between
a miss and a failure in a pure, unit-tested function, such as
`ordinaryBranchBlockers` in `scripts/pc09-aftermath-proof.mjs` or the rules in
[`scripts/runner-dice-preconditions.mjs`](../../scripts/runner-dice-preconditions.mjs).
Docking, windows, stores, actors and wiring are never dice. The one exception is
a ration shortfall that only an attack's Storage damage caused
(`fullRationsLostToStorageDamage`). Check a server count the dice decide against
the locked dice before calling it a miss, as `fighterCountDrift` does. The proof
preflight runs these tests.

A missed attempt's failure files move into `attempt-N-precondition-not-met/`
beside the evidence, so a passing attempt never sits next to a stale failure. A
failed child's own message appears in its attempt entry.

Waive nothing for a miss: report every attempt, with its dice, in the release
record. A run that needs several attempts, or never meets its precondition, is a
reason to look for a defect that only makes the outcome rarer.
