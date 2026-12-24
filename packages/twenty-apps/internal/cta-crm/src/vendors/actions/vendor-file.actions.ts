import { labelOf, listOf, sameText, textOf, toMoney } from 'src/vendors/domain/record-values';
import { evidenceHash, evidenceFileId } from 'src/vendors/domain/vendor-evidence';
import { findDuplicateVendors, IDENTITY_FIELDS, identityHash, identityProblems, normaliseIdentifier } from 'src/vendors/domain/vendor-identity';
import { ENTERPRISE_ACTIVITIES, ENTERPRISE_CLASSES, EVIDENCE_TYPES, SUPPLY_CATEGORIES, VENDOR_TYPES } from 'src/vendors/schema/vendor-values';

import { amount, invalid, isFailure, noteField, productField, reasonField, required, requireRecord, samePersonRefusal, text, today, vendorField } from './action-helpers';
import type { ActionField, ActionInput, VendorAction } from './vendor-action.types';

type Facility = { name: string; kind: string; address: string | null; capacityKgPerMonth: number | null };
type ExternalId = { system: string; value: string };

const identityInputFields: ActionField[] = [
  { name: 'legalName', label: 'Legal name', type: 'text', prefillFrom: 'legalName' },
  { name: 'otherNames', label: 'Other names', type: 'text', prefillFrom: 'otherNames', help: 'Separate with commas' },
  { name: 'countryCode', label: 'Country', type: 'text', prefillFrom: 'countryCode', help: 'Two letters, such as IN' },
  { name: 'gstin', label: 'GSTIN', type: 'text', prefillFrom: 'gstin' },
  { name: 'panNumber', label: 'PAN', type: 'text', prefillFrom: 'panNumber' },
  { name: 'udyamNumber', label: 'Udyam number', type: 'text', prefillFrom: 'udyamNumber' },
  { name: 'enterpriseClass', label: 'Micro, small or medium', type: 'select', options: ENTERPRISE_CLASSES, prefillFrom: 'enterpriseClass' },
  { name: 'enterpriseActivity', label: 'Udyam activity', type: 'select', options: ENTERPRISE_ACTIVITIES, prefillFrom: 'enterpriseActivity' },
  { name: 'fssaiNumber', label: 'FSSAI number', type: 'text', prefillFrom: 'fssaiNumber' },
];
const vendorTypeField: ActionField = { name: 'vendorType', label: 'Type of vendor', type: 'select', options: VENDOR_TYPES, isRequired: true, prefillFrom: 'vendorType' };

const NUMBER_FIELDS = ['gstin', 'panNumber', 'udyamNumber', 'fssaiNumber', 'countryCode'];
const identityPatch = (input: ActionInput) =>
  Object.fromEntries(
    identityInputFields.flatMap(({ name }) => (input[name] === undefined ? [] : [[name, NUMBER_FIELDS.includes(name) ? normaliseIdentifier(input[name]) : input[name]]])),
  ) as Record<string, unknown>;

