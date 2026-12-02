# Lane uifix7: #642 and #643

Lane `uifix7`, branch `lane/uifix7-20261201`, from the integration tip
`91075c425`. It builds the two follow-ups found by lane `typofix6`
(`docs/pc10-7-8/typofix6.md`). It changes `src/routes/GmConsole.tsx` (one
stylesheet import), `src/index.css`, `src/components/WolfRangeActionPanel.css`,
`src/changelog.ts` (one line) and `scripts/console-large-text.browser.test.mjs`.
There are no version, package script, workflow, tracker, Functions, rules or
session changes.

Before and after screenshots were taken outside the repository in Chromium and
real WebKit (Playwright 1.63 with the cached `webkit-2336` build) at 320x844,
390x844, 1440x900 and 844x390, with 16px and 32px roots. They cover three pages:
`/gm` and `/election` in the built app with a prepared offline session, and the
`battle-sheet` harness scene. Two runs of the base were byte-identical to each
other, so the comparison is stable.

## #642 The facilitator's election workspace is styled on a fresh /gm load

Commits: test `43d7ad211`, fix `0f94f2529`, changelog `af1468516`.

Cause: `src/routes/presidential-office.css` was imported only by the election
and President routes. Vite loads a lazy route's CSS with its chunk, so `/gm`
showed the election workspace as unstyled browser controls (16px labels, tiny
fixed-size selects and no panel) unless the election screen had been opened
earlier in the same page load.

Test `on a fresh load of /gm, the facilitator's election workspace is styled as the
election screen styles it (#642)`, at 1440x900 in a fresh browser context. It
expects the election screen's own values: a grid panel with a 1px border, an
uppercase eyebrow, 0.68rem (10.88px) legends and labels, and fields at least
44px tall. On the base it failed with `block`, `none`, `16px`, `16px` and short
fields. It passes now.

Built:
- `GmConsole.tsx` imports `./presidential-office.css`. The build still emits one
  shared `presidential-office` CSS file with the same hash and size (4583 bytes),
  now also loaded with the GM console chunk. No CSS is duplicated.
