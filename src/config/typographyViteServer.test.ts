// @vitest-environment node
import { rm } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { EMULATOR_SLOT_COUNT, emulatorPortsForSlot, vitePortForSlot } from '../../scripts/emulator-slots.js';
import { startTypographyViteServer } from '../../scripts/typography-vite-server.mjs';

// Every port an emulator row can hand out: its Vite dev server and its emulators.
const ROW_PORTS = new Set(Array.from({ length: EMULATOR_SLOT_COUNT }, (_, slot) => [
  vitePortForSlot(slot),
  ...Object.values(emulatorPortsForSlot(slot)),
]).flat());

describe('typography browser Vite server port', () => {
  it('listens on a free port outside every emulator row, never 5173 or 5174', async () => {
    const started = await startTypographyViteServer({ root: process.cwd() });
    try {
      const port = Number(new URL(started.url).port);
      expect(port).toBeGreaterThan(0);
      expect(ROW_PORTS.has(port), `port ${port} belongs to an emulator row`).toBe(false);
    } finally {
      await started.server.close();
      await rm(started.cacheDir, { recursive: true, force: true });
    }
  }, 60_000);
});
