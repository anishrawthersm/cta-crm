import type { CrmRecord } from 'src/domain/crm-gateway.type';

import { textOf } from './record-values';

// A full account number must never be stored here: anyone who can read the CRM could use it.
export const maskedReferenceProblem = (reference: string) => (/\d{5,}/.test(reference.replace(/[\s.\-/]/g, '')) ? 'Write only the bank name and the last four digits. The full account number stays with accounts' : undefined);

const contactParts = (value: string): { emails: string[]; phones: string[] } => ({
  emails: [...(value.toLowerCase().match(/[\w.+-]+@[\w.-]+\w/g) ?? [])],
  phones: (value.replace(/(?<=\d)[\s()\-.]+(?=\d)/g, '').match(/\d{8,}/g) ?? []).map((digits) => digits.slice(-10)),
});

export const isSameContact = (left: string, right: string) => {
  const a = contactParts(left);
  const b = contactParts(right);
  const isShared = a.emails.some((email) => b.emails.includes(email)) || a.phones.some((phone) => b.phones.includes(phone));
  return isShared || left.trim().toLowerCase() === right.trim().toLowerCase();
};

export const OPEN_PAYEE_STATUSES = ['REQUESTED', 'VERIFIED', 'FIRST_APPROVED'];

// The vendor's own field can be edited by hand, so the applied change request is what counts.
export const payeeRefusal = (vendor: CrmRecord, changes: readonly CrmRecord[]): string | undefined => {
  if (changes.some((change) => OPEN_PAYEE_STATUSES.includes(String(change.status))) || vendor.payeeStatus === 'ON_HOLD') return 'A change of bank details is being checked. Nothing can be paid until it is settled';
  const latest = changes.filter((change) => change.status === 'APPLIED').sort((left, right) => String(right.number ?? '').localeCompare(String(left.number ?? '')))[0];
  if (vendor.payeeStatus !== 'VERIFIED' || latest === undefined) return "The vendor's bank details have not been checked yet";
  return textOf(latest.newReference) === textOf(vendor.payeeReference) ? undefined : 'The bank reference on the vendor differs from the one two people approved';
};
