import { useEffect, useId, useState } from 'react';
import { subscribeWolfAttackMemberView } from '@/lib/firestore';
import { commitWolfBoardingDefenceChoice, getWolfBoardingDefenceChoice } from '@/lib/sessionService';
import type {
  WolfAttackMemberView,
  WolfBoardingDefenceChoiceReadResult,
} from '@/types/game';
import { useWolfAttackChoiceAuthority, useWolfAttackChoiceController } from '@/lib/wolfAttackChoiceController';
import './WolfBoardingDefencePanel.css';
import { clockTime } from '@/lib/clockTime';
import { DeadlineTimeLeft } from './DeadlineTimeLeft';
import { vesselName } from '@/lib/personName';

function shipLabel(shipId: string): string {
  return shipId.replaceAll('-', ' ').toUpperCase();
}

export function WolfBoardingDefencePanelView({
  view,
  onChoose,
  busy = false,
  message,
  serverTime,
}: Readonly<{
  view: WolfBoardingDefenceChoiceReadResult;
  /** #617: the member projection's server time, a floor for this device's clock. */
  serverTime?: string | undefined;
  /** #596: the craft teams are passed only when craft are docked here. */
  onChoose: (securityTeams: number, craftSecurityTeams?: Readonly<Record<string, number>>) => void;
  busy?: boolean;
  message?: string;
}>) {
  const [selectedTeams, setSelectedTeams] = useState('');
  const [selectedCraftTeams, setSelectedCraftTeams] = useState<Readonly<Record<string, string>>>({});
  const reasonId = useId();
  const draftKey = view.type === 'wolf-boarding-defence-choice-view'
    ? JSON.stringify([view.sessionId, view.turn, view.revision, view.targetShipId, view.boardingParties,
      view.availableSecurityTeams, view.choiceStatus, view.chosenSecurityTeams ?? null,
      view.dockedCraftSecurityTeams ?? null, view.craftSecurityTeamsUnavailable ?? null])
    : JSON.stringify([view.sessionId, 'unavailable', view.reason]);
  useEffect(() => {
    setSelectedTeams('');
    setSelectedCraftTeams({});
  }, [draftKey]);

  if (view.type === 'wolf-boarding-defence-choice-unavailable') {
    return <section className="wolf-boarding-defence cic-frame" aria-label="Boarding defence">
      <header className="wolf-boarding-defence__header">
        <div><p className="eyebrow">Cycle // boarding</p><h2>Boarding defence</h2></div>
        <span className="wolf-boarding-defence__status">
          {view.reason === 'no-boarders' ? 'No choice required' : 'Waiting for this ship’s choice'}
        </span>
      </header>
      <p className="wolf-boarding-defence__notice" role="status">
        {view.reason === 'no-boarders'
          ? 'No surviving boarding parties are present on this ship. No Security Teams choice is required.'
          : 'This ship’s defence choice is not open yet. It will remain pending for the current assigned crew when its stage begins.'}
      </p>
      {message && <p className="wolf-boarding-defence__message" role="status">{message}</p>}
    </section>;
  }

  const committed = view.choiceStatus === 'committed';
  // #596 (596-A4..A6): craft docked here add their teams; each team stays with the holder it came from.
  const docked = view.dockedCraftSecurityTeams ?? [];
  const shipName = vesselName(view.targetShipId);
  const craftTotal = docked.reduce((total, craft) => total + craft.securityTeams, 0);
  const craftAboard = docked.map((craft) => `${craft.securityTeams} aboard the ${vesselName(craft.shuttleId)}, docked here`);
  const ready = selectedTeams !== '' && docked.every((craft) => (selectedCraftTeams[craft.shuttleId] ?? '') !== '');
  const reason = busy ? 'Committing this ship’s defence choice.'
    : ready ? undefined
      : docked.length > 0 ? 'Choose a number of teams from each holder to commit the defence.'
        : 'Choose a number of teams to commit the defence.';
  const teamOptions = (count: number) => Array.from({ length: count + 1 }, (_, teams) => (
    <option key={teams} value={teams}>{teams} {teams === 1 ? 'team' : 'teams'}</option>
  ));
  return <section className="wolf-boarding-defence cic-frame" aria-label={`${shipLabel(view.targetShipId)} boarding defence`}>
    <header className="wolf-boarding-defence__header">
      <div>
        <p className="eyebrow">Cycle {view.turn} // boarding</p>
        <h2>{shipLabel(view.targetShipId)} defence</h2>
      </div>
      <span className="wolf-boarding-defence__status">{committed ? 'Choice committed' : 'Crew choice required'}</span>
    </header>
    {docked.length > 0 ? (
      <p className="wolf-boarding-defence__detail">
        {view.boardingParties} surviving boarding parties. {view.availableSecurityTeams + craftTotal} Security Teams can
        defend this ship: {[`${view.availableSecurityTeams} aboard the ${shipName}`, ...craftAboard]
          .map((part, index, parts) => index === 0 ? part : `${index === parts.length - 1 ? ' and' : ','} ${part}`)
          .join('')}.
      </p>
    ) : (
      <p className="wolf-boarding-defence__detail">
        {view.boardingParties} surviving boarding parties. {view.availableSecurityTeams} Security Teams are currently available.
      </p>
    )}
    <p className="wolf-boarding-defence__deadline">
      Attack deadline <time dateTime={view.deadlineAt}>{clockTime(view.deadlineAt)}</time>
      <DeadlineTimeLeft deadlineAt={view.deadlineAt} serverTime={serverTime} />
    </p>
    {committed ? (
      <p className="wolf-boarding-defence__notice" role="status">
        {view.chosenSecurityTeams} Security Teams committed. This ship’s defence choice is locked.
      </p>
    ) : (
      <>
        <p className="wolf-boarding-defence__notice" role="status">
          A member of this ship’s current crew must choose explicitly. A disconnect leaves the choice pending; no timeout choice is applied.
        </p>
        {docked.length > 0 && (
          <p className="wolf-boarding-defence__notice">
            The crew chooses how many teams defend from each holder; none has to defend. Each team defends for its
            own holder: survivors return to it, and a team lost is lost from it. A craft’s teams count only while it is
            docked here.
          </p>
        )}
        {docked.length > 0 && (
          // #596 (596-A8): the Militia Leader's front line reaches only the ship's own teams and committed craft teams.
          <p className="wolf-boarding-defence__notice">
            Teams kept aboard a docked craft stay out of the fight. Losses at the Rosal Militia Leader’s front line fall
            on the {shipName}’s own teams first, then on the craft teams committed.
          </p>
        )}
        {view.craftSecurityTeamsUnavailable && (
          // #596 review N1: the crew reads why no docked craft teams are offered.
          <p className="wolf-boarding-defence__notice">
            The craft records cannot be read right now, so only the {shipName}’s own Security Teams are offered.
          </p>
        )}
        <label className="wolf-boarding-defence__choice">
          {docked.length > 0
            ? `Security Teams committed from the ${shipName} (${view.availableSecurityTeams} aboard)`
            : 'Security Teams committed'}
          <select value={selectedTeams} disabled={busy} onChange={(event) => setSelectedTeams(event.target.value)}>
            <option value="">Choose a number of teams</option>
            {teamOptions(view.availableSecurityTeams)}
          </select>
        </label>
        {docked.map((craft) => (
          <label key={craft.shuttleId} className="wolf-boarding-defence__choice">
            {`Security Teams committed from the ${vesselName(craft.shuttleId)}, docked here (${craft.securityTeams} aboard)`}
            <select value={selectedCraftTeams[craft.shuttleId] ?? ''} disabled={busy}
              onChange={(event) => setSelectedCraftTeams((current) =>
                ({ ...current, [craft.shuttleId]: event.target.value }))}>
              <option value="">Choose a number of teams</option>
              {teamOptions(craft.securityTeams)}
            </select>
          </label>
        ))}
        <button type="button" className="cic-action-button" disabled={busy || !ready}
          aria-describedby={reason ? reasonId : undefined}
          onClick={() => docked.length > 0
            ? onChoose(Number(selectedTeams), Object.fromEntries(docked.map((craft) =>
              [craft.shuttleId, Number(selectedCraftTeams[craft.shuttleId])])))
            : onChoose(Number(selectedTeams))}>
          Commit defence
        </button>
        {reason && <p id={reasonId} className="wolf-boarding-defence__notice">{reason}</p>}
      </>
    )}
    {message && <p className="wolf-boarding-defence__message" role="status">{message}</p>}
  </section>;
}

