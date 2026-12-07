// INSTRUCTIONS.md §4, §6: nothing about SA Rawther Spices P Ltd is imported or acted on;
// it is escalated to Anish. Match the company name only, never the Rawther surname alone.
const EXCLUDED_PARTY_PATTERNS = [/\bs\.?\s*a\.?\s*rawther\b/i, /\brawther\s+spices\b/i];

export const ESCALATION_CONTACT = 'anish@centraltradeagency.co.in';

export const findExcludedPartyMatch = (
  values: ReadonlyArray<string | null | undefined>,
): string | undefined =>
  values.find(
    (value): value is string =>
      typeof value === 'string' &&
      EXCLUDED_PARTY_PATTERNS.some((pattern) => pattern.test(value)),
  );
