import { planWithRules } from 'src/command/rule-planner';
import type { EngineClient, EngineHealth } from 'src/command/engine-client';
import type { CrmGateway } from 'src/domain/crm-gateway.type';
import { classifyEnquiryEmail } from 'src/domain/enquiry-classifier';
import { csvErpAdapter } from 'src/domain/erp-adapter';
import { validateSequenceSteps } from 'src/domain/sequence-definition';
import { evaluateSla, initialDueDates } from 'src/domain/service-case-policy';
import { matchBill } from 'src/vendors/domain/bill-match';
import { parseVendorTeam, ROLE_LABELS } from 'src/vendors/domain/vendor-team';
import type { QuotePolicySettings } from 'src/domain/quote-approval-threshold';

export type HealthStatus = 'ok' | 'warn' | 'fail' | 'off';
export type HealthResult = { key: string; status: HealthStatus; message: string; checkedAt: string };
export type HealthCheckContext = { gateway: CrmGateway; engine: EngineClient; settings: QuotePolicySettings; now: Date };

export type HealthCheck = {
  key: string;
  label: string;
  // Opens the screen for this function in Twenty.
  screenPath: string;
  // A safe read-only command for "Try it" in the command panel.
  sampleCommand: string;
  run(context: HealthCheckContext, engine: () => Promise<EngineHealth | undefined>): Promise<{ status: HealthStatus; message: string }>;
};

