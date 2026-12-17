import { randomUUID } from 'node:crypto';

import { recipientVerificationOf } from 'src/domain/campaign-audience';
import { csvErpAdapter } from 'src/domain/erp-adapter';
import { openCase } from 'src/domain/open-case.command';
import { exportOrderRequests, recordErpDecision } from 'src/domain/order-export.commands';
import { QUOTATION_TRANSITION_POLICY } from 'src/domain/quotation-transitions';
import { requestOrder } from 'src/domain/request-order.command';
import { enrollInSequence, publishSequence } from 'src/domain/sequence.commands';
import { createCaseTransitionPolicy } from 'src/domain/service-case-policy';
import { transitionRecord } from 'src/domain/transition-record.command';

import type { CommandDefinition } from '../command.types';
import { resolveByName } from '../resolve-records';
import { excludedPartyRefusal } from './record-commands';
import { findDeal, findNamed, findPerson, outcomeOf } from './helpers';

const QUOTE_ACTIONS: Record<string, { to: string; verb: string }> = {
  submit: { to: 'PENDING_APPROVAL', verb: 'send for approval' },
  approve: { to: 'APPROVED', verb: 'approve' },
  win: { to: 'WON', verb: 'mark as won (freezes the agreed terms and creates the order request)' },
  lose: { to: 'LOST', verb: 'mark as lost' },
  revise: { to: 'DRAFT', verb: 'reopen as a new draft revision' },
  expire: { to: 'EXPIRED', verb: 'mark as expired' },
};

const CASE_ACTIONS: Record<string, { to: string; verb: string }> = {
  assign: { to: 'OPEN', verb: 'start working on' },
  wait: { to: 'WAITING_ON_CUSTOMER', verb: 'mark as waiting for the customer (SLA clock pauses)' },
  resume: { to: 'OPEN', verb: 'resume' },
  resolve: { to: 'RESOLVED', verb: 'resolve' },
  close: { to: 'CLOSED', verb: 'close' },
  reopen: { to: 'OPEN', verb: 'reopen' },
};

