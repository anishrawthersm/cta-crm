import { createHash } from 'node:crypto';

import { fail, type CommandResult } from './command-result';
import { DuplicateRecordError, type CrmGateway, type CrmRecord } from './crm-gateway.type';
import { CERTIFICATE_SCHEMES, PRODUCT_DOCUMENT_TYPES, type ProductDocumentType } from './crm-values';

// Spec R-2.4-4 in CTA's form (COMPLETION_PLAN C18): a reviewed, versioned library of COAs, MSDS,
// spec sheets and certificates. Nothing here sends anything; attaching only links a document.

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const EXPIRY_WARNING_DAYS = 30;
export const CUSTOMER_AUDIENCES: readonly string[] = ['CUSTOMER_ON_REQUEST', 'PUBLIC'];
// What a buyer of an extract asks for first; a product without them shows in the daily digest.
export const ESSENTIAL_DOCUMENT_TYPES: readonly ProductDocumentType[] = ['COA', 'MSDS'];
const OPEN_QUOTATION_STATUSES: readonly string[] = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'];

const TYPE_VALUES: readonly string[] = PRODUCT_DOCUMENT_TYPES.map(([value]) => value);
const TYPE_LABELS: Record<string, string> = Object.fromEntries(PRODUCT_DOCUMENT_TYPES.map(([value, label]) => [value, label]));
const SCHEME_VALUES: readonly string[] = CERTIFICATE_SCHEMES.map(([value]) => value);
const SCHEME_LABELS: Record<string, string> = Object.fromEntries(CERTIFICATE_SCHEMES.map(([value, label]) => [value, label]));

// Validity is a calendar date in India: a document is good through the end of its valid-until day.
export const indiaDate = (now: Date) => new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

const textValue = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);
const dateValue = (value: unknown) => textValue(value)?.slice(0, 10);

export const documentFileId = (document: CrmRecord): string | undefined => {
  const files = Array.isArray(document.file) ? (document.file as { fileId?: unknown }[]) : [];
  return textValue(files[0]?.fileId);
};

export const documentSeriesKey = (document: CrmRecord) => {
  const type = String(document.documentType ?? '');
  const qualifier = type === 'COA' ? textValue(document.lotNumber)?.toUpperCase() : type === 'CERTIFICATE' ? textValue(document.certificateScheme) : undefined;
  return `${String(document.productId ?? '')}:${type}:${qualifier ?? '-'}`;
};

export const documentLabel = (document: CrmRecord) => {
  const name = textValue(document.name);
  if (name !== undefined) return name;
  const type = String(document.documentType ?? '');
  const qualifier = type === 'COA' ? textValue(document.lotNumber) : type === 'CERTIFICATE' ? SCHEME_LABELS[String(document.certificateScheme)] : undefined;
  return [TYPE_LABELS[type] ?? 'Document', qualifier, typeof document.version === 'number' ? `v${document.version}` : undefined].filter(Boolean).join(' ');
};

// What the review covers; an edit after approval breaks the match and the document stops being shareable.
export const documentContentHash = (document: CrmRecord) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        productId: document.productId ?? null,
        documentType: document.documentType ?? null,
        certificateScheme: document.certificateScheme ?? null,
        lotNumber: textValue(document.lotNumber) ?? null,
        fileId: documentFileId(document) ?? null,
        audience: document.audience ?? null,
        validUntil: dateValue(document.validUntil) ?? null,
      }),
    )
    .digest('hex');

export const reviewProblems = (document: CrmRecord, today: string): string[] => {
  const problems: string[] = [];
  const type = String(document.documentType ?? '');
  const validUntil = dateValue(document.validUntil);
  if (textValue(document.productId) === undefined) problems.push('choose the product');
  if (!TYPE_VALUES.includes(type)) problems.push('choose the document type');
  if (type === 'COA' && textValue(document.lotNumber) === undefined) problems.push('a COA must name its lot or batch number');
  if (type === 'CERTIFICATE' && !SCHEME_VALUES.includes(String(document.certificateScheme ?? ''))) problems.push('say which certificate it is (organic, halal, kosher, GMP, FSSAI, ISO or other)');
  if (type === 'CERTIFICATE' && validUntil === undefined) problems.push('a certificate needs its valid-until date');
  if (documentFileId(document) === undefined) problems.push('attach the file');
  if (validUntil !== undefined && validUntil < today) problems.push(`its valid-until date ${validUntil} has already passed`);
  return problems;
};

