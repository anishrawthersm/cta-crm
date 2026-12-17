import { fail, type CommandResult } from './command-result';
import { DuplicateRecordError, type CrmGateway, type CrmRecord } from './crm-gateway.type';
import { CONVERTIBLE_ENQUIRY_STATUSES, ENQUIRY_TRANSITION_POLICY } from './enquiry-transitions';
import { ESCALATION_CONTACT, findExcludedPartyMatch } from './excluded-parties';

export type ConvertEnquiryInput = {
  enquiryId: string;
  expectedVersion: number;
  actor: string;
  createOpportunity?: boolean;
  opportunityName?: string;
  newBuyer?: { name: string };
  newContact?: { firstName: string; lastName: string; email?: string };
};

export type ConvertEnquiryData = {
  enquiryId: string;
  companyId: string;
  contactId: string | null;
  opportunityId: string | null;
  alreadyConverted: boolean;
};

const asId = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

const alreadyConverted = (enquiry: CrmRecord): CommandResult<ConvertEnquiryData> => ({
  ok: true,
  enquiryId: enquiry.id,
  companyId: asId(enquiry.buyerId) ?? '',
  contactId: asId(enquiry.contactId),
  opportunityId: asId(enquiry.opportunityId),
  alreadyConverted: true,
});

const resolveBuyer = async (
  gateway: CrmGateway,
  enquiry: CrmRecord,
  input: ConvertEnquiryInput,
): Promise<CrmRecord | undefined> => {
  const linkedBuyerId = asId(enquiry.buyerId);

  if (linkedBuyerId !== null) {
    return gateway.findRecord('company', linkedBuyerId);
  }
  if (input.newBuyer === undefined) {
    return undefined;
  }

  const name = input.newBuyer.name.trim();
  const existing = await gateway.findOneBy('company', 'name', name);

  return (
    existing ??
    createOrFindExisting(
      () => gateway.createRecord('company', { name, partyType: 'BUYER', partySource: enquiry.source ?? null }),
      () => gateway.findOneBy('company', 'name', name),
    )
  );
};

// A concurrent conversion may create the same company or contact first; reuse it.
const createOrFindExisting = async (
  create: () => Promise<CrmRecord>,
  findExisting: () => Promise<CrmRecord | undefined>,
): Promise<CrmRecord> => {
  try {
    return await create();
  } catch (error) {
    const existing = error instanceof DuplicateRecordError ? await findExisting() : undefined;

    if (existing === undefined) {
      throw error;
    }

    return existing;
  }
};

const resolveContactId = async (
  gateway: CrmGateway,
  enquiry: CrmRecord,
  companyId: string,
  input: ConvertEnquiryInput,
): Promise<string | null> => {
  const linkedContactId = asId(enquiry.contactId);

  if (linkedContactId !== null || input.newContact === undefined) {
    return linkedContactId;
  }

  const email = input.newContact.email?.trim().toLowerCase();
  const existing =
    email === undefined ? undefined : await gateway.findOneBy('person', 'emails.primaryEmail', email);

  if (existing !== undefined) {
    return existing.id;
  }

  const created = await createOrFindExisting(
    () =>
      gateway.createRecord('person', {
        name: { firstName: input.newContact?.firstName, lastName: input.newContact?.lastName },
        ...(email === undefined ? {} : { emails: { primaryEmail: email } }),
        companyId,
      }),
    async () => (email === undefined ? undefined : gateway.findOneBy('person', 'emails.primaryEmail', email)),
  );

  return created.id;
};

// The opportunity's unique sourceEnquiryKey makes a concurrent or repeated conversion
// converge on one opportunity; the version check on the enquiry makes it flip once.
const resolveOpportunityId = async (
  gateway: CrmGateway,
  enquiry: CrmRecord,
  companyId: string,
  contactId: string | null,
  input: ConvertEnquiryInput,
): Promise<string | null> => {
  if (input.createOpportunity === false) {
    return null;
  }

  try {
    const created = await gateway.createRecord('opportunity', {
      name: input.opportunityName ?? String(enquiry.name ?? 'Enquiry'),
      sourceEnquiryKey: enquiry.id,
      companyId,
      pointOfContactId: contactId,
      stage: 'NEW',
      ...(typeof enquiry.assignedTo === 'string' && enquiry.assignedTo.trim() !== '' ? { salesOwner: enquiry.assignedTo.trim() } : {}),
    });

    return created.id;
  } catch (error) {
    if (!(error instanceof DuplicateRecordError)) {
      throw error;
    }
    const existing = await gateway.findOneBy('opportunity', 'sourceEnquiryKey', enquiry.id);

    return existing?.id ?? null;
  }
};

export const convertEnquiry = async (
  gateway: CrmGateway,
  input: ConvertEnquiryInput,
  now: Date = new Date(),
): Promise<CommandResult<ConvertEnquiryData>> => {
  const enquiry = await gateway.findRecord('enquiry', input.enquiryId);

  if (enquiry === undefined) {
    return fail('NOT_FOUND', `Enquiry ${input.enquiryId} not found`);
  }
  if (enquiry.status === 'CONVERTED') {
    return alreadyConverted(enquiry);
  }

  const currentVersion = Number(enquiry.stageVersion ?? 1);

  if (currentVersion !== input.expectedVersion) {
    return fail('VERSION_CONFLICT', 'The enquiry changed since it was loaded; reload and retry', {
      currentVersion,
    });
  }
  if (!CONVERTIBLE_ENQUIRY_STATUSES.includes(String(enquiry.status))) {
    return fail('TRANSITION_NOT_ALLOWED', `An enquiry in ${String(enquiry.status)} cannot be converted`);
  }

  const buyer = await resolveBuyer(gateway, enquiry, input);

  if (buyer === undefined) {
    return fail('VALIDATION_FAILED', 'Link a buyer company or pass newBuyer before converting');
  }

  const excludedMatch = findExcludedPartyMatch([
    String(buyer.name ?? ''),
    String(enquiry.name ?? ''),
    input.newBuyer?.name,
  ]);

  if (excludedMatch !== undefined) {
    return fail('ESCALATION_REQUIRED', `This enquiry must be escalated to ${ESCALATION_CONTACT}; it was not converted`);
  }

  const contactId = await resolveContactId(gateway, enquiry, buyer.id, input);
  const opportunityId = await resolveOpportunityId(gateway, enquiry, buyer.id, contactId, input);
  const flipped = await gateway.compareAndSetRecord('enquiry', enquiry.id, 'stageVersion', currentVersion, {
    status: 'CONVERTED',
    convertedAt: now.toISOString(),
    buyerId: buyer.id,
    contactId,
    opportunityId,
    stageVersion: currentVersion + 1,
  });

  if (!flipped) {
    const reloaded = await gateway.findRecord('enquiry', enquiry.id);

    return reloaded?.status === 'CONVERTED'
      ? alreadyConverted(reloaded)
      : fail('VERSION_CONFLICT', 'Another change won the race; reload and retry');
  }

  await gateway.createRecord('stageTransition', {
    name: `enquiry ${String(enquiry.status)} → CONVERTED`,
    objectName: 'enquiry',
    recordId: enquiry.id,
    fromStage: String(enquiry.status),
    toStage: 'CONVERTED',
    versionBefore: currentVersion,
    rulesVersion: ENQUIRY_TRANSITION_POLICY.rulesVersion,
    actor: input.actor,
    reason: null,
    transitionedAt: now.toISOString(),
  });

  return {
    ok: true,
    enquiryId: enquiry.id,
    companyId: buyer.id,
    contactId,
    opportunityId,
    alreadyConverted: false,
  };
};
