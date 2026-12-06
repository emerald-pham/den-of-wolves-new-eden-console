export function selectRenderViews<View extends { name: string }>(
  views: readonly View[],
  raw: string | undefined,
  variable?: string,
): View[];
