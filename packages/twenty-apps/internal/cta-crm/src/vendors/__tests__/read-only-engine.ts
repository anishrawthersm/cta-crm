import type { EngineClient } from 'src/command/engine-client';

export const READ_ONLY_ENGINE: EngineClient = {
  planCommand: async () => ({ status: 'unavailable', reason: 'off' }),
  readDocument: async () => ({ status: 'unavailable', reason: 'off' }),
  queueEmail: async () => ({ status: 'unavailable', reason: 'off' }),
  suppress: async () => ({ ok: false, reason: 'off' }),
  aiSpend: async () => ({ ok: false, reason: 'off' }),
  health: async () => ({ ok: false, reason: 'off' }),
};
