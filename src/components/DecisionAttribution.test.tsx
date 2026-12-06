import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import DecisionAttribution from './DecisionAttribution';

it('shows authoritative source, actor, and time when the projection supplies them', () => {
  render(
    <DecisionAttribution
      source="Printed facilitator reference"
      actorUid="gm-1"
      actorName="Bridge laptop"
      recordedAt="2026-01-01T00:00:00.000Z"
    />,
  );

  const attribution = screen.getByRole('region', { name: 'Decision attribution' });
  expect(attribution).toHaveTextContent('Decision source // Printed facilitator reference');
  expect(within(attribution).getByText('Decision actor // facilitator // Bridge laptop', { exact: true })).toBeInTheDocument();
  expect(attribution).not.toHaveTextContent('gm-1');
  expect(attribution.querySelector('time')).toHaveAttribute('dateTime', '2026-01-01T00:00:00.000Z');
});

it('states withheld identity and unavailable time without inventing metadata', () => {
  render(
    <DecisionAttribution
      source="Facilitator reference"
      actorVisibility="withheld"
    />,
  );

  const attribution = screen.getByRole('region', { name: 'Decision attribution' });
  expect(attribution).toHaveTextContent('Decision actor // facilitator identity withheld');
  expect(attribution).toHaveTextContent('Decision time // unavailable in this projection');
  expect(attribution).not.toHaveTextContent('gm-1');
});

// #645 F2: the deciding facilitator reads by name; a uid the caller cannot name is never shown.
it('names the deciding facilitator by name and never shows their uid', () => {
  const { unmount } = render(<DecisionAttribution source="Facilitator reference" actorUid="Xy7fGmUid" actorName="Bridge laptop" />);
  expect(within(screen.getByRole('region', { name: 'Decision attribution' }))
    .getByText('Decision actor // facilitator // Bridge laptop', { exact: true })).toBeInTheDocument();
  unmount();
  render(<DecisionAttribution source="Facilitator reference" actorUid="Xy7fGmUid" />);
  const attribution = screen.getByRole('region', { name: 'Decision attribution' });
  expect(within(attribution).getByText('Decision actor // facilitator', { exact: true })).toBeInTheDocument();
  expect(attribution).not.toHaveTextContent('Xy7fGmUid');
});
