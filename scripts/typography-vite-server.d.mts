import type { PluginOption, ViteDevServer } from 'vite';

export function startTypographyViteServer(options: {
  readonly root: string;
  readonly repositoryRoot?: string;
  readonly plugins?: readonly PluginOption[];
}): Promise<{
  readonly server: ViteDevServer;
  readonly url: string;
  readonly cacheDir: string;
  readonly resolvedConfig: { readonly root: string; readonly configFile: string };
}>;
