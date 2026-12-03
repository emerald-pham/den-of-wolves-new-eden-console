import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PresidentialElectionWorkspaceView } from './PresidentialElectionWorkspace';
import { CommandFailure } from '@/lib/commandClient';
import type { PresidentialElectionProjection } from '@/types/presidentialElection';

const projection: PresidentialElectionProjection = {
  type: 'presidential-election', revision: 2, state: 'open',
  policy: { votingSystem: 'plurality', populationWeighting: 'equal', openCycle: 2, closeCycle: 2,
    vicePresidentEnabled: true, campaigning: 'prohibited', supplyUse: 'prohibited',
    campaignInstructions: 'No supplies.', tieRule: 'facilitator-choice' },
  candidates: [
    { id: 'candidate-president', displayName: 'President candidate' },
    { id: 'candidate-other', displayName: 'Other candidate' },
  ],
};

it('shows a current GM the no-write vacancy explanation and requires a second explicit acknowledgement', async () => {
  const onResolveElection = vi.fn()
    .mockRejectedValueOnce(Object.assign(new Error('A GM decision is required.'), { details: {
      resolutionRequired: 'vice-president-vacancy',
      explanation: 'The same candidate uniquely leads both ballots, and no other eligible candidate received a VP vote. No offices have changed. A current GM must explicitly record the VP office vacant.',
    } }))
    .mockResolvedValueOnce(undefined);
  render(<PresidentialElectionWorkspaceView projection={projection} live currentUserUid="gm" isFacilitator
    currentCycle={2} ballotSubmitted={false} onConfigurePolicy={vi.fn()} onCastBallot={vi.fn()}
    onResolveElection={onResolveElection} />);

  fireEvent.click(screen.getByRole('button', { name: 'Calculate and resolve election' }));
  expect(await screen.findByText(/no other eligible candidate received a VP vote/i)).toBeVisible();
  expect(screen.getByText(/No offices have changed/i)).toBeVisible();
  const confirm = screen.getByRole('button', { name: 'Confirm Vice President office vacant' });
  expect(confirm).toBeEnabled();

  fireEvent.click(confirm);
  await waitFor(() => expect(onResolveElection).toHaveBeenLastCalledWith({ confirmVicePresidentVacancy: true }));
});

