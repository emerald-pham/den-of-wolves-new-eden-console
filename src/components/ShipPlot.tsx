import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import ContactPlot from './ContactPlot';
import GalacticOrientationCompass from './GalacticOrientationCompass';
import DradisEffectControls from './DradisEffectControls';
import WolfAttackDradisPanel from './WolfAttackDradis';
import { DradisAirspaceTimer } from './TurnPhaseTimer';
import { DRADIS_RESIZE_MS } from './dradisMotion';
import { fleetOriginFor, fleetViewFrom } from '@/data/fleetFormation';
import { findShip } from '@/data/ships';
import { activeFleetShipIds } from '@/data/roles';
import { ORIGIN_GALACTIC_COORDINATE } from '@/data/ships';
import { JUMP_FLASH_MS } from '@/lib/jumpDrive';
import type { GameSession } from '@/types/game';
import { localDradisCenterDockedCraftTags, localDradisContacts, type LocalDradisNavigation } from './localDradisContacts';
import type { DradisNoShipReason } from '@/lib/consoleDradisViewer';

/** One continuous field-to-widget morph; deliberately isolated for easy tuning or removal. */
export const SHIP_PLOT_RESIZE_MS = DRADIS_RESIZE_MS;
/** Keep the complete rotation path ready, but do not expose orientation changes yet. */
export const SHIP_PLOT_ROTATION_ENABLED = false;

type ShipPlotStyle = CSSProperties & { '--ship-plot-resize': string };

type Orientation = { readonly pitch: number; readonly yaw: number };

const DEFAULT_ORIENTATION: Orientation = { pitch: 14, yaw: 0 };
const ROTATION_PER_PIXEL = 0.35;

type Drag = {
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
};

