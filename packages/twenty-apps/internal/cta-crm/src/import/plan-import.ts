import { parse } from 'csv-parse/sync';

import { findExcludedPartyMatch } from 'src/domain/excluded-parties';
import { normaliseQuantityToKg, parseQuantityUnit } from 'src/domain/quantity';

import { IMPORT_PRESETS, type ImportColumn, type ImportPresetName } from './import-presets';
import {
  companyMatchKey,
  isPlausibleEmail,
  isValidGstin,
  parsePrice,
  parseSheetDate,
  productMatchKey,
  type ParsedPrice,
} from './parse-cell-values';

export type ImportIssue = {
  row: number;
  severity: 'error' | 'warning' | 'excluded';
  message: string;
};

export type PlannedCompany = { key: string; name: string; partyType: 'SUPPLIER'; gstin?: string; city?: string; rows: number[] };
export type PlannedPerson = { companyKey: string; firstName: string; lastName: string; email?: string; phone?: string; row: number };
export type PlannedProduct = { key: string; name: string; extractSpec?: string; botanical?: string; plantPart?: string; hsnCode?: string; rows: number[] };
export type PlannedSupplierQuote = {
  sourceReference: string;
  companyKey: string;
  productKey: string;
  pricePerKg: ParsedPrice;
  quantityKg?: number;
  location?: string;
  quotedOn?: string;
  row: number;
};

export type ImportPlan = {
  preset: ImportPresetName;
  sourceName: string;
  rowCount: number;
  mappedColumns: Partial<Record<ImportColumn, string>>;
  unmappedHeaders: string[];
  companies: PlannedCompany[];
  people: PlannedPerson[];
  products: PlannedProduct[];
  supplierQuotes: PlannedSupplierQuote[];
  issues: ImportIssue[];
};

const normaliseHeader = (header: string) => header.toLowerCase().replace(/\s+/g, ' ').trim();

// Blank cells mean "no value in the sheet", never "clear the CRM field" (spec §10).
const cell = (row: Record<string, string>, header: string | undefined): string | undefined => {
  if (header === undefined) {
    return undefined;
  }
  const value = row[header]?.trim();

  return value === undefined || value.length === 0 ? undefined : value;
};

const splitName = (fullName: string): { firstName: string; lastName: string } => {
  const parts = fullName.replace(/^(mr|mrs|ms|dr|shri|smt)\.?\s+/i, '').split(/\s+/);

  return { firstName: parts[0] ?? fullName, lastName: parts.slice(1).join(' ') };
};

export type PlanImportInput = {
  preset: ImportPresetName;
  csv: string;
  sourceName: string;
  defaultCurrency?: string;
};

