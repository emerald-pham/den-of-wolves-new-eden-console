# Lane typofix: independent typography review repairs (0.5.89)

Repairs the findings of the independent typography review of the 0.5.89
candidate. "200% text" means a 32px root font applied before first layout, in
headless Chromium with reduced motion, as the review measured it. Every repair
is CSS only and caps a rem inset or text size at its default-text value with
`min(<rem>, <px or vw>)`, so default-text rendering is unchanged: default-size
screenshots at 320×844, 390×844, 1440×900 and 844×390 are byte-identical before
and after each repair (debrief, Commissar route, candidate panel, GM workspace).
No version, changelog, release metadata, tracker, Functions, rules, store or
callable change. No package.json script was added.

## F1 Debrief splits words and survivor numbers on phones at 200% text

- Built: the debrief's route and survivor-ledger insets
  (`.endgame-debrief__candidate`/`__survivors` padding, list indent, ledger cell
  padding) and the endgame dialog's own gutters (backdrop padding, dialog
  padding and height allowance, scoped with `:has(.endgame-debrief)`) stop at
  their default-text size. Survivor counts (`dd`) are `white-space: nowrap`.
  At 320×844 with 200% text the route column grows from 87px to 198px.
- Commits: test `7743cd9fb`, fix `46b459be5`.
- Check: `npm run test:proof-endgame-continue`, new case "with 200% text on 320
  and 390 px phones, the debrief keeps whole words and whole survivor numbers".
  Failed first with 60+ split words at 320 (including `dd "40,280"` on two
  lines) and 11 at 390; passes after.
- Limits: the consumer check uses the compiled EndgameDialog with an inert
  store; other FocusDialogs keep their rem gutters (see follow-ups).

## F2 Commissar target-ship variant scrolls sideways at 320 with 200% text

- Built: `.commissar-purge__target` has a `minmax(0, 1fr)` track and its select
  `min-width: 0; width: 100%`, as the review asked. That alone did not stop the
  scroll: a probe showed the 29px came from the ship identity panel's
  specification list, where Icebreaker's tonnage `1,200,000` (173px) overflowed
  its 112px column. The specification list now takes one column when the
  identity panel (an inline-size container) is narrower than 14rem, which never
  happens at default text. The select text then cut ICEBREAKER (257px needed,
  226px shown), so on phones its text stops at 6vw and its inline padding at its
  default size, as the maintenance selects do.
- Commits: tests `d12e89237`, `500b68da3`; fixes `aa65ba4d6`, `fcc595239`.
- Check: `scripts/console-large-text.browser.test.mjs` cases "the Commissar
  target-ship choice keeps the page from scrolling sideways" (failed: page
  scrolls 30px) and "the Commissar target select shows each ship choice in full"
  (failed: cuts Icebreaker). Both pass. The select-choice helper gained an
  optional `selects` scope (default unchanged).

## F4 Candidate preparation panel splits words at 320 with 200% text

- Built: `.candidate-reveal-panel` padding, `.candidate-preparation` padding and
  fieldset padding stop at their default-text size. Insets alone leave ~207px,
  less than `automatically.` needs at 32px, so the panel text stops at 7.5vw and
  its heading at 9.5vw (24px and 30.4px at 320px; larger than default text).
- Commits: test `30f1a6f57` (with harness `scripts/large-text-panels-harness.tsx`),
  harness title sizing `ca3503735`, fix `7126e454c`.
- Check: console-large-text case "the candidate preparation panel keeps whole
  words": failed with 27 split words (as the review reported), passes after.
- Limits: the panel reads callables, so it is mounted for real through a Vite
  dev server with the candidate service replaced by a fixed workspace inside a
  ship identity panel; it is not the full ship route.

## L1 Debrief reading window is tight at 844×390 with 200% text

- Built: Continue's block padding and its upper and lower cover bands stop at
  their default-text size (plus F1's gutters). The dialog scroll area above
  Continue's band grows from about 145px to about 230px of the 390px screen; Continue stays
  sticky and on screen.
- Commits: test `6f25327ac`, fix `e3f170520`.
- Check: endgame consumer case "at 844x390 with 200% text, Continue stays in
  view and leaves half the screen for reading": failed at 189px (after F1),
  passes after. The threshold is half the screen height.

## L2 GM heading "Secret roll // facilitator only" splits at 320 with 200% text

- Built: `.away-mission-lifecycle` padding and the result block's start border
  and padding stop at their default-text size.
- Commits: test `30f1a6f57`, fix `114f0f671`.
- Check: console-large-text case "the facilitator secret roll heading keeps
  whole words": failed with `facilitato / r`, passes after.

## R1 Debrief route step numbers clipped with 200% text (lane typofix2)

- Finding (typography recheck at `dc953fb68`): with a 32px root the capped
  route list inset from F1 left the outside step numbers (`1.`–`7.`) cut by the
  nested `.endgame-debrief` scroller at 320×844, 390×844 and 1440×900, and
  hanging over the route section's border at 844×390.
- Built: `.endgame-debrief__group ol` places its numbers inside each step. Each
  step hangs its number by the marker's width (`3ch`, snapped up to a layout
  unit) capped at 25.6px, so default text keeps the number exactly where the
  outside marker painted it, enlarged text keeps the whole number inside the
  route border, and wrapped lines keep the full F1 column.
- Commits: test `cf44b313d`, test measurement refinement `71d4cecf6` (locates
  each number from the step's first painted character, so it holds for inside
  or outside markers and any indent), fix `266990f60`.
- Check: `npm run test:proof-endgame-continue`, new case "with 200% text, each
  numbered route step shows its whole number inside the debrief and the route
  border" at 320×844, 390×844, 1440×900 and 844×390: failed before the fix
  (every step's number started 14.5px outside the route border and was cut
  13.5px by the debrief scroller), passes after. The F1 whole-words and L1
  reading-window cases still pass.
- Default text: before/after screenshots at 320×844 and 1440×900 (debrief open
  and scrolled to the route) are byte-identical, with real fonts inlined.
  Before/after 200% screenshots at 320×844, 390×844, 1440×900 and 844×390 show
  every step number whole and inside the border.
- Limit: Chromium exposes no box for a list marker, so the test measures the
  marker string in the marker's computed font; the proof harness keeps font
  files inert, so it measures the fallback monospace. Screenshots used the real
  fonts. A path of ten or more steps would shift its first-line text by one
  character width at default text; current paths have at most seven steps.

## Validation

Final run after merging the integration tip: see the lane report. Commands:
`npm run lint`, `npm run build`, `node scripts/check-bundle-size.mjs`,
`node --test scripts/console-large-text.browser.test.mjs` (24 cases),
`npm run test:proof-endgame-continue` (4 cases), `npm run test:typography:browser`,
`npm run test:font-consistency`, `npm run test:typography:release-gate`,
`npm run test:ticker:browser`, the unit tests for the touched components and
styles, `git diff --check`. Rendered inspection at 320×844, 390×844, 1440×900
and 844×390, default and 200% text, reduced motion: no sideways scroll; Continue
visible; whole words in the repaired surfaces.

## Assumptions

- Capping text size (7.5vw, 9.5vw, 6vw) on phones is the documented pattern in
  docs/AESTHETICS.md for words that cannot otherwise fit; it still renders
  larger than default text at 320px.
- Endgame dialog gutter caps are scoped to the endgame dialog to keep this
  repair bounded.