export default function ShipPlot({
  hostile,
  aboard,
  viewerId,
  capybaraEnabled = true,
  dioneEnabled = true,
  shipGalacticCoordinates = {},
  shipDamage,
  shipJumpTransitions = {},
  activeRoleIds,
  activeVesselIds,
  ambientSession,
  turnPhase,
  localNavigation,
  requireLocalAuthority = false,
  positionsWithheld = false,
  noShipReason,
  showGmEffects = true,
  layout = 'ship',
  expanded: controlledExpanded,
  onExpandedChange,
  zoomButtonRef,
}: {
  hostile: boolean;
  aboard: boolean;
  /** The ship the console stands on; absent when it has none (#645 O4), and `noShipReason` says why. */
  viewerId: string | undefined;
  noShipReason?: DradisNoShipReason | undefined;
  capybaraEnabled?: boolean;
  dioneEnabled?: boolean;
  shipGalacticCoordinates?: Readonly<Record<string, string>> | undefined;
  shipDamage?: GameSession['shipDamage'] | undefined;
  shipJumpTransitions?: GameSession['shipJumpTransitions'] | undefined;
  activeRoleIds?: readonly string[] | undefined;
  activeVesselIds?: readonly string[] | undefined;
  ambientSession?: Pick<GameSession, 'id' | 'createdAt' | 'dradisContactTriggeredAt'> | undefined;
  turnPhase?: GameSession['turnPhase'] | undefined;
  localNavigation?: LocalDradisNavigation | undefined;
  requireLocalAuthority?: boolean;
  /** #645 N8: the member's role ended, so the server gives it no plot; the DRADIS says why. */
  positionsWithheld?: boolean;
  /** Isolated prepared review surfaces must never expose live GM commands. */
  showGmEffects?: boolean;
  /** GM embeds the same plot in its perspective panel while retaining its own expansion state. */
  layout?: 'ship' | 'gm';
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Optional GM focus-return target for its portaled expanded dialog. */
  zoomButtonRef?: RefObject<HTMLButtonElement> | undefined;
}) {
  const [localExpanded, setLocalExpanded] = useState(false);
  const expanded = controlledExpanded ?? localExpanded;
  const setExpanded = useCallback((next: boolean): void => {
    if (controlledExpanded === undefined) setLocalExpanded(next);
    onExpandedChange?.(next);
  }, [controlledExpanded, onExpandedChange]);
  const gmLayout = layout === 'gm';
  const [orientation, setOrientation] = useState<Orientation>(DEFAULT_ORIENTATION);
  const [jumpTransitionId, setJumpTransitionId] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);

  // #645 O4: a console with no ship under it marks none and says why, rather than centre a default ship.
  const viewer = viewerId === undefined ? undefined : findShip(viewerId) ?? findShip('aegis');
  const effectiveViewerId = viewer?.id ?? 'aegis';
  const activeShipIds = activeFleetShipIds(activeRoleIds, activeVesselIds);
  const jumpTransition = viewer ? shipJumpTransitions?.[effectiveViewerId] : undefined;

  useEffect(() => {
    if (!aboard) setExpanded(false);
  }, [aboard, setExpanded]);

  useEffect(() => {
    if (!jumpTransition?.id) return;
    const occurredAt = Date.parse(jumpTransition.occurredAt);
    if (!Number.isFinite(occurredAt)) return;
    const elapsed = Date.now() - occurredAt;
    if (elapsed > JUMP_FLASH_MS + 500) return;
    setJumpTransitionId(jumpTransition.id);
    const timer = window.setTimeout(
      () => setJumpTransitionId((current) => current === jumpTransition.id ? null : current),
      Math.max(0, JUMP_FLASH_MS - Math.max(0, elapsed)),
    );
    return () => window.clearTimeout(timer);
  }, [jumpTransition?.id, jumpTransition?.occurredAt]);

  function beginRotation(event: PointerEvent<HTMLDivElement>): void {
    if (!SHIP_PLOT_ROTATION_ENABLED || !expanded) return;
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function rotate(event: PointerEvent<HTMLDivElement>): void {
    if (
      !SHIP_PLOT_ROTATION_ENABLED || !expanded || !drag.current ||
      drag.current.pointerId !== event.pointerId
    ) return;
    const horizontal = event.clientX - drag.current.x;
    const vertical = event.clientY - drag.current.y;
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    setOrientation((current) => ({
      pitch: Math.max(-75, Math.min(75, current.pitch - vertical * ROTATION_PER_PIXEL)),
      yaw: current.yaw + horizontal * ROTATION_PER_PIXEL,
    }));
  }

  function endRotation(event: PointerEvent<HTMLDivElement>): void {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function rotateByKeyboard(event: KeyboardEvent<HTMLDivElement>): void {
    if (!SHIP_PLOT_ROTATION_ENABLED) return;
    const turns: Partial<Record<string, { pitch: number; yaw: number }>> = {
      ArrowUp: { pitch: -5, yaw: 0 },
      ArrowDown: { pitch: 5, yaw: 0 },
      ArrowLeft: { pitch: 0, yaw: -5 },
      ArrowRight: { pitch: 0, yaw: 5 },
    };
    if (event.key === 'Home') {
      event.preventDefault();
      setOrientation(DEFAULT_ORIENTATION);
      return;
    }
    const turn = turns[event.key];
    if (!turn) return;
    event.preventDefault();
    setOrientation((current) => ({
      pitch: Math.max(-75, Math.min(75, current.pitch + turn.pitch)),
      yaw: current.yaw + turn.yaw,
    }));
  }

  // #645 N8: an ended role gets no plot; the DRADIS says why, in place of the bare "no local fix" label
  // and, expanded, of the coordinate readout that would only say it is unavailable.
  const withheldReason = positionsWithheld && requireLocalAuthority && !localNavigation;
  // #645 review F2: a taxi passenger reads the plot of the part they stand with, but their console (and so
  // its DRADIS) stays their own role's ship, which that part does not hold. It has no local fix; say so and
  // why, rather than call an empty plot around the console ship a local plot (645-SP-O2).
  const noShip = !viewer;
  const viewerOutsidePlot = !noShip && requireLocalAuthority && !!localNavigation &&
    !localNavigation.ships.some(s => s.shipId === effectiveViewerId && s.fleetGroupId === localNavigation.groupId);
  // #645 review F5: the compact widget gives the reason in short form, clear of Zoom; expanded, in full.
  const viewerName = viewer?.name ?? 'AEGIS';
  const dradisReason = withheldReason
    ? (expanded ? 'No ship positions. Your role no longer serves a ship.' : 'No positions. Your role serves no ship.')
    : noShip
      ? (expanded ? noShipReason?.expanded ?? 'Local fix unavailable. This console has no ship of its own.'
        : noShipReason?.compact ?? 'No local fix. This console has no ship.')
    : viewerOutsidePlot
      ? (expanded ? `Local fix unavailable. The ${viewerName} is not in your part of the fleet.`
        : `No local fix. The ${viewerName} is not in your part of the fleet.`)
      : undefined;
  // #645 review R4 (645-AS-O4): a console DRADIS draws the unknown contact only while it shows its own ship's
  // live position. An ended role's, one whose ship is in another part, and one still without its local fix do not.
  const consoleWithoutOwnFix = aboard && requireLocalAuthority && (!localNavigation || viewerOutsidePlot);
  const viewerOrigin = fleetOriginFor(effectiveViewerId);
  const jumpInProgress = jumpTransitionId === jumpTransition?.id;
  const galacticCoordinate = localNavigation?.ships.find(s => s.shipId === effectiveViewerId && s.fleetGroupId === localNavigation.groupId)?.coordinate ?? (requireLocalAuthority ? 'UNAVAILABLE' : shipGalacticCoordinates[effectiveViewerId] ?? ORIGIN_GALACTIC_COORDINATE);
  const fleetContacts = fleetViewFrom(
    effectiveViewerId,
    capybaraEnabled,
    shipGalacticCoordinates,
    dioneEnabled,
    activeShipIds,
    shipDamage,
  );
  const catalogContacts = fleetContacts.map((ship) => ({
    tag: ship.name.toUpperCase(),
    x: ship.x,
    y: ship.y,
    z: ship.z,
    color: ship.color,
    combatRange: ship.combatRange,
    showCombatRange: ship.showCombatRange,
  }));
  const contacts = jumpInProgress || noShip ? [] : localNavigation
    ? localDradisContacts(effectiveViewerId, localNavigation, shipDamage)
    : requireLocalAuthority ? [] : catalogContacts;
  const attackEnabled = aboard && !jumpInProgress && !noShip && Boolean(ambientSession?.id &&
    localNavigation?.ships.some((ship) => ship.shipId === effectiveViewerId && ship.fleetGroupId === localNavigation.groupId));
  const visibleAttackTargetIds = localNavigation ? contacts.flatMap((contact) =>
    'id' in contact && typeof contact.id === 'string' && contact.id.startsWith('ship:')
      ? [contact.id.slice('ship:'.length)] : []) : [];

  return (
    <div
      className={`ship-plot${aboard ? ' dradis-outline' : ''}${gmLayout ? ' ship-plot--gm gm-dradis__viewport' : ''}`}
      data-aboard={String(aboard)}
      data-expanded={String(expanded)}
      data-rotation-enabled={String(SHIP_PLOT_ROTATION_ENABLED)}
      data-jump-transit={String(jumpInProgress)}
      style={{ '--ship-plot-resize': `${SHIP_PLOT_RESIZE_MS}ms` } as ShipPlotStyle}
    >
      <ContactPlot
        key={`${viewer?.id ?? 'aegis'}-${String(capybaraEnabled)}-${String(dioneEnabled)}${gmLayout ? `-${activeShipIds.join(',')}` : ''}`}
        hostile={hostile}
        placement={gmLayout ? 'inset' : aboard ? 'widget' : 'inset'}
        size="min(92cqi, 92cqb)"
        contacts={contacts}
        // #645 review M1: a DRADIS with no ship draws no contacts, the automatic unknown contact included.
        ambientSession={jumpInProgress || noShip || consoleWithoutOwnFix ? undefined : ambientSession}
        // #645 review F4: an ended role has no ship to centre on, so nothing is marked under the reason.
        centerLabel={withheldReason || noShip ? undefined : viewer.name.toUpperCase()}
        centerDockedCraftTags={localNavigation && !noShip ? localDradisCenterDockedCraftTags(effectiveViewerId, localNavigation) : undefined}
        orientation={orientation}
        origin={viewerOrigin}
      />
      {jumpInProgress && <span
        className="ship-plot__jump-status"
        role="status"
        aria-label="DRADIS contacts lost during FTL transit"
      >
        DRADIS // CONTACTS LOST // FTL TRANSIT
      </span>}
      {aboard ? (
        <>
          <DradisAirspaceTimer phase={turnPhase} />
          {dradisReason ? (
            <span className="ship-plot__withheld-status" role="status">
              {dradisReason}
            </span>
          ) : (
            <span className="ship-plot__label dradis-label" aria-hidden="true">
              {requireLocalAuthority && !localNavigation ? 'DRADIS // LOCAL FIX UNAVAILABLE' : expanded ? 'DRADIS // ORIENTATION LOCKED' : 'DRADIS // LOCAL PLOT'}
            </span>
          )}
          <div className="ship-plot__attack-readout" data-plot-obstacle>
            <WolfAttackDradisPanel
              key={`${ambientSession?.id ?? ''}:${effectiveViewerId}:${localNavigation?.groupId ?? ''}`}
              sessionId={ambientSession?.id}
              visibleTargetIds={visibleAttackTargetIds}
              enabled={attackEnabled}
            />
          </div>
          {expanded ? (
            <>
              {!dradisReason && <span className="ship-plot__galactic-coordinate">
                <span className="ship-plot__galactic-coordinate-label">GALACTIC COORDINATES</span>
                <span className="ship-plot__galactic-coordinate-separator" aria-hidden="true"> // </span>
                <span className="ship-plot__galactic-coordinate-value">
                  <span>{galacticCoordinate}</span>
                </span>
              </span>}
              <div
                className="ship-plot__viewport"
                role={SHIP_PLOT_ROTATION_ENABLED ? 'application' : undefined}
                aria-label={SHIP_PLOT_ROTATION_ENABLED ? 'Rotatable DRADIS display' : undefined}
                tabIndex={SHIP_PLOT_ROTATION_ENABLED ? 0 : undefined}
                onPointerDown={SHIP_PLOT_ROTATION_ENABLED ? beginRotation : undefined}
                onPointerMove={SHIP_PLOT_ROTATION_ENABLED ? rotate : undefined}
                onPointerUp={SHIP_PLOT_ROTATION_ENABLED ? endRotation : undefined}
                onPointerCancel={SHIP_PLOT_ROTATION_ENABLED ? endRotation : undefined}
                onLostPointerCapture={SHIP_PLOT_ROTATION_ENABLED
                  ? () => { drag.current = null; }
                  : undefined}
                onKeyDown={SHIP_PLOT_ROTATION_ENABLED ? rotateByKeyboard : undefined}
              />
              <button
                className="ship-plot__close"
                type="button"
                onClick={() => setExpanded(false)}
              >
                Close DRADIS
              </button>
              {showGmEffects && !noShip && <DradisEffectControls expanded={expanded} viewerShipId={effectiveViewerId} />}
              <GalacticOrientationCompass />
            </>
          ) : (
            <div className="ship-plot__compact-controls">
              <button
                className="ship-plot__toggle"
                type="button"
                ref={zoomButtonRef}
                aria-label="Zoom into DRADIS panel"
                onClick={() => setExpanded(true)}
              >
                Zoom
              </button>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
