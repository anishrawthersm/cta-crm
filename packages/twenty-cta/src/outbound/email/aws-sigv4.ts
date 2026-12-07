import { createHash, createHmac } from 'node:crypto';

const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');
const hmac = (key: Buffer | string, value: string) => createHmac('sha256', key).update(value).digest();

export type AwsCredentials = { accessKeyId: string; secretAccessKey: string; sessionToken?: string };

// AWS Signature Version 4 for a JSON request with no query string. Kept small instead of
// pulling in the AWS SDK for one SES call; verified against AWS's published test vector.
export const signAwsRequest = ({
  method, url, region, service, body, credentials, now = new Date(), headers = {},
}: {
  method: string;
  url: string;
  region: string;
  service: string;
  body: string;
  credentials: AwsCredentials;
  now?: Date;
  headers?: Record<string, string>;
}): Record<string, string> => {
  const target = new URL(url);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const allHeaders: Record<string, string> = {
    ...Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value.trim()])),
    host: target.host,
    'x-amz-date': amzDate,
    ...(credentials.sessionToken === undefined ? {} : { 'x-amz-security-token': credentials.sessionToken }),
  };
  const names = Object.keys(allHeaders).sort();
  const canonicalRequest = [
    method,
    target.pathname.split('/').map((segment) => encodeURIComponent(decodeURIComponent(segment))).join('/') || '/',
    '',
    names.map((name) => `${name}:${allHeaders[name]}\n`).join(''),
    names.join(';'),
    sha256Hex(body),
  ].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, day), region), service), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  return {
    ...allHeaders,
    authorization: `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
};
