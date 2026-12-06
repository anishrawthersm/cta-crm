import { describe, expect, it } from 'vitest';

import { createTestChannelAdapter } from '../../connectors/test-channel/test-channel.adapter.js';
import { invokeOptionalOperation } from '../invoke-optional-operation.js';

const connection = {
  connectionId: '7d7e6f0a-1b2c-4d3e-8f90-a1b2c3d4e5f6',
  workspaceId: '11111111-1111-4111-8111-111111111111',
  adapterKey: 'test-channel',
};

describe('optional adapter operations', () => {
  it('returns unsupported_capability with setup guidance when send is missing', async () => {
    const result = await invokeOptionalOperation(createTestChannelAdapter(), 'send', {
      connection,
      logicalSendId: 'send-1',
      recipient: 'buyer@example.com',
      body: 'hello',
    });

    expect(result).toEqual({
      status: 'unsupported_capability',
      adapterKey: 'test-channel',
      operation: 'send',
      setupGuidance: 'The synthetic test channel does not implement send.',
    });
  });

  it('calls the operation when the adapter implements it', async () => {
    const adapter = {
      ...createTestChannelAdapter(),
      sync: async () => ({ nextCursor: 'cursor-2', receipts: [] }),
    };

    const result = await invokeOptionalOperation(adapter, 'sync', {
      connection,
      cursor: 'cursor-1',
    });

    expect(result).toEqual({ status: 'ok', result: { nextCursor: 'cursor-2', receipts: [] } });
  });
});
