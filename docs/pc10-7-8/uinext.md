# Lane uinext: dialogs, the Roles screen and the AEGIS console at 200% text

Lane `uinext`, branch `lane/uinext-20261201`, built on
`integration/pc10-7-8-20261201` (0.5.89 candidate `90294d47d`) and merged with
its tip before reporting. Three tickets, in the order given: #617, #612, #614.

"200% text" means a 32px root font applied before first layout, in headless
Chromium with reduced motion, as the independent typography review measured
it. Every layout repair caps a rem inset or text size at its default-text value
with `min(<rem>, <px or vw>)`, or adds a container query that default text
never meets. No version, changelog, release metadata, tracker, Functions,
rules, store, callable or threat-model change. No package.json script was
added.

Rendered evidence (screenshots, logs) stays in the session scratchpad,
`scratchpad/uinext/`, outside the repository. Platform: macOS, Playwright
headless Chromium 153.

## #617 Every dialog and ship route keeps whole words at 200% text on phones

### Built

- One rendered check opens every dialog family at 320x844 and 390x844 with a
  32px root: the session waiver, motion safety gate, session settings, unrest
  and population alerts and the stale-seat intervention (built app, prepared
  offline session; the GM ones with a GM instance and a claimed seat), and the
  shared focus dialog (the role brief's facilitator call, mounted through the
  panels harness). It reports text outside the dialog or the viewport, text
  cut by a clipping box, the dialog or any scroller in it scrolling sideways,
  text wider than its own box, the page scrolling sideways, and words split
  anywhere but a hyphen.
- CSS (`src/index.css`, `src/components/EndgameDialog.css`):
  - Gutters and insets stop at their default-text size: focus dialog backdrop
    and padding (the endgame dialog's scoped copies of these rules now come
    from the shared rule), settings backdrop and dialog, unrest and population
    alert backdrop and panel, motion gate backdrop, dialog and choices,
    waiver backdrop and dialog, seat-intervention backdrop.
  - Titles stop growing where their longest word fits: focus dialog title at
    7.5vw, alert title at 12vw, settings title at 6vw, the GM Roles page title
    at 10vw. The settings GM-access copy stops at 5vw so the contact address
    (one word) fits its panel. All are larger than default text at 320px.
  - The settings readouts and changelog header wrap; waiver regulations stack
    index, copy and check in one column below 12rem (a container query; at
    default text the regulations are always wider).
  - The GM Roles page behind the seat intervention keeps its inline gutters
    and its seat action (`min(11rem, 176px)`), so that screen no longer scrolls
    117px sideways at 320.
- Icebreaker ship route: a rendered check at 390x844 with a 32px root (no
  sideways scroll, no clipped control or readout, no split title).

### Commits

- Tests: `83ee0cd43` (dialog check), `589eae3a9` (Icebreaker route),
  `2424110f7` and `05844950a` (dialog check strengthened after rendered review
  of the first repair, before the fix commit).
- Fix: `cd6e4c09e`.

### Checks

- RED (`83ee0cd43` on the base build): six dialog families reached past their
  frame or the viewport at 320 (settings 485px wide, alerts 480-522px, motion
  choices to 341px, waiver header past its frame), the seat-intervention screen
  scrolled 117px (320) and 47px (390), and the focus dialog split
  `Facilita / tor`, `distribut / ion`, `interpretat / ion`. After a first
  repair, rendered review found what the check missed: the settings
  "0 connected to CIC" readout (a div) running out of the dialog, and the
  waiver's regulation copy squeezed into a 76px column with the dialog
  scrolling 93px sideways. The two strengthening commits made the check fail on
  those before the fix commit.
- GREEN: `node --test --test-name-pattern="every dialog" scripts/console-large-text.browser.test.mjs`.
- Icebreaker route: passes on the current build. It also passes with the
  specification list's one-column rule removed, so at 390 that rule is not
  needed; the same check at 320 reports the rule's 30px scroll, so the check
  can fail.
- Default text: screenshots at 320x844, 390x844, 1440x900 and 844x390 of every
  dialog above plus the GM Roles page are byte-identical before and after
  (32 of 32; settings and waiver recaptured after their last repair). At 200%
  every dialog screenshot changed except the Roles page itself; the seat
  intervention at 844x390 with 200% text did not open in the screenshot script
  and is not compared.
- `npm run test:proof-endgame-continue`: 5 pass (the endgame dialog now uses the
  shared gutter rule).

### Screenshots (scratchpad `uinext/`)

- Before/after, default and 200%, every dialog: `before-617/` and `after-617/`
  (`<dialog>-<w>x<h>-root16|32.png`).
- Check evidence: `red-617/dialog-*-root32.png` (before),
  `green-617/dialog-*-root32.png` (after).

### Limits and unresolved acceptance

