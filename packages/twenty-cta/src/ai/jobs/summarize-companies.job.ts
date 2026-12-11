import type { Logger } from '../../platform/logging/logger.js';
import type { TwentyGraphqlClient } from '../../platform/twenty/twenty-graphql.client.js';
import type { AiGateway } from '../ai-gateway.js';
import { keepProvidedCitations, RECORD_SUMMARY_TASK, type SummaryRecord } from '../tasks/record-summary.task.js';

type Money = { amountMicros: number | string | null; currencyCode: string | null } | null;
type Edges<TNode> = { edges: { node: TNode }[] };

type QuotationNode = { id: string; name: string | null; status: string | null; pricePerKg: Money; sentAt: string | null; enquiryId: string | null };

type CompanyNode = {
  id: string;
  name: string;
  partyType: string | null;
  tier: string | null;
  updatedAt: string;
  aiSummaryAt: string | null;
  enquiries: Edges<{
    id: string;
    name: string | null;
    classification: string | null;
    status: string | null;
    quantityKg: number | null;
    destination: string | null;
    createdAt: string;
  }>;
  supplierQuotes: Edges<{ id: string; name: string | null; pricePerKg: Money; quotedOn: string | null }>;
  interactions: Edges<{ id: string; name: string | null; channel: string | null; occurredAt: string | null }>;
};

export const COMPANIES_TO_SUMMARIZE_QUERY = `query CompaniesToSummarize($since: DateTime, $first: Int) {
  companies(filter: { updatedAt: { gte: $since } }, first: $first) {
    edges { node {
      id name partyType tier updatedAt aiSummaryAt
      enquiries(first: 10) { edges { node {
        id name classification status quantityKg destination createdAt
      } } }
      supplierQuotes(first: 10) { edges { node { id name pricePerKg { amountMicros currencyCode } quotedOn } } }
      interactions(first: 10) { edges { node { id name channel occurredAt } } }
    } }
  }
}`;

// Twenty refuses a one-to-many nested in another, so quotations come in a second query.
export const QUOTATIONS_FOR_ENQUIRIES_QUERY = `query QuotationsForEnquiries($enquiryIds: [UUID!], $first: Int) {
  quotations(filter: { enquiryId: { in: $enquiryIds } }, first: $first) {
    edges { node { id name status pricePerKg { amountMicros currencyCode } sentAt enquiryId } }
  }
}`;

const UPDATE_COMPANY_MUTATION = 'mutation UpdateCompanySummary($id: UUID!, $data: CompanyUpdateInput!) { updateCompany(id: $id, data: $data) { id } }';

const money = (value: Money) =>
  value === null || value.amountMicros === null ? 'price ?' : `${(Number(value.amountMicros) / 1_000_000).toFixed(2)} ${value.currencyCode ?? ''}/kg`;

export const collectSummaryRecords = (company: CompanyNode, quotationsByEnquiry: ReadonlyMap<string, QuotationNode[]>): SummaryRecord[] => [
  ...company.enquiries.edges.flatMap(({ node: enquiry }) => [
    {
      id: enquiry.id,
      kind: 'enquiry' as const,
      line: `${enquiry.name ?? 'untitled'}; ${enquiry.classification ?? 'unclassified'}; ${enquiry.status ?? '?'}; ${enquiry.quantityKg ?? '?'} kg; to ${enquiry.destination ?? '?'}; received ${enquiry.createdAt.slice(0, 10)}`,
    },
    ...(quotationsByEnquiry.get(enquiry.id) ?? []).slice(0, 5).map((quotation) => ({
      id: quotation.id,
      kind: 'quotation' as const,
      line: `${quotation.name ?? 'untitled'}; ${quotation.status ?? '?'}; ${money(quotation.pricePerKg)}; sent ${quotation.sentAt?.slice(0, 10) ?? 'not yet'}`,
    })),
  ]),
  ...company.supplierQuotes.edges.map(({ node: quote }) => ({
    id: quote.id,
    kind: 'supplierQuote' as const,
    line: `${quote.name ?? 'untitled'}; ${money(quote.pricePerKg)}; quoted ${quote.quotedOn ?? '?'}`,
  })),
  ...company.interactions.edges.map(({ node: interaction }) => ({
    id: interaction.id,
    kind: 'activity' as const,
    line: `${interaction.channel ?? 'activity'}: ${interaction.name ?? ''} on ${interaction.occurredAt?.slice(0, 10) ?? '?'}`,
  })),
];

