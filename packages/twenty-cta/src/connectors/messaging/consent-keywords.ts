export type ConsentKeywordResult = 'opted_out' | 'opted_in';

// Carrier and Meta conventions (spec §6.4). Only a message that is just the keyword counts,
// so "yes, please quote" is not an opt-in.
const OPT_OUT = new Set(['stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit', 'opt out', 'optout', 'opt-out']);
const OPT_IN = new Set(['start', 'unstop', 'yes']);

export const detectConsentKeyword = (text: string | null | undefined): ConsentKeywordResult | undefined => {
  const normalized = (text ?? '').trim().toLowerCase().replace(/[.!]+$/, '');

  return OPT_OUT.has(normalized) ? 'opted_out' : OPT_IN.has(normalized) ? 'opted_in' : undefined;
};
