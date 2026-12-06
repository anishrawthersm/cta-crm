import type {
  ChannelAdapter,
  OptionalAdapterOperation,
} from './channel-adapter.type.js';

export type UnsupportedCapability = {
  status: 'unsupported_capability';
  adapterKey: string;
  operation: OptionalAdapterOperation;
  setupGuidance: string;
};

type OperationInput<TOperation extends OptionalAdapterOperation> = Parameters<
  NonNullable<ChannelAdapter[TOperation]>
>[0];

type OperationResult<TOperation extends OptionalAdapterOperation> = Awaited<
  ReturnType<NonNullable<ChannelAdapter[TOperation]>>
>;

const OPERATION_CAPABILITY: Record<OptionalAdapterOperation, string> = {
  sync: 'sync_history',
  send: 'send',
  reconcile: 'show_receipts',
  renew: 'receive',
};

export const invokeOptionalOperation = async <
  TOperation extends OptionalAdapterOperation,
>(
  adapter: ChannelAdapter,
  operation: TOperation,
  input: OperationInput<TOperation>,
): Promise<
  | { status: 'ok'; result: OperationResult<TOperation> }
  | UnsupportedCapability
> => {
  const implementation = adapter[operation] as
    | ((
        operationInput: OperationInput<TOperation>,
      ) => Promise<OperationResult<TOperation>>)
    | undefined;

  if (implementation === undefined) {
    const declaration = adapter.manifest.capabilities.find(
      (capability) => capability.capability === OPERATION_CAPABILITY[operation],
    );

    return {
      status: 'unsupported_capability',
      adapterKey: adapter.manifest.adapterKey,
      operation,
      setupGuidance:
        declaration?.setupGuidance ??
        `${adapter.manifest.displayName} does not support ${operation}.`,
    };
  }

  return { status: 'ok', result: await implementation.call(adapter, input) };
};
