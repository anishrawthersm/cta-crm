import { parse } from 'csv-parse/sync';

import type { CrmRecord } from 'src/domain/crm-gateway.type';
import { findExcludedPartyMatch } from 'src/domain/excluded-parties';
import { companyMatchKey } from 'src/import/parse-cell-values';
import { executeVendorAction } from 'src/vendors/actions';
import type { ActionContext } from 'src/vendors/actions/vendor-action.types';
import { listOf, sameText, textOf } from 'src/vendors/domain/record-values';
import { findDuplicateVendors, identityProblems, normaliseIdentifier } from 'src/vendors/domain/vendor-identity';
import { ENTERPRISE_ACTIVITIES, ENTERPRISE_CLASSES, VENDOR_TYPES } from 'src/vendors/schema/vendor-values';

const MOST_RECORDS = 20_000;

type Column = 'company' | 'code' | 'vendorType' | 'legalName' | 'otherNames' | 'countryCode' | 'gstin' | 'panNumber' | 'udyamNumber' | 'enterpriseClass' | 'enterpriseActivity' | 'fssaiNumber';

const HEADERS: Record<Column, readonly string[]> = {
  company: ['vendor', 'vendor name', 'supplier', 'supplier name', 'company', 'company name', 'party', 'party name', 'name'],
  code: ['code', 'vendor code', 'supplier code', 'ledger', 'ledger code', 'party code'],
  vendorType: ['type', 'type of vendor', 'vendor type', 'supplier type'],
  legalName: ['legal name', 'registered name', 'trade name as per gst'],
  otherNames: ['other names', 'also known as', 'alias'],
  countryCode: ['country', 'country code'],
  gstin: ['gst', 'gstin', 'gst no', 'gst no.', 'gst number'],
  panNumber: ['pan', 'pan no', 'pan number'],
  udyamNumber: ['udyam', 'udyam no', 'udyam number', 'msme number', 'msme no'],
  enterpriseClass: ['size', 'msme class', 'micro small or medium', 'enterprise class'],
  enterpriseActivity: ['udyam activity', 'activity'],
  fssaiNumber: ['fssai', 'fssai no', 'fssai number'],
};
const IDENTIFIERS: readonly Column[] = ['countryCode', 'gstin', 'panNumber', 'udyamNumber', 'fssaiNumber'];
const CHOICES: Partial<Record<Column, readonly (readonly [string, string, string])[]>> = { vendorType: VENDOR_TYPES, enterpriseClass: ENTERPRISE_CLASSES, enterpriseActivity: ENTERPRISE_ACTIVITIES };
const COUNTRY_NAMES: Record<string, string> = { INDIA: 'IN', 'SRI LANKA': 'LK', NEPAL: 'NP', CHINA: 'CN', INDONESIA: 'ID', VIETNAM: 'VN' };

export type ImportOutcome = 'NEW' | 'CHANGED' | 'SAME' | 'SET_ASIDE';
export type ImportedRow = { row: number; vendor: string; outcome: ImportOutcome; detail: string };
export type VendorImportResult = { isTrial: boolean; rows: ImportedRow[]; counts: Record<ImportOutcome, number>; ignoredHeaders: string[]; isComplete: boolean };

type ParsedRow = { row: number; company: string; code?: string; input: Record<string, string> };
type RowPlan = ParsedRow & { vendor?: CrmRecord; companyRecord?: CrmRecord; needsLink: boolean };

const setAside = (row: number, vendor: string, detail: string): ImportedRow => ({ row, vendor, outcome: 'SET_ASIDE', detail });

