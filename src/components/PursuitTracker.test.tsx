import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import PursuitTracker from './PursuitTracker';

it('tracks only the current ship and reads pursuit depth from the galactic map', () => {
  render(
    <PursuitTracker
      currentTurn={4}
      shipId="shepherd"
      shipName="Shepherd"
      shipCoordinate="8378"
      pursuitDistance={6}
      pursuitValue={4}
    />,
  );

  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker).not.toHaveTextContent('Relative to Shepherd // 8378');
  expect(tracker).toHaveTextContent('Current track // 4 / 10');
  expect(tracker).toHaveTextContent('Distance from Home Systems // -6 pursuit distance');
  expect(tracker).not.toHaveTextContent('Map depth //');
  expect(tracker).not.toHaveTextContent('Map depth is shared; position is ship-local.');
  expect(tracker).not.toHaveTextContent('Dione');
});

it('keeps the authoritative group score when cycle and ship position change', () => {
  const { rerender } = render(
    <PursuitTracker
      currentTurn={4}
      shipId="dione"
      shipName="Dione"
      shipCoordinate="5143"
      pursuitDistance={1}
      pursuitValue={7}
    />,
  );

  expect(screen.getByRole('region', { name: 'Pursuit tracker' })).toHaveTextContent('Current track // 7 / 10');
  expect(screen.getByRole('region', { name: 'Pursuit tracker' })).not.toHaveTextContent('Cycle load');

  rerender(
    <PursuitTracker
      currentTurn={9}
      shipId="dione"
      shipName="Dione"
      shipCoordinate="5143"
      pursuitDistance={1}
      pursuitValue={7}
    />,
  );

  expect(screen.getByRole('region', { name: 'Pursuit tracker' })).toHaveTextContent('Current track // 7 / 10');
  expect(screen.getByRole('region', { name: 'Pursuit tracker' })).not.toHaveTextContent('Cycle load');

  rerender(
    <PursuitTracker
      currentTurn={4}
      shipId="shepherd"
      shipName="Shepherd"
      shipCoordinate="8378"
      pursuitDistance={6}
      pursuitValue={7}
    />,
  );

  expect(screen.getByRole('region', { name: 'Pursuit tracker' })).toHaveTextContent('Current track // 7 / 10');
});

it('keeps the wolf pursuit countdown visible at the lower end of the cycle', () => {
  render(
    <PursuitTracker
      currentTurn={1}
      shipId="shepherd"
      shipName="Shepherd"
      shipCoordinate="0000"
      pursuitDistance={0}
      pursuitValue={2}
    />,
  );

  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker).toHaveAttribute('data-threat-level', 'tracked');
  // Pursuit rises 2 a cycle (Player's Guide, "Pursuit Track"), so 2 reaches 10 in 4 cycles, not 8.
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // 4 cycles');
  expect(tracker).not.toHaveTextContent('COUNTDOWN TO FAILURE');
  expect(tracker.querySelector('[aria-live="polite"]')).toHaveTextContent('4 cycles');
  expect(tracker.querySelector('[role="progressbar"]')).toHaveAttribute(
    'aria-valuetext',
    '2 of 10; reaches 10 in 4 cycles without jump progress',
  );
});

it('calls the full Wolf Pursuit countdown ten cycles', () => {
  render(
    <PursuitTracker
      currentTurn={0}
      shipId="shepherd"
      shipName="Shepherd"
      shipCoordinate="0000"
      pursuitDistance={0}
    />,
  );

  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // Awaiting CIC handshake');
  expect(tracker.querySelector('[role="progressbar"]')).toHaveAttribute(
    'aria-valuetext',
    'Awaiting CIC handshake',
  );
  expect(tracker).not.toHaveTextContent('GAME OVER');
});

it('escalates the apocalyptic threat treatment through closing, critical, and terminal states', () => {
  const { rerender } = render(
    <PursuitTracker
      currentTurn={4}
      shipId="dione"
      shipName="Dione"
      shipCoordinate="5143"
      pursuitDistance={1}
      pursuitValue={7}
    />,
  );

  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker).toHaveAttribute('data-threat-level', 'closing');
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // 2 cycles');

  rerender(
    <PursuitTracker
      currentTurn={4}
      shipId="shepherd"
      shipName="Shepherd"
      shipCoordinate="0000"
      pursuitDistance={0}
      pursuitValue={8}
    />,
  );
  expect(tracker).toHaveAttribute('data-threat-level', 'critical');
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // 1 cycle');

  rerender(
    <PursuitTracker
      currentTurn={5}
      shipId="shepherd"
      shipName="Shepherd"
      shipCoordinate="0000"
      pursuitDistance={0}
      pursuitValue={10}
    />,
  );
  expect(tracker).toHaveAttribute('data-threat-level', 'terminal');
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // 0 cycles');
  expect(tracker).toHaveTextContent('SURROUNDED // GAME OVER');
});

