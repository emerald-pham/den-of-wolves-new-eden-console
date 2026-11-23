import { useCallback, useEffect, useState } from 'react';
import type { PdfFighterAcePermissionView, PdfFighterAceSourceId } from '@/types/game';
import { pdfFighterAcePermissionAction, pdfFighterAcePermissionRead } from '@/lib/pdfFighterAceService';
import { useCommandClient } from '@/lib/commandClientContext';
import { PdfFighterAcePermissionPanel } from './Pc09SpecialistPresenters';
import { caughtErrorMessage, CommandFailure } from '@/lib/commandClient';

export default function PdfFighterAcePermissionControl({
  sourceId,
  enabled,
  refreshKey = 0,
}: Readonly<{ sourceId: PdfFighterAceSourceId; enabled: boolean; refreshKey?: number }>) {
  const [view, setView] = useState<PdfFighterAcePermissionView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const commands = useCommandClient();

  const refresh = useCallback(async () => {
    if (!enabled) return;
    let spec;
    try { spec = pdfFighterAcePermissionRead(sourceId); } catch (guard) {
      // Client-authored role guidance, shown before anything is sent.
      setView(null);
      setLoadError(caughtErrorMessage(guard, 'Fighter Ace permission is unavailable.'));
      return;
    }
    const outcome = await commands.read(spec);
    if (outcome.kind === 'error') {
      setView(null);
      setLoadError(outcome.error.message);
      return;
    }
    setView(outcome.reply);
    setLoadError(null);
  }, [commands, enabled, sourceId]);

  useEffect(() => { void refresh(); }, [refresh, refreshKey]);

  if (!enabled) return null;
  if (!view) return <section className="pc09-specialist-panel cic-frame" aria-label="Fighter Ace source permission">
    <p role={loadError ? 'alert' : 'status'}>{loadError ?? 'Checking the current Fighter Ace and attack permission…'}</p>
  </section>;

  return <PdfFighterAcePermissionPanel view={view} onGrant={async (input) => {
    const outcome = await commands.send(pdfFighterAcePermissionAction(input));
    if (outcome.kind === 'dropped') return;
    // The presenter shows its own static copy for a refused grant.
    if (outcome.kind === 'error') throw new CommandFailure(outcome.error);
    await refresh();
  }} />;
}
