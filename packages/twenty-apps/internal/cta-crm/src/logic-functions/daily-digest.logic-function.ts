import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { recentlyAtRisk } from 'src/domain/account-health';
import { findHierarchyProblems } from 'src/domain/account-hierarchy';
import { buildDailyDigest } from 'src/domain/daily-digest';
import { planDigestEmails } from 'src/domain/digest-email';
import { buildDocumentAlerts } from 'src/domain/product-documents';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';
import { createCtaEmailQueue } from 'src/logic-functions/queue-email-via-cta';
import { buildVendorDigest } from 'src/vendors/desk/run-daily-check';

// One note per day, refreshed on re-run, and one email per CTA recipient per day through the
// twenty-cta send gate (which still applies its switches, cap and suppression at dispatch).
const emailDigest = async (digest: ReturnType<typeof buildDailyDigest>, now: Date) => {
  const plan = planDigestEmails(digest, process.env.CTA_DIGEST_RECIPIENTS, now);
  const queueEmail = createCtaEmailQueue(process.env, fetch, 'CTA_DIGEST_SENDER_CONNECTION_ID');
  const results = [];

  for (const email of plan.emails) results.push({ to: email.to, ...(await queueEmail(email)) });

  return { emails: results, refusedRecipients: plan.refused };
};

const handler = async () => {
  const gateway = new GraphqlCrmGateway();
  const now = new Date();
  const companies = await gateway.listRecords('company', 2000);
  const sentQuotations = await gateway.listRecordsWhere('quotation', { status: { eq: 'SENT' } }, 500);
  const draftQuotations = await gateway.listRecordsWhere('quotation', { status: { eq: 'DRAFT' } }, 500);
  const openQuotations = [
    ...sentQuotations,
    ...draftQuotations,
    ...(await gateway.listRecordsWhere('quotation', { status: { eq: 'PENDING_APPROVAL' } }, 500)),
    ...(await gateway.listRecordsWhere('quotation', { status: { eq: 'APPROVED' } }, 500)),
  ];
  const digest = buildDailyDigest({
    now,
    newEnquiries: await gateway.listRecordsWhere('enquiry', { status: { eq: 'NEW' } }, 500),
    sentQuotations,
    draftQuotations,
    atRiskAccounts: recentlyAtRisk(companies, now),
    hierarchyProblems: findHierarchyProblems(companies),
    documentAlerts: buildDocumentAlerts(await gateway.listRecords('product', 2000), await gateway.listRecords('productDocument', 5000), openQuotations, now),
    vendorWork: await buildVendorDigest(gateway, now),
  });
  const existing = await gateway.findOneBy('note', 'title', digest.title);
  const data = { title: digest.title, bodyV2: { markdown: digest.markdown } };

  if (existing === undefined) {
    const note = await gateway.createRecord('note', data);
    return { ok: true, noteId: note.id, counts: digest.counts, ...(await emailDigest(digest, now)) };
  }

  await gateway.updateRecord('note', existing.id, data);
  return { ok: true, noteId: existing.id, counts: digest.counts, ...(await emailDigest(digest, now)) };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.dailyDigest,
  name: 'daily-digest',
  description: 'Writes the daily digest note (escalations, new enquiries, follow-ups, drafts, accounts that fell into at-risk, product documents expiring or missing, vendor work that is late or due) and emails it to CTA recipients',
  timeoutSeconds: 120,
  handler,
  // 08:15 IST, after the follow-up ranking.
  cronTriggerSettings: { pattern: '45 2 * * *' },
  httpRouteTriggerSettings: { path: '/digest/daily', httpMethod: 'POST', isAuthRequired: true },
});
