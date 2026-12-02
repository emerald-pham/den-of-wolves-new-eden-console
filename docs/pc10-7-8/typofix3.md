# Lane typofix3: typography review 0.5.90 repairs

Lane `typofix3`, branch `lane/typofix3-20261201`, from the integration tip
`2301659ae` (0.5.90 metadata). It repairs the findings of the independent
typography review of the 0.5.90 candidate. No version, changelog,
`scripts/local-ci-handoff.mjs`, package script, workflow, tracker, Functions or
rules change. It only changes player-facing stylesheet rules, the rendered
large-text checks, one unit stylesheet check and `docs/AESTHETICS.md`.

Every rendered check below lives in `scripts/console-large-text.browser.test.mjs`
(Chromium, as CI runs it). Safari and iOS paint `ui-monospace` as SF Mono, which
advances 0.618em (measured in WebKit 2336 on macOS); Chromium paints Menlo
(macOS) or DejaVu Sans Mono (Linux) at 0.602em. CI installs only Chromium, so
the new checks swap the monospace stack for a local monospace face scaled with
`size-adjust` to 0.618em (`sfMonoWidth` option, `sfMonoWidthFace`) and assert
the page really paints that advance before measuring. Real WebKit was used for
before and after evidence outside the repository (reviewer method: Playwright
1.63, cached `webkit-2336`, 32px root for 200% text).

## F1 HIGH: Safari and iOS word splits from SF Mono's width

Built:
- `.ship-console__name` fits `100cqi / (0.64 * longest word)` (was 0.62), and
  `.fleet-card__name` fits `100cqi / 6.5` (was 6.2): SF Mono's 0.618em plus the
  letter spacing, rounded up.
- `.console-workspace__nav` wraps, and its tabs keep `overflow-wrap: normal`, so a
  tab never shrinks below its longest word and moves to another row instead.
- On phones (`@media (max-width: 42rem)`): `.aegis-system dd` and
  `.maintenance-controls label` stop at `min(0.875rem, 7.5vw)`, where a 12-letter
  word (CONSTRUCTION) fits a 320 px phone in SF Mono.
- The recorded vw caps for 0.6em faces were rechecked under SF Mono width by the
  existing 320 px and 390 px checks plus the new ones; only the ones above needed
  a change.

Commits: test `915c26473`, fix `2547cd035` (titles, fleet-card names); test
`7185782db`, unit-check repair `7956c49fc`, fix `531c1824c` (tabs, conditions,
labels); test `17543a33f`, fix `307cf62ee` (every ship-system value).

Tests (each observed failing first):
- `with Safari's SF Mono width, ship titles keep whole words ...`: failed with
  AEGI / S at 320 and 390 (200%), Icebreake / r at 320, 375, 390 (default) and
  320, 390, 1440 (200%), matching the reviewer's WebKit results exactly.
- `... each fleet-card ship name stays inside its panel ...`: failed with
  Icebreaker at 52-257 in content 52-252 (320) and 52-316 in 52-309 (390).
- `... console tabs, system values and maintenance labels keep whole words`:
  failed with NAVIGATIO / N and DIRECTIVE / S at 320 default, and OPERATIONAL,
  HYDROPONICS, RECLAMATION, CONSTRUCTION, MAINTENANCE and the tabs at 200%.
- `src/styles/aesthetic.test.ts` (test-only commit `7956c49fc`): the
  semantic system-colour test isolated `.aegis-system` rules but also read rules
  inside the phone blocks, which jsdom applies at any width, so a phone-only cap
  read as the default size. Its default-size assertions now read the stylesheet
  without `@media (max-width: 42rem)` blocks, and a new check holds any phone
  font size for a system value to `min(0.875rem, <vw>)`. Reason: its own comment
  says it isolates the rules from responsive CSS; the new check keeps the phone
  rule covered rather than dropping it.

Chromium at default text: pixel-identical for AEGIS, GM and both ship routes at
844x390 and 1440x900, and for AEGIS and GM on all phones. Changed only where a
factor change is unavoidable: ship titles whose longest word is 8 or more
letters shrink about 3% on phones (ICEBREAKER at 320 px goes from 41.1 px to
39.9 px), which moves the page below them by 1 to 2 px. At 200% text in
Chromium, titles and fleet-card names bound by the container term shrink the
same 3% to 5%.

## F2 MEDIUM: ICN-blue text on the Roles AEGIS card