export const VENDOR_FILE_ACTIONS: readonly VendorAction[] = [
  {
    name: 'create-vendor',
    label: 'Add a vendor',
    objectName: 'vendor',
    kind: 'create',
    help: 'Starts the vendor file for a company in the CRM. It approves nothing.',
    fields: [{ name: 'companyId', label: 'Company', type: 'record', target: 'company', isRequired: true }, vendorTypeField, ...identityInputFields],
    run: async ({ input, context: { gateway } }) => {
      const company = await requireRecord(gateway, 'company', input.companyId, 'Company');
      if (isFailure(company)) return company;
      const data: Record<string, unknown> = { gstin: normaliseIdentifier(company.gstin), ...identityPatch(input) };
      const problems = identityProblems(data);
      if (problems.length > 0) return invalid(problems.join('. '), { problems });

      const name = textOf(company.name) ?? 'Vendor';
      const duplicates = findDuplicateVendors({ id: '', name, ...data }, await gateway.listRecords('vendor', 5000));
      const sameNumber = duplicates.find((match) => match.strength === 'SAME_NUMBER');
      if (sameNumber !== undefined) return invalid(`${sameNumber.why} as ${sameNumber.name}. Use that vendor file, or correct the number`, { duplicates });

      return {
        message: `Added ${name} as a vendor`,
        data: { possibleDuplicates: duplicates },
        create: { key: company.id, label: name, duplicateMessage: `${name} already has a vendor file`, data: { companyId: company.id, vendorType: input.vendorType, identityStatus: 'UNVERIFIED', ...data } },
        after: async () => {
          if (company.partyType !== 'SUPPLIER' && company.partyType !== 'BOTH') await gateway.updateRecord('company', company.id, { partyType: company.partyType === 'BUYER' ? 'BOTH' : 'SUPPLIER' });
        },
      };
    },
  },
  {
    name: 'edit-vendor-details',
    label: 'Edit legal details',
    objectName: 'vendor',
    kind: 'change',
    help: 'A change to checked details means they are checked again.',
    fields: [{ ...vendorTypeField, isRequired: false }, ...identityInputFields],
    run: async ({ record, input, context: { gateway } }) => {
      const changes: Record<string, unknown> = { ...identityPatch(input), ...(input.vendorType === undefined ? {} : { vendorType: input.vendorType }) };
      const next = { ...record, ...changes };
      const problems = identityProblems(next);
      if (problems.length > 0) return invalid(problems.join('. '), { problems });
      const duplicates = findDuplicateVendors(next, await gateway.listRecords('vendor', 5000));
      const sameNumber = duplicates.find((match) => match.strength === 'SAME_NUMBER');
      if (sameNumber !== undefined) return invalid(`${sameNumber.why} as ${sameNumber.name}. One of the two is wrong`, { duplicates });
      const isRecheckNeeded = record.identityStatus === 'VERIFIED' && identityHash(next) !== record.identityHash;
      return {
        message: isRecheckNeeded ? 'Details saved. They need a fresh check before the next order' : 'Details saved',
        patch: { ...changes, ...(isRecheckNeeded ? { identityStatus: 'UNVERIFIED' } : {}) },
        data: { possibleDuplicates: duplicates },
      };
    },
  },
  {
    name: 'check-identity',
    label: 'Record the identity check',
    objectName: 'vendor',
    kind: 'change',
    help: 'Look the numbers up on the GST, Udyam or FSSAI site first, then record what you saw.',
    fields: [
      { name: 'outcome', label: 'Outcome', type: 'select', isRequired: true, options: [['VERIFIED', 'Matches the register', 'green'], ['MISMATCH', 'Does not match', 'red']] },
      { name: 'source', label: 'Checked against', type: 'text', isRequired: true, help: 'For example: GST portal, 24 December' },
      noteField('What you saw'),
    ],
    run: async ({ record, input, context }) => {
      if (!context.actor.isPerson) return invalid('A person has to check the register');
      const problems = identityProblems(record);
      if (input.outcome === 'VERIFIED') {
        if (textOf(record.legalName) === undefined || textOf(record.countryCode) === undefined) problems.push('Add the legal name and country first');
        if (record.countryCode === 'IN' && textOf(record.gstin) === undefined && textOf(record.panNumber) === undefined) problems.push('An Indian vendor needs a GSTIN or a PAN');
        if (problems.length > 0) return invalid(problems.join('. '), { problems });
      }
      return {
        message: input.outcome === 'VERIFIED' ? `Identity checked against ${required(input, 'source')}` : `Identity does not match ${required(input, 'source')}`,
        reason: text(input, 'note'),
        evidence: { source: input.source, checked: Object.fromEntries(IDENTITY_FIELDS.map((name) => [name, record[name] ?? null])) },
        patch: { identityStatus: input.outcome, identitySource: input.source, identityCheckedBy: context.actor.name, identityCheckedAt: context.now.toISOString(), identityHash: identityHash(record) },
      };
    },
  },
  {
    name: 'hold-vendor',
    label: 'Put on hold',
    objectName: 'vendor',
    kind: 'change',
    isRisky: true,
    isAvailable: (record) => record.onHold !== true,
    help: 'Stops every new order, for all products, at once.',
    fields: [reasonField()],
    run: async ({ record, input }) => (record.onHold === true ? invalid('This vendor is already on hold') : { message: 'Vendor put on hold', reason: text(input, 'reason'), patch: { onHold: true, holdReason: input.reason } }),
  },
  {
    name: 'release-vendor',
    label: 'Take off hold',
    objectName: 'vendor',
    kind: 'change',
    role: 'approver',
    isAvailable: (record) => record.onHold === true,
    fields: [reasonField('Why it is safe to buy again')],
    run: async ({ record, input }) => (record.onHold === true ? { message: 'Vendor taken off hold', reason: text(input, 'reason'), patch: { onHold: false, holdReason: null } } : invalid('This vendor is not on hold')),
  },
  {
    name: 'mark-preferred',
    label: 'Change preferred mark',
    objectName: 'vendor',
    kind: 'change',
    role: 'approver',
    fields: [{ name: 'isPreferred', label: 'Preferred', type: 'boolean' }, reasonField()],
    run: async ({ input }) => ({ message: input.isPreferred === true ? 'Marked as preferred' : 'Preferred mark removed', reason: text(input, 'reason'), patch: { isPreferred: input.isPreferred === true } }),
  },
  {
    name: 'add-facility',
    label: 'Add a factory or store',
    objectName: 'vendor',
    kind: 'change',
    fields: [
      { name: 'name', label: 'Site name', type: 'text', isRequired: true },
      { name: 'kind', label: 'Kind', type: 'select', isRequired: true, options: [['FACTORY', 'Factory', 'blue'], ['FARM', 'Farm or estate', 'green'], ['STORE', 'Store', 'gray'], ['OFFICE', 'Office', 'gray']] },
      { name: 'address', label: 'Address', type: 'longText' },
      { name: 'capacityKgPerMonth', label: 'Capacity (kg a month)', type: 'number' },
    ],
    run: async ({ record, input }) => {
      const facilities = listOf<Facility>(record.facilities);
      const facility: Facility = { name: required(input, 'name'), kind: required(input, 'kind'), address: text(input, 'address') ?? null, capacityKgPerMonth: amount(input, 'capacityKgPerMonth') ?? null };
      const others = facilities.filter((candidate) => !sameText(candidate.name, facility.name));
      return { message: `${others.length < facilities.length ? 'Updated' : 'Added'} site ${facility.name}`, patch: { facilities: [...others, facility] } };
    },
  },
  {
    name: 'link-external-number',
    label: 'Add a number from another system',
    objectName: 'vendor',
    kind: 'change',
    help: 'For example the vendor code in Tally.',
    fields: [{ name: 'system', label: 'System', type: 'text', isRequired: true }, { name: 'value', label: 'Number or code', type: 'text', isRequired: true }],
    run: async ({ record, input, context: { gateway } }) => {
      const externalId: ExternalId = { system: required(input, 'system'), value: required(input, 'value') };
      const isSame = (candidate: ExternalId) => sameText(candidate.system, externalId.system) && sameText(candidate.value, externalId.value);
      const holder = (await gateway.listRecords('vendor', 5000)).find((other) => other.id !== record.id && listOf<ExternalId>(other.externalIds).some(isSame));
      if (holder !== undefined) return invalid(`${externalId.system} ${externalId.value} already belongs to ${String(holder.name)}. Settle which vendor it is first`, { recordId: holder.id });
      const others = listOf<ExternalId>(record.externalIds).filter((candidate) => !isSame(candidate));
      return { message: `Linked ${externalId.system} ${externalId.value}`, patch: { externalIds: [...others, externalId] } };
    },
  },
  {
    name: 'set-legal-hold',
    label: 'Change legal hold on records',
    objectName: 'vendor',
    kind: 'change',
    role: 'approver',
    help: 'While it is on, nothing about this vendor may be deleted.',
    fields: [{ name: 'isOn', label: 'Legal hold on', type: 'boolean' }, reasonField()],
    run: async ({ input }) => ({ message: input.isOn === true ? 'Legal hold placed' : 'Legal hold lifted', reason: text(input, 'reason'), patch: { isLegalHold: input.isOn === true } }),
  },
];

