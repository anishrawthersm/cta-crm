import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Pool } from 'pg';

import { CONSENT_POLICY_VERSION } from '../domain/consent/consent-ledger.js';
import { contactPointKey } from '../domain/consent/contact-point-key.js';
import { addSuppressionInTransaction, GLOBAL_SCOPE, listScope, listSuppressions } from '../domain/suppression/suppression-store.js';
import { readUnsubscribeToken, type UnsubscribeTarget } from '../domain/suppression/unsubscribe-token.js';
import type { PayloadCipher } from '../platform/crypto/payload-cipher.js';
import { withTenantTransaction } from '../platform/database/tenant-transaction.js';
import type { Logger } from '../platform/logging/logger.js';

export const UNSUBSCRIBE_PATH = '/u/v1/unsubscribe';
export const PREFERENCES_PATH = '/u/v1/preferences';
const MAX_FORM_BYTES = 4096;

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

const maskEmail = (email: string) => {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 2)}${'*'.repeat(Math.max(local.length - 2, 1))}@${domain}`;
};

const sendText = (response: ServerResponse, status: number, body: string) => {
  response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
  response.end(body);
};

const sendPage = (response: ServerResponse, status: number, title: string, body: string) => {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
    'referrer-policy': 'no-referrer',
  });
  response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
    `<title>${escapeHtml(title)}</title><style>body{font-family:Verdana,sans-serif;font-size:14px;max-width:32rem;margin:3rem auto;padding:0 1rem}button{margin:.25rem 0}</style>` +
    `</head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`);
};

const readForm = (request: IncomingMessage): Promise<URLSearchParams> =>
  new Promise((resolve, reject) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
      if (body.length > MAX_FORM_BYTES) {
        request.destroy();
        reject(new Error('Form too large'));
      }
    });
    request.on('end', () => resolve(new URLSearchParams(body)));
    request.on('error', reject);
  });

// Unsubscribe from one list, or from all marketing (suppression plus a consent opt-out).
const applyUnsubscribe = (pool: Pool, target: UnsubscribeTarget, everything: boolean, source: string) =>
  withTenantTransaction(pool, target.workspaceId, async (client) => {
    const scope = everything || target.listId === undefined ? GLOBAL_SCOPE : listScope(target.listId);
    const outcome = await addSuppressionInTransaction(client, target.workspaceId, { email: target.email, scope, reason: 'unsubscribe', source, evidence: { policyVersion: CONSENT_POLICY_VERSION } });

    if (scope === GLOBAL_SCOPE) {
      await client.query(
        `INSERT INTO cta.consent_event (id, workspace_id, channel, contact_point_key, purpose, status, source_event_type, evidence, occurred_at)
         VALUES ($1, $2, 'email', $3, 'marketing', 'opted_out', $4, $5, now())`,
        [randomUUID(), target.workspaceId, contactPointKey({ channel: 'email', email: target.email }), source, { listId: target.listId ?? null }],
      );
    }

    return { scope, outcome };
  });

export type PreferenceRouteContext = { pool: Pool; cipher: PayloadCipher | undefined; logger: Logger };

// RFC 8058 one-click unsubscribe and a token-based preference centre (spec §6.3, §7).
// GET never changes state, so link scanners that prefetch the URL cannot unsubscribe anyone.
export const handlePreferenceRoute = async (request: IncomingMessage, response: ServerResponse, path: string, { pool, cipher, logger }: PreferenceRouteContext): Promise<boolean> => {
  if (path !== UNSUBSCRIBE_PATH && path !== PREFERENCES_PATH) {
    return false;
  }

  const token = new URL(request.url ?? '/', 'http://ingress.local').searchParams.get('t') ?? '';
  const target = cipher === undefined ? undefined : readUnsubscribeToken(cipher, token);

  if (target === undefined) {
    sendText(response, 404, 'This link is not valid. Reply to the email and we will remove you by hand.');
    return true;
  }

  if (path === UNSUBSCRIBE_PATH) {
    if (request.method !== 'POST') {
      sendText(response, 405, 'Use the unsubscribe link in the email footer.');
      return true;
    }
    const result = await applyUnsubscribe(pool, target, false, 'list_unsubscribe_one_click');
    logger.info('One-click unsubscribe applied', { workspaceId: target.workspaceId, scope: result.scope, outcome: result.outcome });
    sendText(response, 200, 'You have been unsubscribed.');
    return true;
  }

  const action = request.method === 'POST' ? (await readForm(request)).get('action') : undefined;

  if (action === 'unsubscribe_list' || action === 'unsubscribe_all') {
    const result = await applyUnsubscribe(pool, target, action === 'unsubscribe_all', 'preference_center');
    logger.info('Preference centre unsubscribe applied', { workspaceId: target.workspaceId, scope: result.scope, outcome: result.outcome });
  } else if (request.method !== 'GET') {
    sendText(response, 400, 'Unknown action.');
    return true;
  }

  const suppressions = await listSuppressions(pool, target.workspaceId, target.email);
  const allMarketingOff = suppressions.some((row) => row.scope === GLOBAL_SCOPE);
  const listOff = target.listId !== undefined && suppressions.some((row) => row.scope === listScope(target.listId as string));
  const state = allMarketingOff
    ? '<p>You will not receive marketing email from us. Replies to your own enquiries and order mail still reach you.</p>'
    : listOff ? '<p>You are unsubscribed from this list.</p>' : '<p>You are subscribed.</p>';
  const buttons = allMarketingOff
    ? ''
    : `<form method="post">${target.listId !== undefined && !listOff ? '<button name="action" value="unsubscribe_list">Unsubscribe from this list</button><br>' : ''}` +
      '<button name="action" value="unsubscribe_all">Stop all marketing email</button></form>';

  sendPage(response, 200, 'Email preferences', `<p>Address: ${escapeHtml(maskEmail(target.email))}</p>${state}${buttons}`);
  return true;
};
