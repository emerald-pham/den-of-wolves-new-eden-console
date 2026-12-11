import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanPlayerCopyContract } from '../../scripts/player-copy-contract.mjs';

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

// The real-tree scan parses every production file in src/ and functions/src/ (730 files, 10.4 MB, most of
// the time in the TypeScript parser). Measured 2026-12-11 (0.6.3, #681): about 0.65 s cold alone on a
// developer machine and about 3.1 s each with 11 scans at once on 11 cores; before functions/src joined
// it, 0.46 s and 2.05 s. CI's saturated unit run passed the smaller scan inside 5 s and timed out at 5 s
// on the larger one, so CI runs it at 1.6 to 2.5 times the contended local time (about 5 to 8 s). The
// limit is this test's own: about six times the local contended time and 2.5 times the CI estimate's top.
const REAL_TREE_SCAN_TIMEOUT_MS = 20_000;

describe('player-facing copy contract', () => {
  it('keeps production, accessible, update, error, install, and changelog copy on the approved vocabulary', () => {
    expect(scanPlayerCopyContract()).toEqual([]);
  }, REAL_TREE_SCAN_TIMEOUT_MS);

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

  // 0.6.3 (#681 item 9, 660-681 review N2): the guard reads the Functions text players read verbatim,
  // the notices, ticker lines and summaries the server stores in documents players can read. A thrown
  // refusal never reaches a player verbatim (the client shows fixed lines), and how far the guard
  // reaches over refusal lines is the owner's call, so refusals and logs stay outside it.
  it('reads the Functions text a server stores for players, but not its thrown refusals or logs (#681)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'player-copy-contract-'));
    temporaryRoots.push(root);
    for (const dir of ['src', 'public', 'config', 'functions/src/testing']) fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.copyFileSync('config/player-copy-contract.json', path.join(root, 'config/player-copy-contract.json'));
    fs.writeFileSync(path.join(root, 'index.html'), '<title>New Eden Console</title>');
    fs.writeFileSync(path.join(root, 'public/manifest.webmanifest'), '{"name":"New Eden Console"}');
    fs.writeFileSync(path.join(root, 'functions/src/Notice.ts'), `
      import { HttpsError } from 'firebase-functions/v2/https';
      export const TICKER = { airspace: 'Turn 3 airspace closed.' };
      export function notice(name: string) {
        console.warn('GM turn audit for ' + name);
        logger.info(\`GM turn \${name}\`);
        if (!name) throw new HttpsError('failed-precondition', 'GM only.');
        if (name === 'x') throw commandError('failed-precondition', 'Wait for the GM turn.', 'conflict');
        if (name === 'y') precondition('Only the GM may advance the turn.');
        return { summary: \`The GM ruled on \${name}.\`, text: 'Firebase link restored.' };
      }
    `);
    fs.writeFileSync(path.join(root, 'functions/src/Notice.test.ts'), "export const row = 'GM turn';");
    fs.writeFileSync(path.join(root, 'functions/src/testing/fixture.ts'), "export const row = 'GM turn';");

    expect(scanPlayerCopyContract({ root }).map(({ file, ruleId, text }) => `${file} ${ruleId} ${text}`).sort()).toEqual([
      'functions/src/Notice.ts connection-vendor Firebase link restored.',
      'functions/src/Notice.ts numbered-clock-turn Turn 3 airspace closed.',
      'functions/src/Notice.ts player-read-gm The GM ruled on',
    ]);
  });

  it('reads Functions source in the real contract, with its testing fixtures and admission metadata out of reach (#681)', () => {
    const contract = JSON.parse(fs.readFileSync('config/player-copy-contract.json', 'utf8'));
    expect(contract.sourceRoots).toContain('functions/src');
    expect(contract.developerOnlyFiles).toContain('functions/src/actionAdmission.ts');
    expect(contract.developerOnlyDirectories).toContain('functions/src/testing');
  });
});
