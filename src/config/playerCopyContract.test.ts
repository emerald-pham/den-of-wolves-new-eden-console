import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanPlayerCopyContract } from '../../scripts/player-copy-contract.mjs';

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('player-facing copy contract', () => {
  it('keeps production, accessible, update, error, install, and changelog copy on the approved vocabulary', () => {
    expect(scanPlayerCopyContract()).toEqual([]);
  });

  it('rejects visible text, accessible names, and changelog literals while ignoring internal wire names', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'player-copy-contract-'));
    temporaryRoots.push(root);
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.mkdirSync(path.join(root, 'public'), { recursive: true });
    fs.mkdirSync(path.join(root, 'config'), { recursive: true });
    fs.copyFileSync('config/player-copy-contract.json', path.join(root, 'config/player-copy-contract.json'));
    fs.writeFileSync(path.join(root, 'index.html'), '<title>Iris Control</title>');
    fs.writeFileSync(path.join(root, 'public/manifest.webmanifest'), '{"name":"Turn Console"}');
    fs.writeFileSync(path.join(root, 'src/Example.tsx'), `
      const currentTurn = 1;
      const wireKey = 'advance-turn';
      export const Example = () => <>
        <p>Turn 4</p>
        <p>turn</p>
        <button aria-label="Turn Press on">Press</button>
        <button aria-label="turn">Proceed</button>
      </>;
      export const CHANGELOG = ['Iris authentication used firebase.'];
    `);

    expect(scanPlayerCopyContract({ root }).map(({ ruleId }) => ruleId)).toEqual([
      'retired-iris-brand',
      'numbered-clock-turn',
      'numbered-clock-turn',
      'numbered-clock-turn',
      'numbered-clock-turn',
      'numbered-clock-turn',
      'connection-vendor',
      'retired-iris-brand',
    ]);
  });
  it('rejects a player-read "GM" unless a reviewed facilitator-only entry names it, and reads only the current changelog entry (#681)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'player-copy-contract-'));
    temporaryRoots.push(root);
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.mkdirSync(path.join(root, 'public'), { recursive: true });
    fs.mkdirSync(path.join(root, 'config'), { recursive: true });
    const contract = JSON.parse(fs.readFileSync('config/player-copy-contract.json', 'utf8'));
    contract.facilitatorWording = {
      ...contract.facilitatorWording,
      facilitatorOnlyFiles: [{ file: 'src/FacilitatorScreen.tsx', reason: 'Rendered only for the facilitator.' }],
      facilitatorOnlyStrings: [{ file: 'src/Mixed.tsx', reason: 'Rendered only for the facilitator.',
        strings: ['GM damage controls'] }],
    };
    fs.writeFileSync(path.join(root, 'config/player-copy-contract.json'), JSON.stringify(contract));
    fs.writeFileSync(path.join(root, 'index.html'), '<title>New Eden Console</title>');
    fs.writeFileSync(path.join(root, 'public/manifest.webmanifest'), '{"name":"New Eden Console"}');
    fs.writeFileSync(path.join(root, 'src/Player.tsx'), `
      const roleId = 'gm';
      const refusal = 'Only the GM\\'s console can do that.';
      export const Player = () => <>
        <p>Awaiting GM start</p>
        <button aria-label="Ask the GM">Ask</button>
        <p>GM damage controls</p>
        <p>Player screens say "facilitator" rather than "GM".</p>
      </>;
    `);
    fs.writeFileSync(path.join(root, 'src/Mixed.tsx'), `
      export const Mixed = () => <>
        <section aria-label="GM damage controls">GM damage controls</section>
        <p>Emergency timer paused // GM resume required</p>
      </>;
    `);
    fs.writeFileSync(path.join(root, 'src/FacilitatorScreen.tsx'), 'export const Screen = () => <h1>GM Console</h1>;');
    fs.writeFileSync(path.join(root, 'src/changelog.ts'), `
      const APP_VERSION = '0.6.0';
      export const CHANGELOG = [
        { version: APP_VERSION, changes: ['The GM can now pause the clock.'] },
        { version: '0.5.98', changes: ['GMs can now kick a browser.'] },
      ];
    `);

    expect(scanPlayerCopyContract({ root }).map(({ file, ruleId, text }) => `${file} ${ruleId} ${text}`).sort()).toEqual([
      'src/Mixed.tsx player-read-gm Emergency timer paused // GM resume required',
      'src/Player.tsx player-read-gm Ask the GM',
      'src/Player.tsx player-read-gm Awaiting GM start',
      'src/Player.tsx player-read-gm GM damage controls',
      "src/Player.tsx player-read-gm Only the GM's console can do that.",
      'src/changelog.ts player-read-gm The GM can now pause the clock.',
    ]);
  });
});
