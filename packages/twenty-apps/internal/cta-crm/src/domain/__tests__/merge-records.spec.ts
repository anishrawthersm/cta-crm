import { beforeEach, describe, expect, it } from 'vitest';

import { mergeRecords } from '../merge-records.command';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

describe('mergeRecords', () => {
  let gateway: InMemoryCrmGateway;

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
  });

  it('merges companies, keeps links on the survivor and writes an audit with old identifiers', async () => {
    const survivor = gateway.seed('company', { name: 'Herbal Extracts LLC', gstin: null });
    const duplicate = gateway.seed('company', {
      name: 'Herbal Extracts L.L.C.',
      gstin: '29ABCDE1234F1Z5',
      domainName: { primaryLinkUrl: 'https://herbal.example.com' },
    });
    const enquiry = gateway.seed('enquiry', { name: 'Tulsi', buyerId: duplicate.id });

    const result = await mergeRecords(gateway, {
      objectName: 'company',
      recordIds: [survivor.id, duplicate.id],
      survivorId: survivor.id,
      actor: 'workspaceMember:anish',
      reason: 'IndiaMART duplicate',
    });

    expect(result).toMatchObject({ ok: true, survivorId: survivor.id, dryRun: false });
    expect(gateway.all('company')).toHaveLength(1);
    expect((await gateway.findRecord('company', survivor.id))?.gstin).toBe('29ABCDE1234F1Z5');
    expect((await gateway.findRecord('enquiry', enquiry.id))?.buyerId).toBe(survivor.id);
    expect(gateway.all('mergeAudit')[0]).toMatchObject({
      objectName: 'company',
      survivorId: survivor.id,
      mergedRecordIds: [duplicate.id],
      actor: 'workspaceMember:anish',
      preservedIdentifiers: [
        { id: survivor.id, name: 'Herbal Extracts LLC', domain: null, gstin: null },
        {
          id: duplicate.id,
          name: 'Herbal Extracts L.L.C.',
          domain: 'https://herbal.example.com',
          gstin: '29ABCDE1234F1Z5',
        },
      ],
    });
  });

  it('previews a dry run without changing anything', async () => {
    const first = gateway.seed('person', { name: { firstName: 'Ravi', lastName: 'K' } });
    const second = gateway.seed('person', {
      name: { firstName: 'Ravi', lastName: 'Kumar' },
      emails: { primaryEmail: 'ravi@example.com' },
    });

    const result = await mergeRecords(gateway, {
      objectName: 'person',
      recordIds: [first.id, second.id],
      survivorId: second.id,
      actor: 'a',
      dryRun: true,
    });

    expect(result).toMatchObject({ ok: true, dryRun: true, survivorId: second.id });
    expect(gateway.all('person')).toHaveLength(2);
    expect(gateway.all('mergeAudit')).toEqual([]);
  });

  it('validates input and escalates the excluded party', async () => {
    const company = gateway.seed('company', { name: 'A' });
    const excluded = gateway.seed('company', { name: 'S.A. Rawther Spices' });

    expect(
      await mergeRecords(gateway, { objectName: 'company', recordIds: [company.id, company.id], survivorId: company.id, actor: 'a' }),
    ).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(
      await mergeRecords(gateway, { objectName: 'company', recordIds: [company.id, 'missing'], survivorId: 'other', actor: 'a' }),
    ).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(
      await mergeRecords(gateway, { objectName: 'company', recordIds: [company.id, 'missing'], survivorId: company.id, actor: 'a' }),
    ).toMatchObject({ code: 'NOT_FOUND' });
    expect(
      await mergeRecords(gateway, { objectName: 'company', recordIds: [company.id, excluded.id], survivorId: company.id, actor: 'a' }),
    ).toMatchObject({ code: 'ESCALATION_REQUIRED' });
    expect(gateway.all('company')).toHaveLength(2);
  });
});
