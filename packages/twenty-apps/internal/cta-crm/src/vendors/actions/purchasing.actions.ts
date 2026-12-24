import { fail } from 'src/domain/command-result';
import type { CrmGateway, CrmRecord } from 'src/domain/crm-gateway.type';
import { fingerprint } from 'src/vendors/domain/fingerprint';
import { orderReceiptPatch, usableKg, type LotUsage } from 'src/vendors/domain/lot-quality';
import { dateOf, listOf, mapOf, moneyOf, numberOf, round, textOf, toMoney } from 'src/vendors/domain/record-values';
import { ORIGIN_TYPES } from 'src/vendors/schema/vendor-values';

import { amount, invalid, isFailure, noteField, productField, reasonField, required, requireRecord, samePersonRefusal, text, today, vendorField } from './action-helpers';
import { updateSharedRecord } from './run-vendor-action';
import { approvalRefusals, awardHash } from './sourcing.actions';
import type { ActionContext, ActionField, VendorAction } from './vendor-action.types';

const OVER_DELIVERY_PERCENT = 5;
const CHANGEABLE = ['DRAFT', 'APPROVED', 'ISSUED', 'ACKNOWLEDGED', 'PART_RECEIVED'];
const RECEIVABLE = ['ISSUED', 'ACKNOWLEDGED', 'PART_RECEIVED'];

export const orderHash = (order: Record<string, unknown>) =>
  fingerprint({
    vendorId: order.vendorId ?? null,
    productId: order.productId ?? null,
    vendorApprovalId: order.vendorApprovalId ?? null,
    grade: textOf(order.grade) ?? null,
    quantityKg: numberOf(order.quantityKg) ?? null,
    price: moneyOf(order.pricePerKg) ?? null,
    deliverBy: dateOf(order.deliverBy) ?? null,
    deliverySite: textOf(order.deliverySite) ?? null,
    supplierSite: textOf(order.supplierSite) ?? null,
    paymentDays: numberOf(order.paymentDays) ?? null,
    revision: numberOf(order.revision) ?? 1,
  });

const orderValueInr = (price: { amount: number; currency: string }, quantityKg: number, context: ActionContext) => {
  const rate = price.currency === 'INR' ? 1 : context.settings.fxRatesToInr[price.currency];
  return rate === undefined ? undefined : round(price.amount * quantityKg * rate);
};

const orderRefusals = async (order: CrmRecord, context: ActionContext) => {
  const approval = textOf(order.vendorApprovalId) === undefined ? undefined : await context.gateway.findRecord('vendorApproval', String(order.vendorApprovalId));
  const capacity = numberOf(approval?.capacityKgPerMonth);
  const quantityKg = numberOf(order.quantityKg) ?? 0;
  return [...(await approvalRefusals(order, context)), ...(capacity !== undefined && quantityKg > capacity ? [`The verified capacity is ${capacity} kg a month`] : [])];
};

const agreementProblem = (agreement: CrmRecord, order: Record<string, unknown>, day: string) => {
  if (agreement.vendorId !== order.vendorId) return 'The agreement is with another vendor';
  if (agreement.status !== 'EXECUTED') return 'The agreement is not signed and in force';
  if ((dateOf(agreement.startsOn) ?? '9999-12-31') > day || (dateOf(agreement.endsOn) ?? '9999-12-31') < day) return 'The agreement is not in force today';
  return undefined;
};

export const syncOrderReceipts = async (gateway: CrmGateway, orderId: string) => {
  const lots = await gateway.listRecordsWhere('materialLot', { purchaseOrderId: { eq: orderId } }, 500);
  await updateSharedRecord(gateway, 'purchaseOrder', orderId, (order) => orderReceiptPatch(order, lots));
};

