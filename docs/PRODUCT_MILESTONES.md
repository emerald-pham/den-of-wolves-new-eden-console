# Product playtest checkpoints

**Latest owner correction, 2026-09-28:** distribute the **293 remaining prompts
evenly across PC05–PC10**: **49 each for PC05–PC09, then 48 for PC10**.
The overall targets are **507, 556, 605, 654, 703, and 751 of 751 done**.
This supersedes both the PC05-half catch-up proposal and the PC15 extension.
Follow the literal targets and complete replacement allocation in
[Checkpoint Completion Recovery Plan](CHECKPOINT_COMPLETION_PLAN.md).
UI review and owner authorization do not waive these completion targets.
The [original route and PC01–PC04 shapes](archive/PRODUCT_CHECKPOINT_HISTORY.md)
are historical context. A presentation-only release does not complete a checkpoint.

## Current PC05–PC10 allocation summaries

The fixed allocation completes **all 751 prompts by PC10**: PC05–PC09 each
close 49 assigned IDs, and PC10 closes the final 48. These scope summaries
follow the current ID allocation in the [recovery plan](CHECKPOINT_COMPLETION_PLAN.md)
and the prompt definitions in the catalog; they do not add acceptance criteria
or change prompt status. The original UI-tour titles and dated allocations
below are historical only. In particular, the old “PC06 — Weapons and boarding
stations” title is superseded: **PC08** contains the weapons, fighter, and
opening boarding work; **PC09** completes the downstream battle results and
aftermath. PC10 carries the campaign to **751/751**.

| Checkpoint | Current assigned prompt scope | Assigned IDs | Overall done target |
|---|---|---:|---:|
| PC05 | Station readiness and onboarding; rations, maintenance, and mutiny; core jump/scouting paths; research and ECM. | 49 | 507/751 |
| PC06 | Supplemental vessel movement, repair, and cargo; jump and split-fleet mechanics; scouting, away-mission resolution, rewards, and recovery. | 49 | 556/751 |
| PC07 | Airspace and shuttle boundaries; split-fleet privacy, taxi, and rejoin; local DRADIS; Wolf-attack engine, targeting, and range foundations. | 49 | 605/751 |
| PC08 | DRADIS and shuttle presentation; weapon, missile, and fighter actions; the opening boarding path through support, deployment, defense, and damage. | 49 | 654/751 |
| PC09 | Remaining battle results and boarding aftermath, including casualties, salvage, repairs, and fighter rebuild; Wolf threats, investigation and arrest, specialist and President actions, and crisis flows. | 49 | 703/751 |
| PC10 | Specialist workspaces; Ring, Nebula, and Station outcomes; endings and debrief; Capybara integration; cross-path recovery and full-game proof. | 48 | 751/751 |

This is the owner-facing route through the unfinished Den of Wolves prompts.
The word for an owner-facing milestone is **playtest checkpoint**. Each one is
defined by **yes/no questions about the UI that the product owner may answer
by playing the app in one sitting**. These questions are an optional review
aid, not a required approval form. Explicit owner authorization accepts the
checkpoint without a completed walkthrough or written feedback. The owner may
review screen layout, labels, navigation, controls, and visible feedback and
suggest any change. Agents own gameplay rules, calculations, permissions,
privacy, persistence, and tests. They supply prepared app states and
step-by-step UI instructions; the owner does not need to inspect code, tests,
raw logs, or rule math. The M1–M13 stories and exit fixtures in
[Implementation Milestones](IMPLEMENTATION_MILESTONES.md) remain internal
engineering gates. They do not define an owner playtest checkpoint.

**Solo review access is part of every checkpoint.** Give the owner a browser
link to a clearly labeled, interactive review scene using the real app UI and
representative prepared states. It must not require twenty players, account
switching, GM privileges, or a long setup. Reuse a genuine solo path where it
covers the screens; otherwise supply an isolated review scene with synthetic
data and no live-session writes. Label simulated actions and state changes so
they cannot be mistaken for a live game. Opening the scene or returning answers
is optional once the owner explicitly authorizes the checkpoint. The scene is
for judging presentation, not evidence that multiplayer gameplay works. Agents
prove the real authorized paths and relevant multi-client behavior separately
before claiming the affected gameplay prompts complete.
The final game-completion gate includes the full-table twenty-player proof;
the owner is never responsible for recruiting or operating that table.

GitHub issues own open prompt definitions and status through the
[tracker workflow](agents/issue-tracker.md). The saved
[catalog](implementation-prompts.json) owns dependencies and decisions and
keeps completed-prompt history. The [completion plan](CHECKPOINT_COMPLETION_PLAN.md)
owns the fixed PC05–PC10 membership and targets; its documented substitution
rule governs a change to an unstarted assignment. Completed prompts remain
available as prerequisites. Historical allocations are kept in the archive.

## Autonomous execution for PC05–PC10

**Owner instruction, 2026-09-28:** the owner will be away; complete this work
without requiring their presence. This is standing authorization to shape,
implement, validate, repair, merge, push, deploy, and verify each remaining
checkpoint within its assigned scope. Do not insert another routine approval,
walkthrough, feedback, rules-ruling, or checkpoint-transition pause. Provide
solo review access and concise evidence for optional later review.

Resolve routine product and rules ambiguity from the current owner decisions
and precise authorized sources, record the chosen interpretation and its
limits, and continue. Re-evaluate historical owner-decision holds against this
standing instruction; do not perpetuate an obsolete question. Never invent
source authority or claim an unavailable gameplay path was verified. Use
normal authenticated local/emulator gameplay for future proof; do not bypass security or
copy credentials into repository files, reports, fixtures, or logs.

If a genuine access, missing-source, or higher-priority permission requirement
blocks one path, keep working on independent assigned scope. Escalate only
after useful independent work is exhausted, with the exact missing capability
and preserved resume path. An unavailable owner does not waive completion
counts, tests, independent risk review, privacy, ordinary gameplay proof,
explicit feature exclusions, or the separate 0.9.x/1.0.0 version restriction.
A blocked or interim release is never a completed checkpoint.

At a completed checkpoint boundary, record its evidence and continue to the
next assigned checkpoint under this authorization; do not wait for UI review.
Later owner feedback enters the normal bounded cooldown process.

### PC05 released — 2026-09-29

PC05 is complete in build **0.5.57** at exact main commit
`4f2cd9a8c03e8970eae5dd9ad284c855cdb2d2b7`. Its 49 assigned prompts move the
catalog to **507/751 done and 49/293 baseline closures**. The single reconciled
candidate CI run `36636882417`, exact-main deployment `36639176688`, independent
exact-candidate review, responsive release gates and ordinary authorized
production play passed. Standing authorization accepts the checkpoint; the
[PC05 report](PC05_PLAYTEST_REPORT.md) and [acceptance
matrix](PC05_ACCEPTANCE_MATRIX.md) preserve the technical and gameplay proof.
Optional later feedback follows the cooldown process while PC06 proceeds under
the same autonomous execution policy.

### PC06 shape — Vessel movement and away missions

**Authorization and target.** On 2026-09-30 the owner explicitly instructed
execution of PC06 to completion under the standing PC05–PC10 authorization.
PC05 starts this tranche at **507/751 done and 49/293 baseline closures**;
PC06 must close its fixed 49 IDs to reach **556/751 and 98/293**. Its exact
membership is the PC06 row in the [recovery plan](CHECKPOINT_COMPLETION_PLAN.md),
not the historical weapons-and-boarding title. No new PC06-specific UI
feedback or walkthrough answers were available at shaping; the allocation and
title correction in the current owner request are recorded in the docs
clarification commit.

**Problem.** The app needs one understandable route from vessel-specific
movement and resource use into group-local exploration and a complete away
mission. A successful or failed action must keep fuel, cargo, craft, chart
knowledge, private cards, mission results, and recovery tied to current server
authority. Presenting a screen or reusing an existing resolver does not prove
that the ordinary production path performs the whole operation.

**Frozen scope.** Work exactly the 49 assigned IDs, grouped here for review:

The current implementation groups, worker checkouts, shared-file boundaries,
and observed dispatch/live-access findings are recorded in the
[PC06 execution record](PC06_EXECUTION_RECORD.md).

| Product path | Fixed prompt IDs |
|---|---|
| Jump costs, transitions, blind-jump privacy, demo boundary, keyboard control, and composed scenario | 202, 210, 222, 232, 236, 241a, 259, 320, 607, 679, 020a |
| Same-table trades; optional craft repair, cargo, movement, maintenance, transit, closure, conflict, dismantling, and security-team location | 112, 238, 244, 241c, 251, 250, 352, 371, 380, 385, 378 |
| Mission eligibility, private distribution and choices, card placement, automated resolution, bonuses, results, custody, recovery, special rewards, and full playthroughs | 401, 237, 241b, 392, 393, 404, 405, 407, 408, 409, 410, 411, 412, 413, 243, 414, 415, 622, 422, 646, 334, 335 |
| Group-isolated messages/pursuit and the existing Starlight/Hummingbird scan receipts | 151, 307, 322, 323, 324 |

The printed same-table rule supports exchanging held resource tokens at one
ship's table and requires a capable shuttle to move them between tables. It
does not define digital personal inventories, baseline capture, participant
identity, consent, or retries. PC06-A9 records the chosen digital extension:
the facilitator attests the existing per-player token counts, and an exact
offer requires its recipient's consent while both active participants remain
at the same table. This does not touch shared ship stores or bypass shuttle
movement. Prompt 112 remains open until this server-owned contract is
implemented and evidenced; a UI, receipt alone, or unrelated cargo transfer
does not close it.