export const planImport = ({ preset: presetName, csv, sourceName, defaultCurrency = 'INR' }: PlanImportInput): ImportPlan => {
  const preset = IMPORT_PRESETS[presetName];
  const rows = parse(csv, { columns: true, bom: true, skip_empty_lines: true, relax_column_count: true }) as Record<string, string>[];
  const headers = rows.length > 0 ? Object.keys(rows[0] as Record<string, string>) : [];
  const mappedColumns: Partial<Record<ImportColumn, string>> = {};

  for (const [column, aliases] of Object.entries(preset.columns) as [ImportColumn, readonly string[]][]) {
    const header = headers.find((candidate) => aliases.includes(normaliseHeader(candidate)));
    if (header !== undefined) {
      mappedColumns[column] = header;
    }
  }

  const plan: ImportPlan = {
    preset: presetName,
    sourceName,
    rowCount: rows.length,
    mappedColumns,
    unmappedHeaders: headers.filter((header) => !Object.values(mappedColumns).includes(header)),
    companies: [],
    people: [],
    products: [],
    supplierQuotes: [],
    issues: [],
  };
  const missingColumns = preset.requiredColumns.filter((column) => mappedColumns[column] === undefined);

  if (missingColumns.length > 0) {
    plan.issues.push({ row: 0, severity: 'error', message: `Missing required columns: ${missingColumns.join(', ')}` });
    return plan;
  }

  const companies = new Map<string, PlannedCompany>();
  const products = new Map<string, PlannedProduct>();
  const quoteReferences = new Set<string>();
  const emails = new Set<string>();

  rows.forEach((row, index) => {
    // Header is line 1 of the sheet.
    const rowNumber = index + 2;
    const value = (column: ImportColumn) => cell(row, mappedColumns[column]);

    if (findExcludedPartyMatch(Object.values(row)) !== undefined) {
      plan.issues.push({ row: rowNumber, severity: 'excluded', message: 'Row names an excluded party; skipped and not stored' });
      return;
    }

    const companyName = value('company');

    if (companyName === undefined) {
      plan.issues.push({ row: rowNumber, severity: 'error', message: 'Company/supplier name is blank' });
      return;
    }

    const productName = value('product');

    // Reject the row before registering anything from it.
    if (presetName !== 'supplier-contacts' && productName === undefined) {
      plan.issues.push({ row: rowNumber, severity: 'error', message: 'Product name is blank' });
      return;
    }

    const companyKey = companyMatchKey(companyName);
    const gstin = value('gstin');
    const company = companies.get(companyKey) ?? {
      key: companyKey,
      name: companyName,
      partyType: 'SUPPLIER' as const,
      rows: [],
    };

    company.rows.push(rowNumber);
    if (gstin !== undefined) {
      if (isValidGstin(gstin)) {
        company.gstin ??= gstin.toUpperCase();
      } else {
        plan.issues.push({ row: rowNumber, severity: 'warning', message: `GSTIN "${gstin}" is not valid; left out` });
      }
    }
    company.city ??= value('city');
    companies.set(companyKey, company);

    if (presetName === 'supplier-contacts') {
      const contactName = value('contactName');
      const email = value('email')?.toLowerCase();

      if (email !== undefined && !isPlausibleEmail(email)) {
        plan.issues.push({ row: rowNumber, severity: 'warning', message: 'Email is not a valid address; contact imported without it' });
      }
      const validEmail = email !== undefined && isPlausibleEmail(email) ? email : undefined;

      if (validEmail !== undefined && emails.has(validEmail)) {
        plan.issues.push({ row: rowNumber, severity: 'warning', message: 'Duplicate contact email in file; kept the first row' });
        return;
      }
      if (contactName !== undefined || validEmail !== undefined) {
        if (validEmail !== undefined) {
          emails.add(validEmail);
        }
        plan.people.push({
          companyKey,
          ...splitName(contactName ?? (validEmail as string).split('@')[0] as string),
          ...(validEmail === undefined ? {} : { email: validEmail }),
          ...(value('phone') === undefined ? {} : { phone: value('phone') }),
          row: rowNumber,
        });
      }
      return;
    }

    if (productName === undefined) {
      return;
    }

    const spec = value('spec');
    const productKey = productMatchKey(productName, spec);
    const product = products.get(productKey) ?? { key: productKey, name: spec ? `${productName} ${spec}` : productName, rows: [] };

    product.rows.push(rowNumber);
    product.extractSpec ??= spec;
    product.botanical ??= value('botanical');
    product.plantPart ??= value('plantPart');
    product.hsnCode ??= value('hsnCode');
    products.set(productKey, product);

    const rawPrice = value('price');
    const price = rawPrice === undefined ? undefined : parsePrice(rawPrice, value('currency')?.toUpperCase() ?? defaultCurrency);

    if (price === undefined) {
      plan.issues.push({ row: rowNumber, severity: 'error', message: `Price "${rawPrice ?? ''}" is not a positive number; quote skipped` });
      return;
    }

    const rawQuantity = value('quantity');
    const rawUnit = value('unit');
    const unit = rawUnit === undefined ? 'KG' : parseQuantityUnit(rawUnit);
    const quantityKg = rawQuantity === undefined ? undefined : normaliseQuantityToKg(Number(rawQuantity.replace(/,/g, '')), unit);

    if (rawUnit !== undefined && unit === undefined) {
      plan.issues.push({ row: rowNumber, severity: 'warning', message: `Unit "${rawUnit}" is not a weight; quantity left out` });
    }

    const rawDate = value('quotedOn');
    const quotedOn = rawDate === undefined ? undefined : parseSheetDate(rawDate);

    if (rawDate !== undefined && quotedOn === undefined) {
      plan.issues.push({ row: rowNumber, severity: 'warning', message: `Date "${rawDate}" is not a valid date; left out` });
    }

    const sourceReference = `${sourceName}#row${rowNumber}`;

    if (quoteReferences.has(sourceReference)) {
      return;
    }
    quoteReferences.add(sourceReference);
    plan.supplierQuotes.push({
      sourceReference,
      companyKey,
      productKey,
      pricePerKg: price,
      ...(quantityKg === undefined ? {} : { quantityKg }),
      ...(company.city === undefined ? {} : { location: company.city }),
      ...(quotedOn === undefined ? {} : { quotedOn }),
      row: rowNumber,
    });
  });

  plan.companies = [...companies.values()];
  plan.products = [...products.values()];

  return plan;
};

export const summarisePlan = (plan: ImportPlan) => ({
  preset: plan.preset,
  source: plan.sourceName,
  rows: plan.rowCount,
  companies: plan.companies.length,
  people: plan.people.length,
  products: plan.products.length,
  supplierQuotes: plan.supplierQuotes.length,
  errors: plan.issues.filter((issue) => issue.severity === 'error').length,
  warnings: plan.issues.filter((issue) => issue.severity === 'warning').length,
  excludedRows: plan.issues.filter((issue) => issue.severity === 'excluded').length,
});
