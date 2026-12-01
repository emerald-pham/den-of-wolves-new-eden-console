# Lane polish: AEGIS closure line and the Roles screen at 200% text

Lane `polish`, branch `lane/polish-20261201`, built on
`integration/pc10-5-6-20261201` at `2107b2cdf` (after clientfix merged) and
checked against the tip again before reporting. Two items, in this order: a
release blocker in the ship console tests, then an existing Roles screen
overflow.

## Release blocker: the AEGIS console stated a ship's closure twice

- Defect (observed RED, already on the integration tip): three tests in
  `src/routes/ShipConsoleNavigation.test.tsx` (#580, and #587 for the Ring and
  the Nebula) failed with "Found multiple elements". When AEGIS had a closure,
  the Admiral console showed the shared closure line from `ShipConsole`
  (nebula2 #580, nebula3 #587). The `CommissarPurgePanel` on the same console
  repeated the whole line after its own "can no longer consent to a purge //"
  (nebula5 #595).
- Player reading: this is a UI defect. One console should state the closure
  once, and the purge panel should add only what is specific to it. The tests
  were kept as written. None was loosened to `getAllBy`.
- Built:
  - `CommissarPurgePanel` takes `closureStated`. `ShipConsole` sets it when it
    shows its closure line (a closure, and gameplay not frozen).
  - When the panel's target is the hosting ship and the console already states
    the closure, the panel reads only "AEGIS can no longer consent to a purge."
    For a pre-arrival consent it reads "Consent for AEGIS can no longer be
    used."
  - A Commissar targeting a different ship still gets that ship's own reason,
    for example "Dione can no longer receive a purge // Dione reached New Eden
    through the Deep Nebula in Cycle 1". The console line describes only the
    hosting ship.
  - Used on its own, the panel keeps the full reason, so the #595 panel tests
    are unchanged. Buttons stay disabled as before.
- Commits: `b647dc320` (test, RED), `e57140a54` (fix).
- RED observed:
  - Integration tip: the three `ShipConsoleNavigation` cases above.
  - New panel test: with `closureStated`, the status read "Icebreaker can no
    longer receive a purge // Icebreaker reached New Eden through the Ancient
    Jump Ring in Cycle 1 // …" where "Icebreaker can no longer receive a
    purge." was expected.
  - The same test's second half, a different target keeping its own reason,
    guards against hiding the reason too widely. It passed before the change
    and is a control.
- Checks:
  `npx vitest run --project unit src/routes/ShipConsole*.test.tsx src/components/CommissarPurgePanel*.test.tsx src/routes/ShipConsoleNavigation*.test.tsx`:
  3 files, 146 pass. `npm run test:copy-consistency` passes.
- Tests added: one panel test, for the reason above. No existing test was
  changed, skipped or deleted.
- Limits: unit-level only. No rendered browser check of a closed AEGIS
  console; the change is text inside an existing status line.

## Roles screen (/console) scrolled sideways at 320 px with 200% text

- Defect (existing before this batch): at 320x844 with a 32 px root:
  - The station search input had its default 20-character width (32–402 px),
    and the page scrolled 82 px sideways.
  - The "Stations and consoles" title was 316 px of text in a 256 px box.
  - Fleet-card panels and their nation, name, description and action lines ran
    past the card (to 407 px) and were cut off by the card's `overflow: hidden`.
- Built (CSS only, `src/index.css`; the pattern is recorded in
  `docs/AESTHETICS.md`):
  - The filter is a `minmax(0, 1fr)` column, and the search input has
    `min-width: 0`, so it keeps the column's width.
  - Phone media query (`max-width: 42rem`): the roster's inline gutters, the
    card panel's margin and padding, and the console list's inset stop at their
    default-text size (`min(1rem, 16px)`). The title stops at 10vw, as on the
    escape screen.
  - The card panel is an inline-size container. A ship name stops growing where
    a 10-letter word (ICEBREAKER, GORGONEION) fits it: `100cqi / 6.2`.
  - Default text is unchanged. Rendered name sizes at default text are the
    same: 28.8 px at 320, 49.6 px at 1440 and 33.76 px at 844.
- Commits: `122056242` (test, RED), `8f7c4b645` (test extended, RED),
  `70f676edd` (fix).
- RED observed: `node --test --test-name-pattern="Roles screen" scripts/console-large-text.browser.test.mjs`
  against the built app.
  - The first version reported the 82 px scroll and the input at 32–402 px.
  - With only the input fixed, it still scrolled 28 px with no element named.
    A probe found the title's text overflow and the cut-off card text. The
    check was extended to catch both, and run against the unfixed CSS (stashed).
    It then reported the title (316/256 px) and 11 cut-off card spans as well
    as the 82 px scroll.
- Passing: `node --test scripts/console-large-text.browser.test.mjs`: 20/20
  (the 19 existing cases plus the Roles case).
- Rendered inspection used a throwaway Playwright probe against the built app
  (in the session scratchpad `polish-render/`, not committed):
  - Sizes: 320x844, 1440x900 and 844x390, each at a 16 px and a 32 px root,
    with reduced and normal motion.
  - Every combination: no horizontal scroll, and no heading, card text, link
    or button wider than its box or cut off by a clipping parent.
  - Only `.fleet-card__link` has a wider scroll width, from the decorative flag
    the card already crops. This was so before the change, at default text
    too.
  - Text uses the CIC mono stack. The input is 12.8 px at default text and
    25.6 px at 200%. The filter label is 10.4 px and 20.8 px.
  - Screenshots show the desktop layout unchanged at default text.
- Limits:
  - At 320 px with 200% text the placeholder "Search ship or console" shows
    only its start inside the input. The visible label "Filter consoles" names
    the control.
  - The AEGIS nation line (ICN faction blue) has low contrast on the dark
    panel. That colour already existed and is out of scope (follow-up).
  - CSS only, so tab order and the return routes are unchanged: Roles is the
    landing parent, and the GM join link is unchanged.

## Final validation (after merging the integration tip)

| Command | Result |
| --- | --- |
| Focused unit files (ShipConsole*, CommissarPurgePanel*, ShipConsoleNavigation*) | 3 files, 146 pass |
| `node --test scripts/console-large-text.browser.test.mjs` | 20/20 |
| `npm run test:ticker:browser` | Pass: 47 unit cases, 24 smoke cases, normal and reduced lifecycle proofs |
| `npm run test:typography:browser` | Pass: 56 PC01 cases, 7 surfaces, 4 viewports, normal and reduced motion |
| `npm run lint` | 0 errors, the existing 23 warnings |
| `npm run build` | Pass |
| `node scripts/check-bundle-size.mjs` | Pass |
| `npm run test:copy-consistency` | Pass |
| `npm run test:font-consistency` | 63 pass |
| `git diff --check` | Pass |

## Assumptions

1. When the hosting console already states its own ship's closure, the purge
   panel's short line ("… can no longer consent to a purge.") gives the player
   enough context. The console's own closure line, higher on the same page, gives
   the reason.

No Functions, rules, session store, presence or threat-model files changed. No
callable or trigger changed.
