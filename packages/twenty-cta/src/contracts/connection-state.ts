import { z } from 'zod';

// Spec §5.1: one progress state per connection and per capability.
export const CONNECTION_STATES = [
  'unconfigured',
  'setup_required',
  'verification_pending',
  'connected',
  'degraded',
  'reauthorization_required',
  'paused',
  'disconnected',
] as const;

export const connectionStateSchema = z.enum(CONNECTION_STATES);

export type ConnectionState = z.infer<typeof connectionStateSchema>;

const INGRESS_ACCEPTING_STATES: ReadonlySet<ConnectionState> = new Set([
  'verification_pending',
  'connected',
  'degraded',
  'reauthorization_required',
]);

export const isAcceptingInboundTraffic = (state: ConnectionState): boolean =>
  INGRESS_ACCEPTING_STATES.has(state);
