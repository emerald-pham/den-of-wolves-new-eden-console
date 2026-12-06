import { useEffect, useState } from 'react';
import { ORIGIN_GALACTIC_COORDINATE, SHIPS } from '@/data/ships';
import { activeFleetShipIds } from '@/data/roles';
import type { GameSession } from '@/types/game';
import { moveShipToLocation } from '@/lib/sessionService';
import { pursuitChangeReceipt, systemCount } from '@/lib/pursuitReceipt';
import { createCurrentFleetGroupActions, type FacilitatorPartNotes } from '@/lib/fleetGroupService';
import { useCommandClient } from '@/lib/commandClientContext';
import { caughtErrorMessage } from '@/lib/commandClient';
import { useSessionStore } from '@/store/useSessionStore';
import { fleetGroupPartName } from '@/lib/fleetPartName';
import { personName, type NamedPlayer } from '@/lib/personName';
import Starmap, { type StarmapFleetMarker } from './Starmap';

interface Props {
  readonly session: GameSession;
  /** #645: the facilitator's roster, so each part's note names its author by name and role. */
  readonly players?: readonly NamedPlayer[];
}

/**
 * GM-only adapter for the reusable map instrument. It reads the authoritative
 * fleet coordinate snapshot and selected setup chart. Only node selection is local.
 */
