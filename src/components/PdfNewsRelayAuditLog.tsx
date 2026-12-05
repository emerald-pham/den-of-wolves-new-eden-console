import { useEffect, useState } from 'react';
import type { PdfNewsRelayAudit, subscribeGmPdfNewsRelayAudits } from '@/lib/firestore';
import { PDF_ROLE_CONSOLE } from '@/data/pdfConsoles';
import { findConsoleRole } from '@/data/roles';
import { fleetGroupPartName, fleetPartNameFromShips } from '@/lib/fleetPartName';
import { useResumeGeneration } from '@/lib/useResumeGeneration';
import { useSessionStore } from '@/store/useSessionStore';
import './PdfNewsRelayAuditLog.css';

type Subscribe = typeof subscribeGmPdfNewsRelayAudits;

/** Lazily wire the facilitator-only subscription so the landing bundle stays free of Firestore. */
const defaultSubscribe: Subscribe = (sessionId, onAudits) => {
  let stop: (() => void) | undefined;
  let active = true;
  void import('@/lib/firestore').then(({ subscribeGmPdfNewsRelayAudits: subscribe }) => {
    if (active) stop = subscribe(sessionId, onAudits);
  });
  return () => {
    active = false;
    stop?.();
  };
};

function roleName(roleId: string): string {
  return roleId === PDF_ROLE_CONSOLE.roleId ? 'P.D.F. Colonel' : findConsoleRole(roleId)?.name ?? roleId;
}

/**
 * Facilitator-only record of P.D.F. Colonel news relays (P2.2): part of the fleet, text, and Press hand-off.
 * A relay names its part by the ships stored when it was sent (#672); an older record without them
 * falls back to its group's ships now.
 */
export default function PdfNewsRelayAuditLog({ sessionId, subscribe = defaultSubscribe }: Readonly<{
  sessionId: string;
  subscribe?: Subscribe;
}>) {
  const [audits, setAudits] = useState<readonly PdfNewsRelayAudit[] | null | undefined>(undefined);
  const resumeGeneration = useResumeGeneration();
  const shipFleetGroupIds = useSessionStore((state) => state.session?.shipFleetGroupIds);
  const activeVesselIds = useSessionStore((state) => state.session?.activeVesselIds);
  useEffect(() => {
    setAudits(undefined);
  }, [sessionId, subscribe]);
  // Reopens on each accepted resume: rules end this listener while the facilitator is expired.
  useEffect(() => subscribe(sessionId, setAudits), [sessionId, subscribe, resumeGeneration]);

  return (
    <section className="gm-console__module cic-frame" aria-label="P.D.F. news relay record">
      <h2 className="gm-console__section-title">P.D.F. news relays</h2>
      {audits === null && <p className="pdf-news-relay-log__empty" role="status">
        The relay record is unavailable // reconnect the facilitator console.
      </p>}
      {/* Until the record arrives nothing is known, so it never reads as "no relay" (#672 N3). */}
      {audits === undefined && <p className="pdf-news-relay-log__empty" role="status">Checking the relay record…</p>}
      {audits?.length === 0 &&
        <p className="pdf-news-relay-log__empty">No P.D.F. Colonel relay has been sent.</p>}
      {audits && audits.length > 0 && <ul className="pdf-news-relay-log__list" aria-label="P.D.F. news relays">
        {audits.map((audit) => <li key={audit.requestId}>
          <time dateTime={audit.createdAt}>{new Date(audit.createdAt).toLocaleTimeString()}</time>
          <span>
            Cycle {audit.cycle} // {roleName(audit.actorRoleId)} // {audit.partShipIds
              ? fleetPartNameFromShips(audit.partShipIds, audit.wholeFleet === true)
              : fleetGroupPartName(audit.groupId, shipFleetGroupIds, activeVesselIds)} // {audit.text}
            {' // '}{audit.handedToPress ? 'Also handed to the Press' : 'Not handed to the Press'}
          </span>
        </li>)}
      </ul>}
    </section>
  );
}
