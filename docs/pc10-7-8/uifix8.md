# Lane uifix8: #650

Lane `uifix8`, branch `lane/uifix8-20261201`, from the integration tip
`95cd60ad3`. It builds the follow-up found by lane `uifix7`
(`docs/pc10-7-8/uifix7.md`). It changes `src/index.css` and
`scripts/console-large-text.browser.test.mjs` only. There are no version,
changelog, package script, workflow, tracker, Functions, rules or session
changes. The uifix7 changelog line covers the election panel, so there is no
new player note.

## #650 The facilitator's election workspace fits phones at enlarged text, with its checkbox beside its label

Commits: test `9e991e17c`, fix `6cf74623d`.

Cause:
- Since #642, `/gm` loads `presidential-office.css`. On a 320px phone the
  workspace's column is about 155px, inside five nested 16px gutters. At 200%
  text its title (35px), paragraphs (32px) and labels (22px) are too large for
  words such as PRESIDENTIAL, FACILITATOR and INSTRUCTIONS, and the console
  wraps anywhere.
- A closed native select shows one line. Current Office Remains needs about
  231px at default text and 449px at 200% text. The select is 153px wide on a
  320px phone and 216px on a 390px phone, so it was cut even at default text.
  Plurality and Prohibited were cut at 200% text.
- `.gm-crisis input { width: 100% }` also matched the election's checkboxes.
  The Elect a Vice President checkbox filled the row, drawn in the middle, with
  its label text on the next line, at every size.

Tests (all three failed on the base and pass now):
- `on 320 and 390 px phones with 200% text and Safari's SF Mono width, the
  facilitator's election workspace keeps whole words and shows each chosen
  choice in full (#650)`, in Chromium as CI runs it. On the base it reported 17
  word splits (for example `Preside / ntial`, `Facilit / ator`,
  `Campaignin / g`, `instructio / ns`), 8 cut selects and the checkbox at both
  widths.
- `the facilitator's Elect a Vice President checkbox sits beside its label on
  phones, desktops and short landscape screens (#650)`, at 320x844, 390x844,
  1440x900 and 844x390 with default text, and 320x844 with a 32px root. On the
  base the checkbox was 153px, 216px, 849px and 588px wide, with its label below.
- `in WebKit on 320 and 390 px phones with 200% text, the facilitator's election
  workspace keeps whole words, shows each chosen choice in full and keeps its
  checkbox beside its label (#650)` renders `/gm` in real WebKit. It is skipped
  when WebKit is not installed (CI installs Chromium only). Set
  `CONSOLE_TEXT_WEBKIT_EXECUTABLE` to a WebKit `pw_run.sh` to run it. On the base
  it failed the same way.
- The select check copies the select with only its chosen option and lets the
  engine lay it out. The choice reads in full when it fits on one line, or when
  the select wraps it: each word fits, the copy grows past one line, and the
  select is as tall as the copy. `withConsolePage` takes an optional `engine`;
  existing calls are unchanged.

Built (all scoped to `.gm-console` or `.gm-crisis` plus
`.presidential-election-workspace`, so `/election` is untouched):
- Every size: `.gm-crisis .presidential-election-workspace input[type='checkbox'] { width: auto; }`.
- In the GM phone block (`max-width: 42rem`), next to the #641 rules: the title
  and paragraphs stop at 6vw, labels at 5.5vw, and select and textarea text at
  5vw, where the longest word fits in SF Mono. Each cap is above its
  default-text size on a 320px phone, so default text keeps its size. Select and
  textarea insets stop at their default-text size.
- On phones the election selects use `appearance: none`, draw a cyan arrow with
  two gradients, grow to their content and wrap their chosen text at spaces.
  This is the only way to show Current Office Remains in that column without
  shrinking it below default text. Desktop and short landscape keep native
  selects.

## Default size and other sizes

Before and after screenshots were taken outside the repository in Chromium and
real WebKit (Playwright 1.63 with the cached `webkit-2336` build) at 320x844,
390x844, 1440x900 and 844x390, with 16px and 32px roots, of `/gm` and
`/election` in the built app with a prepared offline session. Each shot was a
full viewport and the election workspace. Two runs of the base were
byte-identical, so the comparison is stable.

- `/election`: all 32 shots are byte-identical before and after.
- `/gm` election workspace: changes at every size, by design. On desktop and
  short landscape only the checkbox row changes: it sits beside its label and
  the panel is 16px shorter. On phones the selects also show the drawn arrow,
  and Tie rule shows Current Office Remains in full over more than one line.
- `/gm` full page: the 320 and 390 viewport shots are identical in both engines
  (the workspace is below the fold). At 1440x900 the workspace is in view and
  changes as above. At 844x390 with a 16px root, Chromium differs in 23 pixels of
  the background globe, because the page is 16px shorter; WebKit is identical.

## Validation

On the final tree, after merging the integration tip `17b75bb88` (it changed
only an emulator script and two documents, so no rendered input moved):
- `node --test scripts/console-large-text.browser.test.mjs`: 49 pass, 2 skipped
  (the real-WebKit #643 and #650 cases). With `CONSOLE_TEXT_WEBKIT_EXECUTABLE`
  set (cached `webkit-2336`), 51 of 51 pass, including #641, #642 and both #643
  cases.
- `npm run test:typography:release-gate`: 14 pass. `npm run test:font-consistency`:
  65 pass. `npm run test:typography:browser`: passed (56 PC01 cases, 7 surfaces,
  4 viewports).
- `npx vitest run --project unit src/repositoryGuidance.test.ts`: 44 pass.
- `npm run lint`: 0 errors, plus the 23 hook-dependency warnings that were already
  there. `npm run build`, `node scripts/check-bundle-size.mjs` and `git diff --check`
  pass.
- `npm run test:ticker:browser`: passed (smoke matrix and both lifecycle proofs), on the final merged tree.

## Assumptions

- Showing every word of a long choice matters more than keeping the native
  select look on phones. The alternative, shrinking select text to about 8px on
  a 320px phone, would be smaller than default text.
- The check covers the election's setup form, which is what a facilitator sees
  before a procedure is fixed. The later states (tally, tie decision, ballot)
  share the paragraph, label and select rules, but were not rendered, because
  the prepared offline session has no election projection.

## Follow-up candidates

- The election's later states on `/gm` (procedure summary, candidates, tie
  decisions) were not checked at 200% text on phones. Their `h4`/`h5` headings
  (0.8rem uppercase) have no phone cap. Not blocking.