export const WORKFLOW_COMMANDS: CommandDefinition[] = [
  {
    name: 'quote-action',
    summary: 'Submit a quotation for approval, approve it, mark it won/lost/expired, or revise it',
    examples: ['We won the Hamburg quote', 'Lost the Dubai quote on price', 'Approve the Sami quote'],
    risk: 'write',
    args: [
      { name: 'quotation', type: 'string', description: 'Buyer or quotation name', required: true, question: 'Which quotation?' },
      { name: 'action', type: 'enum', values: Object.keys(QUOTE_ACTIONS), description: 'What happened', required: true, question: 'What should I do with it?' },
      { name: 'reason', type: 'string', description: 'Reason (needed for lost and for sending back to draft)' },
    ],
    plan: async (args, context) => {
      const quote = await findDeal(context, 'quotation', String(args.quotation), 'quotation');
      if ('plan' in quote) return quote.plan;
      const action = QUOTE_ACTIONS[String(args.action)] as { to: string; verb: string };
      if (action.to === 'LOST' && args.reason === undefined) return { kind: 'ask', argument: 'reason', question: 'Why did we lose it? (price, quality, timing…)' };
      return {
        kind: 'proposal',
        preview: `${action.verb[0]?.toUpperCase()}${action.verb.slice(1)}: "${String(quote.record.name)}"${args.reason ? ` — ${String(args.reason)}` : ''}.`,
        execute: async () => {
          const result = await transitionRecord(context.gateway, QUOTATION_TRANSITION_POLICY, { recordId: quote.record.id, toStage: action.to, expectedVersion: Number(quote.record.stageVersion ?? 1), actor: context.actor, settings: context.settings, ...(args.reason ? { reason: String(args.reason) } : {}) }, context.now);
          if (result.ok && action.to === 'WON') await requestOrder(context.gateway, { quotationId: quote.record.id, actor: context.actor }, context.now);
          return outcomeOf(result, () => ({ message: `Done: "${String(quote.record.name)}" is now ${action.to.toLowerCase().replace('_', ' ')}.` }));
        },
      };
    },
  },
  {
    name: 'send-quote',
    summary: 'Mark a quotation as sent to the buyer (needs approval unless under your threshold)',
    examples: ['Send the Hamburg quote', 'The Sami quote has gone to the buyer'],
    risk: 'external',
    args: [{ name: 'quotation', type: 'string', description: 'Buyer or quotation name', required: true, question: 'Which quotation?' }],
    plan: async (args, context) => {
      const quote = await findDeal(context, 'quotation', String(args.quotation), 'quotation');
      if ('plan' in quote) return quote.plan;
      return {
        kind: 'proposal',
        preview: `Send "${String(quote.record.name)}" to the buyer: this commits CTA to the price and terms on it. Your approval rule still applies.`,
        execute: async () => outcomeOf(
          await transitionRecord(context.gateway, QUOTATION_TRANSITION_POLICY, { recordId: quote.record.id, toStage: 'SENT', expectedVersion: Number(quote.record.stageVersion ?? 1), actor: context.actor, settings: context.settings }, context.now),
          () => ({ message: `"${String(quote.record.name)}" is marked as sent. Email the quotation from your mailbox (automatic sending is switched off).` }),
        ),
      };
    },
  },
  {
    name: 'open-case',
    summary: 'Open a service case or complaint for a customer',
    examples: ['Open a complaint for Sami: COA missing for lot 42', 'Hamburg Botanicals says the shipment is delayed'],
    risk: 'write',
    args: [
      { name: 'customer', type: 'string', description: 'Customer company or contact (name or email)', required: true, question: 'Which customer is it for?' },
      { name: 'subject', type: 'string', description: 'What the problem is, in a few words', required: true, question: 'What is the problem?' },
      { name: 'category', type: 'enum', values: ['QUOTE_REQUEST', 'ORDER_ISSUE', 'QUALITY_COMPLAINT', 'DOCUMENTATION', 'PAYMENT', 'OTHER'], description: 'Kind of case; complaint about quality = QUALITY_COMPLAINT; COA/MSDS/invoice = DOCUMENTATION' },
      { name: 'priority', type: 'enum', values: ['URGENT', 'HIGH', 'NORMAL', 'LOW'], description: 'Priority if stated' },
    ],
    plan: async (args, context) => {
      const refusal = excludedPartyRefusal(args);
      if (refusal !== undefined) return refusal;
      const person = await findPerson(context, String(args.customer), 'customer');
      const company = 'record' in person ? undefined : await resolveByName(context.gateway, 'company', String(args.customer));
      if (company?.kind === 'many') return { kind: 'ask', argument: 'customer', question: `Which ${String(args.customer)}?`, options: company.options.map((option) => String(option.name)) };
      const customerName = 'record' in person ? String(args.customer) : company?.kind === 'found' ? String(company.record.name) : String(args.customer);
      return {
        kind: 'proposal',
        preview: `Open a case for ${customerName}: "${String(args.subject)}"${args.category ? ` (${String(args.category).toLowerCase().replace(/_/g, ' ')})` : ''}${args.priority ? `, ${String(args.priority).toLowerCase()} priority` : ''}.`,
        execute: async () => {
          const email = 'record' in person ? (person.record.emails as { primaryEmail?: string } | undefined)?.primaryEmail : undefined;
          const result = await openCase(context.gateway, {
            caseKey: `owner:${randomUUID()}`, subject: String(args.subject), sourceChannel: 'OTHER',
            ...(email ? { customerEmail: email } : {}),
            ...(args.category ? { category: args.category as never } : {}), ...(args.priority ? { priority: args.priority as never } : {}),
          }, { now: context.now, calendar: context.calendar });
          if (result.ok && company?.kind === 'found') await context.gateway.updateRecord('serviceCase', result.caseId, { companyId: company.record.id, queue: result.queue === 'INTAKE' ? 'SERVICE' : result.queue });
          return outcomeOf(result, (data) => ({ message: `Case opened for ${customerName}.`, data, undo: { objectName: 'serviceCase', recordId: data.caseId, label: `the case "${String(args.subject)}"` } }));
        },
      };
    },
  },
  {
    name: 'case-action',
    summary: 'Work a service case: start, wait for customer, resume, resolve, close or reopen',
    examples: ['Close the COA case, we sent the certificate', 'Waiting on Sami for the lot number'],
    risk: 'write',
    args: [
      { name: 'case', type: 'string', description: 'Words from the case subject', required: true, question: 'Which case?' },
      { name: 'action', type: 'enum', values: Object.keys(CASE_ACTIONS), description: 'What to do', required: true, question: 'What should I do with it?' },
      { name: 'resolution', type: 'enum', values: ['ANSWERED', 'REPLACED', 'CREDIT_NOTE', 'NO_FAULT_FOUND', 'DUPLICATE', 'NO_RESPONSE'], description: 'How it was resolved (for resolve)' },
      { name: 'assignee', type: 'string', description: 'Who handles it (default: me)' },
      { name: 'reason', type: 'string', description: 'Reason (needed to reopen)' },
    ],
    plan: async (args, context) => {
      const found = await findNamed(context, 'serviceCase', String(args.case), 'case', 'case');
      if ('plan' in found) return found.plan;
      const action = CASE_ACTIONS[String(args.action)] as { to: string; verb: string };
      // Closing an open case resolves it first; the owner rarely distinguishes the two.
      const steps = action.to === 'CLOSED' && found.record.status !== 'RESOLVED' ? ['RESOLVED', 'CLOSED'] : [action.to];
      if (steps.includes('RESOLVED') && args.resolution === undefined) return { kind: 'ask', argument: 'resolution', question: 'How was it resolved?', options: ['ANSWERED', 'REPLACED', 'CREDIT_NOTE', 'NO_FAULT_FOUND', 'DUPLICATE', 'NO_RESPONSE'] };
      if (String(args.action) === 'reopen' && args.reason === undefined) return { kind: 'ask', argument: 'reason', question: 'Why is it being reopened?' };
      return {
        kind: 'proposal',
        preview: `${action.verb[0]?.toUpperCase()}${action.verb.slice(1)} the case "${String(found.record.name)}"${args.resolution ? ` (${String(args.resolution).toLowerCase().replace(/_/g, ' ')})` : ''}.`,
        execute: async () => {
          const policy = createCaseTransitionPolicy(context.calendar);
          let version = Number(found.record.stageVersion ?? 1);
          for (const toStage of steps) {
            const fields = { ...(toStage === 'RESOLVED' && args.resolution ? { resolutionCode: String(args.resolution) } : {}), ...(toStage === 'OPEN' && found.record.status === 'NEW' ? { assignedTo: String(args.assignee ?? context.actor) } : {}) };
            const result = await transitionRecord(context.gateway, policy, { recordId: found.record.id, toStage, expectedVersion: version, actor: context.actor, fields, ...(args.reason ? { reason: String(args.reason) } : {}) }, context.now);
            if (!result.ok) return outcomeOf(result, () => ({ message: '' }));
            version = result.version;
          }
          return { message: `Done: the case "${String(found.record.name)}" is now ${steps.at(-1)?.toLowerCase().replace(/_/g, ' ')}.` };
        },
      };
    },
  },
  {
    name: 'send-email',
    summary: 'Email a contact (queued; only sent when sending is switched on and they have not opted out)',
    examples: ['Email Ravi that the samples left today'],
    risk: 'external',
    args: [
      { name: 'to', type: 'string', description: 'Contact name or email address', required: true, question: 'Who should I email?' },
      { name: 'message', type: 'string', description: 'What to say, in the owner’s words', required: true, question: 'What should the email say?' },
      { name: 'subject', type: 'string', description: 'Subject line (default from the message)' },
    ],
    plan: async (args, context) => {
      const refusal = excludedPartyRefusal(args);
      if (refusal !== undefined) return refusal;
      const person = await findPerson(context, String(args.to), 'to');
      if ('plan' in person) return person.plan;
      const email = (person.record.emails as { primaryEmail?: string } | undefined)?.primaryEmail;
      if (!email) return { kind: 'refuse', message: `I don't have an email address for ${String(args.to)}.` };
      const subject = String(args.subject ?? String(args.message).split(/[.!?\n]/)[0]).slice(0, 120);
      const sendId = `cmd:${randomUUID()}`;
      return {
        kind: 'proposal',
        preview: `Email ${email}: "${subject}" — ${String(args.message)}`,
        execute: async () => {
          const queued = await context.engine.queueEmail({ logicalSendId: sendId, to: email, subject, text: String(args.message), purpose: 'service', recipientVerification: recipientVerificationOf(person.record) });
          return { message: queued.status === 'queued' ? `Queued to ${email}. It goes out if sending is switched on, the address is ListClean-verified and they haven't opted out.` : `Not sent: automatic email isn't set up (${queued.reason}). Please send it from your mailbox.` };
        },
      };
    },
  },
  {
    name: 'stop-emailing',
    summary: 'Never email an address again',
    examples: ['Stop emailing buyer@example.com'],
    risk: 'write',
    args: [{ name: 'email', type: 'string', description: 'Email address', required: true, question: 'Which email address?' }],
    plan: async (args, context) => ({
      kind: 'proposal',
      preview: `Add ${String(args.email)} to the do-not-email list. Nothing will be sent to it again.`,
      execute: async () => {
        const result = await context.engine.suppress(String(args.email), context.actor);
        return { message: result.ok ? `${String(args.email)} will not be emailed again.` : `Could not reach the email service (${result.reason}); nothing is sent automatically anyway.` };
      },
    }),
  },
  {
    name: 'export-orders',
    summary: 'Export new order requests as a CSV for Tally or accounts',
    examples: ["Give me today's orders for Tally", 'Export the orders'],
    risk: 'write',
    args: [],
    plan: async (_args, context) => ({
      kind: 'proposal',
      preview: 'Export all new order requests to a CSV file (each order goes into one batch only).',
      execute: async () => outcomeOf(await exportOrderRequests(context.gateway, csvErpAdapter, {}, context.now), (data) => ({ message: data.count === 0 ? 'No new orders to export.' : `${data.count} orders exported as ${data.fileName}.`, data })),
    }),
  },
  {
    name: 'erp-decision',
    summary: 'Record that Tally/accounts accepted or rejected an order',
    examples: ['Tally accepted the Hamburg order as SO-0042'],
    risk: 'write',
    args: [
      { name: 'order', type: 'string', description: 'Quotation or order name', required: true, question: 'Which order?' },
      { name: 'decision', type: 'enum', values: ['ACCEPTED', 'REJECTED'], description: 'What the ERP said', required: true, question: 'Accepted or rejected?' },
      { name: 'reference', type: 'string', description: 'ERP voucher or order number' },
    ],
    plan: async (args, context) => {
      const quote = await findDeal(context, 'quotation', String(args.order), 'order');
      if ('plan' in quote) return quote.plan;
      const request = (await context.gateway.listRecordsWhere('orderRequest', { quotationId: { eq: quote.record.id } }, 10))[0];
      if (request === undefined) return { kind: 'refuse', message: `There is no order request for "${String(quote.record.name)}" yet. Mark the quote as won first.` };
      return {
        kind: 'proposal',
        preview: `Record that the ERP ${String(args.decision).toLowerCase()} the order for "${String(quote.record.name)}"${args.reference ? ` (${String(args.reference)})` : ''}.`,
        execute: async () => outcomeOf(await recordErpDecision(context.gateway, { requestKey: String(request.requestKey), decision: args.decision as 'ACCEPTED' | 'REJECTED', ...(args.reference ? { erpReference: String(args.reference) } : {}) }, context.now), () => ({ message: 'Recorded.' })),
      };
    },
  },
  {
    name: 'enroll-in-sequence',
    summary: 'Start a published follow-up sequence for a contact',
    examples: ['Put Lena on the price list follow-up'],
    risk: 'external',
    args: [
      { name: 'sequence', type: 'string', description: 'Sequence name', required: true, question: 'Which follow-up sequence?' },
      { name: 'person', type: 'string', description: 'Contact name or email', required: true, question: 'For which contact?' },
    ],
    plan: async (args, context) => {
      const sequence = await findNamed(context, 'sequence', String(args.sequence), 'sequence', 'sequence');
      if ('plan' in sequence) return sequence.plan;
      if (sequence.record.status !== 'PUBLISHED') return { kind: 'refuse', message: `"${String(sequence.record.name)}" isn't published yet. Say "publish ${String(sequence.record.name)}" first.` };
      const person = await findPerson(context, String(args.person));
      if ('plan' in person) return person.plan;
      return {
        kind: 'proposal',
        preview: `Start "${String(sequence.record.name)}" for ${String(args.person)}. Its emails go out on schedule (only if sending is switched on); it stops by itself if they reply or buy.`,
        execute: async () => outcomeOf(await enrollInSequence(context.gateway, { versionKey: String(sequence.record.versionKey), personId: person.record.id, actor: context.actor }, context.now), (data) => ({ message: data.outcome === 'enrolled' ? 'Started.' : 'They were already on it.' })),
      };
    },
  },
  {
    name: 'publish-sequence',
    summary: 'Publish a draft follow-up sequence so contacts can be enrolled',
    examples: ['Publish the price list follow-up'],
    risk: 'write',
    args: [{ name: 'sequence', type: 'string', description: 'Sequence name', required: true, question: 'Which sequence?' }],
    plan: async (args, context) => {
      const sequence = await findNamed(context, 'sequence', String(args.sequence), 'sequence', 'sequence');
      if ('plan' in sequence) return sequence.plan;
      return {
        kind: 'proposal',
        preview: `Publish "${String(sequence.record.name)}". After this its steps are frozen; changes need a new version.`,
        execute: async () => outcomeOf(await publishSequence(context.gateway, { sequenceId: sequence.record.id, actor: context.actor }, context.now), () => ({ message: 'Published.' })),
      };
    },
  },
];
