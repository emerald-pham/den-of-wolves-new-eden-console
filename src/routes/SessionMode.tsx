import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  selectGmAccessAuthenticated,
  selectIsGm,
  useSessionStore,
  type ConsoleMode,
} from '@/store/useSessionStore';
import { SHIPS, SHIP_ORIGIN_LABELS, VOYAGE_33_0, type ShipOrigin } from '@/data/ships';
import { activeFleetShipIds, rolesForShip } from '@/data/roles';
import { DEFAULT_ACTIVE_ROLE_IDS, CONSOLE_ROLES } from '@/data/roles';
import ShuttleConsole from '@/routes/ShuttleConsole';
import { isJointEngineeringRoleAvailable } from '@/data/rolePresets';
import type { GameSession, Player, RoleBrief, Seat, Voyage33Admission } from '@/types/game';
import { replacementRoleFor } from '@/data/replacementRoles';
import CandidateRevealPanel from '@/components/CandidateRevealPanel';
import { markDeliberateStationChoice } from '@/lib/stationReselect';
import { shipActionClosureFor } from '@/lib/shipActionClosures';
import { awaitsFleetPlacement } from '@/lib/fleetPart';
import { pressHolderBriefRoleId } from '@/lib/pressHolderBrief';
import EscapeRepairNotice from '@/components/EscapeRepairNotice';

/** The server's own refusal while a member waits to be placed (#654). */
const PRESS_HELD_REASON = 'Press opens once the facilitator places you in your part of the fleet.';
/** Why a member held for placement during a split fleet sees no part's broadcasts (#654). */
const HELD_FOR_PLACEMENT_STATUS = 'The fleet is split. The facilitator will place you with a ship and give you a role. ' +
  'Until then you hear no part\u2019s broadcasts.';

const MODE_LABELS: Record<ConsoleMode, string> = {
  gm: 'GM',
  console: 'Roles',
  press: 'Press',
};

