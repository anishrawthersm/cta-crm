import { fail } from 'src/domain/command-result';
import type { CrmGateway, CrmRecord } from 'src/domain/crm-gateway.type';
import { billedByOthers, billInput, billKey, deliveryDateFor, looksLikeSameBill, matchBill, normalizeInvoiceNumber, payByDate, type Billing, type BillMatch } from 'src/vendors/domain/bill-match';
import { payeeRefusal } from 'src/vendors/domain/payee';
import { dateOf, mapOf, moneyOf, numberOf, round, textOf, toMoney } from 'src/vendors/domain/record-values';
import { currentPolicy, loadPolicies } from 'src/vendors/domain/vendor-policy';
import { BILL_KINDS } from 'src/vendors/schema/vendor-values';

import { amount, invalid, isFailure, noteField, reasonField, required, requireRecord, samePersonRefusal, text, today } from './action-helpers';
import { updateSharedRecord } from './run-vendor-action';
import type { ActionContext, VendorAction } from './vendor-action.types';

const OPEN_BILL = ['MATCHED', 'HELD'];

const priceTolerance = async (context: ActionContext) => currentPolicy(await loadPolicies(context.gateway), today(context)).rules.billPriceTolerancePercent;

const statusFor = (match: BillMatch) => (match.heldAmount > 0 ? 'HELD' : 'MATCHED');

const paymentTerms = (vendor: CrmRecord, order: CrmRecord, bill: CrmRecord | Record<string, unknown>, billId: string) => {
  const delivered = deliveryDateFor(order, billedByOthers(order, billId));
  const { payBy, rule } = payByDate(vendor, numberOf(order.paymentDays), String(dateOf(bill.billDate)), delivered);
  return { acceptedOn: delivered ?? null, payBy, payByRule: rule };
};

// Units are taken on the order first, in one checked write, so two bills never claim the same kilo.
export const settleBill = async (gateway: CrmGateway, billId: string, priceTolerancePercent: number) => {
  const bill = await gateway.findRecord('vendorBill', billId);
  if (bill === undefined || bill.kind !== 'INVOICE') return;
  const vendor = await gateway.findRecord('vendor', String(bill.vendorId));
  const isCounted = bill.status !== 'CANCELLED';
  let match: BillMatch | undefined;
  let terms: Record<string, unknown> = {};

  await updateSharedRecord(gateway, 'purchaseOrder', String(bill.purchaseOrderId), (order) => {
    const { [billId]: earlier, ...others } = mapOf<Billing>(order.billings);
    if (!isCounted) return earlier === undefined ? undefined : { billings: others, billedKg: billedByOthers(order, billId) };
    match = matchBill(order, billInput(bill), priceTolerancePercent);
    if (vendor !== undefined) terms = paymentTerms(vendor, order, bill, billId);
    if (earlier?.quantityKg === match.matchedKg) return undefined;
    return { billings: { ...others, [billId]: { quantityKg: match.matchedKg } }, billedKg: round(billedByOthers(order, billId) + match.matchedKg, 3) };
  });
  if (match === undefined) return;
  const settled = match as BillMatch;
  await updateSharedRecord(gateway, 'vendorBill', billId, (current) => ({
    matchedKg: settled.matchedKg,
    payableAmount: settled.payableAmount,
    heldAmount: settled.heldAmount,
    holdReasons: settled.reasons.join('. ') || null,
    ...terms,
    ...(OPEN_BILL.includes(String(current.status)) ? { status: statusFor(settled) } : {}),
  }));
};

const taxRecordWarning = async (gateway: CrmGateway, vendor: CrmRecord, day: string) => {
  if (vendor.vendorType === 'GROWER' || vendor.vendorType === 'PLANTER') return undefined;
  const records = await gateway.listRecordsWhere('vendorEvidence', { vendorId: { eq: vendor.id } }, 500);
  const isCurrent = records.some((record) => record.evidenceType === 'TAX_REGISTRATION' && record.status === 'VERIFIED' && (dateOf(record.validUntil) ?? '9999-12-31') >= day);
  return isCurrent ? undefined : 'There is no current checked tax registration';
};

