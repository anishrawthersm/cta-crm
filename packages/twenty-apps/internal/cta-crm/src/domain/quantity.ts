import type { QuantityUnit } from './crm-values';

const KILOGRAMS_PER_UNIT: Record<Exclude<QuantityUnit, 'UNSTATED'>, number> = {
  KG: 1,
  G: 0.001,
  MT: 1000,
  QUINTAL: 100,
  LB: 0.45359237,
};

const UNIT_ALIASES: ReadonlyArray<readonly [RegExp, Exclude<QuantityUnit, 'UNSTATED'>]> = [
  [/^(kg|kgs|kilo|kilos|kilogram|kilograms)$/i, 'KG'],
  [/^(g|gm|gms|gram|grams)$/i, 'G'],
  // Indian and export trade use "ton" for the metric tonne.
  [/^(mt|t|ton|tons|tonne|tonnes|metric\s*tons?|metric\s*tonnes?)$/i, 'MT'],
  [/^(qtl|quintal|quintals)$/i, 'QUINTAL'],
  [/^(lb|lbs|pound|pounds)$/i, 'LB'],
];

export const parseQuantityUnit = (raw: string): Exclude<QuantityUnit, 'UNSTATED'> | undefined =>
  UNIT_ALIASES.find(([pattern]) => pattern.test(raw.trim()))?.[1];

// Rounded to grams so float noise never reaches stored values.
export const normaliseQuantityToKg = (
  quantity: number | null | undefined,
  unit: QuantityUnit | null | undefined,
): number | undefined => {
  if (quantity === null || quantity === undefined || !Number.isFinite(quantity) || quantity <= 0) {
    return undefined;
  }
  if (unit === null || unit === undefined || unit === 'UNSTATED') {
    return undefined;
  }

  return Math.round(quantity * KILOGRAMS_PER_UNIT[unit] * 1000) / 1000;
};

const QUANTITY_IN_TEXT_PATTERN =
  /(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(kgs?|kilos?|kilograms?|grams?|gms?|g|mt|tonnes?|tons?|metric\s*tons?|qtl|quintals?|lbs?|pounds?)\b/i;

export const extractQuantityFromText = (
  text: string,
): { quantity: number; unit: Exclude<QuantityUnit, 'UNSTATED'>; quantityKg: number } | undefined => {
  const match = QUANTITY_IN_TEXT_PATTERN.exec(text);

  if (match === null) {
    return undefined;
  }

  const quantity = Number((match[1] as string).replace(/,/g, ''));
  const unit = parseQuantityUnit(match[2] as string);
  const quantityKg = normaliseQuantityToKg(quantity, unit);

  return unit === undefined || quantityKg === undefined ? undefined : { quantity, unit, quantityKg };
};
