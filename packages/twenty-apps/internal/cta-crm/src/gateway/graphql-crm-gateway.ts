import { RestApiClient } from 'twenty-client-sdk/rest';

import {
  DuplicateRecordError,
  type CrmGateway,
  type CrmObjectName,
  type CrmRecord,
} from 'src/domain/crm-gateway.type';
import { fieldSelection, SUPPLIER_QUOTE_FIELDS, SUPPLIER_QUOTE_RELATIONS, VENDOR_GRAPHQL_OBJECTS } from 'src/vendors/schema/vendor-schema';

type ObjectNames = { singular: string; plural: string; selection: string };

const PAGE_SIZE = 200;

const capitalize = (value: string) => `${value.charAt(0).toUpperCase()}${value.slice(1)}`;

const OBJECTS: Record<CrmObjectName, ObjectNames> = {
  ...VENDOR_GRAPHQL_OBJECTS,
  workspaceMember: { singular: 'workspaceMember', plural: 'workspaceMembers', selection: 'id name { firstName lastName } userEmail' },
  company: { singular: 'company', plural: 'companies', selection: 'id name domainName { primaryLinkUrl } gstin partyType tier aiSummary createdAt parentCompanyId accountGroup tags healthScore healthBand healthSignals healthComputedAt healthPreviousBand healthBandChangedAt address { addressCountry }' },
  person: { singular: 'person', plural: 'people', selection: 'id name { firstName lastName } emails { primaryEmail } phones { primaryPhoneNumber } companyId emailVerification emailVerifiedAt emailOrigin' },
  opportunity: { singular: 'opportunity', plural: 'opportunities', selection: 'id name stage stageVersion amount { amountMicros currencyCode } sourceEnquiryKey companyId closeDate salesOwner forecastCategory forecastSetBy forecastSetAt closeOutcome closeReason closeNote closedAt' },
  enquiry: { singular: 'enquiry', plural: 'enquiries', selection: 'id name status stageVersion source buyerId contactId opportunityId quantityKg classification dedupeKey sourceMessageId createdAt receivedAt productId destination assignedTo' },
  quotation: { singular: 'quotation', plural: 'quotations', selection: 'id name status stageVersion revision pricePerKg { amountMicros currencyCode } quantityKg incoterm validUntil paymentTerms lostReason enquiryId sentAt moqKg incotermPlace leadTimeDays submittedBy approvedBy approvedTermsHash acceptedTerms acceptedTermsHash productId followUpScore followUpReason decidedAt enquiry { buyerId buyer { name tier } }' },
  product: { singular: 'product', plural: 'products', selection: 'id name extractSpec botanical standardMoqKg stocked' },
  supplierQuote: { singular: 'supplierQuote', plural: 'supplierQuotes', selection: `id name sourceReference pricePerKg { amountMicros currencyCode } quantityKg location quotedOn createdAt productId supplierId ${fieldSelection(SUPPLIER_QUOTE_FIELDS, SUPPLIER_QUOTE_RELATIONS)}` },
  stageTransition: { singular: 'stageTransition', plural: 'stageTransitions', selection: 'id' },
  mergeAudit: { singular: 'mergeAudit', plural: 'mergeAudits', selection: 'id' },
  note: { singular: 'note', plural: 'notes', selection: 'id title' },
  orderRequest: { singular: 'orderRequest', plural: 'orderRequests', selection: 'id requestKey status payload erpReference requestedAt decidedAt' },
  sequence: { singular: 'sequence', plural: 'sequences', selection: 'id name sequenceKey version versionKey status steps specHash publishedAt' },
  sequenceEnrollment: { singular: 'sequenceEnrollment', plural: 'sequenceEnrollments', selection: 'id name enrollmentKey sequenceVersionKey specHash personId companyId status currentStepId nextStepAt enrolledAt stopReason history' },
  task: { singular: 'task', plural: 'tasks', selection: 'id title status dueAt' },
  buyingRole: { singular: 'buyingRole', plural: 'buyingRoles', selection: 'id name roleOnDeal roleKey note opportunityId personId assignedBy assignedAt' },
  interaction: { singular: 'interaction', plural: 'interactions', selection: 'id name channel direction occurredAt companyId personId createdAt' },
  contactList: { singular: 'contactList', plural: 'contactLists', selection: 'id name listKey kind memberPersonIds segmentRule' },
  emailTemplate: { singular: 'emailTemplate', plural: 'emailTemplates', selection: 'id name templateKey version versionKey status subject body contentHash publishedAt publishedBy' },
  emailCampaign: { singular: 'emailCampaign', plural: 'emailCampaigns', selection: 'id name status templateVersionKey listKey senderConnectionId scheduledAt approvalHash approvedBy approvedAt queuedAt sendSummary statusNote' },
  productDocument: { singular: 'productDocument', plural: 'productDocuments', selection: 'id name documentType certificateScheme lotNumber file { fileId label extension } status audience validUntil version seriesKey versionKey submittedBy submittedAt reviewedBy reviewedAt approvedHash supersededAt supersededBy statusNote stageVersion productId createdAt' },
  productDocumentLink: { singular: 'productDocumentLink', plural: 'productDocumentLinks', selection: 'id name linkKey documentVersionKey linkedBy linkedAt documentId quotationId serviceCaseId' },
  commandLog: { singular: 'commandLog', plural: 'commandLogs', selection: 'id name status command commandArguments risk preview actor planner model expiresAt undo conversation approvalBinding createdAt' },
  serviceCase: {
    singular: 'serviceCase',
    plural: 'serviceCases',
    selection: 'id name caseKey status stageVersion priority category queue assignedTo firstResponseDueAt resolutionDueAt firstRespondedAt resolvedAt closedAt slaPausedAt slaPausedMinutes slaBreach escalatedAt resolutionCode reopenCount companyId personId',
  },
};

