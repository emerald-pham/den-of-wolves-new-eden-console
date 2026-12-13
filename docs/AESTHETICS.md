# New Eden aesthetic profiles

Read this before creating or changing UI. Reuse the tokens in
src/styles/cic.css and the existing components before inventing a new pattern.
The reference implementations are src/components/ContactPlot.tsx,
src/components/Intrusion.tsx and src/routes/ArrivalDisplay.tsx.

## Contents

- [Philosophy](#the-philosophy-and-what-it-rules-out)
- [CIC / default interface](#cic--default-interface)
- [Contact plot / threat board](#contact-plot--threat-board)
- [SNN shuttle template](SHUTTLE_TEMPLATE.md)
- [Capybara ship template](SHIP_TEMPLATE.md)
- [Screen crossings](#screen-crossings)
- [Intrusion / hostile takeover](#intrusion--hostile-takeover)
- [Finale / debrief mode](#finale--debrief-mode)
- [Turn zero and timed phase instruments](#turn-zero-and-timed-phase-instruments)
- [Every viewport](#every-viewport)

## The philosophy, and what it rules out

The reference is the Colonial fleet's displays in *Battlestar Galactica* (2003):
the CIC wall panels and station readouts — amber line art on black, hairline
rules, wireframe schematics, dense blocks of small monospaced type, an
occasional cold cyan trace where a value is live. Everything below is downstream
of that one image, and every rule in the profiles that follow is this philosophy
made specific. When a new screen has no precedent in this document, decide it
from these seven.

**1. It is BSG, not LCARS.** This is the trap, because the two look adjacent in
a thumbnail and are opposites in practice. LCARS is rounded elbows, pill blocks,
flat colour-coded slabs and a frame that swoops. Ours is drafting: every corner
is 90°, every division is a hairline rule or a tick strip, nothing is a
container with a personality. `--cic-radius` is `0` and it is never overridden.
If a new pattern would look at home in a Star Trek okudagram, it is wrong here.

**2. Borrow the grammar, and name the instrument honestly.** The look is a
reference; the words are ours, with two deliberate exceptions: CIC is an
actual naval term, and the fleet's spherical detection instrument is called
DRADIS because that is the clearest and most enjoyable name for it. Other
franchise proper nouns remain out of player-facing headings, status lines and
decorative readouts.

**3. The screen is an instrument, not a page.** Everything on it is a
measurement, the label of a measurement, or the frame around one. There are no
cards, no hero sections, no marketing rhythm. A player is reading a panel that
belongs to a ship, and the panel's job is to report.

**4. Drawn, not rendered.** Line art at hairline weight. Schematics rather than
illustrations, outlines rather than fills, type rather than iconography. No
gloss, no gradient used as material, no photographic texture.

**5. The room is dark and the panel is the only light.** Depth is glow and
contrast — a bright rim, a hot value, a dim rule — never a shadow cast under a
floating surface. A box-shadow with an offset says "this card hovers above the
page," which is a web idea; a box-shadow with no offset says "this is emitting
light," which is the whole premise.

**6. It was already running before the player arrived.** The interface is
built, issued and worn. It does not greet, onboard, congratulate or animate
itself into existence. Motion is a scan sweeping, a digit resolving, a lamp
changing state — the machine doing its job, not the interface performing.

**7. Density is earned, never faked.** BSG panels are dense because a warship
genuinely has that many readouts. Ours may be dense only where we have real
values to show. A chart, gauge or scrolling column that implies a measurement
the app does not actually hold is the one unforgivable move: it turns an
instrument into a screensaver, and once a player catches it, nothing else on
the screen is trusted either.

### Colour has one more role than the table says

The table below assigns amber to structure and cyan to instrumentation. Controls
are the gap it leaves, and the established answer is cyan: a control is the
place a value is read and changed, so it belongs with the instruments, which is
why `.cic-text-button` is cyan. Amber stays on the control's edges — border,
focus ring, label — because those are structure. So a button reads as a cyan
word inside an amber frame, and that pairing is deliberate rather than
decorative.

### How this is enforced

`npm run test:font-consistency` runs `src/styles/aesthetic.test.ts` for the
stylesheet contract: console mono type, palette tokens, square or circular
corners, and shadows without offsets. Every player-facing deployment also runs
`npm run test:typography:browser` for computed fonts and representative geometry
at phone, short-landscape and desktop sizes. Keep both checks: stylesheet
assertions and rendered measurements cover different failure modes.
Both gates hold for the exact tree that deploys. Deploy runs them at the exact
commit, or reuses a pull request run only when that run passed them on the
identical tree, under the reuse rule in `scripts/verification-reuse.mjs`. Then
Deploy's `Reused pull request verification` notice names the reused run, which
is the typography evidence for that deployment. Local green tests,
changed-file selection or urgency cannot bypass them; accepted fixtures change
only with reviewed contract updates and fresh rendered evidence. PC01 is a comparison point, not authority over the
documented tokens: repair any proven outlier, then ratchet the corrected result.
It is a ratchet — it holds the line where it is rather than passing judgement
on what exists, and it carries a short, annotated list of deviations that
predate it:

- the connection lamp's green, which has no role in the palette;
- the settings dialog's depth shadow.

Both are findings, not precedents. Fix one and delete its line; do not add a
line without saying here which role the new value carries and why no token
could carry it.

The rest is prose because the rest needs eyes: whether a screen is dense with
real values or busy with fake ones, whether motion is a machine working or an
interface performing, is not something a regular expression can tell you.

### Slice conformance gate

Before tests are treated as complete for any new or changed feature, the
implementation record must map the affected surfaces to this document and
include representative visual and accessibility evidence. Preserve the CIC
hierarchy, state colors, exact copy semantics, viewport containment, keyboard,
touch, screen-reader and non-color cues, 44px touch targets, and
motion/reduced-motion behavior at `320x844`, `390x844` where the ship gate
uses it, `1440x900`, and `844x390`, including a
`prefers-reduced-motion` pass. Review intact/damaged and pending/rejected
states plus reconnect and return paths. An intentional deviation needs a
necessity rationale and a named interaction contract; a new control is not
complete as an isolated widget.

For the Prompt 275a Press recovery, the required mapping is concrete:
ConnectionIndicator uses the established connection copy/state treatment;
Independent Stations Press toggle, card, and console reuse the shared CIC and
shuttle patterns; and DRADIS labels keep complete fleet/shuttle names inside
the plot at every edge. The evidence must also show the composed route,
projection/privacy, reconnect, multiple-GM, and reduced-motion behavior rather
than only a static component rendering.

Prompt 275b restores, rather than redesigns, the SNN Dispatch Desk. Recover the
last working route and instrument from git history, preserve its SNN identity,
and keep the desk visible and actionable for the enabled, claimed Press Officer
during Turn Zero: generic Turn Zero disabled styling, focus suppression, and
action guards do not apply to this desk. Its authoring, publish, dismiss,
pending/replayed/error, dispatch history, and bridge-delivery states use the
same square CIC and FleetBroadcast language at every required viewport. Prove
keyboard/screen-reader operation, long-copy wrapping, reduced motion, reconnect,
and return navigation; do not use a cosmetic mock to stand in for restored
server authority.

### Calculation receipts and facilitator interventions

The New Eden Console is automation-first and intervention-rich. Its ultimate
operating target is one facilitator: the console automatically performs every
source-deterministic procedure and leaves that person only the choices,
rulings, and interventions that genuinely require human judgement. Additional
GMs remain optional collaborators. Never make a player or facilitator perform
arithmetic, transcribe a deterministic result, relay it between screens, or
confirm an automatic step merely because the printed game originally divided
work between two facilitators. Every automatic result uses the established CIC instrument language: amber
structure, cyan measured values, bone explanatory copy, square hairline rows,
and explicit non-color state. Show entered inputs, cited rule/source, ordered
modifiers, computed result, and before/after mutations in one readable receipt;
do not hide required arithmetic behind hover, animation, another screen, or an
uncited total. A receipt's ids and times break only at their hyphens and spaces:
in a narrow cell with large text a value stops where its longest unbroken part,
a time such as `06T20:03:00.000Z`, still fits at the widest monospace advance.

Every automatic facilitator action also appends a server-owned GM-log record
with the source/rule identity, accepted inputs, ordered modifiers, outcome,
before/after delta, actor or scheduler, revision/idempotency identity, and
replay/recovery state. The log is an audit and recovery surface, not a queue of
routine approvals. Only a genuine printed choice, unresolved ambiguity, or
explicit intervention may pause automation for GM input.

Keep the automatic happy path visually primary. `PAUSE`, `INSPECT`, `OVERRIDE`,
and `CORRECT` are distinct GM controls with a required reason, visible scoped
delta, revision/idempotency status, and audit/recovery result. High-impact
interventions reuse the danger-red second-click `ARE YOU SURE?` pattern. Show
pending, rejected/stale, committed, and recovered states with text and icons as
well as color; concurrent-GM conflicts identify the committed result without
discarding the losing GM's input.

Receipt and intervention evidence includes a one-GM keyboard/screen-reader
walkthrough and a two-GM race, 44px targets, visible focus, concise live status,
and complete content at `320x844`, `390x844` where applicable, `1440x900`, and
`844x390` under normal and reduced motion. Genuine hidden choices and
facilitator rulings remain clearly labeled decisions rather than fake
automation.

#### Table parity

The console replaces the physical board entirely: its tracks, cards, tokens and
the facilitator's bookkeeping. It facilitates the printed game; it does not add
rules or hide them. A player reading only the screen, and above all the text
beside each control, can understand the game: what the control does under the
rules, what it costs, and why it is available or refused right now. Whatever is
open at the physical
table, such as a public track, a die rolled in the open or an announced result,
is visible to every player who could see it there, with its calculation
receipt. Whatever the printed game keeps secret, such as loyalty cards, Wolf
identities, hidden rolls and facilitator-only knowledge, stays secret. Before
making a value GM-only, server-only or facilitator-only, cite the rule that
keeps it from the players at the table. When the rules are silent, record the
choice as an assumption and prefer what a facilitator at the table would show.
A mismatch with the table in either direction is a defect. Automation replaces
bookkeeping, not choices: a decision a player or facilitator makes at the table
stays theirs in the console.

Visible is not enough: a mechanic a player should know about is clear where
that player acts. Say in plain words what happened, why, and what it changes. A
bare number with no cause, a state with no explanation, or a result shown only
in a log, on another screen or to the GM, counts as hidden.

### Installed app icon

The installed New Eden Console uses a static DRADIS ball for its browser
favicon, iOS home-screen icon and Android install icon. It keeps the existing
wireframe-sphere language—cyan meridians and parallels, one amber scan sweep,
and the CIC near-black ground—at icon scale. Android also receives a separate
maskable export with the ball inside the platform-safe area. The icon is a
bitmap export of the same simple vector master so iOS and Android do not depend
on the live CSS/DOM DRADIS implementation being available during launch.

## CIC / default interface

A worn military information terminal, seen in a dark room: black ground, amber
frame chrome, cyan instrumentation, bone-white type. Dense information,
deliberate empty space, thin ruled divisions, hard square corners. Avoid glossy
cards, neon gradients, rounded pills, drop shadows used as depth, decorative
charts that imply real data, and flashing.

**Colour carries meaning. Do not mix the roles.**

| Role | Tokens | Used for |
|---|---|---|
| Ground | `--cic-void`, `--cic-panel` | canvas and surfaces |
| Structure | `--cic-amber`, `--cic-amber-glow`, `--cic-amber-dim`, `--cic-rule`, `--cic-field-rule` | frames, rules, captions, labels, the edges of things; a text field's border uses `--cic-field-rule`, which keeps 3:1 on the panels, and its focus is a square 2px `--cic-amber` outline |
| Instrumentation | `--cic-cyan`, `--cic-cyan-hot`, `--cic-cyan-dim` | anything reading a measurement back to you |
| Type | `--cic-ink`, `--cic-muted` | primary and secondary text |
| Threat | `--cic-hostile`, `--cic-ember`, `--cic-blood`, `--cic-scream`, `--cic-danger`, `--cic-danger-text` | only when something hostile is happening; small red text uses `--cic-danger-text`, which keeps 4.5:1 on the panels |

Amber is never a highlight for its own sake and cyan is never structure. If a
value changes, it is cyan; if it frames or labels, it is amber.

Faction identity is a narrow exception on fleet-selection and joined-ship
screens. The `--cic-faction-*` tokens are sampled from the supplied flag PNGs
and may color a ship's nameplate, national rule and friendly DRADIS return.
They do not replace amber structure, cyan instrumentation or red threat state
elsewhere. This makes faction color informational rather than ornamental.
Shepherd is the deliberate contact-color exception: its DRADIS return is white
while its joined-ship identity remains Rosal red.
A faction color too dark to read as text keeps its hue for borders, glows and
tints, and paints text and glyphs in a text shade instead: ICN blue reads at
about 2.4:1 on the panels, so `--cic-faction-icn-text` lifts it halfway to ink
(above 4.5:1). Rules that paint a ship accent on text use
`var(--ship-accent-text, var(--ship-accent))`, and the AEGIS fleet card and
ship console set `--ship-accent-text` to that shade (tickets 612 and 621).

On every joined ship console, keep the fleet origin, nation and abbreviation on
one identity line: `OLD NATIONS OF EARTH // [nation] // [abbreviation]` or
`NEW NATIONS OF THE COLONIES // [nation] // [abbreviation]`. The shared ship
origin labels also title the corresponding fleet-selection groups.

Type: `--cic-mono` is the issued-console voice everywhere: body copy, labels,
controls, readouts, manifest numbers, and headlines. `--cic-display` may carry
the larger scale and cinematic spacing, but resolves to the same monospace
family. System monospace fonts only, with no external font dependency or
office-style sans-serif fallback. The stack is
`ui-monospace, Menlo, "SFMono-Regular", Consolas, "Liberation Mono", monospace`:
Apple platforms carry none of the last three named faces and would otherwise
paint Courier, so `ui-monospace` (SF Mono in Safari) and Menlo come first;
Linux renders Liberation Mono and Windows Consolas, as before. The rendered
gate runs on Linux, so it compares the Apple path only through this token;
a change to the stack updates `src/styles/aesthetic.test.ts`, the pinned stacks
in `scripts/test-typography-browser.mjs` and an independent typography review.
`--cic-radius` is `0` — nothing in this interface is rounded.
`--cic-space` for fluid spacing.

Typography repairs are characterization work, not a redesign. The exact
rendered status `CONSOLE ACCESS // WRITE // CREW INCOMPLETE` belongs to the
same mono label/readout family as the other console-access states. Audit it and
directly comparable UI outliers against the named tokens, casing, tracking,
contrast, line-height, semantic heading order, and wrapping convention before
changing them; repair only proven mismatches. Do not globally rescale,
substitute display type, or recase unrelated player copy for visual uniformity.

Shared utilities, all in src/styles/cic.css:

- `.cic-frame` — the one container. A hairline `--cic-rule` border over
  `--cic-panel`, with corner brackets drawn as eight positioned
  `linear-gradient` background layers on `::before`. Brackets are painted, not
  marked up, so a frame adds no DOM, joins no accessibility tree, and cannot
  leak into a control's accessible name. Bracket length is `--cic-bracket`.
- `.cic-ticks` — the segmented divider strip, and the interface's only
  ornament: `repeating-linear-gradient(90deg, amber 0 3px, transparent 3px 8px)`.
  Also available inline as an `::after` on `.arrival-topline` and `.eyebrow`.
- `.cic-overline` — small amber uppercase mono caption.
- `.cic-text-button` — borderless cyan control, 44px minimum.
- `.cic-action-button` — the square, ruled command control for actions inside
  an instrument. It uses an amber edge around cyan text, a transparent ground,
  and a 44px minimum target; use `.cic-text-button` for link-like navigation
  and low-emphasis controls instead. Disabled, it is unavailable without
  fading: its label takes `--cic-disabled-ink` (muted dimmed toward the void,
  at least 3:1 on the void, the panels and the confirm ground), its edge turns
  dashed and the cursor is `not-allowed`. Players read an unavailable action to
  learn what the rules allow now, so never fade a label with `opacity`: it drops
  under 2:1 and the shared contrast measure cannot read it (617-A2).
- Every single-line `select` (the shared rule at the top of `cic.css`) draws
  its own two-stroke arrow in its text colour, with `appearance: none` and
  square `--cic-radius` corners, and keeps a 44px minimum target. WebKit lays out a native select at its own
  height and replaces the author `min-height` (20–35px in Safari), so no select
  keeps the native appearance. A panel styles a select's colours, font and
  insets as before; the arrow layers and its right inset win over a panel's
  `background` and `padding` shorthands, and a panel's own taller `min-height`
  still applies. Where a chosen value cannot fit one line, the panel adds
  `height: auto` and `white-space: normal` so it wraps at spaces.

The first-load motion-safety gate is a full-viewport CIC instrument rather than
a welcome card. It keeps the underlying console reduced and inert until the
player chooses a mode, uses an amber warning with cyan square choices, and has
no decorative motion of its own. Its two-choice grid collapses to a readable
single column on narrow screens; the warning and both 44px-plus controls stay
visible without relying on colour or movement alone.

Arrival readouts show a value with its descriptive label underneath: SHIPS IN
CONVOY, PERSONNEL GRANTED CIC DATA ACCESS, WOLVES AMONG US, and POPULATION
ESTIMATE AFTER INITIAL STARVATION, in that order. PERSONNEL GRANTED CIC DATA
ACCESS is the 8–20 core player-held posts, plus a separate optional Press
Officer post when Press is enabled and claimed—not the roughly 200,000 souls
in the fleet.
Keep these labels visible at every viewport size. Hide the sequences of possible
numbers; do not confuse those sequences with the descriptive labels. Do not
show a SCENARIO SIGNAL footer. Avoid other franchise-specific terminology
anywhere a player can read it, including decorative text inside the contact
plot. CIC and DRADIS are the deliberate exceptions. Use a compact grid on wide
screens and stacked readouts on phones. The six-digit population estimate uses a
larger responsive value scale than its previous compact treatment so its visual
weight stays closer to the other three readouts while still fitting the wide
four-column grid; on phones it shares the same value size as the other stacked
readouts. Preserve native buttons, labels, visible keyboard focus, error
announcements, and at least 44px touch targets.

### System reference readability

System rules are operational reading material: use at least 0.875rem bone-white
body text and 0.75rem amber labels. Present “If Upgraded (By Shepherd)” and
“If Damaged” in separate definition-list rows, never buried in a muted paragraph.
For Jump Drives, place the unlabeled normal failure sentence immediately after
the charged-use baseline and before the condition rows.
The “Condition” label is always amber; its value is cyan when operational and
red when damaged. Hypothetical damage-rule labels stay amber. Never infer meaning
from a row's position (`:last-child`), and keep status
value selectors specific enough to override the ordinary definition text.

Regression coverage lives in `FleetSystemsWorkspace.test.tsx`, the ship route
tests, and `src/styles/aesthetic.test.ts`. Extend those shared checks when
changing system presentation; retain distinct vessel configurations, row orders,
and actual versus hypothetical damage states.

### GM starmap instrument

The GM-only starmap is a ruled navigation instrument in the main GM workspace.
It renders the printed 22-system, 40-link topology and swaps only the selected
organiser A/B/C site-code overlay. Its CSS perspective is display-only: no third
gameplay coordinate is implied. Coordinate nodes remain square native buttons
with at least 44px targets, while the selected-system readout keeps the chart
site, pursuit depth, jump links, site effect and fleet fix readable. The map
renderer is reusable, and the GM adapter owns the only labelled organiser view.
Chart selection and node selection stay local until an authoritative session
field exists; ship movement itself is an explicit server-authorized GM action.

The starmap may make the instrument feel space-facing with a restrained scanline,
ruled projection planes, and a small DRADIS orientation rail. These are display
chrome only: they must use existing amber/cyan tokens, keep square corners, and
freeze under the app's reduced-motion setting. Selected jump links are the only
animated topology treatment and are cyan because they report the currently
selected system's real neighbours. Fleet fixes reuse each ship's existing
faction color as a square outer rail and marker; the accessible system name also
announces the plotted ship names. Do not add a synthetic starfield, depth gauge,
or other visual that suggests gameplay data the session does not hold.

### Ship navigation map and log

The ship jump-console map reuses the printed topology but is a deliberately
smaller instrument than the organiser chart: it shows the current ship fix and
the coordinates of that ship's previous fixes, while suppressing organiser
chart letters, site names and fleet-wide markers. The adjacent ship log is a
bounded scroll of real navigation events, with the server-derived stardate as
its primary timestamp. Use ruled rows and cyan values for live navigation,
amber for the stardate, and reserve the danger palette for a recorded
navigational error. Resource/census privacy controls are local presentation
switches, and the ICN travel lock is a state readout plus a square command
button; neither should look like a decorative card or imply hidden authority.

The ship map's fix readout includes the shared `GalacticOrientationCompass`
used by expanded shipboard DRADIS. Keep its cardinal labels and fixed wireframe
orientation identical to that reference. In the map it occupies normal layout
space below the fix details, so it cannot cover map nodes, links, or controls;
its labels use the map's larger type treatment. The compass remains a static,
non-interactive image with an accessible cardinal-direction name.

### Jump-drive launch module

The jump-drive console is a single full-width CIC instrument: four square
digit banks, one lock command, and one power rail. Digit controls use the shared
44px command silhouette; the locked destination is a cyan measurement, while
the rail and its speed marks stay amber structure until the drive is charged.
The speed marks may sweep while the player drags the rail because that motion
reports the real power-up state, not a decorative background. A successful jump
uses the existing ship-system flash language for a finite two-second,
three-hertz lockstep pulse, then leaves the console on its settled readouts.
The integrity lockout remains a readable danger-state instrument and never
depends on animation to communicate the one-hour timer. On narrow and short
landscape screens, digit banks and the rail wrap in reading order without
shrinking the controls or clipping the lockout; reduced motion freezes the
speed marks and omits the system flash while preserving the destination,
power, and transit status text.

### Control rows and everyday layout

Treat related controls as one composition. Boxed buttons and inputs in the same
action row should share a height and align their top and bottom edges. Use a
shared sizing rule so a later edit cannot quietly resize just one control.
Maintenance-cycle commands use `.cic-action-button` at every step so disabled
future actions retain the same control silhouette as the active command.
The GM turn control uses a regular ruled instrument module: show the current
turn as a real status value and use `.cic-action-button` for the advance action.
Its four-command setup row uses equal flexible widths at wide sizes and wraps
in reading order when a phone cannot hold all four targets; long replay labels
may wrap inside the same-height square controls rather than shrinking the type.
Any irreversible or high-impact command that requires a deliberate second press
uses `.cic-action-button--confirm`: keep the same square target and mono type,
but switch its border and text to the danger-red confirmation treatment with a
subtle blood-toned ground. The first press changes the same control to explicit
`ARE YOU SURE? // ...` copy; only the second press performs the command.
The launcher uses a 48px minimum for Create, Session code, Join, and the motion
button. The motion button follows Join in both visual and keyboard order;
both Reduce motion and Restore motion use the same height. Secondary emphasis
can come from the existing type and border treatment without shrinking the
touch target. This does not require unrelated instruments, icon controls, or
multiline panels elsewhere to have identical dimensions.

The launcher keeps the same Settings gear as the in-session header. Session-only
readouts and disconnect controls are omitted there, while GM access, motion,
changelog and build information remain available. Creating or joining a new
session is allowed only after the current browser has disconnected, and a
successful entry always lands at the pre-role device connection screen.

The six-digit Session code readout reserves 9rem of inline width, keeping all
six monospaced digits and their tracking visible rather than making the input
scroll its entered value out of sight.

Keep spacing consistent within a group and labels close to their inputs. When
space runs out, wrap in reading order with clear gaps; allow controls to grow
for wrapped text rather than clipping it or shrinking text to force a row.
Status and error messages should remain readable without covering controls.
Check both states of toggles, disabled controls, and longer labels on narrow,
wide, and short landscape screens. Inspect the rendered boxes: correct DOM
order alone does not establish equal heights or visual alignment.

Corner notices (the Wolf Communications Interception error, the airspace
handoff notices) use the shared `CicNotice` component and its `.cic-notice`
frame: a mono heading in danger red (`alert`) or amber (`caution`), body lines
and a 44px dismiss control. Every notice renders into the one fixed
`.cic-notice-region` at the bottom right, inset for safe areas, so notices raised by
unrelated parts of the console stack in arrival order with a gap and never
overlap; the region scrolls on its own on short screens. Its height is capped:
one notice takes at most half the screen, so the content it clears keeps the
other half; two or more may pass half the screen so both stay in view, but the
region's top stays at least 5rem down and below the measured app header
(`--cic-notice-top-clearance`), so the header's status readouts and Settings
stay uncovered at 200% text. On a screen too short for that, the region still
keeps a third of the viewport. The top-down `--cic-notice-top-clearance` is not
the bottom-up `--cic-notice-clearance` that `CicNotice` publishes on the root
for pages that reserve room under a standing notice; keep the two names apart.
Add a new corner notice through `CicNotice`, not its own fixed position.
A corner notice reads at the console's 0.875rem floor at default text. At
enlarged text it stops where the screen allows, at 10vw less 14px across
(18px on a 320px phone, 23.5px at 375px, past 0.6.2's 23.04px) and 4vh down,
never under 14px, the most at which a phone's region below the header still
holds the whole resume wait line; on phones under 812px tall it also stops at
11vh less 65.5px, never under 16px (16px at 360x740), and the region's
insets, the notice's insets and gap and the dismiss control's offset stop at
their default-text size, so the screen goes to words. On a phone with 200% text
the header takes most of the screen, so the region starts below it (or, where
the facilitator's header is taller than the screen, below its session rows,
where the status starts) and scrolls in the room left, never less than
min(25dvh, 2rem) nor its newest notice's closing line (which `CicNotice`
publishes as `--cic-notice-closing-line`), up to half the screen; it opens on
that line, so the #692 resume notice's wait line is in view at rest, and the
session code, rank and Settings stay clear wherever the header leaves that
room. Where it does not (360x640 with 200% text), the wait line comes first and
the region reaches over the header's foot (617-A3, 617-A4). On a screen under
32rem tall (844x390, 932x430) the region widens to 48rem, so the notice's heading
and wait line each take one line. While a notice is up there, the facilitator's
status readouts compact, every one still shown: each label on its value's line,
Cycle, Phase, Location and a wider Authority on the first row, Next action and
Failure state sharing the second. The compact rows need 48rem of the status in
root text, so at 200% text, and without a notice, the readouts keep their
accepted layout and whole words. On screens up to 48rem wide, Failure state
takes the status's whole width only where the status is narrow for its text
(under 24rem of root text with three columns, 16rem with two), so 200% text
keeps its sentence's words whole and default text keeps the six readouts in
their rows with no empty cell. On that short facilitator console the notice
region also stops 0.5rem below the measured header and scrolls there (a view
that is not live reads a longer Authority). In phone landscape (667x375,
740x360, 800x360) that leaves 60 to 80px at default text, so the region opens
scrolled to its notice's closing line, the #692 wait line, and the heading and
dismiss control are a scroll or a Tab press away; any region that scrolls opens
on its newest notice's closing line. With 200% text the facilitator's header is
taller than the screen, so the region keeps a quarter of the screen and stands
0.5rem above where the status starts (the header publishes that offset), over
the session and rank rows instead of the status labels below them. Where the
header fits the screen but leaves less than that floor (740x300, 800x300 and
667x320 at default text), the region keeps the floor at the foot of the screen
over the status's last readouts, so the session code and Settings stay clear
and Settings focused from the keyboard is never under it (617-A4). So at rest,
live or not, no status readout lies under the notice and its wait line is in
view, in Chromium and WebKit at 667x375, 740x360 and 800x360 at default and
200% text, and at 844x390, 932x430, 1024x600 and 1366x650 at default text. A
readout still passes under the notice while the page scrolls the header away.
The wide region covers the compact DRADIS beside it until the notice is
dismissed; at 36rem it would leave the DRADIS clear, but the live wait line would
end just below the region. Where its notices
still outgrow it, the region is a named Tab stop (`Notices`) with an amber focus
ring. While it has keyboard focus (`:focus-visible`) it takes pointer events,
which WebKit needs before it scrolls a focused scroller from the keyboard;
unfocused, or focused by a pointer press on a notice, the gaps between its
notices let clicks through. Elsewhere it takes no Tab press.

Fleet broadcasts share the measured top chrome row with the session-code
instrument. They use the same ruled border, near-black ground, compact height,
and monospaced readout scale; they never attach to the viewport bottom or cover
the console. On constrained widths the broadcast occupies its own full-width
row inside that same measured header, so the console offset still accounts for
it. The ticker is always present. ATC supplies `AIRSPACE CONTROL // AIRSPACE
CLOSED` immediately on joining; Press takes over the eligible pool
when it publishes dispatches, and Aegis takes top priority. Follow
[Ticker Behavior](TICKER_BEHAVIOR.md) for source selection and physical handoffs.
Press dispatches leave a
deliberately long field of empty track between repetitions,
so each item reads as a discrete wire-service bulletin rather than a dense alert.
Stable moving broadcasts keep two identical groups, with enough copies in each
group to span the available readout. Every ticker uses the continuous-track
transition defined under Fleet broadcast scroller; do not unmount or replace a
visible group when its source message changes. Reduced motion shows one
stationary, wrapping message in the same instrument.
The moving copy is measured with its separator spacing and keeps a single
vertically centred line box, so repeated copies cannot paint into one another;
the mobile header reserves the measured wrapped chrome height before the role
picker begins.

The AEGIS fleet-alert command occupies the guarded bridge-control housing that
other ships use for the emergency confetti dispenser. Its closed command cover,
threat-coloured trigger, status line, and authority caption are one instrument;
the trigger reads STAND UP or STAND DOWN according to fleet state. AEGIS does
not also show a confetti launcher in that rail.

### Settings changelog

Keep release history collapsed behind a clear text control until requested.
When expanded, changelog entries use amber build labels and bone-white body
copy inside a ruled instrument panel. The history has its own viewport-bounded
vertical scroll region, so a growing log never pushes session, motion, release,
or disconnect controls beyond practical reach. The scroll region is keyboard
focusable and remains bounded on short landscape displays.

Settings also carries a compact GM access login. Keep it as a ruled amber
section with readable bone-white copy, a cyan mail link, and a small lock emoji
that makes the logged-out or logged-in state immediately legible. The password
field belongs here rather than on the role-claim card; the browser may remember
only the login timestamp, never the password. Show the explicit logout control
and the seven-day safety timeout in the normal document flow so both remain
reachable on short screens.

### Session waiver / code of conduct

The first session entry in a seven-day browser window opens a required
full-screen code-of-conduct instrument. It borrows the reference layout's
centered heading, stacked acknowledgement rows and single continue action,
while remaining in the CIC profile: square `cic-frame` rules, amber structure,
cyan acknowledged status, bone-white copy, and no depth shadow. Keep every
regulation visible in one bounded scrolling panel so players can review the
complete table convention, in-world information-security rule, and
human-on-the-other-side debrief reminder before the acknowledgement control.
Each row has a real, keyboard-reachable
checkbox; the final confirmation stays
disabled until every row is checked and the ten-second review lock has elapsed.
Show the remaining seconds in the same ruled instrument so the delay is legible,
not mysterious. The acknowledgement is browser-local and global to the window
rather than keyed to a session, so switching tables within seven days does not
repeat the prompt. Authenticated GM access may reset that local completion from
the GM Console, which reopens the full instrument.

The waiver is the sole live owner of the human-first regulation body, which is
exactly `Be bold. Remember the human on the other side.` Preserve that casing
and punctuation in visible, tested, and screen-reader text. Its existing title
and eyebrow retain their established CIC casing. Debrief and release history
may explain the contract but must not host a second live copy of the sentence.

### Site access entry screen

Until a browser has a site unlock, every page shows only the entry screen: the
landing title in the landing typography and one ruled `cic-frame` panel with
the password field, **Unlock** and the line asking the GM for the site
password. It offers no navigation (#492): nothing is behind it to return to.
A miss shows "Incorrect site password" in the danger rule directly under the
field, linked from the field's description and remounted on every miss so
each one is announced. Short landscape screens drop the landing's top
clearance so the miss stays in view; enlarged text on a narrow screen caps
the title and panel spacing by viewport width without changing ordinary
sizes. The console, casting companion and review pages render the same type.
`scripts/test-site-access-browser.mjs` checks this on the built candidate.

## Contact plot / threat board

`<ContactPlot hostile={boolean} placement="field | inset | widget" size="<css length>" />`
— src/components/ContactPlot.tsx with src/styles/plot.css. `pointer-events:
none`, `aria-hidden`, and nothing else on the page needs to know about it.

**Assume the board is on screen at all times.** A screen decides how prominent
it is, never whether it is there. `placement="field"` (the default) is the
full-bleed fixed layer at `z-index: 0`; `placement="inset"` fills a positioned
parent instead, for a board sitting inside a panel, and `size` overrides the
diameter with any CSS length. Both keep identical geometry — only the diameter
and the framing change. Do not add a route that switches it off.

The compact shipboard plot sizes itself in container-query units, never
percentages. Its parent morphs between a full-viewport size container and the
corner instrument over 200ms, so entering or leaving a console changes the
scale continuously instead of crossfading the DRADIS. Keep this duration
isolated in `SHIP_PLOT_RESIZE_MS` so the experiment is easy to tune or revert.
The expanded shipboard plot is orientation-locked. Its dormant rotation path
transforms the complete rig—including returns, names and altitude lines—so the
whole instrument will move coherently if rotation is enabled in the future.
Keep the galactic orientation compass non-interactive and render it as a
three-dimensional wireframe instrument rather than a flat reset control.
Percentage translations on its zero-size contact anchors
resolve to zero and collapse every return onto the origin. Contact labels use
four stable corner anchors around their returns; bias them away from the plot
origin and alternate them near a centreline so neighboring names remain
readable without moving between sweeps. Group the returns in an isolated
foreground layer: their signed Z values still drive perspective, but far-side
ships must not sort underneath the rotating scan planes and disappear.

Compact shipboard and GM DRADIS use the shared `.dradis-outline` square
instrument frame and `.dradis-label` treatment. The fleet display may place
perspective controls beside or below its viewport, but the plot itself keeps
the same amber edge, near-black ground and cyan glow as a ship console. The
frame belongs to the viewport rather than the surrounding controls so the two
surfaces remain visually interchangeable at every compact size.

### DRADIS contact rules

DRADIS has one authoritative spatial truth and a deliberately imperfect visual
report of that truth. Game state owns each contact's canonical coordinate or
trajectory. The display may sample it, but must never rewrite it.

Combat-range labels are separate gameplay state, never a reading of plot
geometry. The reference has five Wolf Attack steps, but only three combat
range bands: Long Range, Medium Range, and Short Range. Expanded DRADIS keeps
those potential bands in a bottom-of-viewport key as `LONG // MEDIUM // SHORT`;
individual DRADIS returns use the same compact one-word labels. Do not infer a
label from canonical XYZ coordinates, bearing, elevation, CSS perspective, or a
transit vector for a gameplay-defined contact. The current fleet formation is
gameplay range 1, but its ships and shuttlecraft are known friendly contacts and
do not print a combat-range label. Every other DRADIS contact keeps its compact
range label even when its real DRADIS coordinates place it elsewhere in the
drawn volume. The one spatial exception is an unknown ambient contact: its
shared-world position is measured from the current ship's DRADIS origin in
meters (one local unit is 1,000 meters) and summarized into equal short,
medium, and long bands, so the same object can report differently from AEGIS
and Capybara. This compacting is exclusive to DRADIS: outside it, retain the
documented full combat-category names. Adding or changing a combat-range label
must not alter a contact's coordinate, trajectory, sampled fix, or
scan-acquisition behavior.

A contact does not exist on the instrument until a rendered sweep circumference
crosses the contact's actual current position in space. Before that crossing,
both the return and its name are invisible. The crossing seen on screen is the
same event that acquires the return, paints its flare and altitude line, and
permits any scan-gated identification; do not use a parallel timer that can
reveal or rename a contact before or after the visible sweep reaches it.

Stationary spaceship returns retain the established display uncertainty. Each
eligible sweep samples a new apparent bearing from the fixed walk spanning no
more than two degrees. The displayed fix holds absolutely still between sweeps.
A second rim crossing within 1.12 seconds refreshes the paint without changing
the fix; only a later crossing may sample another fix. The freshness timer
fading out never moves or jitters a return by itself, and the canonical XYZ
coordinate is never modified.

Genuinely moving contacts are **not an exception to sample-and-hold**. Their
authoritative fleetwide vector advances continuously and exactly, but that true
position is not a continuously rendered return. An invisible actual-position
marker follows the trajectory so sweep intersection remains spatially correct.
When an eligible sweep crosses that marker, the display copies its current XYZ
coordinate into a separate visible fix. The return, name and altitude line then
hold absolutely still at that sampled coordinate until another sweep crosses
the moving marker and supplies a newer fix. Never animate a visible DRADIS
return continuously between sweeps, whether the underlying contact is moving
or stationary. Moving returns receive no bearing walk or jitter; their stepped
fixes are exact samples of the authoritative vector.

The spatial trajectory and eventual classification are fleetwide facts. Each
DRADIS view still acquires them locally when its own rendered sweep reaches the
contact, so a console cannot learn either the object or its name merely because
another console has already swept it. Stopped sweeps must not auto-acquire a
moving encounter contact.

Ambient DRADIS traffic follows those rules and is sparse and measurable. Each
automatic contact follows the previous one after a fleetwide deterministic
random interval from twenty to thirty minutes: twenty-five minutes plus or
minus five. It appears near the outer shell, crosses it on a sampled random
vector for exactly two minutes, and then disappears. It reads
UNKNOWN CONTACT until a sweep crosses it at least ninety seconds into that
transit; that scan selects the fleetwide classification Asteroid, Rock, Your
Mom's Big Butt, Emerald Nebula Interference, or Metallic Asteroid without
extending or restarting its lifetime. Its range label is recalculated from the
current viewing ship's origin as the object moves; classification can change
the name but never changes that measured range.
Reduced motion leaves the return at its sampled starting coordinate while
preserving the same arrival, classification, and disappearance clocks.
DRADIS acquisition overrides every presentation mode: neither the moving
object nor its label is visible before a real sweep crossing. Because reduced
motion stops those sweeps, it does not reveal an otherwise unacquired contact.

### Reusing DRADIS transits for wolf attacks

The ambient contact is the reference path for future moving threats. Keep the
generic pieces generic: `ambientDradisContact.ts` derives stable endpoints and a
classification from a session id plus authoritative occurrence time;
`ContactPlot` resumes the precise CSS transit of the invisible actual-position
marker with a negative delay when a view mounts mid-flight; the visible return
remains sample-and-hold, and `CONTACT_SCAN_EVENT` reports a real rendered sweep
crossing.
This makes the vector, schedule, and reveal result agree fleetwide without
streaming frame-by-frame coordinates through Firestore.

Wolf attacks should reuse that deterministic transit and scan pipeline rather
than add another animation clock or per-console randomizer. Their occurrence,
targeting, damage, and player-visible outcome remain separate server-authoritative
gameplay state and callables. Add a typed encounter definition or renderer slot
for those differences; do not fold wolf-specific rules into the ambient label
pool. Preserve the fixed disappearance deadline when a contact is scanned or
renamed, and keep reduced-motion behavior on the same shared clock.

The GM console contains an inset fleet DRADIS and a visible button for every
available ship. Selecting a ship rebases only that GM device's view. Dione and
Capybara availability are shared session state, default on (including legacy
sessions with no stored setting), and can only be changed by an active GM
instance. Turning either ship off removes it from the join roster and all
DRADIS views. Every perspective begins empty. Changing the reference ship
restarts contact acquisition, and returns appear only as that new view's sweep
reaches them; resizing the same view does not restart its scan.

Every expanded DRADIS surface uses the same active-GM effect registry. This
includes the GM fleet display and the persistent shipboard display used by ship,
observer, press, and joint-engineering routes. Keep effect triggers in
`DradisEffectControls.tsx` so a new DRADIS effect appears everywhere instead of
being coupled to one route. The controls remain absent while DRADIS is compact
and for browsers without an active GM instance. Manual effects do not reset or
otherwise perturb the automatic ambient-contact schedule.

GM registration uses one server-authoritative lock. Show its open
or closed padlock icon and text state on the role-selection screen; non-GMs see
the control greyed out. Existing GM instances retain console access so they can
unlock it. If every GM instance has gone away, the registration lock yields to
the recovery failsafe and permits a new GM claim.

Every joined ship carries one Emergency Bridge Confetti Dispenser. It is a
digital, square red touchscreen control within the ship console, not a physical
mechanism. Firing is a server-authoritative, once-per-ship action shared by every
client currently viewing that ship. A successful firing permanently marks that ship's dispenser
DISCHARGED for the session and adds the ship, activating person and time to the
GM event log. Clients may read the ship signal and event log but may never
write, reset or forge either one.

The burst is intentionally finite: 48 fixed CSS pieces, one animation, and no
canvas, particle loop or retained history. Remove the burst layer after 3.5
seconds, unsubscribe when leaving the ship, and honor reduced motion. The GM
log keeps only its 30 newest visible entries. These bounds are part of the
feature, not tunable spectacle.

### Shuttlecraft console parameters

Use the [SNN shuttle template](SHUTTLE_TEMPLATE.md) for later shuttlecraft. It
specifies the reference identity, responsive console media, required modules,
optional capability slots, authority boundaries and acceptance checks. This is
the requested implementation specification; its presence does not mean every
travel behavior in it is implemented.

`ShuttleConsole` is the required visual and structural template for SNN and
all later shuttlecraft. It shares the full-viewport `ship-console` shell so a
player crossing from a capital ship to a shuttle remains inside the same
issued console system, not a centered web page. Shuttle-specific classes may
specialize the accent and modules but must not replace the shell.

- The identity block uses the same order as a ship: visible exit control,
  operator and short code, craft or service name, vessel type, a factual
  description, and a "Your Title" line. The title line identifies the shuttle captain.
- The compact DRADIS remains in the shared upper-right instrument position.
  When docked, its origin is the host ship; the shuttle is not rendered as a
  separate contact. In flight, the shuttle becomes a sampled DRADIS contact
  under the detection rules in `docs/SHUTTLECRAFT.md`.
- Every shuttle console has one real navigation/status module. It reports the
  authoritative docked host or transit state without exposing a travel log.
  Do not add fake speed, fuel, heading or ETA readouts before those values exist.
- Craft capabilities are opt-in slots, not assumed equipment. SNN supplies the
  reusable newspaper-confetti evidence shredder; it is not subject to the
  fleet ships' one-shot rule and does not create GM activity-log entries.
  Ordinary shuttlecraft do not receive confetti.
- The SNN dispatch desk keeps active reports visible as a compact ruled ledger.
  Each row pairs the report copy with its own square dismissal action, stacks
  the control beneath the copy on phones, and leaves server-confirmed reports
  in place while a command is pending.
- Every ordinary shuttle console owns one explicit `BACK TO [SHIP]` return in
  the identity rail. Its target comes from authoritative shuttle association
  and route entitlement; it is not a decorative browser-history shortcut and
  does not release the user's seat, role, or shuttle state. Keep the existing
  Press `BACK TO INDEPENDENT STATIONS`, Joint Engineering Union, and GM leave
  controls as semantically distinct labels. The Press return, like every
  return, keeps the station: its holder reaches Roles, and the private brief
  link there, without giving up the Press (#671). Giving the Press up is a
  separate `RELEASE THE PRESS` button beneath it in the same treatment, shown
  only to the holder. The ordinary return uses the
  shared square CIC text-button treatment, at least a 44px target, visible
  focus, and an accessible name that includes the actual destination. It
  remains reachable without overlapping identity or instruments at 320×844,
  390×844, 1440×900, and 844×390. Reduced motion removes route transition
  effects, not the control.
- Wide screens place identity low-left, navigation high-right, optional craft
  modules low-right, and DRADIS above them. At phone widths these panels leave
  absolute positioning and stack in DOM order beneath the compact DRADIS so
  every control remains reachable in portrait, landscape and after rotation.
- Decorative craft identity is typographic line-work behind the instruments.
  It remains low contrast, non-interactive and absent from the accessibility
  tree. It never substitutes for a real status value.
- Shuttlecraft remain one-page consoles. Their real modules share one scrolling
  workspace and must not introduce secondary console pages.

### Ship console layout and growth

Use the [Capybara ship template](SHIP_TEMPLATE.md) for the remaining fleet
ships. It specifies identity statistics, census survivor steps, capacity
warnings and GM threshold alerts, implemented for Capybara and reusable as
other ships receive their own specifications.

The Capybara rules and labels follow the printed v1.1 source; their CIC
presentation follows this product contract. Future Macaw and Boa surfaces may
show only authoritative values that the domain and printed sheet actually
hold. Do not invent speed, fuel, heading, ETA, occupancy, or other telemetry
to fill an unfinished module.

Capacity-warning triangles are compact visual marks with 44px interaction
targets. Hover, keyboard focus and tap reveal the same bordered CIC tooltip;
crew-side copy opens inward from the left and passenger-side copy opens inward
from the right so the message remains readable at narrow widths.

Capital-ship consoles are built for multiple internal mechanics pages. The
current identity view is the first page, not a mandate to place every later
system on the same canvas. New mechanics belong in a pageable main workspace;
do not add placeholder tabs until their destination mechanics exist.

The right status rail is persistent across those pages. Compact DRADIS owns the
top-right square. Directly beneath it, the ship-local pursuit tracker reports
the current ship's turn load and `Distance from Home Systems` value. Its depth
comes from the shared printed galactic map (`src/data/starChart.ts`); it never
enumerates other ship positions, because a split fleet keeps independent
ship-relative tracks. The panel keeps this shared-distance label concise and
omits a redundant coordinate or scope note. The rail then uses the remaining
viewport for the shuttlebay manifest and compact command controls. The manifest
is the only flexible-height item and scrolls internally, so an unbounded docking
history can never grow underneath or overlap DRADIS. It is a plain ledger: each row
names the shuttlecraft and the shuttleport where it docked. Do not mix current
occupancy, maintenance rules, or departure events into this panel. The Press
shuttle's port is the civilian access hatch.
The pursuit panel is a ship-local instrument. Outside an authoritative Red
Alert, its frame, label, countdown, and scale use the established normal
ship/faction treatment from the first pursuit implementation. While the shared
Red Alert is active, switch the instrument to hostile danger red; stand-down
returns it immediately to normal ship/faction colors. Keep the real 0–10
intensification and reserve `SURROUNDED // GAME OVER` for the terminal value,
but neither color nor animation may be the only alert or terminal cue. Freeze
the escalation pulse when reduced motion is enabled. Reconnect, late join, and
stale snapshots cannot leave a local false-red pursuit state.
On narrow screens the identity/workspace and rail enter document flow and the
whole console scrolls; controls must never be compressed out of reach. GM ship
Read / Write access stays with the ship identity, outside the DRADIS rail.
When that flow starts, the instrument rail is ordered before the identity so
the first route content after the reserved DRADIS space is the ship-local
pursuit reading; preserve the rail's child order as pursuit, shuttlebay and
command instruments.

On phones and short landscape screens, session controls, compact DRADIS, vessel
identity and instruments all remain in document flow and scroll fully out of
view. Nothing sticks over the active console workspace. DRADIS begins below the
measured session-header height, including wrapped rows and rotation; never put
it behind those controls. The console begins below the resulting DRADIS outline
using that same measured top and the compact plot size; phone breakpoints must
not substitute a hard-coded header height that lets the two overlap.

Every in-session page uses the shared `SessionReadouts` composition for session
code and “X connected to CIC”. The global header and Settings render that same
component, so their type, spacing, borders and wording stay identical. Future
pages must keep `AppHeader` as shared app chrome and reuse `SessionReadouts`
where session identity is repeated rather than creating route-specific badges.
The complete header is absolute app-wide: session code, connected count,
connection state and Settings scroll out with the page and are never fixed or
sticky. Session readouts inside the scrollable Settings dialog move with its
content as well.

The launcher and role picker run `field`: full-bleed behind the interface. The
GM console uses `inset`, where the board is one instrument among several. Every
connected role console, including independent roles, uses the compact shipboard
DRADIS widget and must be registered with the console-route DRADIS policy when
its route is introduced.

**It is rendered once in `App`, above the router.** One continuous scan runs
from the launcher through the role picker to a connected console, rather than a
fresh board that restarts its sweep on every navigation. `Landing` does not own
the board or activate its hostile state.

Because the board sits above the canvas and below the routes, **the ground
lives on `body` and no route container may be opaque.** A route with its own
background paints straight over the board. `.landing`, `.role-select` and
`.session-mode` are transparent, `position: relative; z-index: 1`.

**It is a sphere, not a floor.** A spherical scan is a two-dimensional circle
turning through a three-dimensional volume. Contacts hang anywhere inside that
volume. Do not rebuild this as a tilted ground plane with a rotating wedge —
that is a different, flatter instrument.

### How to recreate the contact plot

1. **Layer.** `position: fixed; inset: 0; z-index: 0; overflow: hidden;
   pointer-events: none`, centred with grid. Put `perspective` (≈130vmin) and
   `perspective-origin: 50% 44%` *here*, not on the rig — opacity or a mask on
   the same element that carries `transform-style: preserve-3d` silently
   collapses the whole sphere back to flat.
2. **Rig.** A square `var(--plot-size)` box with `transform-style: preserve-3d`
   and `transform: rotateX(14deg)`. The small tilt is load-bearing: seen dead
   on, a wireframe globe reads as flat concentric circles.
3. **Size it to the short edge.** `--plot-size: min(94vmin, 128vw)`. Larger and
   the silhouette never closes on screen, so it reads as loose arcs.
   `--plot-radius: calc(var(--plot-size) / 2)` is what every length multiplies.
4. **Cage.** Bordered circles, `border-radius: 50%`, `inset: 0`.
   - Meridians: `rotateY(turn)` at 0/30/60/90/120/150°. They all meet at the poles.
   - Parallels: `rotateX(90deg) translateZ(lift × radius) scale(girth)` where a
     ring at latitude *p* has `girth = cos(p)` and `lift = sin(p)`; use ±60, ±30, 0.
   - Limb: one untransformed circle at higher contrast — the silhouette.
5. **Sweep.** Two discs — `border-radius: 50%`, faint radial fill, bright rim.
   One animates `rotateY` over `--plot-turn` (14s), the other `rotateX` over
   `1.7 × --plot-turn` at 0.45 opacity, so the scan is spherical rather than a
   spinning floor and the two never line up the same way twice. Both are
   children of the rig. Edge-on a disc compresses to a bright line,
   which is correct. These rates were chosen by eye and they work; a single
   precessing ring was tried and looked worse.
6. **Colour.** `--plot-ink` and `--plot-hot` are registered with `@property` as
   `<color>`, which is the only reason the board can change colour smoothly.
   Almost nothing on it is a transitionable property in its own right — the
   sweep fill and the drop lines are gradients, the glows are box-shadows, the
   cage is a `color-mix()` — but all of it derives from those two, so animating
   the properties re-derives the whole board frame by frame. `initial-value`
   has to be a literal, so it duplicates `--cic-cyan`/`--cic-cyan-hot`; keep
   them in step.
7. **Contacts.** The component converts spherical coordinates to unitless
   custom properties, and the stylesheet only ever multiplies by the radius:

   ```
   x = range · cos(elevation) · sin(bearing)
   y = −range · sin(elevation)      (screen Y is down)
   z = range · cos(elevation) · cos(bearing)
   ```

   Each contact is a zero-size anchor at the centre, `translate3d(x·r, y·r, z·r)`.
   Perspective then does the depth work for free — a track on the far side is
   genuinely further from the camera and paints smaller. No billboarding is
   needed because nothing rotates the contact itself.
   Also passed: `--depth` = `(z + 1) / 2` for opacity falloff, `--drop` =
   `|y|` and `--flip` = ±1 for the altitude line down to the equatorial plane,
   and `--phase` = `(bearing mod 180) / 180`.
8. **Paint flare.** A frame observer reads each disc's rendered CSS transform.
   A contact acquires and refreshes when any part of either bright circumference
   crosses its rendered screen position. The observer casts a viewing ray
   through the actual contact anchor, accounting for CSS perspective and rig tilt. Acquisition, a one-shot blip/altitude-line fade, and the display bearing
   step share that event; there are no independent repeating contact timers.
   Stationary returns use a bearing walk spanning -1 to +1 degrees around the
   vertical axis while retaining canonical formation coordinates. Moving
   contacts advance an invisible actual-position marker continuously, but copy
   its exact XYZ into a stationary visible fix only when crossed by a sweep;
   they do not receive the artificial bearing walk.
   Names remain solid after acquisition.
   New contacts wait for a crossing of the existing scan; resizing preserves it.
   After a suspended frame interval, resume sampling without replaying missed
   contacts. Reduced motion reveals static scenery and stops the observer;
   unacquired moving encounter contacts remain hidden.
9. **Contacts are hand-placed, never random.** A randomised board rearranges
   itself on re-render.

### Threat state

`data-hostile="true"` swaps `--plot-ink`/`--plot-hot` to the threat tokens,
raises `--plot-glow` to 1, and puts the spoofed returns on the board.

**The hack plants fake contacts.** They are not inbound and they close on
nothing: while the intrusion runs, the board has no way to tell them from real
returns, so they hold station and carry ordinary track tags. It is only when the
intrusion ends that the system works out they were never there — they are
relabelled `FALSE`, break up, and drop off the board. That departure is why
`ContactPlot` owns a timer at all: the spoofed tracks outlive the threat state
by `SPASM_MS`, because unmounting them the instant the hack clears would cut the
reveal off at its first frame.

The break-up is a `steps(1, end)` animation on `.contact-plot__jitter`, a layer
that exists purely so the fault never has to restate where the contact actually
is — the station transform lives on the contact, the jitter on its child.
`--phase` desynchronises the five so they never go at once.
A freshly scanned return holds that station until its 7-second paint flare
reaches the first dimmed keyframe at 1.12 seconds. A scan during break-up resets
that hold, so a bright return never jumps before it has partially faded.

Both discs keep their normal speed during intrusions. Threat state changes
colour and introduces spoofed returns; it does not accelerate the sweep.

### Motion

CSS owns the disc rotations, invisible actual-position transits and
spoofed-return breakup. A requestAnimationFrame observer reads both rendered
disc matrices and detects crossings of the full projected circumference,
accounting for the rig tilt and CSS perspective; it does not advance an
independent scan clock or cause React renders per frame. Each hit samples the
actual position into a held apparent fix and starts a one-shot Web Animation
for the blip decay. Cleanup cancels the observer and its blip animations.
`data-still="true"` (set from the effective motion preference) stops the board
and displays static contacts. Moving encounter contacts still require a real
sweep and therefore remain hidden if they were not already acquired. The effective preference follows
`prefers-reduced-motion` unless the player chooses Reduce motion or Full motion
in Settings; that local override persists on the device. Tuning knobs are
`--plot-size`, `--plot-turn`, `--plot-glow`, `--plot-ink` and `--plot-hot`.

## Screen crossings

`<ScreenFade>{(screen) => <Routes location={screen}>…</Routes>}</ScreenFade>` —
src/components/ScreenFade.tsx, styled in src/index.css. Every change of screen
fades out and back in: `SCREEN_FADE_MS` each way, two tenths of a second in
total. The constant and the CSS duration are the same figure in two places; move
both. This crossing applies to routed foreground content only. Persistent
background instrumentation does not fade; when DRADIS changes between field and
corner modes, its own 200ms ease-in-out geometry transition communicates that
change. Activating a compact ship or shuttle DRADIS uses that same transition to
zoom in and out.

It takes a function rather than plain children because `Routes` reads the
location from context — an already-rendered element is no help, since it would
re-render against the new location the instant navigation happened. The delayed
location has to be handed back and passed to `Routes` explicitly.

**What does not cross:** the app header, the settings menu inside it, and the
contact plot. Header chrome persists between screens, and the board is the room
the interface sits in rather than part of any one screen. All three are
siblings of the fade wrapper, not children.

`.screen-fade` is `position: relative; z-index: 1` deliberately. During a
crossing it rises to `z-index: 5`, one explicit layer above the compact contact
plot and below the persistent header, so the resizing plot cannot abruptly
cover the outgoing screen. Opacity belongs to the nested
`.screen-fade__content`, leaving the moving shared-flag clone continuously
visible as its surrounding screens fade. The clone stays in `.screen-fade`.
Role-picker flags move at layer 20, above the routed-content layer at 19, so the
picker panel cannot cover its flag. Console flags declare
`data-shared-flag-layer="background"` and move at layer 18, beneath the entire
routed foreground, so they cannot cover the ship identity or instruments.
The clone takes the outgoing flag's layer immediately, then the destination's
layer when the screen swaps, before the destination starts fading in. Raising
the identity pane alone cannot fix this: its z-index is trapped inside the
routed-content stacking context. When the move finishes, the clone is removed
and the real destination flag returns to its normal place.
The floating clone is limited to crossings between two routes for the same
ship. Fleet-card and command-role-picker flags crossfade with their screens;
floating a card flag over the opaque role-picker panel creates a visible flash.
The clone also interpolates `object-position` to the destination image's
alignment. Role-picker flags are left-aligned while console flags are centred;
holding the source alignment until the clone disappears causes a visible snap.
Its fixed box interpolates `left`, `top`, `width` and `height` directly. Do not
scale the box with a transform: the source and destination boxes have different
aspect ratios, so non-uniform transform scaling visibly distorts the flag.

Navigation that lands on the screen already showing is not a crossing: a
`replace`, or a route guard redirecting back to where we already are, compares
equal by pathname and is ignored. Under reduced motion the outgoing screen is
held at full opacity instead of being faded, because without the transition a
fade to zero is a flash rather than a fade.

## Intrusion / hostile takeover

`<Intrusion message="…" />` — src/components/Intrusion.tsx with
src/styles/intrusion.css. Reusable on any route; render it when something
hostile has the screen and unmount it when that ends.

Fullscreen and fixed at `z-index: 5`, but it is decoration: `pointer-events:
none`, `aria-hidden`, no dialog role, no focus trap, no sound. Whatever the
player was doing underneath keeps working, and the app header and the action
panel stay above it. Decorative overlines are amber-ember; the message is
`--cic-scream` so it stays legible, and all the red comes from its glow.

### How to recreate the intrusion

- **Keep the field black and the red concentrated.** A near-black radial base
  (`#080203f2` centre to `#030001bf` edge), thinner at the rim so the threat
  board keeps burning through around the message. Red spread evenly over the
  whole screen reads as pink fog, not as danger.
- **Blood vignette** on `::after`, transparent to 52% and `--cic-blood` beyond,
  breathing 0.42 → 0.78 over 2.6s `alternate`. Slow and narrow-band: a breath,
  not a flash.
- **Interference** on `::before` at 0.09: stationary red scanlines plus a
  diagonal streak pattern. Never randomised per frame, never strobed.
- **Colour split** on the message via `::before`/`::after` with
  `content: attr(data-text)` and `mix-blend-mode: screen` — hostile red at 0.8,
  cyan at 0.28, drifting one slow pass over 4.2s. Drawing the ghosts from a data
  attribute keeps the message in the DOM exactly once; make them real elements
  and every `getByText` against the message breaks.
- **Five seconds total**, including a 0.9-second entry and exit
  (`cic-transmission`, 18%/82% hold).
- **Status-copy corruption** affects the two overlines, not the hostile message.
  On mount, guarantee at least one distorted letter in each status line. While
  the intrusion remains active, redraw both lines once per second from their
  canonical copy, giving each letter an independent 10% chance of replacement.
  Preserve spaces and punctuation so the words flicker without shifting layout.

The launcher's former hacking-message capability is restored behind the
explicit `ArrivalDisplay` `enableHackingMessages` opt-in. `Landing` passes
`LAUNCHER_HACKING_MESSAGES_ENABLED`, which must remain `false` until a Wolf
gameplay event supplies the context; the current opening experience therefore
does not display hostile messages. This preserves the considerate,
accessibility-friendly default introduced when the opening intrusion was
removed, while keeping the exact copy and timing available for later use.

When Wolf hacking is implemented, use the shared `HACKING_MESSAGES` copy from
`src/lib/hackingMessages.ts` and `HackingMessageOverlay` from
`src/components/HackingMessageOverlay.tsx` (or
the `ArrivalDisplay` opt-in when the event is on the launcher). Drive the
opt-in from authoritative Wolf state, never by flipping the launcher constant
globally or by adding a second message list. Keep `Intrusion`'s `aria-hidden`,
no-focus-trap presentation, the shared reduced-motion behavior, and the
`standDown` cleanup so hacking copy remains decorative and does not interrupt
assistive technology.

Readouts turn over every 5 seconds (`CYCLE_MS`), staggered by 0.3 and 0.6 of a
cycle so the three never move together — first changes at 5/6.5/8 seconds.
SHIPS IN CONVOY alternates between 6 and 7, while PERSONNEL GRANTED CIC DATA
ACCESS draws from 8–20 core posts; an enabled/claimed Press Officer is a
separate extension and does not change the core readout;
WOLVES AMONG US walks its listed order, 1, ?, 2. Every readout refuses to land on the value it
is already showing: a readout that "changes" to what it already reads looks like
a panel that has stopped working.
Resolve digits once over 1.1 seconds; never rapidly flicker.
Reduced motion starts paused and a new reduced-motion preference pauses ongoing
effects. The Settings control may override the system preference in either
direction; all motion-bearing components must consume the shared effective
preference from `src/lib/motionPreference.ts`. Clean up timers on exit.
These are conservative motion choices, not a medical guarantee.

## Finale / debrief mode

The GM Console's `FINALE // ENABLE DEBRIEF MODE` is a shared, deliberately
bounded presentation control for the end of play. The first press changes that
same control to `ARE YOU SURE? // ENABLE FINALE`; only the second press calls
the active GM instance's server-authorized command. While live, the control
reads `RETRACT FINALE // STOP CONFETTI` and retracts immediately without a
second confirmation. This is presentation state rather than an inferred game
phase: the session stores `{ active, revision }`, clients never write it, and a
closed session cannot start it.

`DebriefMode` is rendered once beside the router in `App`, so every current
viewport receives the same state through its normal session snapshot. Its ball
is a small top-centred seven-by-seven cyan/amber digital facet grid on both
front and back surfaces inside a circular rim; the outer layer lowers and
retracts while the inner grid rotates. Backface visibility keeps the rear
surface illuminated instead of exposing the orb's black ground.
It is an accent, not a modal: `pointer-events: none`, `aria-hidden`, and layer
26 leave every underlying control, navigation path, and header available. The
ball's scene owns a `34rem` perspective camera and a `preserve-3d` orb with
three shallow meridians and three parallels. The original seven-by-seven
cyan/amber facet treatment remains the surface, so the extra depth reads as a
3D instrument rather than a new visual language.

Two partial-rim scan planes travel over the ball on different axes, echoing the
fleet DRADIS sphere: one turns around the azimuth and one precesses over the
polar axis. Six broad, translucent CSS rays leave the ball and five fixed
landing rings mark session readouts, DRADIS, workspaces, ledgers, and the
transmission rail. These are decorative light, not data or interactive targets;
they sit above the live console but below the toast and never intercept input.

The confetti is exactly 72 fixed CSS pieces with staggered, looping CSS
animations on wide screens. There is no canvas, interval, particle generator,
retained history, or React frame loop. Compact screens paint only 48 confetti
pieces and 36 facets, and four rays; the light field is paint-contained and its
moving properties are limited to transforms and opacity. Retracting omits all
pieces immediately, so no additional confetti can be generated while the ball
completes its short retraction. The same blue/cyan language appears in a
temporary live-only status toast:
`DEBRIEF MODE ENABLED`. A browser that joins after the mode is already live sees
the finale but does not replay the toast.

Reduced motion keeps the finale's static ball and fixed confetti composition
without lowering, spinning, falling, pulsing, or toast motion. Review the
enabled, confirmation, retracted, and reduced-motion states at 1440×900,
390×844, and 844×390; the ball must never obscure controls or force a route
change. On the two compact viewports, move the ball into the clear top-right
corner, with a measured gap from the persistent header controls, and reduce
its size rather than placing it over session navigation or DRADIS controls.

While the Finale is live, the fleet ticker gives the presentation a persistent,
normal-tone credit roll for the original game, New Eden game design, and web
app lead. It takes priority over ordinary alert, airspace and press copy until
the Finale is retracted, so the credits are visible on every connected console.

## Every viewport

All screens must work on mobile, laptop, and desktop, in portrait and landscape,
including rotation while open. Use fluid sizing, safe-area padding, wrapping,
and document scrolling. Never lock orientation or clip controls to fit a fixed
height. Verify 320px phones, wide desktops, and short landscape viewports;
check controls during an intrusion and with reduced motion. The contact plot is
sized in `vmin`/`vw` so it reflows with the viewport and needs no breakpoint of
its own.

Enlarged text gets the width on phones. Inside console pages, nested gutters
stop growing past their default-text size (`min(1rem, 16px)`, which equals the
rem value at the default root) and long words wrap inside the
`.console-workspace` frame. The engine never hyphenates uppercase words, so
whole words are kept rather than relying on `hyphens: auto`: on phones, display
headings and maintenance select text stop growing at a `vw` size that equals
their rem size at 320px, so they never shrink at default text. Maintenance
action button text stops at 6vw, so words such as REFUELLING stay whole on a
320px phone at 200% text; the maintenance cycle's own actions (BEGIN
MAINTENANCE CYCLE) do the same with default-size padding, and its notes and
system effects stop at 7.5vw. A short value beside a long label, such as the
pursuit tracker's map depth (START SYSTEM), breaks only where a word cannot fit
its line, so the label wraps first. Outside the console frame, the permissioned
dismantling panel's gutter stops at its default-text size, its heading stops
at 8.5vw, its rules, notes and field label stop at 7.5vw and its actions take
the maintenance action size, so Coordination and PERMISSION stay whole. The
facilitator's Voyage 33-0 workspace does the same inside the console frame: its
panel and tile insets drop to 8px and its notes stop at 6vw, so FACILITATOR and
COORDINATION stay whole, and only text that can carry an id (readout values,
server results) still wraps anywhere. In a role brief the captain's and the Wolf
Commander's amnesty panels' insets stop at their default-text size and their
lines, fields, selects and offer details at 7vw, so the brief never scrolls
sideways and FACILITATOR stays whole; the Commander's selects wrap their chosen
text. On the facilitator console the same panel's field and detail labels stop
at 6vw, no larger than their values. In the AEGIS Jump Drive the DESTINATION
LOCKED badge, on its own header row, wraps at its space. The small-craft Jump Drive readings (CHARGED THIS
CYCLE) wrap at their spaces at every size rather than end in an ellipsis; a ship's capacity warning wraps under its value (an end-column
warning keeps to the right edge, so its touch area and tooltip stay on screen).
The escape screen's gutters also stop at their default-text size and its title
stops at 10vw, and in the AEGIS console the jump drive title, its coordinate
readout and the Commissar purge action stop growing where their longest word
still fits a 320px phone. On the Roles screen the gutters and fleet-card insets
stop at their default-text size, the title stops at 10vw, and the station search
box keeps its column's width instead of its 20-character default. A fleet-card
ship name stops growing where a 10-letter word still fits its panel (an
inline-size container), so it never leaves the card at enlarged text.
Every width-relative fit assumes the widest face in the monospace stack: Safari
and iOS paint `ui-monospace` as SF Mono, which advances 0.618em against Menlo's
and DejaVu Sans Mono's 0.602em, so a ship title allows 0.64em per letter and a
fleet-card name 6.5em for ten letters. Console page tabs never shrink below
their longest word and move to another row instead. On phones, ship-system
values and maintenance choice labels stop at 7.5vw, and the facilitator's Wolf
attack preparation keeps its nested gutters at their default-text size, with
its hold notice at 5vw and its Wolf card and modifier labels at 4.5vw. Its
Settle boarding fields stop at 7.2vw, 0.6.2's 23.04px on a 320px phone, and a
Wolf receipt's history entries keep their inset at its default-text size, so
their lines never read smaller with 200% text than with default text (617-A3).
The AEGIS
coordinate readout is never narrower than its coordinates, so the digit bank
moves to the next row rather than overlapping them. The rendered checks lay
pages out at SF Mono's width in Chromium with a local monospace face scaled to
that advance. Where a fix must leave default text untouched but cannot fit one
`min()` value, use a container query in `rem` (container queries resolve `rem`
against the enlarged root, media queries do not): the facilitator console's
identity panel (`gm-console`, under 15rem), the fleet transmission overlay
(under 16rem) and a fleet card (under 11rem) reflow only at enlarged text on
phones. The transmission takes no input, so every slide fits the screen there.
Inside `gm-console`, text that carries a player's name (Wolf choice actors,
election candidates and voters, mission participants) stops at 4–4.8vw, where a
17-letter surname such as FEATHERSTONEHAUGH still fits a line on a 320px phone,
and a select whose chosen text cannot fit one line there (mutiny recovery,
mission start, a small ship's host) wraps at spaces, as the election selects
do. A full-width uppercase action on a phone gives up inline padding before
font size: the replacement panel's 1rem actions take 0.5rem padding at 720px
and below, so ELIGIBILITY and REPLACEMENT stay whole on a 320px phone at both
default and enlarged text. Fleet-group notes, outside that panel, stop at 6vw on phones, and the fleet group heading, which names a part by its ships, at 8.5vw; the facilitator's starmap part headings stop at 6vw, so an 11-character word such as ICEBREAKER, stays whole. The Deep
Nebula panel gives its side insets to its text when the identity panel is
narrower than 14rem. Loss and escape readouts are amber 0.75rem labels over cyan
values at the lede's 0.8rem, never larger than the paragraph that explains them.
The expanded DRADIS moves its orientation label below Close DRADIS under 20rem,
which also covers a 320px phone at default text.
In short landscape its orientation compass also stops at its default-text size,
so it never covers the galactic coordinates above it.
The facilitator's compact Fleet DRADIS, like a phone's compact plot, leaves its
returns' names to the zoomed view where it is under 15rem across (short
landscape at default text, such as 844x390 and 932x430, a 1024x768 laptop, or a
phone-sized plot with 200% text), since it could only fit them by breaking them;
a tablet's and desktop's compact plot (1180x820 and wider at default text) keeps
them whole. A dialog's focus trap asks for the focus
ring on each Tab move, so a pointer-opened dialog shows where the keyboard is in
WebKit too.

The facilitator's Fleet DRADIS dialog is an inline-size container. Its return
names, ranges and centre ship stop at a share of the plot's short side, so the
centre ship's docked craft stay inside the plot. Where the plot's column is
under 18rem on a phone or a short landscape screen, which only enlarged text
reaches, Close DRADIS, the DRADIS label and the galactic coordinates stack above
the plot. The airspace clock and orientation compass stack below it. No reading
lies over the globe or over another. On a phone the dialog scrolls as one and
each perspective button takes the whole width it needs; in short landscape the
plot's column scrolls beside the controls, and while it scrolls it is a named
region with a Tab stop, so WebKit's keyboard reaches it and scrolls it. The
desktop layout keeps its overlay.
In the compact DRADIS the airspace clock shares the bottom edge with ZOOM and
stops a gap short of it, so an emergency hold line wraps beside the button
rather than under it; under 10rem across, ZOOM keeps only its 44px target and
the clock drops its letter spacing, so FACILITATOR stays whole beside it.
The dialog's backdrop is opaque, so no console text shows through its plot.
A Fighter Wing card's live values keep 0.875rem; where the console workspace is
under 12rem, which on a phone only enlarged text reaches, the craft grid and card
insets drop to 8px so CONSTRUCTION, their longest word, stays whole. On the Hummingbird and
Condor consoles the shuttle control, scouting request and harvest text, closed
notices included, stops at 6vw on phones, where `Coordination.` fits with its
stop, and the scouting request's insets stop at their default-text size. The
shuttle control's selects stop there too and wrap their chosen text at spaces,
so `Choose cargo` stays whole at 200% text on a 320px phone. A
closed notice is never under the 0.875rem System reference floor at default
text, and the harvest panel follows the text size. The facilitator's failed-jump
panel keeps one track no wider than its column: its fields wrap, its selects
fill their field and wrap their chosen text, and its buttons keep 44px. An away
mission's task select wraps its chosen task and grows to hold it, so WebKit
never lays its unchosen tasks past the card. On a phone an away-mission card's insets
stop at their default-text size and its field labels and the panel's buttons at
6vw, so OPPORTUNITY and ASSIGNMENTS stay whole. A Captain's brief does the same
for its vessel procedure cards, whose names and lines stop at 6vw (AUTHORITATIVE,
COORDINATION). In a narrow jump drive the power reading takes its own line when
it no longer fits beside POWER THE JUMP DRIVE, so the label wraps at its spaces. Every panel button, Jump Drive
digit steppers and the scaled confetti cover included, keeps a 44px target, as do the Jump Drive power rail, the
Wing Commander's Starlight console link (a text-button link inside the AEGIS craft panel, laid out as an inline flex
box so its 44px min-height applies) and the Settings contact address. Other links styled as text buttons are not
yet measured. The confetti dispenser's authority caption reads 0.75rem in cyan, and the DRADIS hold line 0.6rem without the
clock's letter spacing, so FACILITATOR still fits beside ZOOM.
A console workspace header takes one column wherever its workspace is narrower
than 35rem, at any screen width, and the ship role list's panel takes one column
wherever its two columns' minimums, gap and padding no longer fit (the page is
an inline-size container); its title stops growing where its longest word still
ends before the role cards. The replacement station's page and panel gutters
stop at their default-text size on phones, as the escape screen's do, and a
console section heading (ASSIGNED SHUTTLECRAFT) stops at 8vw. A ship-system
card's sentence stops at 6.5vw, so a word keeps its full stop on its line, and
the role brief's title stops at 12vw, so its longest word never widens the brief
past a phone screen. In short landscape the starmap instrument strip's readings
stop at 2vw, so its three columns keep whole words. A sentence a
player must read, such as where a passenger stands, is never set in a 0.56rem
caption: it takes the 0.78rem away-notice size. On phones the header's rank
badge wraps instead of running off the left edge. In short landscape, wherever
the header scrolls away, a Back control drops the header's scroll margin, so
keyboard focus shows it whole below the pinned ticker.
The endgame debrief applies the same rule to its dialog gutters, its route and
survivor-ledger insets, and Continue's padding and cover bands, so its words and
survivor counts stay whole on a 320px phone and a short landscape phone keeps at
least half its height for reading. A ship's specifications take one column when
the identity panel is narrower than 14rem, so a long value such as 1,200,000
tonnes stays whole, and the Commissar's target select text stops at 6vw so a
ship name such as ICEBREAKER stays whole. The candidate preparation panel's text stops at 7.5vw (its
heading at 9.5vw), where its longest words still fit a 320px phone.
A ship or shuttle title shrinks until its longest word fits the identity panel
(an inline-size container; the title carries that word's letter count as
`--ship-name-longest-word`), so a name never splits mid-word at load, at
enlarged text, or after a rotation or resize; titles that already fit keep
their size. The jump drive is
a `jump-drive` inline-size container measured in rem: when enlarged text no
longer fits, its stage labels stack in place along the rail, its status readouts
take one column and its title takes its own line. At any text size its mode
badge (DESTINATION LOCKED) moves to its own row wherever it would squeeze the
title column below its longest word, so CONTROL and NAVIGATION stay whole on a
320px phone at default text. When a narrow phone cannot
hold four 44px digit steppers in a row, they wrap two by two. The ration table
keeps whole header words and scrolls inside its own frame; where it scrolls, the
frame is a named region with a Tab stop, so the keyboard reaches and scrolls it in
Safari too. Select placeholders
stay short (`Choose ship`, `Choose player`) so a closed select shows the whole
choice. Where a value still cannot fit at enlarged text, its existing readout
carries it: the ration table for ration levels, and for refuelling a readout
that repeats the chosen ship's full name below its select, wrapping at spaces,
only while that select is too narrow to show it, at any text size (such as
`SNN Independent Press Shuttle` on a 320px phone). The readout measures its
select rather than using a container query, because Chromium does not
re-evaluate a container query on a `fieldset` when the text size changes after
load. `npm run test:console-text:browser` checks two shuttle consoles and a
ship console at 390x844 with a 32px root font, select choices, whole words and
the digit bank at default text on 390px and 320px phones, the refuelling
controls at 320px with a 32px root, and that a text-size change after load lays
out the jump drive and refuelling choice as loading at that size does, that
no console page scrolls sideways at 320px with a 32px root, that the escape
screens and the AEGIS Admiral console keep every control inside the viewport at
320px with a 32px root, and that titles and
headings keep whole words at 320px both on load and after narrowing from
844x390 or 1440x900.

### Mobile session ticket occupancy

The shared session-code badge in `SessionReadouts` is the session ticket. It is
part of the measured `AppHeader`, not a decorative overlay. On Role Select and
every other route, the ticket's real occupied rectangle reserves layout space:
the intro, cards, labels, controls, focus outlines, and other chrome move or
reflow outside it. Never fix collision by raising z-index, letting content hide
behind the ticket, clipping either element, making it transparent, or removing
information. Safe-area insets and the live measured `--app-header-height` must
remain the source of spacing when the header wraps or changes height.

Review the connected-player, rank, connection, and Settings variants with long
labels at 320×844, 390×844, and 844×390, including rotation and reduced motion.
Record nonintersecting geometry for the ticket and each Role Select region,
visible focus outlines, logical keyboard order, and 44px touch targets. Preserve
the one shared header/ticket component and existing navigation; do not fork a
Role Select-only copy.

### Interactive maintenance

The shared maintenance path keeps Begin immediately beneath the amber heading.
Its first click changes the same button to “ARE YOU SURE?” with danger-red type
and border, a deliberate caution-colour exception for starting maintenance.
A second click starts the cycle; blur or Escape cancels confirmation. Later
steps remain single-click commands.
All step controls remain present, with inactive buttons and choices in muted grey.
The current step uses a cyan rail; server-confirmed outcomes use cyan readouts.
Ration and refuelling selects and checkbox labels have 44px minimum touch targets,
wrap within the path, and use native fieldsets to disable future steps together.
Both AEGIS bays share step 6; End follows the path and unlocks after refuelling.
Reviewed at 1440×900, 390×844, and 844×390 with intact and damaged configurations.

Reactor power-up is also high impact because it replaces every unused charge
with the newly selected console set. Keep selection editable until activation;
the first `POWER UP REACTOR` press changes that same square control to the exact
danger-red `ARE YOU SURE?` treatment and presents the selected consoles plus any
charge that will be lost. Only the second press sends the authoritative command.
Cancel, blur, Escape, route change, and any shared backdrop dismiss the pending
confirmation, restore focus where applicable, and change no state. While the
request is pending, prevent resubmission and show a text status; replay, stale,
denied, and committed outcomes are distinct without color alone. Long console
names wrap and the confirmation never obscures the selection at 320×844,
390×844, 1440×900, or 844×390. Reduced motion removes transitions without
removing the confirmation or receipt.

The GM event log treats maintenance start and completion as ordinary operational
readouts. An active cycle that reaches five minutes becomes a hostile-red alert
within that same instrument; each overdue ship gets one compact line with its
elapsed whole minutes. Multiple overdue ships stack without introducing a modal
or covering the GM's controls.

### GM command workspace

The GM console reuses the ship console shell and identity surface, with
`RoleConsoleTemplate` owning the fleet oversight header and live telemetry.
GM modules occupy the scrollable left workspace; the event log leads it so
urgent events remain near the top. Fleet DRADIS occupies the upper-right
instrument rail, with perspective controls below its square viewport. The rail
scrolls independently on tall desktop screens. On phones and short landscape
screens it enters document flow before the workspace; both scroll with the page.
Expanded DRADIS retains its full-screen view and existing perspective controls.
Resource rows stack their label above the counter when the ship panel is narrow,
so nested workspace frames never reduce a resource name to an ellipsis.
Each fleet resource card keeps that ship's current ship-local pursuit tracker
directly beneath its resource and census controls, using the shared galactic
map depth without coupling the readout to GM DRADIS or exposing another ship's
position.

### GM roster confirmation

The Active Roles instrument is a local roster draft, not a live switchboard.
Recommended player-count selection and individual role switches change only the
visible draft. A cyan status line states either `ROSTER SYNCHRONIZED` or
`UNCONFIRMED CHANGES`, and one square `CONFIRM ROSTER` command is the only
control that transmits the complete roster to the server. Keep that command in
the same ruled status strip as its confirmation state; do not reintroduce a
debounced slider, per-role network spinners, or an automatic send on input.

Joint Engineering Union roles live in a conditional replacement section rather
than the ordinary ship-role checklist. It appears only in its printed low-count
roster rows (8/9/14/15 as applicable) after both paired Engineer roles are
absent, and it disappears again when the replacement condition no longer
holds. Wobbly and Ally are reported as part of that confirmed Union station,
never as ordinary Capybara-expanded roster entries. The core roster ends at 20;
an enabled and claimed Press station is a separate optional twenty-first
extension, not a core craft. While a draft is unconfirmed,
wolf-assignment controls remain visibly unavailable so a GM cannot assign
against a roster that has not yet reached the server.

The native player-count select, staged-role readout, and confirmation button
share the same minimum 44px control height and wrap into one readable column on
narrow or short screens. Review the synchronized, staged, confirmation-pending,
and invalid-replacement states at 1440×900, 320×844, and 844×390.

### Configuration, seats, and facilitator staffing

The confirmed roster is one setup instrument, not a cluster of independent
network toggles. Continue to let the GM stage locally, but make the one
`CONFIRM ROSTER` command visibly summarize core count, mode, chart, turn limit,
Capybara/Dione state, active vessels, and the next setup revision before it
transmits. After completion, show a compact calculation-style receipt with
source catalog, accepted inputs, derived role/vessel totals, prior/new revision,
and `COMMITTED` or `REPLAYED`. Show `STALE — REFRESHED FROM SERVER` and the
authoritative values when another GM wins. Do not turn this into a new wizard,
pill stepper, or modal maze; keep it in the existing ruled Setup workspace.

Core seats use the existing role-selection route as a square, scan-friendly
station board. Each row keeps the full seat/station name in the viewport and
shows vessel/faction, `OPEN`, `HELD BY YOU`, or a nonsecret occupied label.
The user's `CLAIM STATION` or `RELEASE STATION` action stays beside its state,
has a 44px minimum target, visible keyboard focus, pending/replayed text, and a
concise live-region result. Long names wrap instead of truncating. Ordinary
players never see another player's release control; a GM release is a clearly
separate intervention, asks for a reason, and uses danger red only in its final
high-impact confirmation. The board must remain usable with 20 core rows and a
separate Press station without presenting Press as core seat 21.

Future Prompt 031a composes the fleet/flag and console/seat selection pages into
one cohesive entry flow after the authoritative setup/readiness slice lands.
Every entitled player can scan the full enabled catalog and its nonsecret
status; looking, focusing, searching, grouping, or returning never claims a
console. Entering an open core console performs the first authoritative claim,
then reveals write authority only to the winner; a losing concurrent entrant
remains in the same visual system with truthful claimed/read-only recovery.
Press stays a distinct independent, non-counted station.

The unified flow preserves the existing fleet flags and their audited shared-
element craft, not a generic replacement animation. Normal motion retains the
100 ms screen halves around the 200 ms geometry move, source/destination aspect
ratio and object-position continuity, recorded background/foreground layering,
reverse-navigation symmetry, and the intentionally flash-free roster-to-role
crossfade. Interruption, reconnect, rapid Back/Forward, resize, and rotation
settle on one route and one flag without a visible orphan or authority change.
Reduced motion keeps the same identity and destination without animated travel.
At 320×844, 390×844, 1440×900, and 844×390, catalog, flag, claimed status,
session ticket, Role Select, safe areas, focus outlines, and 44 px targets do
not overlap or clip.

Facilitator staffing remains in the existing GM workspace. Render the printed
`MAIN FACILITATOR` and `ASSISTANT FACILITATOR` duties as square ruled lane rows,
not exclusive radio choices. One active instance may visibly cover both;
additional GMs appear as optional collaborators and can share or hand off a
lane without suggesting they are players. Always show effective server state,
revision, pending/conflict/replayed status, and legacy-normalized state in text
as well as color. The automatic one-GM happy path is primary; collaboration
controls stay available but do not imply that a second person is required.

Review synchronized, staged, pending, replayed, stale-race, claimed-seat,
long-name, one-GM dual-lane, and multi-GM handoff states at 320×844, 390×844,
1440×900, and 844×390 in both normal and reduced motion. Confirm logical focus
order, screen-reader names/status, no horizontal clipping, and preserved
navigation, DRADIS, FleetBroadcast, star-map, Press, shuttle, and Turn 0 layout.

### Fleet broadcast scroller

[Ticker Behavior](TICKER_BEHAVIOR.md) is the canonical source-pool and playback
contract. The following details specify its shared visual treatment.

Fleet broadcasts use one persistent instrument in the measured top header,
outside route transitions. Active AEGIS red alerts use hostile red type;
stand-down and idle copy use normal bone-white type because no threat is active.
A ruled black ground keeps messages legible over every vessel's console. The
Admiral command uses the shared framed action button, with a live status
alongside it and inline errors. Every label, control state, status and error in
this alert instrument is authored in uppercase.

Every fleet bulletin begins with its source: `AIRSPACE CONTROL //` for the
server-owned airspace notices from Cycle 0, `AEGIS //` for automatic
stand-down notices, `ICSN ADMIRAL //` for active Admiral warnings, and `SNN //`
for Press dispatches. Keep that prefix first in the moving copy, reduced-motion
readout, and assistive-technology status so the origin stays clear before a
bulletin is read.

Cycle 0 always starts with airspace closed: `AIRSPACE CONTROL // AIRSPACE CLOSED`.
From Cycle 0, the same instrument carries the server-owned airspace status:
`AIRSPACE CONTROL // AIRSPACE CLOSED` or `AIRSPACE CONTROL // AIRSPACE OPEN`.
ATC never includes cycle numbers; cycle information belongs on the pursuit
tracker. The bulletin is independent
of Press Officer publication and follows the authoritative phase when the
shared cycle advances. Do not use standing-by copy or append the old lockdown
paragraph. Cached generated ATC copy is upgraded without changing its identity;
old queued phase bulletins cannot replace the latest airspace state. The retired
Iris lockout remains absent.

All moving ticker copy enters from the right and travels left at one constant,
linear rate. This is the fleetwide press/alert transition convention: when a
message is replaced or dismissed, every group already visible keeps its exact
position and normal speed until its trailing edge leaves the window. Discard
only repetitions that have not entered the window. Queue replacement copy just
beyond the outgoing tail—or at the right edge when the remaining tail is already
inside the window—so it enters at that same rate. Never add a separate entrance,
exit, fade, easing curve or message-specific speed.

Alert copy repeats until replaced. Stand Down plays exactly twice before the
next eligible Press message enters; a fixed server lifetime cannot substitute
for two complete visual passes. Already visible text always finishes locally
at the same constant speed. Playback identity includes the session and alert
revision. Prompt 106c moves current, queued, draining, dismissal, replay-cursor,
and server-deadline truth into one server-owned, revisioned stream with
deterministic session-scoped message/sequence IDs. Concurrent automatic, Admiral,
and Press send/replace/dismiss plus Red Alert activation/stand-down resolve once
through authenticated CAS/idempotency; reconnect, replay, late join, and every
client converge on the same server order and status. Each viewport scrolls its
visible tails locally; no client frame or visual-pass acknowledgement writes
shared lifecycle progress, and the replay cursor describes authoritative stream
delivery rather than a global visual completed-pass count. Local session storage
may optimize presentation but cannot resurrect, duplicate, reorder, or authorize
a bulletin. Projections and audit expose only copy and metadata permitted to
their audience, while direct writes and stale, foreign, malformed, oversized, or
unauthorized commands fail without advancing the stream. A new alert follows any
cancellation copy already visible while unentered cancellation repetitions are
dropped. The shared FleetTicker accepts message copy, tone, spacing and optional
pass target.
Press dispatches use its long-gap mode on the same instrument. Reduced motion
shows the current stationary wrapped copy immediately and does not retain a
dismissed visual message.

The ticker window reserves a full, vertically centred line box for both moving
and stationary copy. Keep that lower breathing room even when the ticker is
compact: SNN’s monospaced lettering must never be clipped at the bottom edge.
Every visible glyph, including the final glyph's painted bounds, stays fully
visible until it is actually outside the viewport. Replacing, dismissing, or
standing down a Red Alert cannot use nested overflow, text clipping, fade,
truncation, early unmount, or remeasurement to erase any visible lettering;
the outgoing group retains its exact position and constant linear speed while
the queued group remains behind its tail.

The shared header stays pinned on wide and landscape screens so scrolling
cannot hide the ticker. Prompts 652b and 652c keep the Press ticker pinned at the top on narrow
viewports from the first paint through scrolling, with the exact block reserved
below the safe-area and header chrome. Prompt 652b's shipped hide/reveal and
temporary alert-expansion behavior is historical; Prompt 652c supersedes it with
one continuously visible ticker and no manual hidden-state restoration or
alert-triggered expansion/refolding. Crossing between narrow and wide
viewports preserves the visible surface and removes no content from visual,
keyboard, or assistive-technology navigation. Resize, rotation, software
keyboard, and safe-area changes remeasure the reserved block so the ticker
never covers content, focus, session ticket, or Role Select. Reduced motion
keeps the stationary wrapped announcement readable. This mobile presentation
consumes the server-owned ticker lifecycle; it never writes animation or
visual-pass progress.

The SNN shuttle's dispatch desk is a real instrument available to the active
Press Officer. SNN Press is an added independent station rather than a printed
roster slot. New and legacy missing-field sessions enable it by default; the
`Independent stations` group presents its shuttle and Press Officer route only
while authoritative `pressEnabled` is true, without changing the printed
setup count. When disabled, discovery, role claim/presence/reconnect, and Press
actions are absent or truthfully denied. When enabled, the desk presents a
fixed `SNN //` prefix, accepts a concise dispatch, and publishes through server
authority with exclusive live role ownership and revision checks. The current
copy remains visible on the desk; other shuttle viewers may see the instrument
but cannot transmit from it.

The SNN identity block renders its authoritative current host, never a blanket
decorative dock. Preserve the historic product-extension default: AEGIS at
8–11 core players, where printed authority removes Dione entirely, and Dione
at 12+ when it is present. At every viewport the host/docking line remains
complete and agrees with the server snapshot; legacy missing-docking sessions
use the same roster-derived fallback without rewriting valid visit history.

Press, stand-down, and the Admiral’s active warning remain uppercase. Every
active Admiral warning starts `ICSN ADMIRAL //`, including edited copy; the
provided warning continues `RED ALERT //` before its Wolf-attack instructions.
The Admiral can edit up to 500 characters, restore the provided default, and
transmit an update through the guarded command while red alert remains active.
Press dispatches follow the warning within each repeating sequence in normal
bone-white type, even while the alert remains active.
DRADIS shows a stationary hostile-red `RED ALERT` readout at its bottom left,
in both compact and expanded views. It clears on authoritative stand-down,
does not intercept pointer input, and leaves the zoom control unobstructed.
The expanded compass moves above the warning while an alert is active.
The shared reduced-motion preference replaces motion
with wrapped, scrollable text and two 30-second reading periods for cancellation.
The measured header height reserves the required page-top space as the ticker
wraps. Review at 320px phone, wide 1440px desktop and short 844×390 landscape
dimensions, including return navigation.

### Turn zero and timed phase instruments

A new table is in **Turn 0** until an active GM advances it. Players may still
use role selection and browse stations, but every control that changes gameplay
is disabled with a concise `TURN 0 // AWAITING IRIS AUTHENTICATION` readout. The GM remains
able to set up the table. The GM Console belongs in the Independent stations
roster beside the Press Officer card, not in the device-connection panel, and it
is not rendered for non-GMs.
The Turn 0 GM control row puts `ADVANCE TO TURN 1` first and `SKIP TO TURN 1`
second, followed by `REPLAY LAST TRANSMISSION // GM ONLY` and `REPLAY LAST
TRANSMISSION // EVERYONE`. The first replay is browser-local to that GM; the
second increments the server-owned transmission revision so every connected
console replays the same current-turn briefing without changing the game turn.
The two Turn 0 commands remain independent: Advance to Turn 1 uses the same
danger-red second-press `ARE YOU SURE? // ADVANCE TO TURN 1` confirmation as
other high-impact commands and plays the normal fullscreen transmission, while
Skip to Turn 1 has its own confirmation and suppresses that transmission.
Advance's in-flight state must not rewrite Skip's `SKIP TO TURN 1` wording.

Before a browser joins a session, the top-right default connection light uses
the established uppercase label `CONNECTED`. Only after joining, while Turn 1
has not yet occurred, the light uses cyan-blue instrumentation and says
`NOT CONNECTED — AWAITING IRIS AUTHENTICATION`. The first Turn 1 snapshot
restores the usual green in-session light, marking CIC as fully uplinked and the
fleet as ready to launch. These labels describe the player-facing game uplink;
they do not grant or withhold command authority by themselves.

The indicator's accessible name/title describes the same live state as its
visible label. Pre-session startup optimism may show `CONNECTED` only while no
explicit offline signal exists; joined Turn 0 offline after the grace window is
announced as offline, never as “Connected to Firebase” beside a visible
`NOT CONNECTED` label. Turn 1 and legacy `currentTurn` snapshots retain the
same live/offline/grace semantics.

A return to the tab on a live, server-fresh session still runs a full resume,
and the header names it instead of hiding it (#666). While that resume is out,
the light shows an amber dot (the same `--cic-amber` token as the pre-session
`CONNECTED` light) with the label `Reconnecting` and the title “Reconnecting to
the current session”. No “Saved view” row is added, and the fleet panel stays
mounted with its commands held. The reading ends at `In session` when the
resume is confirmed, or, if it fails, at `Offline` with the “Saved view” row.
This is a deliberate deviation from the continuity rule below: a resume after
backgrounding is unverified, so the light must not claim the session is live,
but the view it resumes was live, so it must not claim offline either. A
resume that gets no reply within 15 seconds is given up: the reading ends at
`Offline` with the row, unless the session listeners have already brought the
view back live, and the resume is retried at the paced interval, backing off
to 16, 32, then 64 seconds. Each retry of a live view shows the amber
`Reconnecting` reading again until the next member read returns it live, which
measured from a few hundredths of a second to about four seconds.

When a browser restores a cached in-session identity after a refresh, loses
page context, or returns from the background to a view that was not live, its
header light keeps the last known in-session reading while
the real Firebase reconnect begins. This is visual continuity only: it never
persists connection status or enables a command. The offline reading becomes
eligible only when the player had interacted continuously for more than 30
seconds before the connection loss, and it is then withheld for one full
30-second reconnect window. A player who was not continuously active before
the loss stays on the last connected reading; interaction or page re-entry
after the loss never makes the offline reading eligible.

Each live turn transition begins with `TURN N` before any other copy, except the
Turn 0-to-1 initialization, which begins with `IRIS AUTHENTICATION CONFIRMED`
before `TURN 1`. The fleet transmission reuses the full-screen intrusion
envelope with the neutral fleet variant: no hostile glitch treatment, amber structural overlines, bone-white
narrative and survivor count, and hostile red only for the word `TRAITORS`.
Turn 1 carries the complete destruction briefing, then shows
`THERE ARE TRAITORS AMONG US; THAT'S KIND OF SUS.` as one ordinary 2.4-second
slide. The white survivor count drops by one halfway through its display, and the server commits
that same fleet-wide delta in the turn transaction. Before each transmission,
the authoritative starting count rises by 42 when it would otherwise end in 0
or 5; the resulting count is clamped at zero or above. This fleet-level
adjustment never rewrites an individual ship's printed population track. Later
turns use four concise beats: TURN N, AIRSPACE CLOSED, the calculated fleet
survivor count, and OBJECTIVE // SURVIVE. The live airspace countdown keeps
running while this transmission is on screen, including during the survivor
beat; the overlay must never pause or reset the server-owned clock. The
transmission is a live event rather than a replay for
a newly joined browser. The first Turn 1 slide is
the ordinary 2.4-second operational beat `IRIS AUTHENTICATION CONFIRMED`; `TURN 1`
follows before any narrative. Turn 1's three opening briefing beats use four-second
reading holds—rather than the ordinary 2.4-second
operational cadence—and each carries one concise thought. Keep each slide centered,
balanced, and readable at 1440×900, 390×844, and 844×390.

The transmission body is a single shared `.cic-frame` instrument rather than a
separate splash-screen treatment. Its header reports the real transition path
(`TURN 0 → TURN 1`, then the numbered successor) and the current slide of the
finite transmission. A ruled tick divider separates that telemetry from the
message; the lower readout rail keeps the authoritative fleet survivor count
and the active Wolf pursuit status visible while the copy changes. The rail
uses the existing amber-label, bone-white-value pairing, with no new palette or
rounded treatment. One slow cyan scan line makes the frame feel live; the
shared reduced-motion override removes it along with the message entrance.
Each non-final beat eases upward out over a short 320ms handoff before the next
beat eases upward in, using separate asymmetric curves so the transmission
reads like a live instrument handing off a signal rather than a linear carousel.
The final Turn 0 → Turn 1 beat—`N SURVIVORS`—holds for three seconds so the
closing count has room to land. Later transitions use the four-beat sequence
above, with the same survivor-count loss halfway through its survivor beat.
When the final survivor beat completes, the whole fleet transmission
fades to transparent over one full second before it leaves the stage, revealing
the live console without an abrupt cut. This exit applies to Turn 0 → Turn 1
and every later turn transition; reduced motion removes the fade and clears the
transmission immediately.
On narrow screens the header and readout rail stack in place, and on short
landscape screens the message well contracts before the surrounding instrument
is allowed to clip.

The server owns the airspace timestamps and creates a fresh schedule with every
turn advance. Turn 1 has 10 minutes of closed airspace followed by 20
minutes of open airspace. Every later turn has 5 minutes of closed airspace
followed by 15 minutes of open airspace. Every console label says `AIRSPACE
CLOSED` for the first window and `AIRSPACE OPEN` for the second. The
current airspace-window countdown is a blue, non-interactive instrument at
DRADIS’s lower left in both compact and expanded shipboard and fleet views.
At the same transition, Airspace Control updates its normal, long-gap fallback
bulletin without interrupting an eligible Press pool. During the closed window it reads `AIRSPACE CONTROL // AIRSPACE
CLOSED`; during the open window it reads `AIRSPACE CONTROL // AIRSPACE OPEN`. The closed bulletin
yields while Aegis or eligible Press news controls the pool. When that news ends,
ATC supplies the standing bulletin using the current server airspace state.
The ticker remains visible on every joined screen, including Cycle 0 before role
selection. While a server dispatch is arriving, the neutral `AIRSPACE CONTROL //
AWAITING DISPATCH` readout keeps the instrument present without replaying old
news or guessing an open/closed state. It never carries the
countdown or adds a second ticker row, so the ticker keeps its compact measured
height. The DRADIS instrument and Airspace Control bulletin must not say
`AIRSPACE OPEN` until the shared server state has actually lifted the
restriction.

The GM’s first early-advance attempt during either live timer turns the same
control into a danger-red `ARE YOU SURE?` confirmation. The confirmed advance
starts the correct timer pair for the next numbered turn rather than leaving an
expired clock in place. AEGIS’s Admiral console holds Airspace Control behind a
recessed Systems control disclosure: it may grant `Unlock airspace // Press` to
the unaffiliated shuttle during the closed window, while red closed-airspace and
blue open-airspace timer buttons remain visibly disabled to show they are
automatic.

The GM Console also has one square, danger-red emergency timer interlock. It is
for emergencies only: the first and second presses only advance a visible
three-press sequence, while the third press asks the server to hold or resume
the shared clock. The interlock is disabled without a live GM connection or
active phase, and every connected console shows the held readout as
`EMERGENCY TIMER PAUSED // FACILITATOR RESUME REQUIRED` in both its DRADIS instrument
and the long-gap Airspace Control ticker. This is a server-owned hold, not a
client countdown or an ordinary-play pause control.

Airspace closure is a documented **future movement rule**: when shuttle
travel is implemented, it will prevent a shuttle from moving between ships
during the closed window, except for an authorized non-affiliated Press
vessel. Shuttle movement and this enforcement are not implemented yet; do not
present the exception as an active travel control.

Shuttle role capabilities use the same wide gameplay identity pane and
RoleConsoleTemplate as ship role consoles. The dispatch desk sits directly
below the captain role assignment; status and the evidence shredder stay in
the DRADIS instrument rail. Capability placement is owned by the shared shuttle
template, including future craft.

### GM counter burst feedback

Fleet store, census, and unrest counters remain compact CIC readouts when a GM
enters Write mode. A valid tap changes the cyan number immediately; a short
250 ms quiet window then sends the ordered tap run as one transmission. During
that window, retain the existing plus/minus silhouette and expose `aria-busy`
with a “pending transmission” label rather than adding a spinner, toast, or
new panel. The number stays the dominant instrument value, and the paired
counter only becomes inactive while its transmission is actually in flight,
unless it has reached a game threshold and is awaiting the authoritative alert
snapshot.

Unrest and survivor thresholds are game events, not arithmetic totals. As soon
as the local readout reaches one, hold that counter at the threshold and disable
further local taps until the authoritative alert state arrives; never let a
quick reversal visually erase a threshold crossing. This pattern keeps rapid
GM input responsive without making the transport state look like game state.

The shared maintenance column ends with a ruled GM-only command group beneath
End maintenance cycle: Assign damage, Repair all damage, and Roll back maintenance
step. Use the existing cyan `.cic-action-button` treatment and wrapping
`.maintenance-controls` layout, with muted disabled states and inline errors.
An applied damage command appends its drawn card and affected system as a cyan
status line inside this group, keeping earlier cards visible rather than
replacing them; maintenance steps that apply damage
include the same details at that numbered step for every connected crew member.
The line must distinguish a damaged system, an armour card that absorbed damage
and was recycled, and destruction when no card remained. A failed damage trigger,
such as a riot roll that does not beat unrest, states that no damage occurred.
Drawn cards in the ship-systems summary remain immediately legible without a
hover, focus, or reveal gesture, and each row names whether the system was
damaged, armour absorbed and recycled the card, or no card remained before
destruction.
The group is absent for players. Read-only observers retain visible disabled
commands until they select Write.

GM observers choose the viewed role using a labelled native ship-console select.
The identity-panel Read / Write button toggles access and shows its current state;
leaving the ship resets it to Read. Crew viewing another console see an explicit
read-only or incomplete-crew write status and keep View ship consoles navigation.
Page navigation remains usable in read-only mode. Reviewed at 320×844, 1440×900,
and 844×390 with operational and damaged systems, the shared command group,
observer access toggling, and return navigation.

Alert editor, continuous ticker transition, uppercase source-prefixed warning and DRADIS warning reviewed at
1440×900, 320×844 and 844×390, including reduced motion and return navigation.

Damage-card outcomes at the maintenance riot step and the shared GM damage
controls were reviewed at 1440×900, 390×844 and 844×390; the cyan status copy
wraps without clipping or obscuring controls.

The expanded GM DRADIS keeps the live airspace countdown legible at its lower
edge on phones and short landscape screens. Individual contact returns retain
their compact range labels where the game calls for them, but the expanded
view has no separate LONG // MEDIUM // SHORT key; the plot stays open for the
contacts and the countdown.
