import type { CrmRecord } from 'src/domain/crm-gateway.type';

import { fingerprint } from './fingerprint';
import { dateOf, labelOf, listOf, moneyOf, sameText, textOf } from './record-values';
import { EVIDENCE_TYPES } from '../schema/vendor-values';

export const evidenceFileId = (evidence: CrmRecord) => textOf(listOf<{ fileId?: string }>(evidence.file)[0]?.fileId);

export const evidenceHash = (evidence: CrmRecord) =>
  fingerprint({
    vendorId: evidence.vendorId ?? null,
    productId: evidence.productId ?? null,
    evidenceType: evidence.evidenceType ?? null,
    issuer: textOf(evidence.issuer) ?? null,
    referenceNumber: textOf(evidence.referenceNumber) ?? null,
    coversSite: textOf(evidence.coversSite) ?? null,
    coversCategory: evidence.coversCategory ?? null,
    issuedOn: dateOf(evidence.issuedOn) ?? null,
    validUntil: dateOf(evidence.validUntil) ?? null,
    coverAmount: moneyOf(evidence.coverAmount) ?? null,
    fileId: evidenceFileId(evidence) ?? null,
  });

export type EvidenceScope = { vendorId: unknown; productId: unknown; supplierSite: unknown; category: unknown };

// Why a document does not count today; undefined means it does. A document is good through the end
// of its last day in India.
export const evidenceRefusal = (evidence: CrmRecord, scope: EvidenceScope, today: string): string | undefined => {
  const label = labelOf(EVIDENCE_TYPES, evidence.evidenceType);
  const validUntil = dateOf(evidence.validUntil);
  if (evidence.vendorId !== scope.vendorId) return `${label} belongs to another vendor`;
  if (evidence.status === 'SUBMITTED') return `${label} has not been checked yet`;
  if (evidence.status === 'REVOKED') return `${label} was withdrawn`;
  if (evidence.status !== 'VERIFIED') return `${label} was rejected`;
  if (evidence.verifiedHash !== evidenceHash(evidence)) return `${label} was changed after it was checked`;
  if (validUntil !== undefined && validUntil < today) return `${label} expired on ${validUntil}`;
  if (textOf(evidence.coversSite) !== undefined && !sameText(evidence.coversSite, scope.supplierSite)) return `${label} covers ${String(evidence.coversSite)}, not this vendor site`;
  if (textOf(evidence.productId) !== undefined && evidence.productId !== scope.productId) return `${label} covers another product`;
  if (textOf(evidence.coversCategory) !== undefined && evidence.coversCategory !== scope.category) return `${label} covers another category`;
  return undefined;
};
