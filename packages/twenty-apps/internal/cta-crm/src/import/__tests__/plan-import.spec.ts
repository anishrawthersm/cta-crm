import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { InMemoryCrmGateway } from 'src/domain/testing/in-memory-crm-gateway';

import { applyImport } from '../apply-import';
import { companyMatchKey, parsePrice, parseSheetDate } from '../parse-cell-values';
import { planImport, summarisePlan } from '../plan-import';

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../__fixtures__/${name}`, import.meta.url)), 'utf8');

describe('cell parsing', () => {
  it('reads Indian and export price spellings', () => {
    expect(parsePrice('₹ 1,450', 'INR')).toEqual({ amountMicros: 1_450_000_000, currencyCode: 'INR' });
    expect(parsePrice('1,25,000', 'INR')?.amountMicros).toBe(125_000_000_000);
    expect(parsePrice('1400/-', 'INR')?.amountMicros).toBe(1_400_000_000);
    expect(parsePrice('USD 42.5', 'INR')).toEqual({ amountMicros: 42_500_000, currencyCode: 'USD' });
    expect(parsePrice('abc', 'INR')).toBeUndefined();
    expect(parsePrice('0', 'INR')).toBeUndefined();
  });

  it('reads day-first and ISO dates and rejects impossible ones', () => {
    expect(parseSheetDate('05/11/2026')).toBe('2026-11-05');
    expect(parseSheetDate('2026-11-20')).toBe('2026-11-20');
    expect(parseSheetDate('5-1-26')).toBe('2026-01-05');
    expect(parseSheetDate('31/02/2026')).toBeUndefined();
  });

  it('gives company spellings that differ only in suffix and case the same key', () => {
    expect(companyMatchKey('Sri Herbal Extracts Pvt. Ltd.')).toBe(companyMatchKey('SRI HERBAL EXTRACTS'));
    expect(companyMatchKey('Green Leaf Phyto LLP')).toBe('green leaf phyto');
  });
});

describe('planImport', () => {
  it('plans the extract price sheet with duplicates folded and problems reported by row', () => {
    const plan = planImport({ preset: 'extract-price', csv: fixture('extract-price.sample.csv'), sourceName: 'extract-price.csv' });

    expect(plan.mappedColumns).toMatchObject({
      product: 'Product',
      spec: 'Specification',
      company: 'Supplier',
      price: 'Rate per kg',
      quantity: 'Qty',
      unit: 'Unit',
      city: 'Location',
      quotedOn: 'Date',
    });
    expect(summarisePlan(plan)).toEqual({
      preset: 'extract-price',
      source: 'extract-price.csv',
      rows: 8,
      companies: 3,
      people: 0,
      products: 5,
      supplierQuotes: 5,
      errors: 2,
      warnings: 2,
      excludedRows: 1,
    });
    expect(plan.supplierQuotes[1]).toMatchObject({ quantityKg: 1000, quotedOn: '2026-11-20', row: 3 });
    expect(plan.issues).toEqual(
      expect.arrayContaining([
        { row: 4, severity: 'warning', message: 'Date "31/02/2026" is not a valid date; left out' },
        { row: 6, severity: 'error', message: 'Price "abc" is not a positive number; quote skipped' },
        { row: 7, severity: 'error', message: 'Product name is blank' },
        { row: 8, severity: 'excluded', message: 'Row names an excluded party; skipped and not stored' },
        { row: 9, severity: 'warning', message: 'Unit "litres" is not a weight; quantity left out' },
      ]),
    );
    expect(JSON.stringify(plan)).not.toMatch(/rawther/i);
  });

  it('plans supplier contacts, validating GSTINs and folding duplicate emails', () => {
    const plan = planImport({
      preset: 'supplier-contacts',
      csv: fixture('supplier-contacts.sample.csv'),
      sourceName: 'suppliers.csv',
    });

    expect(plan.companies.map((company) => [company.name, company.gstin])).toEqual([
      ['Sri Herbal Extracts Pvt. Ltd.', '29ABCDE1234F1Z5'],
      ['Green Leaf Phyto LLP', undefined],
      ['Golden Root Industries', undefined],
    ]);
    expect(plan.people).toEqual([
      expect.objectContaining({ firstName: 'Ravi', lastName: 'Kumar', email: 'ravi.kumar@example.com' }),
      expect.objectContaining({ firstName: 'Anita', lastName: 'Rao', email: 'anita@example.com' }),
      expect.objectContaining({ firstName: 'sales', email: 'sales@example.com' }),
    ]);
    expect(summarisePlan(plan)).toMatchObject({ warnings: 2, errors: 0 });
  });

  it('refuses a sheet without the required columns', () => {
    const plan = planImport({ preset: 'extract-price', csv: 'Name,Notes\nX,Y\n', sourceName: 'wrong.csv' });

    expect(plan.issues).toEqual([
      { row: 0, severity: 'error', message: 'Missing required columns: product, company, price' },
    ]);
  });
});

describe('applyImport', () => {
  it('counts without writing on a dry run, writes once on apply and is safe to re-run', async () => {
    const gateway = new InMemoryCrmGateway();
    gateway.seed('company', { name: 'Golden Root Industries' });
    const plan = planImport({ preset: 'extract-price', csv: fixture('extract-price.sample.csv'), sourceName: 'extract-price.csv' });

    const dryRun = await applyImport(gateway, plan, { dryRun: true });
    expect(dryRun).toMatchObject({ companies: { created: 2, existing: 1 }, supplierQuotes: { created: 5, existing: 0 } });
    expect(gateway.all('product')).toEqual([]);

    await applyImport(gateway, plan, { dryRun: false });
    const rerun = await applyImport(gateway, plan, { dryRun: false });

    expect(gateway.all('company')).toHaveLength(3);
    expect(gateway.all('product')).toHaveLength(5);
    expect(gateway.all('supplierQuote')).toHaveLength(5);
    expect(rerun).toMatchObject({
      companies: { created: 0, existing: 3 },
      products: { created: 0, existing: 5 },
      supplierQuotes: { created: 0, existing: 5 },
    });
    expect(gateway.all('supplierQuote')[0]).toMatchObject({
      sourceReference: 'extract-price.csv#row2',
      pricePerKg: { amountMicros: 1_450_000_000, currencyCode: 'INR' },
      quantityKg: 500,
    });
  });
});