- Candidate panel on its real route: not met; gap recorded. The candidate
  preparation panel reads the candidate callable and renders only for a live,
  server-fresh session (`connection === 'live'`, `freshness === 'server'`). A
  prepared offline session cannot reach it, so its check stays in the panels
  harness (the real panel inside a real ship identity panel). A real-route
  check needs an emulator-backed proof run.
- Dialogs not opened by the check: the GM convoy and Press availability
  confirmations use the settings dialog classes (covered through Settings) but
  need a live GM console to open; the GM DRADIS expanded plot and the
  observer write confirmation need live GM authority. Their CSS was not changed.
- The focus dialog is checked through the harness with representative
  facilitator-call copy, not through the role brief route (rule calls arrive
  from Firestore).
- The Icebreaker route at 320 with 200% text still truncates the
  "4 consoles" readout (150px in 147px) and splits `Maintenan / ce`. Out of
  this ticket's acceptance (390); listed as a follow-up.

## #612 The Roles screen's nation line has readable contrast and its search hint fits at 200% text

### Built

- The AEGIS fleet card's nation line ("ICN // BATTLESHIP / CARRIER") uses
  `--ship-accent-text: color-mix(in srgb, var(--cic-faction-icn) 50%, var(--cic-ink))`
  (shared tokens only). Other factions keep their accent: they already pass.
- On phones the station search's inline padding stops at its default-text
  size and its text at 5.5vw (17.6px at 320, above the 12.8px default), so
  "Search ship or console" reads in full at 320 with 200% text.

### Commits

- Tests: `b61a9b206`; check repair `c91a17036` (a color-mix() computes to
  `color(srgb …)` fractions, which the first version read as 0-255 channels;
  rgb() values are read as before).
- Fix: `bf7a383ac`.

### Checks

- Contrast: the check samples the screenshot pixels of the panel inset beside
  each nation line (flag art and panel tint included) and holds 4.5:1, the
  typography gate's metadata contrast. RED: ICN at 2.39:1 against its panel.
  GREEN after the fix.
- Search hint: RED at 320x844 with a 32px root, 361px needed in 234px. GREEN.
- `node --test scripts/console-large-text.browser.test.mjs` (Roles cases) pass,
  including the existing Roles overflow case.
- Default text: the search change is a cap that equals the default value
  (identical); the AEGIS nation line colour changes at every size by design.

### Screenshots (scratchpad `uinext/`)

- Nation lines, 1440x900 default: `red-612/roles-nation-lines-1440x900-root16.png`
  (before) and `green-612/roles-nation-lines-1440x900-root16.png` (after).
- Search, 320x844 at 200%: `red-612/roles-search-320x844-root32.png` and
  `green-612/roles-search-320x844-root32.png`.

### Limits

- Only the Roles screen's fleet cards. The AEGIS ship console uses the same
  ICN blue for text (its nation line, the jump drive eyebrow and stepper
  glyphs) with the same low contrast; listed as a follow-up.

## #614 The AEGIS jump drive fits 200% text on desktop, and Apple platforms get a deliberate monospace

### Jump drive and workspace

- Built: `.console-workspace` is a named inline-size container. On a wide
  screen with enlarged text, when the header's two minimum columns (12rem and
  20rem plus gap and inset) no longer fit (`600px <= width < 35rem`, which
  default text never meets) the header takes one column and its four readouts
  sit two by two. Below 40rem the maintenance cycle and its systems stack, so
  the jump drive gets the full workspace width (at default text the two
  columns only appear on workspaces wider than 40rem).
- Commits: test `dceab53b6`, fix `34744a12c`.
- RED: at 1440x900 with a 32px root the workspace hid 201px (Fuel and Damage
  readouts) and the 255px jump drive cut its title, steppers, blind jump, lock,
  power rail and launch controls (review finding F3). GREEN after.
- Default text: console-workspace element screenshots of the AEGIS admiral and
  Shepherd scientist routes at 320x844, 390x844, 844x390 and 1440x900 are
  byte-identical before and after; at 200% only 1440x900 changed.
- Screenshots: `before-614-jump-drive/` and `after-614-jump-drive/`,
  `before-614-console-workspace__header/` and `after-614-console-workspace__header/`
  (1440x900 at 200%); `red-614/admiral-ship-1440x900-root32.png`;
  `before-614/` and `after-614/` (workspace, both text sizes, 4 viewports).

### Monospace on Apple platforms (typography contract change)

For the independent typography review, exactly what changed:

1. Token: `--cic-mono` in `src/styles/cic.css` changed from
   `"SFMono-Regular", Consolas, "Liberation Mono", monospace` to
   `ui-monospace, Menlo, "SFMono-Regular", Consolas, "Liberation Mono", monospace`.
   `src/casting/siteGate.css` restores the same stack. Nothing else changed
   family, size, weight, tracking or line height.