- That change made the #641 check fail again (`Elig / ible`, then `Eligib / le`).
  With the election stylesheet loaded, its own legend size and insets apply on
  `/gm`, and typofix6's zero-specificity legend cap no longer won. In the GM
  phone block the workspace inset is now `clamp(min(1rem, 16px), 3vw, min(1.5rem, 24px))`
  and the fieldset inset `min(0.75rem, 12px)`. Both stop at their default-text
  size and equal the election stylesheet's values at a 16px root. The legend
  keeps 0.68rem and stops at 5vw, as the Wolf preparation legends do (#637).
- A changelog line above the 0.5.90 progress line, because the change is visible
  to every facilitator: "The election controls on the facilitator console now
  look right without opening the election screen first."
  `npm run test:copy-consistency` passed.

Result: on a fresh `/gm` load the workspace matches the election screen at every
size, in both engines. The `/election` screenshots are byte-identical before and
after at every size, root and engine (all 32 full-page and workspace shots), so the election routes are
unchanged. `node scripts/check-bundle-size.mjs` passes on the final build.

## #643 Battle Sheet range target labels cause no sideways scroll in Safari

Commits: test `c2fa1c70f`, fix `e9d18ce14`.

Cause: the overflow comes from the Wolf range hit selects, not their text labels.
At a 32px root the chosen option, "Choose a live contact", is about 415px wide in
SF Mono, and the select is 179px wide. WebKit's default select style leaves
overflow visible. WebKit lays out that text at full width, clips only its
painting, and counts it as overflow of every box around the select. Each label
reported a scroll width of 424px. The select starts at 71px, and 71 + 424 = 495px,
the page width WebKit reported at 320px (499px at 390px). Chromium's select always
clips (computed `overflow: clip`), so Chromium never showed the problem. Injecting
`overflow: hidden`, `contain: paint` or a small font on the select brought WebKit
back to 320px.

It also happens on the real route, not only in the harness. At phone widths and short
heights (`max-width: 42rem` or `max-height: 42rem`), the real ship console sets `overflow: visible` on
`.ship-console` and `.ship-console__identity`, so nothing between the panel and
the page clips it. The harness uses the same component, the same classes and the
same stylesheets. The page's only clip is `body { overflow-x: hidden }`, which
applies in both, and WebKit still reported a 495px scroll width through it. A live
Battle Sheet needs a Firestore Wolf attack view, which the offline route cannot
supply, so the real route was not rendered.

Tests (both fail on the base stylesheet and pass now):
- `on 320 and 390 px phones with 200% text, the Battle Sheet's Wolf range target choices
  leave WebKit no sideways scroll (#643)` runs in Chromium, as CI does. It measures
  where each hit select's chosen text would end if the select did not clip, and
  checks whether a page rule clips the select. On the base it reported "Choose a
  live contact" ending at 509px (320px phone) and 512px (390px phone). This slightly
  overestimates WebKit's 495px and 499px. It also checks the page scroll.
- `in WebKit on 320 and 390 px phones with 200% text, the Battle Sheet page does not
  scroll sideways (#643)` renders the scene in real WebKit and measures the page's
  scroll width. It is skipped when WebKit is not installed. CI installs only
  Chromium, and Playwright 1.63 expects `webkit-2359`. Set
  `CONSOLE_TEXT_WEBKIT_EXECUTABLE` to a WebKit `pw_run.sh` to run it. On the base
  it failed with 175px and 109px of scroll.
- `withHarnessPanel` takes an optional `engine` (a launched browser). Existing
  calls are unchanged.

Built: `.wolf-range-action__target-choice select { overflow: hidden; }`. The
select already shows only what fits, so nothing visible changes.

Result: with a 32px root, the harness page is 320px wide at 320px and 390px wide
at 390px in both engines. Every battle-sheet screenshot is byte-identical before
and after in Chromium (8 of 8) and at a 16px root in WebKit (4 of 4). The only
differences are WebKit at 320 and 390 with a 32px root, where the page no longer
widens.

## Default size and other sizes

- Battle Sheet: identical at default text in both engines at all four sizes.
- `/election`: identical at every size and root in both engines.
- `/gm`: the election workspace changes by design (#642) at every size. Nothing
  else on `/gm` changes. The 320 and 390 full-page shots at a 16px root are
  identical, because the workspace is below the fold.

## Validation

All on the final tree. The integration tip `91075c425` had not moved.
- `node --test scripts/console-large-text.browser.test.mjs`: 47 pass, 1 skipped (the
  real-WebKit #643 case). With `CONSOLE_TEXT_WEBKIT_EXECUTABLE` set, the #641, #642
  and both #643 cases pass (4 of 4).
- `npm run test:typography:release-gate`: 14 pass. `npm run test:font-consistency`: 65 pass.
- `npm run test:typography:browser`: passed (56 PC01 cases, 7 surfaces, 4 viewports).
- Unit tests: GmConsole, WolfRangeActionPanel, PresidentialOffice,
  PresidentialElectionWorkspace and FleetConsoleWorkspace.battleSheet (186 pass), and
  the version, implementation-progress, AppHeader and changelog-display tests (68 pass).
- `npm run test:copy-consistency`: passed.
- `npm run lint`: 0 errors, plus the 23 hook-dependency warnings that were already
  there. `npm run build`, `node scripts/check-bundle-size.mjs` and `git diff --check`
  pass.
- `npm run test:ticker:browser`: passed (smoke matrix and both lifecycle proofs), run on the
  final tree after merging the integration tip (`91075c425`, unchanged).

## Assumptions

- #642 is visible enough to need a player note, because it changes the whole
  election panel for every facilitator.
- The #641 caps had to change in the same fix commit, because loading the election
  stylesheet made the cap that the #641 check relies on lose the cascade.
- The Chromium #643 check is a model of WebKit's behaviour, made from measurements.
  The real-WebKit case is the direct proof, and it runs only where WebKit is
  installed.

## Follow-up candidates

- At 320px with 200% text, the GM election workspace's paragraphs, headings and
  checkbox labels still split words (for example `Facilit / ator`, `select / ed`).
  This also happened on the base. Its column is now about 32px narrower because the
  panel has an inset. The Wolf hit select and the election selects also cut off
  their chosen text at that size (`Choose a live contact`, `Plurality`).
- The election form's "Elect a Vice President" checkbox sits centred on its own
  row, above its label, on `/gm` now that the election stylesheet applies. It was
  not checked whether the facilitator's view of `/election` lays it out the same way.
