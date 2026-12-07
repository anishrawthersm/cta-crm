import { describe, expect, it } from 'vitest';

import { findExcludedPartyMatch } from '../excluded-parties';

describe('excluded parties', () => {
  it('matches the excluded company in its common spellings', () => {
    for (const value of ['SA Rawther Spices P Ltd', 'S.A. Rawther Spices', 's a rawther', 'Rawther Spices Pvt Ltd']) {
      expect(findExcludedPartyMatch([value])).toBe(value);
    }
  });

  it('does not match the Rawther surname on its own or unrelated parties', () => {
    expect(
      findExcludedPartyMatch(['Anish Rawther', 'anish@centraltradeagency.co.in', 'Spices Board India', null, undefined]),
    ).toBeUndefined();
  });
});