2. Stylesheet contract (`npm run test:font-consistency`, `src/styles/aesthetic.test.ts`):
   new case "names a deliberate Apple monospace before the faces other
   platforms render" pins the exact family list and the site gate's parity.
3. Rendered gate (`scripts/test-typography-browser.mjs`): `CIC_MONO_STACK` and
   `PC01_MONO_STACK` constants. The Voyage check pins `CIC_MONO_STACK`. The PC01
   reference is extracted as before, then its single `--cic-mono` definition
   (asserted to equal `PC01_MONO_STACK`) is swapped for `CIC_MONO_STACK`, so
   strict family, size, weight, tracking, wrapping and geometry equality still
   hold on every platform. On Linux, where CI runs the gate, both stacks paint
   Liberation Mono, so the swap changes no rendered pixel there.
4. Release-gate contract (`npm run test:typography:release-gate`): asserts both
   constants, so a later stack change needs its own contract update and review.
5. `docs/AESTHETICS.md` (Type) records the stack, why, and what pins it.

- Commits: tests `356bbf29d`, `2b525a76c`; fix `c6377de73`.
- RED: font-consistency failed on the old stack. The first gate contract
  (`356bbf29d`, accepting a family difference) failed 176 family checks with
  the old token. With the new token on macOS it then failed 4 checks: PC01 in
  Courier against the candidate in Menlo rewrapped one DRADIS ship description
  at 320px (Menlo's advance is 0.602em, Courier's 0.6em). `2b525a76c` replaced
  that acceptance with the token swap above; the gate passes with the new token
  (56 PC01 cases, 7 surfaces, 4 viewports, both motion modes). The refined
  contract was not separately run against the old token.
- Painted fonts (CDP `CSS.getPlatformFontsForNode`, landing page h1 at
  1440x900): Courier before, Menlo after. Screenshots:
  `font-before-landing-1440.png`, `font-after-landing-1440.png`.
- Limits: Chromium on macOS ignores `ui-monospace` and paints Menlo; Safari
  should paint SF Mono for `ui-monospace`, but WebKit is not installed here, so
  the Safari and iOS path was not rendered. Every macOS rendered check in this
  lane after `c6377de73` (console large text, endgame proof, typography gate)
  ran in Menlo.

## Validation after merging the integration tip

Run on the merged tree (integration tip `388f45459`), macOS:

| Command | Result |
| --- | --- |
| `npm run build` | Pass |
| `npm run build --prefix functions` | Pass (no Functions change in this lane) |
| `node scripts/check-bundle-size.mjs` | Pass |
| `node --test scripts/console-large-text.browser.test.mjs` | 29/29 |
| `npm run test:proof-endgame-continue` | 5/5 |
| `npm run test:typography:browser` | Pass: 56 PC01 cases, 7 surfaces, 8 Voyage renders, 4 viewports, both motion modes |
| `npm run test:font-consistency` | 64/64 |
| `npm run test:typography:release-gate` | 14/14 |
| `npm run lint` | 0 errors, the existing 23 warnings |
| `npm run test:copy-consistency` | Pass |
| `git diff --check` | Pass |
| `npm run test:ticker:browser` | Not proven: failed twice with a Playwright screenshot timeout (2 smoke cases passed, then a timeout inside the failure handler hid the case's own error). The unchanged integration tip, run the same way straight after, failed the same way with 0 smoke cases passed. The machine load average was about 135. Needs a rerun on a quieter machine or CI. |

## Tests added or changed, and why

- Added to `scripts/console-large-text.browser.test.mjs`: the every-dialog
  check (#617), the Icebreaker 390 route check (#617), the nation-line
  contrast and search-hint checks (#612), the AEGIS 1440x900 check (#614).
  `withConsolePage` gained an optional `withoutChoices` (default unchanged) so
  the waiver and motion gates can show.
- `scripts/large-text-panels-harness.tsx`: a `focus-dialog` scene.
- `src/styles/aesthetic.test.ts`: one new case (mono stack).
- `scripts/test-typography-browser.mjs`: the reviewed mono contract above
  (pinned token, PC01 token swap).
- `scripts/test-typography-release-gate.mjs`: pins both stacks.
- No existing test was skipped, weakened or deleted.

## Assumptions

1. "Every dialog" means every dialog surface a player or facilitator can open;
   dialogs that need live server authority are covered through their shared
   classes where they share them and are listed above where they do not.
2. 4.5:1 is the contrast the guide requires for the nation line: the guide
   names no number, and 4.5:1 is the metadata contrast the typography gate
   already enforces.
3. Capping text with vw on phones at enlarged text is the documented pattern
   (docs/AESTHETICS.md, typofix); every capped size stays above default text
   at 320px.
