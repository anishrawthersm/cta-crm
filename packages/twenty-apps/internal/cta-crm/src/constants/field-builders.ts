import { FieldType } from 'twenty-sdk/define';

import { buildSelectOptions, type SelectOptionSpec } from './build-select-options';

type CommonFieldInput = {
  universalIdentifier: string;
  name: string;
  label: string;
  icon: string;
  description?: string;
};

export const textField = (input: CommonFieldInput & { isUnique?: boolean }) => ({
  ...input,
  type: FieldType.TEXT as const,
  isNullable: true as const,
});

// Apps cannot create NUMERIC fields, so quantities use NUMBER; money uses CURRENCY (micros).
export const numericField = (input: CommonFieldInput) => ({
  ...input,
  type: FieldType.NUMBER as const,
  isNullable: true as const,
});

export const numberField = (input: CommonFieldInput & { defaultValue?: number }) => ({
  ...input,
  type: FieldType.NUMBER as const,
  isNullable: true as const,
});

export const booleanField = (input: CommonFieldInput & { defaultValue: boolean }) => ({
  ...input,
  type: FieldType.BOOLEAN as const,
  isNullable: false as const,
});

export const dateField = (input: CommonFieldInput) => ({
  ...input,
  type: FieldType.DATE as const,
  isNullable: true as const,
});

export const dateTimeField = (input: CommonFieldInput) => ({
  ...input,
  type: FieldType.DATE_TIME as const,
  isNullable: true as const,
});

export const currencyField = (input: CommonFieldInput) => ({
  ...input,
  type: FieldType.CURRENCY as const,
  isNullable: true as const,
});

export const linksField = (input: CommonFieldInput) => ({
  ...input,
  type: FieldType.LINKS as const,
  isNullable: true as const,
});

export const rawJsonField = (input: CommonFieldInput) => ({
  ...input,
  type: FieldType.RAW_JSON as const,
  isNullable: true as const,
});

export const selectField = (
  input: CommonFieldInput & { options: readonly SelectOptionSpec[]; defaultValue?: string },
) => {
  const { options, defaultValue, ...common } = input;

  return {
    ...common,
    type: FieldType.SELECT as const,
    isNullable: true as const,
    options: buildSelectOptions(input.universalIdentifier, options),
    ...(defaultValue === undefined ? {} : { defaultValue: `'${defaultValue}'` }),
  };
};

export const multiSelectField = (input: CommonFieldInput & { options: readonly SelectOptionSpec[] }) => {
  const { options, ...common } = input;

  return {
    ...common,
    type: FieldType.MULTI_SELECT as const,
    isNullable: true as const,
    options: buildSelectOptions(input.universalIdentifier, options),
  };
};

export const filesField = (input: CommonFieldInput & { maxNumberOfValues: number }) => {
  const { maxNumberOfValues, ...common } = input;

  return {
    ...common,
    type: FieldType.FILES as const,
    isNullable: true as const,
    universalSettings: { maxNumberOfValues },
  };
};
