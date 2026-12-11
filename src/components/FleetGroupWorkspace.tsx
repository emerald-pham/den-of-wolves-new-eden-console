import { useEffect, useRef, useState } from 'react';
import { selectResumingLiveView, useSessionStore } from '@/store/useSessionStore';
import { readerFleetPartShipIds } from '@/lib/fleetPart';
import { fleetGroupPartName, fleetGroupPartPhrase } from '@/lib/fleetPartName';
import { subscribeConnectedPlayers, subscribeSessionPlayers } from '@/lib/firestore';
import { createCurrentFleetGroupActions, type FleetGroupNavigationProjection, type FleetGroupNote, type FleetPartitionRetiredArrival,
  type FleetTaxiShuttleId } from '@/lib/fleetGroupService';
import { isServerAnsweredGroupFailure } from '@/lib/serverAnsweredGroupFailure';
import type { Player } from '@/types/game';
import FleetGroupPanel from './FleetGroupPanel';
import { hasEndedRole } from '../../functions/src/endedRole';
import { useCommandClient } from '@/lib/commandClientContext';
import { caughtErrorMessage, CommandFailure } from '@/lib/commandClient';
import { projectionNamesVisitedShip } from '@/lib/sessionReconciliation';
import {
  ClientGuardError, isUncertainGroupAction, isUnconfirmedGroupAction, pendingUncertainActionText,
} from '@/lib/clientGuardError';
import { vesselName } from '@/lib/personName';

const TAXI_SHUTTLES = {
  starlight: { ownerRoleId: 'wing-commander', anchorShipId: 'aegis' },
  hummingbird: { ownerRoleId: 'quellon-explorer', anchorShipId: 'quellon' },
} as const;

/**
 * #623: a plot read refused because the member's navigation revision had not
 * caught up (the server's failed-precondition), because the service was
 * temporarily unavailable, or because the member's budget was spent (429) is
 * sampled again on its own, within this bounded budget.
 */
const NAVIGATION_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;
const NAVIGATION_RETRY_AFTER_CAP_MS = 30_000;
function navigationRetryDelay(error: unknown, attempt: number): number | undefined {
  const delay = NAVIGATION_RETRY_DELAYS_MS[attempt];
  if (delay === undefined || !(error instanceof CommandFailure)) return undefined;
  // A temporarily unavailable read (a transient service error, or the limiter's
  // invalid-window refusal) is retried quietly too (#623 D5-5, D5-7).
  if (error.error.kind === 'conflict' || error.error.kind === 'stale-revision' ||
      error.error.kind === 'unavailable-service') return delay;
  if (error.error.kind !== 'rate-limited') return undefined;
  return Math.max(delay, Math.min(NAVIGATION_RETRY_AFTER_CAP_MS, (error.error.retryAfterSeconds ?? 0) * 1_000));
}

/**
 * #620: a confirmed partition names each pending mission arrival it retired,
 * why, and what happened to a Boa choice on it. Facilitator copy: it names each
 * part by its ships as they stood when the facilitator confirmed (#645), never
 * by its group id. The Recycler's chosen task is not shown here.
 */
function retiredArrivalNotice(arrival: FleetPartitionRetiredArrival, partPhrase: (groupId: string) => string): string {
  // An every-cycle site is closed for this cycle only; a started mission credits the part that started it.
  const thisCycle = /-cycle-\d+$/.test(arrival.keptOpportunityId) ? ' this cycle' : '';
  const startedBy = /^arrival-(fleet-[1-9][0-9]*)-/.exec(arrival.keptOpportunityId)?.[1] ?? arrival.groupId;
  const reason = arrival.reason === 'group-holds-arrival'
    ? `${partPhrase(arrival.groupId)} already holds an arrival there, so the regrouped fleet keeps one away mission at this system${thisCycle}.`
    : `${partPhrase(startedBy)} already started this system’s away mission, so no second one is dealt${thisCycle}.`;
  const pick = arrival.boaPick === 'carried' ? ' The Boa Recycler’s pending Boa choice moved to the kept arrival.'
    : arrival.boaPick === 'cleared' ? ' The Boa Recycler’s pending Boa choice was cleared; the Recycler is told why only ' +
      `while Boa is with ${partPhrase(arrival.groupId)} at this system.` : '';
  return `Away mission arrival at ${arrival.coordinate} (${arrival.siteName}), ` +
    `from the ${vesselName(arrival.sourceShipId).toUpperCase()}, was retired: ${reason}${pick}`;
}

