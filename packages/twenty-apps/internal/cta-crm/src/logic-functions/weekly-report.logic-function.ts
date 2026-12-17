import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { planDigestEmails } from 'src/domain/digest-email';
import { parseSalesQuotas } from 'src/domain/pipeline-forecast';
import { buildWeeklyReport } from 'src/domain/weekly-report';
import { GraphqlCrmGateway } from 'src/gateway/graphql-crm-gateway';
import { createCtaEmailQueue } from 'src/logic-functions/queue-email-via-cta';
import { readQuotePolicySettings } from 'src/logic-functions/read-app-settings';

// Weekly manager view as a note, also emailed to the digest recipients (CTA addresses only).
const handler = async () => {
  const gateway = new GraphqlCrmGateway();
  const now = new Date();
  const { quotas, errors } = parseSalesQuotas(process.env.CTA_SALES_QUOTAS_INR);
  const report = buildWeeklyReport({
    now,
    enquiries: await gateway.listRecords('enquiry', 2000),
    quotations: await gateway.listRecords('quotation', 2000),
    fxRatesToInr: readQuotePolicySettings().fxRatesToInr,
    opportunities: await gateway.listRecords('opportunity', 2000),
    salesQuotas: quotas,
    quotaErrors: errors,
  });
  const existing = await gateway.findOneBy('note', 'title', report.title);
  const data = { title: report.title, bodyV2: { markdown: report.markdown } };
  const noteId = existing === undefined ? (await gateway.createRecord('note', data)).id : (await gateway.updateRecord('note', existing.id, data), existing.id);

  const plan = planDigestEmails(report, process.env.CTA_DIGEST_RECIPIENTS, now, 'weekly-report');
  const queueEmail = createCtaEmailQueue(process.env, fetch, 'CTA_DIGEST_SENDER_CONNECTION_ID');
  const emails = [];
  for (const email of plan.emails) emails.push({ to: email.to, ...(await queueEmail(email)) });

  return { ok: true, noteId, figures: report.figures, emails, refusedRecipients: plan.refused };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.weeklyReport,
  name: 'weekly-report',
  description: 'Writes the weekly manager report: enquiry funnel, quotes and deals won and lost, weighted pipeline, forecast and quota attainment in INR, load per owner',
  timeoutSeconds: 120,
  handler,
  // Monday 08:30 IST.
  cronTriggerSettings: { pattern: '0 3 * * 1' },
  httpRouteTriggerSettings: { path: '/reports/weekly', httpMethod: 'POST', isAuthRequired: true },
});
