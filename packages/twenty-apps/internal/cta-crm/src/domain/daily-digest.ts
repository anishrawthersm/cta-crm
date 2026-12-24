import type { AtRiskAccount } from './account-health';
import type { CrmRecord } from './crm-gateway.type';
import type { DocumentAlerts } from './product-documents';
import type { VendorDigest } from 'src/vendors/desk/run-daily-check';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LINES = 10;

export type DailyDigestInput = {
  now: Date;
  newEnquiries: CrmRecord[];
  sentQuotations: CrmRecord[];
  draftQuotations: CrmRecord[];
  atRiskAccounts?: AtRiskAccount[];
  hierarchyProblems?: string[];
  documentAlerts?: DocumentAlerts;
  // Left out until the first vendor file exists.
  vendorWork?: VendorDigest | undefined;
};

export type DailyDigest = {
  title: string;
  markdown: string;
  counts: { escalations: number; newEnquiries: number; followUps: number; drafts: number; atRiskAccounts: number; expiringDocuments: number; productsMissingDocuments: number };
};

const vendorSection = ({ late, soon, waiting, changedHistory }: VendorDigest) => [
  '',
  `## Vendors: ${late.length} late, ${soon.length} due in the next 7 days, ${waiting} open in all`,
  ...(late.length + soon.length === 0 ? ['Nothing is late or due this week.'] : [...late.map((item) => ({ item, word: 'late since' })), ...soon.map((item) => ({ item, word: 'by' }))].slice(0, MAX_LINES).map(({ item, word }) => `- ${item.title} · ${item.detail} · ${word} ${item.dueOn}`)),
  ...(changedHistory.length === 0 ? [] : ['', `## Vendor history that was edited afterwards (${changedHistory.length})`, ...changedHistory.slice(0, MAX_LINES).map((line) => `- ${line}`)]),
];

const text = (value: unknown, fallback = '–') => (typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback);

const enquiryLine = (enquiry: CrmRecord) =>
  `- ${text(enquiry.name)} · ${enquiry.quantityKg === null || enquiry.quantityKg === undefined ? 'qty ?' : `${enquiry.quantityKg} kg`} · ${text(enquiry.destination)} · ${text(enquiry.source)} · ${text(enquiry.status)}`;

// Daily digest for Anish (INSTRUCTIONS.md §6, M5). Escalations list only the enquiry title: the
// excluded-party marker carries no content by design.
export const buildDailyDigest = ({ now, newEnquiries, sentQuotations, draftQuotations, atRiskAccounts = [], hierarchyProblems = [], documentAlerts = { expiringSoon: [], productsMissing: [] }, vendorWork }: DailyDigestInput): DailyDigest => {
  const since = now.getTime() - DAY_MS;
  const recent = newEnquiries.filter((enquiry) => typeof enquiry.createdAt === 'string' && new Date(enquiry.createdAt).getTime() >= since);
  const escalations = newEnquiries.filter((enquiry) => enquiry.classification === 'ESCALATE');
  const byClassification = new Map<string, CrmRecord[]>();

  for (const enquiry of recent.filter((candidate) => candidate.classification !== 'ESCALATE')) {
    const key = text(enquiry.classification, 'UNCLASSIFIED');
    byClassification.set(key, [...(byClassification.get(key) ?? []), enquiry]);
  }

  const followUps = sentQuotations
    .filter((quotation) => typeof quotation.followUpScore === 'number')
    .sort((left, right) => Number(right.followUpScore) - Number(left.followUpScore));
  const date = now.toISOString().slice(0, 10);
  const sections = [
    `# CTA daily digest ${date}`,
    '',
    `## Escalations for Anish (${escalations.length})`,
    ...(escalations.length === 0
      ? ['None.']
      : [...escalations.slice(0, MAX_LINES).map((enquiry) => `- ${text(enquiry.name)} (enquiry ${enquiry.id}); do not reply, handle personally`)]),
    '',
    `## New enquiries in the last 24 hours (${recent.length - recent.filter((enquiry) => enquiry.classification === 'ESCALATE').length})`,
    ...([...byClassification.entries()].length === 0
      ? ['None.']
      : [...byClassification.entries()]
          .sort(([left], [right]) => left.localeCompare(right))
          .flatMap(([classification, items]) => [`### ${classification} (${items.length})`, ...items.slice(0, MAX_LINES).map(enquiryLine)])),
    '',
    `## Follow up today (${followUps.length} open)`,
    ...(followUps.length === 0
      ? ['None.']
      : followUps.slice(0, MAX_LINES).map((quotation) => `- ${text(quotation.name)} · score ${quotation.followUpScore} · ${text(quotation.followUpReason)}`)),
    '',
    `## Draft quotations waiting for review (${draftQuotations.length})`,
    ...(draftQuotations.length === 0 ? ['None.'] : draftQuotations.slice(0, MAX_LINES).map((quotation) => `- ${text(quotation.name)}`)),
    '',
    `## Accounts that fell into at-risk (${atRiskAccounts.length})`,
    ...(atRiskAccounts.length === 0
      ? ['None.']
      : atRiskAccounts.slice(0, MAX_LINES).map((account) => `- ${account.name} · health ${account.score} · ${account.reasons.length === 0 ? 'see health signals' : account.reasons.join('; ')}`)),
    '',
    `## Product documents expiring in the next 30 days (${documentAlerts.expiringSoon.length})`,
    ...(documentAlerts.expiringSoon.length === 0
      ? ['None.']
      : documentAlerts.expiringSoon.slice(0, MAX_LINES).map((item) => `- ${item.document} · valid until ${item.validUntil} (${item.daysLeft} d)`)),
    '',
    `## Products with no COA or MSDS a buyer can receive (${documentAlerts.productsMissing.length})`,
    ...(documentAlerts.productsMissing.length === 0
      ? ['None.']
      : documentAlerts.productsMissing.slice(0, MAX_LINES).map((item) => `- ${item.product} · missing ${item.missing.join(' and ')}`)),
    ...(vendorWork === undefined ? [] : vendorSection(vendorWork)),
    ...(hierarchyProblems.length === 0 ? [] : ['', `## Company groups to fix (${hierarchyProblems.length})`, ...hierarchyProblems.slice(0, MAX_LINES).map((problem) => `- ${problem}`)]),
    '',
    '_Generated by the CTA CRM app. Rankings and drafts are rule-based; check before acting._',
  ];

  return {
    title: `CTA daily digest ${date}`,
    markdown: sections.join('\n'),
    counts: { escalations: escalations.length, newEnquiries: recent.length, followUps: followUps.length, drafts: draftQuotations.length, atRiskAccounts: atRiskAccounts.length, expiringDocuments: documentAlerts.expiringSoon.length, productsMissingDocuments: documentAlerts.productsMissing.length },
  };
};
