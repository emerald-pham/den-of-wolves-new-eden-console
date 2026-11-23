#!/usr/bin/env node
// #467/#477: the command-receipt module's case table against real Firestore
// transactions in the Firestore emulator. The same table also runs in the
// default Functions project against the shared in-memory transaction fake.
// Run with `node scripts/test-command-receipt.emulator.mjs` after
// `npm run emulators:configure -- auto`. Extra arguments go to Vitest.
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emulatorPortsForSlot, emulatorSlotForConfig } from './emulator-slots.js';
import { runWithReservation } from './run-emulator-command.mjs';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const projectId = 'demo-dow-command-receipts';
const configPath = resolve(repository, 'firebase.local.json');
const vitestArguments = process.argv.slice(2).filter((argument) => /^[\w./:=-]+$/.test(argument));
if (vitestArguments.length !== process.argv.length - 2) throw new Error('Unsupported Vitest argument.');

const slot = emulatorSlotForConfig(JSON.parse(await readFile(configPath, 'utf8')));
if (slot === undefined) throw new Error('Configure a recognized isolated emulator slot.');
const ports = emulatorPortsForSlot(slot);
const command = ['npx', '--no-install', 'vitest', 'run', '--config',
  'scripts/command-receipt-emulator.vitest.config.mjs', ...vitestArguments].join(' ');
await runWithReservation({ slot, kind: 'command-receipt-emulator',
  command: 'node scripts/test-command-receipt.emulator.mjs',
  ports: Object.values(ports),
  args: ['--yes', 'firebase-tools@15.29.0', 'emulators:exec', '--config', configPath, '--project', projectId,
    '--only', 'firestore', command] });
