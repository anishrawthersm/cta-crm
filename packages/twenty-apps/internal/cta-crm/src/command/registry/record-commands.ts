import { createHash } from 'node:crypto';

import { convertEnquiry } from 'src/domain/convert-enquiry.command';
import { DuplicateRecordError } from 'src/domain/crm-gateway.type';
import { draftQuotation } from 'src/domain/draft-quotation.command';
import { ENQUIRY_TRANSITION_POLICY } from 'src/domain/enquiry-transitions';
import { ESCALATION_CONTACT, findExcludedPartyMatch } from 'src/domain/excluded-parties';
import { mergeRecords } from 'src/domain/merge-records.command';
import { normaliseQuantityToKg } from 'src/domain/quantity';
import { recordSupplierQuote } from 'src/domain/record-supplier-quote.command';
import { transitionRecord } from 'src/domain/transition-record.command';

import type { CommandArgs, CommandDefinition, CommandPlan } from '../command.types';
import { recordLabel, resolveByName } from '../resolve-records';
import { findCompany, findDeal, formatInr, outcomeOf } from './helpers';

const UNITS = ['KG', 'MT', 'G', 'QUINTAL', 'LB'] as const;

// Nothing about the excluded party is recorded or acted on (INSTRUCTIONS §4, §6).
export const excludedPartyRefusal = (args: CommandArgs): CommandPlan | undefined =>
  findExcludedPartyMatch(Object.values(args).map((value) => (value === undefined ? undefined : String(value)))) === undefined
    ? undefined
    : { kind: 'refuse', message: `This mentions SA Rawther Spices, so I have not recorded anything. Please take it to ${ESCALATION_CONTACT}.` };

const describeQuantity = (args: CommandArgs) => (args.quantity === undefined ? '' : ` ${Number(args.quantity)} ${String(args.unit ?? 'KG').toLowerCase()}`);

