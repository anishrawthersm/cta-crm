import type { CommandDefinition } from '../command.types';
import { findCompany, findNamed, listLines, money } from './helpers';

const DAY = 86_400_000;

export const READ_COMMANDS: CommandDefinition[] = [
  {
    name: 'whats-new',
    summary: 'List new enquiries received recently',
    examples: ['Any new enquiries today?', "What came in this week?"],
    risk: 'read',
    args: [{ name: 'days', type: 'number', description: 'How many days back (default 1)' }],
    plan: async (args, { gateway, now }) => {
      const days = Number(args.days ?? 1);
      const since = new Date(now.getTime() - days * DAY).toISOString();
      const fresh = (await gateway.listRecordsWhere('enquiry', { status: { eq: 'NEW' } }, 200)).filter((enquiry) => String(enquiry.createdAt ?? '') >= since);
      return {
        kind: 'answer',
        outcome: { message: `${fresh.length} new ${fresh.length === 1 ? 'enquiry' : 'enquiries'} in the last ${days === 1 ? 'day' : `${days} days`}:\n${listLines(fresh.slice(0, 10).map((enquiry) => `${String(enquiry.name)}${enquiry.quantityKg ? ` — ${Number(enquiry.quantityKg)} kg` : ''}`), 'Nothing new.')}`, data: fresh.map((enquiry) => enquiry.id) },
      };
    },
  },
  {
    name: 'chase-list',
    summary: 'Show which sent quotations to follow up first',
    examples: ['Who should I chase today?', 'Which quotes need a follow-up?'],
    risk: 'read',
    args: [],
    plan: async (_args, { gateway }) => {
      const sent = (await gateway.listRecordsWhere('quotation', { status: { eq: 'SENT' } }, 200)).sort((a, b) => Number(b.followUpScore ?? 0) - Number(a.followUpScore ?? 0));
      return { kind: 'answer', outcome: { message: `Chase these first:\n${listLines(sent.slice(0, 5).map((quote) => `${String(quote.name)} (${money(quote.pricePerKg)}/kg)${quote.followUpReason ? ` — ${String(quote.followUpReason)}` : ''}`), 'No sent quotations are waiting.')}` } };
    },
  },
  {
    name: 'cheapest-supplier-quote',
    summary: 'Find the lowest recent supplier price for a product',
    examples: ["What's the cheapest Bacopa extract quote this month?", 'Best price for Ashwagandha 5%?'],
    risk: 'read',
    args: [
      { name: 'product', type: 'string', description: 'Product name as the owner says it', required: true, question: 'Which product?' },
      { name: 'days', type: 'number', description: 'How many days back (default 90)' },
    ],
    plan: async (args, context) => {
      const product = await findNamed(context, 'product', String(args.product), 'product', 'product');
      if ('plan' in product) return product.plan;
      const since = new Date(context.now.getTime() - Number(args.days ?? 90) * DAY).toISOString().slice(0, 10);
      const quotes = (await context.gateway.listRecordsWhere('supplierQuote', { productId: { eq: product.record.id } }, 200))
        .filter((quote) => String(quote.quotedOn ?? '') >= since)
        .sort((a, b) => Number((a.pricePerKg as { amountMicros?: number })?.amountMicros ?? Infinity) - Number((b.pricePerKg as { amountMicros?: number })?.amountMicros ?? Infinity));
      return { kind: 'answer', outcome: { message: `Lowest quotes for ${String(product.record.name)}:\n${listLines(quotes.slice(0, 3).map((quote) => `${money(quote.pricePerKg)}/kg — ${String(quote.name)} (${String(quote.quotedOn ?? '')})`), 'No supplier quotes in that period.')}` } };
    },
  },
  {
    name: 'company-summary',
    summary: 'Tell me about a buyer or supplier',
    examples: ['Tell me about Sami Labs', 'What do we know about Hamburg Botanicals?'],
    risk: 'read',
    args: [{ name: 'company', type: 'string', description: 'Company name', required: true, question: 'Which company?' }],
    plan: async (args, context) => {
      const company = await findCompany(context, String(args.company));
      if ('plan' in company) return company.plan;
      const enquiries = await context.gateway.listRecordsWhere('enquiry', { buyerId: { eq: company.record.id } }, 100);
      const quotes = await context.gateway.listRecordsWhere('supplierQuote', { supplierId: { eq: company.record.id } }, 100);
      const summary = typeof company.record.aiSummary === 'string' && company.record.aiSummary ? `\n${company.record.aiSummary}` : '';
      return { kind: 'answer', outcome: { message: `${String(company.record.name)}${company.record.tier ? ` (tier ${String(company.record.tier)})` : ''}: ${enquiries.length} enquiries, ${quotes.length} supplier quotes.${summary}`, data: { companyId: company.record.id } } };
    },
  },
  {
    name: 'overdue-cases',
    summary: 'List service cases that are late or at risk',
    examples: ["What's overdue in service?", 'Any late complaints?'],
    risk: 'read',
    args: [],
    plan: async (_args, { gateway, now }) => {
      const active = (await Promise.all(['NEW', 'OPEN', 'WAITING_ON_CUSTOMER'].map((status) => gateway.listRecordsWhere('serviceCase', { status: { eq: status } }, 200)))).flat();
      const late = active.filter((item) => (item.slaBreach && item.slaBreach !== 'NONE') || (typeof item.resolutionDueAt === 'string' && new Date(item.resolutionDueAt) < now));
      return { kind: 'answer', outcome: { message: `${late.length} of ${active.length} open cases are late:\n${listLines(late.slice(0, 10).map((item) => `${String(item.name)} — ${String(item.status).toLowerCase().replace(/_/g, ' ')}`), 'All open cases are on time.')}` } };
    },
  },
  {
    name: 'reorders-due',
    summary: 'Show buyers due to reorder (renewal opportunities)',
    examples: ['Which buyers are due to reorder?', 'Any renewals coming up?'],
    risk: 'read',
    args: [],
    plan: async (_args, { gateway }) => {
      const renewals = (await gateway.listRecordsWhere('opportunity', { stage: { eq: 'NEW' } }, 200)).filter((opportunity) => opportunity.closeOutcome !== 'LOST' && String(opportunity.sourceEnquiryKey ?? '').startsWith('renewal:'));
      return { kind: 'answer', outcome: { message: `Reorders due:\n${listLines(renewals.slice(0, 10).map((opportunity) => String(opportunity.name)), 'None due yet.')}` } };
    },
  },
  {
    name: 'ai-spend',
    summary: 'Show this month’s AI cost against the budget',
    examples: ['How much has AI cost this month?'],
    risk: 'read',
    args: [],
    plan: async (_args, { engine }) => {
      const spend = await engine.aiSpend();
      return { kind: 'answer', outcome: { message: spend.ok ? `AI this month: $${spend.spentUsd.toFixed(2)}${spend.limitUsd === null ? ' (no budget set, so AI calls are refused)' : ` of $${spend.limitUsd.toFixed(2)}`}.` : 'AI is not set up on this server yet, so it costs nothing.' } };
    },
  },
];
