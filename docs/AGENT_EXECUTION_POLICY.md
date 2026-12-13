# Agent execution policy

This file extends [`AGENTS.md`](../AGENTS.md) and
[`CLAUDE.md`](../CLAUDE.md). Read it before delegating work, shaping a product
checkpoint, or preparing a release.

## Model and effort routing

Choose every agent's model and effort from the subsection for the agent tool
you are running in. Use only identifiers and effort levels exposed by the current runtime.
The [delegation](#delegation) ownership, review, escalation and halt rules
apply to every tool; only the model and effort choices differ. Where a later
section of this file names a GPT model for a role (a Luna worker, a Sol
reviewer), a session on another tool fills that role from its own subsection.

### Codex and GPT runtimes

New top-level orchestrators default to `gpt-6-astra` with medium reasoning.
Delegated workers default to `gpt-6-luna`.
Permitted subagents are GPT-6 Luna (`gpt-6-luna`), GPT-6.1 Terra
(`gpt-6.1-terra`) and GPT-6.1 Sol (`gpt-6.1-sol`).
GPT-6 Luna may use only `max` effort. GPT-6.1 Terra may use all
runtime-supported effort levels. GPT-6.1 Sol may use all runtime-supported
effort levels. Existing security-review floors and normal/fast restrictions
still apply; effort permission never waives required independent review.
Keep existing model defaults and active assignments unchanged. Existing agents
may finish current bounded assignments; apply these rules to new work and
subsequent assignments at their normal boundary.

Use `gpt-6.1-sol` for the independent risk review that `CLAUDE.md` requires
for shared session state, callable behavior (including authorization and
rules), Firestore rules, deployment/auth infrastructure, or release and
capacity evidence. Use `medium` or `high` for a narrow, well-tested review and
`xhigh` for complex authority or privacy risk. Exact threat-model receipts
still require `xhigh`. Do not run a compulsory Luna → Sol → Luna ownership
cycle.

Determine the selected model's effort ceiling from its runtime-supported and
permitted levels. GPT-6 Luna's permitted ceiling is `max`. Terra and Sol use
their highest runtime-supported effort, including `ultra` when exposed.
Being at `max` must not block Terra or Sol from increasing to supported `ultra`.
Do not impose a blanket capability ranking
between Terra and Sol.

If a Luna-owned implementation fails the same acceptance gate after two
distinct, substantive repair attempts on separate candidate commits, apply the
[delegation](#delegation) escalation or halt rules before another repair.
Preserve the failed evidence, exact commits, checkout and coordination state,
and park the previous worker's edit scope before any documented ownership
transfer.

### Claude Code

Claude Code does not expose the identifiers in the section above, so a Claude
Code session uses this subsection instead.

Set `model` and `effort` explicitly on every Agent call; this subsection is
the explicit instruction to do so. Fable is never authorized, in any version,
in any role, even for escalation. Every effort level is authorized.

Always use the newest available model in each allowed family (Opus, Sonnet,
Haiku). Today they mean Opus 5.5, Sonnet 5.5 and Haiku 5.5. When a newer
version of a family becomes available, switch to it right away, in the same
role and at the same effort, without waiting for this file or a benchmark.
Never pin an older model ID when a newer one in the same family exists; prefer
the Agent tool's `opus`, `sonnet` and `haiku` aliases, which resolve to the
newest version.

| Work | Model | Effort |
|---|---|---|
| Orchestrator (top-level session that owns the task and checkpoint) | Opus | medium |
| Default delegated work: implementation groups, repairs, tests, reconciliation | Opus | high |
| Hard bounded work (state the reason in the brief) | Opus | max |
| Independent risk review required by `CLAUDE.md` | Opus | max |
| Routine self-review or second opinion on ordinary changes | Opus | xhigh |
| Toughest problems, replacing Fable (see below) | Opus | max, fresh agents |
| Read-only search, file location, doc lookup (Explore) | Haiku | high |
| Mechanical, low-stakes, read-only lookups | Haiku or Opus | low |

Rules:

- Default delegated work to `model: "opus"`, `effort: "high"`. On arena.ai
  Agent Arena, Opus 5.5 (High) outscored Sonnet 5.5 at lower median cost per
  task (September 2026 snapshot).
- Opus 5.5 (Max) ranks #1 on Agent Arena at about four times the cost of High;
  use it deliberately. The independent reviewer is never the implementer.
- After a failed attempt, raise effort one level (high → xhigh → max) as
  [delegation](#delegation) requires. A failed test with an obvious fix is
  progress, not a failure to escalate on.
- Haiku never writes code, reviews changes or makes decisions; its Agent Arena
  score is not distinguishable from zero.
- Sonnet is not a default. Use it only if the user sets a cost cap that Opus
  at high cannot meet.
- Never use `model: "fable"` or any Fable version. Do not use
  `subagent_type: "fork"` as a route to Fable: forks inherit the parent model,
  so never fork from a Fable session.
- When a newer model ships, adopt it immediately, then check
  <https://arena.ai/leaderboard/agent>. If its ranking or cost changes which
  family or effort wins a role, update this table with the snapshot date.

**Opus max escalation (the Fable replacement).** Opus 5.5 (Max) ranks above
Fable 5.1 (Max) on Agent Arena for about the same cost per task, so the top
tier restructures the work instead of changing model. It is the stronger
permitted route when an Opus max attempt made a substantive diagnosis and
repair, both failed, and no credible next step remains, or when the user asks
for it.

1. Start a fresh agent (not a fork) with `model: "opus"`, `effort: "max"`. Its
   brief gives the goal, what was tried, what failed, the observed evidence
   and file and log pointers: facts, not the failed hypothesis as a
   conclusion.
2. Only if that fails, run two fresh Opus max agents in parallel from
   different angles, such as one reasoning from the spec and first principles
   and one building a minimal reproduction and bisecting. The orchestrator,
   or a third Opus max agent, reconciles them and picks one path.
3. Before step 2, tell the user in one line why it is needed and the rough
   cost, about 9 to 13 times a single Opus high task. This is a heads-up, not
   an approval request.
4. If step 2 fails, halt, preserve the evidence and report the blocker. Do not
   loop and do not substitute Fable.

Record the model, effort, failure evidence, reason and any ownership transfer
for each escalation, as [delegation](#delegation) requires.

Benchmark snapshot: arena.ai Agent Arena, 2026-11-04. Opus 5.5 (Max) #1,
20.14%, $6.79 per task; Sonnet 5.5 (Max) #3, 15.42%, $3.86; Fable 5.1 (Max)
#5, 13.86%, $6.39; Haiku 5.5 (High) #28, 0.62%, $0.08.

## Delegation

Use a fresh subagent for each distinct task unless the previous worker's context
is genuinely required. Before spawning, preserve any needed findings, decisions,
remaining work, and evidence, then close finished or unused subagents owned by
this task through supported close operations. Keep active or user-owned workers
and transcripts intact. If the available tools cannot close a subagent, report
that limitation rather than claiming it was closed.

Workers own their task-specific documentation reading and code investigation.
The orchestrator uses their findings and evidence, inspecting source only for
a concrete decision or blocker. Let active workers encounter routine guidance
updates at their next normal boundary; interrupt only for a material effect on
their current work.

Escalate only after actual lack of progress or a material failure: a
substantive diagnosis and an attempted repair failed and no credible next step
remains. After a task fails, increase effort when a higher runtime-supported level is
available for that permitted model. Deliberate test-first RED is expected
evidence, not a failed implementation attempt.

After repeated or looping failures, halt identical blind reruns and perform
bounded diagnosis, then select a task-appropriate stronger permitted model
route. Record the actual runtime-supported model and effort, failure evidence,
reason and ownership transfer. Each tool's
[routing subsection](#model-and-effort-routing) sets its effort ceilings and
stronger routes.
If neither a higher permitted effort nor a task-appropriate stronger approved
available model route remains, halt the loop, preserve evidence and report the
blocker instead of claiming escalation.

### Checkpoint ownership and implementation groups

**Latest owner correction, 2026-10-03:** the top-level orchestrator thread
receiving the user's request is the task and checkpoint owner. This supersedes
the earlier coordinator-to-delegated-owner handoff. Do not delegate ownership
of the whole checkpoint or add a child coordinator. The orchestrator owns
priorities, architecture, all acceptances, integration, required independent
review, final validation, merge, push, deployment verification and the user
handoff. It may implement directly and delegate bounded, complete behavior
groups; a worker's implementation ownership does not transfer checkpoint
accountability or release ownership.

Owner instruction, 2026-09-30: use one checkpoint owner accountable for every
assigned prompt's acceptance, integration, and release; separate Luna workers at max
for independent implementation groups; and independent Sol review for
shared-state and authority changes. Accountability does not mean the checkpoint
owner implements the whole checkpoint serially.

Before implementation, record a concrete grouping of the assigned prompts by
shared behavior and dependencies, with bounded worker briefs, acceptance
criteria, separate checkouts, shared-file boundaries, and integration handoffs.
Dispatch the independent groups to separate Luna workers at max as capacity permits.
Do not default to one worker per prompt: catalog boundaries can divide one
transaction, lifecycle, or authorization contract. Keep tightly coupled work
together and explain dependencies that require sequential work. Workers carry
their groups through implementation, repairs, and focused validation; the
checkpoint owner reconciles shared seams, tracks every acceptance and proof
gap, and owns the single release. This does not add child coordinators.

Obtain independent Sol review of the reconciled shared-state and authority
changes under the risk rules in `CLAUDE.md`. Review findings return to the
responsible implementation owner. Preserve test-first commits, exact-candidate
validation, authenticated local/emulator gameplay proof, and the fixed completion target.
The October 2 owner correction makes this the future repository-wide standard;
production-GM gameplay is not a closure dependency. Retain functional checks,
independent review, CI and production deployment; prepared scenes alone do not
prove gameplay and historical evidence labels remain intact.
Use the currently authorized model versions and efforts; this structure does
not authorize a model excluded by higher-priority working agreements.

### Orchestrator ownership and worker handbacks

Workers carry their bounded groups through implementation, focused verification,
self-review and ordinary repairs. They return exact commits, evidence, unresolved
acceptances, resource state and a concrete integration handoff to the orchestrator.
The orchestrator reconciles shared seams, obtains required independent review,
repairs remaining integration gaps and completes the one release. It performs
useful owner work while independent workers run; it waits at a genuine dependency
boundary with a clear next action. Avoid routine polling, small-update relays
and duplicate investigation. Keep explicit collaboration messages to the
canonical parent for requested checkpoints, blockers, approval needs and material
changes; ordinary commentary does not replace those messages. Do not create
coordinator goals.

When an in-progress checkpoint has a delegated owner, preserve its active work
and obtain one concise handback at a safe boundary. Return checkpoint and release
ownership to the orchestrator; turn any continuing implementation into a bounded
worker assignment with exact remaining scope and shared-file boundaries. Do not
restart completed work or create a replacement coordinator. Existing workers may
finish their current bounded assignments; this transition is not a new default
delegation pattern.

### Parent-only dependency handoff

When progress requires a parent-only action, send an explicit collaboration
message to the canonical parent path named in the dispatch. Include the
actionable blocker, preserved checkout/commit and evidence, exact intervention
requested, and useful work that can continue. Commentary or a final response
alone is not a parent handoff. A delivered message is not an acknowledged
handoff.

Before parking for that dependency, obtain the parent's acknowledgement. The
parent acknowledges receipt, triages the request, and either owns the action
with a concrete next step or explicitly returns it to the worker. It promptly
reports any required user action or unresolved decision instead of silently
leaving a received blocker unattended. The worker records who owns the next
action and the resume condition, then parks without heartbeat chatter.

If acknowledgement is missing, use one long interruptible wait and one bounded
follow-up that repeats the actionable request. Continue independent authorized
work where possible; otherwise record the state as awaiting acknowledgement,
not an accepted handoff. Do not busy-poll, repeatedly resend, or infer receipt
from silence. Include this communication contract, the canonical parent path,
and expected acknowledgement in future worker dispatches. Keep optional,
non-actionable progress quiet.

### Ownership lessons from the PC06 audit

The [PC06 owner audit](PC06_OWNER_AUDIT.md) informs complete behavior briefs,
integration boundaries, acceptance accounting and risk review. Its historical
recommendation to delegate broad ownership to Sol 6.1 is superseded by the
2026-10-03 orchestrator-ownership correction. Luna remains useful for bounded
coding groups at max; Sol 6.1 may handle a bounded complex implementation
or justified diagnosis. Neither is an extra checkpoint owner. The implementation
owner cannot provide their own independent risk review.

Delegate complete behavior groups with agreed request/reply/projection contracts
and an integration acceptance check where feasible. Do not reserve every adapter,
UI, route, and shared seam to one owner while producing disconnected leaf work.
Keep conflicting shared-file edits with one owner, but finish and integrate a
coherent group before opening more dependent leaves. A worker's green focused
tests do not establish a green reconciled candidate or a shipped acceptance.

Close answered requests explicitly and do not keep revalidating them. Recheck
current ancestry before merging or cherry-picking a returned branch. Resolve
catalog rows by their explicit prompt ID, not their ordinal storage key. Keep
one current acceptance matrix with implemented, connected, tested, reviewed,
deployed, and live-proof gaps; reuse ordinary task documentation, not a new
measurement system or universal gate. Record ownership transfer, preserve all
work, and give the successor exact remaining seams and active worker boundaries.


## Mandatory functional test-first; proportional test scope

Owner correction, 2026-10-08: every functional change requires a meaningful
test run observed RED before implementation, followed by implementation and
GREEN. This includes repairs and interactive layout, visibility, defaults,
parsers and provider behavior. Risk determines test selection, execution
breadth and regression depth; it never permits implementation-first for
low-risk functionality. Choose the smallest affected consumer/transition or
rendered check that can discriminate the defect, and retain the actual failure.
Pure prose/documentation uses consistency review. Preserve separate test-first
commits and valid small-cohort evidence; do not turn this into a blanket full
suite, every-state or all-account matrix. A later base-versus-fixed failure
validates a guard retrospectively but does not establish test-first chronology.
Report missing contemporaneous evidence honestly and hold unvalidated
functionality from release. This correction supersedes contrary earlier rules.

### Test economy and retirement

Evaluate testing improvements by time to a playable build, including execution
and maintenance. During ordinary self-review, consolidate or retire checks that
duplicate retained protection or unnecessarily pin internal implementation,
explaining the surviving coverage for actual requirements. Preserve meaningful
gameplay, privacy and authorization protection and the mandatory rendered
typography gate. Deliberate retirement is separate from removing an existing
test to make a failure pass.

Future gameplay proof uses normal authenticated local/emulator native, HTTP/UI
and rules paths; prepared scenes alone do not establish behavior. Keep local
tests, gameplay, rendered QA, CI, production deployment and actual production
behavior distinct. Independent risk review, CI and deployment remain required;
production-GM gameplay is not a closure prerequisite.

### Subagent briefs for functional changes

Every brief that asks a subagent for a functional change names the `tdd` skill
(`mattpocock-skills:tdd` in Claude Code) and the agreed seams, and the subagent
reads `tests.md` and `mocking.md` before its first test. This applies to
review-fix, follow-up and integration briefs as much as to first
implementation, and a subagent whose brief omits the skill still uses it. The
orchestrator takes the seams from the ticket or agrees them before dispatch; a
subagent that finds them missing or wrong asks its parent instead of choosing
its own. Loading a skill returns only its `SKILL.md`; the two companion files
sit beside it in the skill's base directory. Name skills, never a versioned or
tool-specific install path.

Dispatch every implementer with the committed
[implementer brief](IMPLEMENTER_BRIEF.md), adding only the ticket, branch slug,
base branch, evidence-file path and any line the task changes. It carries setup, test-first,
checks and the capped handback, whose full evidence goes to a file outside
the checkout.

## Routine responsive UI acceptance

For every UI change, map each affected risk to a concrete consumer test or
rendered review of the actual final build. Routine acceptance includes narrow
mobile widths, long titles/labels/values, enlarged text, and loading/error/empty
states plus keyboard/focus wherever those conditions affect the changed UI.
Assert no unintended horizontal overflow or clipped controls/text; preserve
readable primary text and hierarchy. Keep content inset for safe areas without
insetting a background meant to reach the screen edges.

Choose a small representative set from those risks, not every combination or
all actors/accounts. Independent typography review inspects actual painted
fonts/fallback, hierarchy and readability alongside computed size, weight and
line height; a matching CSS family string alone is insufficient. Include at
least one targeted broken-path/negative control showing a new regression guard
catches the original issue. Keep observed failing evidence and distinguish
implemented assertions, rendered inspections, guidance-only requirements and
remaining gaps in the handback. TDD protects the paths its tests actually
exercise; a final-state fixture or helper assertion cannot prove a consumer
transition, emitted build or pixel contract.

A rendered contrast check reads computed colours in the page as strings and
hands them to `scripts/render-contrast.mjs` (#686). It reads `rgb()` and
`rgba()` in comma and space forms (`rgb(r g b / a)`), `color(srgb …)` with or
without alpha, hex tokens and `transparent`, and throws on any other syntax.
A colour object whose channels or alpha are not numbers in range is refused the
same way, and so is a ratio that is not a finite number: `NaN < 4.5` is false,
so a NaN would pass. A change to that module is listed for a not-a-weakening
review, like a change to an existing test. It composites translucent text and
background layers over the nearest opaque ground and returns the WCAG ratio.

A render check measures text with `measureContrast(page, measure)`: its own
`page.evaluate` calls `globalThis.renderContrastSample(element)` on each text
element. The sampler reports what the ground is made of, and the module decides
how to read it:

- **From the background colours** when they are the whole ground.
- **From screenshot pixels**, with every glyph hidden, when they are not: a
  background image, an inset shadow, a backdrop filter or a clip on the ground,
  an outer ancestor's positioned `::before` or `::after`, an SVG, or a painted
  element that is not an ancestor at the text or its ground (a border, an
  outline, a ghost slab, a part-line patch), or text it could not hit-test on
  screen. Hit testing forces `pointer-events` on, so a pass-through overlay
  such as the cycle transmission counts. The module scrolls the text into
  view, in the window and in any panel that scrolls it, and puts the page
  back afterwards. It reads only within the line boxes of the element's own
  text, never the boxes of a checkbox, field or bordered heading inside it
  (#686 round 5). Where the line height is below the font's own height, each
  run of text is trimmed to its line box, so the divider of the record beside
  it is not read as its ground (0.6.3). A nested enabled button, select or text area is sampled as
  its own text, and a native select is read inside its rounded corners.
  Paint that lies over the text is read through: the glyphs are drawn in two
  sentinel colours to find where they are fully covered, and the text's own
  colour is recovered there; an ancestor's own `::before` or `::after` drawn
  over the text is read through the same way. A line that another painted
  element covers anywhere in its box, such as a pinned ticker over a tall
  notice at 200% text or a header bar's edge over a line's top, is
  centred on its own and read once clear; a line still covered once centred is
  refused, naming what covers it: a player cannot read the text there either
  (0.6.3). An overlay faded to opacity 0 paints nothing and covers nothing.
  WebKit screenshots leave a backdrop filter out, so in WebKit that ground is
  read unfiltered and the reading notes it.
- **Refused** ("ground unreadable") when neither can read it: opacity, a filter
  or a blend mode on the text or an ancestor changes the text as well as its
  ground, and a mask hides an unknown part of both. So does any ground paint
  that hiding the glyphs changes, compared node by node, with the frame held
  first (#686 review B1). Since 0.6.3 the glyphs are
  hidden through their fill colour alone, so paint drawn from the text colour
  (`currentColor`), whether background, border, outline, SVG fill or stroke,
  or a `::first-line` or `::first-letter` ground, stays and is read: before,
  hiding set `color: transparent`, which erased it. Text covered by
  another painted element is refused as above, and so is a sample with no text
  of its own and no nested control to read. After each screenshot the module
  checks that the text is still where it was found and that nothing painted
  has come to lie over it; a line something now covers, such as an error
  notice that came up while it was read, is centred clear of it or refused,
  like any covered line. Text read through paint is read again if its content
  changes between the glyph screenshots, as a ticking countdown does, or if its
  glyphs were not drawn as set when a screenshot was taken. A reading through
  paint that comes out lower than the ground's own reading is read once more
  from fresh screenshots and the second reading is kept, so something over the
  glyphs for one screenshot alone is not read as the text; the dropped reading
  is named in the view's pixel reasons. A pixel reading below 4.5:1 is read
  again, up to three readings, until two in a row agree within 0.1, and the
  lower of those two is kept; a ground that never reads the same twice in a
  row is refused, not passed. Every reading taken and the one kept are named
  in the view's pixel reasons. If the page replaces the text and sampling it again finds none, the text is refused.
  Text the page moves (the
  console's landmark follow scrolls its heading back for up to 15 s after a
  route mounts) is placed again with the glyphs kept hidden; text it replaces
  (a panel that re-renders) is sampled again by the render's own sampling.
  Once one run of moves lasts 16 s the text is refused rather than read at its
  old place (0.6.3).

Each reading returns `contrastMethods`: how many samples were read from the
layers and how many from pixels, with the reasons for each pixel reading. A
render that waits for an overlay to go, or reads text alone where it rests,
asks the page with `renderContrastAbove(element)` and `paintedAbove` in the
same evaluate that samples the text.

A view that measured no text fails, unless it declares `textless: true` on
purpose with a `textlessReason`, which the module requires. Before review N10
it scored Infinity and passed.

A check never parses a colour or computes luminance itself.
`src/renderContrastGuard.test.ts` fails on any of these in `scripts/` or
`tests/`:

- an inline colour regex or `RegExp` string;
- a slice-and-split or digit-scraping parser;
- a luminance function under any name;
- the WCAG constants or offset, the sRGB gamma or luma weights, including an
  offset split across lines;
- a comma-separated channel capture, or `textContrast` or `groundBehind`
  called directly instead of through `measureContrast`;
- a sample object forged without the page sampler, or a textless view
  without its reason.

It also fails a script that reads a computed `color`, `backgroundColor`, a
border or outline colour, or another colour property (through the page or the
DevTools protocol), or reads pixels, without importing the module. A script that only records a
colour as a fact goes on the guard's record-only list with its reason. In 0.6.0
a digit-scraping parser read a `color(srgb …)` ground as near-black and passed
6.34:1 for a real 4.39:1.

When a lane migrates a check to a new reading, it runs the check before and
after. The before-run uses a separate clean checkout at the base, never the
lane's own worktree mid-migration (#685 review N11):

```bash
primary="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"
git -C "$primary" worktree add --detach "$primary/../dow-worktrees/before-<lane>" origin/<base>
```

The first line finds the primary checkout, so the command works from it or
from a lane worktree.

Its evidence must record `worktreeClean: true`. A before verdict from a dirty
tree does not count; rerun it. A verdict that changes is reported, not
adjusted.

## Browser tooling for UI proof

For browser UI work, first inspect the browser tools and documentation actually
available in the current environment, then choose the browser from the
subsection for the agent tool you are running in, the same way
[model and effort routing](#model-and-effort-routing) is split. Use another
browser only for a concrete unmet capability, required engine or
authentication-context isolation, or verified unavailability of the preferred
one, and record the specific reason in the handback.

### Browser for Claude Code

Use the owner's real Chrome through Claude in Chrome, where the owner's
sign-ins are.

### Browser for Codex and GPT runtimes

Prefer ChatGPT/Codex's supported built-in browser for localhost interaction and
rendered or screenshot review where it supports the needed evidence. For
ChatGPT browser specifics, consult the
[official browser guide](https://learn.chatgpt.com/docs/browser).

### Browser rules for every agent tool

Keep the task's applicable skills, acceptance semantics and authentication
actors intact, along with final-build evidence for fonts and overflow. Preserve
exact receipts, original deadlines and strict cleanup. Run existing mandatory
engine-specific harnesses unchanged; do not add adapters or alter acceptance.
A separate profile alone proves neither four isolated Firebase Auth contexts
nor independence from shared browser-runtime claims. Before launch, verify
current ownership and the exact scope of each shared browser/runtime claim. At
handback, confirm this task's browser and owned descendants have stopped,
release only its resources, and record any incomplete cleanup.

Preserve required tool, OS and security confirmations and prior denials.
Enabling full CDP or changing security-sensitive settings requires the mandated
authorization. Never use native Codex or another route to bypass a denial. Do
not add generic confirmation or review machinery.


## Batched PC releases

When dependencies permit, implement and run focused checks while an upstream
release settles. Reconcile onto its settled result before finalizing release
metadata and validation; avoid full gates on a candidate still awaiting rebase.

Treat one product checkpoint as one release candidate. Finish and reconcile all
scoped implementation, regression repairs, release metadata, local risk gates,
and required independent review before starting CI. Do not open a separate PR
or CI cycle for each subchange. The local gates include every native proof the
reconciled candidate affects, rerun or waived as
[native proofs a change affects](#native-proofs-a-change-affects) requires.

Prefer one exact-candidate CI and deployment run for the whole checkpoint. Run
CI again only when a failed gate, a production-only finding, or a materially
changed final candidate requires it. Evidence that can exist only after
deployment may use one final closeout documentation candidate.

Owner clarification, 2026-09-30: aim for one reconciled candidate CI run plus
required exact-main deployment checks, not one CI run per worker or prompt.
Workers hand back local commits and focused evidence without opening their own
CI/release cycles. Before a CI-triggering push, integrate the whole scoped
checkpoint, local repairs, release metadata, current main, and required review.
Batch related fixes before the next push and avoid duplicate manual runs when
the push already triggered CI. Record the concrete reason for each rerun,
including an upstream change that invalidates prior evidence. This is not a hard
run cap: do not skip gates, weaken performance budgets, reuse stale approval,
or suppress required exact-main deployment validation to reduce the count.
Schedule unrelated policy or documentation follow-ups after the active release
unless they directly unblock it or the user explicitly requests them now.

While an owner or CI run is active, wait for a meaningful completion, blocker,
or requested checkpoint. Use a long interruptible wait with a clear owner and
resume path. Do not loop through short status polls or send updates that only
say the work is still running.

### Draft integration PR

Lane branches merge into an `integration/release-*` branch without a pull
request, and CI runs only on pull requests. At the integration branch's first
lane merge, the coordinator opens a draft PR from it into `main`, so that merge
and every later one runs CI `verify` (#684). The draft carries no closing
keywords and is never auto-merged: no native auto-merge and no `automerge`
label. CI auto-fix monitoring also stays off for the draft, so a repair never
lands on the integration branch outside a lane. The release PR remains the
landing PR.

Before the next lane merges, the coordinator reads the `verify` result of the
last merge. CI path filters on a pull request compare the whole PR with
`main`, so once the draft holds any code change every later merge runs
`verify`, a Markdown-only merge included. A red `verify` is traced to the merge that caused it and
routed to the lane whose merge caused it as that lane's next round, before its
work reaches a release branch. The coordinator closes the draft when the release
PR lands.

CI concurrency cancels an in-progress `verify` when a newer push arrives. Since
0.6.4 an earlier merge head's `verify` then shows failed, "Verification
incomplete", with its jobs listed `cancelled`; that is a cancellation, not a red
to route. Merges that land faster than a run therefore get no verdict of their own; only the
last one runs to the end. The coordinator handles this as follows:

- **Green:** the cumulative result covers every merge it includes.
- **Red:** before the release branch is cut, the coordinator traces it to its
  merge:
  1. Pause lane merges: a rerun joins the draft's concurrency group, so it
     cancels a run in progress there, or is cancelled by the next push.
  2. Rerun the cancelled run of each earlier merge head the red run covered,
     oldest first, until one goes red. Use `gh run rerun <run-id>`; a rerun
     keeps its own commit.
  3. If GitHub no longer offers the rerun, run the failing step locally on a
     clean detached checkout at that head instead.
  4. Route that merge's lane as above.
- **Recording:** for every merge, the release record names the run that gave
  its verdict, its own or the cumulative one.


## CI verify time limit

CI `verify` is the required check in the `main` ruleset, and Deploy reuses its
tested-tree record. Since 0.6.4 (#530) its steps run in three jobs at once
(`.github/workflows/ci.yml`):

- `verify-core` runs every verification step except the large-text check and
  the ticker smoke, with an 80-minute limit;
- `verify-large-text` runs the console large-text rendered check on a web build
  made the way `verify-core` makes the one it uploads, with 60 minutes;
- `verify-ticker` runs the browser ticker smoke, with 40 minutes.

`verify` waits for all three. It always runs, because a job skipped by its
condition would count as passed, and it passes only when all three passed on
the tree it checked out. Only then does it record that tree for Deploy. Its own
limit is 10 minutes, since waiting does not count. `src/releasePipeline.test.ts`
keeps `verify-core` between 80 and 90 minutes and gives every job a bound. Each
of the old job's 50 steps (46 named, 4 unnamed) has exactly one home, unchanged
except that the ticker browser install moved with the smoke and `verify-core`
keeps a render-only browser install.

The limit was 60 minutes until 0.6.3 and 80 from then.

- **0.6.2:** on the public runners, its passing run took 3,091 s of steps.
- **0.6.3 integration branch:** its steps took 3,613 s, and the run was
  cancelled at 60 minutes. The PC10.1 native proofs, the render baselines and
  the uploads were never reached, so a full run was at least about 3,750 s
  (63 minutes).
- **Where the time went:** against 0.6.2, the console large-text check grew
  359 s, unit tests about 120 s, the computed-style typography gate 47 s, rules
  about 35 s and Functions about 32 s.
- **0.6.3 release run:** it passed in 3,098 s. The large-text check took 1,372 s
  of that and the ticker smoke 817 s.

Split, `verify` is expected to report in about 25 to 30 minutes. The large-text
job sets that time: its check took 1,204 to 1,563 s, and setup and the build add
about two minutes. `verify-core` takes about 15 to 22 minutes and
`verify-ticker` about 14. The release record replaces this estimate with the
first green split run's timings.

`verify` always runs, so a cancelled or timed-out job makes it fail with
"Verification incomplete" instead of showing cancelled. Its gate log lists each
job's result. A job listed `cancelled` was superseded, cancelled or reached its
time limit: re-run it, or raise a limit it reached. It is not a defect to route.
A cancelled or incomplete `verify` is never a pass.

## Closeout after turning on auto-merge

PR monitoring wakes a session only for failures, conflicts and review comments,
so a green merge and deploy wake nobody. Once auto-merge is on for a PR, the
fallback `automerge` label is on it, or turning on auto-merge merged it at
once, schedule one wake-up of this session for the expected CI plus deploy
time, about 75 minutes:

- Pull request `verify` took about 52 to 63 minutes before 0.6.4 split it, and is
  expected to take about 25 to 30 minutes split
  ([CI verify time limit](#ci-verify-time-limit)).
- Deploy then reuses that verification for an identical tree or runs it again.
  The `deploy` job of the last four push Deploys before 0.6.4 took about 30 to
  40 minutes, so CI plus a reusing Deploy fits in the 75 minutes. A Deploy that
  verifies again needs about 80 to 100 minutes; if the first wake-up finds it
  still running, schedule the one more wake-up described below. The
  [PC04 baseline](CHECKPOINT_RELEASE_LEARNINGS.md#pc04-measured-baseline) had
  its Firebase step at about 12 minutes for 129 Functions.
- Release 0.5.85 took 71 minutes from its last push to a finished Deploy.

On waking, check the merge and the Deploy run. A merge by auto-merge or by
the owner starts a `push` Deploy run on the merge commit; a merge by the label
workflow starts an `after_automerge` dispatch. If neither started, dispatch
Deploy with `after_automerge=true`, because a plain dispatch is a manual full
deployment. Then do the verified closeout:
check the deployed behavior, close tickets through the
[tracker](agents/issue-tracker.md) and run
[automatic branch closeout](LOCAL_STORAGE.md#automatic-branch-closeout). If a
run is still going, schedule one more wake-up for its remaining time; if that
one still finds it running, report it as a blocker. Two scheduled wake-ups at
most keep this a long wait, within the
[no-polling rule](WORKTREE_COORDINATION.md#optional-coordination). Failures
reach the session through PR monitoring, so the session learns the outcome
itself and never asks the owner to report CI results.

## Release versioning

Every player-facing release follows the version and changelog rule in
[`CLAUDE.md`](../CLAUDE.md#landing-and-release). Never append one task's note
to another version entry. Derive the visible build reference from package
metadata rather than hardcoding a version in source, tests, or docs.

- `npm run release:rebump`: run during `git merge origin/main` on a player-facing branch to freeze main's top changelog entry under its version, move this branch's note to a new top entry, bump to the next version and keep the CI fingerprint valid.
- `npm run ci:fingerprint`: checks the supported CI fingerprint in `scripts/local-ci-handoff.mjs`; add `-- --write` to record it after a reviewed CI contract change (version-only bumps leave it unchanged).

Patch versions stop at `99`: after `0.x.99`, increment the minor version and
reset the patch to zero (`0.3.99` → `0.4.0`). Never issue `0.x.100` or higher.
If an existing release has already exceeded that limit, use the next minor
version with patch zero for the next release; preserve published release history.

Only the product owner authorizes `0.9.x` and `1.0.0`. A `1.0.0` release
requires the complete 20-player set, an end-to-end gameplay loop, and a clear
implemented game end; role count or placeholder screens alone do not qualify.
Release notes should include the completed/total prompt percentage from the
catalog snapshot used for that release, without turning the percentage into a
second roadmap authority.

## Independent typography review for final releases

Owner instruction, 2026-10-08: every final product checkpoint release and
equivalent release requires a typography reviewer independent of the
implementer. Review the actual final built candidate, identify its commit and
build artifact, and compare it with the intended typography contract and
previous released build. Automated typography checks do not substitute for this
review. Recheck affected evidence if the reviewed candidate materially changes.

Inspect the actual resolved/rendered font (including platform fallback or font
load failure), computed family, size, weight and line height, readability,
wrapping and overflow. Use representative relevant viewports and states,
including changed controls, dialogs/portals and recovery screens when affected.
Choose the smallest useful configuration set; do not expand into a full actor
or account matrix. For a global font report, sample shared chrome plus distinct
font/inheritance paths across the app, and compare base/candidate CSS and assets.
Record the baseline, exact artifact, platform, states, viewport/window sizes,
findings, evidence and what was not checked. An inaccessible runtime is an
unresolved review gap, not a pass inferred from unit, inference or source tests.
Fix actionable typography findings and obtain the affected independent review
before publication.

## Worktrees and cleanup

Use a separate non-`main` branch or worktree. Inspect `coordination:status`
when shared session, callable, rules, deployment, authentication, release, or
emulator resources may overlap. Preserve other tasks' reservations and keep a
shaped milestone's scope frozen; route unrelated work to a later candidate.

Run `npm run storage:status` before adding checkouts or dependencies. At
completion follow [`LOCAL_STORAGE.md`](LOCAL_STORAGE.md): remove eligible
worktrees after the task is terminal, or record the exact preservation reason
and owner. Preserve active or parked work, unique commits, local files, and
dependencies shared by other checkouts. Never force-delete a worktree.

## October 8 owner correction: observed RED, risk-based breadth

Every functional change requires meaningful observed RED before implementation,
then GREEN. Risk chooses tests, execution breadth and regression depth, not
implementation-first permission. Interactive layout/visibility/defaults/parsers/
provider features are functional; pure prose/docs may use consistency review.
Existing imported patches retain honest historical evidence; never rewrite
history or claim retrospective validation was contemporaneous RED. Flag gaps
separately from actual behavior acceptance and use the minimum actors per claim.
No blanket full-suite or account matrix is required by this correction.


## Proof tooling and progress reports

Before allocating a gameplay runtime, use the [proof-tooling guide](agents/proof-tooling.md)
to run the bounded preflight and distinguish authoritative reads from projection
waits. Consult the same guide when testing a callable's fresh actions and exact
receipt replay after actor or vessel availability changes. A preflight establishes
runner readiness; gameplay acceptance still requires the appropriate authenticated
path.

When reporting checkpoint progress, distinguish catalog completion from scoped
implementation, accepted gameplay evidence, and remaining release gates. State
counts with their denominators and evidence class; code written or tests passing
do not establish acceptance. Keep the catalog as the completion authority rather
than creating another persisted status tracker.

Base an ETA on the remaining paths and gates and state the assumptions behind the
range. After a repeated runner failure, give the next measurable milestone and
revise the estimate after that milestone succeeds. Avoid renewing an unchanged
time range while its assumptions are failing.

### Native proofs a change affects

CI runs only the three Firestore-only PC10.1 native proofs
(`npm run test:pc10-1:emulator`), and only when Functions change; every other
native emulator proof is local. For a change to Functions, Firestore
rules or configuration, or a proof runner, run
`npm run proofs:affected -- <base>`, with `<base>` the branch the change lands
on (normally `origin/main`). The [proof-tooling guide](agents/proof-tooling.md#native-proofs-a-change-affects)
explains how it maps runners to the callables they call and the projections
they read.

- **Independent risk review.** The brief for a review that `CLAUDE.md` requires
  includes the `npm run lane:evidence -- <base>` block for the reviewed
  candidate, which carries this command's output ([lane evidence](#lane-evidence)).
  The reviewer reports a missing block, or one from an older head, as a
  finding. The reviewer checks
  that each listed runner was rerun on the candidate or waived with a reason,
  and reports an unlisted runner the change can reach as a finding. An
  unlisted runner is not waived by its absence, and every entry the command
  prints under "Not analysed — must rerun or waive", "Emulator proofs with no
  runner found", "Not analysed" or "Client files not analysed" needs the same
  rerun or waiver.
- **Release.** Before starting candidate CI, the owner runs it against
  `origin/main` on the reconciled candidate. The release record gives a rerun
  result (session or run id) or a waiver and reason for each listed runner,
  each proof under "Emulator proofs with no runner found", and each runner an
  entry under "Not analysed — must rerun or waive", "Not analysed" or "Client
  files not analysed" can reach. A runner the change can reach through a shape
  the command neither traces nor prints needs the same record, whether or not
  the guide lists that shape. A runner rerun on an earlier candidate counts
  only if no later change it is listed for or can reach landed after that run.

Implementers put the list in their evidence file, inside the lane evidence
block; the owner decides reruns.

### Lane evidence

`npm run lane:evidence -- <base>` prints a lane's mechanical evidence as one
block and exits 1 if any section fails (`scripts/lane-evidence.mjs`, #685). It
reads the diff and the commits from the merge base of `<base>` and `HEAD`:

- **proofs:affected:** the command's own report; it fails if the command errors.
- **Private source seven-word runs:** runs of seven or more words that the added
  lines or the commit messages share with the private source library. It prints
  where each run is and its length, never its words. The library path is local
  configuration and is never committed: `--library <dir>` (or
  `--library=<dir>`), then `DOW_PRIVATE_SOURCE_LIBRARY`, then
  `git config dow.privateSourceLibrary`. With none configured, as in CI, the
  section is SKIPPED with the reason. A configured library that is missing or
  that it cannot read fails. A library file or folder it cannot read is
  counted, with the reason, but never named, and the section fails. This
  keeps private file names and the library's location out of handbacks.
  The command refuses an option it does not know.
- **Commit messages:** closing keywords and attribution lines.
- **`git diff --check`:** whitespace errors, working tree included.
- **Existing tests modified:** each test file that existed at the merge base and
  that a lane commit changes, counting `scripts/render-contrast.mjs` as a test
  file because every migrated contrast check depends on it. A test-only commit is listed for a
  not-a-weakening review. A commit that also changes a non-test file fails,
  because an existing test never changes in the code commit it covers. Merge
  commits are left out.

The closing RESULT line names every SKIPPED section, as in
`RESULT: PASS, 1 SKIPPED (private source 7-word runs)`; a skipped check is an
open item, not a pass. Every implementer handback and every independent risk
review brief carries the block for the candidate's head. A reviewer reports a missing lane:evidence block
as a finding, and judges each listed test-only change for weakening.

### Heavy runs share a local limit

Parallel lanes on one machine time each other out when they all start heavy
suites at once. A heavy run is a full `npm test`, `test:functions`,
`test:rules`, a browser gate or render check, or a native runner; focused
Vitest runs of a few files are not. Start each heavy run through the one
committed command, in a single call:

```bash
node scripts/heavy-run.mjs --label "<lane> <what>" -- <command> [args...]
```

- **What it does.** It takes a free slot (two by default), waits while the
  one-minute load is 8 or more, runs the command at niceness 19 (the lowest
  priority) with no standard input, and removes its own slot when the command
  passes, fails or cannot start (exit 127), or when it is interrupted (SIGINT,
  SIGTERM or SIGHUP). It exits with the command's own code, or 128 plus the
  signal number. Don't poll `uptime` or `sleep` by hand.
- **Missing files.** Before it takes a slot, it checks that the command
  exists (a path, or a program on the `PATH`), every argument that names a
  script file (a word with a `/` ending `.sh`, `.mjs`, `.cjs`, `.js`, `.ts` or
  `.mts`, including words inside a quoted shell string), and every
  `--requires <file>` (repeatable). An argument that is an existing file
  counts whole, so a script path holding a space (such as a checkout under
  `Minimal Viable Product`) runs; only an argument that is not a file is
  split into words. A missing one prints "exit 127, not a test result" with
  the paths and exits 127 without taking a slot. In 0.6.2 two release-wrapper
  runs exited 127 on a script path that did not exist in that checkout, which
  read like test failures; before 0.6.4 a script path holding a space did the
  same.
- **Waiting in turn.** Waiters are served first in, first out: each waiter
  leaves a `waiting-…` ticket, named after its process, beside the slots and
  takes a slot only when no earlier live waiter is ahead of it. A waiter whose
  process has gone is passed over and its ticket removed, even if it never
  wrote its owner line. While it waits, the command logs each ticket ahead and
  each slot's `owner` line, and whether that process is still running,
  whenever that changes.
- **Workers stop with the run.** The command runs in its own process group.
  An interrupt is passed to the whole group, and once the command exits any
  worker it left behind in that group is stopped (SIGTERM, then SIGKILL after
  a grace period) before the slot is released. A child that starts its own
  group, such as `firebase emulators:exec`, Vite or a Playwright browser, is
  outside it: heavy-run cannot see it, so the runner's own handlers must stop
  it. The slot's `owner` line names the group, and a waiter reports whether
  that group still has processes.
- **Where the slots live.** By default in `heavy-slots` inside the
  repository's common Git folder, which every worktree shares. A release that
  keeps its slots elsewhere sets `DOW_HEAVY_SLOTS_DIR` (or `--slots-dir`) for
  every lane, so every lane counts against the same limit. `--slots`,
  `--max-load` and `--poll-seconds` (or `DOW_HEAVY_SLOTS` and
  `DOW_HEAVY_MAX_LOAD`) change the defaults.
- **Long runs.** In an agent tool with a command time limit, run the whole
  command in the background and wait for it to finish; never split taking
  and releasing a slot across calls.
- **Other lanes' slots.** The command never removes another lane's slot.
  Only a killed process (SIGKILL) leaves a slot behind; its `owner` file names
  the label, start time, process and that process's start time, and a waiter
  logs it as "not running". Report such a slot, or one held far longer than
  its run could take, to the coordinator, who reclaims it; never remove it
  yourself.

## Acceptance-loop recovery

When acceptance or capture fails repeatedly without new discriminating evidence,
break the loop in order: **halt** the affected loop; **preserve** the exact
candidate/source, failed result and earned evidence; **return** only this task's
runtime and resources through their safe cleanup path; run an actual
retrospective in a fresh, focused context when supported; **admit** only the
smallest substantiated work already authorized or explicitly approved;
**implement** it with the required skills and complete independent review; then
**resume** only with explicit focused checks, a concrete next command, a bounded
plan and legitimate fresh resource ownership. A longer rerun does not replace
fast discrimination. Carry applicable human exceptions and their evidence into
the implementer/reviewer brief.