export const RECORD_COMMANDS: CommandDefinition[] = [
  {
    name: 'log-enquiry',
    summary: 'Record a buyer enquiry (who, what product, how much, where to)',
    examples: ['Log an enquiry: Sami Labs wants 500 kg Ashwagandha 5% CIF Hamburg', 'New enquiry from Hamburg Botanicals for 1 MT Bacopa extract'],
    risk: 'write',
    args: [
      { name: 'buyer', type: 'string', description: 'Buyer company name', required: true, question: 'Which buyer is it from?' },
      { name: 'product', type: 'string', description: 'Product and spec as written', required: true, question: 'Which product do they want?' },
      { name: 'quantity', type: 'number', description: 'Quantity number' },
      { name: 'unit', type: 'enum', values: UNITS, description: 'Quantity unit; ton = MT' },
      { name: 'destination', type: 'string', description: 'Destination port or city' },
      { name: 'incoterm', type: 'enum', values: ['EXW', 'FOB', 'CIF', 'CFR', 'DAP', 'DDP', 'FCA', 'CIP'], description: 'Incoterm if stated' },
    ],
    plan: async (args, { gateway, now }) => {
      const refusal = excludedPartyRefusal(args);
      if (refusal !== undefined) return refusal;

      const buyer = await resolveByName(gateway, 'company', String(args.buyer));
      if (buyer.kind === 'many') return { kind: 'ask', argument: 'buyer', question: `Which ${String(args.buyer)}?`, options: buyer.options.map(recordLabel) };
      const product = await resolveByName(gateway, 'product', String(args.product));
      const unit = (args.unit as (typeof UNITS)[number] | undefined) ?? (args.quantity === undefined ? undefined : 'KG');
      const quantityKg = normaliseQuantityToKg(args.quantity === undefined ? undefined : Number(args.quantity), unit);
      const buyerName = buyer.kind === 'found' ? String(buyer.record.name) : String(args.buyer);

      return {
        kind: 'proposal',
        preview: `Record a new enquiry from ${buyerName}${buyer.kind === 'none' ? ' (a new buyer I will add)' : ''}: ${String(args.product)}${describeQuantity(args)}${args.incoterm ? ` ${String(args.incoterm)}` : ''}${args.destination ? ` to ${String(args.destination)}` : ''}.`,
        execute: async () => {
          const buyerId = buyer.kind === 'found' ? buyer.record.id : (await gateway.createRecord('company', { name: buyerName, partyType: 'BUYER', partySource: 'OTHER' })).id;
          const enquiry = await gateway.createRecord('enquiry', {
            name: `${buyerName} — ${String(args.product)}`.slice(0, 250),
            status: 'NEW',
            stageVersion: 1,
            source: 'OTHER',
            buyerId,
            productId: product.kind === 'found' ? product.record.id : null,
            quantity: args.quantity ?? null,
            quantityUnit: unit ?? 'UNSTATED',
            quantityKg: quantityKg ?? null,
            productSpec: `${String(args.product)}${args.incoterm ? ` (${String(args.incoterm)})` : ''}`.slice(0, 250),
            destination: args.destination ?? null,
            receivedAt: now.toISOString(),
          });
          return { message: `Recorded the enquiry from ${buyerName}.`, data: { enquiryId: enquiry.id }, undo: { objectName: 'enquiry', recordId: enquiry.id, label: `the enquiry from ${buyerName}` } };
        },
      };
    },
  },
  {
    name: 'add-contact',
    summary: 'Add a person (and their company) from a name, email or business card',
    examples: ['Add Ravi Kumar from Sami Labs, ravi@samilabs.example, +91 98450 00000'],
    risk: 'write',
    args: [
      { name: 'name', type: 'string', description: 'Full name', required: true, question: 'What is their name?' },
      { name: 'company', type: 'string', description: 'Company name' },
      { name: 'email', type: 'string', description: 'Email address exactly as given' },
      { name: 'phone', type: 'string', description: 'Phone or WhatsApp number' },
      { name: 'role', type: 'string', description: 'Job title' },
    ],
    plan: async (args, { gateway }) => {
      const refusal = excludedPartyRefusal(args);
      if (refusal !== undefined) return refusal;
      if (args.email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(args.email))) return { kind: 'ask', argument: 'email', question: `"${String(args.email)}" doesn't look like an email address. What is it?` };

      const company = args.company === undefined ? undefined : await resolveByName(gateway, 'company', String(args.company));
      if (company?.kind === 'many') return { kind: 'ask', argument: 'company', question: `Which ${String(args.company)}?`, options: company.options.map(recordLabel) };
      const [firstName, ...rest] = String(args.name).split(/\s+/);

      return {
        kind: 'proposal',
        preview: `Add ${String(args.name)}${args.role ? `, ${String(args.role)}` : ''}${args.company ? ` at ${String(args.company)}${company?.kind === 'none' ? ' (new company)' : ''}` : ''}${args.email ? `, ${String(args.email)}` : ''}${args.phone ? `, ${String(args.phone)}` : ''}.`,
        execute: async () => {
          const companyId = company === undefined ? null : company.kind === 'found' ? company.record.id : (await gateway.createRecord('company', { name: String(args.company), partySource: 'OTHER' })).id;
          try {
            const person = await gateway.createRecord('person', {
              name: { firstName, lastName: rest.join(' ') },
              ...(args.email ? { emails: { primaryEmail: String(args.email).toLowerCase() } } : {}),
              ...(args.phone ? { phones: { primaryPhoneNumber: String(args.phone) } } : {}),
              ...(args.role ? { jobTitle: String(args.role) } : {}),
              companyId,
            });
            return { message: `Added ${String(args.name)}.`, data: { personId: person.id }, undo: { objectName: 'person', recordId: person.id, label: String(args.name) } };
          } catch (error) {
            if (error instanceof DuplicateRecordError) return { message: `${String(args.email)} is already in the CRM; nothing added.` };
            throw error;
          }
        },
      };
    },
  },
  {
    name: 'enquiry-status',
    summary: 'Mark an enquiry qualified, quoted, not serious (disqualified), duplicate, or back to new',
    examples: ['Mark the Sami enquiry as qualified', 'The Dubai enquiry is a duplicate'],
    risk: 'write',
    args: [
      { name: 'enquiry', type: 'string', description: 'Buyer or enquiry name', required: true, question: 'Which enquiry?' },
      { name: 'status', type: 'enum', values: ['QUALIFIED', 'QUOTED', 'DISQUALIFIED', 'DUPLICATE', 'NEW'], description: 'Target status', required: true, question: 'Mark it as what?' },
      { name: 'reason', type: 'string', description: 'Why, if given' },
    ],
    plan: async (args, context) => {
      const enquiry = await findDeal(context, 'enquiry', String(args.enquiry), 'enquiry');
      if ('plan' in enquiry) return enquiry.plan;
      return {
        kind: 'proposal',
        preview: `Mark "${String(enquiry.record.name)}" as ${String(args.status).toLowerCase()}${args.reason ? ` (${String(args.reason)})` : ''}.`,
        execute: async () => outcomeOf(
          await transitionRecord(context.gateway, ENQUIRY_TRANSITION_POLICY, { recordId: enquiry.record.id, toStage: String(args.status), expectedVersion: Number(enquiry.record.stageVersion ?? 1), actor: context.actor, ...(args.reason ? { reason: String(args.reason) } : {}) }, context.now),
          () => ({ message: `Done: "${String(enquiry.record.name)}" is now ${String(args.status).toLowerCase()}.` }),
        ),
      };
    },
  },
  {
    name: 'convert-enquiry',
    summary: 'Turn an enquiry into a deal (opportunity)',
    examples: ['Turn the Sami enquiry into a deal'],
    risk: 'write',
    args: [{ name: 'enquiry', type: 'string', description: 'Buyer or enquiry name', required: true, question: 'Which enquiry?' }],
    plan: async (args, context) => {
      const enquiry = await findDeal(context, 'enquiry', String(args.enquiry), 'enquiry');
      if ('plan' in enquiry) return enquiry.plan;
      return {
        kind: 'proposal',
        preview: `Create a deal from "${String(enquiry.record.name)}".`,
        execute: async () => outcomeOf(
          await convertEnquiry(context.gateway, { enquiryId: enquiry.record.id, expectedVersion: Number(enquiry.record.stageVersion ?? 1), actor: context.actor }, context.now),
          () => ({ message: `Done: "${String(enquiry.record.name)}" is now a deal.` }),
        ),
      };
    },
  },
  {
    name: 'draft-quote',
    summary: 'Draft a quotation for an enquiry from recent supplier prices (saved as a draft only)',
    examples: ['Draft a quote for the Sami enquiry at 15% margin in USD'],
    risk: 'write',
    args: [
      { name: 'enquiry', type: 'string', description: 'Buyer or enquiry name', required: true, question: 'Which enquiry is the quote for?' },
      { name: 'marginPercent', type: 'number', description: 'Margin over supplier cost, percent (default 15)' },
      { name: 'currency', type: 'enum', values: ['INR', 'USD', 'EUR', 'GBP', 'AED'], description: 'Quote currency (default INR)' },
    ],
    plan: async (args, context) => {
      const enquiry = await findDeal(context, 'enquiry', String(args.enquiry), 'enquiry');
      if ('plan' in enquiry) return enquiry.plan;
      return {
        kind: 'proposal',
        preview: `Draft a quotation for "${String(enquiry.record.name)}" at ${Number(args.marginPercent ?? 15)}% margin in ${String(args.currency ?? 'INR')}. It stays a draft until you approve and send it.`,
        execute: async () => outcomeOf(
          await draftQuotation(context.gateway, { enquiryId: enquiry.record.id, actor: context.actor, ...(args.marginPercent === undefined ? {} : { marginPercent: Number(args.marginPercent) }), ...(args.currency === undefined ? {} : { currency: String(args.currency), fxRatesToInr: context.settings.fxRatesToInr }) }, context.now),
          (data) => ({ message: `Draft quotation ready for "${String(enquiry.record.name)}".`, data, undo: { objectName: 'quotation', recordId: String((data as { quotationId?: string }).quotationId), label: 'the draft quotation' } }),
        ),
      };
    },
  },
  {
    name: 'record-supplier-quote',
    summary: 'Record a price a supplier quoted us',
    examples: ['Ravi from Sami quoted Ashwagandha extract 5% at ₹2,450 a kg, 1 MT, ex-Bangalore'],
    risk: 'write',
    args: [
      { name: 'supplier', type: 'string', description: 'Supplier company name', required: true, question: 'Which supplier quoted?' },
      { name: 'product', type: 'string', description: 'Product and spec', required: true, question: 'For which product?' },
      { name: 'price', type: 'number', description: 'Price number', required: true, question: 'What price did they quote?' },
      { name: 'currency', type: 'enum', values: ['INR', 'USD', 'EUR'], description: 'Currency (default INR)' },
      { name: 'priceUnit', type: 'enum', values: UNITS, description: 'Price per which unit (default KG)' },
      { name: 'quantity', type: 'number', description: 'Quantity offered' },
      { name: 'quantityUnit', type: 'enum', values: UNITS, description: 'Unit of the quantity' },
      { name: 'location', type: 'string', description: 'Where the goods are (ex-works city)' },
    ],
    plan: async (args, context) => {
      const refusal = excludedPartyRefusal(args);
      if (refusal !== undefined) return refusal;
      const quotedOn = context.now.toISOString().slice(0, 10);
      // Same words on the same day = same quote, so repeating the message never records it twice.
      const sourceReference = `owner:${createHash('sha256').update(JSON.stringify([context.actor, quotedOn, args])).digest('hex').slice(0, 24)}`;
      const currency = String(args.currency ?? 'INR');
      const price = Number(args.price);
      return {
        kind: 'proposal',
        preview: `Record ${String(args.supplier)}'s quote: ${String(args.product)} at ${currency === 'INR' ? formatInr(price) : `${currency} ${price}`} per ${String(args.priceUnit ?? 'KG').toLowerCase()}${args.quantity ? `, ${Number(args.quantity)} ${String(args.quantityUnit ?? 'KG').toLowerCase()}` : ''}${args.location ? `, ex-${String(args.location)}` : ''}, dated today.`,
        execute: async () => outcomeOf(
          await recordSupplierQuote(context.gateway, {
            sourceReference, supplierName: String(args.supplier), productName: String(args.product), price, currency,
            priceUnit: String(args.priceUnit ?? 'KG'), ...(args.quantity === undefined ? {} : { quantity: Number(args.quantity), quantityUnit: String(args.quantityUnit ?? 'KG') }),
            ...(args.location === undefined ? {} : { location: String(args.location) }), quotedOn, agent: context.actor,
          }),
          (data) => ({ message: data.outcome === 'created' ? `Recorded ${String(args.supplier)}'s quote.` : 'That quote was already recorded.', data, ...(data.outcome === 'created' ? { undo: { objectName: 'supplierQuote' as const, recordId: data.supplierQuoteId, label: `${String(args.supplier)}'s quote` } } : {}) }),
        ),
      };
    },
  },
  {
    name: 'merge-companies',
    summary: 'Merge two company records that are the same business',
    examples: ['Sami Labs and Sami Laboratories are the same company'],
    risk: 'write',
    args: [
      { name: 'keep', type: 'string', description: 'Company to keep', required: true, question: 'Which company name should we keep?' },
      { name: 'duplicate', type: 'string', description: 'Duplicate company to merge into it', required: true, question: 'Which one is the duplicate?' },
    ],
    plan: async (args, context) => {
      const keep = await findCompany(context, String(args.keep), 'keep');
      if ('plan' in keep) return keep.plan;
      const duplicate = await findCompany(context, String(args.duplicate), 'duplicate');
      if ('plan' in duplicate) return duplicate.plan;
      if (keep.record.id === duplicate.record.id) return { kind: 'refuse', message: 'Those are already the same record.' };
      return {
        kind: 'proposal',
        preview: `Merge "${String(duplicate.record.name)}" into "${String(keep.record.name)}". Its enquiries, quotes and contacts move across; this cannot be undone.`,
        execute: async () => outcomeOf(
          await mergeRecords(context.gateway, { objectName: 'company', recordIds: [keep.record.id, duplicate.record.id], survivorId: keep.record.id, actor: context.actor, reason: 'owner command' }, context.now),
          () => ({ message: `Merged into "${String(keep.record.name)}".` }),
        ),
      };
    },
  },
];
