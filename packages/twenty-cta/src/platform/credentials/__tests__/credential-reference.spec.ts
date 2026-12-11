import { describe, expect, it } from 'vitest';

import {
  CredentialReferenceError,
  isCredentialReference,
  resolveCredentialReference,
} from '../credential-reference.js';

describe('credential references', () => {
  it('resolves env references without exposing the value in errors', () => {
    expect(resolveCredentialReference('env:CTA_SECRET', { CTA_SECRET: 'value' })).toBe('value');

    try {
      resolveCredentialReference('env:CTA_MISSING', {});
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(CredentialReferenceError);
      expect((error as Error).message).toBe('Environment variable CTA_MISSING is not set');
    }
  });

  it('refuses raw secrets and unknown schemes', () => {
    expect(isCredentialReference('env:CTA_SECRET')).toBe(true);
    expect(isCredentialReference('sk-live-abc')).toBe(false);
    expect(() => resolveCredentialReference('vault:cta/zoho', {})).toThrow(
      'Unsupported credential reference scheme',
    );
  });
});
