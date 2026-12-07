import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// AES-256-GCM with a keyring so keys can rotate: new data uses the first key, old data
// names its key ID. Keys come from the environment as `id:base64key,id2:base64key`.
export type PayloadCipher = {
  activeKeyId: string;
  encrypt(plaintext: Buffer, associatedData: string): Buffer;
  decrypt(ciphertext: Buffer, keyId: string, associatedData: string): Buffer;
};

const IV_BYTES = 12;
const TAG_BYTES = 16;

export class PayloadCipherError extends Error {}

export const parseKeyring = (value: string): Map<string, Buffer> => {
  const keyring = new Map<string, Buffer>();

  for (const entry of value.split(',').map((part) => part.trim()).filter(Boolean)) {
    const separator = entry.indexOf(':');
    const keyId = entry.slice(0, separator);
    const key = Buffer.from(entry.slice(separator + 1), 'base64');

    if (separator < 1 || !/^[A-Za-z0-9._-]{1,32}$/.test(keyId) || key.length !== 32) {
      throw new PayloadCipherError('Each key must be "id:base64" with a 32-byte key');
    }
    keyring.set(keyId, key);
  }

  if (keyring.size === 0) {
    throw new PayloadCipherError('Keyring is empty');
  }

  return keyring;
};

export const createPayloadCipher = (keyring: Map<string, Buffer>): PayloadCipher => {
  const [activeKeyId, activeKey] = [...keyring.entries()][0] as [string, Buffer];

  return {
    activeKeyId,
    // The associated data binds a ciphertext to its row, so a blob copied to another row fails.
    encrypt: (plaintext, associatedData) => {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', activeKey, iv).setAAD(Buffer.from(associatedData));
      const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);

      return Buffer.concat([iv, cipher.getAuthTag(), body]);
    },
    decrypt: (ciphertext, keyId, associatedData) => {
      const key = keyring.get(keyId);

      if (key === undefined) {
        throw new PayloadCipherError(`Unknown payload key ${keyId}`);
      }

      const decipher = createDecipheriv('aes-256-gcm', key, ciphertext.subarray(0, IV_BYTES)).setAAD(Buffer.from(associatedData));
      decipher.setAuthTag(ciphertext.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));

      return Buffer.concat([decipher.update(ciphertext.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
    },
  };
};

// Production refuses to run without a key; local stacks and tests may store plaintext.
export const readPayloadCipher = (environment: Record<string, string | undefined> = process.env): PayloadCipher | undefined => {
  const keys = environment.CTA_PAYLOAD_ENCRYPTION_KEYS;

  if (keys !== undefined && keys.trim() !== '') {
    return createPayloadCipher(parseKeyring(keys));
  }
  if (environment.NODE_ENV === 'production' || environment.CTA_REQUIRE_PAYLOAD_ENCRYPTION === 'true') {
    throw new PayloadCipherError('CTA_PAYLOAD_ENCRYPTION_KEYS is required when payload encryption is required');
  }

  return undefined;
};

let processCipher: { value: PayloadCipher | undefined } | undefined;

// Read once per process so every receipt writer and reader agrees on the keyring.
export const processPayloadCipher = (): PayloadCipher | undefined => {
  processCipher ??= { value: readPayloadCipher() };

  return processCipher.value;
};