const releaseDraw = async (gateway: CrmGateway, order: CrmRecord) => {
  if (textOf(order.vendorAgreementId) === undefined) return;
  await updateSharedRecord(gateway, 'vendorAgreement', String(order.vendorAgreementId), (agreement) => {
    const { [order.id]: released, ...draws } = mapOf<number>(agreement.draws);
    return released === undefined ? undefined : { draws, drawnInr: round(Object.values(draws).reduce((sum, value) => sum + value, 0)) };
  });
};

const orderTermFields: ActionField[] = [
  { name: 'deliverBy', label: 'Deliver by', type: 'date', isRequired: true },
  { name: 'paymentDays', label: 'Payment days', type: 'number', isRequired: true, help: 'Micro and small vendors are due within 45 days at most' },
];

export const PURCHASING_ACTIONS: readonly VendorAction[] = [
  {
    name: 'raise-order',
    label: 'Raise a purchase order',
    objectName: 'purchaseOrder',
    kind: 'create',
    help: 'From an approved award, or directly against a vendor approval with a reason.',
    fields: [
      { name: 'vendorAwardId', label: 'Award', type: 'record', target: 'vendorAward' },
      { name: 'vendorApprovalId', label: 'Vendor approval (without an award)', type: 'record', target: 'vendorApproval' },
      { name: 'quantityKg', label: 'Quantity (kg), without an award', type: 'number' },
      { name: 'pricePerKg', label: 'Price per kg, without an award', type: 'number' },
      { name: 'currency', label: 'Currency', type: 'select', options: [['INR', 'INR', 'green'], ['USD', 'USD', 'blue'], ['EUR', 'EUR', 'purple']] },
      { name: 'reason', label: 'Why no price comparison', type: 'longText' },
      ...orderTermFields,
      { name: 'vendorAgreementId', label: 'Agreement to draw on', type: 'record', target: 'vendorAgreement' },
    ],
    run: async ({ input, context }) => {
      const { gateway } = context;
      const award = input.vendorAwardId === undefined ? undefined : await requireRecord(gateway, 'vendorAward', input.vendorAwardId, 'Award');
      if (isFailure(award)) return award;
      if (award !== undefined && (award.status !== 'APPROVED' && award.status !== 'ORDERED')) return invalid('That award is not approved');
      if (award !== undefined && award.approvedHash !== awardHash(award)) return invalid('The award was edited after approval');
      const approvalId = award?.vendorApprovalId ?? input.vendorApprovalId;
      if (approvalId === undefined) return fail('MISSING_REQUIRED_FIELDS', 'Choose an award or a vendor approval');
      const approval = await requireRecord(gateway, 'vendorApproval', approvalId, 'Vendor approval');
      if (isFailure(approval)) return approval;

      const quantityKg = award === undefined ? amount(input, 'quantityKg') : numberOf(award.quantityKg);
      const direct = amount(input, 'pricePerKg');
      const price = award === undefined ? (direct === undefined ? undefined : { amount: direct, currency: text(input, 'currency') ?? 'INR' }) : moneyOf(award.pricePerKg);
      if (quantityKg === undefined || quantityKg <= 0 || price === undefined || price.amount <= 0) return fail('MISSING_REQUIRED_FIELDS', 'Give the quantity and price');
      if (award === undefined && text(input, 'reason') === undefined) return invalid('Say why there was no price comparison');
      if (required(input, 'deliverBy') < today(context)) return invalid('The delivery date has passed');

      const vendor = await requireRecord(gateway, 'vendor', approval.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;
      const data: Record<string, unknown> = {
        status: 'DRAFT', revision: 1, revisions: [], receipts: {}, billings: {}, receivedKg: 0, acceptedKg: 0, billedKg: 0,
        vendorId: approval.vendorId, productId: approval.productId, vendorApprovalId: approval.id,
        ...(award === undefined ? {} : { vendorAwardId: award.id }),
        ...(input.vendorAgreementId === undefined ? {} : { vendorAgreementId: input.vendorAgreementId }),
        grade: approval.grade ?? null, quantityKg, pricePerKg: toMoney(price.amount, price.currency), valueInr: orderValueInr(price, quantityKg, context) ?? null,
        deliverBy: input.deliverBy, paymentDays: input.paymentDays, deliverySite: approval.deliverySite ?? null, supplierSite: approval.supplierSite ?? null,
        raisedBy: context.actor.id, raisedByName: context.actor.name,
      };
      if (input.vendorAgreementId !== undefined) {
        const agreement = await requireRecord(gateway, 'vendorAgreement', input.vendorAgreementId, 'Agreement');
        if (isFailure(agreement)) return agreement;
        const problem = agreementProblem(agreement, data, today(context));
        if (problem !== undefined) return invalid(problem);
      }
      const refusals = await orderRefusals({ id: '', ...data }, context);
      if (refusals.length > 0) return invalid(`Not possible now. ${refusals.join('. ')}`, { refusals });
      return {
        message: `Raised an order for ${quantityKg} kg from ${String(vendor.name)}`,
        reason: text(input, 'reason'),
        create: { ...(award === undefined ? {} : { key: `award:${award.id}`, duplicateMessage: 'This award already has an order' }), label: `${String(vendor.name)} · ${quantityKg} kg`, data },
        after: async () => {
          if (award !== undefined) await updateSharedRecord(gateway, 'vendorAward', award.id, (current) => (current.status === 'APPROVED' ? { status: 'ORDERED' } : undefined));
        },
      };
    },
  },
  {
    name: 'approve-order',
    label: 'Approve the order',
    objectName: 'purchaseOrder',
    kind: 'change',
    from: ['DRAFT'],
    role: 'approver',
    isRisky: true,
    fields: [noteField()],
    run: async ({ record, input, context }) => {
      const samePerson = samePersonRefusal(context, [record.raisedBy], 'raised this order');
      if (samePerson !== undefined) return samePerson;
      const refusals = await orderRefusals(record, context);
      if (refusals.length > 0) return invalid(`Not approved. ${refusals.join('. ')}`, { refusals });
      const valueInr = numberOf(record.valueInr) as number;
      return {
        message: `Order approved for ₹${valueInr}`,
        reason: text(input, 'note'),
        patch: { status: 'APPROVED', approvedBy: context.actor.name, approvedAt: context.now.toISOString(), approvedHash: orderHash(record), statusNote: null },
        before: async (recordId) => {
          if (textOf(record.vendorAgreementId) === undefined) return undefined;
          return updateSharedRecord(context.gateway, 'vendorAgreement', String(record.vendorAgreementId), (agreement) => {
            const problem = agreementProblem(agreement, record, today(context));
            if (problem !== undefined) return invalid(problem);
            const draws = mapOf<number>(agreement.draws);
            if (draws[recordId] === valueInr) return undefined;
            const drawnInr = round(Object.entries(draws).reduce((sum, [orderId, value]) => (orderId === recordId ? sum : sum + value), valueInr));
            const ceiling = numberOf(agreement.ceilingInr);
            if (ceiling !== undefined && drawnInr > ceiling) return invalid(`Only ₹${round(ceiling - (drawnInr - valueInr))} is left under the agreement`);
            return { draws: { ...draws, [recordId]: valueInr }, drawnInr };
          });
        },
      };
    },
  },
  {
    name: 'decline-order',
    label: 'Decline the order',
    objectName: 'purchaseOrder',
    kind: 'change',
    from: ['DRAFT'],
    role: 'approver',
    fields: [reasonField()],
    run: async ({ record, input, context }) =>
      (numberOf(record.receivedKg) ?? 0) > 0
        ? invalid('Goods have arrived on this order. Change it back or close it instead')
        : { message: 'Order declined', reason: text(input, 'reason'), patch: { status: 'CANCELLED', statusNote: input.reason }, after: async () => releaseDraw(context.gateway, record) },
  },
  {
    name: 'record-order-sent',
    label: 'Note that the order was sent',
    objectName: 'purchaseOrder',
    kind: 'change',
    from: ['APPROVED'],
    help: 'The CRM does not send it. Record that you did.',
    fields: [{ name: 'sentVia', label: 'Sent by', type: 'text', isRequired: true, help: 'Email, WhatsApp or by hand' }],
    run: async ({ record, input, context }) => {
      if (record.approvedHash !== orderHash(record)) return invalid('The order was edited after approval. Change it properly and have it approved again');
      const refusals = await orderRefusals(record, context);
      if (refusals.length > 0) return invalid(`Do not send it. ${refusals.join('. ')}`, { refusals });
      return { message: `Sent to the vendor by ${required(input, 'sentVia')}`, patch: { status: (numberOf(record.receivedKg) ?? 0) > 0 ? 'PART_RECEIVED' : 'ISSUED', issuedAt: context.now.toISOString(), statusNote: `Sent by ${required(input, 'sentVia')}` } };
    },
  },
  {
    name: 'record-acknowledgement',
    label: 'Vendor accepted the order',
    objectName: 'purchaseOrder',
    kind: 'change',
    from: ['ISSUED'],
    fields: [noteField('What they confirmed')],
    run: async ({ input, context }) => ({ message: 'Vendor accepted the order', reason: text(input, 'note'), patch: { status: 'ACKNOWLEDGED', acknowledgedAt: context.now.toISOString() } }),
  },
  {
    name: 'change-order',
    label: 'Change the order',
    objectName: 'purchaseOrder',
    kind: 'change',
    from: CHANGEABLE,
    help: 'The earlier terms stay on record. The new ones need a fresh approval.',
    fields: [{ name: 'quantityKg', label: 'New quantity (kg)', type: 'number' }, { name: 'pricePerKg', label: 'New price per kg', type: 'number' }, { name: 'deliverBy', label: 'New delivery date', type: 'date' }, reasonField()],
    run: async ({ record, input, context }) => {
      const oldPrice = moneyOf(record.pricePerKg) as { amount: number; currency: string };
      const quantityKg = amount(input, 'quantityKg') ?? (numberOf(record.quantityKg) as number);
      const price = { ...oldPrice, amount: amount(input, 'pricePerKg') ?? oldPrice.amount };
      const deliverBy = text(input, 'deliverBy') ?? dateOf(record.deliverBy);
      if (quantityKg === numberOf(record.quantityKg) && price.amount === oldPrice.amount && deliverBy === dateOf(record.deliverBy)) return invalid('Nothing has changed');
      if (quantityKg <= 0 || price.amount <= 0) return invalid('The quantity and price must be more than zero');
      if (quantityKg < (numberOf(record.receivedKg) ?? 0)) return invalid(`${String(record.receivedKg)} kg has already arrived`);
      if (price.amount !== oldPrice.amount && (numberOf(record.billedKg) ?? 0) > 0) return invalid('Part of this order is billed at the old price. Raise a new order for the rest');
      const revision = numberOf(record.revision) ?? 1;
      const earlier = { revision, quantityKg: record.quantityKg, pricePerKg: record.pricePerKg, deliverBy: dateOf(record.deliverBy) ?? null, approvedBy: record.approvedBy ?? null, approvedAt: record.approvedAt ?? null, replacedAt: context.now.toISOString() };
      return {
        message: `Order changed to revision ${revision + 1}. It needs approval again`,
        reason: text(input, 'reason'),
        evidence: { before: earlier, after: { quantityKg, price, deliverBy } },
        patch: { status: 'DRAFT', revision: revision + 1, revisions: [...listOf(record.revisions), earlier], quantityKg, pricePerKg: toMoney(price.amount, price.currency), valueInr: orderValueInr(price, quantityKg, context) ?? null, deliverBy, raisedBy: context.actor.id, raisedByName: context.actor.name, approvedBy: null, approvedAt: null, approvedHash: null },
      };
    },
  },
  {
    name: 'cancel-order',
    label: 'Cancel the order',
    objectName: 'purchaseOrder',
    kind: 'change',
    from: ['DRAFT', 'APPROVED', 'ISSUED', 'ACKNOWLEDGED'],
    isRisky: true,
    help: 'Tell the vendor yourself if they already have it.',
    fields: [reasonField()],
    run: async ({ record, input, context }) =>
      (numberOf(record.receivedKg) ?? 0) > 0 ? invalid('Goods have arrived. Close the order instead') : { message: 'Order cancelled', reason: text(input, 'reason'), patch: { status: 'CANCELLED', statusNote: input.reason }, after: async () => releaseDraw(context.gateway, record) },
  },
  {
    name: 'close-order',
    label: 'Close the order',
    objectName: 'purchaseOrder',
    kind: 'change',
    from: ['PART_RECEIVED', 'RECEIVED'],
    help: 'No more goods are expected. Bills for accepted goods can still be entered.',
    fields: [reasonField()],
    run: async ({ input }) => ({ message: 'Order closed', reason: text(input, 'reason'), patch: { status: 'CLOSED', statusNote: input.reason } }),
  },
];

const originFields: ActionField[] = [
  { name: 'supplierLot', label: 'Vendor lot number', type: 'text', isRequired: true },
  { name: 'receivedKg', label: 'Quantity received (kg)', type: 'number', isRequired: true },
  { name: 'receivedOn', label: 'Received on', type: 'date', isRequired: true },
  { name: 'originPlace', label: 'Place of origin', type: 'text' },
  { name: 'harvestSeason', label: 'Harvest season', type: 'text' },
  { name: 'originType', label: 'Wild or cultivated', type: 'select', options: ORIGIN_TYPES },
];
const originData = (input: Record<string, unknown>) => Object.fromEntries(['supplierLot', 'receivedKg', 'receivedOn', 'originPlace', 'harvestSeason', 'originType'].flatMap((name) => (input[name] === undefined ? [] : [[name, input[name]]])));
const newLot = { status: 'QUARANTINE', acceptedKg: 0, rejectedKg: 0, returnedKg: 0, testResults: [], testVerdict: 'NOT_TESTED', usages: [] };

export const RECEIVING_ACTIONS: readonly VendorAction[] = [
  {
    name: 'receive-goods',
    label: 'Receive goods',
    objectName: 'materialLot',
    kind: 'create',
    help: 'Each vendor lot becomes its own record, in quarantine until quality releases it.',
    fields: [{ name: 'purchaseOrderId', label: 'Purchase order', type: 'record', target: 'purchaseOrder', isRequired: true }, ...originFields],
    run: async ({ input, context }) => {
      const order = await requireRecord(context.gateway, 'purchaseOrder', input.purchaseOrderId, 'Purchase order');
      if (isFailure(order)) return order;
      if (!RECEIVABLE.includes(String(order.status))) return fail('TRANSITION_NOT_ALLOWED', `Goods cannot be received while the order is ${String(order.status).toLowerCase().replace(/_/g, ' ')}`);
      const receivedKg = amount(input, 'receivedKg') as number;
      if (receivedKg <= 0) return invalid('The quantity must be more than zero');
      if (required(input, 'receivedOn') > today(context)) return invalid('The goods cannot have arrived in the future');
      const lots = (await context.gateway.listRecordsWhere('materialLot', { purchaseOrderId: { eq: order.id } }, 500));
      const kept = lots.reduce((sum, lot) => sum + (numberOf(lot.receivedKg) ?? 0) - (numberOf(lot.rejectedKg) ?? 0), 0);
      const most = round((numberOf(order.quantityKg) ?? 0) * (1 + OVER_DELIVERY_PERCENT / 100), 3);
      if (kept + receivedKg > most) return invalid(`That is more than was ordered. At most ${round(most - kept, 3)} kg more can be received`);
      if (lots.some((lot) => String(lot.supplierLot).toLowerCase() === required(input, 'supplierLot').toLowerCase() && dateOf(lot.receivedOn) === input.receivedOn && numberOf(lot.receivedKg) === receivedKg)) return invalid('This delivery is already recorded');
      const vendor = await context.gateway.findRecord('vendor', String(order.vendorId));
      return {
        message: `Received ${receivedKg} kg into quarantine`,
        create: { label: `${String(vendor?.name ?? 'Vendor')} · ${required(input, 'supplierLot')}`, data: { ...newLot, ...originData(input), kind: 'SUPPLY', purchaseOrderId: order.id, vendorId: order.vendorId, productId: order.productId, vendorApprovalId: order.vendorApprovalId ?? null, receivedBy: context.actor.id } },
        after: async () => syncOrderReceipts(context.gateway, order.id),
      };
    },
  },
  {
    name: 'receive-sample',
    label: 'Receive a sample',
    objectName: 'materialLot',
    kind: 'create',
    fields: [vendorField, productField, ...originFields],
    run: async ({ input, context }) => {
      const vendor = await requireRecord(context.gateway, 'vendor', input.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;
      const product = await requireRecord(context.gateway, 'product', input.productId, 'Product');
      if (isFailure(product)) return product;
      if ((amount(input, 'receivedKg') as number) <= 0) return invalid('The quantity must be more than zero');
      return { message: `Sample of ${String(product.name)} received`, create: { label: `Sample · ${String(vendor.name)} · ${String(product.name)}`, data: { ...newLot, ...originData(input), kind: 'SAMPLE', vendorId: vendor.id, productId: product.id, receivedBy: context.actor.id } } };
    },
  },
  {
    name: 'return-goods',
    label: 'Return rejected goods',
    objectName: 'materialLot',
    kind: 'change',
    from: ['RELEASED', 'REJECTED', 'RECALLED'],
    fields: [{ name: 'quantityKg', label: 'Quantity returned (kg)', type: 'number', isRequired: true }, { name: 'proof', label: 'Return note or courier number', type: 'text', isRequired: true }],
    run: async ({ record, input }) => {
      const returnedKg = round((numberOf(record.returnedKg) ?? 0) + (amount(input, 'quantityKg') as number), 3);
      const limit = numberOf(record.rejectedKg) ?? 0;
      return returnedKg > limit ? invalid(`Only ${round(limit - (numberOf(record.returnedKg) ?? 0), 3)} kg of rejected goods is left to return`) : { message: `Returned ${String(input.quantityKg)} kg (${required(input, 'proof')})`, reason: text(input, 'proof'), patch: { returnedKg } };
    },
  },
  {
    name: 'use-lot',
    label: 'Record use in a batch',
    objectName: 'materialLot',
    kind: 'change',
    from: ['RELEASED'],
    help: 'This is what makes a recall quick.',
    fields: [{ name: 'batch', label: 'Our batch number', type: 'text', isRequired: true }, { name: 'quantityKg', label: 'Quantity used (kg)', type: 'number', isRequired: true }, { name: 'customer', label: 'Customer', type: 'text' }, { name: 'dispatch', label: 'Dispatch or invoice number', type: 'text' }],
    run: async ({ record, input, context }) => {
      const quantityKg = amount(input, 'quantityKg') as number;
      const available = round(usableKg(record), 3);
      if (quantityKg <= 0 || quantityKg > available) return invalid(`${available} kg of this lot is available`);
      const usage: LotUsage = { batch: required(input, 'batch'), quantityKg, customer: text(input, 'customer') ?? null, dispatch: text(input, 'dispatch') ?? null, by: context.actor.name, at: context.now.toISOString() };
      return { message: `Used ${quantityKg} kg in batch ${usage.batch}`, patch: { usages: [...listOf<LotUsage>(record.usages), usage] } };
    },
  },
];
