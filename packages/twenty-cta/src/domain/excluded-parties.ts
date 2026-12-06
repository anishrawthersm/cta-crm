// Twin of packages/twenty-apps/internal/cta-crm/src/domain/excluded-parties.ts; keep both in step.
// INSTRUCTIONS.md §4, §6: SA Rawther Spices P Ltd items are escalated to Anish, never processed.
const EXCLUDED_PARTY_PATTERNS = [/\bs\.?\s*a\.?\s*rawther\b/i, /\brawther\s+spices\b/i];

export const mentionsExcludedParty = (values: ReadonlyArray<string | null | undefined>): boolean =>
  values.some((value) => typeof value === 'string' && EXCLUDED_PARTY_PATTERNS.some((pattern) => pattern.test(value)));