const payeeProblem = async (gateway: CrmGateway, vendor: CrmRecord) => payeeRefusal(vendor, await gateway.listRecordsWhere('payeeChange', { vendorId: { eq: vendor.id } }, 200));

export const BILL_ACTIONS: readonly VendorAction[] = [
  {
    name: 'record-bill',
    label: 'Enter a bill or credit note',
    objectName: 'vendorBill',
    kind: 'create',
    help: 'Bills are matched with the order price and the quantity quality accepted.',
    fields: [
      { name: 'purchaseOrderId', label: 'Purchase order', type: 'record', target: 'purchaseOrder', isRequired: true },
      { name: 'kind', label: 'Kind', type: 'select', options: BILL_KINDS, isRequired: true },
      { name: 'invoiceNumber', label: "Vendor's number", type: 'text', isRequired: true },
      { name: 'billDate', label: 'Date on the bill', type: 'date', isRequired: true },
      { name: 'quantityKg', label: 'Quantity (kg)', type: 'number', isRequired: true },
      { name: 'pricePerKg', label: 'Price per kg before tax', type: 'number', isRequired: true },
      { name: 'taxAmount', label: 'Tax', type: 'number' },
      { name: 'originalInvoice', label: 'For a credit note: the invoice it corrects', type: 'text' },
    ],
    run: async ({ input, context }) => {
      const { gateway } = context;
      const order = await requireRecord(gateway, 'purchaseOrder', input.purchaseOrderId, 'Purchase order');
      if (isFailure(order)) return order;
      if (textOf(order.issuedAt) === undefined) return invalid('That order was never sent to the vendor');
      const vendor = await requireRecord(gateway, 'vendor', order.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;

      const kind = required(input, 'kind');
      const invoiceNumber = required(input, 'invoiceNumber');
      const billDate = required(input, 'billDate');
      const quantityKg = amount(input, 'quantityKg') as number;
      const price = amount(input, 'pricePerKg') as number;
      if (normalizeInvoiceNumber(invoiceNumber) === '') return invalid('The number needs letters or digits');
      if (billDate > today(context)) return invalid('The bill is dated in the future');
      if (quantityKg <= 0 || price <= 0) return invalid('The quantity and price must be more than zero');

      const currency = moneyOf(order.pricePerKg)?.currency ?? 'INR';
      const goods = round(quantityKg * price);
      const taxAmount = amount(input, 'taxAmount') ?? 0;
      const total = round(goods + taxAmount);
      const bills = await gateway.listRecordsWhere('vendorBill', { vendorId: { eq: vendor.id } }, 1000);
      const twin = bills.find((bill) => normalizeInvoiceNumber(String(bill.invoiceNumber)) !== normalizeInvoiceNumber(invoiceNumber) && looksLikeSameBill(bill, { kind, quantityKg, amount: goods, billDate }));
      const base = {
        kind, invoiceNumber, billDate, quantityKg, pricePerKg: toMoney(price, currency), amount: toMoney(goods, currency), taxAmount: toMoney(taxAmount, currency),
        paidAmount: 0, credits: {}, recordedBy: context.actor.id, vendorId: vendor.id, purchaseOrderId: order.id,
        statusNote: twin === undefined ? null : `Same amount as ${String(twin.invoiceNumber)} of ${String(dateOf(twin.billDate))}. Check that it is not the same bill`,
      };
      const create = { key: billKey(vendor.id, context.settings.buyingEntity, invoiceNumber, billDate, kind), duplicateMessage: `${invoiceNumber} from ${String(vendor.name)} is already recorded for this financial year`, label: `${String(vendor.name)} · ${invoiceNumber}` };

      if (kind === 'CREDIT_NOTE') {
        const original = bills.find((bill) => bill.kind === 'INVOICE' && bill.status !== 'CANCELLED' && normalizeInvoiceNumber(String(bill.invoiceNumber)) === normalizeInvoiceNumber(text(input, 'originalInvoice') ?? ''));
        if (original === undefined) return invalid('Name the recorded invoice that this credit note corrects');
        const state = billInput(original);
        const outstanding = round(state.quantityKg * state.price.amount + state.taxAmount - state.credits - state.paidAmount);
        const isAbove = total > outstanding;
        return {
          message: isAbove ? `Credit note held: ${total} is more than the ${outstanding} still open on ${String(original.invoiceNumber)}` : `Credit of ${total} applied to ${String(original.invoiceNumber)}`,
          vendorId: vendor.id,
          create: { ...create, data: { ...base, originalInvoice: original.invoiceNumber, status: isAbove ? 'HELD' : 'APPROVED', matchedKg: 0, payableAmount: 0, heldAmount: isAbove ? total : 0, holdReasons: isAbove ? `More than the ${outstanding} still open on the invoice` : null } },
          after: async (creditId) => (isAbove ? undefined : applyCredit(context, original.id, creditId, total)),
        };
      }

      const match = matchBill(order, { id: 'new', quantityKg, price: { amount: price, currency }, taxAmount, paidAmount: 0, credits: 0 }, await priceTolerance(context));
      const terms = paymentTerms(vendor, order, base, 'new');
      return {
        message: match.heldAmount > 0 ? `Bill entered: ${match.payableAmount} can be paid, ${match.heldAmount} is held. ${match.reasons.join('. ')}` : `Bill entered and matched: ${match.payableAmount}${terms.payBy === null ? '' : `, due by ${terms.payBy}`}`,
        vendorId: vendor.id,
        evidence: { match, terms },
        create: { ...create, data: { ...base, status: statusFor(match), matchedKg: 0, payableAmount: 0, heldAmount: total, holdReasons: 'Not matched yet', ...terms } },
        after: async (billId) => settleBill(gateway, billId, await priceTolerance(context)),
      };
    },
  },
  {
    name: 'match-again',
    label: 'Match again',
    objectName: 'vendorBill',
    kind: 'change',
    from: ['MATCHED', 'HELD', 'PAID', 'DISPUTED'],
    help: 'After more goods are accepted, or when a dispute is settled.',
    isAvailable: (record) => record.kind === 'INVOICE',
    fields: [noteField()],
    run: async ({ record, input, context }) => {
      if (record.kind !== 'INVOICE') return invalid('Only an invoice is matched with an order');
      if (record.status === 'PAID' && !((numberOf(record.heldAmount) ?? 0) > 0)) return invalid('This bill is paid in full');
      const order = await requireRecord(context.gateway, 'purchaseOrder', record.purchaseOrderId, 'Purchase order');
      if (isFailure(order)) return order;
      const match = matchBill(order, billInput(record), await priceTolerance(context));
      if (record.status === 'PAID' && match.payableAmount === 0) return invalid(`Nothing more can be paid yet. ${match.reasons.join('. ')}`);
      return {
        message: `${match.payableAmount} can be paid now, ${match.heldAmount} is held`,
        reason: text(input, 'note'),
        evidence: { match },
        patch: { status: statusFor(match), approvedBy: null, approvedAt: null },
        after: async (billId) => settleBill(context.gateway, billId, await priceTolerance(context)),
      };
    },
  },
  {
    name: 'correct-bill',
    label: 'Correct a typing mistake',
    objectName: 'vendorBill',
    kind: 'change',
    from: OPEN_BILL,
    isAvailable: (record) => record.kind === 'INVOICE' && (numberOf(record.paidAmount) ?? 0) === 0,
    fields: [{ name: 'quantityKg', label: 'Quantity (kg)', type: 'number' }, { name: 'pricePerKg', label: 'Price per kg before tax', type: 'number' }, { name: 'taxAmount', label: 'Tax', type: 'number' }, reasonField()],
    run: async ({ record, input, context }) => {
      if (record.kind !== 'INVOICE' || (numberOf(record.paidAmount) ?? 0) > 0) return invalid('Only an unpaid invoice can be corrected');
      const currency = moneyOf(record.pricePerKg)?.currency ?? 'INR';
      const quantityKg = amount(input, 'quantityKg') ?? (numberOf(record.quantityKg) as number);
      const price = amount(input, 'pricePerKg') ?? (moneyOf(record.pricePerKg)?.amount as number);
      if (quantityKg <= 0 || price <= 0) return invalid('The quantity and price must be more than zero');
      return {
        message: 'Bill corrected and matched again',
        reason: text(input, 'reason'),
        evidence: { before: { quantityKg: record.quantityKg, pricePerKg: record.pricePerKg, taxAmount: record.taxAmount } },
        patch: { quantityKg, pricePerKg: toMoney(price, currency), amount: toMoney(round(quantityKg * price), currency), ...(amount(input, 'taxAmount') === undefined ? {} : { taxAmount: toMoney(amount(input, 'taxAmount') as number, currency) }), recordedBy: context.actor.id },
        after: async (billId) => settleBill(context.gateway, billId, await priceTolerance(context)),
      };
    },
  },
  {
    name: 'approve-bill',
    label: 'Approve for payment',
    objectName: 'vendorBill',
    kind: 'change',
    from: OPEN_BILL,
    role: 'finance',
    isRisky: true,
    isAvailable: (record) => record.kind === 'INVOICE',
    help: 'Covers the matched part only. The CRM does not pay anyone.',
    fields: [noteField('Note, needed if there is a warning')],
    run: async ({ record, input, context }) => {
      if (record.kind !== 'INVOICE') return invalid('A credit note is not paid');
      const samePerson = samePersonRefusal(context, [record.recordedBy], 'entered this bill');
      if (samePerson !== undefined) return samePerson;
      const { gateway } = context;
      const vendor = await requireRecord(gateway, 'vendor', record.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;
      const order = await requireRecord(gateway, 'purchaseOrder', record.purchaseOrderId, 'Purchase order');
      if (isFailure(order)) return order;
      const payee = await payeeProblem(gateway, vendor);
      if (payee !== undefined) return invalid(payee);
      const match = matchBill(order, billInput(record), await priceTolerance(context));
      if (match.payableAmount <= 0) return invalid(`Nothing can be paid now. ${match.reasons.join('. ')}`);
      if (mapOf<Billing>(order.billings)[record.id]?.quantityKg !== match.matchedKg) return invalid('The accepted quantity changed. Match the bill again first');
      const warnings = [...match.reasons, textOf(record.statusNote), await taxRecordWarning(gateway, vendor, today(context))].filter((warning) => warning !== undefined);
      if (warnings.length > 0 && text(input, 'note') === undefined) return fail('MISSING_REQUIRED_FIELDS', `Add a note before approving. ${warnings.join('. ')}`, { warnings });
      return { message: `Approved ${match.payableAmount} for payment${match.heldAmount > 0 ? `; ${match.heldAmount} stays held` : ''}`, reason: text(input, 'note'), evidence: { match, warnings, payee: vendor.payeeReference }, patch: { status: 'APPROVED', payableAmount: match.payableAmount, heldAmount: match.heldAmount, approvedBy: context.actor.name, approvedAt: context.now.toISOString() } };
    },
  },
  {
    name: 'record-payment',
    label: 'Record the payment',
    objectName: 'vendorBill',
    kind: 'change',
    from: ['APPROVED'],
    role: 'finance',
    isAvailable: (record) => record.kind === 'INVOICE',
    help: 'After accounts have paid. This moves no money.',
    fields: [{ name: 'paidOn', label: 'Paid on', type: 'date', isRequired: true }, { name: 'paymentReference', label: 'Payment reference', type: 'text', isRequired: true }, noteField()],
    run: async ({ record, input, context }) => {
      if (record.kind !== 'INVOICE') return invalid('A credit note is not paid');
      if (required(input, 'paidOn') > today(context)) return invalid('The payment is dated in the future');
      const vendor = await requireRecord(context.gateway, 'vendor', record.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;
      const payee = await payeeProblem(context.gateway, vendor);
      if (payee !== undefined && text(input, 'note') === undefined) return invalid(`${payee}. If it was already paid, say in the note who confirmed the account`);
      const paid = numberOf(record.payableAmount) ?? 0;
      const isLate = dateOf(record.payBy) !== undefined && required(input, 'paidOn') > String(dateOf(record.payBy));
      return { message: `Payment of ${paid} recorded${isLate ? `, after the due date ${String(dateOf(record.payBy))}` : ''}`, reason: text(input, 'note'), evidence: { payeeWarning: payee ?? null, isLate }, patch: { status: 'PAID', paidOn: input.paidOn, paymentReference: input.paymentReference, paidAmount: round((numberOf(record.paidAmount) ?? 0) + paid), payableAmount: 0 } };
    },
  },
  {
    name: 'dispute-bill',
    label: 'Dispute the bill',
    objectName: 'vendorBill',
    kind: 'change',
    from: ['MATCHED', 'HELD', 'APPROVED'],
    fields: [reasonField('What is wrong')],
    run: async ({ input }) => ({ message: 'Bill disputed. It cannot be paid until it is matched again', reason: text(input, 'reason'), patch: { status: 'DISPUTED', statusNote: input.reason } }),
  },
  {
    name: 'settle-credit',
    label: 'Accept a held credit note',
    objectName: 'vendorBill',
    kind: 'change',
    from: ['HELD'],
    role: 'finance',
    isAvailable: (record) => record.kind === 'CREDIT_NOTE',
    fields: [noteField('How it is used: refund or next bill')],
    run: async ({ record, input, context }) => {
      if (record.kind !== 'CREDIT_NOTE') return invalid('This is not a credit note');
      if (text(input, 'note') === undefined) return invalid('Say how the credit is used');
      return samePersonRefusal(context, [record.recordedBy], 'entered this credit note') ?? { message: 'Credit note accepted', reason: text(input, 'note'), patch: { status: 'APPROVED', approvedBy: context.actor.name, approvedAt: context.now.toISOString(), statusNote: input.note } };
    },
  },
  {
    name: 'cancel-bill',
    label: 'Remove a bill entered by mistake',
    objectName: 'vendorBill',
    kind: 'change',
    from: ['MATCHED', 'HELD', 'DISPUTED'],
    role: 'finance',
    isRisky: true,
    fields: [reasonField()],
    run: async ({ record, input, context }) => {
      if ((numberOf(record.paidAmount) ?? 0) > 0) return invalid('Part of this bill is already paid');
      return { message: 'Bill removed from matching. It stays on record', reason: text(input, 'reason'), patch: { status: 'CANCELLED', statusNote: input.reason, createKey: `${String(record.createKey)}:cancelled:${record.id}` }, after: async (billId) => settleBill(context.gateway, billId, 0) };
    },
  },
];

const applyCredit = async (context: ActionContext, invoiceId: string, creditId: string, total: number) => {
  await updateSharedRecord(context.gateway, 'vendorBill', invoiceId, (invoice) => {
    const credits = mapOf<number>(invoice.credits);
    // An approved amount is no longer right once a credit arrives, so finance looks at it again.
    return credits[creditId] === total ? undefined : { credits: { ...credits, [creditId]: total }, ...(invoice.status === 'APPROVED' ? { status: 'MATCHED', approvedBy: null, approvedAt: null } : {}) };
  });
  await settleBill(context.gateway, invoiceId, await priceTolerance(context));
};
