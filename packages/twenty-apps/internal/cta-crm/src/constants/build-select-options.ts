import { v5 as uuidV5 } from 'uuid';

export type SelectOptionColor =
  | 'gray' | 'red' | 'orange' | 'yellow' | 'green' | 'turquoise' | 'sky' | 'blue' | 'purple' | 'pink';

export type SelectOptionSpec = readonly [value: string, label: string, color: SelectOptionColor];

// Option IDs derive from the field ID and value, so they stay stable without a hand-kept list.
export const buildSelectOptions = (
  fieldUniversalIdentifier: string,
  specs: readonly SelectOptionSpec[],
) =>
  specs.map(([value, label, color], position) => ({
    id: uuidV5(value, fieldUniversalIdentifier),
    value,
    label,
    position,
    color,
  }));