The other optional-vessel actions operate only through the existing explicit
server-owned admission, docking, mode, and replacement-role authority. Preserve
the distinction between the base Capybara small craft and the full-ship
Capybara expansion. A permissioned dismantle needs one explicit target-ship
player consent bound to the exact current target/action; it never becomes a
client-authored resource or damage write. Away missions keep participant hands
private, accept only server-recorded choices, use each printed opportunity's
own success/critical threshold, fail empty opportunities without adding a
facilitator card, and automatically log deterministic calculation and state
changes. Prompt 334's D reward records chart-valid knowledge without creating
an arrival; Prompt 335 restricts the Athena reveal to valid L/M systems on the
selected chart. Read the full chosen limits in the new
[PC06 assumptions](PRODUCT_MILESTONE_ASSUMPTIONS.md#pc06-a1--keep-vessel-rules-bound-to-the-printed-craft).

**Sources checked.** The seven-file v1.1 source inventory matches the
private provenance checksums. The relevant primary pages were rendered and
visually reviewed: Player's Guide pp. 5, 9–10, and 14–15; Facilitator's Guide
pp. 13–17; base A3 ship sheets pp. 3–6; base A4 small-craft sheets pp. 23,
25, and 27; base A4 engineering-shuttle sheets pp. 73, 75, 79, and 83; base
A4 single-sided ship sheet PDF p. 38 (Voyage 33-0); and both complementary
Capybara expansion files. The routed
derivatives are `REFERENCE_ONLY_CORE_RULES.md`,
`REFERENCE_ONLY_SHIPS.md`, `REFERENCE_ONLY_SHUTTLES.md`,
`REFERENCE_ONLY_FACILITATION.md`,
`REFERENCE_ONLY_EXPLORATION_AND_AWAY_MISSIONS.md`, and
`REFERENCE_ONLY_CAPYBARA_EXPANSION.md`. PC06's blind-jump behavior and digital
mission receipts are product extensions specified by their assigned prompt
acceptance, not printed rules. The source material stays in the private
reference archive and is not copied into the repository.

**Owner-playable checks.** A labeled PC06 solo review scene will use the real
components with synthetic state and no production mutations. The owner can
answer these five yes/no questions in one sitting; all rules, authority,
privacy, replay, and ordinary multiplayer proof remains agent-owned:

1. Can I choose a legal destination or blind jump, understand each vessel's
   fuel cost and result, and see the keyboard path through ready, pending,
   denied, and recovered states?
2. Can I tell which admitted craft is moving, docked, repaired, or using cargo,
   and what changed after a refresh or a competing action?
3. Can I follow one away mission from its group and location through my own
   private cards, the leader's choices, resolved opportunities, and rewards
   without exposing another participant's hand?
4. Can I understand failures, critical results, overrun continuation,
   reward custody/drop-off, and reconnect recovery from the visible mission
   state?
5. When the fleet is split, can I identify my group's location, pursuit,
   messages, and scout results without seeing another group's private state?

**Internal exit and release gates.** Implement changed behavior test-first in
small focused commits. Reconcile existing parked code before replacing any
integration. Exercise callable authority, transaction atomicity, replay,
stale revisions, hidden-data projections, direct-write denial, group isolation,
and all assigned production consumers. Review changed UI at 320×844,
390×844, 844×390, and 1440×900, including keyboard, focus, navigation,
reduced motion, and actual typography. The candidate must pass the focused
server/client/rules checks, `npm run test:font-consistency`, and
`npm run test:ticker:browser` because it changes joined routes and session
projection. Obtain one independent exact-candidate Sol authority/privacy
review, repair every finding, then run one reconciled CI/release candidate and
deployment. Verify normal authorized gameplay separately from tests, the
synthetic PC06 scene, and deployment; report any unavailable production path
without crediting its prompt. Do not start PC07 during this checkpoint.
**PC06 verification authorization, October 2:** the user requested an emulator-only GM development path and explicitly accepted representative local/emulator gameplay to finish this checkpoint. The 49 criteria and target remain fixed. Preserve seven actual production proofs, label local/native/UI/rules evidence separately for the remaining rows, and retain mandatory review, CI and deployment. This PC06 authorization supersedes the unavailable production-GM hold above; prepared scenes alone do not prove behavior and later repo-wide evidence policy below supersedes only the future proof limitation.

## Future acceptance alignment — PC07–PC10 only

**Owner instruction, 2026-09-30:** execute the philosophical alignment from
PC07 onward because PC06 is already in progress. The
[PC07–PC10 alignment guide](PC07_PC10_ALIGNMENT.md) records the earlier explicit
decisions, scoped operating/presentation contract, targeted prompt amendments
and representative solo UI checks. The canonical catalog references that guide
for each of these 195 assigned IDs. Use it when shaping these future tranches;
PC06's current shape and acceptance are not retroactively amended. Fixed
membership, 49/49/49/48 closures, standing authorization and actual gameplay
proof remain intact. P605a retains its separate owner activation boundary.

## Owner decisions before the next checkpoint

**Standing owner instruction, 2026-09-30:** repeat the PC07–PC10 alignment work
before moving into each next checkpoint. The checkpoint owner must complete
this review and the affected planning updates before shaping or starting that
build, under existing standing authorization. Do not wait for the owner to
request another alignment.

1. Read the recorded decisions, feedback and assumptions, then the relevant
   owner conversations before and between checkpoints, including new messages
   since the last alignment. Check earlier decisions that still constrain the
   future work. Distinguish explicit owner decisions from agent suggestions and
   source-backed assumptions; record a later owner correction as superseding
   the earlier decision or interpretation rather than silently discarding it.
2. Apply each decision to **every affected unstarted prompt and checkpoint**,
   including later checkpoints beyond the immediate next one. Amend the
   canonical catalog's acceptance criteria and this plan's affected behavior,
   presentation and owner-playable UI checks. Update linked alignment guidance
   and completion-plan wording where affected; only the next checkpoint needs
   a full shape. Recording feedback alone does not complete the alignment.
3. Record the decision's source and date, affected prompt IDs and checkpoints,
   changed criteria, and disposition in the
   [feedback record](PRODUCT_MILESTONE_FEEDBACK.md). Link any corrected
   [assumption](PRODUCT_MILESTONE_ASSUMPTIONS.md). Note the latest owner message
   reviewed so the next owner can continue from that point. If no new applicable
   decisions exist, record that result and proceed.
4. Regenerate the prompt views after catalog edits and the checkpoint Gantt
   after its catalog or allocation inputs change. Run the relevant existing
   documentation, catalog and projection checks and inspect the final diff.
   Report unresolved interpretations and proof gaps truthfully.

Preserve fixed prompt membership and completion targets unless the owner
explicitly changes them. Alignment grants no implementation or closure credit
and does not waive evidence, privacy, source authority or separately reserved
feature activation. Keep an already shaped or in-progress checkpoint's agreed
scope intact unless the owner explicitly changes that scope; handle its
feedback through the existing cooldown process. For this 2026-09-30 update,
PC06 is in progress and alignment begins with PC07. This is part of checkpoint
preparation, with no new owner-approval pause, reviewer stage or Git/CI gate.

## How the campaign runs

This is a trimmed Shape Up loop. **Scope is the limit, not a six-week clock.**
There is no betting table or fixed time box. Group a substantial cluster of
changed screens and controls before asking for owner review. The owner's
preferred cadence is roughly **12–20 hours of autonomous agent work or more
when a coherent UI cluster needs it**; this is a sizing guide, not a minimum
wait, deadline, or reason to expand scope. Agents execute and verify the
underlying gameplay without asking the owner to check it. Treat every owner
suggestion as feedback, including gameplay suggestions the owner happens to
make, even when the shaped UI passed.

1. **Shape one playtest checkpoint before building it.** Read the latest
   [feedback](PRODUCT_MILESTONE_FEEDBACK.md),
   [assumptions](PRODUCT_MILESTONE_ASSUMPTIONS.md), and
   [later-milestone candidates](PRODUCT_MILESTONE_CANDIDATES.md). Complete the
   [owner-decision alignment](#owner-decisions-before-the-next-checkpoint)
   across affected future prompts and checkpoints before beginning this shape.
   Check the current catalog, source passages, dependencies, live product, and active
   ownership. Write the problem, what is in and out, known rabbit holes,
   source-backed assumptions, and the exact owner-playable **UI** yes/no checks.
   Provide a one-sitting walkthrough of representative finished workflows.
   Split internal work or interim releases if needed; never shrink or split
   the fixed checkpoint completion target to fit the walkthrough. State how each
   available prior feedback item is addressed. Only the next checkpoint is
   fully shaped; the later rows below are candidates, not fixed scope.
2. **Build the shaped scope.** Once shaped, its scope is fixed. A defect that
   prevents a shaped acceptance check from passing is part of that check;
   unrelated discoveries and extra features go to the candidate list. Keep
   technical exit fixtures, authority/privacy/reconnect coverage, rendered QA,
   and release evidence as internal gates. For new behavior, commit a failing
   test on the task branch **before** the implementation commit. Never weaken,
   skip, or delete an existing test to make the build pass. If an existing test
   appears wrong, leave it intact and flag it. Never modify an existing test
   in the same commit as the code it covers. If a later shape or cooldown
   establishes a correction, make it a separate test-only commit and record
   the reason.
3. **Decide, log, keep going.** Do not wait for the owner during a shaped
   build. If the rulebook is ambiguous, take the best reading supported by a
   specific passage, record its precise citation and concise paraphrase,
   interpretation, alternatives, and
   affected behavior in the [assumptions log](PRODUCT_MILESTONE_ASSUMPTIONS.md),
   and build on that reading. Put new assumptions **first** in the milestone
   report so the owner can correct them. If a passage is unavailable, state
   that limit truthfully, work on independent scope, and report the gap. If
   unrelated work grows beyond the shape, put it in the candidate list. Work
   needed for the fixed completion target stays in the checkpoint; advance
   only after that target is met. Stop only when there
   is no useful independent progress possible. Velocity never justifies
   weakening, skipping, or deleting a test.
4. **Hand over a playable product.** Verify the released build and its
   ordinary authorized path separately from local tests and rendered checks.
   Give the owner a nontechnical report: new assumptions first; what screens
   and controls changed; a numbered in-app **UI** walkthrough for **every**
   yes/no check; a brief agent-owned gameplay verification summary; every
   test added, changed, skipped, or deleted and why (say "none" where true);
   known issues, open rules questions, and deferred candidates. Include the
   exact build and review access. Keep the direct handoff short; the full
   report and test inventory live in the repository. Do not call a technical
   fixture or synthetic review scene alone a playable checkpoint.
5. **Record authorization, feedback, and cooldown.** Explicit owner
   authorization accepts the checkpoint even when the owner does not play the
   review scene or send written UI feedback. Record that authorization in the
   [feedback file](PRODUCT_MILESTONE_FEEDBACK.md). Put each received review note
   there too. Fix what the owner flags in
   a bounded cooldown pass before starting a **new** checkpoint build; include
   the fix and its verification there. If feedback arrives while a previously
   shaped build is underway, finish that scope and do the cooldown at its next
   safe boundary. The next shape must list every prior note and say whether it
   was fixed, adopted into that shape, or routed to a named later candidate.
   Carry any decision that affects future work into all affected prompt and
   checkpoint criteria using the alignment procedure above before advancing.
   If no feedback has arrived, record that fact and keep going; never pause
   merely to wait for feedback. Silence alone is not authorization, but an
   explicit authorization needs no accompanying walkthrough answers. A later
   correction to a rulebook assumption is cooldown work.

No checkpoint needs prebuild owner approval. Shape it internally, build and
verify the complete result, then give the owner a playable UI review link and
short report. The owner may provide feedback on the finished product or simply
authorize the checkpoint. This process
changes no existing task's accepted scope and creates no Git, CI, or
deployment approval gate.

## Superseded original UI-cluster route (historical titles only)

The [original route and PC01–PC04 shapes](archive/PRODUCT_CHECKPOINT_HISTORY.md)
are archived for decision and evidence history. Use the
[fixed completion allocation](CHECKPOINT_COMPLETION_PLAN.md#complete-baseline-allocation)
for current membership and targets.

### Historical initial prompt allocation for agents

[Original 2026-09-27 allocation](archive/PRODUCT_CHECKPOINT_HISTORY.md#historical-initial-prompt-allocation-for-agents).

## PC01 shape — Shepherd science station

[Historical shape](archive/PRODUCT_CHECKPOINT_HISTORY.md#pc01-shape--shepherd-science-station) · [Playtest report](PC01_PLAYTEST_REPORT.md).

## PC02 shape — Setup, fleet board, and session continuity

[Historical shape](archive/PRODUCT_CHECKPOINT_HISTORY.md#pc02-shape--setup-fleet-board-and-session-continuity) · [Playtest report](PC02_PLAYTEST_REPORT.md).

## PC03 shape — Navigation and shuttle controls

[Historical shape](archive/PRODUCT_CHECKPOINT_HISTORY.md#pc03-shape--navigation-and-shuttle-controls) · [Playtest report](PC03_PLAYTEST_REPORT.md).

## PC04 shape — Exploration and split-fleet map

[Historical shape](archive/PRODUCT_CHECKPOINT_HISTORY.md#pc04-shape--exploration-and-split-fleet-map) · [Playtest report](PC04_PLAYTEST_REPORT.md).

## PC07 shape — Airspace, split fleets and attack foundations

**Authorized October 2, 2026.** The owner requested “execute pc07 please.”
The transition review read the latest PC06 owner messages through “what broke?
diagnose,” the explicit PC06 closure, the future acknowledged-handoff correction,
and the earlier PC07–PC10 alignment. No new applicable game or presentation
decision changes a game criterion. The subsequent October 2 owner decision below
makes authenticated local/emulator proof the repository-wide standard. PC06
remains closed at 556/751; this checkpoint must
close exactly its fixed 49 IDs to reach 605/751 and 147/293 campaign closures.

**Released October 3:** the orchestrator completed all 49 fixed acceptances,
605/751 overall (80.56%) and 147/293 campaign (50.17%). Core 0.5.65
passed independent review, local/emulator gameplay, final validation and CI.
Deployment verified Hosting, Firestore rules and all 105 named Functions. The bounded 0.5.66
review-page layout repair passed renewed review, final local and rendered gates,
[CI](https://github.com/emerald-pham/den-of-wolves-new-eden-console/actions/runs/37138307265), [exact-main Hosting deployment](https://github.com/emerald-pham/den-of-wolves-new-eden-console/actions/runs/37139681603) and
deployed phone/desktop solo access. The [report](PC07_PLAYTEST_REPORT.md) and
[matrix](PC07_ACCEPTANCE_MATRIX.md) preserve each evidence class. The delegated
owner and workers remain stopped; root retains checkpoint/release ownership.
No later checkpoint ID or P605a activation is credited.

**Problem and frozen scope.** Players must act, move and learn within their
current fleet group while sharing one session cycle clock. A facilitator must
be able to declare an attack, observe automatically committed range results,
and intervene only for genuine choices or rulings. Recovery must preserve
committed results, deadlines and audience boundaries. The execution record
contains all assigned IDs, coherent behavior groups and integration contracts.
This shape excludes dedicated PC08 weapon/boarding additions, PC09 aftermath and
P605a activation. P428 explicitly includes boarding defence and P441 includes
Boarding: their required foundation includes the minimal entitled crew choice
of zero through available Security Teams and its automatic source-defined
consequences. P438–440 also resolve currently enabled base AEGIS weapon choices
from actual charge/damage/upgrade state. Later weapon, support, modifier and
aftermath prompts retain their own acceptance and receive no PC07 closure credit.

**Sources.** The seven private v1.1 artifacts match the source provenance
inventory checksums; both Capybara files are complementary. Source-specific
sheets outrank generic guides. Workers read and visually check their routed
source pages before changing game content. Source material and renderings stay
outside Git. Existing printed taxi/maintenance/combat policies are recovered
before adding behavior. Rejoin's pursuit policy is a deliberate digital
assumption recorded separately, never attributed to print.

**Feedback disposition.** Adopt all prior station chooser, cycle/console copy,
exact Red Alert, live GM-only detail, truthful DRADIS names/Zoom, disconnect
recovery, optional Press/extra-GM and rendered typography corrections. Preserve
the existing safe ticker handoff and Wolf-humanity sentence. No new PC06 UI
feedback requires cooldown. Owner feedback remains optional.

**Solo UI checks.** A labeled scene using actual components with synthetic
state and no live writes must let the owner review these five yes/no checks:

1. Can I distinguish my group's ships, local notes and contacts from another
   group's unavailable information under the shared cycle clock?
2. Can I send one known scanned system to selected legal ships and see why an
   unavailable recipient or unknown fact cannot be sent?
3. Can I follow an eligible taxi or rejoin and understand the committed fuel,
   membership and pursuit result without entering arithmetic?
4. Can I follow declaration, targeting and automatic range progress, make an
   entitled choice, and see the next genuine decision in my existing console?
5. Can I recover after a restriction or interstitial, see preserved time and
   resolved results, and return through the correct chooser?

**Internal gates.** Separate failing test commits precede new behavior. Cover
current callable/rules authority, hidden data, atomicity, replay, stale revision,
wrong actor, reconnect, membership, deadline, range ordering and real consumers.
Inspect 320/390 phone, 844×390 landscape, 1440×900 desktop, reduced motion,
keyboard, navigation, actual fonts and geometry. Obtain independent Sol 6.1
review of the reconciled authority/privacy candidate. Run the appropriate final
validation, font/typography, ticker, bundle and existing release gates, then
one reconciled CI candidate and exact-main deployment checks. Normal authenticated
local/emulator gameplay supplies representative behavior proof under the owner
decision below. Production behavior and deployment remain separately labeled;
prepared scenes and unavailable proof receive no behavior closure credit.

**PC07 verification authorization, October 2:** the owner explicitly selected
“Use the same local/emulator approach” when asked whether PC07 should use the
representative approach approved for PC06, with independent review, CI and
production deployment still required. All 49 criteria and the 605/751 target
remain fixed. Native handler, ordinary local HTTP/UI and rules evidence can
prove these behaviors; scene presentation remains separate and never sufficient
alone. Label local results separately from production behavior and deployment.
The production-GM access dependency is closed. The later owner correction below
supersedes the PC07-only limit.

## Repository-wide gameplay verification — owner correction, October 2

The owner corrected the PC07-only interpretation: **“that’s a new repo thing,
all future will use local emulator.”** This supersedes the earlier limitation.
All future work and unstarted PC08–PC10 use normal authenticated local/emulator
gameplay as the completion standard; production-GM or live-production gameplay
is not a closure prerequisite. The canonical acceptance of all 195 PC07–PC10
IDs carries this decision. All functional criteria, fixed membership/targets,
source rules, audience privacy, server authority, replay/recovery, independent
risk review, CI and production deployment remain required.

Use meaningful native handlers, normal HTTP/UI and Firestore rules evidence as
appropriate, with separate current identities for distinct actors. Prepared
synthetic tours are presentation evidence and cannot establish behavior alone.
Distinguish local unit/native/HTTP/UI/rules, rendered QA, CI, deployment and any
actual production behavior; never retroactively relabel historical evidence.
PC10's full 20-player set, end-to-end loop and implemented game end remain
functional obligations and may be demonstrated with local/emulator clients.
This decision grants no 0.9.x/1.0.0 authorization or P605a activation.

## PC08 shape — Weapons, fighters, boarding and truthful DRADIS

**Released October 4, 2026 as 0.5.67.** The fixed 49 acceptances are complete:
654/751 overall (87.08%) and 196/293 campaign closures (66.89%). Exact source
`2fae212a9b86d0daa5aef3797f4609abd02a618f` passed independent review, complete local validation,
candidate CI and exact-main production verification. See the
[playtest report](PC08_PLAYTEST_REPORT.md) and the
[five-step tour](https://dow-new-eden-console.web.app/pc08-review.html).
Authenticated gameplay proof is local/emulator; the deployed tour proves
prepared presentation and public parent navigation. PC09 was unstarted at that
historical closeout; its separate candidate is recorded below.

**Authorized October 3, 2026.** The owner requested PC08 with full execution
authority. PC07 opens this tranche at 605/751 done and 147/293 campaign
closures. Finish exactly the 49 assigned IDs to reach 654/751 and 196/293.
The [execution record](PC08_EXECUTION_RECORD.md) fixes three complete behavior
groups and their isolated implementation checkouts. Root owns every acceptance,
integration, independent review and the single release.

**Problem and frozen scope.** Fleet crews must make their entitled weapon,
fighter and defence choices in their existing consoles. The server must apply
the printed rolls, costs, modifiers, damage and loss consequences once, then
advance automatically when genuine choices are settled. DRADIS must reflect
current group-local ships, sampled transit, parked craft and committed rejoin
without stale contacts, leaked metadata or clipped names. Complete shuttle
scenarios must prove movement, actions, restriction/attack parking and recovery.
This delivery excludes PC09 aftermath, specialist/crisis additions, PC10
endings and the separately deferred P605a attack visualization.

**Sources, assumptions and rabbit holes.** The seven primary v1.1 artifact
checksums match the private provenance inventory; named component sheets
outrank generic guides and both Capybara files apply. Each group reads its
precise routed mechanics and inspects extraction-sensitive primary pages.
Record source gaps, Boa ambiguity and the Wolf Commander incomplete consequence
explicitly; keep an audited facilitator ruling where print requires one.
Do not replace genuine choices with defaults, confuse correction controls
with normal automation, merge independent wings, reuse charges/costs on retry,
leak private enemy rosters into DRADIS, or broaden this checkpoint into later
aftermath. New interpretations go first in the report.

**Feedback disposition.** The latest transition review found no new UI note
awaiting cooldown. Adopt all prior CIC typography, cycle/console wording,
single station chooser, truthful contacts and minimized Zoom, full first-sweep
duration, exact Red Alert/ticker, graceful restore, optional Press/extra-GM,
private GM detail and automated deterministic procedure decisions. Apply the
repository-wide emulator proof and root ownership corrections.

**Owner-playable checks.** Provide a labeled synthetic scene using actual
presenters, local simulated actions and no live writes. The owner may review
these five yes/no checks in one sitting; gameplay proof remains agent-owned:

1. Can I follow docked, travelling, parked and rejoined contacts, distinguish
   current local information, use Zoom and read complete names at each size?
2. Can I select an available weapon and target, understand its automatic
   result and resource cost, and see a damaged/unavailable action clearly?
3. Can I distinguish Alpha, Bravo, Maliades and the PDF Escort Wing, choose
   their legal actions, and understand persisted fighter losses and recovery?
4. Can I follow support relocation, security-team defence, rerolls and any
   Militia Leader risk, with visible resolved damage and explicit genuine ruling?
5. Can I see committed battle consequences and surviving-wing carryover,
   recover after a disconnect, and return through the visible parent control?

**Internal exit gates.** Commit meaningful failing tests before new code;
exercise current callable/rules authority, costs/charges, per-wing limits,
range priority, automatic advance, private audiences, stale revisions, retries,
reconnect and direct-write denial. Prove assigned paths with normal authenticated
local/emulator native, HTTP/UI and rules checks, separately from prepared scenes.
Inspect narrow phone, wide desktop, short landscape, actual fonts, complete
contact geometry, keyboard, return controls and reduced motion. Integrate all
groups before independent Sol 6.1 authority/privacy review and appropriate
final validation. Pass font, rendered typography, ticker, bundle and existing
release gates, then candidate CI and exact-main deployment. Preserve exact
evidence and fixed counts; no partial feature or presentation release completes
PC08. Do not begin PC09 in this delivery.

## Post-PC08 audit and next checkpoint sequence — October 4

The owner requested a separate, finite audit only after PC08 became terminal.
See [PC08 Bug Audit](PC08_BUG_AUDIT.md) for baseline verification, reproducible
findings, independent review and follow-on ordering. This preserves the 0.5.67
release evidence and does not start another checkpoint.

The October 4 baseline audit recorded ten open runtime findings: one P1
progression blocker, seven P2 defects and two P3 stale acknowledgements.
All ten are repaired in the verified PC09 release recorded below. The catalog's
existing PC09 criteria and dependency links place the shared progression/carryover repairs first, durable
losses before P483 rebuild, result/projection fixes before P474/P484, and recovery/
receipt disposition in P621 before P645. Affected PC08 rows explicitly qualify
their historical `done` status; the audit is not new passing gameplay evidence.

After the audit, a separate orchestrator shapes and executes PC09. Preserve
P605a's explicit activation boundary and its assigned 49-ID closure target;
continue independent ready work while that decision remains deferred. After
PC09, revise PC10 before its separate orchestrator starts it. That revision must
provide a complete solo walkthrough of every role using two browsers, unlimited
timers and a real authenticated GM cycle 0 → 1. Reuse current functionality and
test missing paths end-to-end; a prepared-state tour alone is not that proof.
Full-table twenty-player, complete game-loop and implemented ending acceptance
remain required. Then follow the existing post-completion work; do not create
PC11. [The feedback record](PRODUCT_MILESTONE_FEEDBACK.md#pc08-audit-and-checkpoint-sequence--2026-10-04)
preserves this instruction and its disposition. This section records sequence
and the later revision requirement; it supplies no implementation or closure
credit and no P605a or 0.9.x/1.0.0 authorization.

## PC09 shape — Battle aftermath, deduction and crises

Authorized October 4 by the separate PC09 execution dispatch. Its opening main
snapshot was 654/751 and 196/293 campaign closures; the fixed 49-ID target is
703/751 and 245/293. The [execution record](PC09_EXECUTION_RECORD.md) fixes
six complete implementation groups, isolated checkouts, shared-file boundaries,
integration ownership and five optional owner-playable UI checks. Root retains
all acceptance, integration, review and single-release accountability.

The scope includes all ten PC08 audit repair/proof requirements, with the three
progression blockers first. Battle consequences, salvage, ordinary repairs and
fighter construction must compose with current authority and durable inventory.
Investigation, arrest, specialist benefits, Commander powers, President and
crisis flows retain genuine choices, private calculation receipts, entitled
results and optional Press publication. Follow PC09-A1/A2 for the distinct
VIP Host and presidential visit policies. Source-backed ambiguity is recorded
before closure; private source material stays outside Git.

The latest transition review found no new UI feedback awaiting cooldown.
Adopt existing CIC/typography, truthful contacts, clock recovery, one-facilitator
automation, private audiences and normal authenticated emulator proof decisions.
The owner explicitly activated P605a on October 4 and instructed completion
of PC09 including visualization. A later October 4 instruction authorizes
continuation through PC10 and post work via subsequent separate tasks. The
parent owns the PC10 revision and dispatch after PC09 completion. The existing P433a projection and
privacy contract remains; the visualization extends the established DRADIS
design. The narrow Astra implementation exception and launch/change audit are
recorded in the current feedback and model manifest; all tests, documentation,
review and other work stay on Sol 6.1 or Luna 6. Prepared solo review access is
presentation only. Required independent Sol review, final focused/responsive/release checks,
exact-candidate CI and production deployment remain separate from gameplay proof.
PC10 revision and later work remain outside this delivery.

The verified October 5 PC09 release is **0.5.68**, closing exactly 49 IDs at
**703/751 (93.61%)** overall and **245/293 (83.62%)** campaign. All ten PC08
audit defects are fixed, all qualified local/emulator acceptances and independent
reviews pass, and [exact-main release 37261134992](https://github.com/emerald-pham/den-of-wolves-new-eden-console/actions/runs/37261134992) succeeds from
`feec9189` with production surface and public artifact verification. See
[the checkpoint report](PC09_PLAYTEST_REPORT.md) for exact gates and evidence
limits. This release grants no PC10 or later completion credit.

## Campaign resumption specification — 2026-10-15

Triage: `ready-for-agent` for specification and handoff reconciliation under the
[existing tracker mapping](agents/triage-labels.md). Gameplay execution retains
the separate PC10 pause until explicit resumption; this specification does not
mark all remaining prompts runnable. The [owner decision record](PRODUCT_MILESTONE_FEEDBACK.md#campaign-resumption-preferences-and-tracker-routing--2026-10-15)
captures the conversation. This is a cross-cutting specification for existing
work, not a new prompt or an additional checkpoint.

### Problem Statement

The owner wants progress toward the completed game without managing agents,
repeating settled decisions, operating gameplay tests, or reviewing intermediate
work. Work has existing prompt definitions, unfinished proof and a paused PC10
handoff; starting another backlog or rebuilding accepted work would lose context
and increase owner involvement.

### Solution

Reconcile the existing campaign and paused handoff, then execute authorized
remaining scope with agents accountable for implementation, repair, proportionate
testing, integration and verified release. Preserve agreed gameplay and
presentation. Supply an optional playable review result and concise evidence;
owner participation in a walkthrough is not a completion prerequisite.

### User Stories

1. As the product owner, I want the existing campaign finished before new features or redesigns, so that the agreed game reaches completion.
2. As the product owner, I want previous decisions preserved, so that I do not have to repeat settled requirements.
3. As the product owner, I want execution to be hands-off, so that progress does not depend on my availability.
4. As the product owner, I want agents to verify gameplay correctness, so that I do not have to operate the test table.
5. As the product owner, I want optional playable review access, so that I can inspect the finished experience when available.
6. As the product owner, I want only concrete owner-only blockers escalated, so that routine choices do not interrupt me.
7. As the product owner, I want truthful completion counts, so that preparation and partial implementation cannot be mistaken for delivery.
8. As the product owner, I want current prompts used as the tracker, so that planning remains in one place.
9. As the product owner, I want sensible test boundaries, so that verification catches meaningful failures without unnecessary repeated work.
10. As a returning player, I want interrupted actions to recover correctly, so that retries or disconnects do not lose progress or repeat costs.
11. As an entitled player, I want the existing role and vessel workflows to compose, so that the full game can be played through ordinary controls.
12. As an entitled player, I want private information to remain audience-restricted, so that gameplay does not expose another role's secrets.
13. As a facilitator, I want a real authenticated setup and Cycle 0 to 1 transition, so that the walkthrough proves the actual start path.
14. As a facilitator, I want automated calculations and committed results preserved, so that I only supply genuine choices and rulings.
15. As a player, I want the assigned Ring, Nebula and Station outcomes to work through debrief, so that an ending is a complete gameplay path.
16. As a player, I want terminal failure and recovery paths to remain authoritative, so that play cannot become orphaned behind a label.
17. As a mobile or keyboard player, I want critical controls and results reachable, so that the complete game remains usable on supported layouts.
18. As a future task owner, I want the exact candidate, failures and resume conditions preserved, so that accepted work can be continued safely.
19. As the product owner, I want release and gameplay evidence distinguished, so that deployment success is not mistaken for functional proof.
20. As the product owner, I want a pause respected until execution is resumed, so that planning cannot unexpectedly restart a controlled runtime.

### Implementation Decisions

- Retain the canonical prompt catalog, fixed checkpoint membership and existing acceptance definitions. No new prompt, schema, API or gameplay mechanic is introduced by this specification.
- Reconcile current branch ancestry, active work, owner decisions and the paused task's exact handoff before implementation. Preserve accepted slices and outstanding proof gaps; age alone does not invalidate another task's ownership.
- Keep one top-level checkpoint owner accountable for every acceptance and the final release. Use bounded implementation groups and required independent risk review under current repository policy.
- Finish existing campaign scope before considering new features or redesigns. PC10 retains its fixed 48-ID target and the existing 751-prompt endpoint; historical snapshots remain historical.
- Preserve specialist, Capybara, candidate-ending, debrief and cross-path recovery obligations already assigned to PC10. No added user story expands those prompts beyond their existing criteria.
- Use ordinary authenticated local/emulator gameplay for functional acceptance. Preserve the existing every-role, two-browser, unlimited-timer, authentic GM start and full twenty-player obligations.
- Owner walkthroughs and written feedback remain optional. Source-backed routine decisions belong to agents; a concrete owner-only decision retains its explicit escalation path.
- Reconcile post-campaign sequence from current explicit owner decisions before scheduling it. This specification does not resolve conflicting historical sequence records by inventing a new checkpoint.
- Preserve the separate PC10 pause. Specification readiness is distinct from runtime authorization, dependency readiness and completion.

### Testing Decisions

- Test observable behavior at the highest boundary that can meaningfully distinguish correct behavior from the relevant failure. Prefer existing seams; introduce no test framework or mandatory all-purpose harness.
- For an isolated calculation or state transition, use focused existing domain tests with meaningful inputs and outcomes. Do not require two browsers to prove a pure calculation.
- For a transaction, resource cost, replay or lifecycle repair, use existing native callable/lifecycle tests to prove committed outcomes, denied actors, retries and recovery. Use Firestore rules tests where read audiences or direct-write restrictions are involved.
- For a route, multi-actor interaction or authenticated recovery contract, use the existing member/GM lifecycle and two-browser gameplay helpers through ordinary UI paths. A synthetic presenter state cannot prove these contracts.
- Use responsive browser checks for affected layout, keyboard, motion, geometry and navigation behavior. Retain required typography and other release checks without repeating unrelated rendered matrices for an isolated nonvisual repair.
- Run focused checks while repairing each behavior. Run the required reconciled checkpoint validation, full-table/game-loop/ending proof and release checks at the appropriate acceptance boundary. Repeat a broader gate only for a failure, material candidate/upstream change or unresolved concern.
- Existing prior art includes session lifecycle and debrief callable suites, audience-specific Firestore rules suites, member/GM lifecycle proof helpers, the two-browser gameplay harness and the typography browser gate.
- Preserve discriminating failure evidence and required test-first commits for new behavior. Validate the actual result, authorization, resource persistence and recovery rather than merely mirroring internal implementation calls.
- Report local unit/native/HTTP/UI/rules evidence, rendered QA, independent review, CI, deployment and any actual production gameplay separately. Checkpoint closure still requires every assigned criterion and its evidence.
- The owner's test-boundary feedback was “we need sensible test boundaries.” Apply the proportionate boundaries above rather than one expensive end-to-end check for every change.

### Out of Scope

New features, redesigns, a second issue tracker, changed checkpoint allocation,
a new triage status in the catalog, weakened acceptance or security checks,
mandatory owner playtesting, automatic PC10 runtime restart, and ungranted
0.9.x/1.0.0 version authorization. Post-campaign sequence conflicts remain for
source-backed reconciliation rather than new scope in this specification.

### Further Notes

The checked-in catalog at specification time records 703/751 done, six partial
and 42 missing. This is a local planning snapshot, not a fresh production or
remote-main verification. This document earns no closure credit. Refresh the
current catalog and exact task handoff when execution is resumed; prepared or
unrun slices retain their original proof limits.

## Approved bounded execution tickets — 2026-10-15

The owner approved revising and publishing the context-bounded decomposition.
These briefs subdivide the existing 48 PC10 IDs; they add no prompts, change no
acceptance or completion status, and introduce no separate ticket-status ledger.
The October 16 smaller-release plan below supersedes the original single
PC10 release packaging and updates only the unfinished execution briefs.
Each catalog row links its own briefs through planning evidence.

Triage is `ready-for-agent` for the approved specification. Dependency readiness
and runtime authorization remain separate. The owner approved **PC10.1**
runtime execution on 2026-11-04, **PC10.2** on 2026-11-05, after PC10.1
went live, **PC10.3** on 2026-11-10, after PC10.2 went live, and **PC10.4**
on 2026-11-14, after PC10.3 went live; PC10.5 through PC10.9 remain paused
until PC10.4 is live. PC10 was paused because no player-facing release had shipped
since 0.5.73 and the finished work sat unmerged on a long-lived integration
branch that could not be merged whole. It resumes one small slice at a time:
each slice is planned only after the previous release is verified on the
deployed site (GitHub issue #431). Existing hard
prerequisites are inherited exactly; additional composition edges apply only
to these briefs and do not create new Git, CI or release gates. The existing
dependency chart continues to display all 48 canonical IDs and their unchanged
prompt graph; this table describes the finer execution handoffs.

Each brief is restricted to one role subflow, coupled transaction, audience
family, recovery scenario or evidence/release phase. This is a bounded planning
assessment, not a measured token guarantee: preserve room for reading, repair,
verification and handoff. Existing suites/presenters and normal-gameplay helpers
are reused. Missing implementation or a materially broader defect becomes a
focused repair, rather than silently expanding a proof brief. No prefactor is
justified solely by this planning change.

| Brief | Existing prompts | Outcome | Blocked by briefs |
|---|---|---|---|
| [W1](pc10-tickets/01-w1.md) | 181 | Wing Commander air operations | None |
| [W2](pc10-tickets/02-w2.md) | 181 | Wing Commander mission and rebuild results | None |
| [S1](pc10-tickets/03-s1.md) | 215b | Scientist research and devices | None |
| [S2](pc10-tickets/04-s2.md) | 215b | Scientist scouting and mission participation | None |
| [X1](pc10-tickets/05-x1.md) | 223b | Explorer scouting and harvesting | None |
| [X2](pc10-tickets/06-x2.md) | 223b | Explorer route and mission workflow | None |
| [P1](pc10-tickets/07-p1.md) | 233b | PDF Colonel wing and craft workflow | None |
| [P2](pc10-tickets/08-p2.md) | 233b | PDF Colonel boarding and mission workflow | None |
| [C1](pc10-tickets/09-c1.md) | 576 | Macaw deliberate dismantling | None |
| [C2](pc10-tickets/10-c2.md) | 579 | Boa reclamation choice and result | None |
| [C3](pc10-tickets/11-c3.md) | 581 | Attack Scrap pickup lifecycle | None |
| [C4A](pc10-tickets/12a-c4a.md) | 584 | Capybara full-table setup and production | None |
| [C4B](pc10-tickets/12b-c4b.md) | 584 | Capybara Macaw, Boa and Scrap mission composition | C4A, C1, C2, C3 |
| [C4](pc10-tickets/12-c4.md) | 584 | Capybara combat, jump and reconnect proof | C4B |
| [C5](pc10-tickets/13-c5.md) | 585 | Base and expansion isolation | C4 |
| [D1](pc10-tickets/14-d1.md) | 541, 542 | Private retry-safe candidate discovery | None |
| [D2](pc10-tickets/15-d2.md) | 543, 593 | Candidate plans and preparation help | D1 |
| [R1](pc10-tickets/16-r1.md) | 544, 545, 546 | Repair and contribute to the Ancient Ring | D1 |
| [R2](pc10-tickets/17-r2.md) | 547, 548, 549 | Fuel and resolve Ring passage | R1 |
| [N1](pc10-tickets/18-n1.md) | 550, 551, 552 | Nebula scouting, attempt and loss | None |
| [N2](pc10-tickets/19-n2.md) | 553, 554 | Nebula threshold and repeat lock | N1 |
| [A1](pc10-tickets/20-a1.md) | 555, 556 | Station arrival and repeated combat | None |
| [A2](pc10-tickets/21-a2.md) | 557, 558, 559 | Station liberation, Reactor and activation | A1 |
| [E1](pc10-tickets/22-e1.md) | 563, 564 | Explain results and enter debrief | D1 |
| [E2](pc10-tickets/23-e2.md) | 565, 566 | Authoritative closure and later debrief read | E1 |
| [L1](pc10-tickets/24-l1.md) | 618 | Session, seat and vessel reconnect | None |
| [L2](pc10-tickets/25-l2.md) | 618 | Workflow projection reconnect | None |
| [L3](pc10-tickets/26-l3.md) | 618 | Sparse roster and all-player clock recovery | L1, L2 |
| [T1](pc10-tickets/27-t1.md) | 620 | Stale action reconciliation | None |
| [T2](pc10-tickets/28-t2.md) | 620 | Stale recovery after station or roster change | T1 |
| [Y1](pc10-tickets/29-y1.md) | 619 | Ring retry after reconnect | D1, R2 |
| [Y2](pc10-tickets/30-y2.md) | 619 | Nebula retry after reconnect | D1, N2 |
| [Y3](pc10-tickets/31-y3.md) | 619 | Station retry after reconnect | A2, D1 |
| [Q1](pc10-tickets/32-q1.md) | 629 | Loyalty, Wolf and private-note audiences | None |
| [Q2](pc10-tickets/33-q2.md) | 629 | Organiser chart and navigation audiences | None |
| [Q3](pc10-tickets/34-q3.md) | 629 | Mission hands and hidden-outcome audiences | None |
| [U1](pc10-tickets/35-u1.md) | 630 | Server-owned dice and combat uncertainty | None |
| [U2](pc10-tickets/36-u2.md) | 630 | Server-owned cards, decks and clues | None |
| [B1](pc10-tickets/37-b1.md) | 631 | Fair limits for expensive actions | None |
| [B2](pc10-tickets/38-b2.md) | 634 | Private security-denial telemetry | U1, U2 |
| [J1](pc10-tickets/39-j1.md) | 635 | Queryable action receipt metadata | None |
| [J2](pc10-tickets/40-j2.md) | 635 | Private automatic-procedure receipts | J1 |
| [V1](pc10-tickets/41-v1.md) | 647 | Ring end-to-debrief proof | A2, E2, R2, Y1 |
| [V2](pc10-tickets/42-v2.md) | 648 | Nebula loss and success proof | E2, N2, Y2, H2 |
| [V3](pc10-tickets/43-v3.md) | 649 | Station arrival-to-debrief proof | A2, E2, Y3 |
| [F1](pc10-tickets/44-f1.md) | 650 | Terminal pursuit and total-loss authority | E2 |
| [F2](pc10-tickets/45-f2.md) | 650 | Destroyed ship, pods and evacuation recovery | E2 |
| [F3](pc10-tickets/46-f3.md) | 650 | Interrupted control and candidate recovery | E2; F3A for aggregate P650 accounting |
| [G1](pc10-tickets/47-g1.md) | 641 | Base-game authentic setup and early loop | PT2A before affected long run; inherited prerequisites |
| [G2](pc10-tickets/48-g2.md) | 641 | Base-game combat through debrief | E2, G1 |
| [G3](pc10-tickets/49-g3.md) | 641 | Base-game sparse roster and GM concurrency | G2, L3, T2 |
| [H1](pc10-tickets/50-h1.md) | 642 | Expansion full-table setup and Scrap loop | C4, C5 |
| [H2](pc10-tickets/51-h2.md) | 642 | Expansion combat, jump and candidate path | C4, H1, N2, Y2 (same-session V2 handoff) |
| [H3](pc10-tickets/52-h3.md) | 642 | Expansion recovery and GM concurrency | C4, H2, L3, T2 |
| [Z1](pc10-tickets/53-z1.md) | 651 | Reconcile campaign acceptance and review evidence | A1, A2, B1, B2, C1, C2, C3, C4, C5, D1, D2, E1, E2, F1, F2, F3, G1, G2, G3, H1, H2, H3, J1, J2, L1, L2, L3, N1, N2, P1, P2, Q1, Q2, Q3, R1, R2, S1, S2, T1, T2, U1, U2, V1, V2, V3, W1, W2, X1, X2, Y1, Y2, Y3 |
| [Z2](pc10-tickets/54-z2.md) | 651 | Final candidate validation and verified release | F1, F2, F3, G1, G2, G3, H1, H2, H3, V1, V2, V3, Z1 |

The context sizing used the existing workspace consumer contracts, candidate
discovery and plan projection suites, native callable and debrief suites,
audience-specific rules tests, action-audit and rate-limit tests, and the
authenticated two-browser/member-GM proof helpers. Preparation does not establish
that any gameplay gate passed. The final audit aggregates the original 48 full
acceptances rather than treating these brief checklists as replacement criteria.

## Approved proof-tooling repair tickets — 2026-10-16

The owner approved five independent repairs following the retrospective of
session `01a1446d-0b24-7521-b204-dd366b37ee3b` (Implement PC10 Spec).
The owner subsequently requested the CI classification repair as the sixth
item and a move to GitHub Issues as the seventh. The tracker migration is
planned work: the current catalog remains authoritative until PT7 verifies
the import and completes its cutover.
Each brief is one verifiable tooling behavior within existing prompt support;
publication preserves the 751-prompt endpoint, fixed checkpoint membership,
parent acceptance, completion states and canonical prerequisite graph.

| Brief | Existing prompt scope | Outcome | Blocked by briefs |
|---|---|---|---|
| [PT1](pc10-tickets/55-pt1.md) | 651 | Test failures retain their exit status after diagnostics | None |
| [PT2](pc10-tickets/56-pt2.md) | 641, 642, 649, 651 | Focused PC10 consumer regressions run locally and in CI before long rehearsals | PT2A, PT2B, PT2C for combined check set |
| [PT3](pc10-tickets/57-pt3.md) | 641, 642, 649, 651 | Shared role-entry results and affected consumers receive automatic type checks | None |
| [PT4](pc10-tickets/58-pt4.md) | 660, 651 | Emulator allocation survives interleaved startup and returns only owned resources | None |
| [PT5](pc10-tickets/59-pt5.md) | 651, 660 | Scoped runtime summaries retain detailed diagnostics on disk | None |
| [PT6](pc10-tickets/60-pt6.md) | 651 | Generated roadmap artifacts receive the appropriate CI classification; implemented in PR 25 and retained | Completed carry-forward |
| [PT7](pc10-tickets/61-pt7.md) | 651 | Work tracking moves to GitHub Issues with verified history and dependency preservation | PT7B; inventory/import split below |

PT1, PT3, PT4 and PT5 can start independently; PT6 is implemented upstream. PT2 now consumes the bounded
PT2A/PT2B/PT2C family results; PT7 follows inventory PT7A and verified import
PT7B. Shared invocation, registry or CI files require edit coordination rather
than additional blocking edges. PT5
can use existing ownership records without waiting for PT4. No separate
prefactor is required; each owner keeps any necessary preparation within its
complete behavior and fresh-context boundary.

PT7's cutover consumes a verified source snapshot and settled tracker writes.
Existing reader interfaces can consume a generated catalog snapshot after
cutover; GitHub Issues becomes the writable tracking authority. Preparation
can proceed independently, while incomplete migration keeps the existing
tracker intact.

The briefs are ready for approved tooling preparation. Parent gameplay and
release closure prerequisites remain intact, and PC10's separate runtime
stopping point remains in force. Reconcile retained PC10 consumers with the
candidate without importing unrelated in-progress gameplay work. P660's
historical done status is preserved while its bounded allocator repair is
tracked through planning and subsequent implementation evidence.

Use the existing validation paths and required risk review for actual changes.
Publication records approval and earns no test, gameplay or release credit.


## PC10 smaller playable releases — 2026-10-16

The owner asked to update the existing unfinished tickets from the implemented
retro and current handoff, split PC10 into small PC10.x checkpoints, and make
each checkpoint a **playable release**. The owner also requested equally small
future work, paused this planning until the retro merged, then explicitly said
“continue”. This authorizes this backlog update. It does not launch a gameplay
runtime, resume parked workers or publish the unfinished product branch.

PC10 remains the umbrella for its **same 48 IDs and 751/751 endpoint**. The
subcheckpoints change delivery size, not acceptance, status or scope. Each
release completes its bounded ticket criteria with appropriate native proof;
a shared prompt remains partial until every one of its criteria is met.
Completed evidence is carried forward after relevant source comparison.

Most releases have 6–10 tickets. PC10.7 has three deliberately substantial
continuous-game tickets; splitting their runtime between checkpoints would lose
the required same-game proof. Ticket count is a sizing aid: one ticket owns one
bounded end-to-end behavior through repair, focused checks and handoff in one
fresh context. Split a newly discovered oversized repair before implementation.

### Sources and retained evidence

Published main was inspected at `3d2aa541` after merged retro PRs 19, 20 and 23.
Its proof preflight, real Red Alert selector smoke, bounded browser teardown,
consolidated guidance and guarded branch closeout already exist. Reuse them.
PRs 21/22 originally published PT1–PT7 as planned repairs. While this planning
candidate was in CI, main advanced to `a7895711` (PR 25), implementing PT6 and
preserving its completed checklist and evidence. PT6 is now carry-forward
work, not an unfinished ticket. Other queued follow-ups stay open. The same
upstream decision requires each new test to protect a distinct failure, allows
evidence-backed consolidation of redundant/internal-only checks, and preserves
meaningful gameplay/privacy/authority coverage and mandatory rendered typography.

The product handoff is preserved at Git commit
`aa9dca780bcc6a4482347143ca855181749c36c4` on
`integration/pc10-implementation-20261015` (published to origin on
2026-11-04, with Ring passage recovery `522447d4` on
`preserved/pc10-success-20261008` at `71af47d4`), specifically its existing
`docs/PC10_PC11_HANDOFF.md` October 16 stopping point, execution record and
acceptance reports. These product-only records are not all published on main;
read them from that exact commit rather than treating an absent main file as
lost work. No product source or private reference is copied by this update.

| Retained result | Exact limit and next work |
|---|---|
| Candidate discovery/preparation at `84dc3c4e` | Keep original Endeavour discovery/reload/retry and Cycle 6 plan/help. Other producers and foreign audiences remain explicit. |
| Ring at `1cccdb6c`, passage recovery `522447d4`, negatives `39b5a43d` | Keep actual paid Ring success and displayed ending. The outer private/public observer timeout remains failed; source/fake-transaction negatives are not emulator contention. Preserve P647’s explicit P559 prerequisite. |
| F2 at `2c2acd10` | Accepted bounded evacuation/destruction/replacement and sparse mutiny through Pursuit close/history. F2 is retained, excluded from the unfinished queue. P650 is still partial. |
| Natural lease at `040e8ac2` / `b59cd84f` | Keep real elapsed lease/clock pause/resume with eight active SDK players plus GM, zero browsers. Remaining browser/role recovery is separate. |
| Unfinished candidate `b000cbe3` / root `42910152` | Keep one paid contribution, original reload/exact replay and enabled next-cycle action. No refund/abandon endpoint, ending or all-F3 claim. |
| Base `aa1ff968` plus ordering repair `c86f9f5b` | Keep research, six paid maintenance sequences and opening combat. Whole run failed at the source population alert; repair is focused-green, not a fresh full-game pass. |
| Capybara prefixes, latest failed `75ff4b8b` | Keep seven-ship maintenance/production, real role entry and opening combat within their actual sessions. PT2B must diagnose the visible-alert/original-GM source mismatch before a new affected run. No Nebula/ending credit. |
| Station `0fd09f51` / root `c8591ac7` | Preserve implemented, test-first authenticated-read repair and paid-arrival/declaration prefixes. Attempt 7 was cancelled before launch; liberation, Reactor recovery and ending remain native gaps. |

The published catalog remains 703 done / 6 partial / 42 missing; the preserved
product candidate records 703 done / 27 partial / 21 missing. These are distinct
source snapshots. Planning neither resets the candidate nor promotes unmerged
candidate evidence into new published completions. Z1A reconciles them at each
actual integration boundary. All 48 PC10 closures remain unfinished here.

### Retained evidence reconciliation (Z1A) — 2026-12-03

Z1A (#129) maps the fixed 48 PC10 acceptances to the proof that is retained
today and to the gaps that remain. It is an evidence map, not a status ledger:
the prompt issues and the saved catalog keep each prompt's status, and nothing
here changes one. Final approval of every acceptance stays with Z1 (#128) and
Z2 (#130). No gameplay was replayed for this map.

#### Basis and evidence classes

- **Heads read.** Published `main` at `ddb337bb1` (0.5.92, merged PR #663);
  batch B at `3b0e4785f` (`integration/batch-b-20261203`, 0.5.93 in
  preparation); batch D at `8c0235c12` (`integration/batch-d-20261203`, which
  contains batch B and 0.5.92); the paused integration `aa9dca780` on
  `integration/pc10-implementation-20261015`. The catalog snapshot is the same
  on `main`, B and D: **715 done, 15 partial, 21 missing** of 751.
- **Records read.** The PC10.1, PC10.4, PC10.5 + PC10.6, PC10.7 + PC10.8,
  [fleet split 0.5.91](FLEET_SPLIT_0_5_91_EXECUTION_RECORD.md) and
  [batch C 0.5.92](BATCH_C_0_5_92_EXECUTION_RECORD.md) execution records, the
  release sections of this file, the open brief and prompt issues, and the
  coordinator's batch B and batch D lane handbacks (session working files,
  summarised here; batch B's own execution record was not yet published).
- **Releases on `main`, each with a successful Deploy run and the live
  `build-version.json` checked at the time:** PC10.1 as 0.5.74 with its
  close-out 0.5.76 (#457); PC10.2 as 0.5.75 (#456); PC10.3 as 0.5.77 (#460);
  PC10.4 as 0.5.78 (#462); PC10.5 + PC10.6 as 0.5.89 (#619); PC10.7 + PC10.8
  as 0.5.90 (#653); batch A as 0.5.91 (#661, `ebc952b99`, Deploy run
  47087000747); batch C as 0.5.92 (#663, `ddb337bb1`, Deploy run 47182064326;
  the live site reported 0.5.92 at 19:45 UTC). Batches B and D are unreleased.
- **Evidence classes used below:** *unit* (callable, domain and component
  tests), *rules* (rules emulator), *native* (local Auth, Functions and
  Firestore emulators with automated actors and headless or installed Chrome),
  *CI* (exact-commit `verify`), *deployed* (a verified Deploy run and the live
  version file) and *candidate* (preserved `aa9dca780` evidence, not on
  `main`). No PC10.x release has gameplay played on the live site, and no
  native run exercised App Check.

#### Published main and the paused integration

Neither catalog is reset and no failed attempt is rewritten.

- **Ancestry.** `aa9dca780` is not an ancestor of `main`. The two share
  `80ae782bc` (retro PR 20); 2,190 candidate commits are not on `main`, and
  `main` has 3,533 commits the candidate lacks. None of the retained candidate
  commits named in [Sources and retained evidence](#sources-and-retained-evidence)
  is on `main`.
- **What reached `main`.** Each PC10.x release was built on `main` with its
  own helpers and tests. PC10.1 and PC10.2 imported only their own family from
  the candidate; later releases built ticket by ticket and took a candidate
  commit only where it applied cleanly. Of the files the candidate added, 18 under `src/`, 17 under
  `functions/src/` and 15 under `scripts/` exist on batch D, among them the
  retained PT2A/PT2C consumers (`pc10-election-gm-navigation`,
  `pc10-base-maintenance-readiness`, `pc10-base-research-readiness`,
  `test-pc10-combat-single-server-reinspection`) and the arrest-proof
  contracts.
- **What did not.** 89 added `src/` files, 42 `functions/src/` files and 279
  `scripts/` files exist only on the candidate, including
  `pc10-capybara-full-gameplay.test.mjs`, `pc10-capybara-nebula-continuation.test.mjs`
  and `pc10-candidate-station-ui-proof.recovery.test.mjs`; `main` proves
  those flows with its own `test-pc10-8-capybara*.emulator.mjs` and
  `test-pc10-5-station.emulator.mjs` runners instead. 28 candidate documents stay
  candidate-only, among them `docs/PC10_PC11_HANDOFF.md`,
  `docs/PC10_ACCEPTANCE_MATRIX.md`, `docs/PC10_EXECUTION_RECORD.md`,
  `docs/PC10_F2_NATIVE_REPORT.md`, `docs/PC10_F3_UNFINISHED_CANDIDATE_REPORT.md`
  and `docs/PC10_REMAINING_GAP_MAP.md`. Read them from `aa9dca780`.
- **The two catalogs.** The candidate records 703 done, 27 partial and 21
  missing; `main` records 715, 15 and 21. Twelve prompts are done on `main`
  and missing on the candidate (P550–P559, P630, P648). Fourteen are partial
  on the candidate and missing on `main` (P181, P544–P549, P563–P566, P634,
  P649, P650): the candidate's partial credit came from candidate-only
  evidence and is not imported. Two are partial on `main` and missing on the
  candidate (P223b, P585). Both snapshots stay as they are.

#### Carried-forward candidate prefixes

Each prefix keeps its exact scope, source and class; none earns new
completion on `main`, and none is stitched into continuous-game evidence.

| Prefix | Exact scope and source | Class | Standing on `main` |
|---|---|---|---|
| Ring | Paid Ring success and displayed ending at `1cccdb6c`; passage recovery `522447d4` (on `preserved/pc10-success-20261008`); action negatives `39b5a43d`. The outer private/public observer timeout stayed failed. | candidate native; negatives are source and fake-transaction tests | Superseded for acceptance by `main`'s own Ring: R1, R2, Y1 and V1 (0.5.89, [ring2](pc10-5-6/ring2.md#v1-116-ring-end-to-debrief-native-proof), Ring V1 runner last passed on `ba07784ed`). P647 keeps its P559 prerequisite, done on `main`. |
| Press and ending | Bounded Press Request, Begin, Retarget, natural arrival, reload and Pursuit ending through debrief, closure and entitled history: actual 4, 27 scoped claims, three Auth actors, two automated browsers (source `3c279eee`, admission repair `a06c5856`); competing ending, debrief and close at `d9664a41`, 19 claims; GM26 counters and Pursuit ending at `3813d5d9`. | candidate native | Retained history. `main` proves endings through E1, E2 and F1 (0.5.89), the Press part boundary through #644 and #654 (0.5.91), and each full game's ending. No every-role or release credit. |
| Evacuation and mutiny (F2) | Evacuation, destruction and replacement, and sparse acting-command mutiny through Pursuit close and history at `2c2acd10`. | candidate native | Retained exactly by the PC10.6 terminal record ([terminal](pc10-5-6/terminal.md#f11-119)) and excluded from the unfinished queue. `main` adds the mutiny custody repair and craft loss on destruction (#630, 0.5.92) and the Base runner's mutiny recovery (#651, 0.5.91). P650 stays open. |
| Natural lease | Real elapsed lease, clock pause and resume with eight active SDK players and a GM, no browsers, at `040e8ac2` / `b59cd84f`. Gate2 attempt 4's 340-command, 84-check contract stayed failed. | candidate native | Retained history. `main` proves the all-player disconnect clock through L3.2, L3.3 (0.5.77) and L3.1 (0.5.90). |
| Unfinished candidate | One paid contribution, original reload, exact replay and an enabled next-cycle action at `b000cbe3` / root `42910152`. No refund or abandon endpoint, ending or all-F3 claim. | candidate native (two Auth accounts, two Chrome processes) | Retained exactly by the PC10.6 terminal record; `main` adds F3 and Y1–Y3 (0.5.89). P650's abandoned-candidate clause is reconciled by Z1. |
| Paid full-game prefixes | Base `aa1ff968` plus ordering repair `c86f9f5b`: Cycle 1 research, six paid maintenance sequences and opening combat; the run failed at the source population alert. Capybara attempt 7 `75ff4b8b`: seven-ship maintenance and production, role entry and opening combat; failed at the alert binding. Station `0fd09f51` / `c8591ac7`: authenticated-read repair and paid-arrival and declaration prefixes; attempt 7 cancelled before launch. | candidate native | Superseded by complete continuous games on `main`: Base and Capybara in 0.5.90 and again in the 0.5.92 cycle, and the Station arrival-to-debrief run (V3, 0.5.89). PT2B (0.5.75) repaired the alert binding. The prefixes earn no continuous-game credit. |

#### The 48 acceptances

Twelve acceptances are done on `main` and carry forward. Their boundary checks
are listed under [Changed boundaries by PC10.x release](#changed-boundaries-by-pc10x-release).

| Prompts | Retained proof | Carried-forward check |
|---|---|---|
| P550–P554 (#39–#43) Deep Nebula | N1, N2 (0.5.89), [PC10.5 + PC10.6 record](PC10_5_6_EXECUTION_RECORD.md#native-proof-runs); unit, native, CI, deployed | Batch B #613 changed the Nebula faces, loss screen and held-member read: Nebula runner and Capybara game on the B release head. |
| P555–P559 (#44–#48) Station | A1, A2 (0.5.89), Station runner `ea8640c6d`; unit, native, CI, deployed | Batch B #589 removed the dead Station Reactor candidate action: Station runner on the B release head. |
| P630 (#63) server-owned randomness | U1, U2 (0.5.78), [PC10.4 record](PC10_4_EXECUTION_RECORD.md#p630-server-owned-randomness-coverage); unit, CI, deployed | #630 (0.5.92) moved refusals before the draw: `serverOwnedRandomness.test.ts` in the Functions suite on the final candidate. |
| P648 (#70) Nebula success and loss | V2 (0.5.90), full Capybara game to the Deep Nebula ending; repeated on the 0.5.92 final head (session `9MesCiEy02YtjdZgpZfr`) | Re-qualified by Z2's final Capybara game. |

The 36 open acceptances. **Owner gate** marks a gap only the owner can
settle; the default reading named in [Owner gates](#owner-gates) applies until
then.

| Prompt | Retained proof on `main` | Remaining gap | Assigned |
|---|---|---|---|
| P181 (#26) Wing Commander | W1, W2 (0.5.75); full Base games (launches, scans); wing mission runner passed on `ba07784ed` | None in behaviour. The catalog description predates PC10.2. | Z1: refresh the description, reconcile, close |
| P215b (#27) Scientist | S1, S2 (0.5.76); [PC10.1 record](PC10_1_EXECUTION_RECORD.md); the Shepherd Scientist in Chrome in the 0.5.90 full Base game | The recorded "#451 authenticated Auth-emulator path" gate. #451 folded into #625: batch B runs the three PC10.1 runners in CI when Functions change (Firestore-only); on the full Functions and Auth stack the Scientist and discovery runners pass and the reload-reconnect runner's test 3 aborts on a race with the scout auto-resolve trigger. | Z1 decides the gate on B's deployed CI evidence; the full-stack race stays with #625 |
| P223b (#28) Explorer | X1, X2 (0.5.76); Explorer discovery runner passed on `ba07784ed` | Same #451 gate. | Z1, as P215b |
| P233b (#29) P.D.F. Colonel | P1, P2 (0.5.75); G3.2 native relay dropout; Gorgoneion support runner passed on `ba07784ed` | None in behaviour. | Z1: reconcile, close |
| P541 (#30) Reveal a candidate | D1 (0.5.76); held joiners refused candidate reveals (0.5.92 S10) and Deep Nebula faces (B `7a706567a`) | Same #451 gate. The catalog description still lists a scout-derived reveal as outstanding; D1.1 closed it. | Z1, as P215b; refresh the description |
| P542 (#31) Retry-safe discovery | D1 (0.5.76) | #451 gate; prerequisite P541. | Z1, after P541 |
| P543 (#32) Plans by Cycle 6 | D2 (0.5.76) | #451 gate; prerequisite P541. | Z1, after P541 |
| P593 (#58) Preparation help | D2 (0.5.76); B #613 adds the Nebula preparation explanation | #451 gate; prerequisite P541. The #613 copy overlaps GUI8.2 #380 and D2.3 #216. | Z1, after P541 |
| P544–P546 (#33–#35) Ring prerequisites, repair, single contribution | R1 (0.5.89), [ring](pc10-5-6/ring.md); Ring runner passed on `ba07784ed` | Prerequisite chain only: P541 → P544 → P545 → P546. | Z1, in dependency order |
| P547–P548 (#36–#37) Ring fuel and passage | R2, Y1 (0.5.89) | Prerequisite chain only (P545 → P547; P546 and P547 → P548). | Z1, in dependency order |
| P549 (#38) Blocked pursuit through the Ring | R2 (0.5.89); the Ring runner passed on `ba07784ed`, which contains #629's per-part pursuit (0.5.92) | Prerequisite P548 only. | Z1, in dependency order |
| P563 (#49) Explain candidate results | E1 (0.5.89), [debrief](pc10-5-6/debrief.md#e11-235) | The "rolls" clause needs B #613 (settled-fleet debriefs show committed dice to the right audience; live facilitator read). Prerequisite P541. **Owner gate:** whether the closed debrief reveals how the Deep Nebula scouting bonus was made up. | Z1, after B deploys |
| P564–P566 (#50–#52) Enter, close, read after closure | E1, E2 (0.5.89); every full game reached and closed its debrief | Prerequisite chain only: P563 → P564 → P565 → P566. | Z1, in dependency order |
| P576 (#53) Macaw dismantling | C1 (0.5.75); C4B.1 native r6 (0.5.90) | None in behaviour. D #623 rebinds the consent to per-ship revisions and expires it each cycle: Macaw consent tests and the Capybara game on the D release head. | Z1: reconcile, close |
| P579 (#54) Boa reclamation | C2 (0.5.75); C4B.2/C4B.4 r6; Boa reclamation runner passed on `ba07784ed` | None in behaviour. The pending #620 missions lane (`0813592bd`) carries a Boa pick across a regrouped arrival. Owner policy question Q6 (Boa recycling fuel) is separate. | Z1: reconcile, close |
| P581 (#55) Post-damage Scrap | C3 (0.5.75); C4B.3 r6; attack Scrap runner passed on `ba07784ed` | None in behaviour. | Z1: reconcile, close |
| P584 (#56) Capybara vertical | C4A, C4B, C4 (0.5.90): 20 core roles, a Press Officer and two facilitators; full Capybara game on the 0.5.92 final head | PT2 #135: wired into the CI preflight and browser step in batch B (`62808e8e9`), released with B. | PT2 #135 closes on B's deployment; Z1 |
| P585 (#57) Base and expansion isolation | C5.1–C5.5 at the test boundary (0.5.90); played run r1 in batch B (`be679c888`) | Closes after B deploys (coordinator decision of 2026-12-03), after its prerequisite P584. Proof gap kept: no positive base Capybara jump was played; the base jump price is proved at the unit level. | C5 #88 closes on B's deployment; Z1 |
| P618 (#59) Reconnect every projection | L1, L2, L3 (0.5.77, 0.5.89, 0.5.90); eight PC10.3 reconnect runners passed on `746ffc71b` | "Every occupied non-GM role": L3.1's P.D.F., cargo and union cases are route tests only. D #623 S13 changes the turn-entity revision and the client's lifecycle fence. | Z1 rules on L3.1; reconnect runners on the D release head |
| P619 (#60) Candidate retries survive reconnect | Y1–Y3 (0.5.89) | Prerequisite P542 only. | Z1, after P542 |
| P620 (#61) Recover from stale revisions | T2 (0.5.77–0.5.90); #502 stale replies (0.5.92) | T1 #102: 28 player-facing callables still answer a stale request with the generic `stale-revision` error and no current state. **Owner gate:** #461 decision 2; its default (classify and record only) does not meet P620's text. | T1 #102 after the owner's ruling |
| P629 (#62) Protect private projections | Q1, Q2 (0.5.77); Q3 #109 entitled and denied evidence ([ticket-502](batch-c/ticket-502.md#109-p629-boundaries-entitled-and-denied), 0.5.92, deployed); #649 facilitator-only `events` (0.5.91) | D #660 (refusals disclose nothing to a non-member) and the #623 member `updatedAt` timing leak (`9f68a5db1`, not yet in D) are unreleased. #461 decision 1 (the secret roll is never shown) is provisional and fails closed. | Q3 #109 closes on 0.5.92; Z1 after D deploys |
| P631 (#64) Rate-limit expensive callables | B1.2, B1.3 (0.5.78); D #623 reads the limiter clock per attempt | **Owner gate:** B1.1, a budget policy for about 90 session-sized reads and `getCurrentMemberSession`; B1.4, a capacity run on an isolated non-production Firebase project. | B1 #112 |
| P634 (#65) Record security denials privately | B2.1, B2.3, B2.4 local (0.5.78) | **Owner gate:** B2.2, production log sink, retention and Logs Viewer audience. D #660 reorders refusals: the telemetry canary tests on the D head. | B2 #113 |
| P635 (#66) Standard action audit records | J1.1, J1.2, J1.4, J1.5 (0.5.78); J2 complete in 0.5.92 ([ticket-115](batch-c/ticket-115.md)): eight ruling families, replay backfill, and a required revision on the nine remaining vessel commands | **Owner gate:** J1.3, whether "shuttle service" is the recharge action (provisional default). | J1 #114; J2 #115 closes on 0.5.92 |
| P641 (#67) Complete Base game | G1–G3 (0.5.90), 13-player table; mutiny recovery (#651, 0.5.91); Base game to the debrief on `35fbf71fd` (0.5.92 cycle, session `UzagbpB2VW3M2JOMbt7P`) | PT2 #135 (released with B). One continuous Base game on the final candidate. The election-while-split confirm (batch D S4) has not run live. | PT2 #135; Z2 #130 |
| P642 (#68) Complete Capybara game | H1–H3 (0.5.90); full Capybara game on the 0.5.92 final head | PT2 #135; prerequisite P584. One continuous Capybara game on the final candidate. | PT2 #135; Z2 #130 |
| P647 (#69) Ring success | V1 (0.5.89), 9-player roster, two Chromium contexts | Prerequisite P548 only. | Z1, after P548 |
| P649 (#71) Station success | V3 (0.5.89), 12 Auth accounts; Station runner passed on `746ffc71b` | PT2 #135 (released with B); no Station run yet on a head with #589. | PT2 #135; the Station runner at the B release |
| P650 (#72) Terminal failure and recovery | F1, F3, F3A (0.5.89); F2 retained (`2c2acd10`); #630, #624, #629 and #662 (0.5.92, deployed); #651 (0.5.91) | Prerequisite P565. #596 is still open although #648 (0.5.91) fixed the split-fleet stall. #630 residuals: N4, N5, N7 (cycle advance throws on an unprinted coordinate) and the malformed crew escape record repair (pending #620 lane `c0f7d31f2`). No native runner covers a 0.5.91-swapped session or an airspace closure with a retained craft (callable tests do). | Coordinator closes #630, #624, #629, #662 on 0.5.92 and #596 on 0.5.91; Z1 |
| P651 (#73) Final release audit | Z1A (this map) | Every row above, plus the gates in [Full-table, continuous-game and ending obligations](#full-table-continuous-game-and-ending-obligations) and [Owner gates](#owner-gates). | Z1 #128, Z2 #130 |

#### Changed boundaries by PC10.x release

Only the source and consumer boundaries changed after each release's own
evidence are listed, with the focused check or minimal native claim that is
still owed. `npm run proofs:affected` (#657, batch B) chooses the release
reruns; every listed runner is rerun or waived in its release record.

| Release | Changed boundaries since its evidence | Check still owed |
|---|---|---|
| PC10.1 (0.5.74, 0.5.76) | Commands scoped to the actor's part, and scouting and harvests that continue in a part not under attack (#647, #648, 0.5.91); held joiners refused candidate reveals (0.5.92) and Nebula faces (B); `requestScout` refusal order (#660, D); Station P branch removed from the candidate path (#589, B); the three runners wired into CI (#625, B). | `npm run test:pc10-1:emulator` on the B and D release heads (CI runs it when Functions change). Z1's reading of the #451 gate. |
| PC10.2 (0.5.75) | Craft custody and loss on destruction and mutiny swap (#630, 0.5.92); boarding holds (#624, 0.5.92); split-part authority, where Philia and Macaw repair and the Fighter Ace permission are checked only through their host (#647, #645 residual); Macaw consent binding and per-ship revision writers (#623, D); weapon profiles and Escort Wing loss copy (#659, D). | Macaw consent callable tests and the Capybara game on the D release head; wing mission, Boa reclamation, attack Scrap and Gorgoneion runners as `proofs:affected` lists them. |
| PC10.3 (0.5.77) | Facilitator data and stale replies cleared with their authority (#502, 0.5.92); held joiners (#654, 0.5.91); turn-entity revision fallback and lifecycle fence (#623 S13, D); member `updatedAt` (#623, pending); refusal disclosure (#660, D). | The eight PC10.3 reconnect runners, station loss and role reassignment, and the PC10.3 private-audience runner on the D release head; the rules suite. T1 waits on the owner. |
| PC10.4 (0.5.78) | Refusal before the draw (#630, 0.5.92); ruling-family receipts and required revisions (#115, 0.5.92); limiter clock per attempt (#623, D); refusal reordering (#660, D). | Functions suite rows `serverOwnedRandomness`, `securityDenialTelemetry` canaries and the expensive-callable limiter on the D head. No native run is owed apart from B1.4. |
| PC10.5 (0.5.89) | Dead Station Reactor candidate action removed (#589, B); debrief dice audiences and the live facilitator read (#613, B); destruction (#630, 0.5.92); split Wolf attacks (#648, 0.5.91). | `test-pc10-5-station.emulator.mjs` and the debrief reconnect test on the B release head; the PT2 consumers now run in the preflight and browser step. |
| PC10.6 (0.5.89) | Pursuit per part with destroyed and closed ships excluded (#629, 0.5.92); Nebula faces and loss screen (#613, B); destruction, mutiny custody and airspace closure (#630, #662, 0.5.92). | Ring V1 runner, `npm run test:pc10-6:nebula` and the terminal suite (`test-pc10-3-projection-reconnect`) on the B release head. |
| PC10.7 (0.5.90) | Fleet split (0.5.91), mutiny custody (0.5.92), contention and revisions (#623, D) and copy the runners match (#659, D). | The full Base game on the B release head (S9) and the D release head; Base sparse on D. |
| PC10.8 (0.5.90) | Capybara left behind and the Nebula loss projection (#613, B); the C5 isolation runner (B); lock contention (#623, D). | Capybara, Capybara sparse and the C5 isolation runner on the B and D release heads. |
| PC10.9 | This map. | Z1 and Z2, below. |

#### Full-table, continuous-game and ending obligations

Every one stays assigned. Report Auth accounts, active players, browsers,
humans and devices separately; prepared scenes and stitched prefixes earn no
credit.

| Obligation | Latest retained proof | Assigned |
|---|---|---|
| P584 and P642: the 20-player Capybara full table with optional Press, continuous through the Deep Nebula ending | 0.5.90 r6 and the 0.5.92 final head | Z2 #130, on the final candidate |
| P641: one facilitator runs a Base game from lobby to debrief in one session | `35fbf71fd` (13 players, the smallest printed table) | Z2 #130, on the final candidate |
| P648: the same-session Nebula loss, recovery and success | Done; inside the Capybara game | Z2 #130 re-qualifies it |
| P647 and P649: Ring and Station endings through the closed debrief | V1 and V3 (0.5.89); later runner passes on `ba07784ed` and `746ffc71b` | Z1 reconciles; runners per `proofs:affected` at each release; Station waits on PT2 #135 |
| P650: pursuit 10, total loss, destruction, evacuation, mutiny, arrest deadline, abandoned candidate and unresolved call | F1, F3, F3A, F2 (candidate), 0.5.92 repairs | Z1, with #596 and the #630 residuals |
| P651: the full-table twenty-player proof in the final completion gate, final reviews, exact-candidate CI and verified deployment | Not yet run for PC10.9 | Z2 #130 |
| P651: no placeholder control, accessibility, resilience, numbered solo tour, version, changelog and docs | #620, #617, #623 and #659 in batch D (unreleased) | Z1 #128 sweep; Z2 #130 release |

#### Owner gates

The default reading holds until the owner rules; none stops other work.

| Gate | Acceptance | Default until ruled |
|---|---|---|
| #539 GM passphrase (PR #543): a new digest in `serverConfig/gmAccess`, then the merge; #548 follows | P651 security | The live passphrase in public history stays a recorded security gap |
| 0.9.x or 1.0.0 version | P651 version | PC10.9 ships as 0.5.x |
| #461 decision 2 (stale replies) | P620 | Classify and record only; P620 stays open |
| #461 decision 1 (secret roll) | P629 | Never shown; fails closed |
| J1.3 "shuttle service" | P635 | The recharge action |
| B1.1 budget policy and B1.4 non-production Firebase project | P631 | Partly met; capacity unproved |
| B2.2 production log access | P634 | Qualified locally only |
| Point Defence Lasers "Upgraded: +1 target" (#659) | P651 learnable copy | Targets capped at the dice count |
| Deep Nebula scouting-bonus breakdown in the closed debrief (#613) | P563 | Stays hidden |

#### Branch and runtime handoff

This map was prepared on `ticket/129-z1a`, cut from
`integration/batch-d-20261203` at `8c0235c12`. No emulator row, browser or
gameplay runtime was allocated, and no tracker field was written. The tracker
updates it supports are batched by the coordinator after the relevant
deployment, in catalog prerequisite order: P541 before P542, P543, P593,
P544 and P563; P542 before P619; P544 → P545 → P546 and P547 → P548 → P549
and P647; P563 → P564 → P565 → P566; P584 before P585 and P642. Z1A
prepares the inventory only; Z1 approves each acceptance.

### Release grouping

Release numbers describe owner-facing playable increments, not extra campaign
prompts or an independent completion ledger. Code-only preparation can proceed
at a genuinely ready frontier; the plan does not impose a serial lock on every
ticket. Reconcile each product release with its settled predecessor and the
current main. Do not import unproved later functionality just to publish a
smaller checkpoint.

| Checkpoint | Playable outcome | Tickets | Count | Genuine dependency boundary |
|---|---|---|---:|---|
| **PC10.1 — Scientist and Explorer fieldwork** | Research, scout, harvest and use private candidate preparation through ordinary controls. | [S1](pc10-tickets/03-s1.md), [S2](pc10-tickets/04-s2.md), [X1](pc10-tickets/05-x1.md), [X2](pc10-tickets/06-x2.md), [D1](pc10-tickets/14-d1.md), [D2](pc10-tickets/15-d2.md), [PT1](pc10-tickets/55-pt1.md), [PT2A](pc10-tickets/56a-pt2a.md), [PT3](pc10-tickets/57-pt3.md), [BP1](pc10-tickets/62-bp1.md) | 10 | Existing catalog prerequisites; PT2A before the affected Base rehearsal; owner-approved BP1 privacy repair before release. |
| **PC10.2 — Wing, PDF and expansion actions** | Operate wings, boarding and missions, then use Macaw/Boa/Scrap with truthful outcomes. | [W1](pc10-tickets/01-w1.md), [W2](pc10-tickets/02-w2.md), [P1](pc10-tickets/07-p1.md), [P2](pc10-tickets/08-p2.md), [C1](pc10-tickets/09-c1.md), [C2](pc10-tickets/10-c2.md), [C3](pc10-tickets/11-c3.md), [PT2B](pc10-tickets/56b-pt2b.md) | 8 | Existing mechanic prerequisites; PT2B preserves the current Sol diagnosis owner. |
| **PC10.3 — Resilient private sessions** | Recover current seats, drafts, projections and clocks while keeping private audiences separate. | [L1](pc10-tickets/24-l1.md), [L2](pc10-tickets/25-l2.md), [L3](pc10-tickets/26-l3.md), [T1](pc10-tickets/27-t1.md), [T2](pc10-tickets/28-t2.md), [Q1](pc10-tickets/32-q1.md), [Q2](pc10-tickets/33-q2.md), [Q3](pc10-tickets/34-q3.md), [PT4](pc10-tickets/58-pt4.md) | 9 | Each recovery follows its own current source contract; L3 consumes L1/L2 and T2 consumes T1. |
| **PC10.4 — Fair automatic actions and receipts** | Use server-owned randomness and automatic procedures with private attributable results and fair limits. | [U1](pc10-tickets/35-u1.md), [U2](pc10-tickets/36-u2.md), [B1](pc10-tickets/37-b1.md), [B2](pc10-tickets/38-b2.md), [J1](pc10-tickets/39-j1.md), [J2](pc10-tickets/40-j2.md), [PT5](pc10-tickets/59-pt5.md) | 7 | B2 retains U1/U2 and canonical P630; J2 consumes J1. PT5 does not wait for PT4. |
| **PC10.5 — Station liberation and closed history** | Arrive at the Station, resolve repeat attacks, contribute Reactor power, activate and recover debrief/history. | [A1](pc10-tickets/20-a1.md), [A2](pc10-tickets/21-a2.md), [Y3](pc10-tickets/31-y3.md), [V3](pc10-tickets/43-v3.md), [E1](pc10-tickets/22-e1.md), [E2](pc10-tickets/23-e2.md), [PT2C](pc10-tickets/56c-pt2c.md), [PT2](pc10-tickets/56-pt2.md) | 8 | D1 for candidate recovery, A1→A2→Y3/V3, E1→E2. PT2 composes its independent A/B/C consumers. |
| **PC10.6 — Ring, Nebula and terminal recovery** | Use Ring passage and Nebula mechanics and recover terminal/arrest/ruling branches. | [R1](pc10-tickets/16-r1.md), [R2](pc10-tickets/17-r2.md), [Y1](pc10-tickets/29-y1.md), [V1](pc10-tickets/41-v1.md), [N1](pc10-tickets/18-n1.md), [N2](pc10-tickets/19-n2.md), [Y2](pc10-tickets/30-y2.md), [F1](pc10-tickets/44-f1.md), [F3](pc10-tickets/46-f3.md), [F3A](pc10-tickets/46a-f3a.md) | 10 | D1, Station P559/A2 and E2 remain required where recorded; R1→R2→Y1/V1 and N1→N2→Y2. |
| **PC10.7 — Complete Base game** | Play one authentic full Base game through debrief, with required sparse-roster recovery and optional GM races. | [G1](pc10-tickets/47-g1.md), [G2](pc10-tickets/48-g2.md), [G3](pc10-tickets/49-g3.md) | 3 | Affected role mechanics, E2, L3/T2 and focused PT2A/PT2 checks must be ready for the corresponding claims. |
| **PC10.8 — Complete Capybara game and Nebula ending** | Play the full expansion composition and the same-session Nebula loss/recovery/success/debrief. | [C4A](pc10-tickets/12a-c4a.md), [C4B](pc10-tickets/12b-c4b.md), [C4](pc10-tickets/12-c4.md), [C5](pc10-tickets/13-c5.md), [H1](pc10-tickets/50-h1.md), [H2](pc10-tickets/51-h2.md), [H3](pc10-tickets/52-h3.md), [V2](pc10-tickets/42-v2.md) | 8 | C1/C2/C3, N2/Y2, E2, L3/T2 and repaired PT2B/PT2 consumers; keep the internal full-game sequence together. |
| **PC10.9 — Final game release and tracker handoff** | Release the reconciled complete game and verified evidence; prepare/import/cut over the requested tracker safely. | [Z1A](pc10-tickets/53a-z1a.md), [Z1](pc10-tickets/53-z1.md), [Z2](pc10-tickets/54-z2.md), [PT7A](pc10-tickets/61a-pt7a.md), [PT7B](pc10-tickets/61b-pt7b.md), [PT7](pc10-tickets/61-pt7.md) | 6 | Z1A and PT7A can prepare early. Final Z1/Z2 require all original acceptances; tracker cutover requires PT7B verification and settled writes. |

F2 and implemented PT6 remain carry-forward work outside these 69 unfinished briefs (including the October 17 owner-approved BP1 repair).
PT2A/B/C, F3A, Z1A and PT7A/B refine existing tickets; they are not new prompts.
PT7 inventory can proceed early, and cutover waits for a settled verified import.
Tracker migration does not gate a player action or authorize an extra game run.
The currently configured catalog remains authoritative until cutover succeeds.

### Playable release and proof contract

Each added check must protect a distinct failure; extend existing coverage where
practical. Consolidate or retire redundant/internal-only checks only with
evidence of the surviving required protection; never delete a failing check
merely to make the candidate pass. Apply this to every prepared future brief.

Each PC10.x release has one reconciled candidate, appropriate focused checks,
required independent authority/privacy review, independent actual-build
typography review, supported responsive/keyboard/navigation checks, version and
concise changelog, exact-candidate CI and verified exact-main deployment. Reuse
accepted unaffected evidence and existing gates. The one-candidate batching rule
now applies to **each PC10.x release**, rather than holding every increment for
one large PC10 release; it still forbids a CI/release cycle per worker or ticket.
Published releases are independently playable, with a numbered optional solo
tour and honestly labeled prepared states. Prepared tours do not prove gameplay.
0.9.x and 1.0.0 keep their separate owner-authorization boundaries.

For the remaining checkpoint sequence, follow the owner's pipeline: a human
uses `/grill-with-docs`, then the human or an authorized bot uses `/to-spec` and
`/to-tickets`. The bot runs `/implement-spec` through required review,
acceptance, exact-candidate CI and verified release, then runs `/retro` on that
released checkpoint/session. Useful retrospective findings proceed through
existing authorized tickets, or an authorized `/to-tickets` step when needed,
then `/implement-spec` through another verified release. Repeat for substantive
authorized work; surface new product/scope decisions and required security
approvals to the owner. A retrospective and its follow-up implementation occur
after release and do not gate an otherwise qualified release.
Repeated acceptance/capture failures without new discriminating evidence follow
the [acceptance-loop recovery exception](AGENT_EXECUTION_POLICY.md#acceptance-loop-recovery)
before that affected checkpoint resumes; the post-release pipeline continues
for other findings.

The owner’s one-sitting checks for each release are:

- **PC10.1:** Can I perform research/scouting/harvesting, see the real cost and private result, return to my chooser and recover the same result after reload?
- **PC10.2:** Can I follow a wing or boarding action and a legal salvage/reclamation action from available control to paid result, with a clear denied/retry state?
- **PC10.3:** Can I return after dropout, recover my legal station/draft/result, understand a stale-action retry and keep other roles’ private information hidden?
- **PC10.4:** Can I make a supported automatic action, see the result/cost/retry or limit, and have an entitled GM recover its original private procedure receipt?
- **PC10.5:** Can I follow Station attack, liberation and contribution to activation, recover an interrupted payment once, then close and read the entitled debrief?
- **PC10.6:** Can I understand passage fuel and a committed candidate outcome, recover a loss or interrupted ruling/arrest, and see the legal next action or real ending?
- **PC10.7:** Can one facilitator run the normal Base setup, maintenance, movement, scout, mission, combat, deduction and crisis through a genuine ending without manual calculation?
- **PC10.8:** Can the real expansion roster use both roles, Scrap, d8 targeting, mission, combat and jump, then recover the same Nebula game through success and debrief?
- **PC10.9:** Does the released complete game match the optional numbered solo tour and true catalog totals, with usable guidance, no placeholder control and verified deployment?

Full Base G1→G2 and the C4A→C4B→C4/H1→H2 Capybara composition stay within
their respective same fresh authenticated sessions and releases. If stopped,
retain the exact failure and strict owned-resource return; a later allocation
must recreate a fresh valid sequence or resume an actually retained session.
Do not stitch unrelated successful prefixes into continuous-game evidence.
Sparse/recovery and optional-GM claims use the smallest cohort that proves them;
full-table obligations remain where explicitly required. Report Auth accounts,
active players, browsers, humans and physical devices separately.

### Focused checks before another long gameplay run

Use the merged `npm run test:proof-preflight` first. For actual Red Alert
controls/selectors, also use `npm run test:proof-redalert-browser` with the locked
Playwright Chromium already installed, or install it through the existing
managed-browser step. Neither command allocates emulators; the browser smoke
is an inert consumer check, not gameplay or complete rendered acceptance.

The next affected run also requires its bounded **actual consumer** checks:

| Run family | Checks required before allocating its long runtime | Stop condition |
|---|---|---|
| Base / PT2A / G1–G2 | Existing election GM return/ballot-delayed-mount checks; actual role-entry actor-versus-live-snapshot contract; maintenance/research readiness; source interruption before governance. | Any relevant navigation/readiness/order check fails, or the original-source next action is not explained. |
| Capybara / PT2B / C4–H2 | Meaningful RED then repair for attempt-7 alert/GM matching; existing Capybara consumer, actor/cache isolation, current combat choice and same-session Nebula original-actor loss/reload/retry checks. | The visible source alert still has no exact original-GM match; no new long setup for diagnosis. |
| Station / PT2C / A1–V3 | Retained current-cycle Station attack sequence; single authenticated choice read and closed-boarding preservation; contribution lost-ack/reload/exact replay; entitled private ending and actual dialog Continue. | Any identity/App/Auth/App Check/document/deadline or contribution-result check fails. Cancelled old plan remains unusable. |
| Changed specialist callable | Existing actual-handler fresh-action denial after applicable actor/home/current-host settlement, transaction-race denial and exact committed replay after settlement, plus foreign/payload/receipt negatives. | Failed authority/replay check; do not substitute a final-state fixture for its real consumer transition. |

At preserved candidate `aa9dca78`, the relevant retained files include
`pc10-election-gm-navigation.browser.test.mjs`,
`pc10-base-maintenance-readiness.browser.test.mjs`,
`pc10-base-research-readiness.browser.test.mjs`,
`pc10-political-crisis-arrest-proof.test.mjs`,
`pc10-capybara-full-gameplay.test.mjs`,
`pc10-capybara-nebula-continuation.test.mjs`,
`pc10-candidate-station-ui-proof.recovery.test.mjs` and
`test-pc10-combat-single-server-reinspection.mjs`, all under `scripts/`.
Reconcile only the selected family into the intended candidate; run its Node
checks with `node --experimental-vm-modules --test` and the selected real files.
Some are still candidate-only. A missing module or fixture/setup import is a
preflight failure, not meaningful gameplay RED. PT2 keeps the selected commands
maintained in existing local/CI entry points; PT3 supplies its real compiler
negative control rather than a new imaginary typecheck command.

After those pass, qualify a changed role/action in a small legitimate native
setup where necessary before the full sequence. New functional repairs retain
observed meaningful RED in a separate test-only commit, then GREEN. Green tests
and builds are not native acceptance. Before an authorized allocation, use the
[existing proof-tooling guide](agents/proof-tooling.md) to bind checkout/commit, complete compiled import
tree, helpers, served environment, original actors, project/ports, processes and
original work/return deadlines. Freeze inputs until strict return; keep the
primary failure, inspect owned descendants/listeners, and release only owned
resources. No stale plan or deadline is reused.

### Future work uses the same small-release shape

The following briefs prepare existing scope only. They add no campaign prompt,
mechanic or deadline, start no implementation and do not expand authorization.
At activation, reconcile the final PC10 handoff, affected source and current
owner decisions. Every ticket maps a mounted control through authoritative
request/result/recovery; split any overlarge concrete gap before building.
Independent preparation is not permission to run later checkpoints concurrently.

PC11’s earlier eleven-component live-base guidance extraction and accepted
normal-flow/rendered evidence already shipped in 0.5.71 (PR 16). Preserve that
work and its historical limitations. PC11.x below covers **remaining** cross-game
guidance against the completed PC10 behavior, not a rebuild of that extraction.
PC12 remains unstarted and conditional on the owner’s concrete architecture
assessment/activation decision; its plan is not an emulator-as-product security
claim. Firebase stays primary, cloud data/deployment intact, no cloud/LAN sync
is implied, and no Wi-Fi credential is committed or network security changed.

| Prepared checkpoint | Playable/review outcome | Tickets | Count | Original dependency or trigger |
|---|---|---|---:|---|
| **PC11.1** | Remaining movement, resources and scouting guidance | [GUI1](future-tickets/gui1-understand-ordinary-movement-and-jump-choices.md), [GUI2](future-tickets/gui2-understand-resource-and-trade-handoffs.md), [GUI3](future-tickets/gui3-understand-scouting-and-discovery-results.md) | 3 | After PC10 and the existing eligible post-PC10 handoff; preserve released 0.5.71 extraction. |
| **PC11.2** | Remaining specialist, mission and combat guidance | [GUI4](future-tickets/gui4-understand-research-and-specialist-choices.md), [GUI5](future-tickets/gui5-understand-maintenance-and-mission-steps.md), [GUI6](future-tickets/gui6-understand-combat-wings-and-boarding.md) | 3 | At PC11’s sequential turn; reconcile actual mounted action/source availability before copy. |
| **PC11.3** | Private-action and candidate guidance | [GUI7](future-tickets/gui7-understand-private-political-and-wolf-actions.md), [GUI8](future-tickets/gui8-understand-ring-nebula-and-station-preparation.md), [GUI9](future-tickets/gui9-understand-endings-and-entitled-debrief-history.md) | 3 | Uses the completed PC10 mechanics and private result boundaries, not new mechanics. |
| **PC11.4** | Recovery guidance and complete cross-game tour | [GUI10](future-tickets/gui10-understand-waiting-stale-and-recovery-states.md), [GUI11](future-tickets/gui11-read-and-navigate-the-complete-guidance.md), [GUI12](future-tickets/gui12-complete-the-remaining-cross-game-guidance-tour.md) | 3 | GUI12 consumes the earlier remaining guidance; preserve current source-bound accepted work. |
| **PC12.1** | Conditional local playable slice | [OFF1](future-tickets/off1-start-the-local-game-host-without-wan.md), [OFF2](future-tickets/off2-join-locally-with-private-player-and-gm-authority.md), [OFF3](future-tickets/off3-commit-one-authoritative-local-action.md) | 3 | Unstarted; owner architecture/activation decision after the earlier sequence. |
| **PC12.2** | Conditional durable local recovery | [OFF4](future-tickets/off4-recover-durable-local-play-after-host-restart.md), [OFF5](future-tickets/off5-reconnect-the-original-local-player.md), [OFF6](future-tickets/off6-resolve-concurrent-local-actions-once.md) | 3 | OFF3 authoritative local slice; use its actual store/identity/transport. |
| **PC12.3** | Conditional remaining local game parity | [OFF7](future-tickets/off7-play-local-movement-and-mission-workflows.md), [OFF8](future-tickets/off8-play-local-combat-and-private-role-workflows.md), [OFF9](future-tickets/off9-finish-local-candidate-and-terminal-paths.md) | 3 | Local durability, reconnect and concurrent mutation contracts are ready. |
| **PC12.4** | Conditional LAN join and offline complete game | [OFF10](future-tickets/off10-join-the-local-host-from-its-qr.md), [OFF11](future-tickets/off11-complete-a-wan-disconnected-multi-client-game.md), [OFF12](future-tickets/off12-release-the-qualified-local-backup.md) | 3 | Full source parity, local QR and disconnected multi-client proof before backup release. |
| **ACCESS.1** | Optional non-color shared states | [ACCESS1](future-tickets/access1-audit-color-only-information.md), [ACCESS2](future-tickets/access2-choose-don-t-rely-on-color-in-settings.md), [ACCESS3](future-tickets/access3-read-shared-states-without-color.md) | 3 | Deferred until verified PC10 and full-app release; no 0.9 delay or PC11 reopening. |
| **ACCESS.2** | Optional non-color game displays | [ACCESS4](future-tickets/access4-read-map-and-dradis-meaning-without-color.md), [ACCESS5](future-tickets/access5-read-remaining-game-outcomes-without-color.md), [ACCESS6](future-tickets/access6-verify-and-release-complete-non-color-coverage.md) | 3 | ACCESS audit and optional mode; finish the existing app-wide coverage. |
| **POST-ALERT.1** | Real-play Wolf-alert review | [ALERT1](future-tickets/alert1-review-the-wolf-alert-after-real-play.md), [ALERT2](future-tickets/alert2-apply-or-record-the-bounded-alert-decision.md) | 2 | After 1.0 AND actual real play. This review is not moved ahead of its trigger. |


Each PC11.x and activated PC12.x increment is a playable release, with the same
bounded implementation and release contract as PC10.x. Smaller future ticket
counts reflect their still-unvalidated service/guidance boundaries; they are
not permission to hide a broad implementation inside a short title. At shaping,
resolve concrete architecture and split oversized work before committing code.

Preserve the existing order: finish PC10, reconcile existing eligible post-PC10
work, then the remaining PC11 scope, then conditional PC12. Triggered deferred
items are not unconditional blockers: the Wolf-alert review still waits for
both 1.0 and real play; the color work follows verified PC10/full-app release
without delaying 0.9 or reopening PC11. The earlier October 10 date is historical,
not a new delivery promise. Retain the limited CC0 rights/provenance exclusions,
unchanged third-party assets/notices and the separate local-paper owner; this
planning does not publish source material or broaden a license.

## Approved smallest execution refinements on October 28

The owner requested the smallest independently verifiable units and explicitly approved hands-off publication. [The complete numbered refinement](EXECUTION_REFINEMENTS.md) and [its generated dependency chart](EXECUTION_REFINEMENT_DEPENDENCIES.md) subdivide the existing open PC10 and held-future briefs. They preserve the fixed 48-ID PC10 scope, 751-prompt endpoint, accepted source-bound evidence, existing release sequence, gameplay pause and every future hold. The children do not activate future mechanics or grant a restricted version.

## PC10.1 execution activated — 2026-11-04

The owner asked to implement the next checkpoint, then directed: “We should
only be working on the next checkpoint which should be 10.1 … using github
issues as the tracker.” This activates execution for **PC10.1 — Scientist and
Explorer fieldwork** only: briefs S1, S2, X1, X2, D1, D2, PT1, PT2A and PT3 and
their refinement children. PC10.2–PC10.9 keep their paused execution, and every
held future brief stays held. No new ticket is created: activation is a change
to the existing brief issues' own execution fields (#76, #77, #78, #79, #89,
#90 and #132; #131 and #136 are already approved repairs) through the existing
tracker writer, plus their refinement children. GitHub Issues remain the
mutable authority.

The preserved candidate refs are now published on origin, so they can be read
directly. PC10.1 starts from current main and imports **only the PC10.1 family**
from the candidate, with its own helpers and fixtures. Whole-candidate merging
is excluded because it would import unproved later-checkpoint behavior into
this release. Z1A still reconciles the remaining candidate evidence at later
integration boundaries. This activation changes no completion status,
acceptance, checkpoint membership or the 751-prompt endpoint, and grants no
0.9.x/1.0.0 version authorization. PC10.1 release gates are unchanged.

## PC10.2 execution activated — 2026-11-05

PC10.1 shipped as 0.5.74 (#432, #440). The owner then directed: “complete the
next checkpoint”, and “bulldoze until the work is done, don’t wait for me.”
This activates execution for **PC10.2 — Wing, PDF and expansion actions**
only: briefs W1, W2, P1, P2, C1, C2, C3 and PT2B (#74, #75, #80, #81, #82, #83,
#84, #133) and their refinement children. PC10.3–PC10.9 keep their paused
execution, and every held future brief stays held. GitHub Issues remain the
mutable authority.

As with PC10.1, the slice starts from current main and imports only the PC10.2
family from the published candidate refs, with its own helpers and focused
tests; whole-candidate merging stays excluded. Activation does not settle open
source questions: AMB-06 still gates C1 deliberate Macaw dismantling until an
owner decision is recorded, and any other unresolved rule question is surfaced
rather than invented. This activation changes no completion status,
acceptance, checkpoint membership or the 751-prompt endpoint, and grants no
0.9.x/1.0.0 version authorization. PC10.2 release gates are unchanged.

### PC10.2 release candidate — 2026-11-05

Version 0.5.75 is the PC10.2 release candidate, reconciled with main and the
final review repairs (integration `88f26dc1`). It ships W1/W2 Wing Commander
bay builds with blocker reasons, Bravo launch state, fighter-wing exchange and
post-mission rebuild; P1/P2 P.D.F. Colonel Fighter Bay, Escort Wing, Chepu
security team, boarding relocation, news relay with an optional Press hand-off
and mission bonuses; C1 Macaw dismantling with distinct player consent; C2 Boa
reclamation choice and result; C3 one-time attack Scrap collection; and the
PT2B population-alert binding. The catalog still reads 703/751 (93.61%); no
prompt status changed.

Evidence so far is local: unit, Functions and component tests, Firestore rules
on the emulator, and the `test-pc10-2-*` emulator proofs for wing missions, Boa
reclamation and attack Scrap. The named-callable deployment audit
(`scripts/pc10-2-deployment-consumers.json`) selects every changed callable
without a broad Functions fallback. Exact-commit CI, deployment, and gameplay
on the live site with real accounts are not yet verified.

## PC10.3 execution activated — 2026-11-10

PC10.2 shipped as 0.5.75 (#456; Deploy run 42164907901), and the PC10.1
close-out shipped as 0.5.76 (#457). On 2026-11-10 the owner asked to
“complete the next checkpoint” and, told that PC10.2 had already shipped,
chose “PC10.3”. This activates execution for **PC10.3 — Resilient private
sessions** only: briefs L1, L2, L3, T1, T2, Q1, Q2 and Q3 (#99, #100, #101,
#102, #103, #107, #108, #109; PT4 #137 is already an approved repair) and
their refinement children (#239–#254, #264–#271, #301, #302). PC10.4–PC10.9
keep their paused execution, and every held future brief stays held. No new
ticket is created: activation is a change to the existing brief issues' own
execution fields through the existing tracker writer. GitHub Issues remain the
mutable authority.

As with PC10.2, the slice is built ticket by ticket on current main, with its
own helpers and focused tests; nothing is imported wholesale from the
published candidate refs. A candidate commit is imported only where it applies
cleanly to the PC10.3 family, and whole-candidate merging stays excluded. L3
consumes L1 and L2, and T2 consumes T1; each recovery follows its own current
source contract. Activation does not settle open source questions: any
unresolved rule or audience question is surfaced rather than invented. This
activation changes no completion status, acceptance, checkpoint membership or
the 751-prompt endpoint, and grants no 0.9.x/1.0.0 version authorization.
PC10.3 release gates are unchanged.

### PC10.3 release candidate — 2026-11-10

Version 0.5.77 is the PC10.3 release candidate, reconciled with main and the
review repairs (integration `330b5c61`). It ships L1 membership, seat, ship,
group and shuttle recovery on reconnect, a station lost while away (including
one the facilitator released and another player took) that returns the player
to station select with safe drafts kept, and presence that keeps the seat alive
while a resume is outstanding; L2 mission, attack, candidate and debrief
projections that refresh on reconnect; L3 all-player disconnect recovery in
which the cycle clock resumes its paused window and an open crisis report
reopens; T1 a stale Civil Unrest grievance that reopens the team listener and
retries the kept draft, with committed or unauthorized retries held locked; T2
a queued command that is kept until the session is server-fresh again and
replayed once for the server to re-authorize after a station or roster change,
with the player told when it was not completed or expired; Q1/Q2 loyalty, Wolf,
private-note, organiser-chart and navigation audiences, with a different
account on the same browser dropping the previous account's queued private
commands; Q3 private mission hands and hidden bonuses, and the Abandoned Wolf
Supply Outpost's secret d6 difficulty withheld from member projections; and the
PT4 emulator-row ownership repair (tooling only). The catalog still reads
703/751 (93.61%); no prompt status changed.

Evidence so far is local. L1.1–L1.3, L3.2, T2.3 and L3.3 are proven with two
real browsers on the emulator. Real-browser emulator proofs now also exist as
`scripts/test-pc10-3-*.emulator.mjs` for station loss (L1.4, T2.1), role
reassignment (T2.2), mission reconnect (L2.1) and a staggered all-player
disconnect with a queued command (L3.2). The mission reconnect and all-player
disconnect proofs pass. The station-loss and role-reassignment proofs pass most
runs (3 of 5 and 4 of 5 at the last count); their remaining failures trace to
two defects that also exist on main and are not fixed in this release: the app
can sign in anonymously twice, so a member is occasionally dropped right after
joining, and station entry gives up without a message when session freshness
flickers during a reconnect, so a reselect can silently fail. L2.2 (#244)
attack recovery remains at fixture-level evidence. These proofs found three
session defects that this release fixes: a queued command dropped on a
freshness flicker, a cast member whose released seat was taken not being sent
to station select, and a resume retry that never stopped. The independent
review of that last repair is in progress.

L2.3 (#245) and L2.4 (#246) are only partly met, because candidate
contribution actions and closed-session debrief reads belong to PC10.5–PC10.6,
and L3.1 (#247) inherits that limit. Q3.2's redaction rests on the provisional
PC10.3-Q3.2 ruling in `PRODUCT_MILESTONE_ASSUMPTIONS.md`; no entitled reader of
the secret roll exists yet, and missions resolved before this release keep the
old thresholds in a stored member pointer until it is rewritten (the browser
hides them on read). The named-callable deployment audit
(`scripts/pc10-3-deployment-consumers.json`) selects every changed callable
without a broad Functions fallback. Exact-commit CI, deployment, and gameplay
on the live site with real accounts are not yet verified.

## PC10.4 execution activated — 2026-11-14

PC10.3 shipped as 0.5.77 (#460; Deploy run 42884874744), and the live site's
`build-version.json` reported 0.5.77 on 2026-11-14. That day the owner asked
to “work on the next decimal checkpoint”. This activates execution for
**PC10.4 — Fair automatic actions and receipts** only: briefs U1, U2, B1, B2,
J1 and J2 (#110–#115; PT5 #138 is already an approved repair) and their
refinement children (#272–#293). PC10.5–PC10.9 keep their paused execution,
and every held future brief stays held. No new ticket is created: activation
is a change to the existing brief issues' own execution fields through the
existing tracker writer. GitHub Issues remain the mutable authority.

As with PC10.3, the slice is built ticket by ticket on current main, with its
own helpers and focused tests; nothing is imported wholesale from the
published candidate refs. B2 follows U1 and U2, and J2 consumes J1; each
follows its own current source contract. Activation does not settle open
source questions: any unresolved rule or audience question is surfaced rather
than invented. This activation changes no completion status, acceptance,
checkpoint membership or the 751-prompt endpoint, and grants no 0.9.x/1.0.0
version authorization. PC10.4 release gates are unchanged.

### PC10.4 release candidate — 2026-11-14

Version 0.5.78 is the PC10.4 release candidate, built on current main as one
integration branch with independent risk review and its repairs. It ships U1/U2
proof that dice, accuracy, combat, cards, decks, compositions and clues ignore
client-supplied results (with one repair: the generic dice roller now replays an
exact retry instead of rolling again); B1 a per-member budget for the
automatic fleet-navigation read, paced client refreshes that keep the last plot
when limited, and proof that limits stay per account and session; B2 private
security-denial telemetry for every game callable through the Functions logger,
with hashed identifiers and no payload values; J1 queryable action metadata for
fighter construction, shuttle cargo, recharge and repairs; J2 a private GM-only
record of each automatic procedure's choice and committed result with a GM
console panel, and `addShipDamage` requiring a revision so two facilitators
cannot apply one damage twice; and the PT5 runtime-diagnostics tooling repair.
The catalog still reads 703/751 (93.61%); no prompt status changed in this
candidate.

Per-child evidence and the reconciled P630 inventory are in the
[PC10.4 execution record](PC10_4_EXECUTION_RECORD.md). All P630 acceptance is
met locally; P630 becomes eligible for closure once exact-commit CI and
deployment are verified. B1.1 (#279) is partly met: about 90 deliberate
session-sized reads have no budget, which is a per-action policy decision for the
owner. B1.4 (#282) is blocked on an isolated non-production Firebase project.
B2.2 (#284) lacks production log-sink, retention and audience verification. J1.3
(#289) rests on a provisional reading of "shuttle service" as the recharge
action. J2 leaves the eight facilitator-ruling families and legacy-receipt detail
backfill as follow-ups. The named-callable deployment audit
(`scripts/pc10-4-deployment-consumers.json`) selects all 228 wrapped callables
plus the casting command, Hosting and rules, without a broad Functions fallback.
Exact-commit CI, deployment, and gameplay on the live site are not yet verified.

## PC10.5 and PC10.6 execution activated together — 2026-12-01

PC10.4 shipped as 0.5.78 (#462), and main has since released through 0.5.88.
On 2026-12-01 the owner asked for "a significant chunk" of the remaining
tickets "in one go", adding "we're low on time". This activates execution for
**PC10.5 — Station liberation and closed history** and **PC10.6 — Ring,
Nebula and terminal recovery** together, as one integration branch and one
release candidate:

- PC10.5 briefs A1, A2, Y3, V3, E1, E2, PT2C and PT2 (#95, #96, #106, #118,
  #97, #98, #134, #135) and their refinement children.
- PC10.6 briefs R1, R2, Y1, V1, N1, N2, Y2, F1, F3 and F3A (#91, #92, #104,
  #116, #93, #94, #105, #119, #120, #121) and their refinement children.

PT2C (#134) and F3A (#121) move from planning-only to ready-for-agent with
this activation. PC10.7–PC10.9 keep their paused execution, and every held
future brief stays held. Candidate #461 (returning-player recovery) joins the
batch because it carries the remaining PC10.3 leaves #242, #244, #252, #253
and #270. No new ticket is created: activation changes the existing brief
issues' own execution fields through the existing tracker writer, and GitHub
Issues remain the mutable authority.

Recorded dependencies still hold inside the batch: PT2C.1 before A1, A1→A2→Y3
and V3, E1→E2 before F1, F3 and the end-to-debrief proofs, R1→R2→Y1→V1 (V1
also needs A2 and E2), and N1→N2→Y2. Lanes build ticket by ticket on the
integration branch with their own helpers and focused tests; nothing is
imported wholesale from the preserved candidate refs. Activation does not
settle open source questions: an unresolved rule or audience question takes
the fail-closed reading and is recorded as an assumption. This activation
changes no completion status, acceptance, checkpoint membership or the
751-prompt endpoint, and grants no 0.9.x/1.0.0 version authorization. The
PC10.5 and PC10.6 release gates are unchanged and apply to the combined
candidate.

### Owner pause: offline local play — 2026-12-01

During the PC10.5 + PC10.6 batch the owner said: "let's pause the offline
local play ticket please." The offline local play family (OFF1–OFF12, briefs
#162–#173 and children #394–#420) stays held and inactive. Do not release its
hold, activate it or build it, even after its recorded trigger is met, until
the owner lifts this pause. Every other held future brief keeps its existing
hold and trigger.

### PC10.5 and PC10.6 release candidate — 2026-12-01

Version 0.5.89 is the combined PC10.5 and PC10.6 release candidate, built as
one integration branch (`integration/pc10-5-6-20261201`) and reconciled with
main. It ships:

- Station arrival and repeat combat, in which survivors keep their damage;
  liberation by combat; Reactor contributions from the ship console, with
  lost-acknowledgement recovery; and activation that wins the game.
- Ring repair, contributions, per-ship fuel and passage, and sabotage, now on
  the shared command receipts and the GM procedure record.
- The Deep Nebula long jump: losses, the Home or Deluxe threshold, the
  repeat lock and recovery.
- One shared settlement rule that commits every ending exactly once, through
  an explained, closable debrief that original players can reread after
  closure.
- Ships that reach New Eden, are lost in the Nebula or give their Reactor
  leave play: their actions close, Wolves stop targeting them, and pursuit
  stops threatening a group with nobody left in play.
- Terminal, arrest and ruling recovery.
- The returning-player work from candidate #461 and #597.
- Responsive and 200%-text repairs to the Roles screen, escape screens, the
  debrief and the candidate panel.

The catalog reads 704/751 (93.74%) after P630 (#63) closed with reviewed
evidence.

Per-ticket acceptance, the three independent risk reviews and their repairs,
the independent typography review (passed at 75c1a44f5), native emulator and
real-browser proofs, recorded assumptions and the owner policy questions are
in the [PC10.5 + PC10.6 execution record](PC10_5_6_EXECUTION_RECORD.md).

Not met in this candidate:

- L1.4 (#242) and T2.1 (#252) are partly met. Station loss passed 9 of 10
  runs; the residual stall is attributed to a development-only StrictMode
  double mount (#618), and #615 tracks the rest.
- L3.1 (#247) and PT2 (#135) were not worked.
- V2 (#117) belongs to PC10.8.

Follow-ups #605–#618 are filed for the next batch. Offline local play stays
paused by the owner. Exact-commit CI, deployment and gameplay on the live
site are not yet verified.

## PC10.7 and PC10.8 execution activated together — 2026-12-01

PC10.5 and PC10.6 went up for release as 0.5.89 (#619). The owner's standing
instruction of 2026-12-01 was: "once this is all done, immediately grab the
next set of tickets to take live and take them live, forever, until done
please." This activates execution for **PC10.7 — Complete Base game** and
**PC10.8 — Complete Capybara game and Nebula ending** together, as one
integration branch (`integration/pc10-7-8-20261201`) and one release
candidate:

- PC10.7: briefs G1, G2 and G3 (#122, #123, #124) and their refinement
  children.
- PC10.8: briefs C4A, C4B, C4, C5, H1, H2, H3 and V2 (#86, #87, #85, #88,
  #125, #126, #127, #117) and their refinement children.

The batch also carries the follow-up candidates #605–#618 filed during the
previous batch, and L3.1 (#247). PC10.9 keeps its paused execution. Every
held future brief stays held, and offline local play stays paused by the
owner. No new ticket is created: activation changes the existing brief
issues' own execution fields through the tracker writer.

The full-game claims stay continuous. G1→G2 and the C4A→C4B→C4/H1→H2
composition each run in one fresh authenticated session, and no
unrelated successful prefixes are stitched together. This activation changes
no completion status, acceptance, checkpoint membership or the 751-prompt
endpoint, and grants no 0.9.x/1.0.0 version authorization. The PC10.7 and
PC10.8 release gates are unchanged.

### PC10.7 and PC10.8 release candidate — 2026-12-01

Version 0.5.90 is the combined PC10.7 and PC10.8 release candidate, built as
one integration branch (`integration/pc10-7-8-20261201`) from the 0.5.89
candidate. It ships:

- One full Base game, and one full Capybara game that continues to the Deep
  Nebula ending, each played in one fresh session from setup through the
  closed debrief; plus sparse rosters, dropout recovery and races between
  optional facilitators for both.
- Pursuit that changes once per fleet-group jump by the change in distance
  from 0000, with the facilitator's emergency decision after every rise to 10.
- The Admiral operating the AEGIS Battle Sheet when no Executive Officer is
  seated (owner decision on #628), and attack choices that a replacement role
  or a support-craft holder without its owner console no longer holds open
  (#634, #638, #640).
- Wolf attack holds the facilitator can see and remedy, which keep the dice
  already drawn, and craft that leave a destroyed or lost ship safely.
- Endings that explain every route, stranded Reactor ships, and mission
  rewards the facilitator can always deliver.
- Station entry that survives React StrictMode and races with a resume, and a
  facilitator release that clears the old seat.
- Base games counting only their own survivors, and typography, contrast and
  200%-text repairs to dialogs, the Roles screen and the AEGIS and GM consoles.

The catalog reads 714/751 (95.07%) after P550–P559 moved to done on the
verified 0.5.89 deployment.

Per-ticket acceptance, the server, client and bounded risk reviews with their
repairs, the verifications, the typography review, native emulator and
real-browser proofs, recorded assumptions and the owner policy questions are
in the [PC10.7 + PC10.8 execution record](PC10_7_8_EXECUTION_RECORD.md).

Not met in this candidate:

- C5 (#315–#319) is met at its test boundary, but P585's played Base and
  expansion isolation scenario is still owed.
- #613, #617, #620 (its server release 2), #621, #530 and #522 are partly
  met, with their gaps in the record. #607 and #616 were not worked.

Follow-ups #623–#625, #629–#633, #635, #639, #651 and #652 are filed for the
next batch, and the fleet-split work (#644–#649) is on its own branch. The
owner policy questions on the Level 5 Planet round trip and the pursuit clamp
at 0 stay open. Offline local play stays paused by the owner. The independent
risk review of #628 and its repairs, the final typography sign-off, the native
reruns of both full games on the candidate and a local run of every CI
`verify` step all passed (see the record). Exact-commit CI, deployment and
gameplay on the live site are not yet verified.

### Fleet split release candidate (batch A) — 2026-12-02

Version 0.5.91 is the fleet-split release candidate, built as one
integration branch (`integration/fleet-split-2-20261202`) on the first
fleet-split branch (#644–#649) and the 0.5.90 release. It ships:

- A split that takes effect when ships separate: the cycle holds until the
  facilitator confirms the parts, and new or replacement crew join their
  ship's part (#646).
- Press dispatches, the red alert, announcements and public records that stay
  inside their part (#644, #649), and commands that name another ship, player
  or craft only inside the actor's part (#647).
- Wolf attacks fought and seen only by the attacked part, while the other part
  keeps playing (#648, #651).
- Late joiners held for placement, small-craft Press entries tagged with their
  host ship, and a closed Press card while held (#654).
- Refusals, the pursuit emergency pause and the facilitator's attack summary,
  DRADIS and cycle controls that name the part they concern (#655).
- A rules-first, Hosting-last deploy order with an exported-Function check and
  a verifier that refuses incomplete inputs (#639, absorbing #558).
- A full Base game runner that recovers mutinies with a captain the server
  accepts (#651), and catalog closeouts that need no test edits (#656).

The catalog reads 715/751 (95.21%) after the verified 0.5.90 closeout; no
prompt status changed in this batch.

Per-ticket acceptance, the two completed independent risk reviews and their
repairs, the native emulator runs, recorded assumptions, changed tests and
follow-ups are in the
[fleet split 0.5.91 execution record](FLEET_SPLIT_0_5_91_EXECUTION_RECORD.md).

Not met in this candidate: risk review 3 had not finished, the exact-head
security review receipt for the threat-model change and an independent
typography review of the new held Press card and GM controls are not
recorded, and the live-split-session deploy window (risk review 2 SF4) rests
on the owner's choice and the changelog's reload line. Follow-ups were folded
into #617 and #620; the rest are recorded in the execution record.
Exact-commit CI, deployment and gameplay on the live site are not yet
verified.

### Batch C release candidate — 2026-12-03

Version 0.5.92 is the batch C release candidate, built as one integration
branch (`integration/batch-c-20261203`) on the 0.5.91 release. It ships:

- Craft lost with a destroyed ship when no ship in its part can take it, and
  no die rolled before a refusal at the riot, the hazard begin step, a failed
  jump's damage and a Nebula jump (#630).
- A cause and a working remedy for every Wolf attack hold, a facilitator
  re-check, and Release range for dice locked before the Battle Sheet changed
  hands, which the current operator otherwise assigns (#624, #635).
- Pursuit scored per part on a split, without destroyed or closed ships, with
  the emergency decision at once when a split leaves a part at 10, and a
  receipt on the pursuit tracker (#629).
- Facilitator data and stale replies that never outlive their authority, and
  a clearer station-loss notice and chooser (#502, with #109's audience
  evidence).
- A facilitator-only detail receipt for every ruling and automatic procedure,
  required revisions on nine vessel commands, and separate receipt lists
  (#115, #114 J1.3).
- Held late joiners refused the candidate workspace (#654, S10).
- A mutiny captain swap that carries its craft custody, so it no longer
  blocks a riot (#630, found by the full Base game and repaired before
  release), and an airspace deadline that no longer stops the cycle while a
  craft is held by the crew of a lost ship (#662, a 0.5.91 defect).

The catalog reads 715/751 (95.21%), unchanged since 0.5.91; no prompt status
changed in this batch.

Per-ticket acceptance, the risk reviews and their repairs, recorded
assumptions, the deploy window, changed tests and follow-ups are in the
[batch C 0.5.92 execution record](BATCH_C_0_5_92_EXECUTION_RECORD.md).

Risk reviews 4 and 5 approved (review 5 after two fix rounds), and the
independent typography review signed off the candidate. Not met in this
candidate: the #654 Nebula workspace and debrief candidate groups for a held
reader arrive with batch B (#613, risk review 4 R4-S1). Exact-commit CI,
deployment and gameplay on the live site are not yet verified.

### Batch B release candidate — 2026-12-03

Version 0.5.93 is the batch B release candidate, built as one integration
branch (`integration/batch-b-20261203`) on the live 0.5.92 release. It ships:

- Each ship's Deep Nebula die rolled in the open: the part of the fleet that
  jumps reads every face on the Deep Nebula panel and in the debrief, live and
  closed, while the scouting bonus, the earlier-loss count and the total stay
  server-only (#613, 613-A-parity, table parity B1).
- Nebula preparation explained on the panel, the scout report and the debrief,
  larger panel labels, and the lost crew's face, mark and reason on its loss
  screen, after a reload too (#613).
- The facilitator's live debrief audit with every face, and no Deep Nebula
  results for a member held for placement mid-split (#613; batch C R4-S1).
- The candidate path without its dead Station Reactor action (#589).
- Tooling: `proofs:affected` (#657), safe emulator rows and the PC10.1 native
  proofs in CI (#625, a workflow change the owner authorized), the PT2B and
  PT2C consumer contracts (#135), and a native Base and Capybara isolation run
  (#88, C5).

The catalog reads 715/751 (95.21%), unchanged since 0.5.92; no prompt status
changed in this batch.

Per-ticket acceptance, the risk reviews and their repairs, recorded
assumptions, the deploy window, changed tests, the native rerun-or-waiver
record (S9) and follow-ups are in the
[batch B 0.5.93 execution record](BATCH_B_0_5_93_EXECUTION_RECORD.md).

Risk reviews 1 to 5 closed with approval (review 1 after a fix round), and
the release risk review 6 approved the merged head `3b0e4785f`; its S14
Capybara reruns are in the record. The independent typography review is
pending on this candidate. The full Base game ended at the Cycle 6 pursuit
limit in both runs instead of reaching the debrief; the record holds the
diagnosis. Exact-commit CI, deployment and gameplay on the live site are not
yet verified.

### Batch D release candidate — 2026-12-03

Version 0.5.94 is the batch D release candidate, built as one integration
branch (`integration/batch-d-20261203`) on the live 0.5.93 release. It ships:

- Mechanics explained beside their controls: mutiny, the emergency jump,
  pursuit and the pause at 10, Nebula preparation on the loss screen, and
  specific refusal reasons (#659).
- Range combat in the open for the attacked part: Wolf contact cards after
  declaration, every locked die with its losses, and each weapon's profile and
  unavailable reason (#659).
- Every eligible ship of a caught part takes its own emergency jump, and each
  destination shows its resulting pursuit (#665).
- Facilitator steps the server already supported: ruling notes to the crew,
  per-part pursuit receipts and notes, the split electorate confirm, the escape
  record repair, and regrouped-fleet missions and Boa picks (#620).
- A full table stays live, with consents bound to each ship's own state (#623),
  and refusals that tell a stranger nothing (#660).
- Whole words at 200% text on phones in Chromium and WebKit, the 0.5.93
  typography minors, a facilitator restyle at every text size, and a notice
  cap that keeps the station chooser reachable while two stacked notices both
  stay in view (#617, #550).
- A held cycle briefing tells players the facilitator releases it; the
  facilitator keeps the clear control after the device loses its GM claim and
  can sign in to GM access from the held screen; the console under the hold is
  inert (#666). The stranding paths found are fixed; the owner's exact
  instance is unconfirmed, because the single-player demo did not reproduce a
  hang.
- Tooling: pure runner choices and hermetic registry tests (#530), the
  attack-reconnect runner repairs (#596), and the Z1A retained-evidence map
  (#129).

**Regrouped-fleet missions, corrected wording (#620).** A merged lineage gets
exactly what an unsplit fleet would get in the same situation. This was first
recorded as holding "whichever group numbers survive a split or rejoin", which
was not true at a split: risk review 7 (D7R-N1) showed the result depended on
which ship kept the parent's number. Since `4273c8ea3` each part split off
inherits the parent's played-site and J/K history as it stood at the split,
starts made after the split are not inherited, and a rejoin keeps the union.
Only with that inheritance does the statement hold whichever group numbers
survive.

The catalog reads 715/751 (95.21%), unchanged since 0.5.92; no prompt status
changed in this batch.

Per-ticket acceptance, the risk reviews and their repairs, recorded
assumptions (including the literal Level 5 Planet rule), the deploy window,
changed tests, render baseline v24, the native rerun-or-waiver record (S9)
and follow-ups are in the
[batch D 0.5.94 execution record](BATCH_D_0_5_94_EXECUTION_RECORD.md).

Risk reviews 1 to 10 all closed with approval, six of them after fix rounds;
review 10 accepted the server's any-member briefing clear by design
(PC07-A1). The independent release security review approved the code head
`16f6d90e7`, and the independent typography review signed off `2c94fa3d7`
and the changelog recheck at `324ebeb22`, and its recheck of the batch D UI
(the notice cap and the #666 hold) signed off `48d19314b` with no MJ
findings. The native record reran 59 runners on the release code, all passing,
including the unseeded Base game and Capybara in both shapes; two runners
were repaired for #623's revisions and #666's inert hold, and twelve are
waived with reasons (six fail the same way on 0.5.93 main). Exact-commit CI, deployment and gameplay on the
live site are not yet verified.

### Release 0.5.95 candidate — 2026-12-04

Version 0.5.95 is built as one integration branch
(`integration/release-0595-20261204`) on the live 0.5.94 release. It ships:

- A player who joins before casting gets their private brief, and a
  replacement Wolf Commander their targeting dice, live without reloading
  (#670).
- The Press holder can open the Press Officer brief dealt at the start, from
  Roles, through a rules branch for the server-recorded holder only (#671).
- Fewer offline flickers: a console that reloads or resumes shows one brief
  reconnect at most, instead of up to three flashes per resume. The fleet
  panel still remounts on a tab return, and a reload still shows a residual
  flash of about 20–40 ms; both are tracked on #666 (#666 follow-up).
- Consoles no longer ask to open the airspace while a Wolf attack holds it
  (#530), and a console open across two attacks sees the second from its
  first step (#596, part).
- A kick, a setup narrowing or a casting recast keeps fleet-group berths
  valid (#645, part); records corrupted before the deploy need the owner's
  read-only scan and hand repair.
- Large text and small phones, and the held-briefing GM sign-in (#617 and
  #666 polish).
- Not player-facing: the member cursor digests only the caller part's sites
  (#668); per-part candidate revision readers with the write gate off (#669
  phase 1); `jumpShip` reads the window's real parts (#660).

The catalog reads 738/751 (98.27%) after the Z1A 23-prompt tracker batch from
the 0.5.94 closeout (#129).

Every lane's independent risk review approved, most after a test-only or
bounded fix round; #670 N1 is recorded as not test-first, and the
review-added tests are credited only with their mutation kills. Per-lane
heads, the reviews, the deploy and rollback notes (including the #669 phase 2
floor and the #645 owner scan), the test history and the native
rerun-or-waiver record are in the
[0.5.95 execution record](RELEASE_0_5_95_EXECUTION_RECORD.md). Exact-commit
CI, deployment and gameplay on the live site are not yet verified.

### Release 0.5.96 candidate — 2026-12-04

Version 0.5.96 is built as one integration branch
(`integration/release-0596-20261204`) on the live 0.5.95 release. It ships:

- The facilitator's live Wolf attack view, blank after the staged steps since
  about 2026-10-04, is back, and a range goes on without an AEGIS operator
  who released the console or whose seat the server opened after their lease
  lapsed; the GM console says whom a range waits for (#596).
- The cycle briefing releases players within about a second of the clear,
  and within about 20 s on a stalled read; a tab return shows Reconnecting and
  keeps the fleet panel; a resume waits at most 15 s and backs off while
  unanswered (#666).
- Ships, charts and candidates follow the role: starting navigation for every
  cast player, re-role berths, ended roles withheld from their former part,
  and taxi passengers and craft captains given their part's view (#645).
- Split fleets: per-part candidate revisions (#669 phase 2, deployed after
  0.5.95 so the rollback floor is 0.5.95) and per-part candidate reveals on a
  partition, taxi, placement or join (#669).
- A late Press claim is dealt the Press Officer brief, and the Press console
  keeps the Press on return (#671).
- Facilitator lanes can be shared, handed off, dropped and picked up; no false
  "fleet service" notice when a facilitator joins; the P.D.F. relay record
  reads for the first time (#672).
- Large text on narrow phones and the `/brief` links (#617).
- Not in 0.5.96: the #596 boarding wait, for 0.5.97.

The catalog reads 738/751 (98.27%), unchanged since 0.5.95.

Every lane's independent risk review approved, some after a changes-requested
round; the not-test-first items, the base-versus-fixed runners and the
review-added pins are recorded as such. Per-lane heads, the reviews, the
deploy and rollback notes (the #669 floor, the #645 rules-with-Functions
rollback, the #672 relay and #666 notes), the test history and the native
rerun-or-waiver record are in the
[0.5.96 execution record](RELEASE_0_5_96_EXECUTION_RECORD.md). Exact-commit
CI, deployment and gameplay on the live site are not yet verified.

### Release 0.5.97 candidate — 2026-12-05

Version 0.5.97 is built as one integration branch
(`integration/release-0597-20261205`) on the live 0.5.96 release. It ships:

- A Wolf attack no longer stalls on a lapsed Admiral or Executive Officer:
  locked dice can be released and the boarding rerolls and Enriched Warheads
  go on (the boarding wait, moved from 0.5.96). A boarding or targeting no
  longer waits for any lapsed player, and every player and the GM read which
  choice was lost (a rules change: `lapseResults` on the member attack view);
  a lapsed crew defends with every available team, provisional pending the
  owner. The GM console names a range waiting for support hits (#596).
- Wolf attack screens, the DRADIS and the GM lines show local clock times and
  name ships and steps instead of ids (#617).
- Consoles for a ship the player is not aboard say what is unavailable and
  why; a taxied player sees the ship they are aboard and is berthed home at a
  rejoin; split-fleet part checks on the craft repairs, the Fighter Ace, the
  sibling shuttle actions and the P.D.F. Escort Wing and Maliades launches
  (#645).
- The cycle briefing clear admits its caller before it reads the members
  (#666, the 0.5.96 security review's N1).
- Large text on phones across the consoles, the President and election
  offices, the changelog, `/brief`, the ration table and the GM instances
  module, and the relay record names parts by their ships (#617, #672).

The catalog reads 738/751 (98.27%), unchanged since 0.5.95.

The lanes' independent risk reviews and the passenger parity check are
recorded with their approved heads. The release security review is APPROVED
WITH NOTES on `f12710aaf`. The release typography review found two items
(CHANGES REQUIRED on `eeacb8666`), both fixed test-first; its final verdict
is APPROVED on `36261f98a`. Per-lane heads, the deploy and rollback notes (the #596
rules floor, the #645 Functions-only refusals and old-tab behaviour, the #666
rollback), the test history and the native rerun-or-waiver record are in the
[0.5.97 execution record](RELEASE_0_5_97_EXECUTION_RECORD.md). The local CI
mirror passed; in the native record, four runners failed their one rerun on
dice or timing and are stopped for the coordinator's decision. The typography
review judged the #617 live large-text failure flaky and not caused by this
release. Exact-commit
CI, deployment and gameplay on the live site are not yet verified.

### Release 0.5.98 candidate — 2026-12-05

Version 0.5.98 is built as one integration branch
(`integration/release-0598-20261205`) on the live 0.5.97 release. It ships:

- Printed names: away missions, mission cards and facilitator records name
  people, ships and missions by their printed names, fleet messages speak of
  your part of the fleet or the whole fleet, and the facilitator reads each
  fleet group by its ships (#645).
- The Wolf Cult leader's card names the other Wolf agent by name and role,
  written by the server at delivery; a mutiny keeps the card's role current;
  the facilitator's form shows and prefills the intel last delivered; scout
  taxi notes name their ship (#645, assumption 645-WC-A1, provisional).
- Every Wolf attack deadline shows the time left (#617, assumption 617-A1,
  provisional).
- Large-text follow-ups across the consoles, and the 0.5.97 typography
  review's Q1–Q3 and N1 (#617).
- The P.D.F. relay record keeps the ships its part held when the relay was
  sent (#672).
- Not player-facing: the briefing clear reads the members only for a clear
  that commits (#666); runner reliability with bounded dice retries and
  `proofs:affected` listing the HTTP runners (#530, #657); tooling hygiene.

The catalog reads 738/751 (98.27%), unchanged since 0.5.95.

The lanes' independent risk reviews and the runner reliability "not a
weakening" review are recorded with their approved heads. Local release
validation is recorded: the CI mirror passed after one large-text repair, P637
passed under v28, and the native record found two stale Capybara runner pins
(repaired, reviewed not a weakening) and a doubled Capybara role name
(repaired); #617 live large text is inconclusive and the PC07 member history
runner fails on `main` too. The release security and typography reviews are
APPROVED WITH NOTES on `fade878f8` with no must-fix item; their follow-ups
(#681, and the two #617 large-text items) are for 0.5.99. Per-lane heads, the deploy and rollback
notes (the #645 Wolf Cult re-send, the #672 record shapes, the #666 callable),
the test history and the native rerun-or-waiver record are in the
[0.5.98 execution record](RELEASE_0_5_98_EXECUTION_RECORD.md). Exact-commit
CI, deployment and gameplay on the live site are not yet verified.

### Release 0.5.99 candidate — 2026-12-06

Version 0.5.99 is built as one integration branch
(`integration/release-0599-20261205`) on the live 0.5.98 release. It ships:

- Timed actions follow the cycle clock on the server: once the Coordination
  window or the Team clock closes, the server refuses the actions it governs
  before any write, an exact retry of an uncertain request still works, and
  each console disables the closed control and says why; a pursuit emergency
  pauses 119 of 164 callables (#679, with the #617 client gates).
- Countdowns and airspace checks use the server's time, and a held deadline
  shows the time left when the hold began (#617, assumption 617-A1,
  provisional).
- Docked craft Security Teams defend a boarded ship, and the attack results
  say whose teams rolled and were lost (#596, assumptions 596-A4 to A8,
  provisional).
- Plain-language rewording of ship, shuttle and console effects, role briefs,
  away-mission tasks and the facilitator's Wolf clue instructions, with the
  same rules; missions under way keep working and earlier clue records still
  show (#681).
- Facilitator records name ships, consoles, people, procedure choices and
  results in words (#645); player screens, the fleet ticker and server
  messages say "facilitator" rather than "GM" (#681).
- The Wolf Cult leader's card follows the agent's role through a replacement
  role, a death or a mutiny; re-send only after a rename (#645, assumption
  645-WC-A1, provisional).
- The Endeavour research, small-craft Jump Drive and Deep Nebula consoles read
  their state once the session is live again after a reload or reconnect
  (#682).
- Large text: loyalty and Wolf Cult cards, the facilitator's Wolf Cult form,
  the doctrine and craft cards, every select at a 44 px touch target with a
  drawn arrow, the dismantling panel, the Gorgoneion brief, the Jump Drive
  readings, the facilitator's Voyage 33-0 controls, sabotage alert and receipt,
  and the facilitator's Fleet DRADIS on phones and in short landscape (#617).
- Not player-facing: tooling hygiene (the Lint scripts gate, the Deploy reuse
  fixture, the PC07 and PC08 runner repairs and CI fingerprint `c86fa633…`;
  #617, #530, #596) and the #645 split-fleet gate scene.

The catalog reads 738/751 (98.27%), unchanged since 0.5.95.

The lanes' independent risk reviews (#679 through round 14, #645 Wolf Cult,
#681 slices A, B and C, #596 through round 3) and the "not a weakening"
reviews of the tooling, PC08 and large-text runners are recorded with their
approved heads; later rounds were coordinator-checked. The pause census leaves
six callables and the Wolf amnesty offer as #679 owner questions, and #596's
front-line reading (596-A6, A8) is an owner decision. Local release
validation passed the CI mirror (unit 5,407, Functions 7,461, rules 247,
console large text 248 with "WebKit: 93 ran"), P637 on a v29 ceiling after
v28 failed on the new timer chunks, the browser gates and the S9 native
record. The S9 reruns were for dice outcomes, an unclean tree, and one
intermittent PC10.3 station-loss miss that did not recur. Three render
runners were waived as stale on `main`. The independent release security review
(Opus max) is APPROVED WITH NOTES on `3528502644`, with no must-fix; its S1
deploy and rollback item is carried in the record, and its re-check of the
release delta holds on `e7a208ec2`. The independent release typography review
(Opus xhigh) is APPROVED WITH NOTES on `e7a208ec2`, with no must-fix; its
should-fix items go to 0.6.0. Deploy between games, reload every open console once
Hosting lands, and roll forward rather than back: 0.5.98 Functions refuse
records 0.5.99 writes. Per-lane heads, the deploy and rollback notes (#679,
#681, #596 and the #645 Wolf Cult), the test history and the native
rerun-or-waiver record are in the
[0.5.99 execution record](RELEASE_0_5_99_EXECUTION_RECORD.md). Exact-commit
CI, deployment and gameplay on the live site are not yet verified.

### Release 0.6.0 candidate — 2026-12-07

Version 0.6.0 is built as one integration branch
(`integration/release-0600-20261207`) on the live 0.5.99 release; the 0.5.x
patch limit is reached. It ships:

- A refused scouting request says why (out of range or already used this
  cycle, a fleet pause, or a shuttle docked with another part of the fleet),
  and a mutinous ship's refused actions say the ship is in mutiny (#660).
- Refusal order: `requestScout`, `setSmallShipDocking`, `setPressEnabled`,
  the facilitator's attack-clock intervention and eight older callables admit
  the actor, role and part of the fleet first, then answer an exact replay,
  and only then check usability, the pursuit pause and the phase; the
  scouting console closes a new request ahead of time and keeps "Retry same
  request" during a pause (#660, assumption 660-A1, provisional).
- More player messages say "facilitator" rather than "GM", and the copy guard
  fails on any player-read "GM" in `src/` that is not reviewed in as
  facilitator-only (#681).
- A player whose station was taken while reconnecting reaches station select
  instead of a read-only console (#530).
- Large text: the DRADIS hold line, craft cards, shuttle, Fighter Wing and
  away-mission panels, the failed-jump panel, scouting notices and 44 px
  targets, and whole words on the Vulcan, Gorgoneion and Warrior command
  channels and the Jump Drive power label on phones; this closes the 0.5.99
  typography review's S1–S5 and N2–N4 (#617, assumption 617-A1, provisional).
- Facilitators can settle a Wolf boarding held on an unreadable stored record
  from the battle table's result with the new callable `settleWolfBoarding`,
  within server bounds and behind an `ARE YOU SURE?` step; a craft's holder
  reads a "Boarding defence" notice (#596, assumptions 596-A9 and A10;
  596-A8 is still the owner's decision).
- Not player-facing: the #530 runner reliability work and the 592 and 620
  render repins, and the #682 N3 hook test.

The catalog reads 738/751 (98.27%), unchanged since 0.5.95.

The lanes' independent risk reviews (#660 refusal order through round 2 and
its census, #530 heartbeat reselection, the #530 runner reliability "not a
weakening" review, #596 through round 2) are recorded with their approved
heads; later rounds were coordinator-checked. The independent release
security review (Opus max) is APPROVED WITH NOTES on `2aaeb328f`, with no
must-fix; it is also #681's risk review, and its deploy (N4), rollback (N5) and
assumptions (N6) notes are carried in the record. The independent release
typography review (Opus xhigh) is APPROVED WITH NOTES on `7a16ca1ca`; its two
new #596 items, the boarding defence notice at 0.78rem and the settle form at
4.5:1 on the hold's red, were fixed red first, and a WebKit legend overflow
at 320 px is a follow-up. Local release validation passed the CI mirror (unit
5,469, Functions 7,603, rules 247, console large text 272 with "WebKit: 105
ran"), P637 on a v30 ceiling after v29 failed, the browser gates and the S9
native record. The PC10.1 reconnect runner, which #660's replay-first order
broke, was repaired and extended under an independent "not a weakening"
review. The S9 reruns were for a dice outcome, an emulator that did not
start, a race in one runner's check and two render setup misses. One PC09
crash did not recur, and the Blacksmith render was waived as stale. Four
render checks now read `color(srgb …)` grounds; their verdicts are unchanged.
Deploy between games with Functions before Hosting, which CI's order gives;
a rollback to 0.5.99 must delete `settleWolfBoarding`.
Per-lane heads, the deploy and rollback notes (#596's Functions-first order
and rollback precaution, #660 on a Functions-only rollback), the test history
and the native rerun-or-waiver record are in the
[0.6.0 execution record](RELEASE_0_6_0_EXECUTION_RECORD.md). Exact-commit CI,
deployment and gameplay on the live site are not yet verified.

### Release 0.6.1 candidate — 2026-12-10

Version 0.6.1 is built as one integration branch
(`integration/release-0601-20261209`) on the live 0.6.0 release; the release
branch merges `main` (`fed2956a7`, no file change) so the deploy selector can
read the range. It ships:

- Large text: on a phone, the Jump Drive's DESTINATION LOCKED badge moves
  below its title instead of splitting its words (#617).
- A ship in another part of the fleet reads "unavailable" instead of 0000,
  member screens show printed names, and member copy no longer says "fleet
  group" (#645).
- Refusals for the Deep Nebula jump and the Station Reactor say first when the
  caller is outside that ship's crew or part of the fleet, and an exact
  repeat of an escort choice or a scout taxi message returns its first result
  (#660, #679, assumption 660-A2, provisional).
- Facilitators: a waiting Wolf attack range names the support holders it
  waits for and whether each is connected, says what the server does once an
  offline operator's seat is released, and says when it is held on a support
  choice that cannot be read; an attack no longer stops when AEGIS ran no
  maintenance that cycle, and the AEGIS weapons count as uncharged (#596,
  assumption 596-A12, provisional). Craft custody is unchanged from 0.6.0.
- Fleet notes: a note whose reply was lost while the panel was held for a
  resume says it may not have been sent, and sending it again repeats the same
  request (#666). The amnesty panels re-read quietly, and a facilitator who
  reloads right after joining stays linked (#672).
- Not player-facing: the shared render colour parser and its guard (#686),
  `npm run lane:evidence` (#685), the draft integration PR practice (#684),
  `scripts/heavy-run.mjs` and the runner fixes (#530), the typography Vite
  server fix (#617) and the CI fingerprint `091f3ea3…`.

The catalog reads 738/751 (98.27%), unchanged since 0.5.95.

Each lane's independent risk review or not-a-weakening review approved with
notes on its recorded head; later rounds were coordinator-checked. Local
release validation passed the CI mirror (unit 5,566, Functions 7,690, rules
247; console large text 274/274 with "WebKit: 106 ran" after an intermittent
Fleet DRADIS fixture timeout), P637 on a v31 ceiling after v30 failed on raw,
the browser gates and the S9 native record. PC10.3 all-player disconnect
passed on the merged tree. The S9 reruns were for one "GM joined" render
setup miss. The PC10.3 reconnect runner passes its three subtests but hangs in
teardown, at the 0.6.0 floor too, and is recorded as a proof gap. Deploy
between games: Hosting and 177 Functions, Functions first, no Firestore rules
or indexes and no deletions; rollback to 0.6.0 deletes nothing. The
independent release security and typography reviews follow on this candidate.
The per-lane heads, the deploy and rollback notes, the test history and the
native rerun-or-waiver record are in the
[0.6.1 execution record](RELEASE_0_6_1_EXECUTION_RECORD.md). Exact-commit CI, deployment and gameplay on the live
site are not yet verified.

### Release 0.6.2 candidate — 2026-12-11

Version 0.6.2 is built as one integration branch
(`integration/release-0602-20261210`) on the live 0.6.1 release, already
merged with `main` at 0.6.1, so the deploy selector reads the range. It
ships:

- Fleet notes and P.D.F. news relays: when the reply to a send is lost or
  cannot be confirmed, the console says it may not have been sent, and sending
  it again unchanged does not post it twice; a facilitator whose access
  expires or is revoked during a join no longer ends up with the facilitator
  console (#666, #672).
- A player who used Leave session or Disconnect no longer keeps a shuttle
  whose ship is destroyed while they are away; Settings tells a shuttle holder
  this before they disconnect. The facilitator console says what holds a Wolf
  attack range and names every support holder it waits on (#596, assumptions
  596-A11 and 596-A13, provisional).
- First-cycle engineering shuttle repairs and the Highwall and Endeavour
  unfuelled actions no longer fail before maintenance (#691).
- A rate-limited reconnect keeps the console in session with a notice that no
  reload is needed, and reconnects when the wait ends (#692).
- A facilitator who joins just after opening the app reaches the facilitator
  console (#694).
- Large text on a phone: the Jump Drive badge wraps, the amnesty panels fit,
  and the Settle boarding headings stay inside the Wolf attack hold (#617).
- Not player-facing: the Station payload trim (#589, #669), the facilitator
  refusal copy and receipts (#660, #681), emulator-row and branch-closeout
  tooling (#625), the runner and flake fixes (#530), the render guard (#686),
  `lane:evidence` (#685) and the integration PR practice (#684).

The catalog reads 738/751 (98.27%), unchanged since 0.5.95.

Each lane's independent risk review or not-a-weakening review approved with
notes on its recorded head; later rounds were coordinator-checked.
Local release validation passed the CI mirror (unit 5,690, Functions 7,804,
rules 248; console large text 286/286 with "WebKit: 112 ran" and no Fleet
DRADIS timeout), P637 on a v32 ceiling after v31 failed on raw, the browser
gates and the S9 native record: every `proofs:affected` runner ran, and PC10.3
reconnect now exits 0. Four S9 failures were diagnosed and passed on rerun
(a PC10.3 all-player-disconnect count, PC09 dice, two wrapper misses). Two
renders failed twice and are reported, not product defects: the #596
range-wait render's GM lapse line sits under a population alert dialog, and
one #620 Blacksmith view samples under the cycle transmission; both leave
proof gaps. The pull request's CI passed on its second attempt after the first
hit the 60-minute limit.
Deploy between games: Hosting and 195 Functions, Functions first, no
Firestore rules or indexes and no deletions; rollback to 0.6.1 deletes
nothing, and a stored Leave marker is inert to 0.6.1. The independent release
security and typography reviews follow on this candidate. The per-lane heads, the deploy and rollback notes, the test history and the
native rerun-or-waiver record are in the
[0.6.2 execution record](RELEASE_0_6_2_EXECUTION_RECORD.md). Exact-commit CI,
deployment and gameplay on the live site are not yet verified.

### Release 0.6.3 candidate — 2026-12-12

Version 0.6.3 is built as one integration branch, `integration/release-0603-20261211`. It is cut from `main` at 0.6.2 (`ce77a5bc2`), which has not moved since, so the deploy selector reads the range.

It ships:

- **Recovery (#692, #666, #694).**
  - A rate-limited reconnect counts down to when the console tries again by itself.
  - Relaying an unconfirmed P.D.F. news draft again cannot post it twice, even after a reload.
  - A note's notice sits just below Send note and Refresh notes.
  - A facilitator who reloads right after joining keeps the facilitator console.
- **Replacement roles and held Wolf attack ranges (#596, assumptions 596-A13 and 596-A14, provisional).**
  - Facilitators can assign a replacement role to a player whose reconnect is pending.
  - The facilitator console names more of what holds a Wolf attack range.
- **Shuttle refusals (#691, #681).**
  - Shuttle refusals say when a shuttle isn't fuelled now.
  - The Macaw's dismantling panel says why it can't dismantle.
  - A single-player demo hands over the role's shuttles.
  - An unreadable escape record names its repair, and the replacement panel names whose record it is.
- **Large text (#617, #692).**
  - At 200% text, corner notices, shuttle menus, Wolf receipts and the Settle form keep whole words.
  - The facilitator's compact Fleet DRADIS leaves names to Zoom on a small plot.
  - The population and unrest alerts scroll to Dismiss on a phone held sideways.
  - The facilitator's reconnect wait notice stays clear of the game status in short landscape.
- **Not player-facing:**
  - the stricter render sampler and runner fixes (#686, #530, #625);
  - the DRADIS fixture wait (#530);
  - the copy guard's Functions scan (#660);
  - the CI `verify` time limit, raised from 60 to 80 minutes in `.github/workflows/ci.yml`.

The catalog reads 738/751 (98.27%), unchanged since 0.5.95.

Each lane's independent risk review or not-a-weakening review approved, with notes, on its recorded head. Lane 4's round 4 got its own re-read, which approved it, and the coordinator checked the later test-only rounds.

Local release validation passed:

- **CI mirror:** unit 5,804, Functions 7,898, rules 248; console large text 324/324 with "WebKit: 131 ran" and no Fleet DRADIS timeout; ticker 47/47.
- **P637:** passed on a v33 ceiling, after v32 failed on raw bytes, as the integration CI did.
- **Browser gates.**
- **S9 native record:** 97 runs, 90 passing, and every `proofs:affected` runner ran.
  - Four failures were diagnosed and passed on rerun: two cleanup stalls against the Firestore emulator, a 2 s timing allowance and a wrapper path.
  - Three renders failed on items lane 1 had already classified for the next batch: the population alert over the GM lapse line, and the #666 note line below the fold at 200% text in both engines. They were not rerun.

Deploy between games, with Firestore, 244 Functions and Hosting, and no deletions.

- Firestore is selected only because the selector does not know `config/player-copy-contract.json`. Rules and indexes are byte-identical to 0.6.2, so that step re-publishes them unchanged.
- Rollback to 0.6.2 deletes nothing.

The independent release security and typography reviews follow on this candidate. The per-lane heads, the deploy and rollback notes, the test history and the native rerun-or-waiver record are in the [0.6.3 execution record](RELEASE_0_6_3_EXECUTION_RECORD.md). Exact-commit CI, deployment and gameplay on the live site are not yet verified.
