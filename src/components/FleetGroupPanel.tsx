import { useEffect, useRef, useState } from 'react';
import { findVessel } from '@/data/ships';
import { fleetPartHeading } from '@/lib/fleetPartName';
import type { FleetGroupNavigationProjection, FleetGroupNote, FleetTaxiPayload, FleetTaxiShuttleId } from '@/lib/fleetGroupService';
import './FleetGroupWorkspace.css';
import { personName, vesselName, type NamedPlayer } from '@/lib/personName';
import type { Seat } from '@/types/game';

interface TaxiPlayer { readonly uid: string; readonly label: string }
/** The member's own input ends the notice's hold on the view: from then on the page is theirs to move. */
const NOTICE_HOLD_ENDS = ['pointerdown', 'wheel', 'touchstart', 'keydown'] as const;
const EMPTY_OPTIONS = [] as const;
interface Props {
  readonly groupId: string; readonly actorUid: string; readonly notes: readonly FleetGroupNote[];
  readonly draft: string; readonly busy: boolean; readonly notice: string;
  /**
   * The live view is being resumed (a return to the tab, #666): the panel stays
   * on screen, and its draft and focus stay put, but its commands are held.
   * They stay focusable (aria-disabled), so a focused control keeps focus.
   */
  readonly held?: boolean;
  /**
   * The notice answers the note controls (a note, a refresh or the partition confirm), so it follows them rather than
   * the fleet tools below, where a narrow screen with large text would leave it out of view (#666, typography N2).
   */
  readonly noticeAfterNotes?: boolean;
  /** Bring the notice after the note controls into view when it appears: it answers the member's own press. */
  readonly revealNotice?: boolean;
  readonly navigation?: FleetGroupNavigationProjection | null;
  /** #645 S3: the member's role has ended, so the server withholds the part's positions. */
  readonly positionsWithheld?: boolean;
  readonly scannedCoordinates?: readonly string[];
  readonly taxiDestinations?: readonly string[];
  readonly taxiShuttles?: readonly FleetTaxiShuttleId[];
  readonly taxiPlayers?: readonly TaxiPlayer[];
  readonly canShare?: boolean;
  /**
   * Table parity (A3): a member's part by its ships while the fleet is split, or
   * null for the whole fleet. Absent for the facilitator, who reads `groupName`.
   */
  readonly partShipIds?: readonly string[] | null;
  /** #645: the facilitator's readable name for the group, such as "Part with AEGIS and Dione"; never its id. */
  readonly groupName?: string;
  /**
   * #645: the facilitator's roster and seats, so a note names its author by name and role. Read only
   * in the facilitator's panel; a member's panel keeps "Another crew member".
   */
  readonly players?: readonly NamedPlayer[];
  readonly seats?: readonly Seat[];
  readonly onDraft: (text: string) => void; readonly onSend: () => void; readonly onRefresh: () => void;
  readonly onConfirm?: () => void;
  readonly onShare?: (coordinate: string, recipients: 'all' | readonly string[]) => void;
  readonly onTaxi?: (input: Readonly<{ shuttleId: FleetTaxiShuttleId; targetShipId: string; payload: FleetTaxiPayload }>) => void;
}

function shipLabel(shipId: string): string {
  const vessel = findVessel(shipId);
  const label = vessel && 'shortName' in vessel && typeof vessel.shortName === 'string'
    ? vessel.shortName : vessel?.name ?? vesselName(shipId);
  return label.toUpperCase();
}

