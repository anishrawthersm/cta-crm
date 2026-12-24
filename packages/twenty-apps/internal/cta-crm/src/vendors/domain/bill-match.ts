import type { CrmRecord } from 'src/domain/crm-gateway.type';

import type { OrderReceipt } from './lot-quality';
import { addDays, dateOf, mapOf, moneyOf, numberOf, round, textOf } from './record-values';

export const MSME_LONGEST_DAYS = 45;
export const MSME_DAYS_WITHOUT_AGREEMENT = 15;

// "INV/0012-A" and "inv 12 a" are the same bill typed by two people.
export const normalizeInvoiceNumber = (value: string) =>
  (value.toUpperCase().match(/[A-Z]+|\d+/g) ?? []).map((part) => (/^\d+$/.test(part) ? part.replace(/^0+(?=\d)/, '') : part)).join('-');

export const financialYear = (date: string) => {
  const year = Number(date.slice(0, 4));
  const start = Number(date.slice(5, 7)) >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
};

export type Billing = { quantityKg: number };
export type BillInput = { id: string; quantityKg: number; price: { amount: number; currency: string }; taxAmount: number; paidAmount: number; credits: number };
export type BillMatch = { matchedKg: number; payableAmount: number; heldAmount: number; reasons: string[] };

export const billInput = (bill: CrmRecord): BillInput => ({
  id: bill.id,
  quantityKg: numberOf(bill.quantityKg) ?? 0,
  price: moneyOf(bill.pricePerKg) ?? { amount: 0, currency: 'INR' },
  taxAmount: moneyOf(bill.taxAmount)?.amount ?? 0,
  paidAmount: numberOf(bill.paidAmount) ?? 0,
  credits: Object.values(mapOf<number>(bill.credits)).reduce((sum, value) => sum + value, 0),
});

export const billedByOthers = (order: CrmRecord, billId: string) => Object.entries(mapOf<Billing>(order.billings)).reduce((sum, [id, billing]) => (id === billId ? sum : sum + billing.quantityKg), 0);

export const matchBill = (order: CrmRecord, bill: BillInput, priceTolerancePercent: number): BillMatch => {
  const ordered = moneyOf(order.pricePerKg);
  const total = round(bill.quantityKg * bill.price.amount + bill.taxAmount);
  const settle = (matchedKg: number, entitled: number, reasons: string[]): BillMatch => {
    const owed = round(total - bill.credits - bill.paidAmount);
    const payableAmount = round(Math.max(0, Math.min(entitled - bill.paidAmount, owed)));
    return { matchedKg, payableAmount, heldAmount: round(Math.max(0, owed - payableAmount)), reasons };
  };
  if (ordered === undefined || ordered.currency !== bill.price.currency) return settle(0, 0, [`The order is in ${ordered?.currency ?? 'no currency'} and the bill in ${bill.price.currency}`]);

  const accepted = numberOf(order.acceptedKg) ?? 0;
  const left = round(Math.max(0, accepted - billedByOthers(order, bill.id)), 3);
  const matchedKg = Math.min(bill.quantityKg, left);
  const reasons: string[] = [];
  if (matchedKg < bill.quantityKg) reasons.push(`${round(bill.quantityKg - matchedKg, 3)} kg is above the ${left} kg accepted and not yet billed`);
  const isPriceHigh = bill.price.amount > ordered.amount * (1 + priceTolerancePercent / 100);
  if (isPriceHigh) reasons.push(`The bill has ${bill.price.amount} per kg, the order ${ordered.amount}`);

  const goods = matchedKg * (isPriceHigh ? ordered.amount : bill.price.amount);
  const full = bill.quantityKg * bill.price.amount;
  return settle(matchedKg, full === 0 ? 0 : round(goods + (bill.taxAmount * goods) / full), reasons);
};

// Goods are paid for in the order they arrived, so a bill is dated from the first delivery it covers.
export const deliveryDateFor = (order: CrmRecord, billedBefore: number): string | undefined => {
  const receipts = Object.values(mapOf<OrderReceipt>(order.receipts)).filter((receipt) => receipt.acceptedKg > 0 && receipt.receivedOn !== null).sort((left, right) => String(left.receivedOn).localeCompare(String(right.receivedOn)));
  let counted = 0;
  for (const receipt of receipts) {
    counted += receipt.acceptedKg;
    if (counted > billedBefore) return receipt.receivedOn as string;
  }
  return undefined;
};

// Micro and small makers and service firms are due within the agreed days, 45 at most, or 15 with
// no agreement, counted from delivery. Traders on the Udyam register are not covered.
export const payByDate = (vendor: CrmRecord, agreedDays: number | undefined, billDate: string, deliveredOn: string | undefined): { payBy: string | null; rule: string } => {
  const isCovered = (vendor.enterpriseClass === 'MICRO' || vendor.enterpriseClass === 'SMALL') && vendor.enterpriseActivity !== 'TRADING';
  if (isCovered) {
    const days = agreedDays === undefined ? MSME_DAYS_WITHOUT_AGREEMENT : Math.min(agreedDays, MSME_LONGEST_DAYS);
    return { payBy: addDays(deliveredOn ?? billDate, days), rule: `Micro or small vendor: ${days} days from delivery${agreedDays !== undefined && agreedDays > MSME_LONGEST_DAYS ? `, not the agreed ${agreedDays}` : ''}` };
  }
  const unknown = textOf(vendor.enterpriseClass) === undefined ? '. Check whether they are on the Udyam register: it could be sooner' : '';
  return agreedDays === undefined ? { payBy: null, rule: `No payment days were agreed${unknown}` } : { payBy: addDays(billDate, agreedDays), rule: `Agreed ${agreedDays} days from the bill date${unknown}` };
};

export const billKey = (vendorId: string, buyingEntity: string, invoiceNumber: string, billDate: string, kind: string) => `bill:${vendorId}:${buyingEntity.toUpperCase()}:${financialYear(billDate)}:${kind}:${normalizeInvoiceNumber(invoiceNumber)}`;

export const looksLikeSameBill = (left: CrmRecord, right: { kind: string; quantityKg: number; amount: number; billDate: string }) =>
  left.kind === right.kind && left.status !== 'CANCELLED' && moneyOf(left.amount)?.amount === right.amount && numberOf(left.quantityKg) === right.quantityKg && Math.abs(Date.parse(dateOf(left.billDate) ?? '') - Date.parse(right.billDate)) <= 30 * 86_400_000;
