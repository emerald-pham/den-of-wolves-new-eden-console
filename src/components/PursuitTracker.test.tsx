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
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // UNTIL 10 // 8 points');
  expect(tracker).not.toHaveTextContent('COUNTDOWN TO FAILURE');
  expect(tracker.querySelector('[aria-live="polite"]')).toHaveTextContent('UNTIL 10 // 8 points');
  expect(tracker.querySelector('[role="progressbar"]')).toHaveAttribute(
    'aria-valuetext',
    '2 of 10; 8 points until 10',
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
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // UNTIL 10 // 3 points');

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
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // UNTIL 10 // 2 points');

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
  expect(tracker).toHaveTextContent('WOLF PURSUIT TRACK // UNTIL 10 // 0 points');
  expect(tracker).toHaveTextContent('SURROUNDED // TRACK REACHED 10 // GAME OVER');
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
  expect(status).toHaveTextContent('SURROUNDED // TRACK REACHED 10 // GAME OVER');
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
// their cause. The track rises 2 a cycle, so "10 minus score" is points, not cycles.
it('explains what moves the track, what it brings and when 10 arrives with no progress', () => {
  render(
    <PursuitTracker currentTurn={3} shipId="aegis" shipName="AEGIS" shipCoordinate="1413"
      pursuitDistance={1} pursuitValue={5} />,
  );

  const rule = screen.getByRole('note', { name: 'How the pursuit track moves' });
  expect(rule).toHaveTextContent(/rises 2 at the start of each cycle/i);
  expect(rule).toHaveTextContent(/falls 1 for each system your part of the fleet sits from 0000/i);
  expect(rule).toHaveTextContent(/more Wolf ships join each attack/i);
  expect(rule).toHaveTextContent(/at 10 the Wolves surround this part of the fleet/i);
  expect(rule).toHaveTextContent(/with no further progress, 10 arrives in 3 cycles/i);
});

it('holds the track at a pending emergency decision instead of game over while the facilitator decides', () => {
  const { rerender } = render(
    <PursuitTracker currentTurn={5} shipId="aegis" shipName="AEGIS" shipCoordinate="0000"
      pursuitValue={10} pursuitEmergencyWindowStatus="awaiting-gm-decision" />,
  );

  const tracker = screen.getByRole('region', { name: 'Pursuit tracker' });
  expect(tracker).toHaveTextContent('SURROUNDED // FACILITATOR DECIDING ON AN EMERGENCY JUMP');
  expect(tracker).not.toHaveTextContent('GAME OVER');

  rerender(
    <PursuitTracker currentTurn={5} shipId="aegis" shipName="AEGIS" shipCoordinate="0000"
      pursuitValue={10} pursuitEmergencyWindowStatus="offered" />,
  );
  expect(tracker).toHaveTextContent('SURROUNDED // EMERGENCY JUMP OFFERED');
  expect(tracker).not.toHaveTextContent('GAME OVER');
});
