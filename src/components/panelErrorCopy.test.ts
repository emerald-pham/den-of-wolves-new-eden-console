import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// #468/#487: a panel shows a failed command through the command-error
// normaliser (`commandFailureMessage` or `normalizeCommandError`), so server
// text never becomes player copy by accident. Rendering `cause.message`
// straight from a caught error is the idiom that leaked it. This is a cheap
// source scan of panels and routes, not a type-level proof; client-authored
// guard copy that never reached the server keeps its own explicit helpers.

const RAW_ERROR_MESSAGE = /\b(\w+)\s+instanceof\s+Error\s*\?\s*\1\s*\.\s*message\b/;

/**
 * Panels for services the parallel #485/#486 leftovers work is moving onto the
 * command module. Remove each one as it lands; the check fails while a listed
 * panel no longer renders raw error text, so this list can only shrink.
 */
const MIGRATING_IN_485_486 = [
  join('src', 'components', 'AirspaceControl.tsx'),
  join('src', 'components', 'TurnStartAnnouncement.tsx'),
];

function panelSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return panelSources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

it('no panel or route renders a caught error message that skipped the normaliser', () => {
  const raw = [join('src', 'components'), join('src', 'routes')]
    .flatMap(panelSources)
    .filter((path) => RAW_ERROR_MESSAGE.test(readFileSync(path, 'utf8')))
    .sort();

  expect(raw).toEqual([...MIGRATING_IN_485_486].sort());
});
