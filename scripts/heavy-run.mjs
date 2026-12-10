#!/usr/bin/env node
// #530: run one heavy suite (a full `npm test`, `test:functions`, the rules, a browser gate, a
// render check or a native runner) under the shared local limit, in one call:
//
//   node scripts/heavy-run.mjs --label "<lane> <what>" -- <command> [args...]
//
// It takes a free slot (a `slot-N` folder made with an atomic mkdir, the same layout lanes
// already share), waits while the one-minute load is at or above the limit, runs the command at
// niceness 19 (through `nice`), and removes its own slot when the command exits, fails, cannot
// start, or this command is interrupted (SIGINT, SIGTERM or SIGHUP). It never removes another lane's slot. Only a
// SIGKILL can leave a slot behind; its `owner` file names the label, time and process.
//
// Options (environment fallbacks in brackets):
//   --slots-dir DIR    [DOW_HEAVY_SLOTS_DIR] shared slot folder; default `heavy-slots` in the
//                      repository's common Git folder, which every worktree shares
//   --slots N          [DOW_HEAVY_SLOTS] slots on this machine (default 2)
//   --max-load X       [DOW_HEAVY_MAX_LOAD] start only while the one-minute load is below X (default 8)
//   --poll-seconds S   seconds between checks while waiting (default 30)
//   --label TEXT       owner text written to the slot (default: the command)
// Exit code: the command's own, 128 + signal number when interrupted, 127 if it could not start.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { constants, getPriority, loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const signalExit = signal => 128 + (constants.signals[signal] ?? 0);

/** The shared default: one folder per repository, the same for every worktree. */
export function defaultSlotsDir(cwd = process.cwd()) {
  const common = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd, encoding: 'utf8' }).trim();
  return join(resolve(cwd, common), 'heavy-slots');
}

/**
 * Take a slot, wait for the load, run `command` at nice 19, release the slot. Resolves with the
 * exit code. `signals` is the emitter whose stop signals interrupt the run (the process by default).
 */
export async function runHeavy({
  command, args = [], slotsDir, slots = 2, maxLoad = 8, pollMs = 30_000, label,
  readLoad = () => loadavg()[0], log = line => process.stderr.write(`${line}\n`), signals = process,
}) {
  if (!command) throw new Error('heavy-run: give the command after --.');
  if (!Number.isSafeInteger(slots) || slots < 1) throw new Error('heavy-run: --slots must be a positive whole number.');
  if (!(maxLoad > 0)) throw new Error('heavy-run: --max-load must be positive.');
  mkdirSync(slotsDir, { recursive: true });
  const owner = label || [command, ...args].join(' ');
  let slot = null, child = null, interrupted = null, wake = null;
  const release = () => { if (slot) { rmSync(slot, { recursive: true, force: true }); slot = null; } };
  const onSignal = signal => {
    interrupted ??= signal;
    if (child && child.exitCode === null && child.signalCode === null) child.kill(signal);
    wake?.();
  };
  const listeners = STOP_SIGNALS.map(signal => [signal, () => onSignal(signal)]);
  for (const [signal, listener] of listeners) signals.on(signal, listener);
  // A last resort if the process ends some other way while it holds the slot.
  const onExit = () => release();
  process.on('exit', onExit);
  const pause = async () => {
    const controller = new AbortController();
    wake = () => controller.abort();
    await delay(pollMs, undefined, { signal: controller.signal }).catch(() => {});
    wake = null;
  };
  try {
    let waitingSince = null;
    while (!slot && !interrupted) {
      for (let n = 1; n <= slots && !slot; n += 1) {
        const candidate = join(slotsDir, `slot-${n}`);
        try {
          mkdirSync(candidate);
          slot = candidate;
          writeFileSync(join(candidate, 'owner'), `${owner} ${new Date().toISOString()} pid ${process.pid}\n`);
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
      if (!slot) {
        if (waitingSince === null) { waitingSince = Date.now(); log(`heavy-run: all ${slots} slots in ${slotsDir} are taken; waiting.`); }
        await pause();
      }
    }
    if (slot && waitingSince !== null) log(`heavy-run: took ${slot} after ${Math.round((Date.now() - waitingSince) / 1000)} s.`);
    let loadWaitLogged = false;
    while (slot && !interrupted) {
      const load = readLoad();
      if (load < maxLoad) break;
      if (!loadWaitLogged) { loadWaitLogged = true; log(`heavy-run: one-minute load ${load} is not below ${maxLoad}; waiting.`); }
      await pause();
    }
    if (interrupted) return signalExit(interrupted);
    log(`heavy-run: ${slot} running at nice 19: ${[command, ...args].join(' ')}`);
    return await new Promise(resolvePromise => {
      // `nice -n` adds to this process's own niceness, so a wrapper that already runs niced (as under
      // another `nice`) would push the suite past 19; add only what reaches 19.
      const increment = String(Math.max(0, 19 - getPriority()));
      child = spawn('nice', ['-n', increment, command, ...args], { stdio: 'inherit' });
      child.on('error', error => { log(`heavy-run: could not start: ${error.message}`); resolvePromise(127); });
      child.on('exit', (code, signal) => {
        if (interrupted) resolvePromise(signalExit(interrupted));
        else if (signal) resolvePromise(signalExit(signal));
        // `nice` itself exits 127 when it cannot find the command.
        else resolvePromise(code ?? 1);
      });
    });
  } finally {
    release();
    process.off('exit', onExit);
    for (const [signal, listener] of listeners) signals.off(signal, listener);
  }
}

function parseCli(argv, env = process.env) {
  const split = argv.indexOf('--');
  if (split === -1 || split === argv.length - 1) throw new Error('Usage: node scripts/heavy-run.mjs [options] -- <command> [args...]');
  const options = argv.slice(0, split), [command, ...args] = argv.slice(split + 1);
  const value = name => {
    const index = options.indexOf(name);
    if (index === -1) return undefined;
    if (index === options.length - 1) throw new Error(`heavy-run: ${name} needs a value.`);
    return options[index + 1];
  };
  const known = new Set(['--slots-dir', '--slots', '--max-load', '--poll-seconds', '--label']);
  for (let i = 0; i < options.length; i += 2) {
    if (!known.has(options[i])) throw new Error(`heavy-run: unknown option ${options[i]}.`);
  }
  return {
    command, args,
    slotsDir: resolve(value('--slots-dir') ?? env.DOW_HEAVY_SLOTS_DIR ?? defaultSlotsDir()),
    slots: Number(value('--slots') ?? env.DOW_HEAVY_SLOTS ?? 2),
    maxLoad: Number(value('--max-load') ?? env.DOW_HEAVY_MAX_LOAD ?? 8),
    pollMs: Number(value('--poll-seconds') ?? 30) * 1000,
    label: value('--label'),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let options;
  try { options = parseCli(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exit(2); }
  process.exitCode = await runHeavy(options);
}