Built: `.fleet-card__console-status` (and `.role-card__status`) and
`.fleet-card__action::after` use `var(--ship-accent-text, var(--ship-accent))`.
Commits: test `52719db21`, fix `0f7364b79`.
Test `the Roles screen AEGIS card's ICN-blue console status and action arrow have
readable contrast` failed at 2.36:1 to 2.39:1 at 1440x900 and 320x844 and passes
at 4.5:1 or more. Chromium default text changes only those two glyph runs.

## F3 MEDIUM-LOW: jump drive readout overlap at 1440x900, 200% text

Built: `.jump-drive__readout { min-width: min-content }` and
`.jump-drive__value { overflow-wrap: normal }`: the readout is never narrower than
its coordinates, so the digit bank moves to the next row when both no longer fit.
Commits: test `439701762`, fix `bb618010e`.
Test `at 1440x900 with 200% text, the AEGIS jump drive coordinate readout stays
clear of the digit steppers` failed (0000 at 194-526 in readout 194-453,
overlapping the stepper at 474-580) with both faces and passes. Chromium default
text is pixel-identical.

## F4 LOW: facilitator Wolf attack preparation on phones at 200% text

Built, in the phone block: `.gm-console__grid` gap and padding, and
`.gm-console__module` padding stop at `min(1rem, 16px)`;
`.gm-wolf-preparation` at `min(0.8rem, 12.8px)`; its fieldsets at
`min(0.7rem, 11.2px)`; `.gm-event-alert--critical` padding at its default size
with text at `min(0.72rem, 5vw)`; Wolf card and modifier labels at
`min(0.66rem, 4.5vw)`. The hold notice grows from 83 px to 159 px wide at 320.
Commits: test `bf2de109f`, fix `e75c9c287`; extension test `17543a33f`,
fix `307cf62ee`.
Test `on 320 and 390 px phones with 200% text, the Wolf attack hold notice, Wolf
card labels and modifier choices keep whole words` failed (one letter per line
at 320) and passes. Proof limit: the hold notice comes from the live facilitator
feed, which the offline prepared session cannot reach, so the check inserts the
markup `GmConsole.tsx` renders (class names, label, three paragraphs with the
boarding hold's server copy) after the Declare Wolf attack actions, as the
reviewer did. Chromium default text on the GM console is pixel-identical.

## Validation

- `node --test scripts/console-large-text.browser.test.mjs`: 37 pass (31 existing, 6 new).
- `npm run test:font-consistency`: 65 pass. `npm run test:typography:release-gate`: 14 pass.
- `npm run test:typography:browser`: passed (56 PC01 cases, 7 surfaces, 4 viewports).
- `npm run coordination:docs` and `src/repositoryGuidance.test.ts`: pass.
- `npm run test:ticker:browser`: passed (smoke matrix and both lifecycle proofs).
- `npm run lint`: 0 errors (23 existing hook-dependency warnings in files this
  lane does not touch). `npm run build`, `npm run build --prefix functions`,
  `node scripts/check-bundle-size.mjs` and `git diff --check`: pass, after merging
  the integration tip `f11b7f658` (Functions-only changes).
- Real WebKit on the merged build (AEGIS, Icebreaker, Roles and GM at 320, 375,
  390, 1440 and 844 wide, default and 200% text): no ship title, fleet-card name,
  tab, system value, maintenance label or Wolf card label splits; no fleet-card
  overrun; no readout overlap; the hold notice is 159 px wide at 320 (was 83);
  HELD BY YOU and the arrow paint the ICN text shade. One Wolf modifier word
  still splits in WebKit only (below).

## Assumptions

- SF Mono's 0.618em is the widest advance in the stack worth designing for;
  Consolas (0.55em) and Liberation Mono (0.6em) are narrower.
- A slash compound (ENGINEERING/SERVICE, 19 letters) is not held to one word.

## Unresolved (WebKit only, 200% text)

- GM 320 px: COMMANDER in the Wolf Commander // boarding lead modifier checkbox
  splits in real WebKit, though the Chromium SF Mono width check passes. WebKit
  sizes the checkbox wider, so the label text gets about 77 px. A likely fix is
  capping the checkbox size and gap on phones at their default-text size; it
  needs its own failing WebKit-faithful check first.

Outside this lane's findings:

- AEGIS 390 px: UNLOCK in Unlock airspace // Press splits.
- GM 390 px: AUTHORITY in the facilitator identity readout splits.
- GM 375 px: APPLY button and PURSUIT heading split; GM 320 px: AUTOMATIC
  PROCEDURE RECEIPTS heading splits.
- GM 320 px: the fixed airspace status panel covers part of the Wolf
  preparation while scrolling (both engines, unchanged by this lane).