const readRow = (cells: Record<string, string>, columns: Partial<Record<Column, string>>, row: number): ParsedRow | ImportedRow => {
  if (findExcludedPartyMatch(Object.values(cells)) !== undefined) return setAside(row, 'Not shown', 'This row names a party that is handled personally. Nothing was read from it');
  const value = (column: Column) => (columns[column] === undefined ? undefined : textOf(cells[columns[column]]));
  const company = value('company');
  if (company === undefined) return setAside(row, '–', 'The vendor name is empty');

  const input: Record<string, string> = {};
  for (const column of Object.keys(HEADERS) as Column[]) {
    const raw = value(column);
    if (raw === undefined || column === 'company' || column === 'code') continue;
    const choices = CHOICES[column];
    if (choices !== undefined) {
      const chosen = choices.find(([option, label]) => sameText(option, raw) || sameText(label, raw));
      if (chosen === undefined) return setAside(row, company, `"${raw}" is not a known ${HEADERS[column][0]}. Use one of: ${choices.map(([, label]) => label).join(', ')}`);
      input[column] = chosen[0];
    } else if (column === 'countryCode') {
      const country = COUNTRY_NAMES[raw.toUpperCase()] ?? raw.toUpperCase();
      if (!/^[A-Z]{2}$/.test(country)) return setAside(row, company, `Write the country "${raw}" as two letters, such as IN`);
      input[column] = country;
    } else input[column] = IDENTIFIERS.includes(column) ? (normaliseIdentifier(raw) as string) : raw;
  }
  const problems = identityProblems(input);
  const code = value('code');
  return problems.length > 0 ? setAside(row, company, problems.join('. ')) : { row, company, input, ...(code === undefined ? {} : { code }) };
};

const hasCode = (vendor: CrmRecord, system: string, code: string) => listOf<{ system: string; value: string }>(vendor.externalIds).some((entry) => sameText(entry.system, system) && sameText(entry.value, code));

const planRow = (parsed: ParsedRow, vendors: readonly CrmRecord[], companies: readonly CrmRecord[], system: string): RowPlan | ImportedRow => {
  const { row, company, code, input } = parsed;
  const named = companies.filter((record) => companyMatchKey(String(record.name ?? '')) === companyMatchKey(company));
  const byCode = code === undefined ? undefined : vendors.find((vendor) => hasCode(vendor, system, code));
  const byNumber = findDuplicateVendors({ id: '', ...input }, vendors).find((match) => match.strength === 'SAME_NUMBER');
  const byName = vendors.filter((vendor) => named.some((record) => record.id === vendor.companyId));
  if (byCode === undefined && byNumber === undefined && (named.length > 1 || byName.length > 1)) return setAside(row, company, `${named.length} companies in the CRM have this name. Merge them or add the code first`);

  const found = [byCode?.id, byNumber?.recordId, byName.length === 1 ? byName[0]?.id : undefined].filter((id): id is string => id !== undefined);
  if (new Set(found).size > 1) return setAside(row, company, 'The code, the tax number and the name point to different vendors in the CRM');
  const vendor = vendors.find((candidate) => candidate.id === found[0]);
  if (vendor === undefined && input.vendorType === undefined) return setAside(row, company, 'The type of vendor is missing, so it cannot be added');
  if (vendor !== undefined) {
    const problems = identityProblems({ ...vendor, ...input });
    if (problems.length > 0) return setAside(row, company, `Does not fit what the CRM already has. ${problems.join('. ')}`);
  }
  return { ...parsed, ...(vendor === undefined ? {} : { vendor }), ...(named.length === 1 ? { companyRecord: named[0] as CrmRecord } : {}), needsLink: code !== undefined && (vendor === undefined || !hasCode(vendor, system, code)) };
};

const isPlanned = (value: ParsedRow | RowPlan | ImportedRow): value is RowPlan => 'input' in value;
const changedDetails = (plan: RowPlan) => Object.fromEntries(Object.entries(plan.input).filter(([name, value]) => (textOf(plan.vendor?.[name]) ?? '') !== value));

const applyRow = async (plan: RowPlan, system: string, context: ActionContext): Promise<ImportedRow> => {
  const { row, company, code, input, vendor } = plan;
  let vendorId = vendor?.id;
  if (vendorId === undefined) {
    const companyId = plan.companyRecord?.id ?? (await context.gateway.createRecord('company', { name: company, partyType: 'SUPPLIER', partySource: 'IMPORT' })).id;
    const added = await executeVendorAction({ action: 'create-vendor', input: { ...input, companyId } }, context);
    if (!added.ok) return setAside(row, company, added.message);
    vendorId = added.recordId;
  } else {
    const changes = changedDetails(plan);
    if (Object.keys(changes).length > 0) {
      const saved = await executeVendorAction({ action: 'edit-vendor-details', recordId: vendorId, input: changes }, context);
      if (!saved.ok) return setAside(row, company, saved.message);
    }
  }
  if (plan.needsLink) {
    const linked = await executeVendorAction({ action: 'link-external-number', recordId: vendorId, input: { system, value: code } }, context);
    if (!linked.ok) return setAside(row, company, linked.message);
  }
  return describe(plan);
};

