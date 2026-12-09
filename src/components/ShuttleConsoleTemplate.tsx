import { Link } from 'react-router-dom';
import { lazy, Suspense, type ComponentType } from 'react';
import { useScrollableTabStop } from '@/hooks/useScrollableTabStop';
import PressConfetti from './PressConfetti';
import PressDispatch from './PressDispatch';
import RoleAssignment from './RoleAssignment';
import RoleConsoleTemplate from './RoleConsoleTemplate';
import { vesselTitleStyle } from './vesselTitleStyle';
import HummingbirdHarvest from './HummingbirdHarvest';
import PhiliaRepairPanel from './PhiliaRepairPanel';
import MacawRepairPanel from './MacawRepairPanel';
import BoaRecyclingPanel from './BoaRecyclingPanel';
import BoaMissionReclamationPanel from './BoaMissionReclamationPanel';
import ChacauRepairPanel from './ChacauRepairPanel';
import AllyRepairPanel from './AllyRepairPanel';
import HighwallMining from './HighwallMining';
import EndeavourResearchPanel from './EndeavourResearchPanel';
import type { ScoutEntitlementId } from '@/lib/scoutRequestAuthority';
import MaliadesPanel from './MaliadesPanel';
import { SHIPS } from '@/data/ships';
import type { Shuttlecraft, ShuttleCapability, ShuttleOperationPhase } from '@/data/vessels/templates';
import type { ShuttleDocking } from '@/types/game';
import type { ShuttleBoardingDefenceNotice, ShuttleControlEntry } from '@/types/game';
import BoardingDefenceNotice from './ShuttleBoardingDefenceNotice';
import ShuttleControl from './ShuttleControl';
import ShuttleControlReview, { type ShuttleControlPreviewSnapshot } from './ShuttleControlReview';
import PermissionedDismantlingPanel from './PermissionedDismantlingPanel';
import WolfRangeSupportActionPanel from './WolfRangeSupportActionPanel';
import type { DismantlingProposalCommand } from '@/lib/permissionedDismantlingService';

const SHUTTLE_CAPABILITIES: Record<ShuttleCapability, { component: ComponentType<{ shuttle: Shuttlecraft }>; placement: 'workspace' | 'instruments' }> = {
  'newspaper-confetti': { component: PressConfetti, placement: 'instruments' },
  'press-dispatches': { component: PressDispatch, placement: 'workspace' },
};
const ScoutRequestControls = lazy(() => import('./ScoutRequestControls'));
const ScoutTaxiCommunicationPanel = lazy(() => import('./ScoutTaxiCommunicationPanel'));
const WolfAttackAftermathActionPanel = lazy(() => import('./WolfAttackAftermathActionPanel'));

function operationPhaseLabel(phase: ShuttleOperationPhase): string {
  if (phase === 'Team') return 'Airspace closed';
  if (phase === 'Coordination') return 'Airspace open';
  return phase;
}

function scoutEntitlementForShuttle(shuttleId: string): ScoutEntitlementId | undefined {
  if (shuttleId === 'starlight' || shuttleId === 'hummingbird' || shuttleId === 'endeavour') {
    return shuttleId;
  }
  return undefined;
}

interface Props {
  readonly shuttle: Shuttlecraft;
  readonly captainName: string;
  readonly canLeave: boolean;
  readonly docking?: ShuttleDocking | undefined;
  readonly fuelled?: boolean;
  /** #645 round 2: where a taxi passenger stands when the session holds none of this craft's state. */
  readonly away?: string | undefined;
  readonly control?: ShuttleControlEntry | undefined;
  /** #596 (risk review S4b): this craft's Security Teams in the current attack's boarding defence. */
  readonly boardingNotice?: ShuttleBoardingDefenceNotice | undefined;
  /** Static UI review data. When set, all live shuttle tools stay unmounted. */
  readonly controlPreview?: ShuttleControlPreviewSnapshot | undefined;
  readonly permissionedDismantling?: {
    readonly sessionId: string;
    readonly currentPlayerUid: string;
    readonly craftId: DismantlingProposalCommand['craftId'];
    readonly targetShipId?: string;
    readonly targetSystems: readonly { readonly id: string; readonly name: string }[];
    readonly damagedSystemIds: readonly string[];
    readonly connection: 'live' | 'connecting' | 'offline';
    readonly canAct: boolean;
  } | undefined;
  readonly returnTo?: {
    readonly to: string;
    readonly label: string;
  } | undefined;
  /** A control that gives up the console's station, kept apart from the return. */
  readonly release?: {
    readonly label: string;
    readonly onClick: () => void;
    readonly busy: boolean;
  } | undefined;
}