it('announces threshold severity changes once while keeping hydrated state quiet', () => {
  const { rerender } = render(
    <PursuitTracker
      currentTurn={4}
      shipId="shepherd"
      shipName="Shepherd"
      shipCoordinate="0000"
      pursuitDistance={0}
      pursuitValue={8}
    />,
  );

  const status = document.querySelector('.pursuit-tracker__status')!;
  expect(status).toHaveTextContent('CRITICAL // WOLF FORCES CLOSING');
  expect(status).toHaveAttribute('aria-live', 'off');

  rerender(
    <PursuitTracker
      currentTurn={5}
      shipId="shepherd"
      shipName="Shepherd"
      shipCoordinate="0000"
      pursuitDistance={0}
      pursuitValue={10}
    />,
  );
  expect(status).toHaveTextContent('SURROUNDED // GAME OVER');
  expect(status).toHaveAttribute('aria-live', 'polite');
});

it('uses explicit authoritative Red Alert state without changing pursuit severity', () => {
  const { rerender } = render(
    <PursuitTracker
      currentTurn={4}
      shipId="shepherd"
      shipName="Shepherd"
      shipCoordinate="0000"
      pursuitValue={8}
      redAlertActive={false}
    />,
  );

  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker).toHaveAttribute('data-red-alert', 'false');
  expect(tracker).toHaveAttribute('data-threat-level', 'critical');
  expect(tracker).toHaveTextContent('PURSUIT // GROUP-LOCAL');
  expect(tracker).not.toHaveTextContent('RED ALERT ACTIVE');

  rerender(
    <PursuitTracker
      currentTurn={4}
      shipId="shepherd"
      shipName="Shepherd"
      shipCoordinate="0000"
      pursuitValue={8}
      redAlertActive
    />,
  );
  expect(tracker).toHaveAttribute('data-red-alert', 'true');
  expect(tracker).toHaveAttribute('data-threat-level', 'critical');
  expect(tracker).toHaveTextContent('PURSUIT // GROUP-LOCAL // RED ALERT ACTIVE');

  rerender(
    <PursuitTracker
      currentTurn={4}
      shipId="shepherd"
      shipName="Shepherd"
      shipCoordinate="0000"
      pursuitValue={8}
      redAlertActive={false}
    />,
  );
  expect(tracker).toHaveAttribute('data-red-alert', 'false');
  expect(tracker).not.toHaveTextContent('RED ALERT ACTIVE');
});

// Table parity C1: the score moves for a reason the table can read out. Show
// the part's last recalculation as a calculation receipt under the track.
it('shows the cause of the last change beside the track, including a ship that left play', () => {
  render(
    <PursuitTracker currentTurn={4} shipId="aegis" shipName="AEGIS" shipCoordinate="1413"
      pursuitDistance={1} pursuitValue={8}
      pursuitChange={{ cause: 'cycle', scoreBefore: 1, scoreAfter: 8, distanceBefore: 6, distanceAfter: 1,
        cycleRise: 2, shipLeftPlay: true }} />,
  );

  const receipt = screen.getByRole('note', { name: 'Last pursuit change' });
  expect(receipt).toHaveTextContent('Last change // cycle start: 1 → 8.');
  expect(receipt).toHaveTextContent('+2 for the new cycle.');
  expect(receipt).toHaveTextContent('+5: your part of the fleet now counts 1 system from 0000, down from 6, ' +
    'because a ship that counted toward it has left play.');
});

