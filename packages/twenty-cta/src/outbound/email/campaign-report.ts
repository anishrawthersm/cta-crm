import type { Pool } from 'pg';

import { contactPointKey } from '../../domain/consent/contact-point-key.js';
import { GLOBAL_SCOPE, listScope } from '../../domain/suppression/suppression-store.js';
import { withTenantTransaction } from '../../platform/database/tenant-transaction.js';

export const OPENS_NOT_MEASURED_NOTE =
  'Opens are not measured: CTA mail carries no tracking pixel, and a pixel loading is not evidence that anyone read the mail.';

export type CampaignReport = {
  campaignId: string;
  recipients: number;
  accepted: number;
  delivered: number;
  bounced: number;
  complained: number;
  unsubscribed: number;
  failed: number;
  inFlight: number;
  waiting: Record<string, number>;
  refused: Record<string, number>;
  opensMeasured: false;
  note: string;
};

// Provider evidence only (accepted, delivered, bounced, complained) plus unsubscribes from the
// suppression list; a waiting send shows the reason the gate gave (for example the daily cap).
export const getCampaignReport = (pool: Pool, workspaceId: string, campaignId: string): Promise<CampaignReport> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query<{ state: string; provider_code: string | null; reason: string | null; recipient: string; list_id: string | null }>(
      `SELECT state, provider_code, eligibility ->> 'reason' AS reason, recipient, list_id FROM cta.delivery_attempt WHERE campaign_id = $1`,
      [campaignId],
    );
    const report: CampaignReport = {
      campaignId, recipients: rows.length, accepted: 0, delivered: 0, bounced: 0, complained: 0, unsubscribed: 0, failed: 0, inFlight: 0,
      waiting: {}, refused: {}, opensMeasured: false, note: OPENS_NOT_MEASURED_NOTE,
    };
    const add = (bucket: Record<string, number>, key: string) => {
      bucket[key] = (bucket[key] ?? 0) + 1;
    };

    const ACCEPTED = ['provider_accepted', 'sent', 'delivered', 'bounced', 'complained'];
    for (const row of rows) {
      if (ACCEPTED.includes(row.state)) report.accepted += 1;
      if (row.state === 'delivered' || row.state === 'complained') report.delivered += 1;
      if (row.state === 'bounced') report.bounced += 1;
      if (row.state === 'complained') report.complained += 1;
      if (row.state === 'failed' || row.state === 'definitively_rejected') report.failed += 1;
      if (row.state === 'dispatching' || row.state === 'needs_reconciliation') report.inFlight += 1;
      if (row.state === 'scheduled' || row.state === 'queued') add(report.waiting, row.reason === 'all_gates_passed' || row.reason === null ? 'due_later' : row.reason);
      if (row.state === 'cancelled' || row.state === 'suppressed') add(report.refused, row.provider_code ?? row.state);
    }

    for (const row of rows.filter((candidate) => ACCEPTED.includes(candidate.state))) {
      const scopes = [GLOBAL_SCOPE, ...(row.list_id === null ? [] : [listScope(row.list_id)])];
      const { rowCount } = await client.query(
        "SELECT 1 FROM cta.suppression WHERE contact_point_key = $1 AND scope = ANY($2) AND reason = 'unsubscribe' LIMIT 1",
        [contactPointKey({ channel: 'email', email: row.recipient }), scopes],
      );
      if ((rowCount ?? 0) > 0) report.unsubscribed += 1;
    }

    return report;
  });
