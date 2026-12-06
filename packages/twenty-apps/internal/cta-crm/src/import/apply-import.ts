import type { CrmGateway } from 'src/domain/crm-gateway.type';

import type { ImportPlan } from './plan-import';

export type ImportCounts = { created: number; existing: number };

export type ApplyImportResult = {
  dryRun: boolean;
  companies: ImportCounts;
  people: ImportCounts;
  products: ImportCounts;
  supplierQuotes: ImportCounts;
};

const emptyCounts = (): ImportCounts => ({ created: 0, existing: 0 });

// Re-running an import is safe: companies and products match by exact name, people by email
// and supplier quotes by their sheet-and-row source reference. Nothing existing is overwritten.
export const applyImport = async (
  gateway: CrmGateway,
  plan: ImportPlan,
  { dryRun }: { dryRun: boolean },
): Promise<ApplyImportResult> => {
  const result: ApplyImportResult = {
    dryRun,
    companies: emptyCounts(),
    people: emptyCounts(),
    products: emptyCounts(),
    supplierQuotes: emptyCounts(),
  };

  if (plan.issues.some((issue) => issue.row === 0 && issue.severity === 'error')) {
    return result;
  }

  const companyIds = new Map<string, string>();
  const productIds = new Map<string, string>();

  for (const company of plan.companies) {
    const existing = await gateway.findOneBy('company', 'name', company.name);
    if (existing !== undefined) {
      result.companies.existing += 1;
      companyIds.set(company.key, existing.id);
      continue;
    }
    result.companies.created += 1;
    if (!dryRun) {
      const created = await gateway.createRecord('company', {
        name: company.name,
        partyType: company.partyType,
        partySource: 'IMPORT',
        ...(company.gstin === undefined ? {} : { gstin: company.gstin }),
        ...(company.city === undefined ? {} : { address: { addressCity: company.city } }),
      });
      companyIds.set(company.key, created.id);
    }
  }

  for (const person of plan.people) {
    const existing =
      person.email === undefined ? undefined : await gateway.findOneBy('person', 'emails.primaryEmail', person.email);
    if (existing !== undefined) {
      result.people.existing += 1;
      continue;
    }
    result.people.created += 1;
    if (!dryRun) {
      await gateway.createRecord('person', {
        name: { firstName: person.firstName, lastName: person.lastName },
        ...(person.email === undefined ? {} : { emails: { primaryEmail: person.email } }),
        ...(person.phone === undefined ? {} : { phones: { primaryPhoneNumber: person.phone } }),
        companyId: companyIds.get(person.companyKey) ?? null,
        emailVerification: 'UNVERIFIED',
      });
    }
  }

  for (const product of plan.products) {
    const existing = await gateway.findOneBy('product', 'name', product.name);
    if (existing !== undefined) {
      result.products.existing += 1;
      productIds.set(product.key, existing.id);
      continue;
    }
    result.products.created += 1;
    if (!dryRun) {
      const created = await gateway.createRecord('product', {
        name: product.name,
        ...(product.extractSpec === undefined ? {} : { extractSpec: product.extractSpec }),
        ...(product.botanical === undefined ? {} : { botanical: product.botanical }),
        ...(product.plantPart === undefined ? {} : { plantPart: product.plantPart }),
        ...(product.hsnCode === undefined ? {} : { hsnCode: product.hsnCode }),
      });
      productIds.set(product.key, created.id);
    }
  }

  for (const quote of plan.supplierQuotes) {
    const existing = await gateway.findOneBy('supplierQuote', 'sourceReference', quote.sourceReference);
    if (existing !== undefined) {
      result.supplierQuotes.existing += 1;
      continue;
    }
    result.supplierQuotes.created += 1;
    if (!dryRun) {
      await gateway.createRecord('supplierQuote', {
        name: quote.sourceReference,
        sourceReference: quote.sourceReference,
        pricePerKg: quote.pricePerKg,
        supplierId: companyIds.get(quote.companyKey) ?? null,
        productId: productIds.get(quote.productKey) ?? null,
        ...(quote.quantityKg === undefined ? {} : { quantityKg: quote.quantityKg }),
        ...(quote.location === undefined ? {} : { location: quote.location }),
        ...(quote.quotedOn === undefined ? {} : { quotedOn: quote.quotedOn }),
      });
    }
  }

  return result;
};