export default function WolfBoardingDefencePanel({
  sessionId: suppliedSessionId,
  subscribe = subscribeWolfAttackMemberView,
}: Readonly<{
  sessionId?: string;
  subscribe?: typeof subscribeWolfAttackMemberView;
}> = {}) {
  const authority = useWolfAttackChoiceAuthority('ship-crew', suppliedSessionId);
  const { memberView, view, busy, message, error, refresh, runMutation } = useWolfAttackChoiceController({
    authority,
    actor: 'ship-crew',
    expectedStep: isWolfBoardingStep,
    read: getWolfBoardingDefenceChoice,
    readMatches: boardingReadMatches,
    subscribe,
    readFailureMessage: 'Could not refresh boarding defence.',
    mutationFailureMessage: 'Boarding defence could not be committed. Refresh before retrying.',
  });
  const sessionId = authority.sessionId;

  if (!sessionId || !authority.actorReady) return null;
  if (!authority.ready) {
    return <section className="wolf-boarding-defence cic-frame" aria-label="Boarding defence">
      <p className="wolf-boarding-defence__notice" role="status">Waiting for the live server session before showing boarding defence.</p>
    </section>;
  }
  if (!memberView || memberView.currentStep !== 'boarding') return null;
  if (!view) {
    return <section className="wolf-boarding-defence cic-frame" aria-label="Boarding defence">
      <p className="wolf-boarding-defence__notice" role="status">{error ?? 'Checking this ship’s current boarding choice…'}</p>
      <button type="button" className="cic-action-button" disabled={busy} onClick={refresh}>
        Refresh boarding defence
      </button>
    </section>;
  }
  if (view.type === 'wolf-boarding-defence-choice-unavailable') {
    return <WolfBoardingDefencePanelView view={view} busy={busy}
      {...(error ? { message: error } : {})} onChoose={() => undefined} />;
  }
  const displayMessage = error ?? message;
  return <WolfBoardingDefencePanelView view={view} busy={busy} serverTime={memberView.serverTime}
    {...(displayMessage ? { message: displayMessage } : {})}
    onChoose={(securityTeams, craftSecurityTeams) => runMutation(
      () => commitWolfBoardingDefenceChoice(
        view.turn, view.revision, view.targetShipId, securityTeams, craftSecurityTeams ?? {},
      ),
      'Boarding defence committed. The server will finish the attack after all required choices are recorded.',
    )} />;
}

function isWolfBoardingStep(member: WolfAttackMemberView): boolean {
  return member.currentStep === 'boarding';
}

function boardingReadMatches(value: WolfBoardingDefenceChoiceReadResult, member: WolfAttackMemberView): boolean {
  if (value.type === 'wolf-boarding-defence-choice-unavailable') return value.sessionId === member.sessionId;
  return value.sessionId === member.sessionId && value.turn === member.turn &&
    value.revision === member.revision && member.currentStep === 'boarding';
}
