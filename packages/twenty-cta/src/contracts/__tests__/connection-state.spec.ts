import { describe, expect, it } from 'vitest';

import {
  CONNECTION_STATES,
  connectionStateSchema,
  isAcceptingInboundTraffic,
} from '../connection-state.js';

describe('connection state', () => {
  it('exposes exactly the spec §5.1 progress states', () => {
    expect(CONNECTION_STATES).toEqual([
      'unconfigured',
      'setup_required',
      'verification_pending',
      'connected',
      'degraded',
      'reauthorization_required',
      'paused',
      'disconnected',
    ]);
    expect(connectionStateSchema.safeParse('live').success).toBe(false);
  });

  it('stops intake for paused, disconnected and unconfigured connections', () => {
    expect(isAcceptingInboundTraffic('connected')).toBe(true);
    expect(isAcceptingInboundTraffic('degraded')).toBe(true);
    expect(isAcceptingInboundTraffic('paused')).toBe(false);
    expect(isAcceptingInboundTraffic('disconnected')).toBe(false);
    expect(isAcceptingInboundTraffic('unconfigured')).toBe(false);
  });
});