it('does not expose the vacancy confirmation action to a non-facilitator', () => {
  render(<PresidentialElectionWorkspaceView projection={projection} live currentUserUid="member" isFacilitator={false}
    currentCycle={2} ballotSubmitted={false} onConfigurePolicy={vi.fn()} onCastBallot={vi.fn()}
    onResolveElection={vi.fn()} />);
  expect(screen.queryByRole('button', { name: 'Calculate and resolve election' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Confirm Vice President office vacant' })).toBeNull();
});

it('reads the vacancy explanation from a normalised failure and never shows the server text', async () => {
  const refusal = Object.assign(new Error('tally rev 7 needs gm decision'), { details: {
    resolutionRequired: 'vice-president-vacancy', explanation: 'No offices have changed. Record the VP office vacant.' } });
  const failure = new CommandFailure({ kind: 'unknown', code: 'failed-precondition',
    message: 'The command could not be completed. Refresh the live state and try again.' }, { cause: refusal });
  render(<PresidentialElectionWorkspaceView projection={projection} live currentUserUid="gm" isFacilitator
    currentCycle={2} ballotSubmitted={false} onConfigurePolicy={vi.fn()} onCastBallot={vi.fn()}
    onResolveElection={vi.fn().mockRejectedValue(failure)} />);

  fireEvent.click(screen.getByRole('button', { name: 'Calculate and resolve election' }));

  expect(await screen.findByText(/Record the VP office vacant/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Confirm Vice President office vacant' })).toBeEnabled();
  expect(screen.queryByText(/tally rev 7/)).not.toBeInTheDocument();
});

it('shows normalised copy instead of the server text when a ballot is refused', async () => {
  const refusal = Object.assign(new Error('ballot ledger rev 2 for uid member'), { code: 'functions/failed-precondition' });
  render(<PresidentialElectionWorkspaceView projection={{ ...projection, eligibleVoterUids: ['member'] } as never} live
    currentUserUid="member" isFacilitator={false} currentCycle={2} ballotSubmitted={false}
    onConfigurePolicy={vi.fn()} onCastBallot={vi.fn().mockRejectedValue(refusal)} onResolveElection={vi.fn()} />);

  fireEvent.change(screen.getByLabelText('President'), { target: { value: 'candidate-president' } });
  fireEvent.change(screen.getByLabelText('Vice President'), { target: { value: 'candidate-other' } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit secret ballot' }));

  expect(await screen.findByText('The command could not be completed. Refresh the live state and try again.')).toBeVisible();
  expect(screen.queryByText(/ballot ledger/)).not.toBeInTheDocument();
});

it('shows the split-fleet electorate refusal naming the waiting voters and fixes it only on explicit confirmation (#620)', async () => {
  const explanation = 'While the fleet is split, only the part of the fleet with the Dione can vote. Kara (Icebreaker) ' +
    'is in another part and cannot vote until the parts rejoin. Nothing is fixed yet: confirm to fix this electorate ' +
    'anyway, or choose voters from the Dione\'s part.';
  const refusal = Object.assign(new Error('split electorate'), { details: { resolutionRequired: 'split-electorate', explanation } });
  const failure = new CommandFailure({ kind: 'unknown', code: 'failed-precondition',
    message: 'The command could not be completed. Refresh the live state and try again.' }, { cause: refusal });
  const onConfigurePolicy = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined);
  render(<PresidentialElectionWorkspaceView projection={null} live currentUserUid="gm" isFacilitator currentCycle={2}
    ballotSubmitted={false} facilitatorVoters={[{ uid: 'u2', displayName: 'Ana' }, { uid: 'u3', displayName: 'Kara' }]}
    onConfigurePolicy={onConfigurePolicy} onCastBallot={vi.fn()} onResolveElection={vi.fn()} />);

  fireEvent.click(screen.getByRole('checkbox', { name: 'Ana' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Kara' }));
  fireEvent.click(screen.getByRole('button', { name: 'Fix procedure before ballots' }));

  expect(await screen.findByText(explanation)).toBeVisible();
  expect(onConfigurePolicy).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Fix this electorate anyway' }));
  await waitFor(() => expect(onConfigurePolicy).toHaveBeenLastCalledWith(
    expect.objectContaining({ eligibleVoterUids: ['u2', 'u3'] }), { confirmSplitElectorate: true }));
});

// #620 review-2 N3: the split-electorate question names the voters of the electorate the
// facilitator sent. Editing the electorate withdraws it, so "Fix this electorate anyway" can
// never confirm a different electorate than the one it named.
it('withdraws the split-electorate question once the facilitator edits the electorate (#620)', async () => {
  const explanation = 'While the fleet is split, only the part of the fleet with the Dione can vote. Kara (Icebreaker) ' +
    'is in another part and cannot vote until the parts rejoin. Nothing is fixed yet: confirm to fix this electorate ' +
    'anyway, or choose voters from the Dione\'s part.';
  const refusal = Object.assign(new Error('split electorate'), { details: { resolutionRequired: 'split-electorate', explanation } });
  const onConfigurePolicy = vi.fn().mockRejectedValueOnce(refusal);
  render(<PresidentialElectionWorkspaceView projection={null} live currentUserUid="gm" isFacilitator currentCycle={2}
    ballotSubmitted={false} facilitatorVoters={[{ uid: 'u2', displayName: 'Ana' }, { uid: 'u3', displayName: 'Kara' },
      { uid: 'u4', displayName: 'Lee' }]}
    onConfigurePolicy={onConfigurePolicy} onCastBallot={vi.fn()} onResolveElection={vi.fn()} />);

  fireEvent.click(screen.getByRole('checkbox', { name: 'Ana' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Kara' }));
  fireEvent.click(screen.getByRole('button', { name: 'Fix procedure before ballots' }));
  expect(await screen.findByText(explanation)).toBeVisible();

  fireEvent.click(screen.getByRole('checkbox', { name: 'Lee' }));
  expect(screen.queryByText(explanation)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Fix this electorate anyway' })).not.toBeInTheDocument();
});
