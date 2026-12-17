import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';

import { withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import { contactPointKey } from '../consent/contact-point-key.js';
import { VERIFICATION_STATUSES, type VerificationEvidence } from './cta-send-rules.js';

export const verificationInputSchema = z.object({
  email: z.email().max(254),
  status: z.enum(VERIFICATION_STATUSES),
  guessed: z.boolean().default(false),
  verifier: z.string().min(1).max(60).default('listclean'),
  verifiedAt: z.iso.datetime({ offset: true }).optional(),
});

export type VerificationInput = z.input<typeof verificationInputSchema>;

// The CRM is the source of the evidence; the latest report for an address replaces the last one.
export const recordEmailVerificationsInTransaction = async (client: PoolClient, workspaceId: string, inputs: VerificationInput[]) => {
  let recorded = 0;
  for (const raw of inputs) {
    const input = verificationInputSchema.parse(raw);
    const key = contactPointKey({ channel: 'email', email: input.email });
    if (key === undefined) continue;
    await client.query(
      `INSERT INTO cta.email_verification (workspace_id, contact_point_key, status, guessed, verifier, verified_at, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (workspace_id, contact_point_key) DO UPDATE SET status = EXCLUDED.status, guessed = EXCLUDED.guessed,
         verifier = EXCLUDED.verifier, verified_at = EXCLUDED.verified_at, recorded_at = now()`,
      [workspaceId, key, input.status, input.guessed, input.verifier, input.verifiedAt ?? null],
    );
    recorded += 1;
  }
  return recorded;
};

export const recordEmailVerifications = (pool: Pool, workspaceId: string, inputs: VerificationInput[]) =>
  withTenantTransaction(pool, workspaceId, (client) => recordEmailVerificationsInTransaction(client, workspaceId, inputs));

export const findEmailVerification = async (client: PoolClient, email: string): Promise<VerificationEvidence | undefined> => {
  const { rows } = await client.query<{ status: VerificationEvidence['status']; guessed: boolean }>(
    'SELECT status, guessed FROM cta.email_verification WHERE contact_point_key = $1',
    [contactPointKey({ channel: 'email', email })],
  );
  return rows[0];
};