/** Every shuttle uses this layout; vessel files supply identity and opt-in equipment. */
export default function ShuttleConsoleTemplate({
  shuttle,
  captainName,
  canLeave,
  docking,
  fuelled = false,
  away,
  control,
  boardingNotice,
  controlPreview,
  permissionedDismantling,
  returnTo,
  release,
}: Props) {
  const instrumentsRail = useScrollableTabStop<HTMLElement>();
  const host = SHIPS.find((ship) => ship.id === docking?.shipId);
  const location = away ? `Unavailable ${away}` : docking ? `Docked // ${host?.name ?? docking.shipId}` : 'In transit';
  const workspaceCapabilities = controlPreview ? [] : shuttle.capabilities.filter(capability => SHUTTLE_CAPABILITIES[capability].placement === 'workspace');
  const instrumentCapabilities = controlPreview ? [] : shuttle.capabilities.filter(capability => SHUTTLE_CAPABILITIES[capability].placement === 'instruments');
  const scoutEntitlementId = scoutEntitlementForShuttle(shuttle.id);
  const aftermathShuttleId: 'macaw' | 'boa' | null = shuttle.id === 'macaw'
    ? 'macaw' : shuttle.id === 'boa' ? 'boa' : null;
  const renderCapability = (capability: ShuttleCapability) => {
    const Capability = SHUTTLE_CAPABILITIES[capability].component;
    return <Capability key={capability} shuttle={shuttle} />;
  };
  return (
    <main
      className={`ship-console ship-console--gameplay shuttle-console ${shuttle.consoleClass ?? ''}`}
      data-console-kind="shuttlecraft"
    >
      {shuttle.mark && <div className="shuttle-console__mark" aria-hidden="true">{shuttle.mark}</div>}
      <section className="ship-console__identity" aria-labelledby="shuttle-name">
        {returnTo && (
          <Link className="ship-console__back cic-text-button" to={returnTo.to} aria-label={returnTo.label}>{returnTo.label}</Link>
        )}
        {release && !controlPreview && (
          <button
            className="ship-console__back ship-console__release cic-text-button"
            type="button"
            aria-label={release.label}
            disabled={release.busy}
            onClick={release.onClick}
          >
            {release.label}
          </button>
        )}
        {canLeave && (
          <Link className="ship-console__back cic-text-button" to="/console" aria-label="Leave shuttle">Leave shuttle</Link>
        )}
        <p className="ship-console__nation">{shuttle.operator} // {shuttle.operatorShort}</p>
        <h1 className="ship-console__name" id="shuttle-name" style={vesselTitleStyle(shuttle.consoleName)}>{shuttle.consoleName}</h1>
        <p className="ship-console__type">{shuttle.vesselType}</p>
        <p className="ship-console__description">{shuttle.description}</p>
        <RoleAssignment value={`${captainName} // Captain`} />
        <RoleConsoleTemplate label={`${captainName} console`}
          eyebrow={`${shuttle.shortName} // ${captainName}`}
          title={`${shuttle.shortName} operations`}
          className="shuttle-console__workspace"
          telemetry={<>
            <div><dt>Shuttle location</dt><dd>{location}</dd></div>
            <div><dt>Fuel state</dt><dd>{away ? `Unavailable ${away}` : fuelled ? 'Fuelled this cycle' : 'Unfuelled'}</dd></div>
            {shuttle.cargoTransfer && <div><dt>Cargo transfer</dt><dd>{shuttle.cargoTransfer}</dd></div>}
          </>}>
          <div className="console-workspace__status">
            <p>Printed shuttle procedures // Resolve outcomes with the facilitator and crew</p>
          </div>
          {!controlPreview && boardingNotice && <BoardingDefenceNotice notice={boardingNotice} />}
          {shuttle.operations.length > 0 && <section className="console-workspace__section"
            aria-label={`${shuttle.shortName} operational procedures`}>
            <div className="aegis-system-grid">
              {shuttle.operations.map((operation) => <article className="aegis-system cic-frame"
                key={`${operation.phase}-${operation.name}`}>
                <p>{operationPhaseLabel(operation.phase)}</p>
                <h3>{operation.name}</h3>
                <p>{operation.surfaceEffect ?? operation.effect}</p>
              </article>)}
            </div>
          </section>}
          {workspaceCapabilities.map(renderCapability)}
          {!controlPreview && scoutEntitlementId && <Suspense fallback={<p className="console-workspace__status">Loading scouting request controls…</p>}>
            <ScoutRequestControls key={scoutEntitlementId} entitlementId={scoutEntitlementId} />
          </Suspense>}
          {!controlPreview && control && (shuttle.id === 'starlight' || shuttle.id === 'hummingbird') &&
            <Suspense fallback={<p className="console-workspace__status">Loading scout taxi courier…</p>}>
              <ScoutTaxiCommunicationPanel shuttleId={shuttle.id === 'starlight' ? 'starlight' : 'hummingbird'} control={control} />
            </Suspense>}
          {!controlPreview && shuttle.id === 'endeavour' && control?.shuttleId === 'endeavour' &&
            <EndeavourResearchPanel control={control} />}
          {controlPreview ? <ShuttleControlReview snapshot={controlPreview} /> :
            control && <ShuttleControl control={control} />}
          {!controlPreview && shuttle.id === 'philia' && control &&
            <PhiliaRepairPanel control={control} docking={docking} fuelled={fuelled} />}
          {!controlPreview && permissionedDismantling && (
            <PermissionedDismantlingPanel mode="proposer" {...permissionedDismantling} />
          )}
          {!controlPreview && shuttle.id === 'macaw' && control &&
            <MacawRepairPanel control={control} docking={docking} fuelled={fuelled}
              hostName={host?.name} hostSystems={host?.systems} />}
          {!controlPreview && shuttle.id === 'boa' && control &&
            <BoaMissionReclamationPanel control={control} docking={docking} />}
          {!controlPreview && shuttle.id === 'boa' && control &&
            <BoaRecyclingPanel control={control} docking={docking} fuelled={fuelled}
              hostName={host?.name} />}
          {!controlPreview && control && aftermathShuttleId && (
            <Suspense fallback={<p className="console-workspace__status" role="status">
              Loading Scrap collection controls…
            </p>}>
              <WolfAttackAftermathActionPanel operator={{ shuttleId: aftermathShuttleId }} />
            </Suspense>
          )}
          {!controlPreview && (shuttle.id === 'highwall' || shuttle.id === 'boa') &&
            (['long-range', 'medium-range', 'short-range'] as const).map((range) => (
              <WolfRangeSupportActionPanel key={`${shuttle.id}-${range}`}
                sourceId={shuttle.id === 'highwall' ? 'highwall' : 'boa'} range={range} />
            ))}
          {!controlPreview && shuttle.id === 'chacau' && control &&
            <ChacauRepairPanel control={control} docking={docking} fuelled={fuelled} />}
          {!controlPreview && shuttle.id === 'ally' && control &&
            <AllyRepairPanel control={control} docking={docking} fuelled={fuelled} />}
          {!controlPreview && shuttle.id === 'maliades' && control &&
            <MaliadesPanel control={control} docking={docking} fuelled={fuelled} />}
          {!controlPreview && shuttle.id === 'highwall' && <HighwallMining control={control} docking={docking} fuelled={fuelled} away={away} />}
          {!controlPreview && shuttle.id === 'hummingbird' && <HummingbirdHarvest docking={docking} fuelled={fuelled} />}
        </RoleConsoleTemplate>
      </section>

      {/* #655 mn3: on a desktop with enlarged text the rail scrolls on its own, so it takes
          keyboard focus (Safari's Option-Tab skips a scroller that does not); #617: only there. */}
      <aside className="ship-console__instruments" ref={instrumentsRail.ref} tabIndex={instrumentsRail.tabIndex}
        aria-label={`${shuttle.consoleName} instruments`}>
        <section className="ship-shuttlebay shuttle-console__systems cic-frame" aria-label="Shuttle systems">
          <p className="ship-shuttlebay__eyebrow">Navigation // live position</p>
          <h2>Shuttle status</h2>
          <p className="shuttle-console__position">
            Shuttle location // {location}
          </p>
        </section>

        {instrumentCapabilities.map(renderCapability)}
      </aside>
    </main>
  );
}