it('explains a jump deeper, a held score and a capped track in plain words', () => {
  const { rerender } = render(
    <PursuitTracker currentTurn={4} shipId="aegis" shipName="AEGIS" shipCoordinate="1413" pursuitValue={3}
      pursuitChange={{ cause: 'jump', scoreBefore: 4, scoreAfter: 3, distanceBefore: 0, distanceAfter: 1, cycleRise: 0 }} />,
  );
  expect(screen.getByRole('note', { name: 'Last pursuit change' })).toHaveTextContent(
    'Last change // ship movement: 4 → 3. −1: your part of the fleet now counts 1 system from 0000, up from 0.');

  rerender(
    <PursuitTracker currentTurn={4} shipId="aegis" shipName="AEGIS" shipCoordinate="1413" pursuitValue={5}
      pursuitChange={{ cause: 'cycle', scoreBefore: 5, scoreAfter: 5, distanceBefore: 6, distanceAfter: 6,
        cycleRise: 0, hold: 'ion-nebula' }} />,
  );
  expect(screen.getByRole('note', { name: 'Last pursuit change' })).toHaveTextContent(
    'Last change // cycle start: 5 → 5. No rise: your whole part of the fleet is in the Ion Nebula.');

  rerender(
    <PursuitTracker currentTurn={4} shipId="aegis" shipName="AEGIS" shipCoordinate="1413" pursuitValue={10}
      pursuitChange={{ cause: 'cycle', scoreBefore: 9, scoreAfter: 10, distanceBefore: 1, distanceAfter: 1, cycleRise: 2 }} />,
  );
  expect(screen.getByRole('note', { name: 'Last pursuit change' })).toHaveTextContent(
    '+2 for the new cycle. The track stops at 10.');
});

// Table parity E3 (#659): the countdown, the score and the end state each say
// their cause. The track rises 2 a cycle, so the countdown is cycles until 10 (#655 wording).
it('explains what moves the track, what it brings and when 10 arrives with no progress', () => {
  render(
    <PursuitTracker currentTurn={3} shipId="aegis" shipName="AEGIS" shipCoordinate="1413"
      pursuitDistance={1} pursuitValue={5} />,
  );

  const rule = screen.getByRole('note', { name: 'How the pursuit track moves' });
  expect(rule).toHaveTextContent(/rises 2 each cycle/i);
  expect(rule).toHaveTextContent(/drops 1 for each system between your furthest ship and the start system/i);
  expect(rule).toHaveTextContent(/more Wolf ships join each attack/i);
  expect(rule).toHaveTextContent(/at 10 the Wolves surround this part of the fleet/i);
  expect(rule).toHaveTextContent(/without jump progress it reaches 10 in 3 cycles/i);
});

it('holds the track at a pending emergency decision instead of game over while the facilitator decides', () => {
  const { rerender } = render(
    <PursuitTracker currentTurn={5} shipId="aegis" shipName="AEGIS" shipCoordinate="0000"
      pursuitValue={10} emergencyWindowStatus="awaiting-gm-decision" />,
  );

  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker).toHaveTextContent('DECISION PENDING // EMERGENCY JUMP');
  expect(tracker).not.toHaveTextContent('GAME OVER');

  rerender(
    <PursuitTracker currentTurn={5} shipId="aegis" shipName="AEGIS" shipCoordinate="0000"
      pursuitValue={10} emergencyWindowStatus="offered" />,
  );
  expect(tracker).toHaveTextContent('EMERGENCY JUMP OFFERED');
  expect(tracker).not.toHaveTextContent('GAME OVER');
});

// Table parity: the track's rule sits beside the readout (Player's Guide, "Pursuit Track").
it('says how the track moves beside the countdown', () => {
  render(
    <PursuitTracker currentTurn={3} shipId="shepherd" shipName="Shepherd" shipCoordinate="0000" pursuitValue={5} />,
  );

  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // 3 cycles');
  expect(tracker).toHaveTextContent('Rises 2 each cycle and drops 1 for each system between your furthest ship ' +
    'and the start system. Without jump progress it reaches 10 in 3 cycles.');
});

// #655: at 10 the facilitator may still offer an emergency jump, so the tracker
// holds the decision open instead of announcing the end of the game.
it('shows a pending facilitator decision instead of game over while the emergency decision is open', () => {
  render(
    <PursuitTracker currentTurn={6} shipId="shepherd" shipName="Shepherd" shipCoordinate="0000" pursuitValue={10}
      emergencyWindowStatus="awaiting-gm-decision" />,
  );

  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker).toHaveTextContent('DECISION PENDING // EMERGENCY JUMP');
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // Facilitator deciding');
  expect(tracker).not.toHaveTextContent('GAME OVER');
  expect(tracker.querySelector('[role="progressbar"]')).toHaveAttribute(
    'aria-valuetext', '10 of 10; the facilitator is deciding whether to offer an emergency jump');
});

