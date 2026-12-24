import { fail } from 'src/domain/command-result';
import { DuplicateRecordError, type CrmRecord } from 'src/domain/crm-gateway.type';
import { compareBids, DEFAULT_WEIGHTS, WEIGHT_NAMES, weightProblem, type Comparison, type Invitation, type Weights } from 'src/vendors/domain/compare-bids';
import { loadApprovalFacts, purchaseRefusals } from 'src/vendors/domain/evaluate-approval';
import { fingerprint } from 'src/vendors/domain/fingerprint';
import { landedCost } from 'src/vendors/domain/landed-cost';
import { listOf, mapOf, moneyOf, numberOf, round, textOf, toMoney } from 'src/vendors/domain/record-values';
import { PRICE_BASES, SUPPLY_CATEGORIES } from 'src/vendors/schema/vendor-values';

import { amount, invalid, isFailure, noteField, productField, reasonField, required, requireRecord, samePersonRefusal, text, today, vendorField } from './action-helpers';
import { updateSharedRecord } from './run-vendor-action';
import type { ActionContext, ActionField, VendorAction } from './vendor-action.types';

const currencyField: ActionField = { name: 'currency', label: 'Currency', type: 'select', isRequired: true, options: [['INR', 'INR', 'green'], ['USD', 'USD', 'blue'], ['EUR', 'EUR', 'purple']] };
const requestField: ActionField = { name: 'priceRequestId', label: 'Price request', type: 'record', target: 'priceRequest', isRequired: true };

const invitationsOf = (record: CrmRecord) => listOf<Invitation>(record.invitations);
const replaceInvitation = (record: CrmRecord, vendorId: string, change: Partial<Invitation>) => invitationsOf(record).map((invitation) => (invitation.vendorId === vendorId ? { ...invitation, ...change } : invitation));

export const currentBids = (quotes: readonly CrmRecord[]) => quotes.filter((quote) => quote.bidStatus === 'CURRENT');

const buildComparison = async (record: CrmRecord, context: ActionContext): Promise<Comparison> => {
  const invitations = invitationsOf(record);
  return compareBids({
    quotes: currentBids(await context.gateway.listRecordsWhere('supplierQuote', { priceRequestId: { eq: record.id } }, 500)),
    vendors: await context.gateway.findRecords('vendor', invitations.map((invitation) => invitation.vendorId)),
    invitations,
    quantityKg: numberOf(record.quantityKg) ?? 0,
    weights: record.weights as Weights,
    round: numberOf(record.round) ?? 1,
    rates: context.settings,
    now: context.now,
  });
};

const bidTerms = (input: Record<string, unknown>) => fingerprint(input);