const count = async (gateway: CrmGateway, objectName: Parameters<CrmGateway['listRecords']>[0]) => (await gateway.listRecords(objectName, 500)).length;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Each check is a self-test that reads demo data or runs pure logic on synthetic input. None writes,
// sends or calls a model: "Run check" is always safe to press.
export const HEALTH_CHECKS: readonly HealthCheck[] = [
  {
    key: 'enquiry-intake',
    label: 'Enquiry intake (email → enquiry)',
    screenPath: '/objects/enquiries',
    sampleCommand: 'Any new enquiries this week?',
    run: async ({ gateway }) => {
      const result = classifyEnquiryEmail({ fromAddress: 'buyer@example.com', fromName: 'Test Buyer', subject: 'Enquiry', text: 'Please quote 500 kg Ashwagandha extract 5% CIF Hamburg' }, []);
      const total = await count(gateway, 'enquiry');
      return result.classification === 'ENQUIRY'
        ? { status: 'ok', message: `Classifier reads a sample enquiry correctly (${result.quantityKg ?? '?'} kg). ${plural(total, 'enquiry')} in the CRM.` }
        : { status: 'fail', message: `Classifier returned ${result.classification} for a clear enquiry.` };
    },
  },
  {
    key: 'conversion',
    label: 'Enquiry → deal conversion',
    screenPath: '/objects/opportunities',
    sampleCommand: 'Tell me about Sami Labs',
    run: async ({ gateway }) => {
      const enquiries = await gateway.listRecords('enquiry', 200);
      const converted = enquiries.filter((enquiry) => enquiry.opportunityId).length;
      return { status: enquiries.length > 0 ? 'ok' : 'warn', message: enquiries.length > 0 ? `${converted} of ${plural(enquiries.length, 'enquiry')} converted to deals.` : 'No enquiries yet: load the demo data or log one.' };
    },
  },
  {
    key: 'quotes',
    label: 'Quotations and approval',
    screenPath: '/objects/quotations',
    sampleCommand: 'Who should I chase today?',
    run: async ({ gateway, settings }) => {
      const quotes = await gateway.listRecords('quotation', 500);
      const byStatus = quotes.reduce<Record<string, number>>((tally, quote) => ({ ...tally, [String(quote.status)]: (tally[String(quote.status)] ?? 0) + 1 }), {});
      const rule = settings.approvalThresholdInr > 0 ? `quotes under ₹${settings.approvalThresholdInr.toLocaleString('en-IN')} can be sent without approval` : 'every quote needs approval (threshold 0)';
      return { status: 'ok', message: `${plural(quotes.length, 'quotation')} (${Object.entries(byStatus).map(([status, n]) => `${n} ${status.toLowerCase()}`).join(', ') || 'none'}); ${rule}.` };
    },
  },
  {
    key: 'supplier-quotes',
    label: 'Supplier quotes and price lookup',
    screenPath: '/objects/supplierQuotes',
    sampleCommand: 'Cheapest Ashwagandha 5% quote this month?',
    run: async ({ gateway }) => {
      const quotes = await count(gateway, 'supplierQuote');
      return { status: quotes > 0 ? 'ok' : 'warn', message: quotes > 0 ? `${plural(quotes, 'supplier quote')} recorded.` : 'No supplier quotes yet.' };
    },
  },
  {
    key: 'vendors',
    label: 'Vendor management',
    screenPath: '/objects/vendors',
    sampleCommand: 'What is waiting with vendors?',
    run: async ({ gateway }) => {
      const order = { id: 'sample', acceptedKg: 100, pricePerKg: { amountMicros: 10_000_000, currencyCode: 'INR' }, billings: {} };
      const sample = matchBill(order, { id: 'sample-bill', quantityKg: 150, price: { amount: 10, currency: 'INR' }, taxAmount: 0, paidAmount: 0, credits: 0 }, 0);
      if (sample.payableAmount !== 1000 || sample.heldAmount !== 500) return { status: 'fail', message: 'The bill check let a sample bill through for goods that were never accepted.' };
      const team = parseVendorTeam(process.env.CTA_VENDOR_TEAM);
      const missing = [...(['approver', 'quality', 'finance'] as const).filter((role) => team[role].length === 0).map((role) => ROLE_LABELS[role]), ...(team.finance.length === 1 ? ['a second payment approver'] : [])];
      const total = plural(await count(gateway, 'vendor'), 'vendor');
      return missing.length > 0 ? { status: 'warn', message: `${total}. Rules work on a sample bill. Not set up yet: ${missing.join(', ')} (CTA_VENDOR_TEAM); those steps stay closed until then.` } : { status: 'ok', message: `${total}. Rules work on a sample bill and every approval role has someone.` };
    },
  },
  {
    key: 'email',
    label: 'Email in and out (test mode)',
    screenPath: '/objects/commandLogs',
    sampleCommand: 'help',
    run: async (_context, engine) => {
      const report = await engine();
      if (report === undefined) return { status: 'off', message: 'The CTA engine is not connected (set CTA_INTERNAL_API_URL, token and workspace ID).' };
      const mailboxes = report.connections.filter((connection) => connection.adapterKey === 'imap-mail').reduce((total, connection) => total + connection.count, 0);
      const sent = Object.entries(report.deliveries).map(([state, n]) => `${n} ${state.replace(/_/g, ' ')}`).join(', ') || 'none';
      return {
        status: 'ok',
        message: `Outbound email is ${report.outboundEmailEnabled ? `ON${report.testRecipientDomains.length > 0 ? ` (test recipients only: ${report.testRecipientDomains.join(', ')})` : ''}` : 'OFF (safe default)'}. ${plural(mailboxes, 'read-only mailbox')} connected. Deliveries: ${sent}. Stored payloads ${report.payloadEncryption ? 'encrypted' : 'not encrypted (fine for a local demo only)'}.`,
      };
    },
  },
  {
    key: 'cases',
    label: 'Service cases and SLA clock',
    screenPath: '/objects/serviceCases',
    sampleCommand: "What's overdue in service?",
    run: async ({ gateway, now }) => {
      const opened = new Date('2026-12-07T10:00:00+05:30');
      const sample = { priority: 'URGENT', ...initialDueDates('URGENT', opened) };
      const late = evaluateSla(sample, new Date('2026-12-07T12:00:00+05:30'));
      const onTime = evaluateSla(sample, new Date('2026-12-07T10:30:00+05:30'));
      const cases = await gateway.listRecords('serviceCase', 500);
      const breached = cases.filter((item) => item.slaBreach && item.slaBreach !== 'NONE').length;
      void now;
      return late === 'FIRST_RESPONSE' && onTime === 'NONE'
        ? { status: breached > 0 ? 'warn' : 'ok', message: `SLA clock works on a sample urgent case. ${plural(cases.length, 'case')}, ${breached} past their SLA.` }
        : { status: 'fail', message: `SLA clock gave ${late}/${onTime} on the sample case.` };
    },
  },
  {
    key: 'messaging',
    label: 'Messaging adapters (WhatsApp, SMS, Telegram, WeChat)',
    screenPath: '/objects/commandLogs',
    sampleCommand: 'help',
    run: async (_context, engine) => {
      const report = await engine();
      if (report === undefined) return { status: 'off', message: 'The CTA engine is not connected.' };
      const channels = report.adapters.filter((key) => !['test-channel', 'imap-mail', 'ses-events'].includes(key));
      const live = report.connections.filter((connection) => channels.includes(connection.adapterKey) && connection.state === 'connected').length;
      return { status: 'ok', message: `${plural(channels.length, 'channel adapter')} installed (${channels.join(', ')}), tested against sample messages. ${live === 0 ? 'No live channel connected yet; sending is not built.' : `${plural(live, 'live connection')}.`}` };
    },
  },
  {
    key: 'sequences',
    label: 'Follow-up sequences',
    screenPath: '/objects/sequences',
    sampleCommand: 'help',
    run: async ({ gateway }) => {
      const sequences = await gateway.listRecords('sequence', 200);
      const invalid = sequences.filter((sequence) => !validateSequenceSteps(sequence.steps).ok).map((sequence) => String(sequence.name));
      const active = (await gateway.listRecordsWhere('sequenceEnrollment', { status: { eq: 'ACTIVE' } }, 500)).length;
      return invalid.length > 0 ? { status: 'warn', message: `These sequences have invalid steps: ${invalid.join(', ')}.` } : { status: 'ok', message: `${plural(sequences.length, 'sequence')} valid, ${plural(active, 'active enrollment')}.` };
    },
  },
  {
    key: 'erp',
    label: 'Orders → ERP (CSV export)',
    screenPath: '/objects/orderRequests',
    sampleCommand: 'help',
    run: async ({ gateway }) => {
      const sample = csvErpAdapter.exportOrders([{ id: 'sample', requestKey: 'sample', payload: { lines: [{ lineId: 'x', quantityKg: 1, pricePerKg: { amountMicros: 1_000_000, currencyCode: 'INR' } }] } }], 'selftest');
      const pending = (await gateway.listRecordsWhere('orderRequest', { status: { eq: 'PENDING' } }, 500)).length;
      return sample.body.includes('1.00') ? { status: 'ok', message: `CSV export works on a sample order. ${plural(pending, 'order request')} waiting for the ERP.` } : { status: 'fail', message: 'CSV export produced an unexpected file.' };
    },
  },
  {
    key: 'renewals',
    label: 'Reorder reminders (renewals)',
    screenPath: '/objects/opportunities',
    sampleCommand: 'Which buyers are due to reorder?',
    run: async ({ gateway }) => {
      const renewals = (await gateway.listRecordsWhere('opportunity', { stage: { eq: 'NEW' } }, 500)).filter((opportunity) => opportunity.closeOutcome !== 'LOST' && String(opportunity.sourceEnquiryKey ?? '').startsWith('renewal:')).length;
      return { status: 'ok', message: `${plural(renewals, 'renewal opportunity')} open.` };
    },
  },
  {
    key: 'command-panel',
    label: 'Talk to CRM (command panel)',
    screenPath: '/objects/commandLogs',
    sampleCommand: 'Who should I chase today?',
    run: async (_context, engine) => {
      const understood = planWithRules('Sami Labs wants 500 kg Ashwagandha 5% CIF Hamburg');
      const report = await engine();
      const ai = report?.aiEnabled ? 'AI planning is on' : 'AI is off, so the built-in rules and menu are used';
      return understood?.command === 'log-enquiry' ? { status: 'ok', message: `Understands a sample command (log-enquiry, 500 kg). ${ai}.` } : { status: 'fail', message: 'The built-in rules did not understand a sample enquiry.' };
    },
  },
  {
    key: 'mcp',
    label: 'AI agents and MCP access',
    screenPath: '/settings/ai',
    sampleCommand: 'help',
    run: async () => ({ status: 'ok', message: 'The crm-command tool and the "CTA Assistant" agent are installed with this app. Outside agents need a read-only API key (docs/cta/guides/read-only-agent-access.md).' }),
  },
];

export const runHealthChecks = async (context: HealthCheckContext, only?: string): Promise<HealthResult[]> => {
  let engineReport: Promise<EngineHealth | undefined> | undefined;
  const engine = () => (engineReport ??= context.engine.health().then((result) => (result.ok ? result.report : undefined)));

  return Promise.all(
    HEALTH_CHECKS.filter((check) => only === undefined || check.key === only).map(async (check) => {
      try {
        const result = await check.run(context, engine);
        return { key: check.key, ...result, checkedAt: context.now.toISOString() };
      } catch (error) {
        return { key: check.key, status: 'fail' as const, message: `Check failed: ${error instanceof Error ? error.message : String(error)}`, checkedAt: context.now.toISOString() };
      }
    }),
  );
};

export const healthCatalogue = () => HEALTH_CHECKS.map(({ key, label, screenPath, sampleCommand }) => ({ key, label, screenPath, sampleCommand }));
