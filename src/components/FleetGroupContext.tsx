import { findVessel } from '@/data/ships';
import { fleetPartHeading } from '@/lib/fleetPartName';

interface Props {
  readonly groupId: string;
  readonly currentCoordinate: string;
  readonly vesselIds?: readonly string[] | undefined;
  readonly pursuitValue?: number | undefined;
  /** The ships of the reader's part while the fleet is split; absent for the whole fleet. */
  readonly partShipIds?: readonly string[] | undefined;
}

function vesselLabel(vesselId: string): string {
  const vessel = findVessel(vesselId);
  const label = vessel && 'shortName' in vessel && typeof vessel.shortName === 'string'
    ? vessel.shortName
    : vessel?.name ?? vesselId;
  return label.toUpperCase();
}

export default function FleetGroupContext({
  groupId,
  currentCoordinate,
  vesselIds,
  pursuitValue,
  partShipIds,
}: Props) {
  const roster = vesselIds?.length
    ? vesselIds.map(vesselLabel).join(' // ')
    : 'Roster unavailable';
  const pursuit = pursuitValue === undefined
    ? 'Pursuit unavailable'
    : `${pursuitValue} / 10`;

  return <section
    className="fleet-group-context cic-frame"
    role="region"
    aria-label="Current fleet and location"
    data-fleet-group-id={groupId}
  >
    <header>
      <p className="cic-overline">LOCAL NAVIGATION</p>
      <h3>{fleetPartHeading(partShipIds)}</h3>
    </header>
    <dl>
      <div><dt>Current location</dt><dd>{currentCoordinate}</dd></div>
      <div><dt>Ships travelling with you</dt><dd>{roster}</dd></div>
      <div><dt>Wolf pursuit</dt><dd>{pursuit}</dd></div>
      {/* #645 F3: member copy names the reader's part or the whole fleet, never a fleet group. */}
      <div><dt>Ordinary communications</dt><dd>{partShipIds ? 'Your part of the fleet only' : 'The whole fleet'}</dd></div>
      <div><dt>Map knowledge</dt><dd>Ships travelling with you and your own ship only</dd></div>
    </dl>
  </section>;
}