/**
 * Member wording (docs/PLAYER_COPY_LEXICON.md): the shared connection is the fleet link. The server may have
 * committed the note before its reply was lost, so the outcome is stated as uncertain (#666 review B1).
 */
const NOTE_MAY_NOT_BE_SENT = 'Note may not have been sent: the fleet link dropped. Press Send note again once reconnected; ' +
  'it will not post twice.';
/**
 * The same outcome on a live panel, where the link held but the note's reply was lost (#666 review R2-3). The line
 * names the member's own note, so it cannot read as another member's reply (0.6.2 review N8).
 */
const NOTE_REPLY_LOST = 'Note may not have been sent: the fleet link dropped before your note was confirmed. ' +
  'Press Send note again; it will not post twice.';
/** A reply came back but did not confirm the note; its attempt is kept, so the resend replays it (0.6.2 review N9). */
const NOTE_NOT_CONFIRMED = 'Note may not have been sent: the fleet link could not confirm it. ' +
  'Press Send note again; it will not post twice.';
/**
 * The server answered the note with a failure that is never a refusal (#666 0.6.2 review N10, as the relay's R2-c): the
 * link held, so the line does not blame it, and it promises nothing about posting twice. The attempt is kept by this
 * panel, so a retry here replays the same request; leaving the console ends it.
 */
const NOTE_SERVER_FAILED = 'Note may not have been sent: the server reported a problem. ' +
  'Your draft is kept; press Send note again to retry it.';
/**
 * While a note that may not have been sent is kept, the service sends only that exact note again, so it cannot post
 * twice. A different draft is refused; this names the kept note instead of the service's developer line (R2-3). The
 * quote ends the line, so a note with no closing punctuation does not run on into the next sentence (N8).
 */