// The one rule for anything a buyer may receive: undefined means it can go on a quotation or a case.
export const shareRefusal = (document: CrmRecord, today: string): string | undefined => {
  const label = documentLabel(document);
  const validUntil = dateValue(document.validUntil);
  switch (document.status) {
    case 'DRAFT':
    case 'IN_REVIEW':
      return `${label} is not reviewed yet (status ${String(document.status)}); it must be approved first`;
    case 'SUPERSEDED':
      return `${label} was replaced by ${textValue(document.supersededBy) ?? 'a newer version'}; use the current version`;
    case 'EXPIRED':
      return `${label} expired${validUntil === undefined ? '' : ` after ${validUntil}`}`;
    case 'APPROVED':
      break;
    default:
      return `${label} has no review status`;
  }
  if (validUntil !== undefined && validUntil < today) return `${label} expired after ${validUntil}`;
  if (textValue(document.reviewedBy) === undefined || document.approvedHash !== documentContentHash(document)) {
    return `${label} was changed after review or never reviewed; submit it as a new version`;
  }
  if (!CUSTOMER_AUDIENCES.includes(String(document.audience ?? ''))) return `${label} is for internal use only`;
  if (document.documentType === 'COA' && textValue(document.lotNumber) === undefined) return `${label} is a COA without a lot number`;
  return undefined;
};

const nextVersion = (series: readonly CrmRecord[], excludeId: string) =>
  series.filter((candidate) => candidate.id !== excludeId).reduce((highest, candidate) => Math.max(highest, Number(candidate.version ?? 0)), 0) + 1;

const setStatus = async (gateway: CrmGateway, document: CrmRecord, patch: Record<string, unknown>) =>
  gateway.compareAndSetRecord('productDocument', document.id, 'stageVersion', Number(document.stageVersion ?? 1), { ...patch, stageVersion: Number(document.stageVersion ?? 1) + 1 });

const loadDocument = async (gateway: CrmGateway, documentId: string) => gateway.findRecord('productDocument', documentId);

export const submitDocument = async (
  gateway: CrmGateway,
  input: { documentId: string; actor: string },
  now: Date = new Date(),
): Promise<CommandResult<{ versionKey: string; version: number }>> => {
  const document = await loadDocument(gateway, input.documentId);
  if (document === undefined) return fail('NOT_FOUND', `product document ${input.documentId} not found`);
  if (document.status !== 'DRAFT') return fail('TRANSITION_NOT_ALLOWED', `Only a draft can be submitted for review; this one is ${String(document.status)}`);
  const problems = reviewProblems(document, indiaDate(now));
  if (problems.length > 0) return fail('MISSING_REQUIRED_FIELDS', `Before review: ${problems.join('; ')}`, { problems });

  const seriesKey = documentSeriesKey(document);
  const series = await gateway.listRecordsWhere('productDocument', { seriesKey: { eq: seriesKey } }, 200);
  // A draft sent back from review keeps its number unless it moved to another series.
  const version = document.seriesKey === seriesKey && typeof document.version === 'number' ? document.version : nextVersion(series, document.id);
  const versionKey = `${seriesKey}@${version}`;
  const named: CrmRecord = { ...document, version };
  if (textValue(document.name) === undefined) {
    const product = await gateway.findRecord('product', String(document.productId));
    named.name = `${textValue(product?.name) ?? 'Product'} · ${documentLabel({ ...named, name: undefined })}`;
  }

  try {
    const won = await setStatus(gateway, document, {
      name: named.name,
      seriesKey,
      version,
      versionKey,
      status: 'IN_REVIEW',
      submittedBy: input.actor,
      submittedAt: now.toISOString(),
      statusNote: null,
    });
    if (!won) return fail('VERSION_CONFLICT', 'The document changed while it was being submitted; try again');
  } catch (error) {
    if (!(error instanceof DuplicateRecordError)) throw error;
    return fail('VERSION_CONFLICT', `${versionKey} was taken by another submission; try again`);
  }
  return { ok: true, versionKey, version };
};

export const rejectDocument = async (gateway: CrmGateway, input: { documentId: string; actor: string; reason?: string }): Promise<CommandResult<{ documentId: string }>> => {
  const document = await loadDocument(gateway, input.documentId);
  if (document === undefined) return fail('NOT_FOUND', `product document ${input.documentId} not found`);
  if (document.status !== 'IN_REVIEW') return fail('TRANSITION_NOT_ALLOWED', `Only a document in review can be sent back; this one is ${String(document.status)}`);
  const reason = textValue(input.reason);
  if (reason === undefined) return fail('VALIDATION_FAILED', 'Say why the document goes back (reason)');
  const won = await setStatus(gateway, document, { status: 'DRAFT', statusNote: `Sent back by ${input.actor}: ${reason}` });
  return won ? { ok: true, documentId: document.id } : fail('VERSION_CONFLICT', 'The document changed meanwhile; reload and try again');
};

