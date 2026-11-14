import { currentSiteAccess, type SiteAccess } from '../lib/siteAccess';

export interface CastingSiteAccessOptions {
  readonly access?: SiteAccess & { readonly unlocked: boolean };
  readonly reload?: () => void;
}

/**
 * The casting companion shares the console's site unlock. While locked it
 * shows only the same entry screen; after the unlock it reloads so casting
 * starts clean on its own styles, keeping the requested hash route. When this
 * browser could not store the unlock, a reload would only show the gate again,
 * so casting starts in place instead.
 */
export async function startCastingAfterSiteUnlock(
  root: HTMLElement,
  start: (root: HTMLElement) => Promise<void>,
  { access = currentSiteAccess(), reload = () => window.location.reload() }: CastingSiteAccessOptions = {},
): Promise<void> {
  if (access.unlocked) {
    await start(root);
    return;
  }
  const { mountCastingSiteGate } = await import('./siteGate');
  const removeGate = mountCastingSiteGate(root, access, () => {
    if (currentSiteAccess().unlocked) {
      reload();
      return;
    }
    removeGate();
    void start(root);
  });
}