type GraphqlResponse = {
  data?: Record<string, unknown> | null;
  errors?: { message: string; extensions?: { code?: string } }[];
};

export class GraphqlRequestError extends Error {
  constructor(readonly messages: string[]) {
    super(messages.join('; '));
    this.name = 'GraphqlRequestError';
  }
}

// Twenty answers a lookup by ID with an error, not an empty result, when the record is gone.
const isOnlyNotFound = (response: GraphqlResponse) =>
  response.errors !== undefined && response.errors.length > 0 && response.errors.every((error) => error.message === 'Record not found');

const isDuplicateError = (response: GraphqlResponse) =>
  response.errors?.some((error) => /duplicate entry|unique constraint/i.test(error.message)) ?? false;

// field paths such as "emails.primaryEmail" become nested filters.
const buildEqualsFilter = (path: string, value: string): Record<string, unknown> =>
  path
    .split('.')
    .reverse()
    .reduce<Record<string, unknown>>((filter, key) => ({ [key]: filter }), { eq: value } as Record<string, unknown>);

// Raw GraphQL instead of the generated typed client: function bundles are built before the
// typed client is regenerated for this app's objects, so typed selections could miss them.
export class GraphqlCrmGateway implements CrmGateway {
  constructor(private readonly client: RestApiClient = new RestApiClient()) {}

  private async execute(query: string, variables: Record<string, unknown>, objectName?: CrmObjectName) {
    const response = await this.client.post<GraphqlResponse>('/graphql', { query, variables });

    if (response.errors !== undefined && response.errors.length > 0) {
      if (objectName !== undefined && isDuplicateError(response)) {
        throw new DuplicateRecordError(objectName);
      }
      throw new GraphqlRequestError(response.errors.map((error) => error.message));
    }

    return response.data ?? {};
  }

  async findRecord(objectName: CrmObjectName, id: string) {
    const { singular, selection } = OBJECTS[objectName];
    const response = await this.client.post<GraphqlResponse>('/graphql', {
      query: `query FindRecord($id: UUID!) { ${singular}(filter: { id: { eq: $id } }) { ${selection} } }`,
      variables: { id },
    });

    if (isOnlyNotFound(response)) return undefined;
    if (response.errors !== undefined && response.errors.length > 0) throw new GraphqlRequestError(response.errors.map((error) => error.message));

    return (response.data?.[singular] as CrmRecord | null) ?? undefined;
  }

  async findRecords(objectName: CrmObjectName, ids: string[]) {
    const { plural, selection } = OBJECTS[objectName];
    const data = await this.execute(
      `query FindRecords($ids: [UUID!]) { ${plural}(filter: { id: { in: $ids } }, first: 200) { edges { node { ${selection} } } } }`,
      { ids },
    );
    const connection = data[plural] as { edges: { node: CrmRecord }[] } | null;

    return connection?.edges.map((edge) => edge.node) ?? [];
  }

  // Twenty serves at most 200 records a page, so larger limits follow the cursor.
  private async listPaged(objectName: CrmObjectName, filter: Record<string, { eq: unknown }> | undefined, limit: number) {
    const { plural, singular, selection } = OBJECTS[objectName];
    const records: CrmRecord[] = [];
    let after: string | null = null;

    while (records.length < limit) {
      const data = await this.execute(
        `query ListRecords($filter: ${capitalize(singular)}FilterInput, $first: Int, $after: String) { ${plural}(filter: $filter, first: $first, after: $after) { edges { node { ${selection} } } pageInfo { hasNextPage endCursor } } }`,
        { filter: filter ?? {}, first: Math.min(PAGE_SIZE, limit - records.length), after },
      );
      const connection = data[plural] as { edges: { node: CrmRecord }[]; pageInfo?: { hasNextPage?: boolean; endCursor?: string | null } } | null;
      records.push(...(connection?.edges.map((edge) => edge.node) ?? []));
      if (connection?.pageInfo?.hasNextPage !== true || !connection.pageInfo.endCursor) break;
      after = connection.pageInfo.endCursor;
    }

    return records;
  }

