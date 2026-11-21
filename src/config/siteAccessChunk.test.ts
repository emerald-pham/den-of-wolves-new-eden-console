// @vitest-environment node
import { expect, it } from 'vitest';
import { SITE_ACCESS_CHUNK, SITE_ACCESS_SOURCE } from '../../scripts/verify-deployment.mjs';

// Deploy verification finds the deployed site gate by its chunk's file name,
// so the build must name that chunk itself rather than leave it to Rollup.
it('pins the site-access code to a named chunk the gate check looks for', async () => {
  expect(SITE_ACCESS_CHUNK).toBe('siteAccess');
  const { default: viteConfig } = await import('../../vite.config');
  const config = typeof viteConfig === 'function'
    ? await viteConfig({ mode: 'production', command: 'build', isSsrBuild: false, isPreview: false })
    : viteConfig;
  const output = config.build?.rollupOptions?.output;
  const manualChunks = (Array.isArray(output) ? output[0] : output)?.manualChunks as Record<string, string[]>;
  expect(manualChunks[SITE_ACCESS_CHUNK]).toEqual([`./${SITE_ACCESS_SOURCE}`]);
});
