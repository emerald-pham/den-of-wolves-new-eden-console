# Lane typofix5: enlarged-text follow-ups #636 and #637

Lane `typofix5`, branch `lane/typofix5-20261201`, from the integration tip
`412e6f849`. It builds two found follow-ups from `typofix4`
(`docs/pc10-7-8/typofix4.md`). It changes `src/index.css`, the large-text
browser checks (`scripts/console-large-text.browser.test.mjs`) and their panels
harness (`scripts/large-text-panels-harness.tsx`). There are no version,
changelog, package script, workflow, tracker, Functions, rules or TSX changes.
The 0.5.90 changelog line already says that dialogs and consoles fit enlarged
text.

The approach follows typofix4. Rendered checks run in Chromium, as CI runs them,
with the `sfMonoWidth` face (SF Mono's 0.618em advance, Safari's widest
monospace). Before and after screenshots and measurements were also taken in
real WebKit (Playwright 1.63, cached `webkit-2336`) and in Chromium, at 320x844,
390x844, 1440x900 and 844x390, with 16px and 32px roots. That capture ran
outside the repository.

## #636 Wolf Commander targeting panel at enlarged text

Commits: test `2ffd6d9d2`, fix `081e52743`.

Built:
- Harness: the `battle-sheet` scene places the targeting panel inside
  `.role-brief-screen > .role-brief`, the way `RoleBrief` places it for the
  replacement Wolf Commander. Before this change the panel sat at the page root,
  so the role brief's gutters were not measured.
- px to rem (`src/index.css`): guidance, empty and status text, the field label,
  14px to 0.875rem; the field select, dice legend and die label, 16px to 1rem;
  the die detail line, 14px to 0.875rem; and `REROLL USED`, 12px to 0.75rem.
  These classes are shared by the cycle and range dial panels, so their text
  grows too.
- Phone block `@media (max-width: 36rem)`:
  - The role brief screen's side padding stops at `min(1rem, 16px)`. The role
    brief's padding becomes `clamp(min(1.1rem, 17.6px), 4vw, min(2.25rem, 36px))`,
    the same at a 16px root.
  - Panel padding `min(1rem, 16px)`, dice fieldset `min(0.75rem, 12px)`, die
    row gap `min(0.5rem, 8px)`, and die label gap `min(0.75rem, 12px)`.
  - The header wraps, the revision line is `white-space: normal`, and the title
    block gets `flex: 1 1 0`, so the title and revision still share a line when
    they fit.
  - Wolf ship names stop at `min(1rem, calc((100vw - 176px) / 5.75))`. A plain
    vw cap could not both fit TRANSPORT on a 320 px phone (25.8px at most) and
    give the full 32px on a 390 px phone (8.21vw or more). This value is the
    column width (the phone less 176px of default-size gutters, gaps and
    checkbox) divided by TRANSPORT's width in SF Mono: 25px at 320 and 32px at
    390.
  - Each cap was removed in turn and the fit check rerun. The legend padding,
    Reroll button and text button caps that typofix4 used were not needed here,
    so they were dropped.

Tests, both observed failing on the base stylesheet:
- `on 320 and 390 px phones with 200% text and Safari's SF Mono width, the Wolf
  Commander targeting panel fits its role brief and keeps whole words (#636)`:
  the panel ended at 552, past the role brief and the phone, and the revision,
  guidance, legend, die labels, three buttons and status all overflowed.
  The first draft scrolled the panel into view, and the sideways scroll hid a
  panel wider than the phone. The check now scrolls only vertically. That was
  fixed in the unpushed test commit, before any CSS, and the check was confirmed
  failing again on the base stylesheet.
- `the Wolf Commander targeting panel text doubles with a 200% root font (#636)`:
  7 elements stayed at 14 or 16px. Measured on a 390 px phone.

Real WebKit at 320 and 390 with a 32px root: before, 13 and 8 elements were past
the panel or brief edge. After, there are none and no word splits. Chromium
gives the same result.

Default size: screenshots of the harness and the targeting panel are
byte-identical in both engines at 390x844, 1440x900 and 844x390. At 320x844 the
default-text panel changes on purpose. Before, the nowrap header forced the
role brief to 16-324.75 px on a 320 px phone, so the page scrolled sideways by
5 px. Now the brief ends at 304 and the page is 320 px wide. In this one case
the title and revision stack.

## #637 Facilitator Wolf attack preparation words at enlarged text

Commits: test `787227c08`, fix `56b26ba57`.

Cause: this is not hyphenation. `hyphens` is `manual`, there are no soft
hyphens, and each break disappears when anywhere-wrapping is turned off. On
phones `.console-workspace` sets `overflow-wrap: anywhere`. The preparation
column is 159 px at 320 even with its gutters already capped, so a word wider
than the column (TRANSCRIPTION. at 21px, PREPARATION in a 135 px legend, PRIVATE
and DECLARE inside 32 px button insets) was split.

Built (phone block `@media (max-width: 42rem)`, beside the existing preparation
caps):
- `.gm-wolf-preparation > .gm-console__hint` stops at `min(0.66rem, 5vw)`, and
  its fieldset legends at `min(0.68rem, 5vw)`. 5vw matches the hold notice cap.
- Its action buttons get `padding-inline: min(1rem, 16px)`.

Test `on a 320 px phone with 200% text and Safari's SF Mono width, the Wolf
attack preparation hints, legends and actions keep whole words (#637)` covers the
preparation's own paragraphs, legends and action buttons. It failed with
`Declaration / ,`, `transcripti / on`, `Configur / ed`, `preparat / ion`,
`priva / te`, `attac / k` and `Decla / re`, the same splits as real WebKit. It
now passes. A break after a written hyphen (`Source- / owned`) is allowed.

Real WebKit at 320 and 32px: the only remaining split is the slash compound
`Engineering/service`. The existing hold-notice check already excludes slash
compounds, because the engine offers no break after the slash.

Default size: the GM console and preparation screenshots are byte-identical in
both engines at all four sizes. At 32px, 1440x900 and 844x390 are also
identical, because the phone block does not apply there.

## Validation

All after merging the integration tip `b12c50e69`:
- `node --test scripts/console-large-text.browser.test.mjs`: 44 pass (41
  existing, 3 new).
- `npm run test:font-consistency`: 65 pass. A first run caught `#636` in a CSS
  comment read as a hex colour. The comment now says "ticket 636", fixed in the
  unpushed fix commit.
- `npm run test:typography:release-gate`: 14 pass.
- `npm run test:typography:browser`: passed (56 PC01 cases, 7 surfaces,
  4 viewports).
- `npm run test:ticker:browser`: passed (smoke matrix and both lifecycle proofs), run after the merge.
- `npm run lint`: 0 errors, plus the 23 hook-dependency warnings that were
  already there. `npm run build`, `npm run build --prefix functions` and
  `git diff --check` all pass.

## Assumptions

- The role brief's gutters are part of the repair for #636. With only the
  panel's own gutters capped, the text column for a ship name is about 70 px at 320,
  narrower than TRANSPORT at the default 16px. The role brief caps equal their
  default-text values, so default rendering is unchanged except for the 320 px
  overflow repair above. The other content in the role brief also gets the wider
  column at enlarged text.
- For #637, the hints stop at 5vw on every phone, so at 390 px they reach 19.5px
  instead of 21.1px. This is the same choice the neighbouring hold notice and
  field caps already make.

## Unresolved

None in these two issues. `Engineering/service` still breaks within the slash
compound at 320 and 390 with 200% text, as it did before; existing checks
accept that.