export default function GmStarmapModule({ session, players }: Props) {
  const chart = session.setup?.chartId ?? session.chartId ?? 'A';
  const [selectedCoordinate, setSelectedCoordinate] = useState(ORIGIN_GALACTIC_COORDINATE);
  const [selectedShipId, setSelectedShipId] = useState('aegis');
  const [moving, setMoving] = useState(false);
  const [status, setStatus] = useState('Select a plotted ship and a printed system.');
  const activeShipIds = new Set(activeFleetShipIds(session.activeRoleIds, session.activeVesselIds));
  const fleetMarkers: readonly StarmapFleetMarker[] = SHIPS
    .filter((ship) =>
      activeShipIds.has(ship.id) &&
      (session.capybaraEnabled !== false || ship.id !== 'capybara') &&
      (session.dioneEnabled !== false || ship.id !== 'dione') &&
      session.shipDamage?.[ship.id]?.destroyed !== true,
    )
    .map((ship) => ({
      id: ship.id,
      label: ship.name,
      coordinate: session.shipGalacticCoordinates?.[ship.id] ?? ORIGIN_GALACTIC_COORDINATE,
      color: ship.color,
    }));

  useEffect(() => {
    const selected = fleetMarkers.find((marker) => marker.id === selectedShipId) ?? fleetMarkers[0];
    if (!selected) return;
    if (!fleetMarkers.some((marker) => marker.id === selectedShipId)) setSelectedShipId(selected.id);
    setSelectedCoordinate((current) => current === ORIGIN_GALACTIC_COORDINATE && selected.coordinate !== current
      ? selected.coordinate
      : current);
  }, [fleetMarkers, selectedShipId]);

  const selectedShip = fleetMarkers.find((marker) => marker.id === selectedShipId);
  const groupedMarkers = new Map<string, StarmapFleetMarker[]>();
  for (const marker of fleetMarkers) {
    const groupId = session.shipFleetGroupIds?.[marker.id];
    if (!groupId) continue;
    groupedMarkers.set(groupId, [...(groupedMarkers.get(groupId) ?? []), marker]);
  }
  const fleetGroups = [...groupedMarkers.entries()].sort(([left], [right]) =>
    left.localeCompare(right, undefined, { numeric: true }));
  // #620: players may not talk between the parts of a split fleet, but the
  // facilitator stands at every table, so a live facilitator reads each part's
  // group notes here, read-only.
  const me = useSessionStore((state) => state.me);
  const gmInstance = useSessionStore((state) => state.gmInstance);
  const connection = useSessionStore((state) => state.connection);
  const freshness = useSessionStore((state) => state.sessionSnapshotFreshness);
  const { transport } = useCommandClient();
  const readsPartNotes = fleetGroups.length > 1 && session.phase === 'active' && me?.role === 'gm' &&
    me.sessionId === session.id && gmInstance?.uid === me.uid && gmInstance.sessionId === session.id &&
    connection === 'live' && freshness === 'server';
  const partNotesKey = `${session.id}/${gmInstance?.id}/${session.fleetPartitionRevision}/${
    fleetGroups.map(([groupId]) => groupId).join(',')}/${readsPartNotes}`;
  const [partNotes, setPartNotes] = useState<{ key: string; parts: readonly FacilitatorPartNotes[] } | null>(null);
  const [partNotesStatus, setPartNotesStatus] = useState('');
  const [partNotesRefresh, setPartNotesRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    setPartNotesStatus('');
    if (!readsPartNotes) return () => { current = false; };
    void createCurrentFleetGroupActions(transport).readFacilitatorNotes()
      .then((parts) => { if (current) setPartNotes({ key: partNotesKey, parts }); })
      .catch((error) => { if (current) setPartNotesStatus(caughtErrorMessage(error, 'Group notes could not be loaded.')); });
    return () => { current = false; };
  }, [partNotesKey, partNotesRefresh, readsPartNotes, transport]);
  const currentPartNotes = readsPartNotes && partNotes?.key === partNotesKey ? partNotes.parts : undefined;
  const gameplayFrozen = ['success', 'failure', 'debrief', 'closed'].includes(session.phase);
  const demoMode = session.singlePlayerDemo !== undefined;
  const canMove = Boolean(
    selectedShip && selectedCoordinate !== selectedShip.coordinate && !moving && !gameplayFrozen && !demoMode,
  );

  async function moveSelectedShip(): Promise<void> {
    if (!selectedShip || !canMove) return;
    setMoving(true);
    setStatus(`Moving ${selectedShip.label} // ${selectedShip.coordinate} → ${selectedCoordinate}`);
    try {
      const result = await moveShipToLocation(selectedShip.id, selectedCoordinate);
      if (result.status === 'stale') {
        setStatus('Movement rejected // the chart changed, review the live vessel position.');
        return;
      }
      setStatus(`${selectedShip.label} moved // stardate ${result.stardate}`);
    } catch {
      setStatus('Movement rejected // review the GM uplink and current chart fix.');
    } finally {
      setMoving(false);
    }
  }

  return (
    <section className="gm-console__module gm-starmap cic-frame" aria-label="GM starmap">
      <div className="gm-starmap__controls" aria-label="GM ship movement controls">
        <label>
          Ship to move
          <select
            aria-label="Ship to move"
            value={selectedShip?.id ?? ''}
            onChange={(event) => {
              const shipId = event.target.value;
              setSelectedShipId(shipId);
              setSelectedCoordinate(fleetMarkers.find((marker) => marker.id === shipId)?.coordinate ?? ORIGIN_GALACTIC_COORDINATE);
              setStatus('Select a printed destination on the map.');
            }}
          >
            {fleetMarkers.map((marker) => <option key={marker.id} value={marker.id}>{marker.label}</option>)}
          </select>
        </label>
        <button
          className="cic-action-button"
          type="button"
          disabled={!canMove}
          onClick={() => void moveSelectedShip()}
        >
          Move ship to location
        </button>
        <p role="status">{demoMode
          ? 'Demo mode // ship relocation is unavailable.'
          : gameplayFrozen
          ? 'Endgame evaluation // ship movement is frozen.'
          : status}</p>
      </div>
      {fleetGroups.length > 0 && <section
        className="gm-starmap__groups"
        role="region"
        aria-label="GM fleet group status"
      >
        <header>
          <p className="cic-overline">SERVER-OWNED GROUP PROJECTION</p>
          <h3>Fleet groups</h3>
        </header>
        <p>Ordinary communications remain within each group.</p>
        {readsPartNotes && <div className="gm-starmap__notes-controls">
          <p className="gm-starmap__notes-hint">
            Players cannot talk between parts of the fleet. You stand at every table, so each part&apos;s group
            notes show on its card. Read only: send a note from your own group&apos;s notes.
          </p>
          <button className="cic-action-button" type="button" onClick={() => setPartNotesRefresh((value) => value + 1)}>
            Refresh every part&apos;s group notes
          </button>
          {partNotesStatus && <p className="gm-starmap__notes-hint" role="status">{partNotesStatus}</p>}
        </div>}
        <div className="gm-starmap__group-grid">
          {fleetGroups.map(([groupId, markers]) => {
            const coordinates = [...new Set(markers.map((marker) => marker.coordinate))];
            const location = coordinates.length === 1
              ? coordinates[0]
              : `LOCATION CONFLICT // ${coordinates.join(' // ')}`;
            const pursuit = session.pursuitGroups?.[groupId];
            // #620: a receipt shows only while it still explains the score on the card.
            const receiptCandidate = session.pursuitPartReceipts?.[groupId];
            const receipt = receiptCandidate && receiptCandidate.scoreAfter === pursuit ? receiptCandidate : undefined;
            // #645: the facilitator reads each part by its ships, never by its internal group id.
            const partName = fleetGroupPartName(groupId, session.shipFleetGroupIds, session.activeVesselIds);
            return <section
              className="gm-starmap__group cic-frame"
              role="region"
              aria-label={`${partName} status`}
              data-fleet-group-id={groupId}
              key={groupId}
            >
              <h4>{partName}</h4>
              <dl>
                <div><dt>Ships</dt><dd>{markers.map((marker) => marker.label.toUpperCase()).join(' // ')}</dd></div>
                <div><dt>Current location</dt><dd>{location}</dd></div>
                <div><dt>Wolf pursuit</dt><dd>{pursuit === undefined ? 'Pursuit unavailable' : `${pursuit} / 10`}</dd></div>
                {receipt && <div><dt>Pursuit distance</dt><dd>{systemCount(receipt.distanceAfter)} from 0000</dd></div>}
              </dl>
              {receipt && <p className="gm-starmap__group-receipt">{pursuitChangeReceipt(receipt, 'this')}</p>}
              {readsPartNotes && (() => {
                const part = currentPartNotes?.find((entry) => entry.groupId === groupId);
                const notes = part?.messages;
                return <div className="gm-starmap__group-notes">
                  <h5>Group notes // read only</h5>
                  {notes === undefined
                    ? <p>{partNotesStatus ? 'Group notes unavailable.' : 'Loading group notes…'}</p>
                    : part?.notesUnavailable
                      ? <p>This part&apos;s stored group notes cannot be read.</p>
                      : notes.length === 0
                      ? <p>No group notes in this part yet.</p>
                      : <ul aria-label={`${partName} group notes`}>{notes.map((note) => <li key={note.id}>
                        <p>{note.text}</p>
                        <small>{note.actorUid === me?.uid ? 'You'
                          : personName(note.actorUid, { players, fallback: 'Another crew member' })} // {new Date(note.sentAt).toLocaleTimeString()}</small>
                      </li>)}</ul>}
                </div>;
              })()}
            </section>;
          })}
        </div>
      </section>}
      <Starmap
        chart={chart}
        {...(session.organiserSites ? { organiserSites: session.organiserSites } : {})}
        {...(session.organiserSystems ? { knownSystems: session.organiserSystems } : {})}
        selectedCoordinate={selectedCoordinate}
        onSystemSelect={setSelectedCoordinate}
        fleetMarkers={fleetMarkers}
      />
    </section>
  );
}