// Approving one version supersedes the approved version before it in the same series.
export const approveDocument = async (
  gateway: CrmGateway,
  input: { documentId: string; actor: string },
  now: Date = new Date(),
): Promise<CommandResult<{ versionKey: string; superseded: string[] }>> => {
  const document = await loadDocument(gateway, input.documentId);
  if (document === undefined) return fail('NOT_FOUND', `product document ${input.documentId} not found`);
  if (document.status !== 'IN_REVIEW') return fail('TRANSITION_NOT_ALLOWED', `Only a document in review can be approved; this one is ${String(document.status)}`);
  const problems = reviewProblems(document, indiaDate(now));
  if (documentSeriesKey(document) !== document.seriesKey) problems.push('its type, product, lot or certificate changed after it was submitted; submit it again');
  if (problems.length > 0) return fail('MISSING_REQUIRED_FIELDS', `Cannot approve: ${problems.join('; ')}`, { problems });

  const series = await gateway.listRecordsWhere('productDocument', { seriesKey: { eq: String(document.seriesKey) } }, 200);
  const newer = series.find((candidate) => candidate.id !== document.id && candidate.status === 'APPROVED' && Number(candidate.version ?? 0) > Number(document.version ?? 0));
  if (newer !== undefined) return fail('TRANSITION_NOT_ALLOWED', `A newer version (${String(newer.versionKey)}) is already approved`);

  const won = await setStatus(gateway, document, {
    status: 'APPROVED',
    reviewedBy: input.actor,
    reviewedAt: now.toISOString(),
    approvedHash: documentContentHash(document),
    statusNote: null,
  });
  if (!won) return fail('VERSION_CONFLICT', 'The document changed while it was being approved; reload and try again');

  const superseded: string[] = [];
  for (const previous of series.filter((candidate) => candidate.id !== document.id && candidate.status === 'APPROVED')) {
    if (await setStatus(gateway, previous, { status: 'SUPERSEDED', supersededAt: now.toISOString(), supersededBy: String(document.versionKey) })) {
      superseded.push(String(previous.versionKey));
    }
  }
  return { ok: true, versionKey: String(document.versionKey), superseded };
};

export type AttachInput = { documentId: string; quotationId?: string; serviceCaseId?: string; actor: string };

export const attachDocument = async (
  gateway: CrmGateway,
  input: AttachInput,
  now: Date = new Date(),
): Promise<CommandResult<{ outcome: 'linked' | 'already_linked'; linkKey: string; document: string }>> => {
  const quotationId = textValue(input.quotationId);
  const serviceCaseId = textValue(input.serviceCaseId);
  if ((quotationId === undefined) === (serviceCaseId === undefined)) return fail('VALIDATION_FAILED', 'Give either quotationId or serviceCaseId');

  const document = await loadDocument(gateway, input.documentId);
  if (document === undefined) return fail('NOT_FOUND', `product document ${input.documentId} not found`);
  const refusal = shareRefusal(document, indiaDate(now));
  if (refusal !== undefined) return fail('VALIDATION_FAILED', refusal, { documentId: document.id });

  const target = quotationId !== undefined ? await gateway.findRecord('quotation', quotationId) : await gateway.findRecord('serviceCase', serviceCaseId as string);
  const targetKind = quotationId !== undefined ? 'quotation' : 'serviceCase';
  if (target === undefined) return fail('NOT_FOUND', `${targetKind === 'quotation' ? 'quotation' : 'service case'} ${quotationId ?? serviceCaseId} not found`);
  if (targetKind === 'quotation' && textValue(target.productId) !== undefined && target.productId !== document.productId) {
    return fail('VALIDATION_FAILED', `${documentLabel(document)} is for a different product than quotation ${textValue(target.name) ?? target.id}`);
  }

  const linkKey = `${String(document.versionKey)}:${targetKind}:${target.id}`;
  try {
    await gateway.createRecord('productDocumentLink', {
      name: `${documentLabel(document)} → ${textValue(target.name) ?? target.id}`,
      linkKey,
      documentVersionKey: document.versionKey,
      documentId: document.id,
      ...(targetKind === 'quotation' ? { quotationId: target.id } : { serviceCaseId: target.id }),
      linkedBy: input.actor,
      linkedAt: now.toISOString(),
    });
  } catch (error) {
    if (!(error instanceof DuplicateRecordError)) throw error;
    return { ok: true, outcome: 'already_linked', linkKey, document: documentLabel(document) };
  }
  return { ok: true, outcome: 'linked', linkKey, document: documentLabel(document) };
};

