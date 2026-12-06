import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { buildDailyDigest } from 'src/domain/daily-digest';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';

// One note per day, refreshed on re-run. Emailing it to Anish waits for the outbound send path.
const handler = async () => {
  const gateway = new GraphqlCrmGateway();
  const digest = buildDailyDigest({
    now: new Date(),
    newEnquiries: await gateway.listRecordsWhere('enquiry', { status: { eq: 'NEW' } }, 500),
    sentQuotations: await gateway.listRecordsWhere('quotation', { status: { eq: 'SENT' } }, 500),
    draftQuotations: await gateway.listRecordsWhere('quotation', { status: { eq: 'DRAFT' } }, 500),
  });
  const existing = await gateway.findOneBy('note', 'title', digest.title);
  const data = { title: digest.title, bodyV2: { markdown: digest.markdown } };

  if (existing === undefined) {
    const note = await gateway.createRecord('note', data);
    return { ok: true, noteId: note.id, counts: digest.counts };
  }

  await gateway.updateRecord('note', existing.id, data);
  return { ok: true, noteId: existing.id, counts: digest.counts };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.dailyDigest,
  name: 'daily-digest',
  description: 'Writes the daily digest note: escalations, new enquiries, follow-ups and drafts',
  timeoutSeconds: 60,
  handler,
  // 08:15 IST, after the follow-up ranking.
  cronTriggerSettings: { pattern: '45 2 * * *' },
  httpRouteTriggerSettings: { path: '/digest/daily', httpMethod: 'POST', isAuthRequired: true },
});