export const SOURCING_ACTIONS: readonly VendorAction[] = [
  {
    name: 'start-price-request',
    label: 'Start a price request',
    objectName: 'priceRequest',
    kind: 'create',
    help: 'The weights are fixed once it opens, before anyone sees a price.',
    fields: [
      productField,
      { name: 'category', label: 'Category', type: 'select', options: SUPPLY_CATEGORIES, isRequired: true },
      { name: 'grade', label: 'Grade or specification', type: 'text' },
      { name: 'quantityKg', label: 'Quantity (kg)', type: 'number', isRequired: true },
      { name: 'deliverySite', label: 'Delivery site', type: 'text', isRequired: true },
      { name: 'neededBy', label: 'Needed by', type: 'date' },
      ...WEIGHT_NAMES.map((name): ActionField => ({ name: `${name}Weight`, label: `Weight for ${name} (%)`, type: 'number', help: `Usually ${DEFAULT_WEIGHTS[name]}` })),
    ],
    run: async ({ input, context }) => {
      const product = await requireRecord(context.gateway, 'product', input.productId, 'Product');
      if (isFailure(product)) return product;
      if ((amount(input, 'quantityKg') ?? 0) <= 0) return invalid('The quantity must be more than zero');
      const isCustom = WEIGHT_NAMES.some((name) => input[`${name}Weight`] !== undefined);
      const weights = isCustom ? (Object.fromEntries(WEIGHT_NAMES.map((name) => [name, amount(input, `${name}Weight`) ?? 0])) as Weights) : DEFAULT_WEIGHTS;
      const problem = weightProblem(weights);
      if (problem !== undefined) return invalid(problem);
      return {
        message: `Started a price request for ${String(input.quantityKg)} kg of ${String(product.name)}`,
        create: {
          label: `${String(product.name)} · ${String(input.quantityKg)} kg`,
          data: {
            productId: product.id,
            ...Object.fromEntries(['category', 'grade', 'quantityKg', 'deliverySite', 'neededBy'].flatMap((name) => (input[name] === undefined ? [] : [[name, input[name]]]))),
            status: 'DRAFT', round: 1, weights, invitations: [], clarifications: [], allocations: {}, ownerName: context.actor.name,
          },
        },
      };
    },
  },
  {
    name: 'ask-vendor',
    label: 'Add a vendor to ask',
    objectName: 'priceRequest',
    kind: 'change',
    from: ['DRAFT', 'OPEN'],
    fields: [vendorField],
    run: async ({ record, input, context }) => {
      const vendor = await requireRecord(context.gateway, 'vendor', input.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;
      if (vendor.onHold === true) return invalid(`${String(vendor.name)} is on hold`);
      if (invitationsOf(record).some((invitation) => invitation.vendorId === vendor.id)) return invalid(`${String(vendor.name)} is already on the list`);
      const invitation: Invitation = { vendorId: vendor.id, vendorName: String(vendor.name), status: 'ASKED', sentVia: null, sentOn: null, revision: 0, qualityScore: null, qualityReason: null, scoredBy: null, note: null };
      return { message: `${invitation.vendorName} added. Nothing has been sent`, vendorId: vendor.id, patch: { invitations: [...invitationsOf(record), invitation] } };
    },
  },
  {
    name: 'open-price-request',
    label: 'Open for quotes',
    objectName: 'priceRequest',
    kind: 'change',
    from: ['DRAFT'],
    fields: [{ name: 'closesOn', label: 'Quotes accepted until', type: 'date', isRequired: true, help: 'Until the end of that day in India' }],
    run: async ({ record, input, context }) => {
      if (invitationsOf(record).length === 0) return invalid('Add at least one vendor first');
      if (required(input, 'closesOn') < today(context)) return invalid('The closing day has passed');
      return { message: `Open until the end of ${required(input, 'closesOn')}`, patch: { status: 'OPEN', closesAt: new Date(`${required(input, 'closesOn')}T23:59:59+05:30`).toISOString() } };
    },
  },
  {
    name: 'record-request-sent',
    label: 'Note that the request was sent',
    objectName: 'priceRequest',
    kind: 'change',
    from: ['OPEN'],
    help: 'The CRM does not send it. Record that you did.',
    fields: [vendorField, { name: 'sentVia', label: 'Sent by', type: 'text', isRequired: true, help: 'Email, WhatsApp or phone' }, { name: 'sentOn', label: 'Sent on', type: 'date', isRequired: true }],
    run: async ({ record, input }) => {
      const invitation = invitationsOf(record).find((candidate) => candidate.vendorId === input.vendorId);
      if (invitation === undefined) return invalid('That vendor is not on the list');
      return { message: `Noted: sent to ${invitation.vendorName}`, vendorId: invitation.vendorId, patch: { invitations: replaceInvitation(record, invitation.vendorId, { sentVia: required(input, 'sentVia'), sentOn: required(input, 'sentOn') }) } };
    },
  },
  {
    name: 'answer-question',
    label: 'Add a question and answer',
    objectName: 'priceRequest',
    kind: 'change',
    from: ['OPEN'],
    help: 'Share the answer with every vendor asked, without naming who asked.',
    fields: [{ name: 'question', label: 'Question', type: 'longText', isRequired: true }, { name: 'answer', label: 'Answer for everyone', type: 'longText', isRequired: true }],
    run: async ({ record, input, context }) => {
      const named = invitationsOf(record).find((invitation) => `${required(input, 'question')} ${required(input, 'answer')}`.toLowerCase().includes(invitation.vendorName.toLowerCase()));
      if (named !== undefined) return invalid(`Leave out ${named.vendorName}'s name, because every vendor reads this`);
      return { message: 'Question and answer saved', patch: { clarifications: [...listOf(record.clarifications), { question: input.question, answer: input.answer, at: context.now.toISOString() }] } };
    },
  },
  {
    name: 'record-bid',
    label: 'Enter a quote',
    objectName: 'priceRequest',
    kind: 'change',
    from: ['OPEN', 'CLOSED'],
    help: 'Prices before GST. A later quote from the same vendor replaces the earlier one.',
    fields: [
      vendorField,
      { name: 'pricePerKg', label: 'Price per kg', type: 'number', isRequired: true },
      currencyField,
      { name: 'priceBasis', label: 'Price basis', type: 'select', options: PRICE_BASES, isRequired: true },
      { name: 'freightTotal', label: 'Freight for the whole quantity', type: 'number' },
      { name: 'otherCharges', label: 'Other charges for the whole quantity', type: 'number' },
      { name: 'dutyPercent', label: 'Customs duty (%)', type: 'number' },
      { name: 'moqKg', label: 'Minimum order (kg)', type: 'number' },
      { name: 'leadTimeDays', label: 'Lead time (days)', type: 'number' },
      { name: 'paymentDays', label: 'Payment days', type: 'number' },
      { name: 'validUntil', label: 'Valid until', type: 'date' },
      { name: 'grade', label: 'Grade offered', type: 'text' },
      { name: 'isCoaOffered', label: 'Sends a COA with each lot', type: 'boolean' },
      { name: 'isSampleOffered', label: 'Offers a sample', type: 'boolean' },
    ],
    run: async ({ record, input, context }) => {
      const { gateway, now } = context;
      const invitation = invitationsOf(record).find((candidate) => candidate.vendorId === input.vendorId);
      if (invitation === undefined) return invalid('Add this vendor to the request first');
      if ((amount(input, 'pricePerKg') ?? 0) <= 0) return invalid('The price must be more than zero');
      const vendor = await requireRecord(gateway, 'vendor', invitation.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;

      const isLate = record.status === 'CLOSED' || now.getTime() > Date.parse(String(record.closesAt));
      const revision = invitation.revision + 1;
      const currency = required(input, 'currency');
      const quantityKg = numberOf(record.quantityKg) ?? 0;
      const terms = {
        pricePerKg: toMoney(amount(input, 'pricePerKg') as number, currency),
        ...(['freightTotal', 'otherCharges'] as const).reduce<Record<string, unknown>>((money, name) => (amount(input, name) === undefined ? money : { ...money, [name]: toMoney(amount(input, name) as number, currency) }), {}),
        ...Object.fromEntries(['priceBasis', 'dutyPercent', 'moqKg', 'leadTimeDays', 'paymentDays', 'validUntil', 'grade'].flatMap((name) => (input[name] === undefined ? [] : [[name, input[name]]]))),
        isCoaOffered: input.isCoaOffered === true,
        isSampleOffered: input.isSampleOffered === true,
      };
      const cost = landedCost(terms, quantityKg, context.settings);
      const sourceReference = `price-request:${record.id}:${vendor.id}:${revision}`;
      const quote = {
        ...terms,
        name: `${String(vendor.name)} · ${String(record.name)} · quote ${revision}`.slice(0, 250),
        quantityKg,
        productId: record.productId,
        supplierId: vendor.companyId ?? null,
        vendorId: vendor.id,
        priceRequestId: record.id,
        location: record.deliverySite ?? null,
        quotedOn: today(context),
        receivedAt: now.toISOString(),
        revision,
        bidStatus: isLate ? 'LATE' : 'CURRENT',
        landedPerKgInr: cost.ok ? cost.cost.perKgInr : null,
      };
      return {
        message: isLate ? `Quote from ${invitation.vendorName} saved as late. It does not enter the comparison` : `Quote ${revision} from ${invitation.vendorName} saved${cost.ok ? `, landed ₹${round(cost.cost.perKgInr)} per kg` : `. ${cost.problem}`}`,
        vendorId: vendor.id,
        evidence: { revision, terms: bidTerms(terms), landed: cost.ok ? cost.cost : null },
        patch: { invitations: replaceInvitation(record, vendor.id, { revision, ...(isLate ? {} : { status: 'QUOTED' as const }) }) },
        before: async () => {
          try {
            await gateway.createRecord('supplierQuote', { ...quote, sourceReference });
          } catch (error) {
            if (!(error instanceof DuplicateRecordError)) throw error;
            // Left by an attempt that never finished: this one takes its place.
            const unfinished = await gateway.findOneBy('supplierQuote', 'sourceReference', sourceReference);
            if (unfinished !== undefined) await gateway.updateRecord('supplierQuote', unfinished.id, quote);
          }
          return undefined;
        },
        after: async () => {
          if (isLate) return;
          for (const earlier of currentBids(await gateway.listRecordsWhere('supplierQuote', { priceRequestId: { eq: record.id } }, 500))) {
            if (earlier.vendorId === vendor.id && Number(earlier.revision ?? 0) < revision) await gateway.updateRecord('supplierQuote', earlier.id, { bidStatus: 'SUPERSEDED' });
          }
        },
      };
    },
  },
  {
    name: 'record-decline',
    label: 'Vendor will not quote',
    objectName: 'priceRequest',
    kind: 'change',
    from: ['OPEN'],
    fields: [vendorField, noteField('Reason they gave')],
    run: async ({ record, input }) => {
      const invitation = invitationsOf(record).find((candidate) => candidate.vendorId === input.vendorId);
      if (invitation === undefined) return invalid('That vendor is not on the list');
      if (invitation.status === 'QUOTED') return invalid(`${invitation.vendorName} has already quoted`);
      return { message: `${invitation.vendorName} will not quote`, reason: text(input, 'note'), vendorId: invitation.vendorId, patch: { invitations: replaceInvitation(record, invitation.vendorId, { status: 'DECLINED', note: text(input, 'note') ?? null }) } };
    },
  },
  {
    name: 'close-price-request',
    label: 'Close and compare',
    objectName: 'priceRequest',
    kind: 'change',
    from: ['OPEN'],
    help: 'Prices are compared only after closing. Closing early needs a reason unless everyone has answered.',
    fields: [{ name: 'earlyReason', label: 'Reason for closing early', type: 'longText' }],
    run: async ({ record, input, context }) => {
      const isDue = context.now.getTime() >= Date.parse(String(record.closesAt));
      const waiting = invitationsOf(record).filter((invitation) => invitation.status === 'ASKED');
      if (!isDue && waiting.length > 0 && text(input, 'earlyReason') === undefined) return invalid(`It is open until ${String(record.closesAt).slice(0, 10)} and ${waiting.map((invitation) => invitation.vendorName).join(', ')} may still quote. Give a reason to close early`);
      const comparison = await buildComparison(record, context);
      return { message: `Closed. ${comparison.recommendation}`, reason: text(input, 'earlyReason'), evidence: { comparison }, data: { comparison }, patch: { status: 'CLOSED', comparison } };
    },
  },
  {
    name: 'score-vendor-quality',
    label: 'Score quality for the comparison',
    objectName: 'priceRequest',
    kind: 'change',
    from: ['OPEN', 'CLOSED'],
    role: 'quality',
    help: 'For vendors without a scorecard yet.',
    fields: [vendorField, { name: 'score', label: 'Score from 0 to 100', type: 'number', isRequired: true }, reasonField('What the score is based on')],
    run: async ({ record, input, context }) => {
      const invitation = invitationsOf(record).find((candidate) => candidate.vendorId === input.vendorId);
      if (invitation === undefined) return invalid('That vendor is not on the list');
      const score = amount(input, 'score') as number;
      if (score > 100) return invalid('The score goes up to 100');
      const invitations = replaceInvitation(record, invitation.vendorId, { qualityScore: score, qualityReason: required(input, 'reason'), scoredBy: context.actor.name });
      return { message: `Quality of ${invitation.vendorName} scored ${score}`, reason: text(input, 'reason'), vendorId: invitation.vendorId, patch: { invitations, ...(record.status === 'CLOSED' ? { comparison: await buildComparison({ ...record, invitations }, context) } : {}) } };
    },
  },
  {
    name: 'compare-again',
    label: 'Compare again',
    objectName: 'priceRequest',
    kind: 'change',
    from: ['CLOSED'],
    help: 'After setting an exchange rate, for example.',
    fields: [],
    run: async ({ record, context }) => {
      const comparison = await buildComparison(record, context);
      return { message: comparison.recommendation, data: { comparison }, patch: { comparison } };
    },
  },
  {
    name: 'open-next-round',
    label: 'Open another round',
    objectName: 'priceRequest',
    kind: 'change',
    from: ['CLOSED'],
    help: 'Earlier quotes stay on record. Vendors may improve them until the new date.',
    fields: [{ name: 'closesOn', label: 'Quotes accepted until', type: 'date', isRequired: true }, reasonField()],
    run: async ({ record, input, context }) => {
      if (Object.keys(mapOf(record.allocations)).length > 0) return invalid('Part of this request is already awarded');
      if (required(input, 'closesOn') < today(context)) return invalid('The closing day has passed');
      const nextRound = (numberOf(record.round) ?? 1) + 1;
      return { message: `Round ${nextRound} is open until the end of ${required(input, 'closesOn')}`, reason: text(input, 'reason'), patch: { status: 'OPEN', round: nextRound, comparison: null, closesAt: new Date(`${required(input, 'closesOn')}T23:59:59+05:30`).toISOString() } };
    },
  },
  {
    name: 'cancel-price-request',
    label: 'Cancel the request',
    objectName: 'priceRequest',
    kind: 'change',
    from: ['DRAFT', 'OPEN', 'CLOSED'],
    isRisky: true,
    fields: [reasonField()],
    run: async ({ record, input }) => (Object.keys(mapOf(record.allocations)).length > 0 ? invalid('Part of this request is already awarded') : { message: 'Price request cancelled', reason: text(input, 'reason'), patch: { status: 'CANCELLED', statusNote: input.reason } }),
  },
  {
    name: 'propose-award',
    label: 'Propose an award',
    objectName: 'vendorAward',
    kind: 'create',
    help: 'Split a request by proposing more than one award.',
    fields: [requestField, { name: 'supplierQuoteId', label: 'Quote', type: 'record', target: 'supplierQuote', isRequired: true }, { name: 'quantityKg', label: 'Quantity (kg)', type: 'number', isRequired: true }, { name: 'justification', label: 'Why this vendor', type: 'longText', isRequired: true }],
    run: async ({ input, context }) => {
      const { gateway } = context;
      const request = await requireRecord(gateway, 'priceRequest', input.priceRequestId, 'Price request');
      if (isFailure(request)) return request;
      const quote = await requireRecord(gateway, 'supplierQuote', input.supplierQuoteId, 'Quote');
      if (isFailure(quote)) return quote;
      if (request.status !== 'CLOSED' && request.status !== 'AWARDED') return fail('TRANSITION_NOT_ALLOWED', 'Close the price request before awarding');
      if (quote.priceRequestId !== request.id) return invalid('That quote belongs to another request');
      if (quote.bidStatus !== 'CURRENT') return invalid('Only the latest quote received in time can be chosen');
      const compared = (request.comparison as Comparison | null)?.bids.find((bid) => bid.quoteId === quote.id);
      if (compared === undefined || compared.total === null) return invalid(`This quote has no complete comparison. ${compared?.problems.join('. ') ?? 'Compare again first'}`);

      const quantityKg = amount(input, 'quantityKg') as number;
      if (quantityKg <= 0) return invalid('The quantity must be more than zero');
      const minimum = numberOf(quote.moqKg);
      if (minimum !== undefined && quantityKg < minimum) return invalid(`The vendor sells at least ${minimum} kg`);
      const cost = landedCost(quote, quantityKg, context.settings);
      if (!cost.ok) return invalid(cost.problem);

      const approvals = (await gateway.listRecordsWhere('vendorApproval', { vendorId: { eq: String(quote.vendorId) } }, 200)).filter((approval) => approval.productId === request.productId);
      const checked = [];
      for (const approval of approvals) {
        const facts = await loadApprovalFacts(gateway, approval, context.now, { useApprovedPolicy: true });
        if (facts !== undefined) checked.push({ approval, refusals: purchaseRefusals(facts, { vendorId: String(quote.vendorId), productId: String(request.productId), deliverySite: String(request.deliverySite), supplierSite: textOf(approval.supplierSite), valueInr: cost.cost.totalInr }, today(context)) });
      }
      const usable = checked.find((candidate) => candidate.refusals.length === 0);
      if (usable === undefined) return invalid(checked.length === 0 ? `${compared.vendorName} has no approval for this product yet` : `${compared.vendorName} cannot be used now. ${(checked.sort((left, right) => left.refusals.length - right.refusals.length)[0]?.refusals ?? []).join('. ')}`);
      const capacity = numberOf(usable.approval.capacityKgPerMonth);
      if (capacity !== undefined && quantityKg > capacity) return invalid(`The verified capacity is ${capacity} kg a month`);

      return {
        message: `Proposed ${quantityKg} kg for ${compared.vendorName} at ₹${round(cost.cost.perKgInr)} landed`,
        reason: text(input, 'justification'),
        evidence: { rank: compared.rank, total: compared.total, cost: cost.cost },
        create: {
          label: `${compared.vendorName} · ${quantityKg} kg`,
          data: { status: 'PROPOSED', vendorId: quote.vendorId, productId: request.productId, priceRequestId: request.id, supplierQuoteId: quote.id, vendorApprovalId: usable.approval.id, quantityKg, pricePerKg: quote.pricePerKg, landedPerKgInr: cost.cost.perKgInr, valueInr: cost.cost.totalInr, justification: input.justification, proposedBy: context.actor.id },
        },
      };
    },
  },
  {
    name: 'approve-award',
    label: 'Approve the award',
    objectName: 'vendorAward',
    kind: 'change',
    from: ['PROPOSED'],
    role: 'approver',
    isRisky: true,
    fields: [noteField()],
    run: async ({ record, input, context }) => {
      const samePerson = samePersonRefusal(context, [record.proposedBy], 'proposed this award');
      if (samePerson !== undefined) return samePerson;
      const { gateway } = context;
      const quote = await requireRecord(gateway, 'supplierQuote', record.supplierQuoteId, 'Quote');
      if (isFailure(quote)) return quote;
      if (quote.bidStatus !== 'CURRENT' || moneyOf(quote.pricePerKg)?.amount !== moneyOf(record.pricePerKg)?.amount || moneyOf(quote.pricePerKg)?.currency !== moneyOf(record.pricePerKg)?.currency) return invalid('The quote changed after this award was proposed. Propose it again');
      const refusals = await approvalRefusals(record, context);
      if (refusals.length > 0) return invalid(`Not approved. ${refusals.join('. ')}`, { refusals });
      const quantityKg = numberOf(record.quantityKg) ?? 0;
      return {
        message: `Award of ${quantityKg} kg approved`,
        reason: text(input, 'note'),
        patch: { status: 'APPROVED', decidedBy: context.actor.name, decidedAt: context.now.toISOString(), decisionNote: text(input, 'note') ?? null, approvedHash: awardHash(record) },
        before: async (recordId) =>
          updateSharedRecord(gateway, 'priceRequest', String(record.priceRequestId), (request) => {
            const allocations = mapOf<number>(request.allocations);
            if (allocations[recordId] === quantityKg) return undefined;
            const total = round(Object.entries(allocations).reduce((sum, [awardId, kilos]) => (awardId === recordId ? sum : sum + kilos), quantityKg), 3);
            const wanted = numberOf(request.quantityKg) ?? 0;
            if (total > wanted) return invalid(`Only ${round(wanted - (total - quantityKg), 3)} kg of this request is left to award`);
            return { allocations: { ...allocations, [recordId]: quantityKg }, ...(total === wanted ? { status: 'AWARDED' } : {}) };
          }),
      };
    },
  },
  {
    name: 'reject-award',
    label: 'Reject the award',
    objectName: 'vendorAward',
    kind: 'change',
    from: ['PROPOSED'],
    role: 'approver',
    fields: [reasonField()],
    run: async ({ record, input, context }) => ({
      message: 'Award rejected',
      reason: text(input, 'reason'),
      patch: { status: 'REJECTED', decidedBy: context.actor.name, decidedAt: context.now.toISOString(), decisionNote: input.reason },
      after: async (recordId) => {
        await updateSharedRecord(context.gateway, 'priceRequest', String(record.priceRequestId), (request) => {
          const { [recordId]: released, ...allocations } = mapOf<number>(request.allocations);
          return released === undefined ? undefined : { allocations, ...(request.status === 'AWARDED' ? { status: 'CLOSED' } : {}) };
        });
      },
    }),
  },
];

export const awardHash = (award: CrmRecord) =>
  fingerprint({ vendorId: award.vendorId ?? null, productId: award.productId ?? null, quoteId: award.supplierQuoteId ?? null, quantityKg: numberOf(award.quantityKg) ?? null, price: moneyOf(award.pricePerKg) ?? null });

// Shared by awards and orders: may we buy this, from this vendor, for this site, today?
export const approvalRefusals = async (purchase: CrmRecord, context: ActionContext): Promise<string[]> => {
  const { gateway } = context;
  const approval = textOf(purchase.vendorApprovalId) === undefined ? undefined : await gateway.findRecord('vendorApproval', String(purchase.vendorApprovalId));
  if (approval === undefined) return ['There is no vendor approval behind this'];
  const facts = await loadApprovalFacts(gateway, approval, context.now, { useApprovedPolicy: true });
  if (facts === undefined) return ['The vendor of the approval was not found'];
  return purchaseRefusals(
    facts,
    { vendorId: String(purchase.vendorId), productId: String(purchase.productId), deliverySite: textOf(purchase.deliverySite) ?? String(approval.deliverySite), supplierSite: textOf(purchase.supplierSite) ?? textOf(approval.supplierSite), valueInr: numberOf(purchase.valueInr) },
    today(context),
  );
};