export default function FleetGroupPanel({ actorUid, notes, draft, busy, held = false, noticeAfterNotes = false, revealNotice = false, notice, navigation = null,
  positionsWithheld = false,
  scannedCoordinates = EMPTY_OPTIONS, taxiDestinations = EMPTY_OPTIONS, taxiShuttles = EMPTY_OPTIONS,
  taxiPlayers = EMPTY_OPTIONS, canShare = false, partShipIds, groupName = 'Part of the fleet', players, seats, onDraft, onSend, onRefresh,
  onConfirm, onShare, onTaxi }: Props) {
  // A note's notice follows the note controls; with large text it can still fall below the fold, so a notice that
  // answers the member's own press is brought into view, by the least scroll that shows it, when it appears (#666).
  const noteNotice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!notice || !noticeAfterNotes || !revealNotice) return undefined;
    // Where the page and each scroller around the notice stood after the hold's last look, and how tall the page was:
    // the scroll positions it produced itself, or found when the page's height changed.
    const place = new Map<Element, string>();
    const at = (scroller: Element): string => `${scroller.scrollLeft},${scroller.scrollTop}`;
    const pageHeight = (): number => (document.scrollingElement ?? document.documentElement).scrollHeight;
    let height = pageHeight();
    const reveal = (): void => {
      noteNotice.current?.scrollIntoView?.({ block: 'nearest' });
      for (let scroller = noteNotice.current?.parentElement; scroller; scroller = scroller.parentElement) place.set(scroller, at(scroller));
      height = pageHeight();
    };
    reveal();
    // The page above can still grow or shrink after the notice appears (a tab return's resume re-renders the panels
    // above the fleet workspace by hundreds of pixels, #666 F11), carrying the notice off screen. Until the member
    // next touches, scrolls or types, or for at most a minute, a change in the page's height brings it back: one a box
    // around the notice or the screen's size shows, or one that comes with a scroll (the page moving itself as it
    // grows, 267 to 502px when the cycle transmission cleared in the #666 render). Any other scroll of the page, or of
    // a scroller around the notice, that the hold did not cause ends it: a screen reader moving through the page or find
    // in page reports none of that input, and was pulled back (#617, 0.6.4 lane 1 not-a-weakening review P3).
    if (typeof ResizeObserver === 'undefined') return undefined;
    // The root keeps the screen's height (html, body and #root are 100% tall), so its box changes only with the
    // screen; the boxes around the notice change as the page above it grows or shrinks.
    const observer = new ResizeObserver(reveal);
    for (let box = noteNotice.current?.parentElement; box && box !== document.body; box = box.parentElement) observer.observe(box);
    const scrolled = (event: Event): void => {
      const scroller = event.target === document ? document.scrollingElement ?? document.documentElement : event.target;
      if (!(scroller instanceof Element) || !place.has(scroller) || place.get(scroller) === at(scroller)) return;
      if (pageHeight() !== height) reveal();
      else stop();
    };
    const stop = (): void => {
      observer.disconnect();
      window.clearTimeout(timeout);
      for (const type of NOTICE_HOLD_ENDS) window.removeEventListener(type, stop, true);
      window.removeEventListener('scroll', scrolled, true);
    };
    const timeout = window.setTimeout(stop, 60_000);
    for (const type of NOTICE_HOLD_ENDS) window.addEventListener(type, stop, true);
    window.addEventListener('scroll', scrolled, true);
    observer.observe(document.documentElement);
    return stop;
  }, [notice, noticeAfterNotes, revealNotice]);
  const [coordinate, setCoordinate] = useState('');
  const [recipientShipIds, setRecipientShipIds] = useState<readonly string[]>([]);
  const [allRecipients, setAllRecipients] = useState(false);
  const [shuttleId, setShuttleId] = useState<FleetTaxiShuttleId | ''>('');
  const [destinationShipId, setDestinationShipId] = useState('');
  const [payloadKind, setPayloadKind] = useState<'players' | 'fuel'>('fuel');
  const [fuelUnits, setFuelUnits] = useState<1 | 2>(1);
  const [passengerUids, setPassengerUids] = useState<readonly string[]>([]);
  useEffect(() => {
    if (!scannedCoordinates.includes(coordinate)) setCoordinate(scannedCoordinates[0] ?? '');
    setRecipientShipIds(current => {
      const valid = current.filter(id => navigation?.ships.some(ship => ship.shipId === id));
      return valid.length === current.length ? current : valid;
    });
    if (!taxiShuttles.includes(shuttleId as FleetTaxiShuttleId)) setShuttleId(taxiShuttles[0] ?? '');
    if (!taxiDestinations.includes(destinationShipId)) setDestinationShipId(taxiDestinations[0] ?? '');
    setPassengerUids(current => {
      const valid = current.filter(uid => taxiPlayers.some(player => player.uid === uid));
      return valid.length === current.length ? current : valid;
    });
  }, [scannedCoordinates, navigation, taxiShuttles, taxiDestinations, taxiPlayers, coordinate, shuttleId, destinationShipId]);

  const ships = navigation?.ships ?? [];
  const shareRecipients = allRecipients ? 'all' : recipientShipIds;
  const shareReady = canShare && !!coordinate && (shareRecipients === 'all' || shareRecipients.length > 0) && ships.length > 0;
  const taxiReady = !!shuttleId && !!destinationShipId &&
    (payloadKind === 'fuel' || (passengerUids.length > 0 && passengerUids.length <= 2));
  const toggle = (items: readonly string[], value: string, set: (next: readonly string[]) => void) =>
    set(items.includes(value) ? items.filter(item => item !== value) : [...items, value]);

  const hold = held ? { 'aria-disabled': true } as const : {};
  // #645 F3: member copy names the part or the whole fleet (lexicon); only the facilitator reads "fleet group".
  const noteAudience = partShipIds === undefined ? 'this fleet group'
    : partShipIds === null ? 'the whole fleet' : partShipIds.length > 0 ? 'your part of the fleet' : 'the fleet';
  const command = (action: () => void) => held ? undefined : action;
  return <section className="fleet-group-workspace" aria-label="Fleet communication" aria-busy={held || undefined}>
    <h2>{partShipIds === undefined ? `Fleet group // ${groupName}` : fleetPartHeading(partShipIds ?? undefined)}</h2>
    <p>Notes and announcements here stay with {partShipIds === undefined ? 'this fleet group'
      : partShipIds ? 'your part of the fleet' : 'the fleet'}. The cycle and phase clock is shared across the session.</p>
    <section aria-label="Ship positions">
      <h3>Ship positions</h3>
      {navigation ? <>
        <p>Position sample // {new Date(navigation.sampledAt).toLocaleTimeString()}</p>
        <ul aria-label="Ship coordinates">{navigation.ships.map(ship => <li key={ship.shipId}>
          {shipLabel(ship.shipId)} // {ship.coordinate}
        </li>)}</ul>
        {navigation.transits.length > 0 && <ul aria-label="Shuttles in transit">{navigation.transits.map(transit =>
          <li key={transit.shuttleId}>{shipLabel(transit.shuttleId)} in transit // {shipLabel(transit.destinationShipId)} // sampled {new Date(transit.sampledAt).toLocaleTimeString()}</li>)}</ul>}
      </> : positionsWithheld ? <p role="status">Your role no longer serves a ship, so ship positions are not shown. They return
        when the facilitator gives you a role aboard a ship.</p>
        : <p role="status">Ship positions are unavailable until a fresh server sample arrives.</p>}
    </section>
    <ul aria-label="Fleet notes">{notes.map(note => <li key={note.id}><p>{note.text}</p>
      <small>{note.actorUid === actorUid ? 'You' : partShipIds === undefined
        ? personName(note.actorUid, { players, seats, fallback: 'Another crew member' })
        : 'Another crew member'} // {new Date(note.sentAt).toLocaleTimeString()}</small></li>)}</ul>
    <label>Note to {noteAudience}<textarea maxLength={240} value={draft} onChange={event => onDraft(event.target.value)} disabled={busy} /></label>
    <div className="fleet-group-workspace__actions">
      <button type="button" disabled={busy || !draft.trim()} {...hold} onClick={command(onSend)}>Send note</button>
      <button type="button" disabled={busy} {...hold} onClick={command(onRefresh)}>Refresh notes</button>
      {onConfirm && <button type="button" disabled={busy} {...hold} onClick={command(onConfirm)}>Confirm separated fleet groups</button>}
    </div>
    {notice && noticeAfterNotes && <p ref={noteNotice} role="status">{notice}</p>}
    {canShare && onShare && <section className="fleet-group-workspace__tool" aria-label="Share scanned system">
      <h3>Share a scanned system</h3>
      <p>Choose a coordinate known to your ship and one or more ships travelling with you. Ships elsewhere in the fleet, and their locations, stay hidden.</p>
      <label>Scanned system to share<select aria-label="Scanned system to share" value={coordinate} disabled={busy || scannedCoordinates.length === 0}
        onChange={event => setCoordinate(event.target.value)}>
        {scannedCoordinates.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      {ships.length > 0 ? <fieldset disabled={busy}>
        <legend>Ships that can receive this system</legend>
        <label><input type="checkbox" checked={allRecipients} onChange={event => setAllRecipients(event.target.checked)} />
          All ships in {partShipIds === undefined ? 'this fleet group' : partShipIds ? 'your part of the fleet' : 'the fleet'}</label>
        {!allRecipients && ships.map(ship => <label key={ship.shipId}>
          <input type="checkbox" aria-label={shipLabel(ship.shipId)} checked={recipientShipIds.includes(ship.shipId)}
            onChange={() => toggle(recipientShipIds, ship.shipId, setRecipientShipIds)} />{shipLabel(ship.shipId)}
        </label>)}
      </fieldset> : <p>Recipient ships are unavailable until a fresh server sample arrives.</p>}
      <button type="button" disabled={busy || !shareReady} {...hold} onClick={command(() => onShare(coordinate, shareRecipients))}>
        Share scanned system
      </button>
    </section>}
    {onTaxi && taxiShuttles.length > 0 && <section className="fleet-group-workspace__tool" aria-label="Scout taxi transfer">
      <h3>Scout taxi // one round trip</h3>
      <p>One eligible shuttle attempt can carry up to two connected crew members or one or two fuel units. The server checks current range, phase, shuttle authority, fuel, and membership before committing.</p>
      <label>Taxi shuttle<select aria-label="Taxi shuttle" value={shuttleId} disabled={busy} onChange={event => setShuttleId(event.target.value as FleetTaxiShuttleId)}>
        {taxiShuttles.map(id => <option key={id} value={id}>{shipLabel(id)}</option>)}
      </select></label>
      <label>Taxi destination ship<select aria-label="Taxi destination ship" value={destinationShipId} disabled={busy || taxiDestinations.length === 0}
        onChange={event => setDestinationShipId(event.target.value)}>
        {taxiDestinations.map(id => <option key={id} value={id}>{shipLabel(id)}</option>)}
      </select></label>
      <label>Taxi payload<select aria-label="Taxi payload" value={payloadKind} disabled={busy}
        onChange={event => setPayloadKind(event.target.value as 'players' | 'fuel')}>
        <option value="fuel">Fuel</option><option value="players">Players</option>
      </select></label>
      {payloadKind === 'fuel' ? <label>Fuel units<select aria-label="Fuel units" value={fuelUnits} disabled={busy}
        onChange={event => setFuelUnits(Number(event.target.value) as 1 | 2)}><option value={1}>1 unit</option><option value={2}>2 units</option>
      </select></label> : <fieldset disabled={busy}>
        <legend>Connected crew travelling with you</legend>
        {taxiPlayers.length ? taxiPlayers.map(player => <label key={player.uid}>
          <input type="checkbox" aria-label={player.label} checked={passengerUids.includes(player.uid)} disabled={!passengerUids.includes(player.uid) && passengerUids.length >= 2}
            onChange={() => toggle(passengerUids, player.uid, setPassengerUids)} />{player.label}
        </label>) : <p>No connected passengers are travelling with you.</p>}
      </fieldset>}
      <button type="button" disabled={busy || !taxiReady} {...hold} onClick={command(() => onTaxi({ shuttleId: shuttleId as FleetTaxiShuttleId,
        targetShipId: destinationShipId, payload: payloadKind === 'fuel'
          ? { kind: 'fuel', units: fuelUnits } : { kind: 'players', playerUids: passengerUids } }))}>
        Send scout taxi
      </button>
    </section>}
    {notice && !noticeAfterNotes && <p role="status">{notice}</p>}
  </section>;
}
