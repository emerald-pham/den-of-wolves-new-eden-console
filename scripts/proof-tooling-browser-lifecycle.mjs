const DEFAULT_CLEANUP_TIMEOUT_MS = 2_000;

function timeoutError(operation, timeoutMs) {
  const error = new Error(`${operation} exceeded cleanup timeout (${timeoutMs} ms).`);
  error.name = 'TimeoutError';
  return error;
}

async function withinTimeout(operation, start, timeoutMs) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(start),
      new Promise((_, reject) => { timer = setTimeout(() => reject(timeoutError(operation, timeoutMs)), timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function exited(child) {
  return child && (child.exitCode !== null || child.signalCode !== null);
}

function waitForProcessExit(child, timeoutMs) {
  if (exited(child)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let timer;
    const finish = (complete, value) => {
      clearTimeout(timer);
      child.removeListener('exit', onExit);
      child.removeListener('error', onError);
      complete(value);
    };
    const onExit = () => finish(resolve);
    const onError = error => finish(reject, error);
    child.once('exit', onExit);
    child.once('error', onError);
    timer = setTimeout(() => finish(reject, timeoutError('browserServer process exit', timeoutMs)), timeoutMs);
    if (exited(child)) onExit();
  });
}

async function attemptClose(operation, resource, errors, timeoutMs) {
  if (!resource) return;
  try {
    await withinTimeout(operation, () => resource.close(), timeoutMs);
  } catch (error) {
    errors.push({ operation, error });
  }
}

async function killOwnedBrowserServer(browserServer, errors, timeoutMs) {
  let child;
  try {
    child = browserServer.process();
    if (!child || exited(child)) return;
    if (child.kill() === false) throw new Error('browserServer process kill returned false.');
    await waitForProcessExit(child, timeoutMs);
  } catch (error) {
    errors.push({ operation: 'browserServer.process.kill', error });
  }
}

async function cleanupProofBrowser(resources, { afterCleanup, stopBuild, timeoutMs }) {
  const errors = [];
  await attemptClose('context.close', resources.context, errors, timeoutMs);
  await attemptClose('browser.close', resources.browser, errors, timeoutMs);
  const errorsBeforeServerClose = errors.length;
  await attemptClose('browserServer.close', resources.browserServer, errors, timeoutMs);
  if (resources.browserServer && errors.length > errorsBeforeServerClose) {
    await killOwnedBrowserServer(resources.browserServer, errors, timeoutMs);
  }
  try {
    await withinTimeout('build stop', stopBuild, timeoutMs);
  } catch (error) {
    errors.push({ operation: 'build.stop', error });
  }
  try {
    await withinTimeout('post-cleanup check', () => afterCleanup(resources), timeoutMs);
  } catch (error) {
    errors.push({ operation: 'afterCleanup', error });
  }
  return errors;
}

/** Run a proof browser against injectable resources, always attempting bounded cleanup. */
export async function withProofBrowserCleanup(run, {
  afterCleanup = async () => {},
  stopBuild = () => {},
  timeoutMs = DEFAULT_CLEANUP_TIMEOUT_MS,
} = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('timeoutMs must be a positive finite number.');
  const resources = { context: null, browser: null, browserServer: null };
  let result;
  let primaryError;
  let hasPrimaryError = false;
  try {
    result = await run(resources);
  } catch (error) {
    hasPrimaryError = true;
    primaryError = error;
  }

  const cleanupErrors = await cleanupProofBrowser(resources, { afterCleanup, stopBuild, timeoutMs });
  if (hasPrimaryError) {
    if (cleanupErrors.length && primaryError instanceof Error) {
      try { Object.defineProperty(primaryError, 'cleanupErrors', { value: cleanupErrors, configurable: true }); }
      catch { /* Keep the original failure when it cannot accept diagnostics. */ }
    }
    throw primaryError;
  }
  if (cleanupErrors.length) {
    const error = new AggregateError(cleanupErrors.map(entry => entry.error), 'Proof browser cleanup failed.');
    error.cleanupErrors = cleanupErrors;
    throw error;
  }
  return result;
}

/**
 * An engine a browser harness checks when it is installed (WebKit, where CI installs Chromium only).
 * `withBrowser(t, run)` launches a fresh browser for one test and always closes it, so no long run
 * leans on one shared engine process. When the engine cannot launch, the test is skipped with the
 * reason, or fails when `env[requireVariable] === '1'`. `partial: true` keeps a test that also
 * checks another engine running and records the skip as a diagnostic. `report()` prints one
 * summary line with the counts, so a run never passes over skipped cases silently.
 */
export function optionalProofEngine({
  label, launch, requireVariable, executableVariable, env = process.env, report = line => console.log(line),
  timeoutMs = DEFAULT_CLEANUP_TIMEOUT_MS,
}) {
  const required = env[requireVariable] === '1';
  const counts = { ran: 0, skipped: 0, failed: 0 };
  let launchedOnce = false;
  let unavailable;
  const unavailableReason = () => `${label} did not launch: ${unavailable}`;
  const hint = `set ${executableVariable} to a ${label} build, or ${requireVariable}=1 to fail instead of skipping`;

  async function withBrowser(t, run, { partial = false } = {}) {
    let browser;
    if (unavailable === undefined) {
      try {
        browser = await launch();
        launchedOnce = true;
      } catch (error) {
        // Once the engine has launched in this run, a later failure is a real failure.
        if (launchedOnce) throw error;
        unavailable = (error instanceof Error ? error.message : String(error)).split('\n')[0];
      }
    }
    if (!browser) {
      if (required) {
        counts.failed += 1;
        throw new Error(`${requireVariable}=1 requires ${label}, but ${unavailableReason()}`);
      }
      counts.skipped += 1;
      if (partial) t.diagnostic(`${label} part skipped: ${unavailableReason()}`);
      else t.skip(unavailableReason());
      return undefined;
    }
    counts.ran += 1;
    let result;
    try {
      result = await run(browser);
    } catch (error) {
      // The test's own failure is the result; a failed close must not replace it.
      await withinTimeout(`${label} browser.close`, () => browser.close(), timeoutMs).catch(() => undefined);
      throw error;
    }
    await withinTimeout(`${label} browser.close`, () => browser.close(), timeoutMs);
    return result;
  }

  function summary() {
    const line = `${label}: ${counts.ran} ran, ${counts.skipped} skipped`;
    if (counts.failed > 0) return `${line}, ${counts.failed} failed: ${requireVariable}=1 requires ${label}, but ${unavailableReason()}`;
    if (counts.skipped > 0) return `${line} (${unavailableReason()}; ${hint})`;
    return line;
  }

  return { withBrowser, summary, report: () => report(summary()) };
}
