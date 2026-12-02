# Lane typofix4: typography recheck of 0.5.90 repairs

Lane `typofix4`, branch `lane/typofix4-20261201`, from the integration tip
`3a14c1108` (0.5.90 metadata). It repairs the findings of the independent
typography recheck of the 0.5.90 candidate: B1, F5 and the F4 remainder. No
version, changelog, `scripts/local-ci-handoff.mjs`, package script, workflow,
tracker, Functions, rules or TSX change. It changes three stylesheets, the
rendered large-text checks and their panels harness. The existing changelog
line already covers enlarged-text fixes.

Rendered checks live in `scripts/console-large-text.browser.test.mjs` (Chromium,
as CI runs it). The panels harness (`scripts/large-text-panels-harness.tsx`)
gains a `battle-sheet` scene. It mounts the Battle Sheet the Admiral reads with
no Executive Officer seated (#628) from prepared views, inside the ship console's
identity panel as `ShipConsole` places it: the notice, Enriched warheads,
Command and Control, and the Wolf range choice in its pending and
target-assignment states. Below it are the Wolf Commander targeting panel and the
facilitator's decision summary. The live route cannot show these panels offline
because they read callables. WebKit-faithful checks use the `sfMonoWidth` face
from typofix3 (SF Mono's 0.618em advance). Before and after evidence was also
captured in real WebKit (Playwright 1.63, cached `webkit-2336`) and Chromium at
320x844, 390x844, 1440x900 and 844x390, with 16px and 32px roots. That run was
outside the repository.

Commits: test `b2664f07f`, test extension `b615b34d1`, fix `63cc15ef2`.

## B1 blocker: Battle Sheet overflow at 320 px with 200% text

Built (`src/index.css`, phone block `@media (max-width: 36rem)`):
- `.aegis-cnc-panel__header > span { white-space: normal; }`: the
  `Cycle 2 // Rev 4` line wraps.
- The F5 conversion lets the buttons grow, so the smallest repair alone was not
  enough: at 32px, an 8-letter button word (WARHEADS, SELECTED) is about 250 px
  at its min-content width, and the panel content is 173 px. The gutters
  therefore stop at their default-text size, as typofix3's F4 repair did:
  - panel margin `min(0.5rem, 8px)` and padding `min(0.75rem, 12px)`;
  - target fieldset padding `min(0.75rem, 12px)`;
  - target label gap `min(0.75rem, 12px)`;
  - action button `padding-inline: min(1rem, 16px)`.
- Action buttons stop at `min(1rem, 9.5vw)` and target names at `min(1rem, 8.25vw)`.
  At those sizes WARHEADS and TRANSPORT fit a 320 px phone in SF Mono. Both caps
  still give the full 32px on a 390 px phone.
- `src/components/WolfRangeActionPanel.css`, `@media (max-width: 520px)`: panel
  padding `min(0.75rem, 12px)` and `.cic-action-button` `padding-inline:
  min(1rem, 16px)`. The new check found a defect that was already there:
  the target-assignment state's Commit target assignments button overflowed a
  320 px phone at 200% text (ASSIGNMENTS, buttons already in rem). The recheck
  had seen only the pending state.

Tests (each observed failing before the fix):
- `at 320x844 with 200% text and Safari's SF Mono width, the AEGIS Battle Sheet
  panels stay inside the ship console and the phone`: failed with every heading,
  revision, paragraph and button ending at 327, past the panel's content edge at
  288.
- `on 320 and 390 px phones with 200% text and Safari's SF Mono width, the AEGIS
  Battle Sheet and its Wolf range choices fit and keep whole words` (test-only
  commit `b615b34d1`): on the base stylesheet it failed with the same overflow
  plus the Wolf range target panel ending at 306. With only the brief's smallest
  repair and the F5 conversion, it failed with the buttons ending at 324, and
  with Fighte / r, Transp / ort and Cruise / r. This extension guards the
  interaction between F5 and B1. It was committed before any CSS.

Real WebKit at 320 and 32px root: nothing in the Battle Sheet passes the identity
panel's content edge (39 elements before), and no word splits. Results are the
same in Chromium.

## F5: Battle Sheet text set in px does not grow

Built: px to rem (14px is 0.875rem, 16px is 1rem, 18px is 1.125rem) for:
- in `src/index.css`: `.aegis-cnc-panel__guidance` and `__status`, the target
  legend and labels, the action and text buttons, and
  `.wolf-commander-panel__actions` buttons (~1461);
- in `WolfRangeActionPanel.css`: status, deadline, notice, hint, message and
  unused text, coverage text, legends, choices and the target select;
- in `GmWolfDecisionSummary.css`: body text and heading.

Test `the AEGIS Battle Sheet, Wolf range choices, Wolf Commander actions and
facilitator decision text doubles with a 200% root font`, following the
scout-taxi "text doubles" test, measured on a 390 px phone. It failed on 51
elements that stayed at 14, 16 or 18 px. It now passes.

## F4 remainder: COMMANDER splits in WebKit

Built (phone block `@media (max-width: 42rem)`): `.gm-wolf-preparation__check`
gap `min(0.6rem, 9.6px)`, and its checkbox `min(1.2rem, 19.2px)` square.

Test `on a 320 px phone with 200% text, Safari's checkbox sizing and SF Mono
width, Wolf modifier labels keep whole words`. WebKit keeps a checkbox at its set
size inside a flex label: 38.4 px at 32px root, with 2 px side margins. Chromium
shrinks it to 13.6 px. The check pins the checkbox at its set size with WebKit's
margins, so the label text gets 73 px, as in WebKit. It failed with only
`Commande / r`, matching real WebKit exactly, and it now passes. Real WebKit at
320 and 32px root: COMMANDER no longer splits, and the label text gets 102 px.

## Default-size rendering

Screenshots of the Battle Sheet harness scene and the GM Wolf preparation at the
16px root are byte-identical before and after in both Chromium and WebKit, at
320x844, 390x844, 1440x900 and 844x390. At 200% text, 1440x900 and 844x390
change only by the rem growth. The phone caps apply only at 36rem, 42rem and
520px or narrower.

## Validation

- `node --test scripts/console-large-text.browser.test.mjs`: 41 pass (37
  existing, 4 new).
- `npm run test:font-consistency`: 65 pass.
- `npm run test:typography:release-gate`: 14 pass.
- `npm run test:typography:browser`: passed (56 PC01 cases, 7 surfaces,
  4 viewports).
- `npm run test:ticker:browser`: passed (smoke matrix and both lifecycle
  proofs), before the merge.
- `npx vitest run --project unit src/repositoryGuidance.test.ts`: 44 pass.
  `npm run coordination:docs`: passed.
- After merging the integration tip `e84b9a299`, this lane reran the large-text
  file, font consistency and release gate with the same results. It also ran
  `npm run lint` (0 errors; 23 hook-dependency warnings already there, in files
  this lane does not touch), `npm run build`, `npm run build --prefix functions`
  and `git diff --check`, which all pass. `node scripts/check-bundle-size.mjs`
  passed on the lane build.

## Assumptions

- B1's smallest repair is necessary but not enough once F5 lets the text grow.
  The panel, fieldset and button gutters therefore stop at their default-text
  size on phones, and action buttons and target names get a vw cap. This follows
  typofix3's precedent, and default-size rendering stays identical. Each vw cap is
  set so the text still doubles on a 390 px phone.
- The Wolf range panel's existing target-assignment overflow is the same B1
  defect, in the same Battle Sheet. The extended check found it, so it is
  repaired here rather than routed.
- For `~1461`, only the `.wolf-commander-panel__actions` button size is
  converted, as the brief names it.

## Unresolved, outside this lane's findings

- The Wolf Commander targeting panel overflows 320 and 390 px phones at 200%
  text. `.wolf-commander-panel__revision` is `nowrap` at 0.8rem, and its
  guidance, field, legend, die labels and select stay in px (14, 16 and 12 px).
  It is the same defect class as B1 and F5, in the Wolf player's panel. The
  harness shows it, and this lane's checks measure only its action buttons.
- GM 320 px at 200% text: Declaration, transcription, Configured, preparation
  and the Declare Wolf attack button words break in both engines. This is
  unchanged by this lane. These breaks are likely hyphenation, and the existing
  hold-notice check passes.
