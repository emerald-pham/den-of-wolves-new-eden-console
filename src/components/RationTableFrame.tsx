import type { ReactNode } from 'react';
import { useScrollableTabStop } from '@/hooks/useScrollableTabStop';

/**
 * The ration table's frame scrolls sideways where enlarged text makes the table wider than it
 * (ticket 617). There it is a named region that takes a Tab stop, so a keyboard user reaches it
 * and scrolls it with the arrow keys (WebKit gives a scroller no focus of its own); where the
 * table fits, it costs no Tab press.
 */
export function RationTableFrame({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  const frame = useScrollableTabStop<HTMLDivElement>('inline');
  return (
    <div className="aegis-ration-table" ref={frame.ref} tabIndex={frame.tabIndex}
      role={frame.tabIndex === undefined ? undefined : 'region'} aria-label={frame.tabIndex === undefined ? undefined : label}>
      {children}
    </div>
  );
}
