# Lane typofix6: #636 residue and #641 at enlarged text

Lane `typofix6`, branch `lane/typofix6-20261201`, from the integration tip
`e5df9332d`. It repairs two findings from the final independent typography
recheck of the 0.5.90 candidate (evidence `typography-0.5.90c`, outside the
repository). It continues `typofix5` (`docs/pc10-7-8/typofix5.md`) and uses the
same harness. It changes `src/index.css` and
`scripts/console-large-text.browser.test.mjs` only. There are no version,
changelog, package script, workflow, tracker, Functions, rules, TSX or harness
changes.

Rendered checks run in Chromium, as CI runs them, with the `sfMonoWidth` face
(SF Mono's 0.618em advance). Before and after screenshots were taken outside the
repository in Chromium and real WebKit (Playwright 1.63, cached `webkit-2336`) at
320x844, 390x844, 1440x900 and 844x390, with 16px and 32px roots. They covered
two pages: the GM console (built app, prepared offline GM session, `/gm`) and the
`battle-sheet` harness scene, which holds the Battle Sheet, the Wolf Commander
targeting panel and the facilitator decision summary.

## #636 residue: Reroll selected dice in the Wolf Commander targeting panel

Commits: test `c7ff44758`, fix `92b5a1653`.

Why the typofix5 check missed it: the harness already showed the reroll state, so
missing coverage was not the cause. At 320 px with 200% text, REROLL SELECTED DICE
needs 248 px in Chromium at SF Mono width (SELECTED plus 32 px of side padding on
each side). That widened the role brief to 16–337 px. The check measured
each content edge from the box around it. The panel's edge and the brief's edge
moved out with the button, and the brief's edge was clamped to the phone width.
As a result every element still looked inside its parent.

Test change (test-only commit, existing assertions kept): each content edge is
now measured inward from the role brief screen. The check also requires the role
brief to stay inside the screen. On the base stylesheet it failed at 320 px: the
brief ended at 337 (the screen's content edge is at 304), the panel at 318 and
the Reroll button at 301 (the panel's content edge is at 268). It passed at 390.

Built (phone block `@media (max-width: 36rem)`):
- `.wolf-commander-panel__actions .cic-action-button { padding-inline: min(1rem, 16px); font-size: min(1rem, 9.5vw); }`.
  This is the reviewer's repair and matches the Battle Sheet buttons.
- `.wolf-commander-panel__actions .cic-text-button { padding-inline: min(0.65rem, 10.4px); }`.
  This was also needed: with only the first rule the panel was still 3 px too wide,
  because REFRESH TARGETING needed 219.5 px with its 20.8 px insets, and the column is 216.8 px.
  typofix5 dropped this cap because its check could not see the overflow.

Result at 320x844 with 200% text: the role brief is 16–304 in Chromium and WebKit
(before: 16–333 in Chromium without SF Mono width, 16–337 in WebKit). The Reroll
button is 52–268 in WebKit. Chromium's page no longer scrolls sideways.

## #641 Facilitator election, Wolf Cult and New Eden headings at enlarged text

Commits: test `a16dcf297`, fix `4bf07b446`.

Cause: the same as #637. On phones the console sets `overflow-wrap: anywhere`, and
these columns are narrower than their longest word:
- The Wolf Cult section title (INTELLIGENCE, 12 letters at 28 px) is in a 187 px
  column.
- The New Eden preparation heading (PREPARATION at 30.4 px) is in a 195 px column.
- The Eligible voters legend has 107 px inside the fieldset's default padding.
  It uses the browser's default legend style at 1rem, because the election
  screen's stylesheet (`src/routes/presidential-office.css`) is not loaded on
  `/gm`. See the follow-up below.

Test `on a 320 px phone with 200% text and Safari's SF Mono width, the
facilitator's Eligible voters legend, Wolf Cult section title and New Eden
preparation heading keep whole words (#641)`. It failed on the base stylesheet
with `Eligi / ble`, `voter / s`, `intelligen / ce` and `preparati / on`, and it
now passes. It also asserts that all three headings are shown.

Built:
- A phone rule after `.gm-console .gm-console__section-title`, which has to come
  later in the file to win: section titles stop at `min(0.875rem, 7vw)`.
- In the GM phone block beside #637: `.gm-console .candidate-preparation h2` stops
  at `min(1.5em, 8vw)`, and `:where(.gm-console .presidential-election-workspace) legend`
  at `min(1rem, 6vw)`. With zero specificity, the election screen's own legend
  size (0.68rem) still wins whenever its stylesheet is loaded.

Result at 320x844 with 200% text in Chromium and WebKit: no splits remain in these
headings. The other GM section titles also keep whole words now (Presidential
election, Universal Arbour // facilitator call, Facilitator rule call). At
390x844 the base also split `preparati / on`; that split is gone too.

## Default size and other sizes

At a 16px root the screenshots of both pages are byte-identical before and after
at all four sizes, in Chromium and WebKit (16 of 16 pairs). With a 32px root,
1440x900 and 844x390 are also identical, because the phone blocks do not apply.
The only differences are at 320 and 390 with a 32px root, where the repairs apply.

## Validation

All on the final tree (the integration tip `e5df9332d` had not moved):
- `node --test scripts/console-large-text.browser.test.mjs`: 45 pass (44 existing, 1 new).
- `npm run test:typography:release-gate`: 14 pass.
- `npm run test:font-consistency`: 65 pass.
- `npm run test:typography:browser`: passed (56 PC01 cases, 7 surfaces, 4 viewports).
- `npm run test:ticker:browser`: passed (smoke matrix and both lifecycle proofs), run on the final tree.
- `npm run lint`: 0 errors, plus the 23 hook-dependency warnings that were already there.
  `npm run build` and `git diff --check` pass.

## Assumptions

- On every phone the caps make these headings a little smaller at 200% text: at
  390 px the section titles are 27.3 px instead of 28, the New Eden heading 31.2 px
  instead of 37 and the legend 23.4 px instead of 32. #637 made the same
  trade-off.
- The class-level section-title cap also repairs sibling GM section titles that
  the issue did not name. One rule is the smallest repair, and it leaves default
  size unchanged.

## Follow-up candidates

- On `/gm` the election workspace has no styles unless the election screen was
  opened earlier, because `presidential-office.css` is imported only by the
  election and president routes. Its look depends on navigation history.
- In WebKit only, the harness page scrolls sideways to 495–499 px at 320 and
  390 px with 200% text. The cause is the Battle Sheet's Wolf range target-choice
  labels, which report a scroll width of 424 px in a 179 px box. Nothing visible
  is clipped. This is unchanged from the base.
