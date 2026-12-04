import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync('src/index.css', 'utf8');
it('reserves the measured header row above compact DRADIS', () => {
  expect(css).toContain('--console-plot-top: calc(max(0.75rem, env(safe-area-inset-top)) + var(--app-header-height, 4.25rem) + 0.75rem)');
  expect(css).not.toMatch(/\.ship-plot\[data-aboard='true'\]\[data-expanded='false'\]\s*\{\s*top: max/);
});

it('keeps narrow-phone DRADIS on the measured top used to clear the console', () => {
  const narrowPhone = css.slice(
    css.indexOf('@media (max-width: 32rem)'),
    css.indexOf("[data-motion='reduce']"),
  );

  expect(narrowPhone).toMatch(
    /\.ship-plot\[data-aboard='true'\]\[data-expanded='false'\]\s*\{[^}]*top: var\(--console-plot-top\)/s,
  );
  expect(narrowPhone).not.toMatch(
    /\.ship-plot\[data-aboard='true'\]\[data-expanded='false'\]\s*\{[^}]*top: calc\([^}]*5\.25rem/s,
  );
});

it('does not reserve a standalone combat-range key in expanded DRADIS', () => {
  expect(css).not.toContain('dradis-range-bands');
  expect(css).not.toContain('range-bands');
});

it('keeps the wide ticker chrome visible without freezing ship names', () => {
  const header = css.match(/\.app-header\s*\{([^}]*)\}/)?.[1] ?? '';

  expect(header).toContain('position: fixed');
  expect(css).toMatch(/@media \(max-width: 48rem\)\s*\{\s*\.app-header\s*\{\s*position: absolute/s);
  expect(css).not.toMatch(/\.ship-console \.ship-console__name\s*\{[^}]*position: sticky/s);
});

it('wraps long vessel names in the shared base instead of widening phone consoles', () => {
  const name = css.match(/^\.ship-console__name\s*\{([^}]*)\}/m)?.[1] ?? '';
  expect(name).toContain('overflow-wrap: anywhere');
});

it('reserves measured session chrome for role routes in short viewports', () => {
  expect(css).toMatch(
    /@media\s*\(max-width:\s*42rem\),\s*\(max-height:\s*42rem\)[\s\S]*?\.role-select,\s*\.session-mode,\s*\.fleet-roster\s*\{[^}]*padding-top:\s*max\(\s*clamp\(6rem,\s*14vh,\s*9rem\),\s*calc\(max\(0\.75rem,\s*env\(safe-area-inset-top\)\)\s*\+\s*var\(--app-header-height,\s*4\.25rem\)\s*\+\s*1rem\)\s*\)/s,
  );
});

it('keeps the ship-role DRADIS reservation after shared short-viewport padding', () => {
  const sharedReservation = css.indexOf('@media (max-width: 42rem), (max-height: 42rem)');
  const shipReservation = css.indexOf('.session-mode.ship-role-select', sharedReservation);

  expect(sharedReservation).toBeGreaterThanOrEqual(0);
  expect(shipReservation).toBeGreaterThan(sharedReservation);
  expect(css.slice(shipReservation, shipReservation + 260)).toMatch(
    /\.session-mode\.ship-role-select\s*\{[^}]*align-content:\s*start;[^}]*padding-top:\s*calc\(\s*var\(--console-plot-top\)\s*\+\s*1rem\s*\+\s*var\(--ship-plot-widget-size\)\s*\+\s*1rem\s*\)/s,
  );
});

it('keeps the facilitator replacement panel inside a phone at doubled text (#620)', () => {
  // A long player record option (an unreadable escape record names itself) or a
  // fixed 12rem select at 200% text widened the panel past a 390px phone.
  const board = css.match(/^\.gm-casting-board--replacement\s*\{([^}]*)\}/m)?.[1] ?? '';
  const select = css.match(/^\.gm-casting-board__assign select\s*\{([^}]*)\}/m)?.[1] ?? '';
  expect(board).toContain('grid-template-columns: minmax(0, 1fr)');
  expect(select).toContain('min-width: min(12rem, 100%)');
  expect(select).toContain('max-width: 100%');
});

it('wraps the replaced escape record, which has no spaces, inside the replacement panel (#620 review 8)', () => {
  // The record is raw JSON; at doubled text it ran past the panel on desktop and short landscape.
  const repair = css.match(/^\.gm-escape-repair p\s*\{([^}]*)\}/m)?.[1] ?? '';
  expect(repair).toContain('overflow-wrap: anywhere');
});