export default function SessionMode({ mode }: { mode: ConsoleMode }) {
  const session = useSessionStore((state) => state.session);
  const me = useSessionStore((state) => state.me);
  const seats = useSessionStore((state) => state.seats);
  const roleBrief = useSessionStore((state) => state.roleBrief);
  const selectedMode = useSessionStore((state) => state.mode);
  const sessionSnapshotFreshness = useSessionStore((state) => state.sessionSnapshotFreshness);
  const isGm = useSessionStore(selectIsGm);
  const gmAccessAuthenticated = useSessionStore(selectGmAccessAuthenticated);
  const setMode = useSessionStore((state) => state.setMode);

  useEffect(() => {
    if (mode === 'console' && selectedMode !== 'console') setMode('console');
  }, [mode, selectedMode, setMode]);

  if (!session || !me) return <Navigate to="/" replace />;
  if (mode === 'gm' && !isGm) return <Navigate to="/console" replace />;
  const modeIsValid = mode === 'console' || selectedMode === mode ||
    (mode === 'press' && selectedMode === 'console');
  if (!modeIsValid) return <Navigate to="/console" replace />;
  if (mode === 'press' && session.pressEnabled === false) {
    return <Navigate to="/console" replace />;
  }

  if (mode === 'console') {
    const escape = me.role === 'player' ? me.escapeState : undefined;
    return (
      <FleetRoster
        {...(escape ? { escapeNotice: {
          shipName: escape.shipId.toUpperCase(),
          lostInNebula: shipActionClosureFor(session, escape.shipId)?.reason === 'lost-in-nebula',
          pending: escape.status === 'pending',
        } } : {})}
        session={session}
        player={me}
        sessionName={session.name}
        capybaraEnabled={session.capybaraEnabled !== false}
        dioneEnabled={session.dioneEnabled !== false}
        pressEnabled={session.pressEnabled !== false}
        pressClaimed={session.pressClaimed === true}
        pressHeldForPlacement={awaitsFleetPlacement(session, me)}
        activeRoleIds={session.activeRoleIds ?? DEFAULT_ACTIVE_ROLE_IDS}
        {...(session.activeVesselIds === undefined ? {} : { activeVesselIds: session.activeVesselIds })}
        {...(session.admittedVesselIds === undefined ? {} : { admittedVesselIds: session.admittedVesselIds })}
        {...(session.voyage33Admission === undefined ? {} : { voyage33Admission: session.voyage33Admission })}
        isGm={isGm}
        sessionSnapshotFreshness={sessionSnapshotFreshness}
        seats={seats}
        viewerUid={me.uid}
        activeConsoleRoleId={me.activeConsoleRoleId ?? null}
        replacementRoleId={me.replacementRoleId ?? null}
        gmJoinAvailable={gmAccessAuthenticated && !isGm}
        roleBrief={session.id === me.sessionId && roleBrief?.assignmentUid === me.uid &&
          (roleBrief.roleId === me.replacementRoleId || roleBrief.roleId === me.assignedRoleId ||
            roleBrief.roleId === pressHolderBriefRoleId(me))
          ? roleBrief
          : null}
      />
    );
  }

  if (mode === 'press') {
    // #645 (from #654): a member held for placement cannot take the Press; typing its route shows the same
    // closed card as the role screen, with the reason, rather than a console the server would refuse.
    if (awaitsFleetPlacement(session, me)) {
      return (
        <main className="session-mode">
          <div className="session-mode__panel cic-frame">
            <Link className="session-mode__back cic-text-button" to="/console">
              Back to stations
            </Link>
            <p className="eyebrow">{session.name}</p>
            <h1 className="role-select__title">Press</h1>
            <div className="role-select__grid">
              <HeldPressCard />
            </div>
          </div>
        </main>
      );
    }
    return <ShuttleConsole shuttleId="snn-press-shuttle" />;
  }

  return (
    <main className="session-mode">
      <div className="session-mode__panel cic-frame">
        <Link className="session-mode__back cic-text-button" to="/console">
          Back to stations
        </Link>
        <p className="eyebrow">{session.name}</p>
        <h1 className="role-select__title">{MODE_LABELS[mode]} connected</h1>
        <p className="role-select__lede">
          Session {session.joinCode} is ready on this device.
        </p>
      </div>
    </main>
  );
}

/** The Press card while the member waits to be placed in a part of a split fleet (#654). */
function HeldPressCard() {
  return (
    <button
      type="button"
      className="role-card role-card--held cic-frame"
      disabled
      aria-label="Press Officer"
      aria-describedby="press-held-reason"
    >
      <span className="role-card__name">Press Officer</span>
      <span className="role-card__description">
        SNN // Unaffiliated Independent Press Shuttle
      </span>
      <span className="role-card__reason" id="press-held-reason">{PRESS_HELD_REASON}</span>
      <span className="role-card__status">AWAITING PLACEMENT</span>
    </button>
  );
}

const FLEET_GROUPS: readonly { origin: ShipOrigin; label: string }[] = [
  { origin: 'earth', label: SHIP_ORIGIN_LABELS.earth },
  { origin: 'colonies', label: SHIP_ORIGIN_LABELS.colonies },
];

