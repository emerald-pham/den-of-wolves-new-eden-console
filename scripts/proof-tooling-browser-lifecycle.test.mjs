import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { optionalProofEngine, withProofBrowserCleanup } from './proof-tooling-browser-lifecycle.mjs';

function ownedServerProcess(calls) {
  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => {
    calls.push('browserServer.process.kill');
    setTimeout(() => {
      child.signalCode = 'SIGTERM';
      child.emit('exit', null, 'SIGTERM');
    }, 1);
    return true;
  };
  return child;
}

test('all closes are attempted after rejection, a stalled server is killed, and the primary error survives', async () => {
  const calls = [];
  const primaryError = new Error('browser assertion failed');
  const child = ownedServerProcess(calls);
  let caught;

  try {
    await withProofBrowserCleanup(async resources => {
      resources.context = { close: async () => { calls.push('context.close'); throw new Error('context close failed'); } };
      resources.browser = { close: async () => { calls.push('browser.close'); } };
      resources.browserServer = {
        close: async () => { calls.push('browserServer.close'); throw new Error('server close failed'); },
        process: () => child,
      };
      throw primaryError;
    }, { timeoutMs: 25, stopBuild: () => calls.push('stopBuild') });
  } catch (error) {
    caught = error;
  }

  assert.strictEqual(caught, primaryError);
  assert.deepEqual(caught.cleanupErrors.map(entry => entry.operation), ['context.close', 'browserServer.close']);
  assert.deepEqual(calls, [
    'context.close', 'browser.close', 'browserServer.close', 'browserServer.process.kill', 'stopBuild',
  ]);
});

test('a never-settling close is bounded so remaining handles and build cleanup still run', async () => {
  const calls = [];
  const operation = withProofBrowserCleanup(async resources => {
    resources.context = { close: () => { calls.push('context.close'); return new Promise(() => {}); } };
    resources.browser = { close: async () => { calls.push('browser.close'); } };
    resources.browserServer = { close: async () => { calls.push('browserServer.close'); } };
    return 'smoke result';
  }, { timeoutMs: 25, stopBuild: () => calls.push('stopBuild') });
  const outcome = await Promise.race([
    operation.then(value => ({ status: 'resolved', value }), error => ({ status: 'rejected', error })),
    new Promise(resolve => setTimeout(() => resolve({ status: 'outer-timeout' }), 500)),
  ]);

  assert.notEqual(outcome.status, 'outer-timeout', 'each cleanup operation must have a finite bound');
  assert.equal(outcome.status, 'rejected');
  assert.ok(outcome.error instanceof AggregateError);
  assert.deepEqual(outcome.error.cleanupErrors.map(entry => entry.operation), ['context.close']);
  assert.deepEqual(calls, ['context.close', 'browser.close', 'browserServer.close', 'stopBuild']);
});

// An optional engine (WebKit in the Chromium-only CI) for the browser harnesses.
function fakeTest() {
  const record = { skips: [], diagnostics: [] };
  return { record, t: { skip: reason => record.skips.push(reason), diagnostic: message => record.diagnostics.push(message) } };
}

const WEBKIT = {
  label: 'WebKit', requireVariable: 'CONSOLE_TEXT_REQUIRE_WEBKIT', executableVariable: 'CONSOLE_TEXT_WEBKIT_EXECUTABLE',
};

test('a missing optional engine skips its tests loudly and the summary counts the skips', async () => {
  const reports = [];
  const engine = optionalProofEngine({ ...WEBKIT, env: {}, report: line => reports.push(line),
    launch: async () => { throw new Error('Executable doesn\'t exist at /nowhere/pw_run.sh'); } });
  const ran = [];
  for (const name of ['first', 'second']) {
    const { t, record } = fakeTest();
    await engine.withBrowser(t, async () => { ran.push(name); });
    assert.equal(record.skips.length, 1, `${name} is skipped`);
    assert.match(record.skips[0], /WebKit did not launch/);
  }
  assert.deepEqual(ran, []);
  engine.report();
  assert.equal(reports.length, 1);
  assert.match(reports[0], /^WebKit: 0 ran, 2 skipped/);
  assert.match(reports[0], /Executable doesn't exist/);
  assert.match(reports[0], /CONSOLE_TEXT_WEBKIT_EXECUTABLE/);
  assert.match(reports[0], /CONSOLE_TEXT_REQUIRE_WEBKIT=1/);
});

test('with the require flag set, a missing optional engine fails its tests instead of skipping them', async () => {
  const engine = optionalProofEngine({ ...WEBKIT, env: { CONSOLE_TEXT_REQUIRE_WEBKIT: '1' }, report: () => {},
    launch: async () => { throw new Error('Executable doesn\'t exist'); } });
  const { t, record } = fakeTest();
  await assert.rejects(engine.withBrowser(t, async () => {}), /CONSOLE_TEXT_REQUIRE_WEBKIT=1.*WebKit did not launch/s);
  assert.deepEqual(record.skips, []);
  assert.match(engine.summary(), /^WebKit: 0 ran, 0 skipped, 1 failed/);
});

test('each test gets a freshly launched engine that is closed afterwards, even when the test fails', async () => {
  const browsers = [];
  const engine = optionalProofEngine({ ...WEBKIT, env: {}, report: () => {}, launch: async () => {
    const browser = { id: browsers.length + 1, closed: false, close: async () => { browser.closed = true; } };
    browsers.push(browser);
    return browser;
  } });
  const seen = [];
  await engine.withBrowser(fakeTest().t, async browser => { seen.push(browser.id); assert.equal(browser.closed, false); });
  await assert.rejects(engine.withBrowser(fakeTest().t, async browser => {
    seen.push(browser.id);
    throw new Error('layout assertion failed');
  }), /layout assertion failed/);
  assert.deepEqual(seen, [1, 2]);
  assert.deepEqual(browsers.map(browser => browser.closed), [true, true]);
  assert.match(engine.summary(), /^WebKit: 2 ran, 0 skipped$/);
});

test('a test that also checks another engine keeps running when the optional one is missing, and the skip is counted', async () => {
  const engine = optionalProofEngine({ ...WEBKIT, env: {}, report: () => {},
    launch: async () => { throw new Error('no WebKit'); } });
  const { t, record } = fakeTest();
  let ran = false;
  await engine.withBrowser(t, async () => { ran = true; }, { partial: true });
  assert.equal(ran, false);
  assert.deepEqual(record.skips, [], 'the Chromium half of the test still counts');
  assert.match(record.diagnostics.join('\n'), /WebKit did not launch/);
  assert.match(engine.summary(), /^WebKit: 0 ran, 1 skipped/);
});
