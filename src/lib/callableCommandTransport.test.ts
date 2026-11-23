import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ call: vi.fn(), callable: vi.fn() }));
vi.mock('firebase/functions', () => ({ httpsCallable: mocks.callable }));
vi.mock('./firebase', () => ({ functions: () => 'functions' }));

import { callableCommandTransport } from './commandClient';

it('sends a command through the named callable and returns its reply data', async () => {
  mocks.callable.mockReturnValue(mocks.call);
  mocks.call.mockResolvedValue({ data: { status: 'committed', requestId: 'r-1' } });

  await expect(callableCommandTransport.call('resolveWolfAttackAftermath', { sessionId: 's1', requestId: 'r-1' }))
    .resolves.toEqual({ status: 'committed', requestId: 'r-1' });
  expect(mocks.callable).toHaveBeenCalledWith('functions', 'resolveWolfAttackAftermath');
  expect(mocks.call).toHaveBeenCalledWith({ sessionId: 's1', requestId: 'r-1' });
});
