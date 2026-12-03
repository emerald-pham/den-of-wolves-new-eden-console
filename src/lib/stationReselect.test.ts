// #461 story 8 rule, #618 item 5: only a station chosen on the chooser for the
// station-loss notice now shown is a deliberate reselect. Another link on the
// chooser (Roles, Brief, GM) is not a station choice, and a new notice needs a
// new choice.
import { fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, expect, it } from 'vitest';
import { useSessionStore } from '@/store/useSessionStore';
import { deliberateStationChoicePending, markDeliberateStationChoice } from './stationReselect';

const stationLoss = (message: string) => ({
  kind: 'station-selection-required' as const, code: 'station-selection-required', message,
});

/** A chooser with one station link and the chooser's other links, as SessionMode renders them. */
function renderChooser(): void {
  render(createElement('main', { onClickCapture: markDeliberateStationChoice },
    createElement('a', { href: '#/ships/shepherd/roles/shepherd-scientist' }, 'Shepherd // Scientist'),
    createElement('a', { href: '#/roles' }, 'Roles'),
    createElement('a', { href: '#/brief' }, 'Open private brief'),
    createElement('a', { href: '#/gm' }, 'GM console'),
  ));
}

const click = (name: string) => {
  const link = screen.getByRole('link', { name });
  // Keep jsdom on this page: only the capture handler matters here.
  link.addEventListener('click', (event) => event.preventDefault(), { once: true });
  fireEvent.click(link);
};

beforeEach(() => {
  useSessionStore.getState().reset();
  useSessionStore.getState().setCommunicationError(stationLoss('Your previous station is no longer available.'));
});

it.each(['Roles', 'Open private brief', 'GM console'])('does not treat the chooser link %s as a station choice', (name) => {
  renderChooser();

  click(name);

  expect(deliberateStationChoicePending()).toBe(false);
});

it('needs a new choice for a new station-loss notice', () => {
  renderChooser();
  click('Shepherd // Scientist');
  expect(deliberateStationChoicePending()).toBe(true);

  useSessionStore.getState().setCommunicationError(stationLoss('Your previous station is no longer available.'));

  expect(deliberateStationChoicePending()).toBe(false);
});

it('keeps the choice while queued actions from before and after the loss are reported in the same notice (#461 story 48)', () => {
  useSessionStore.getState().setCommunicationError({
    ...stationLoss('Your previous station is no longer available.'), issuedAt: '2026-09-12T00:10:00.000Z',
  });
  renderChooser();
  click('Shepherd // Scientist');

  useSessionStore.getState().markQueuedCommandNotCompleted('2026-09-12T00:09:00.000Z');
  useSessionStore.getState().markQueuedCommandNotCompleted('2026-09-12T00:11:00.000Z');

  expect(useSessionStore.getState().communicationError).toMatchObject({ queuedAfterChange: true });
  expect(deliberateStationChoicePending()).toBe(true);
});
