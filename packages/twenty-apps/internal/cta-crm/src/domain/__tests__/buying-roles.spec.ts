import { describe, expect, it } from 'vitest';

import { manageBuyingRole } from '../buying-roles';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

const NOW = new Date('2026-12-17T05:00:00Z');

const seeded = () => {
  const gateway = new InMemoryCrmGateway();
  gateway.seed('opportunity', { id: 'deal-bacopa', name: 'Bacopa 20% 2 t', stage: 'PROPOSAL' });
  gateway.seed('opportunity', { id: 'deal-ashwa', name: 'Ashwagandha 5% 1 t', stage: 'MEETING' });
  gateway.seed('person', { id: 'meera', name: { firstName: 'Meera', lastName: 'Iyer' } });
  gateway.seed('person', { id: 'tom', name: { firstName: 'Tom', lastName: 'Becker' } });
  gateway.seed('person', { id: 'lena', name: { firstName: 'Lena', lastName: 'Vogt' } });
  return gateway;
};

describe('buying roles on deals', () => {
  it('records who approves the COA and who signs the PO, and names the key roles still missing', async () => {
    const gateway = seeded();
    await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', personId: 'meera', role: 'TECHNICAL_QA', note: 'Checks the HPLC report', actor: 'workspaceMember:1' }, NOW);
    const result = await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', personId: 'tom', role: 'PROCUREMENT', actor: 'workspaceMember:1' }, NOW);

    expect(result).toMatchObject({ ok: true, outcome: 'assigned' });
    if (!result.ok) return;
    expect(result.committee.coaApprovers).toEqual(['Meera Iyer']);
    expect(result.committee.poSigners).toEqual(['Tom Becker']);
    expect(result.committee.missingRoles).toEqual(['DECISION_MAKER']);
    expect(result.committee.members.map((member) => `${member.person}: ${member.roleLabel}`)).toEqual(['Meera Iyer: Technical or QA (approves the COA)', 'Tom Becker: Procurement (signs the PO)']);
    expect(gateway.all('buyingRole').find((role) => role.personId === 'meera')).toMatchObject({
      name: 'Meera Iyer: Technical or QA (approves the COA)',
      roleKey: 'deal-bacopa:meera:TECHNICAL_QA',
      note: 'Checks the HPLC report',
      assignedBy: 'workspaceMember:1',
      assignedAt: NOW.toISOString(),
    });
  });

  it('lets one person hold different roles on different deals', async () => {
    const gateway = seeded();
    await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', personId: 'lena', role: 'DECISION_MAKER', actor: 'system' }, NOW);
    const ashwa = await manageBuyingRole(gateway, { opportunityId: 'deal-ashwa', personId: 'lena', role: 'FINANCE', actor: 'system' }, NOW);

    expect(ashwa.ok && ashwa.committee.members.map((member) => member.role)).toEqual(['FINANCE']);
    expect(gateway.all('buyingRole').map((role) => role.roleKey).sort()).toEqual(['deal-ashwa:lena:FINANCE', 'deal-bacopa:lena:DECISION_MAKER']);
  });

  it('falls back to the decision maker as PO signer when no one in procurement is named', async () => {
    const gateway = seeded();
    const result = await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', personId: 'lena', role: 'DECISION_MAKER', actor: 'system' }, NOW);

    expect(result.ok && result.committee.poSigners).toEqual(['Lena Vogt']);
    expect(result.ok && result.committee.missingRoles).toEqual(['TECHNICAL_QA', 'PROCUREMENT']);
  });

  it('records a role once however often it is sent', async () => {
    const gateway = seeded();
    await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', personId: 'meera', role: 'TECHNICAL_QA', actor: 'system' }, NOW);
    const again = await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', personId: 'meera', role: 'TECHNICAL_QA', actor: 'system' }, NOW);

    expect(again).toMatchObject({ ok: true, outcome: 'already_assigned' });
    expect(gateway.all('buyingRole')).toHaveLength(1);
  });

  it('removes a role and lists the deal without changing anything', async () => {
    const gateway = seeded();
    await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', personId: 'meera', role: 'TECHNICAL_QA', actor: 'system' }, NOW);
    const removed = await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', personId: 'meera', role: 'TECHNICAL_QA', remove: true, actor: 'system' }, NOW);
    const listed = await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', actor: 'system' }, NOW);

    expect(removed).toMatchObject({ ok: true, outcome: 'removed' });
    expect(listed).toMatchObject({ ok: true, outcome: 'listed', committee: { members: [], missingRoles: ['DECISION_MAKER', 'TECHNICAL_QA', 'PROCUREMENT'] } });
  });

  it('refuses an unknown role, a half-given assignment and unknown records with a reason', async () => {
    const gateway = seeded();

    expect(await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', personId: 'meera', role: 'SIGNATORY', actor: 'system' }, NOW)).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
    expect(await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', personId: 'meera', actor: 'system' }, NOW)).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', message: 'Give both personId and role' });
    expect(await manageBuyingRole(gateway, { opportunityId: 'nope', actor: 'system' }, NOW)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', personId: 'nope', role: 'USER', actor: 'system' }, NOW)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await manageBuyingRole(gateway, { opportunityId: 'deal-bacopa', personId: 'tom', role: 'USER', remove: true, actor: 'system' }, NOW)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(gateway.all('buyingRole')).toHaveLength(0);
  });
});
