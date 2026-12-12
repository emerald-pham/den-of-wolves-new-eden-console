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
// SIGKILL can leave a slot behind; its `owner` file names the label, time, process and, once the
// suite starts, the suite's own process group (`group N` at the end of the line), so the coordinator
// can stop what a killed wrapper's suite left running.
//
// Waiters are served first in, first out: each writes a `waiting-*` ticket beside the slots and
// takes a slot only when no earlier live waiter is ahead of it. A ticket whose process has died is
// passed over and removed (a ticket holds nothing). While it waits it logs each slot's owner line
// and whether that owner process is still running, so a dead owner is visible; the coordinator, not
// a lane, reclaims a dead owner's slot.
//
// The command runs in its own process group, and every signal goes to the whole group, so children
// that stay in that group (such as Vitest workers under `npm test`) stop too. When the command exits,
// anything it left running in its group gets SIGTERM, then SIGKILL after a grace period, and the slot
// is released only once the group is empty. A child that starts its own group (`firebase
// emulators:exec`, Vite, Playwright browsers) is outside this: heavy-run cannot see it, and the
// runner's own handlers must stop it. Its standard input is closed: a suite in a background group must
// not wait on the terminal.
//
// Before it queues, it checks the run can start (0.6.2 release finding): the command must exist (a
// path, or a name on the PATH), every script an argument names by path (`.sh`, `.mjs`, `.cjs`, `.js`,
// `.ts`, `.mts`, also inside a nested command string such as emulators:exec's), and every file given
// with --requires. An argument that is an existing file counts whole, so a path holding a space runs.
// A missing one exits 127 at once, with no slot taken, naming it as not a test result.
//
// Options (environment fallbacks in brackets):
//   --slots-dir DIR    [DOW_HEAVY_SLOTS_DIR] shared slot folder; default `heavy-slots` in the
//                      repository's common Git folder, which every worktree shares
//   --slots N          [DOW_HEAVY_SLOTS] slots on this machine (default 2)
//   --max-load X       [DOW_HEAVY_MAX_LOAD] start only while the one-minute load is below X (default 8)
//   --poll-seconds S   seconds between checks while waiting (default 30)
//   --label TEXT       owner text written to the slot (default: the command)
//   --requires PATH    a file the run needs, such as a script a nested command runs (repeatable)
// Exit code: the command's own, 128 + signal number when interrupted, 127 if it could not start or a
// file it needs is missing (not a test result).
import { spawn, execFileSync } from 'node:child_process';
import { accessSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { constants, getPriority, loadavg } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const signalExit = signal => 128 + (constants.signals[signal] ?? 0);

/** When `pid` started, as `ps` reports it, or null when no such process runs. */
function processStart(pid) {
  try {
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .trim() || null;
  } catch {
    return null;
  }
}

/**
 * Whether the process an owner line or ticket names still runs. A recorded start time must match,
 * so a reused process number does not read as the old owner.
 */
function ownerAlive(pid, started) {
  try { process.kill(pid, 0); } catch (error) { if (error.code !== 'EPERM') return false; }
  return !started || processStart(pid) === started;
}

// The process, its start time and the suite's group end the line, after the label and time, so they
// are read from the end: a label that itself says " started ", " pid N" or " group N" cannot change them.
const OWNER_TAIL = / pid (\d+)(?: started ((?:(?! pid | group ).)+))?(?: group (\d+))?$/;
const parseOwner = line => {
  const match = OWNER_TAIL.exec(line.trim());
  return { pid: Number(match?.[1] ?? Number.NaN), started: match?.[2] ?? null, group: match?.[3] ? Number(match[3]) : null };
};

/** Whether any process of group `group` still runs. */
function groupAlive(group) {
  try { process.kill(-group, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

function signalGroup(group, signal) {
  try { process.kill(-group, signal); } catch { /* the group already ended */ }
}

const SCRIPT = /\.(?:sh|mjs|cjs|js|ts|mts)$/;
/** Whether `name` is an executable file on the PATH, or a path to an existing file. */
function commandFound(name, env = process.env) {
  if (name.includes('/')) return existsSync(resolve(name));
  return (env.PATH ?? '').split(delimiter).filter(Boolean).some(directory => {
    try { accessSync(join(directory, name), constants.X_OK); return true; } catch { return false; }
  });
}

/**
 * The files a run needs that are missing: the command itself, each script an argument names by path
 * (an argument that is an existing file counts whole; otherwise each of its words counts, so a script
 * inside a nested command string is seen), and each
 * file in `requires`. URLs and words with globs, variables, quotes or `=` are left to the command.
 */
export function missingFiles(command, args = [], requires = []) {
  const missing = [];
  if (!commandFound(command)) missing.push(command);
  const present = path => existsSync(isAbsolute(path) ? path : resolve(path));
  // Each argument is checked whole first, so a script whose own path holds a space (such as a
  // checkout under "Minimal Viable Product") is found; only an argument that is not an existing file
  // is split into the words of a nested command.
  const scripts = args.map(String).filter(arg => !present(arg)).flatMap(arg => arg.split(/\s+/))
    .filter(word => word.includes('/') && !word.includes('://') && SCRIPT.test(word) && !/[*?$=`'"]/.test(word) && !word.startsWith('-'));
  for (const path of [...scripts, ...requires]) {
    if (!present(path) && !missing.includes(path)) missing.push(path);
  }
  return missing;
}

/** One line per slot: its owner line and whether that owner process is running. */
function slotReport(slotsDir, slots) {
  const lines = [];
  for (let n = 1; n <= slots; n += 1) {
    const dir = join(slotsDir, `slot-${n}`);
    if (!existsSync(dir)) continue;
    let owner = '';
    try { owner = readFileSync(join(dir, 'owner'), 'utf8').trim(); } catch { /* not written yet */ }
    if (!owner) { lines.push(`heavy-run:   slot-${n}: no owner line yet`); continue; }
    const { pid, started, group } = parseOwner(owner);
    const state = !Number.isSafeInteger(pid) ? 'names no process'
      : ownerAlive(pid, started) ? `process ${pid} is running`
        : `process ${pid} is not running; ask the coordinator to reclaim this slot`;
    const suite = group === null ? '' : `; suite group ${group} ${groupAlive(group) ? 'still has processes' : 'is empty'}`;
    lines.push(`heavy-run:   slot-${n}: ${owner} (${state}${suite})`);
  }
  return lines;
}

const TICKET = /^waiting-\d{15}-(\d+)-\d{6}$/;
let ticketSequence = 0;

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
  stopGraceMs = 10_000, requires = [],
}) {
  if (!command) throw new Error('heavy-run: give the command after --.');
  if (!Number.isSafeInteger(slots) || slots < 1) throw new Error('heavy-run: --slots must be a positive whole number.');
  if (!(maxLoad > 0)) throw new Error('heavy-run: --max-load must be positive.');
  const missing = missingFiles(command, args, requires);
  if (missing.length) {
    log(`heavy-run: exit 127, not a test result: the run cannot start, since it needs ${missing.join(', ')}, which ` +
      `${missing.length === 1 ? 'is' : 'are'} missing. No slot was taken.`);
    return 127;
  }
  mkdirSync(slotsDir, { recursive: true });
  const owner = label || [command, ...args].join(' ');
  let slot = null, child = null, interrupted = null, wake = null, ticket = null, ticketName = '';
  const release = () => {
    if (ticket) { rmSync(ticket, { force: true }); ticket = null; }
    if (slot) { rmSync(slot, { recursive: true, force: true }); slot = null; }
  };
  const started = processStart(process.pid);
  const ownerLine = (group = null) => `${owner} ${new Date().toISOString()} pid ${process.pid}${started ? ` started ${started}` : ''}` +
    `${group ? ` group ${group}` : ''}\n`;
  // Queue behind every earlier live waiter; a dead waiter's ticket is passed over and removed.
  const takeTicket = () => {
    // Names sort by arrival: the time first, then the process and this process's own count.
    ticketName = `waiting-${String(Date.now()).padStart(15, '0')}-${process.pid}-${String(ticketSequence += 1).padStart(6, '0')}`;
    ticket = join(slotsDir, ticketName);
    writeFileSync(ticket, ownerLine(), { flag: 'wx' });
  };
  // The live tickets ahead of this one, each with its report line.
  const waitersAhead = () => {
    const ahead = [];
    for (const name of readdirSync(slotsDir).filter(entry => TICKET.test(entry)).sort()) {
      if (name >= ticketName) break;
      let text = '';
      try { text = readFileSync(join(slotsDir, name), 'utf8').trim(); } catch { continue; }
      // The process in the ticket's name owns it. A ticket still being written has no line yet, so
      // it counts only while that process runs; a written one must also match its start time.
      const pid = Number(TICKET.exec(name)[1]);
      if (ownerAlive(pid, text ? parseOwner(text).started : null)) {
        ahead.push(`heavy-run:   ${name}: ${text || 'no owner line yet'} (process ${pid} is running)`);
        continue;
      }
      rmSync(join(slotsDir, name), { force: true });
      log(`heavy-run: passed over a waiter that is no longer running: ${name}${text ? ` ${text}` : ''}`);
    }
    return ahead;
  };
  const onSignal = signal => {
    interrupted ??= signal;
    if (child?.pid) signalGroup(child.pid, signal);
    wake?.();
  };
  const listeners = STOP_SIGNALS.map(signal => [signal, () => onSignal(signal)]);
  for (const [signal, listener] of listeners) signals.on(signal, listener);
  // A last resort if the process ends some other way while it holds the slot.
  const onExit = () => { if (child?.pid) signalGroup(child.pid, 'SIGTERM'); release(); };
  process.on('exit', onExit);
  // Stop whatever the command left running in its group, then wait until the group is empty.
  const stopLeftovers = async () => {
    const group = child?.pid;
    if (!group || !groupAlive(group)) return;
    log(`heavy-run: the command left processes running in its group; sending SIGTERM.`);
    signalGroup(group, 'SIGTERM');
    const deadline = Date.now() + stopGraceMs;
    while (groupAlive(group) && Date.now() < deadline) await delay(50);
    if (!groupAlive(group)) return;
    log(`heavy-run: processes in the group outlived ${stopGraceMs} ms after SIGTERM; sending SIGKILL.`);
    signalGroup(group, 'SIGKILL');
    const killDeadline = Date.now() + 10_000;
    while (groupAlive(group) && Date.now() < killDeadline) await delay(50);
    if (groupAlive(group)) log(`heavy-run: group ${group} still has processes 10 s after SIGKILL; releasing the slot anyway.`);
  };
  const pause = async () => {
    const controller = new AbortController();
    wake = () => controller.abort();
    await delay(pollMs, undefined, { signal: controller.signal }).catch(() => {});
    wake = null;
  };
  try {
    let waitingSince = null, reported = '';
    takeTicket();
    while (!slot && !interrupted) {
      const waiting = waitersAhead();
      const ahead = waiting.length;
      for (let n = 1; n <= slots && !slot && ahead === 0; n += 1) {
        const candidate = join(slotsDir, `slot-${n}`);
        try {
          mkdirSync(candidate);
          slot = candidate;
          writeFileSync(join(candidate, 'owner'), ownerLine());
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
      if (slot) { rmSync(ticket, { force: true }); ticket = null; break; }
      waitingSince ??= Date.now();
      const report = [ahead > 0 ? `heavy-run: ${ahead} earlier waiter${ahead === 1 ? ' is' : 's are'} ahead in ${slotsDir}; waiting.`
        : `heavy-run: all ${slots} slots in ${slotsDir} are taken; waiting.`, ...waiting, ...slotReport(slotsDir, slots)].join('\n');
      // Log again only when something changed, so a long wait stays readable.
      if (report !== reported) { reported = report; log(report); }
      await pause();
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
    const code = await new Promise(resolvePromise => {
      // `nice -n` adds to this process's own niceness, so a wrapper that already runs niced (as under
      // another `nice`) would push the suite past 19; add only what reaches 19. `nice` replaces itself
      // with the command, which leads the new group.
      const increment = String(Math.max(0, 19 - getPriority()));
      child = spawn('nice', ['-n', increment, command, ...args], { stdio: ['ignore', 'inherit', 'inherit'], detached: true });
      // The suite leads its own group (its process number is the group's); the owner line names it.
      if (child.pid) writeFileSync(join(slot, 'owner'), ownerLine(child.pid));
      child.on('error', error => { log(`heavy-run: could not start: ${error.message}`); resolvePromise(127); });
      child.on('exit', (code, signal) => {
        if (interrupted) resolvePromise(signalExit(interrupted));
        else if (signal) resolvePromise(signalExit(signal));
        // `nice` itself exits 127 when it cannot find the command.
        else resolvePromise(code ?? 1);
      });
    });
    await stopLeftovers();
    return code;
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
  const known = new Set(['--slots-dir', '--slots', '--max-load', '--poll-seconds', '--label', '--requires']);
  const requires = [];
  for (let i = 0; i < options.length; i += 2) {
    if (!known.has(options[i])) throw new Error(`heavy-run: unknown option ${options[i]}.`);
    if (options[i] === '--requires') {
      if (i === options.length - 1) throw new Error('heavy-run: --requires needs a value.');
      requires.push(options[i + 1]);
    }
  }
  return {
    command, args,
    slotsDir: resolve(value('--slots-dir') ?? env.DOW_HEAVY_SLOTS_DIR ?? defaultSlotsDir()),
    slots: Number(value('--slots') ?? env.DOW_HEAVY_SLOTS ?? 2),
    maxLoad: Number(value('--max-load') ?? env.DOW_HEAVY_MAX_LOAD ?? 8),
    pollMs: Number(value('--poll-seconds') ?? 30) * 1000,
    label: value('--label'),
    requires,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let options;
  try { options = parseCli(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exit(2); }
  process.exitCode = await runHeavy(options);
}
