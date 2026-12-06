import { beforeEach, describe, expect, it } from 'vitest';

import { convertEnquiry } from '../convert-enquiry.command';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

describe('convertEnquiry', () => {
  let gateway: InMemoryCrmGateway;

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
  });

  const seedEnquiry = (overrides: Record<string, unknown> = {}) =>
    gateway.seed('enquiry', {
      name: 'Bacopa 20% – 500 kg CIF Hamburg',
      status: 'QUALIFIED',
      stageVersion: 3,
      source: 'INDIAMART',
      ...overrides,
    });

  it('creates buyer, contact and one opportunity, then marks the enquiry converted', async () => {
    const enquiry = seedEnquiry();

    const result = await convertEnquiry(gateway, {
      enquiryId: enquiry.id,
      expectedVersion: 3,
      actor: 'workspaceMember:anish',
      newBuyer: { name: 'Hamburg Botanicals GmbH' },
      newContact: { firstName: 'Lena', lastName: 'Kraus', email: 'Lena@Example.com' },
    });

    expect(result).toMatchObject({ ok: true, alreadyConverted: false });
    expect(gateway.all('company')).toEqual([
      expect.objectContaining({ name: 'Hamburg Botanicals GmbH', partyType: 'BUYER', partySource: 'INDIAMART' }),
    ]);
    expect(gateway.all('person')[0]).toMatchObject({ emails: { primaryEmail: 'lena@example.com' } });
    expect(gateway.all('opportunity')).toEqual([
      expect.objectContaining({ sourceEnquiryKey: enquiry.id, stage: 'NEW' }),
    ]);
    expect(await gateway.findRecord('enquiry', enquiry.id)).toMatchObject({
      status: 'CONVERTED',
      stageVersion: 4,
      opportunityId: gateway.all('opportunity')[0]?.id,
    });
    expect(gateway.all('stageTransition')[0]).toMatchObject({ fromStage: 'QUALIFIED', toStage: 'CONVERTED' });
  });

  it('returns the original outcome when the conversion is repeated', async () => {
    const company = gateway.seed('company', { name: 'Existing Buyer' });
    const enquiry = seedEnquiry({ buyerId: company.id });
    const first = await convertEnquiry(gateway, { enquiryId: enquiry.id, expectedVersion: 3, actor: 'a' });
    const second = await convertEnquiry(gateway, { enquiryId: enquiry.id, expectedVersion: 3, actor: 'a' });

    expect(second).toMatchObject({ ok: true, alreadyConverted: true });
    expect(second.ok && first.ok && second.opportunityId).toBe(first.ok && first.opportunityId);
    expect(gateway.all('opportunity')).toHaveLength(1);
    expect(gateway.all('stageTransition')).toHaveLength(1);
  });

  it('converges on one opportunity when two conversions race', async () => {
    const company = gateway.seed('company', { name: 'Race Buyer' });
    const enquiry = seedEnquiry({ buyerId: company.id });

    const results = await Promise.all([
      convertEnquiry(gateway, { enquiryId: enquiry.id, expectedVersion: 3, actor: 'a' }),
      convertEnquiry(gateway, { enquiryId: enquiry.id, expectedVersion: 3, actor: 'b' }),
    ]);

    expect(gateway.all('opportunity')).toHaveLength(1);
    expect(results.map((result) => result.ok && result.alreadyConverted).sort()).toEqual([false, true]);
    expect(gateway.all('stageTransition')).toHaveLength(1);
  });

  it('reuses a contact created by a concurrent conversion', async () => {
    const enquiry = seedEnquiry();
    const createRecord = gateway.createRecord.bind(gateway);
    // The competing conversion creates the same person just before ours does.
    gateway.createRecord = async (objectName, data) => {
      if (objectName === 'person' && gateway.all('person').length === 0) {
        await createRecord('person', { ...data, name: { firstName: 'Other', lastName: 'Run' } });
      }
      return createRecord(objectName, data);
    };

    const result = await convertEnquiry(gateway, {
      enquiryId: enquiry.id,
      expectedVersion: 3,
      actor: 'a',
      newBuyer: { name: 'Race Buyer GmbH' },
      newContact: { firstName: 'Lena', lastName: 'Kraus', email: 'lena@example.com' },
    });

    expect(result).toMatchObject({ ok: true, contactId: gateway.all('person')[0]?.id });
    expect(gateway.all('person')).toHaveLength(1);
  });

  it('links an existing company by name instead of creating a duplicate', async () => {
    const company = gateway.seed('company', { name: 'Hamburg Botanicals GmbH' });
    const enquiry = seedEnquiry();

    const result = await convertEnquiry(gateway, {
      enquiryId: enquiry.id,
      expectedVersion: 3,
      actor: 'a',
      newBuyer: { name: ' Hamburg Botanicals GmbH ' },
      createOpportunity: false,
    });

    expect(result).toMatchObject({ ok: true, companyId: company.id, opportunityId: null });
    expect(gateway.all('company')).toHaveLength(1);
  });

  it('refuses stale versions, unconvertible statuses and missing buyers', async () => {
    const stale = seedEnquiry();
    const disqualified = seedEnquiry({ status: 'DISQUALIFIED' });
    const noBuyer = seedEnquiry();

    expect(await convertEnquiry(gateway, { enquiryId: stale.id, expectedVersion: 2, actor: 'a' })).toMatchObject({
      code: 'VERSION_CONFLICT',
    });
    expect(
      await convertEnquiry(gateway, { enquiryId: disqualified.id, expectedVersion: 3, actor: 'a' }),
    ).toMatchObject({ code: 'TRANSITION_NOT_ALLOWED' });
    expect(await convertEnquiry(gateway, { enquiryId: noBuyer.id, expectedVersion: 3, actor: 'a' })).toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    expect(gateway.all('opportunity')).toEqual([]);
  });

  it('escalates instead of converting anything about the excluded party', async () => {
    const company = gateway.seed('company', { name: 'SA Rawther Spices P Ltd' });
    const enquiry = seedEnquiry({ buyerId: company.id });

    const result = await convertEnquiry(gateway, { enquiryId: enquiry.id, expectedVersion: 3, actor: 'a' });

    expect(result).toMatchObject({ ok: false, code: 'ESCALATION_REQUIRED' });
    expect(gateway.all('opportunity')).toEqual([]);
    expect((await gateway.findRecord('enquiry', enquiry.id))?.status).toBe('QUALIFIED');
  });
});