function keptNoteNotice(text: string): string {
  return `Your last note may not have been sent. Send it again unchanged before a new note; it will not post twice. It read: “${text}”`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export default function FleetGroupWorkspace() {
  const session = useSessionStore(state => state.session);
  const me = useSessionStore(state => state.me);
  const connection = useSessionStore(state => state.connection);
  const freshness = useSessionStore(state => state.sessionSnapshotFreshness);
  const gm = useSessionStore(state => state.gmInstance);
  const seats = useSessionStore(state => state.seats);
  const resumingLiveView = useSessionStore(selectResumingLiveView);
  const eligible = !!session && !!me && me.sessionId === session.id && session.phase === 'active' && !!me.fleetGroupId;
  const ready = eligible && connection === 'live' && freshness === 'server';
  // A mid-split joiner with no role, seat or console is held for placement and
  // refused notes, plot and roster (#654). Placement often keeps their group id,
  // so the held state is part of the key that reloads them (as in AppHeader).
  const heldForPlacement = session?.fleetPartitionRevision !== undefined &&
    me?.role === 'player' && typeof me.assignedRoleId !== 'string' && me.replacementRoleId == null &&
    typeof me.seatId !== 'string' && typeof me.activeConsoleRoleId !== 'string';
  // #645 S3: an ended role no longer serves a ship, so the server withholds the part's positions; the
  // panel says why and asks for none. A re-role ends it, so it is part of the key that reloads them.
  const endedRole = me?.role === 'player' &&
    hasEndedRole({ replacementStatus: me.replacementStatus, replacementRoleId: me.replacementRoleId });
  const audience = `${session?.id}/${me?.uid}/${me?.fleetGroupId}/${gm?.id}`;
  const audienceKey = `${audience}/${heldForPlacement}/${endedRole}`;
  // A return to the tab resumes the live view this panel was showing (#666).
  // Until the reply the view is unverified, so the panel stays mounted for the
  // same audience with its notes, draft and focus, but holds its commands. Any
  // other loss of the live view (offline, a changed audience) still removes it.
  const lastReadyAudience = useRef<string | null>(null);
  if (ready) lastReadyAudience.current = audienceKey;
  else if (!resumingLiveView) lastReadyAudience.current = null;
  const held = !ready && eligible && resumingLiveView && lastReadyAudience.current === audienceKey;
  const shown = ready || held;
  const key = `${audienceKey}/${shown}`;
  const activeKey = useRef(key); activeKey.current = key;
  const shownNow = useRef(shown); shownNow.current = shown;
  // A committed note's draft belongs to its audience, whether or not the panel is shown when the reply lands (#666 R2-2).
  // The audience, not the audience key: a role ending or a placement change keeps the draft, so it keeps this too (N1).
  const activeAudience = useRef(audience); activeAudience.current = audience;
  // A command's reply can land while the panel is held (#666 review S1). Its closure predates the hold,
  // so it reads the current held state here.
  const heldNow = useRef(held); heldNow.current = held;
  // A note that committed while the panel was hidden says so when the panel returns for its audience (#666).
  const sentWhileHidden = useRef<string | null>(null);
  const { transport } = useCommandClient();
  // The actions belong to the audience, not to whether the panel is shown: an uncertain note keeps its attempt and
  // request id while the panel hides for an offline spell, so a resend after reconnecting replays it (#666 review B1).
  // The service refuses to replay an attempt into another audience, or without a live, fresh view. A ref holds them,
  // not `useMemo`, whose cache React may discard: the replay needs this lifetime as a guarantee (#666 review R2-6).
  // They live as long as the draft, which is kept per audience: a role ending or a placement change keeps a kept
  // note's attempt with its draft, so the resend cannot post it twice (#666 0.6.2 review N1).
  const actionsFor = useRef<{ audience: string; transport: typeof transport;
    actions: ReturnType<typeof createCurrentFleetGroupActions> } | null>(null);
  if (actionsFor.current?.audience !== audience || actionsFor.current.transport !== transport) {
    actionsFor.current = { audience, transport, actions: createCurrentFleetGroupActions(transport) };
  }
  const actions = actionsFor.current.actions;
  const [loaded, setLoaded] = useState<{ key: string; notes: readonly FleetGroupNote[] } | null>(null);
  const [loadedNavigation, setLoadedNavigation] = useState<{ key: string; projection: FleetGroupNavigationProjection } | null>(null);
  const [connectedPlayers, setConnectedPlayers] = useState<readonly Player[]>([]);
  const [facilitatorRoster, setFacilitatorRoster] = useState<readonly Player[]>([]);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  // Where the notice belongs: after the note controls ('pressed' when it answers the member's own press, which the
  // panel brings into view), or after the fleet tools whose action it answers (typography N2, #666).
  const [noticeAt, setNoticeAt] = useState<'notes' | 'pressed' | 'tools'>('notes');
  // #623: the plot belongs to one committed navigation and fleet membership
  // revision. A jump moves the revision, so the pre-jump plot stops being
  // presented as current and a fresh sample is read.
  const readsNavigation = shown && me?.role === 'player' && !endedRole;
  const navigationKey = `${key}/${session?.playerDiscovery?.revision}/${session?.fleetPartitionRevision}`;
  const [navigationRefresh, setNavigationRefresh] = useState(0);
  const [navigationNotice, setNavigationNotice] = useState('');
  useEffect(() => {
    let current = true; setLoaded(null); setLoadedNavigation(null); setBusy(false); setConnectedPlayers([]);
    setNotice(shown && sentWhileHidden.current === audience ? 'Note sent.' : ''); setNoticeAt('notes');
    if (shown) sentWhileHidden.current = null;
    setFacilitatorRoster([]);
    if (!shown) return () => { current = false; };
    void actions.read().then(reply => { if (current) setLoaded({ key, notes: reply.messages }); })
      .catch(error => { if (current) setNotice(caughtErrorMessage(error, 'Fleet notes could not be loaded.')); });
    if (me!.role === 'player') {
      const unsubscribe = subscribeConnectedPlayers(session!.id, players => {
        if (current && activeKey.current === key) setConnectedPlayers(players.filter(player =>
          player.role === 'player' && player.connected === true && player.fleetGroupId === me!.fleetGroupId));
      }, () => { if (current) setConnectedPlayers([]); });
      return () => { current = false; unsubscribe(); };
    }
    if (me!.role === 'gm') {
      // #645: the facilitator's own full roster (the GM console reads it too), so a note names its author.
      const unsubscribe = subscribeSessionPlayers(session!.id, players => {
        if (current && activeKey.current === key) setFacilitatorRoster(players);
      }, () => { if (current) setFacilitatorRoster([]); });
      return () => { current = false; unsubscribe(); };
    }
    return () => { current = false; };
  }, [actions, audience, key, shown]);
  useEffect(() => {
    let current = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    setNavigationNotice('');
    if (!readsNavigation) return () => { current = false; };
    const sample = (attempt: number) => void actions.readNavigation().then(projection => {
      if (!current) return;
      setLoadedNavigation({ key: navigationKey, projection }); setNavigationNotice('');
    }).catch(error => {
      if (!current) return;
      const delay = navigationRetryDelay(error, attempt);
      // A revision that has not caught up is retried quietly; a spent budget says why the plot waits.
      if (delay !== undefined) {
        if (error instanceof CommandFailure && error.error.kind === 'rate-limited') {
          setNavigationNotice(caughtErrorMessage(error, 'Ship positions are unavailable.'));
        }
        retry = setTimeout(() => sample(attempt + 1), delay);
      } else setNavigationNotice(caughtErrorMessage(error, 'Ship positions are unavailable.'));
    });
    sample(0);
    return () => { current = false; if (retry) clearTimeout(retry); };
  }, [actions, navigationKey, readsNavigation, navigationRefresh]);
  // The remount used to re-read the notes and the plot on every return to the
  // tab. Once a held panel's resume is confirmed, read them again in place,
  // keeping what is shown until the replies land (#666).
  const heldBefore = useRef(false);
  useEffect(() => {
    if (held) { heldBefore.current = true; return; }
    if (!ready) { if (!shown) heldBefore.current = false; return; }
    if (!heldBefore.current) return;
    heldBefore.current = false;
    void actions.read().then(reply => { if (activeKey.current === key) setLoaded({ key, notes: reply.messages }); })
      .catch(() => undefined);
    if (readsNavigation) setNavigationRefresh(value => value + 1);
  }, [actions, held, key, readsNavigation, ready, shown]);
  useEffect(() => { setDraft(''); }, [audience]);
  if (!shown) return null;
  const notes = loaded?.key === key ? loaded.notes : [];
  const projection = loadedNavigation?.key === navigationKey ? loadedNavigation.projection : null;
  const run = async (kind: 'read' | 'send' | 'partition' | 'share' | 'taxi', value?: unknown) => {
    if (held) return;
    setBusy(true); setNotice(''); setNoticeAt(kind === 'share' || kind === 'taxi' ? 'tools' : 'pressed');
    try {
      if (kind === 'send') {
        const sent = draft;
        await actions.send(sent);
        // The server stored the note. While the audience is unchanged its draft is cleared, even if the panel hid
        // while the reply was in flight, so a later press cannot post it again (#666 R2-2). A draft edited since
        // the send is the member's new text, and stays.
        if (activeAudience.current !== audience) return;
        setDraft(current => current === sent ? '' : current);
        if (activeKey.current !== key) {
          if (!shownNow.current) sentWhileHidden.current = audience;
          return;
        }
        setNotice('Note sent.');
      }
      if (kind === 'partition') {
        const reply = await actions.confirmPartition(); if (activeKey.current !== key) return;
        setNotice(['Current ship positions confirmed. Colocated groups merge automatically and keep the highest prior pursuit score.',
          ...(reply?.retiredArrivals ?? []).map(arrival => retiredArrivalNotice(arrival, groupId =>
            fleetGroupPartPhrase(groupId, session.shipFleetGroupIds, session.activeVesselIds)))].join(' '));
      }
      if (kind === 'share') {
        const input = value as { coordinate: string; recipientShipIds: 'all' | readonly string[] };
        const reply = await actions.share(input.coordinate, input.recipientShipIds); if (activeKey.current !== key) return;
        const count = Array.isArray(reply.recipientShipIds) ? reply.recipientShipIds.length : 0;
        setNotice(`System ${reply.coordinate} shared with ${count} ship${count === 1 ? '' : 's'} travelling with you.`);
      }
      if (kind === 'taxi') {
        const reply = await actions.transferTaxi(value as Parameters<typeof actions.transferTaxi>[0]); if (activeKey.current !== key) return;
        setNotice(reply.kind === 'fuel' ? `Scout taxi delivered ${reply.units} fuel unit${reply.units === 1 ? '' : 's'}. ${reply.sourceFuelRemaining} fuel units remain at the launch ship.`
          : `Scout taxi carried ${reply.playerUids.length} connected player${reply.playerUids.length === 1 ? '' : 's'} to ${vesselName(reply.targetShipId)}.`);
      }
      if (kind !== 'share' && kind !== 'taxi') {
        const reply = await actions.read(); if (activeKey.current !== key) return; setLoaded({ key, notes: reply.messages });
      } else {
        const reply = await actions.read(); if (activeKey.current !== key) return; setLoaded({ key, notes: reply.messages });
      }
    } catch (error) {
      if (activeKey.current !== key) return;
      // The service re-checks that the view is live after the server committed. While the panel is held it
      // is not, so that client guard says nothing about the command: drop it, as the remount at base did.
      // A server refusal still shows, and the in-place re-read after the resume lists what was committed.
      // A note whose send failed in transport is the exception (#666 RN1): the player is told it was not
      // sent. The draft stays, and pressing Send note again replays the same request, so it never posts twice.
      if (kind === 'send' && isServerAnsweredGroupFailure(error)) { setNotice(NOTE_SERVER_FAILED); return; }
      if (heldNow.current && error instanceof ClientGuardError) {
        if (kind === 'send' && isUncertainGroupAction(error)) setNotice(NOTE_MAY_NOT_BE_SENT);
        return;
      }
      if (kind === 'send' && isUncertainGroupAction(error)) { setNotice(NOTE_REPLY_LOST); return; }
      if (kind === 'send' && isUnconfirmedGroupAction(error)) { setNotice(NOTE_NOT_CONFIRMED); return; }
      const keptNote = kind === 'send' ? pendingUncertainActionText(error) : undefined;
      if (keptNote !== undefined) { setNotice(keptNoteNotice(keptNote)); return; }
      setNotice(caughtErrorMessage(error, 'The fleet action failed.'));
    }
    finally { if (activeKey.current === key) setBusy(false); }
  };
  const canConfirm = me.role === 'gm' && gm?.uid === me.uid && gm.sessionId === session.id && session.playerDiscovery?.groupId === me.fleetGroupId;
  const scannedCoordinates = me.role === 'player' ? session.playerDiscovery?.knownCoordinates ?? [] : [];
  const activeVesselIds = session.activeVesselIds ?? [];
  const localShipIds = new Set(projection?.ships.map(ship => ship.shipId) ?? []);
  const taxiDestinations = me.role === 'player' ? activeVesselIds.filter(shipId => !localShipIds.has(shipId)) : [];
  const controls = isRecord(session.shuttleControl) ? session.shuttleControl : {};
  const taxiShuttles = (Object.keys(TAXI_SHUTTLES) as FleetTaxiShuttleId[]).filter(shuttleId => {
    if (me.role !== 'player' || me.assignedRoleId !== TAXI_SHUTTLES[shuttleId].ownerRoleId || !localShipIds.has(TAXI_SHUTTLES[shuttleId].anchorShipId)) return false;
    const control = controls[shuttleId];
    return isRecord(control) && control.ownerUid === me.uid && control.holderUid === me.uid;
  });
  // #645 review F1: a visitor (taxi passenger or craft captain) shares nothing as the host ship.
  const canShare = me.role === 'player' && !!projection && scannedCoordinates.length > 0 &&
    !projectionNamesVisitedShip(me, session.playerDiscovery);
  const taxiPlayers = connectedPlayers.filter(player => player.uid !== me.uid).map(player => ({ uid: player.uid, label: player.displayName }));
  return <FleetGroupPanel groupId={me.fleetGroupId!} actorUid={me.uid} notes={notes} draft={draft} busy={busy} held={held}
    notice={notice || navigationNotice} noticeAfterNotes={!!notice && noticeAt !== 'tools'}
    revealNotice={!!notice && noticeAt === 'pressed'}
    navigation={projection} positionsWithheld={endedRole} scannedCoordinates={scannedCoordinates} taxiDestinations={taxiDestinations}
    taxiShuttles={taxiShuttles} taxiPlayers={taxiPlayers} canShare={canShare}
    {...(me.role === 'player' ? { partShipIds: readerFleetPartShipIds(session) ?? null }
      : { groupName: fleetGroupPartName(me.fleetGroupId!, session.shipFleetGroupIds, session.activeVesselIds),
        players: facilitatorRoster, seats })}
    onDraft={setDraft} onSend={() => void run('send')}
    onRefresh={() => { if (held) return; if (readsNavigation) setNavigationRefresh(value => value + 1); void run('read'); }}
    onShare={(coordinate, recipients) => void run('share', { coordinate, recipientShipIds: recipients })}
    onTaxi={input => void run('taxi', input)}
    {...(canConfirm ? { onConfirm: () => void run('partition') } : {})} />;
}