  async listRecords(objectName: CrmObjectName, limit: number) {
    return this.listPaged(objectName, undefined, limit);
  }

  async listRecordsWhere(objectName: CrmObjectName, filter: Record<string, { eq: unknown }>, limit: number) {
    return this.listPaged(objectName, filter, limit);
  }

  async updateRecord(objectName: CrmObjectName, id: string, patch: Record<string, unknown>) {
    const { singular } = OBJECTS[objectName];
    const mutation = `update${capitalize(singular)}`;
    await this.execute(
      `mutation UpdateRecord($id: UUID!, $data: ${capitalize(singular)}UpdateInput!) { ${mutation}(id: $id, data: $data) { id } }`,
      { id, data: patch },
      objectName,
    );
  }

  async findOneBy(objectName: CrmObjectName, field: string, value: string) {
    const { plural, selection } = OBJECTS[objectName];
    const data = await this.execute(
      `query FindOneBy($filter: ${capitalize(OBJECTS[objectName].singular)}FilterInput) { ${plural}(filter: $filter, first: 1) { edges { node { ${selection} } } } }`,
      { filter: buildEqualsFilter(field, value) },
    );
    const connection = data[plural] as { edges: { node: CrmRecord }[] } | null;

    return connection?.edges[0]?.node;
  }

  async createRecord(objectName: CrmObjectName, data: Record<string, unknown>) {
    const { singular, selection } = OBJECTS[objectName];
    const mutation = `create${capitalize(singular)}`;
    const result = await this.execute(
      `mutation CreateRecord($data: ${capitalize(singular)}CreateInput!) { ${mutation}(data: $data) { ${selection} } }`,
      { data },
      objectName,
    );

    return result[mutation] as CrmRecord;
  }

  async compareAndSetRecord(
    objectName: CrmObjectName,
    id: string,
    versionField: string,
    expectedVersion: number,
    patch: Record<string, unknown>,
  ) {
    const { singular, plural } = OBJECTS[objectName];
    const mutation = `update${capitalize(plural)}`;
    const result = await this.execute(
      `mutation CompareAndSet($filter: ${capitalize(singular)}FilterInput!, $data: ${capitalize(singular)}UpdateInput!) { ${mutation}(filter: $filter, data: $data) { id } }`,
      { filter: { id: { eq: id }, [versionField]: { eq: expectedVersion } }, data: patch },
      objectName,
    );

    return ((result[mutation] as unknown[] | null) ?? []).length === 1;
  }

  async searchRecords(objectName: CrmObjectName, field: string, text: string, limit: number) {
    const { plural, singular, selection } = OBJECTS[objectName];
    const data = await this.execute(
      `query SearchRecords($filter: ${capitalize(singular)}FilterInput, $first: Int) { ${plural}(filter: $filter, first: $first, orderBy: [{ createdAt: DescNullsLast }]) { edges { node { ${selection} } } } }`,
      { filter: field.split('.').reverse().reduce<Record<string, unknown>>((filter, key) => ({ [key]: filter }), { ilike: `%${text.replace(/[%_]/g, '')}%` }), first: limit },
    );
    const connection = data[plural] as { edges: { node: CrmRecord }[] } | null;

    return connection?.edges.map((edge) => edge.node) ?? [];
  }

  async deleteRecord(objectName: CrmObjectName, id: string) {
    const { singular } = OBJECTS[objectName];
    await this.execute(`mutation DeleteRecord($id: UUID!) { delete${capitalize(singular)}(id: $id) { id } }`, { id }, objectName);
  }

  async mergeRecords(objectName: 'company' | 'person', ids: string[], conflictPriorityIndex: number, dryRun: boolean) {
    const { plural, selection } = OBJECTS[objectName];
    const mutation = `merge${capitalize(plural)}`;
    const result = await this.execute(
      `mutation MergeRecords($ids: [UUID!]!, $conflictPriorityIndex: Int!, $dryRun: Boolean) { ${mutation}(ids: $ids, conflictPriorityIndex: $conflictPriorityIndex, dryRun: $dryRun) { ${selection} } }`,
      { ids, conflictPriorityIndex, dryRun },
    );

    return result[mutation] as CrmRecord;
  }
}