export type BuyerDocument = { documentId: string; document: string; type: string; lotNumber: string | null; certificate: string | null; version: number | null; validUntil: string | null; audience: string };
export type BuyerDocumentPack = { productId: string; product: string; documents: BuyerDocument[]; missing: ProductDocumentType[] };

// "What a buyer can receive for this product": the current approved, unexpired, customer-facing set.
export const buildBuyerDocumentPacks = (products: readonly CrmRecord[], documents: readonly CrmRecord[], now: Date): BuyerDocumentPack[] => {
  const today = indiaDate(now);
  return products.map((product) => {
    const shareable = documents
      .filter((document) => document.productId === product.id && shareRefusal(document, today) === undefined)
      .map((document) => ({
        documentId: document.id,
        document: documentLabel(document),
        type: String(document.documentType),
        lotNumber: textValue(document.lotNumber) ?? null,
        certificate: textValue(document.certificateScheme) ?? null,
        version: typeof document.version === 'number' ? document.version : null,
        validUntil: dateValue(document.validUntil) ?? null,
        audience: String(document.audience),
      }))
      .sort((left, right) => TYPE_VALUES.indexOf(left.type) - TYPE_VALUES.indexOf(right.type) || (right.validUntil ?? '9999').localeCompare(left.validUntil ?? '9999') || left.document.localeCompare(right.document));
    return {
      productId: product.id,
      product: textValue(product.name) ?? product.id,
      documents: shareable,
      missing: ESSENTIAL_DOCUMENT_TYPES.filter((type) => !shareable.some((document) => document.type === type)),
    };
  });
};

// Daily: reviewed or in-review documents whose valid-until day has passed in India. Drafts stay
// editable; submit refuses a date already passed.
export const planDocumentExpiry = (documents: readonly CrmRecord[], now: Date) => {
  const today = indiaDate(now);
  return documents.filter((document) => ['IN_REVIEW', 'APPROVED'].includes(String(document.status)) && (dateValue(document.validUntil) ?? '9999-12-31') < today);
};

export const expireDocuments = async (gateway: CrmGateway, now: Date = new Date()) => {
  const expired: { documentId: string; document: string; validUntil: string }[] = [];
  for (const document of planDocumentExpiry(await gateway.listRecords('productDocument', 5000), now)) {
    const validUntil = dateValue(document.validUntil) as string;
    if (await setStatus(gateway, document, { status: 'EXPIRED', statusNote: `Expired: valid until ${validUntil}` })) {
      expired.push({ documentId: document.id, document: documentLabel(document), validUntil });
    }
  }
  return { ok: true as const, checkedOn: indiaDate(now), expired };
};

export type DocumentAlerts = {
  expiringSoon: { document: string; product: string; validUntil: string; daysLeft: number }[];
  productsMissing: { product: string; missing: ProductDocumentType[] }[];
};

// Products that matter for the digest: stocked ones and any on an open quotation.
export const buildDocumentAlerts = (products: readonly CrmRecord[], documents: readonly CrmRecord[], quotations: readonly CrmRecord[], now: Date): DocumentAlerts => {
  const today = indiaDate(now);
  const horizon = indiaDate(new Date(now.getTime() + EXPIRY_WARNING_DAYS * DAY_MS));
  const productName = (id: unknown) => textValue(products.find((product) => product.id === id)?.name) ?? String(id ?? '–');
  const quoted = new Set(quotations.filter((quotation) => OPEN_QUOTATION_STATUSES.includes(String(quotation.status))).map((quotation) => quotation.productId));
  const watched = products.filter((product) => product.stocked === true || quoted.has(product.id));

  return {
    expiringSoon: documents
      .filter((document) => document.status === 'APPROVED')
      .flatMap((document) => {
        const validUntil = dateValue(document.validUntil);
        if (validUntil === undefined || validUntil < today || validUntil > horizon) return [];
        const daysLeft = Math.round((Date.parse(validUntil) - Date.parse(today)) / DAY_MS);
        const product = productName(document.productId);
        const label = documentLabel(document);
        return [{ document: label.includes(product) ? label : `${product} · ${label}`, product, validUntil, daysLeft }];
      })
      .sort((left, right) => left.validUntil.localeCompare(right.validUntil) || left.document.localeCompare(right.document)),
    productsMissing: buildBuyerDocumentPacks(watched, documents, now)
      .filter((pack) => pack.missing.length > 0)
      .map((pack) => ({ product: pack.product, missing: pack.missing }))
      .sort((left, right) => left.product.localeCompare(right.product)),
  };
};
