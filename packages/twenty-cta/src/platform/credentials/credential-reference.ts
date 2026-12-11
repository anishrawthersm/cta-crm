// Credentials are stored as references (spec §9), never as values. B0 supports
// environment variables; a vault scheme is added when a secret manager exists.
const ENV_REFERENCE_PATTERN = /^env:([A-Z][A-Z0-9_]*)$/;

export class CredentialReferenceError extends Error {
  constructor(
    message: string,
    readonly reference: string,
  ) {
    super(message);
    this.name = 'CredentialReferenceError';
  }
}

export const isCredentialReference = (value: string): boolean =>
  ENV_REFERENCE_PATTERN.test(value);

export const resolveCredentialReference = (
  reference: string,
  environment: Record<string, string | undefined> = process.env,
): string => {
  const match = ENV_REFERENCE_PATTERN.exec(reference);

  if (match === null) {
    throw new CredentialReferenceError(
      'Unsupported credential reference scheme',
      reference,
    );
  }

  const variableName = match[1] as string;
  const value = environment[variableName];

  if (value === undefined || value.length === 0) {
    throw new CredentialReferenceError(
      `Environment variable ${variableName} is not set`,
      reference,
    );
  }

  return value;
};
