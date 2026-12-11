import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// Tencent's callback scheme shared by Official Accounts and WeCom: SHA-1 over the sorted
// strings, and AES-256-CBC with key = base64(EncodingAESKey + "="), IV = key[0..16], PKCS#7 to 32.
export const wechatSignature = (...parts: string[]) => createHash('sha1').update([...parts].sort().join('')).digest('hex');

export const signatureMatches = (provided: string | undefined, expected: string) => {
  const a = Buffer.from(provided ?? '');
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

const aesKey = (encodingAesKey: string) => {
  const key = Buffer.from(`${encodingAesKey}=`, 'base64');
  if (key.length !== 32) throw new Error('EncodingAESKey must be 43 characters');
  return key;
};

export class WechatDecryptError extends Error {}

// Returns the message and the receiver ID (Official Account AppID or WeCom CorpID) it was sealed for.
export const decryptWechatMessage = (encodingAesKey: string, encrypted: string): { message: string; receiverId: string } => {
  const key = aesKey(encodingAesKey);
  const decipher = createDecipheriv('aes-256-cbc', key, key.subarray(0, 16)).setAutoPadding(false);
  const padded = Buffer.concat([decipher.update(Buffer.from(encrypted, 'base64')), decipher.final()]);
  const padding = padded.at(-1) ?? 0;

  if (padding < 1 || padding > 32) throw new WechatDecryptError('Bad padding');
  const plain = padded.subarray(0, padded.length - padding);
  const length = plain.readUInt32BE(16);
  if (20 + length > plain.length) throw new WechatDecryptError('Bad length');

  return { message: plain.subarray(20, 20 + length).toString('utf8'), receiverId: plain.subarray(20 + length).toString('utf8') };
};

// Used by tests and for any future passive reply.
export const encryptWechatMessage = (encodingAesKey: string, message: string, receiverId: string): string => {
  const key = aesKey(encodingAesKey);
  const body = Buffer.from(message, 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  const plain = Buffer.concat([randomBytes(16), length, body, Buffer.from(receiverId, 'utf8')]);
  const padding = 32 - (plain.length % 32);
  const cipher = createCipheriv('aes-256-cbc', key, key.subarray(0, 16)).setAutoPadding(false);

  return Buffer.concat([cipher.update(Buffer.concat([plain, Buffer.alloc(padding, padding)])), cipher.final()]).toString('base64');
};

// WeChat XML is flat: <xml><Name><![CDATA[value]]></Name>…</xml>. DOCTYPE and entities are refused,
// so no external entity or expansion attack can reach a parser (spec §6.8 "disable unsafe XML").
export const parseFlatXml = (xml: string): Record<string, string> | undefined => {
  if (xml.length > 1_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) return undefined;
  const root = /^\s*(?:<\?xml[^>]*\?>\s*)?<xml>([\s\S]*)<\/xml>\s*$/.exec(xml)?.[1];
  if (root === undefined) return undefined;

  const fields: Record<string, string> = {};
  for (const match of root.matchAll(/<([A-Za-z][A-Za-z0-9_]*)>(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/\1>/g)) {
    fields[match[1] as string] = match[2] ?? (match[3] ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }

  return fields;
};
