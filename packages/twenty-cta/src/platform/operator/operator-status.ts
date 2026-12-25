import type { Pool } from 'pg';

import { readCtaSendRules } from '../../domain/policy/cta-send-rules.js';
import { effectiveEmailCap } from '../../domain/policy/operator-controls.js';
import { countCappedExternalToday } from '../../outbound/email/email-dispatch.service.js';
import { withTenantTransaction } from '../database/tenant-transaction.js';
import { readCurrentSettings } from './operator-settings.store.js';

const flag = (environment: Record<string, string | undefined>, name: string) => environment[name] === 'true';
const list = (value: string | undefined) => (value ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);

// Every live switch the engine reads; all default to off (INSTRUCTIONS §5).
export const readLiveSwitches = (environment: Record<string, string | undefined>, aiEnabled: boolean) => ({
  outboundEmail: flag(environment, 'CTA_OUTBOUND_EMAIL_ENABLED'),
  outboundMessaging: flag(environment, 'CTA_OUTBOUND_MESSAGING_ENABLED'),
  webEnquiries: flag(environment, 'CTA_WEB_ENQUIRY_ENABLED'),
  apiEnquiries: flag(environment, 'CTA_API_ENQUIRY_ENABLED'),
  ai: aiEnabled,
  testRecipientDomains: list(environment.CTA_OUTBOUND_TEST_RECIPIENT_DOMAINS),
  testRecipientPhonesSet: list(environment.CTA_OUTBOUND_TEST_RECIPIENT_PHONES).length,
});

type WaitingRow = { channel: string; state: string; reason: string; n: string };

// Spec R-7-4 operator view and R-11-1 in part: switches, pauses, the cap and connection health.
// Credentials, secret references, message bodies and recipients never appear here.
export const readOperatorStatus = (
  pool: Pool,
  workspaceId: string,
  { environment, aiEnabled, now }: { environment: Record<string, string | undefined>; aiEnabled: boolean; now: Date },
) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const current = await readCurrentSettings(client);
    const environmentRules = readCtaSendRules(environment);
    const rules = { ...environmentRules, dailyExternalCap: effectiveEmailCap(environmentRules.dailyExternalCap, current.settings) };

    const waiting = await client.query<WaitingRow>(
      `SELECT 'email' AS channel, state, coalesce(eligibility->>'reason', 'not_checked_yet') AS reason, count(*) AS n
         FROM cta.delivery_attempt WHERE state IN ('scheduled', 'queued') GROUP BY 1, 2, 3
       UNION ALL
       SELECT channel, state, coalesce(eligibility->>'reason', 'not_checked_yet') AS reason, count(*) AS n
         FROM cta.message_attempt WHERE state IN ('scheduled', 'queued') GROUP BY 1, 2, 3
       ORDER BY 1, 2, 3`,
    );
    const connections = await client.query<{ id: string; adapter_key: string; display_name: string; state: string; live_send_enabled: boolean; from_address: string | null; credential_set: boolean; last_synced_at: Date | null; sync_error: boolean }>(
      `SELECT c.id, c.adapter_key, c.display_name, c.state, c.live_send_enabled, c.settings->>'fromAddress' AS from_address,
              c.credential_ref IS NOT NULL AS credential_set,
              max(s.last_synced_at) AS last_synced_at, coalesce(bool_or(s.last_error IS NOT NULL), false) AS sync_error
         FROM cta.channel_connection c LEFT JOIN cta.sync_cursor s ON s.workspace_id = c.workspace_id AND s.connection_id = c.id
        WHERE c.deleted_at IS NULL
        GROUP BY c.id ORDER BY c.adapter_key, c.display_name`,
    );

    return {
      checkedAt: now.toISOString(),
      switches: readLiveSwitches(environment, aiEnabled),
      settingsVersion: current.version,
      pauses: current.settings.pauses,
      emailCap: {
        cappedSenders: rules.cappedSenders,
        sentToday: await countCappedExternalToday(client, rules, now),
        cap: rules.dailyExternalCap,
        environmentCap: environmentRules.dailyExternalCap,
        settingsCap: current.settings.emailDailyExternalCap,
      },
      waiting: waiting.rows.map((row) => ({ channel: row.channel, state: row.state, reason: row.reason, count: Number(row.n) })),
      connections: connections.rows.map((row) => ({
        id: row.id, adapterKey: row.adapter_key, displayName: row.display_name, state: row.state, liveSendEnabled: row.live_send_enabled,
        fromAddress: row.from_address, credentialConfigured: row.credential_set, lastSyncedAt: row.last_synced_at?.toISOString() ?? null, syncError: row.sync_error,
      })),
    };
  });

export type OperatorStatus = Awaited<ReturnType<typeof readOperatorStatus>>;
