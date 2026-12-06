import type { ChannelAdapter } from '../contracts/channel-adapter.type.js';

export class UnknownAdapterError extends Error {
  constructor(readonly adapterKey: string) {
    super(`No channel adapter registered for ${adapterKey}`);
    this.name = 'UnknownAdapterError';
  }
}

export type AdapterRegistry = {
  get(adapterKey: string): ChannelAdapter;
  has(adapterKey: string): boolean;
  list(): ChannelAdapter[];
};

export const createAdapterRegistry = (adapters: ChannelAdapter[]): AdapterRegistry => {
  const adaptersByKey = new Map(
    adapters.map((adapter) => [adapter.manifest.adapterKey, adapter]),
  );

  if (adaptersByKey.size !== adapters.length) {
    throw new Error('Duplicate channel adapter key');
  }

  return {
    get: (adapterKey) => {
      const adapter = adaptersByKey.get(adapterKey);

      if (adapter === undefined) {
        throw new UnknownAdapterError(adapterKey);
      }

      return adapter;
    },
    has: (adapterKey) => adaptersByKey.has(adapterKey),
    list: () => [...adaptersByKey.values()],
  };
};