// #655 S1: once the facilitator offers the jump, the crew decides, so the tracker
// must agree with the pause banner (Facilitator's Guide, "Jump failures — Emergency jump").
it('says the emergency jump was offered, not that the facilitator is deciding, once it is offered', () => {
  const { rerender } = render(
    <PursuitTracker currentTurn={6} shipId="shepherd" shipName="Shepherd" shipCoordinate="0000" pursuitValue={10}
      emergencyWindowStatus="offered" />,
  );

  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker).toHaveTextContent('EMERGENCY JUMP OFFERED');
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // Emergency jump offered');
  expect(tracker).toHaveTextContent('Take it from a Jump Drive console. ' +
    'If pursuit is still 10 when no ship can make one, the game ends.');
  expect(tracker).not.toHaveTextContent('Facilitator deciding');
  expect(tracker).not.toHaveTextContent('DECISION PENDING');
  expect(tracker).not.toHaveTextContent('GAME OVER');
  expect(tracker.querySelector('[role="progressbar"]')).toHaveAttribute('aria-valuetext',
    '10 of 10; the facilitator offered an emergency jump; take it from a Jump Drive console');

  // Resolved: the jump lowered pursuit and the window closed.
  rerender(
    <PursuitTracker currentTurn={6} shipId="shepherd" shipName="Shepherd" shipCoordinate="0000" pursuitValue={8} />,
  );
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // 1 cycle');
  expect(tracker).not.toHaveTextContent('offered');
  expect(tracker).not.toHaveTextContent('Facilitator deciding');
});

// #655 S2: the printed chart holds pursuit while every ship of the part is in the
// Ion Nebula (code I), so there is no deadline to count down. The copy never names
// the system: the reader is in it, and the name could spoil another chart.
it('says pursuit is holding instead of counting down while the fleet group sits in a holding system', () => {
  render(
    <PursuitTracker currentTurn={4} shipId="shepherd" shipName="Shepherd" shipCoordinate="1096" pursuitValue={6}
      pursuitSiteRule="holds" />,
  );

  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // Holding');
  expect(tracker).toHaveTextContent('Every ship on this track is in this system, so pursuit does not rise ' +
    'each cycle. Once one leaves, it rises 2 each cycle again.');
  expect(tracker).not.toHaveTextContent(/cycles?\b.*reaches 10|reaches 10 in/);
  expect(tracker).not.toHaveTextContent('2 cycles');
  expect(tracker).not.toHaveTextContent('Ion Nebula');
  expect(tracker.querySelector('[role="progressbar"]')).toHaveAttribute('aria-valuetext',
    '6 of 10; holding while every ship on this track stays in this system');
});

// #655 S2: a jump into the Level 5 Planet (code G) does not reduce pursuit.
it('qualifies the rule line while this ship is at a system whose jump does not reduce pursuit', () => {
  render(
    <PursuitTracker currentTurn={4} shipId="shepherd" shipName="Shepherd" shipCoordinate="6964" pursuitValue={6}
      pursuitSiteRule="no-reduction" />,
  );

  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // 2 cycles');
  expect(tracker).toHaveTextContent('Rises 2 each cycle and drops 1 for each system between your furthest ship ' +
    'and the start system, but a jump into this system does not reduce it. ' +
    'Without jump progress it reaches 10 in 2 cycles.');
  expect(tracker).not.toHaveTextContent('Level 5');
});

// #655 m4: while the emergency window is open the pause banner announces it; the
// tracker on the same screen changes its text silently, so nothing is read twice.
it('stays silent for screen readers while the emergency window is open', () => {
  const { rerender } = render(
    <PursuitTracker currentTurn={5} shipId="shepherd" shipName="Shepherd" shipCoordinate="0000" pursuitValue={8} />,
  );
  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  for (const status of ['awaiting-gm-decision', 'offered'] as const) {
    rerender(
      <PursuitTracker currentTurn={6} shipId="shepherd" shipName="Shepherd" shipCoordinate="0000" pursuitValue={10}
        emergencyWindowStatus={status} />,
    );
    expect(tracker).toHaveTextContent(status === 'offered' ? 'EMERGENCY JUMP OFFERED' : 'DECISION PENDING');
    expect(tracker.querySelectorAll('[aria-live="polite"], [aria-live="assertive"]')).toHaveLength(0);
  }
});