export function FleetRoster({
  sessionName,
  session,
  player,
  capybaraEnabled,
  dioneEnabled,
  pressEnabled,
  pressClaimed,
  pressHeldForPlacement = false,
  activeRoleIds,
  activeVesselIds,
  admittedVesselIds,
  voyage33Admission,
  isGm,
  gmJoinAvailable = false,
  sessionSnapshotFreshness,
  seats,
  viewerUid,
  activeConsoleRoleId,
  replacementRoleId,
  roleBrief = null,
  escapeNotice,
}: {
  session: Pick<GameSession, 'phase' | 'currentGroupCandidateReveals'>;
  player: Pick<Player, 'role' | 'fleetGroupId'>;
  sessionName: string;
  capybaraEnabled: boolean;
  dioneEnabled: boolean;
  pressEnabled: boolean;
  pressClaimed: boolean;
  /** A member held for placement during a split fleet cannot take Press yet (#654). */
  pressHeldForPlacement?: boolean;
  activeRoleIds: readonly string[];
  activeVesselIds?: readonly string[];
  admittedVesselIds?: readonly string[];
  voyage33Admission?: Voyage33Admission;
  isGm: boolean;
  gmJoinAvailable?: boolean;
  sessionSnapshotFreshness: 'unknown' | 'cache' | 'server';
  seats: readonly Seat[];
  viewerUid: string;
  activeConsoleRoleId: string | null;
  replacementRoleId: string | null;
  roleBrief?: RoleBrief | null;
  /** An escaping player may read Roles; this points them back to the step that leaves their ship. */
  escapeNotice?: { shipName: string; lostInNebula: boolean; pending: boolean };
}) {
  const [query, setQuery] = useState('');
  const active = new Set(activeRoleIds);
  const activeShips = new Set(activeFleetShipIds(activeRoleIds, activeVesselIds));
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const unionRoles = CONSOLE_ROLES.filter(
    (role) => role.shipId === 'joint-engineering-union' &&
      isJointEngineeringRoleAvailable(activeRoleIds, role.id),
  );
  const visibleUnionRoles = unionRoles.filter((role) => matchesConsoleSearch(
    normalizedQuery,
    'Joint Engineering Union',
    role.name,
  ));
  const showPress = !normalizedQuery || matchesConsoleSearch(
    normalizedQuery,
    'SNN Press Shuttle',
    'Press Officer',
  );
  const voyage33Admitted = admittedVesselIds?.includes(VOYAGE_33_0.id) &&
    voyage33Admission?.id === VOYAGE_33_0.id &&
    matchesConsoleSearch(normalizedQuery, VOYAGE_33_0.name, VOYAGE_33_0.nation, VOYAGE_33_0.description);
  const replacementRole = replacementRoleId ? replacementRoleFor(replacementRoleId) : undefined;
  const visibleReplacementRole = !isGm && activeConsoleRoleId === null &&
    replacementRole?.kind === 'role' && matchesConsoleSearch(
    normalizedQuery,
    replacementRole.name,
    replacementRole.vesselName,
    'replacement',
  ) ? replacementRole : undefined;
  return (
    <main className="fleet-roster" onClickCapture={markDeliberateStationChoice}>
      <header className="fleet-roster__header">
        {gmJoinAvailable && (
          <Link
            className="session-mode__back cic-text-button"
            to="/roles"
            state={{ intent: 'gm-join' }}
          >
            GM join
          </Link>
        )}
        <p className="eyebrow">{sessionName}</p>
        <h1 className="role-select__title">Stations and consoles</h1>
        <p className="role-select__lede">Choose, enter, or view a station.</p>
        <EscapeRepairNotice />
        {pressHeldForPlacement && (
          // Table parity (A2): the held member's ticker and roster are empty by design (#654).
          <p className="fleet-roster__held cic-frame" role="status" aria-label="Awaiting placement">
            {HELD_FOR_PLACEMENT_STATUS}
          </p>
        )}
        <label className="fleet-roster__filter">
          Filter consoles
          <input
            type="search"
            value={query}
            placeholder="Search ship or console"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </header>

      {escapeNotice && (
        <section className="role-brief-link cic-frame" aria-label="Your ship">
          <div>
            <p className="eyebrow">{escapeNotice.lostInNebula ? 'Lost ship' : 'Escape state'}</p>
            <h2>{escapeNotice.shipName} {escapeNotice.lostInNebula ? 'lost in the Deep Nebula' : 'destroyed'}</h2>
            <p>{escapeNotice.pending
              ? escapeNotice.lostInNebula
                ? 'Leave the lost ship\u2019s consoles from the escape screen.'
                : 'Flee the destroyed ship from the escape screen.'
              : 'Awaiting facilitator reassignment.'}</p>
          </div>
          <Link className="cic-action-button" to="/escape">Open the escape screen</Link>
        </section>
      )}

      {roleBrief && (
        <section className="role-brief-link cic-frame" aria-label="Your private casting assignment">
          <div>
            <p className="eyebrow">Private assignment</p>
            <h2>{roleBrief.roleName}</h2>
            <p>Ship // {roleBrief.vesselName}</p>
            <p>Device mode // Player console</p>
            <p>Allowed route // Private role brief</p>
          </div>
          <Link className="cic-action-button" to="/brief">Open private brief</Link>
        </section>
      )}

      <CandidateRevealPanel session={session} player={player} sessionSnapshotFreshness={sessionSnapshotFreshness} />

      <section className="fleet-group" aria-labelledby="independent-roles">
        <h2 className="fleet-group__title" id="independent-roles">Independent stations</h2>
        <div className="role-select__grid">
          {visibleReplacementRole && <Link
            className="role-card cic-frame"
            to={`/replacement/${visibleReplacementRole.id}`}
            aria-label={visibleReplacementRole.name}
          >
            <span className="role-card__name">{visibleReplacementRole.name}</span>
            <span className="role-card__description">
              {visibleReplacementRole.vesselName} // facilitator reassignment
            </span>
            <span className="role-card__status">ASSIGNED TO YOU</span>
          </Link>}
          {isGm && <Link
            className="role-card cic-frame"
            to="/gm"
            aria-label="GM Console"
          >
            <span className="role-card__name">GM Console</span>
            <span className="role-card__description">Session controls and fleet oversight</span>
          </Link>}
          {pressEnabled && showPress && pressHeldForPlacement && <HeldPressCard />}
          {pressEnabled && showPress && !pressHeldForPlacement && <Link
            className="role-card cic-frame"
            to="/press"
            aria-label="Press Officer"
          >
            <span className="role-card__name">Press Officer</span>
            <span className="role-card__description">
              SNN // Unaffiliated Independent Press Shuttle
            </span>
            <span className="role-card__status">
              {activeConsoleRoleId === 'press-officer' ? 'HELD BY YOU' : pressClaimed ? 'CLAIMED // READ-ONLY' : 'OPEN'}
            </span>
          </Link>}
          {visibleUnionRoles.map((role) => (
            <Link
              className="role-card cic-frame"
              to={`/union/roles/${role.id}`}
              aria-label={role.name}
              key={role.id}
            >
              <span className="role-card__name">{role.name}</span>
              <span className="role-card__description">Joint Engineering Union</span>
              <span className="role-card__status">{consoleStatus(role.id, seats, viewerUid, activeConsoleRoleId)}</span>
            </Link>
          ))}
        </div>
      </section>

      {FLEET_GROUPS.map(({ origin, label }) => (
        <section className="fleet-group" aria-labelledby={`fleet-${origin}`} key={origin}>
          <h2 className="fleet-group__title" id={`fleet-${origin}`}>{label}</h2>
          <div className="fleet-group__grid">
            {SHIPS.filter((ship) =>
              ship.origin === origin &&
              activeShips.has(ship.id) &&
              (capybaraEnabled || ship.id !== 'capybara') &&
              (dioneEnabled || ship.id !== 'dione') &&
              (isGm || rolesForShip(ship.id).some((role) => active.has(role.id))))
              .map((ship) => {
                const roles = rolesForShip(ship.id).filter((role) => isGm || active.has(role.id));
                const visibleRoles = roles.filter((role) => matchesConsoleSearch(
                  normalizedQuery,
                  ship.name,
                  ship.nation,
                  role.name,
                ));
                if (visibleRoles.length === 0) return null;
                return (
                  <article
                    className={`fleet-card fleet-card--${ship.id} cic-frame`}
                    aria-label={ship.name}
                    key={ship.id}
                  >
                    <Link
                      className="fleet-card__link"
                      to={rolesForShip(ship.id).length > 0 ? `/ships/${ship.id}/roles` : `/ships/${ship.id}`}
                      aria-label={`View ${ship.name} station overview`}
                    >
                      <img
                        className="fleet-card__flag"
                        src={ship.flag}
                        alt={`${ship.nation} flag`}
                        data-shared-flag={ship.id}
                      />
                      <span className="fleet-card__content">
                        <span className="fleet-card__nation">{ship.nationShort} // {ship.vesselType}</span>
                        <span className="fleet-card__name">{ship.name}</span>
                        <span className="fleet-card__description">{ship.description}</span>
                        <span className="fleet-card__action">View station overview</span>
                      </span>
                    </Link>
                    <div className="fleet-card__console-list" aria-label={`${ship.name} console catalog`}>
                      {visibleRoles.map((role) => {
                        const status = consoleStatus(role.id, seats, viewerUid, activeConsoleRoleId);
                        return (
                          <Link
                            className="fleet-card__console-link"
                            to={`/ships/${ship.id}/roles/${role.id}`}
                            aria-label={`${ship.name} // ${role.name} // ${status}`}
                            key={role.id}
                          >
                            <span>{role.name}</span>
                            <span className="fleet-card__console-status">{status}</span>
                          </Link>
                        );
                      })}
                    </div>
                  </article>
                );
              })}
          </div>
        </section>
      ))}

      {voyage33Admitted && (
        <section className="fleet-group" aria-labelledby="admitted-vessels">
          <h2 className="fleet-group__title" id="admitted-vessels">Admitted vessels</h2>
          <div className="fleet-group__grid">
            <article className="fleet-card fleet-card--voyage-33-0 cic-frame" aria-label={VOYAGE_33_0.name}>
              <div className="fleet-card__link">
                <img
                  className="fleet-card__flag"
                  src={VOYAGE_33_0.flag}
                  alt={`${VOYAGE_33_0.nation} flag`}
                  data-shared-flag={VOYAGE_33_0.id}
                />
                <span className="fleet-card__content">
                  <span className="fleet-card__nation">{VOYAGE_33_0.nationShort} // {VOYAGE_33_0.vesselType}</span>
                  <span className="fleet-card__name">{VOYAGE_33_0.name}</span>
                  <span className="fleet-card__description">{VOYAGE_33_0.description}</span>
                  <span className="fleet-card__description">
                    {voyage33Admission.population.toLocaleString()} survivors // unrest {voyage33Admission.unrest}
                  </span>
                  <span className="fleet-card__description">
                    Host docking required // maintenance steps {voyage33Admission.commitments.maintenanceSteps[0]}–
                    {voyage33Admission.commitments.maintenanceSteps.at(-1)}
                    // max {voyage33Admission.commitments.maxConsoleCharges} console charge
                  </span>
                  <span className="fleet-card__description">Host assignment pending</span>
                </span>
              </div>
            </article>
          </div>
        </section>
      )}
    </main>
  );
}

function consoleStatus(
  roleId: string,
  seats: readonly Seat[],
  viewerUid: string,
  activeConsoleRoleId: string | null,
): 'OPEN' | 'HELD BY YOU' | 'CLAIMED // READ-ONLY' {
  const seat = seats.find((candidate) => (candidate.roleId ?? candidate.id) === roleId);
  if (!seat) return activeConsoleRoleId === roleId ? 'HELD BY YOU' : 'OPEN';
  if (seat.holderUid === viewerUid) return 'HELD BY YOU';
  if (seat.status === 'open') return 'OPEN';
  return 'CLAIMED // READ-ONLY';
}

function matchesConsoleSearch(query: string, ...terms: string[]): boolean {
  if (!query) return true;
  const haystack = terms.join(' ').toLocaleLowerCase();
  return query.split(/\s+/).every((token) => haystack.includes(token));
}