export const VENDOR_EVIDENCE_ACTIONS: readonly VendorAction[] = [
  {
    name: 'add-evidence',
    label: 'Add a vendor document',
    objectName: 'vendorEvidence',
    kind: 'create',
    help: 'Attach the file on the document page after you save.',
    fields: [
      vendorField,
      { name: 'evidenceType', label: 'Type', type: 'select', options: EVIDENCE_TYPES, isRequired: true },
      { name: 'issuer', label: 'Issued by', type: 'text' },
      { name: 'referenceNumber', label: 'Number', type: 'text' },
      { name: 'issuedOn', label: 'Issued on', type: 'date' },
      { name: 'validUntil', label: 'Valid until', type: 'date' },
      { name: 'coversSite', label: 'Vendor site it covers', type: 'text', help: 'Leave empty if it covers every site' },
      { name: 'coversCategory', label: 'Category it covers', type: 'select', options: SUPPLY_CATEGORIES, help: 'Leave empty if it covers every category' },
      { ...productField, isRequired: false, label: 'Product it covers' },
      { name: 'coverAmountInr', label: 'Insurance cover (INR)', type: 'number' },
    ],
    run: async ({ input, context }) => {
      const vendor = await requireRecord(context.gateway, 'vendor', input.vendorId, 'Vendor');
      if (isFailure(vendor)) return vendor;
      const issuedOn = text(input, 'issuedOn');
      const validUntil = text(input, 'validUntil');
      if (issuedOn !== undefined && validUntil !== undefined && validUntil < issuedOn) return invalid('The document ends before it starts');
      const label = `${labelOf(EVIDENCE_TYPES, input.evidenceType)} · ${String(vendor.name)}`;
      const cover = amount(input, 'coverAmountInr');
      return {
        message: `Added ${label}`,
        create: {
          label,
          data: {
            vendorId: vendor.id,
            ...(input.productId === undefined ? {} : { productId: input.productId }),
            ...Object.fromEntries(['evidenceType', 'issuer', 'referenceNumber', 'issuedOn', 'validUntil', 'coversSite', 'coversCategory'].flatMap((name) => (input[name] === undefined ? [] : [[name, input[name]]]))),
            ...(cover === undefined ? {} : { coverAmount: toMoney(cover, 'INR') }),
            status: 'SUBMITTED',
            submittedBy: context.actor.id,
          },
        },
      };
    },
  },
  {
    name: 'verify-evidence',
    label: 'Confirm the document',
    objectName: 'vendorEvidence',
    kind: 'change',
    from: ['SUBMITTED', 'REJECTED'],
    role: 'quality',
    help: "Check it with the issuer, not only on the vendor's copy.",
    fields: [{ name: 'checkedWith', label: 'Checked with', type: 'text', isRequired: true, help: "For example the certifier's website" }],
    run: async ({ record, input, context }) => {
      const samePerson = samePersonRefusal(context, [record.submittedBy], 'added this document');
      if (samePerson !== undefined) return samePerson;
      const problems = [
        ...(textOf(record.issuer) === undefined ? ['Add who issued it'] : []),
        ...(evidenceFileId(record) === undefined && textOf(record.referenceNumber) === undefined ? ['Attach the file or give its number'] : []),
        ...(textOf(record.validUntil) !== undefined && String(record.validUntil).slice(0, 10) < today(context) ? ['It has already expired'] : []),
      ];
      if (problems.length > 0) return invalid(problems.join('. '), { problems });
      return {
        message: `Document confirmed with ${required(input, 'checkedWith')}`,
        evidence: { checkedWith: input.checkedWith, details: evidenceHash(record) },
        patch: { status: 'VERIFIED', checkedWith: input.checkedWith, verifiedBy: context.actor.name, verifiedAt: context.now.toISOString(), verifiedHash: evidenceHash(record), statusNote: null },
      };
    },
  },
  {
    name: 'reject-evidence',
    label: 'Reject the document',
    objectName: 'vendorEvidence',
    kind: 'change',
    from: ['SUBMITTED'],
    role: 'quality',
    fields: [reasonField('What is wrong with it')],
    run: async ({ input }) => ({ message: 'Document rejected', reason: text(input, 'reason'), patch: { status: 'REJECTED', statusNote: input.reason } }),
  },
  {
    name: 'withdraw-evidence',
    label: 'Withdraw the document',
    objectName: 'vendorEvidence',
    kind: 'change',
    from: ['VERIFIED', 'SUBMITTED'],
    isRisky: true,
    help: 'Every approval that depends on it stops counting at once.',
    fields: [reasonField()],
    run: async ({ input }) => ({ message: 'Document withdrawn', reason: text(input, 'reason'), patch: { status: 'REVOKED', statusNote: input.reason } }),
  },
];
