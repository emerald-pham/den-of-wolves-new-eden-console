import { act, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { WolfAttackMemberView } from '@/types/game';
import { useSessionStore } from '@/store/useSessionStore';
import { WolfAttackDradisPanel, WolfAttackDradisView } from './WolfAttackDradis';

const STAMP = '2026-10-04T12:00:00.000Z';

function result(
  patch: Partial<WolfAttackMemberView['results'][number]> = {},
): WolfAttackMemberView['results'][number] {
  return {
    range: 'long',
    sourceId: 'aegis:missile-launchers',
    targetId: 'dione',
    bearing: null,
    contactReference: 'ship:dione',
    effect: 'Missile hit',
    outcome: { damage: 2, destroyed: false },
    serverTime: STAMP,
    ...patch,
  };
}

function view(patch: Partial<WolfAttackMemberView> = {}): WolfAttackMemberView {
  return {
    type: 'wolf-attack-member-view',
    schemaVersion: 1,
    sessionId: 'session-1',
    attackId: 'attack-1',
    turn: 2,
    revision: 7,
    status: 'declared',
    phase: 'active',
    currentStep: 'medium-range',
    range: 'medium',
    deadlineAt: '2026-10-04T12:10:00.000Z',
    serverTime: STAMP,
    visibility: 'members',
    redaction: ['composition', 'unresolved-dice', 'facilitator-notes', 'intervention-state'],
    results: [],
    ...patch,
  };
}

describe('Wolf attack DRADIS presenter', () => {
  it('shows current phase and committed source, local target, bearing, effect, and outcome', () => {
    render(
      <WolfAttackDradisView
        view={view({ results: [result()] })}
        visibleTargetIds={['dione']}
      />,
    );

    const region = screen.getByRole('region', { name: /wolf attack dradis/i });
    expect(region).toHaveTextContent(/medium range/i);
    const row = within(region).getByRole('listitem');
    expect(row).toHaveTextContent(/source.*aegis.*missile/i);
    expect(row).toHaveTextContent(/target.*dione/i);
    expect(row).toHaveTextContent(/bearing.*(unknown|unavailable|not published)/i);
    expect(row).toHaveTextContent(/effect.*missile hit/i);
    expect(row).toHaveTextContent(/outcome.*2 damage/i);
    expect(region.querySelectorAll('[data-x], [data-y]')).toHaveLength(0);
  });

  it('renders only local fleet targets while keeping opaque Wolf contacts textual', () => {
    const current = view({
      results: [
        result(),
        result({
          sourceId: 'pdf-escort-wing',
          targetId: 'shepherd',
          contactReference: 'ship:shepherd',
          effect: 'Escort attack hit',
        }),
        result({
          sourceId: 'aegis-alpha-wing',
          targetId: 'opaque-wolf-contact-17',
          bearing: null,
          contactReference: 'Wolf contact 3',
          effect: 'Fighter Wing attack hit',
        }),
        result({
          sourceId: 'highwall',
          targetId: null,
          contactReference: 'Highwall Cannon',
          effect: 'Highwall Cannon missed',
          outcome: { damage: 0 },
        }),
      ],
    });
    render(<WolfAttackDradisView view={current} visibleTargetIds={['dione']} />);

    const region = screen.getByRole('region', { name: /wolf attack dradis/i });
    const list = within(region).getByRole('list', { name: /committed/i });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(region).toHaveTextContent(/dione/i);
    expect(region).toHaveTextContent(/wolf contact 3/i);
    expect(region).toHaveTextContent(/highwall cannon missed/i);
    expect(region).not.toHaveTextContent(/shepherd/i);
    expect(region).not.toHaveTextContent(/opaque-wolf-contact-17/i);
    expect(rows[1]).toHaveTextContent(/bearing.*(unknown|unavailable|not published)/i);
    expect(rows[2]).toHaveTextContent(/target.*(none|unassigned|unavailable)/i);
  });

  it('shows a published numeric bearing verbatim and marks a completed attack', () => {
    const published = view({
      status: 'resolved',
      currentStep: 'resolved',
      range: null,
      results: [result({ bearing: 42 })],
    });
    render(<WolfAttackDradisView view={published} visibleTargetIds={['dione']} />);

    const region = screen.getByRole('region', { name: /wolf attack dradis/i });
    expect(region).toHaveTextContent(/attack complete/i);
    expect(within(region).getByRole('listitem')).toHaveTextContent(/bearing.*42(?:\.0+)?\s*°/i);
  });

  it('does not render hidden preparation, rolls, facilitator notes, or actor identity', () => {
    const privateResult = {
      ...result(),
      rolls: [6],
      actorUid: 'private-actor-uid-sentinel',
      gmNote: 'private-facilitator-note-sentinel',
    } as unknown as WolfAttackMemberView['results'][number];
    const privateView = {
      ...view({ results: [privateResult] }),
      preparation: {
        shipIds: ['hidden-wolf-composition-sentinel'],
        notes: 'hidden-preparation-note-sentinel',
      },
    } as unknown as WolfAttackMemberView;
    const { container } = render(
      <WolfAttackDradisView view={privateView} visibleTargetIds={['dione']} />,
    );

    expect(container).not.toHaveTextContent(/private-actor-uid-sentinel/i);
    expect(container).not.toHaveTextContent(/private-facilitator-note-sentinel/i);
    expect(container).not.toHaveTextContent(/hidden-wolf-composition-sentinel/i);
    expect(container).not.toHaveTextContent(/hidden-preparation-note-sentinel/i);
    expect(container).not.toHaveTextContent(/rolls/i);
  });
});

// #596 (596-A3): a choice lost to a lapse reads in the DRADIS as it does in the attack status: the
// holder's role as its source and the lexicon line as its effect, never a raw source id or a dice outcome.
describe('Wolf attack DRADIS lines of choices lost to a lapse', () => {
  it.each([
    ['targeting', 'targeting-lapse-commander-rerolls', null, 'Wolf Commander', 'Targeting', 'None',
      'Wolf Commander targeting rerolls unused; the Commander lost their fleet link before choosing them'],
    ['boarding', 'boarding-lapse-commander', null, 'Wolf Commander', 'Boarding', 'None',
      'Wolf Commander did not lead the boarding; the Commander lost their fleet link before choosing'],
    ['boarding', 'boarding-lapse-pallas-relocation', 'dione', 'Pallas', 'Boarding', 'Dione',
      'Pallas stayed docked; its holder lost their fleet link before choosing a relocation'],
  ] as const)('names %s %s by its holder', (range, sourceId, targetId, holder, label, target, effect) => {
    render(<WolfAttackDradisView view={view({ currentStep: 'boarding', range: null,
      results: [result({ range, sourceId, targetId, contactReference: holder, effect, outcome: {} })] })}
    visibleTargetIds={['dione']} />);
    const row = within(screen.getByRole('list', { name: 'Committed attack results' })).getByRole('listitem');
    expect(row).toHaveTextContent(label);
    expect(row).toHaveTextContent(`Source${holder}`);
    expect(row).toHaveTextContent(`Target${target}`);
    expect(row).toHaveTextContent(`Effect${effect}`);
    expect(row).not.toHaveTextContent(/lapse (commander|pallas)|targeting range/i);
    expect(row).not.toHaveTextContent('Committed effect recorded');
  });
});

it('reads the lost Commander choices sent beside the results, in attack order (#596)', () => {
  const rerolls = 'Wolf Commander targeting rerolls unused; the Commander lost their fleet link before choosing them';
  render(<WolfAttackDradisView view={view({ currentStep: 'boarding', range: null,
    results: [result({ range: 'long' })],
    lapseResults: [result({ range: 'targeting', sourceId: 'targeting-lapse-commander-rerolls', targetId: null,
      contactReference: 'Wolf Commander', effect: rerolls, outcome: {} })] })}
  visibleTargetIds={['dione']} />);
  const items = within(screen.getByRole('list', { name: 'Committed attack results' })).getAllByRole('listitem');
  expect(items).toHaveLength(2);
  expect(items[0]).toHaveTextContent(`Effect${rerolls}`);
  expect(items[1]).toHaveTextContent('Missile hit');
});

describe('Wolf attack DRADIS live adapter', () => {
  it('subscribes to the supplied current session and rejects foreign or late session views', () => {
    const listeners: Array<{
      sessionId: string;
      publish: (next: WolfAttackMemberView | null) => void;
    }> = [];
    const subscribe = vi.fn((
      sessionId: string,
      publish: (next: WolfAttackMemberView | null) => void,
    ) => {
      listeners.push({ sessionId, publish });
      return vi.fn();
    });
    const { rerender } = render(
      <WolfAttackDradisPanel
        sessionId="session-1"
        enabled
        visibleTargetIds={['dione']}
        subscribe={subscribe}
      />,
    );
    expect(subscribe).toHaveBeenCalledWith('session-1', expect.any(Function));
    const oldSessionListener = listeners[0]!.publish;
    act(() => oldSessionListener(view({ results: [result()] })));
    expect(screen.getByRole('region', { name: /wolf attack dradis/i })).toHaveTextContent(/dione/i);

    rerender(
      <WolfAttackDradisPanel
        sessionId="session-2"
        enabled
        visibleTargetIds={['dione']}
        subscribe={subscribe}
      />,
    );
    expect(screen.queryByRole('region', { name: /wolf attack dradis/i })).not.toBeInTheDocument();
    expect(subscribe).toHaveBeenLastCalledWith('session-2', expect.any(Function));

    act(() => oldSessionListener(view({ results: [result()] })));
    expect(screen.queryByText(/session-1/i)).not.toBeInTheDocument();
    act(() => listeners[1]!.publish(view({ sessionId: 'session-1', results: [result()] })));
    expect(screen.queryByRole('region', { name: /wolf attack dradis/i })).not.toBeInTheDocument();
    act(() => listeners[1]!.publish(view({ sessionId: 'session-2', results: [result()] })));
    expect(screen.getByRole('region', { name: /wolf attack dradis/i })).toHaveTextContent(/dione/i);
  });

  it('withdraws on authority loss, drops stale revisions, and replaces the view after reconnect', () => {
    const listeners: Array<(next: WolfAttackMemberView | null) => void> = [];
    const unsubscribed: string[] = [];
    const subscribe = vi.fn((
      sessionId: string,
      publish: (next: WolfAttackMemberView | null) => void,
    ) => {
      listeners.push(publish);
      return () => { unsubscribed.push(sessionId); };
    });
    const props = {
      sessionId: 'session-1',
      visibleTargetIds: ['dione'],
      subscribe,
    };
    const { rerender } = render(<WolfAttackDradisPanel {...props} enabled />);
    const original = view({ revision: 9, results: [result({ effect: 'current revision result' })] });
    act(() => listeners[0]!(original));
    expect(screen.getByRole('region', { name: /wolf attack dradis/i })).toHaveTextContent(/current revision result/i);

    act(() => listeners[0]!(view({ revision: 8, results: [result({ effect: 'stale revision result' })] })));
    expect(screen.getByRole('region', { name: /wolf attack dradis/i })).toHaveTextContent(/current revision result/i);
    expect(screen.queryByText(/stale revision result/i)).not.toBeInTheDocument();

    rerender(<WolfAttackDradisPanel {...props} enabled={false} />);
    expect(screen.queryByRole('region', { name: /wolf attack dradis/i })).not.toBeInTheDocument();
    expect(unsubscribed).toContain('session-1');
    act(() => listeners[0]!(original));
    expect(screen.queryByRole('region', { name: /wolf attack dradis/i })).not.toBeInTheDocument();

    rerender(<WolfAttackDradisPanel {...props} enabled />);
    const reconnected = listeners.at(-1)!;
    act(() => reconnected(null));
    expect(screen.queryByRole('region', { name: /wolf attack dradis/i })).not.toBeInTheDocument();
    act(() => reconnected(original));
    expect(screen.getByRole('region', { name: /wolf attack dradis/i })).toHaveTextContent(/current revision result/i);
  });

  it('reopens after an expired member’s listener is denied and shows the attack after the next accepted resume', () => {
    useSessionStore.getState().reset();
    useSessionStore.setState({ me: { uid: 'u1', sessionId: 'session-1', role: 'player', connectionGeneration: 2 } as never });
    // A fake listener: a denied read reports no view and ends; it delivers nothing more.
    const listeners: Array<{ publish: (next: WolfAttackMemberView | null) => void; ended: boolean }> = [];
    const subscribe = (_sessionId: string, publish: (next: WolfAttackMemberView | null) => void) => {
      const listener = { publish, ended: false };
      listeners.push(listener);
      return () => { listener.ended = true; };
    };
    const deliver = (next: WolfAttackMemberView | null) => listeners.filter((listener) => !listener.ended)
      .forEach((listener) => { listener.publish(next); if (next === null) listener.ended = true; });
    render(<WolfAttackDradisPanel sessionId="session-1" enabled visibleTargetIds={['dione']} subscribe={subscribe} />);
    act(() => deliver(view({ revision: 7, results: [] })));

    act(() => deliver(null));
    act(() => useSessionStore.setState((state) => ({ me: { ...state.me!, connectionGeneration: 3 } as never })));
    act(() => deliver(view({ revision: 8, results: [result({ effect: 'aftermath after resume' })] })));

    expect(screen.getByRole('region', { name: /wolf attack dradis/i })).toHaveTextContent(/aftermath after resume/i);
  });

  it('reapplies local target visibility immediately when the current plot changes', () => {
    const listeners: Array<(next: WolfAttackMemberView | null) => void> = [];
    const subscribe = vi.fn((
      _sessionId: string,
      publish: (next: WolfAttackMemberView | null) => void,
    ) => {
      listeners.push(publish);
      return vi.fn();
    });
    const { rerender } = render(
      <WolfAttackDradisPanel
        sessionId="session-1"
        enabled
        visibleTargetIds={['dione']}
        subscribe={subscribe}
      />,
    );
    act(() => listeners[0]!(view({ results: [result()] })));
    expect(screen.getByRole('region', { name: /wolf attack dradis/i })).toHaveTextContent(/dione/i);

    rerender(
      <WolfAttackDradisPanel
        sessionId="session-1"
        enabled
        visibleTargetIds={['shepherd']}
        subscribe={subscribe}
      />,
    );
    expect(screen.queryByRole('region', { name: /wolf attack dradis/i })).not.toHaveTextContent(/dione/i);
  });
});

// #617 (coordinator's choice): every Wolf attack screen reads one clock. The DRADIS shows the
// deadline and each committed time as the reader's local clock time, like the attack status and
// choice panels, not "HH:MM:SS UTC"; the ISO instant stays in dateTime.
describe('Wolf attack DRADIS times (#617)', () => {
  const clock = /^\d{1,2}[:.]\d{2}[:.]00(\s?[AaPp]\.?\s?[Mm]\.?)?$/u;

  it('shows the deadline and each committed time as a local clock time', () => {
    const { container } = render(<WolfAttackDradisView view={view({ results: [result()] })} visibleTargetIds={['dione']} />);
    const times = [...container.querySelectorAll('time')];
    expect(times.map((time) => time.dateTime)).toEqual(['2026-10-04T12:10:00.000Z', STAMP]);
    for (const time of times) expect(time.textContent).toMatch(clock);
    expect(container.textContent).not.toMatch(/UTC/);
  });
});

// #617: the DRADIS and the attack status share one source-name list, so an aftermath line reads
// by name ("Doctor // Medical Aid"), not as its id with the dashes removed.
it('names an aftermath source by its readable name (#617)', () => {
  render(<WolfAttackDradisView view={view({ status: 'resolved', currentStep: 'resolved', results: [
    result({ range: 'boarding', sourceId: 'doctor-medical-aid', targetId: 'dione', contactReference: 'dione medical-aid result' }),
  ] })} visibleTargetIds={['dione']} />);
  expect(screen.getByRole('listitem')).toHaveTextContent(/Source\s*Doctor \/\/ Medical Aid/);
});

// #617 round 3: a finished attack's headline reads when its resolution committed (the records the
// server writes with the resolution), not the view's last projection time; with no such record it
// reads "Committed" with no time.
describe('Wolf attack DRADIS resolution time (#617)', () => {
  const finished = (results: WolfAttackMemberView['results']) => view({ status: 'resolved', currentStep: 'resolved',
    serverTime: '2026-10-04T12:30:00.000Z', results });

  it('heads a finished attack with its resolution commit time', () => {
    const { container } = render(<WolfAttackDradisView view={finished([
      result({ range: 'boarding', sourceId: 'wolf-attack-damage', contactReference: 'dione damage record',
        serverTime: '2026-10-04T12:20:00.000Z' }),
      result({ range: 'boarding', sourceId: 'doctor-medical-aid', contactReference: 'dione medical-aid result',
        serverTime: '2026-10-04T12:25:00.000Z' }),
    ])} visibleTargetIds={['dione']} />);
    const headline = container.querySelector('.wolf-attack-dradis__stamp');
    expect(headline).toHaveTextContent(/^Committed \/\/ /);
    expect(headline?.querySelector('time')?.dateTime).toBe('2026-10-04T12:20:00.000Z');
  });

  it('heads a finished attack with no time when no resolution record carries one', () => {
    const { container } = render(<WolfAttackDradisView view={finished([result()])} visibleTargetIds={['dione']} />);
    const headline = container.querySelector('.wolf-attack-dradis__stamp');
    expect(headline).toHaveTextContent(/^Committed$/);
    expect(headline?.querySelector('time')).toBeNull();
  });
});

// #617 round 3: no DRADIS time shows the raw ISO instant on hover; <time dateTime> carries it.
it('shows no raw ISO instant in a time tooltip (#617)', () => {
  const { container } = render(<WolfAttackDradisView view={view({ results: [result()] })} visibleTargetIds={['dione']} />);
  const times = [...container.querySelectorAll('time')];
  expect(times).toHaveLength(2);
  for (const time of times) expect(time.getAttribute('title') ?? '').not.toMatch(/\d{4}-\d{2}-\d{2}T/);
});