const describe = (plan: RowPlan): ImportedRow => {
  const { row, company, vendor } = plan;
  if (vendor === undefined) return { row, vendor: company, outcome: 'NEW', detail: plan.companyRecord === undefined ? 'New company and vendor file' : 'Vendor file for a company already in the CRM' };
  const changes = [...Object.keys(changedDetails(plan)), ...(plan.needsLink ? ['code'] : [])];
  if (changes.length === 0) return { row, vendor: company, outcome: 'SAME', detail: 'Nothing new' };
  return { row, vendor: company, outcome: 'CHANGED', detail: `Changes ${changes.join(', ')}${vendor.identityStatus === 'VERIFIED' && Object.keys(changedDetails(plan)).length > 0 ? '. The identity needs a fresh check' : ''}` };
};

// Every row ends as new, changed, the same or set aside with a reason, so the counts always add up
// to the sheet. An empty cell never clears anything, and an import approves no vendor.
export const importVendors = async (input: { csv: string; system: string; isTrial: boolean }, context: ActionContext): Promise<VendorImportResult> => {
  const { csv, system, isTrial } = input;
  const sheet = parse(csv, { columns: true, bom: true, skip_empty_lines: true, relax_column_count: true }) as Record<string, string>[];
  const headers = Object.keys(sheet[0] ?? {});
  const columns = Object.fromEntries((Object.entries(HEADERS) as [Column, readonly string[]][]).flatMap(([column, names]) => {
    const header = headers.find((candidate) => names.includes(candidate.toLowerCase().replace(/\s+/g, ' ').trim()));
    return header === undefined ? [] : [[column, header]];
  })) as Partial<Record<Column, string>>;
  if (columns.company === undefined) throw new Error(`The sheet needs a column with the vendor name (${HEADERS.company.slice(0, 4).join(', ')})`);

  const [vendors, companies] = await Promise.all([context.gateway.listRecords('vendor', MOST_RECORDS), context.gateway.listRecords('company', MOST_RECORDS)]);
  const seen = new Map<string, number>();
  const rows: ImportedRow[] = [];

  for (const [index, cells] of sheet.entries()) {
    // The header is line 1 of the sheet.
    const parsed = readRow(cells, columns, index + 2);
    if (!('input' in parsed)) {
      rows.push(parsed);
      continue;
    }
    const keys = [`name:${companyMatchKey(parsed.company)}`, ...(parsed.code === undefined ? [] : [`code:${parsed.code.toLowerCase()}`]), ...(['gstin', 'panNumber', 'udyamNumber', 'fssaiNumber'] as const).flatMap((name) => (parsed.input[name] === undefined ? [] : [`${name}:${parsed.input[name]}`]))];
    const earlier = keys.map((key) => seen.get(key)).find((line) => line !== undefined);
    if (earlier !== undefined) {
      rows.push(setAside(parsed.row, parsed.company, `Repeats line ${earlier} of the sheet`));
      continue;
    }
    for (const key of keys) seen.set(key, parsed.row);
    const plan = planRow(parsed, vendors, companies, system);
    rows.push(!isPlanned(plan) ? plan : isTrial ? describe(plan) : await applyRow(plan, system, context));
  }

  const counts = { NEW: 0, CHANGED: 0, SAME: 0, SET_ASIDE: 0 };
  for (const row of rows) counts[row.outcome] += 1;
  return { isTrial, rows, counts, ignoredHeaders: headers.filter((header) => !Object.values(columns).includes(header)), isComplete: rows.length === sheet.length };
};