export type SummarizeCompaniesResult = { summarized: number; skipped: number; notSummarized: { companyId: string; status: string }[] };

// Our own summary write bumps updatedAt; a company whose last change is that write is skipped.
const OWN_WRITE_WINDOW_MS = 60_000;

export const summarizeCompanies = async ({
  twenty,
  gateway,
  workspaceId,
  since,
  limit = 50,
  logger,
  now = () => new Date(),
}: {
  twenty: TwentyGraphqlClient;
  gateway: AiGateway;
  workspaceId: string;
  since: Date;
  limit?: number;
  logger: Logger;
  now?: () => Date;
}): Promise<SummarizeCompaniesResult> => {
  const data = await twenty.request<{ companies: Edges<CompanyNode> }>(COMPANIES_TO_SUMMARIZE_QUERY, {
    since: since.toISOString(),
    first: limit,
  });
  const result: SummarizeCompaniesResult = { summarized: 0, skipped: 0, notSummarized: [] };
  const enquiryIds = data.companies.edges.flatMap(({ node }) => node.enquiries.edges.map((edge) => edge.node.id));
  const quotationsByEnquiry = new Map<string, QuotationNode[]>();

  if (enquiryIds.length > 0) {
    const quotations = await twenty.request<{ quotations: Edges<QuotationNode> }>(QUOTATIONS_FOR_ENQUIRIES_QUERY, { enquiryIds, first: 500 });

    for (const { node } of quotations.quotations.edges) {
      if (node.enquiryId !== null) {
        quotationsByEnquiry.set(node.enquiryId, [...(quotationsByEnquiry.get(node.enquiryId) ?? []), node]);
      }
    }
  }

  for (const { node: company } of data.companies.edges) {
    const records = collectSummaryRecords(company, quotationsByEnquiry);
    const lastChangeWasOurs =
      company.aiSummaryAt !== null && Math.abs(new Date(company.updatedAt).getTime() - new Date(company.aiSummaryAt).getTime()) < OWN_WRITE_WINDOW_MS;

    if (records.length === 0 || lastChangeWasOurs) {
      result.skipped += 1;
      continue;
    }

    const run = await gateway.runTask(
      RECORD_SUMMARY_TASK,
      { company: { id: company.id, name: company.name, partyType: company.partyType, tier: company.tier }, records },
      { workspaceId, correlationId: company.id },
    );

    if (run.status !== 'ok') {
      result.notSummarized.push({ companyId: company.id, status: run.status });
      continue;
    }

    const citations = keepProvidedCitations(run.output, records);
    const summary = [
      run.output.summary,
      ...(run.output.openItems.length === 0 ? [] : ['', 'Open items:', ...run.output.openItems.map((item) => `- ${item}`)]),
      ...(run.output.uncertainty === null ? [] : ['', `Uncertain: ${run.output.uncertainty}`]),
    ].join('\n');

    await twenty.request(UPDATE_COMPANY_MUTATION, {
      id: company.id,
      data: {
        aiSummary: summary,
        aiSummaryAt: now().toISOString(),
        aiSummarySource: `${run.model} ${run.promptVersion} run ${run.runId}; cites ${citations.join(', ') || 'nothing'}`,
      },
    });
    result.summarized += 1;
  }

  logger.info('Company summaries finished', { workspaceId, ...result, notSummarized: result.notSummarized.length });

  return result;
};
