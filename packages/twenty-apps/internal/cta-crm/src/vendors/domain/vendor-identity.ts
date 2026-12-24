import type { CrmRecord } from 'src/domain/crm-gateway.type';
import { companyMatchKey } from 'src/import/parse-cell-values';

import { fingerprint } from './fingerprint';
import { textOf } from './record-values';

const CHECK_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_PATTERN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_PATTERN = /^[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]$/;
const FSSAI_PATTERN = /^[12]\d{13}$/;
const UDYAM_PATTERN = /^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/;

export const normaliseIdentifier = (value: unknown) => textOf(value)?.toUpperCase().replace(/\s+/g, '');

// The 15th character is a mod-36 check digit over the first 14, weighted 1,2,1,2…
export const gstinCheckDigit = (firstFourteen: string) => {
  const total = [...firstFourteen].reduce((sum, character, index) => {
    const product = CHECK_ALPHABET.indexOf(character) * (index % 2 === 0 ? 1 : 2);
    return sum + Math.floor(product / 36) + (product % 36);
  }, 0);
  return CHECK_ALPHABET[(36 - (total % 36)) % 36] as string;
};

export const gstinProblem = (value: string): string | undefined => {
  if (!GSTIN_PATTERN.test(value)) return 'The GSTIN is not in the right form';
  return gstinCheckDigit(value.slice(0, 14)) === value[14] ? undefined : 'The GSTIN has a typing mistake: its last character does not fit';
};

export const identityProblems = (vendor: Record<string, unknown>): string[] => {
  const gstin = normaliseIdentifier(vendor.gstin);
  const pan = normaliseIdentifier(vendor.panNumber);
  const fssai = normaliseIdentifier(vendor.fssaiNumber);
  const udyam = normaliseIdentifier(vendor.udyamNumber);
  const problems: string[] = [];
  const gstinIssue = gstin === undefined ? undefined : gstinProblem(gstin);
  if (gstinIssue !== undefined) problems.push(gstinIssue);
  if (pan !== undefined && !PAN_PATTERN.test(pan)) problems.push('The PAN is not in the right form');
  if (gstin !== undefined && pan !== undefined && gstinIssue === undefined && gstin.slice(2, 12) !== pan) problems.push('The PAN does not match the one inside the GSTIN');
  if (fssai !== undefined && !FSSAI_PATTERN.test(fssai)) problems.push('An FSSAI number has 14 digits and starts with 1 or 2');
  if (udyam !== undefined && !UDYAM_PATTERN.test(udyam)) problems.push('A Udyam number looks like UDYAM-KR-03-0000000');
  return problems;
};

export const IDENTITY_FIELDS = ['legalName', 'countryCode', 'gstin', 'panNumber', 'udyamNumber', 'enterpriseClass', 'enterpriseActivity', 'fssaiNumber'] as const;

// The check covers exactly these details; editing one afterwards undoes it.
export const identityHash = (vendor: Record<string, unknown>) => fingerprint(Object.fromEntries(IDENTITY_FIELDS.map((name) => [name, textOf(vendor[name]) ?? null])));

export const isIdentityVerified = (vendor: CrmRecord) => vendor.identityStatus === 'VERIFIED' && vendor.identityHash === identityHash(vendor);

export type DuplicateMatch = { recordId: string; name: string; strength: 'SAME_NUMBER' | 'POSSIBLE'; why: string };

const IDENTIFIER_LABELS = [
  ['gstin', 'GSTIN'],
  ['panNumber', 'PAN'],
  ['udyamNumber', 'Udyam number'],
  ['fssaiNumber', 'FSSAI number'],
] as const;

// Suggests, never merges. A number counts as the same only inside the same registry.
export const findDuplicateVendors = (candidate: Record<string, unknown>, others: readonly CrmRecord[]): DuplicateMatch[] => {
  const candidateNames = [candidate.name, candidate.legalName, ...String(candidate.otherNames ?? '').split(',')].flatMap((name) => (textOf(name) === undefined ? [] : [companyMatchKey(String(name))])).filter((key) => key !== '');

  return others
    .filter((other) => other.id !== candidate.id)
    .flatMap((other): DuplicateMatch[] => {
      const shared = IDENTIFIER_LABELS.find(([name]) => normaliseIdentifier(candidate[name]) !== undefined && normaliseIdentifier(candidate[name]) === normaliseIdentifier(other[name]));
      const base = { recordId: other.id, name: textOf(other.name) ?? other.id };
      if (shared !== undefined) return [{ ...base, strength: 'SAME_NUMBER', why: `Same ${shared[1]}` }];
      const otherNames = [other.name, other.legalName].flatMap((name) => (textOf(name) === undefined ? [] : [companyMatchKey(String(name))]));
      return otherNames.some((name) => candidateNames.includes(name)) ? [{ ...base, strength: 'POSSIBLE', why: 'Almost the same name' }] : [];
    })
    .sort((left, right) => (left.strength === right.strength ? left.name.localeCompare(right.name) : left.strength === 'SAME_NUMBER' ? -1 : 1));
};
