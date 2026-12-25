import { fail, type CommandResult } from './command-result';
import { DuplicateRecordError, type CrmGateway, type CrmRecord } from './crm-gateway.type';
import { BUYING_ROLES, type BuyingRole } from './crm-values';

// Spec R-2.2-4 buying roles: one row per deal, person and role, so a person can approve the COA
// on one deal and sign the PO on another.

const ROLE_VALUES: readonly string[] = BUYING_ROLES.map(([value]) => value);
const ROLE_LABELS = Object.fromEntries(BUYING_ROLES.map(([value, label]) => [value, label])) as Record<BuyingRole, string>;
// A bulk extract order needs someone to decide, someone to pass the COA and someone to raise the PO.
export const KEY_BUYING_ROLES: readonly BuyingRole[] = ['DECISION_MAKER', 'TECHNICAL_QA', 'PROCUREMENT'];

export const buyingRoleKey = (opportunityId: string, personId: string, role: string) => `${opportunityId}:${personId}:${role}`;

const personName = (person: CrmRecord | undefined, fallback: string) => {
  const name = person?.name as { firstName?: string; lastName?: string } | undefined;
  const full = [name?.firstName, name?.lastName].filter((part) => typeof part === 'string' && part.trim() !== '').join(' ');
  return full === '' ? fallback : full;
};

export type BuyingCommittee = {
  opportunityId: string;
  members: { buyingRoleId: string; personId: string; person: string; role: string; roleLabel: string; note: string | null }[];
  coaApprovers: string[];
  poSigners: string[];
  missingRoles: BuyingRole[];
};

// PO signers are procurement, or the decision maker when no one in procurement is named.
export const buildBuyingCommittee = (opportunityId: string, roles: readonly CrmRecord[], people: readonly CrmRecord[]): BuyingCommittee => {
  const members = roles
    .filter((role) => role.opportunityId === opportunityId)
    .map((role) => {
      const personId = String(role.personId ?? '');
      return {
        buyingRoleId: role.id,
        personId,
        person: personName(people.find((person) => person.id === personId), personId),
        role: String(role.roleOnDeal),
        roleLabel: ROLE_LABELS[role.roleOnDeal as BuyingRole] ?? String(role.roleOnDeal),
        note: typeof role.note === 'string' && role.note.trim() !== '' ? role.note.trim() : null,
      };
    })
    .sort((left, right) => ROLE_VALUES.indexOf(left.role) - ROLE_VALUES.indexOf(right.role) || left.person.localeCompare(right.person));
  const holding = (role: BuyingRole) => members.filter((member) => member.role === role).map((member) => member.person);
  const procurement = holding('PROCUREMENT');

  return {
    opportunityId,
    members,
    coaApprovers: holding('TECHNICAL_QA'),
    poSigners: procurement.length > 0 ? procurement : holding('DECISION_MAKER'),
    missingRoles: KEY_BUYING_ROLES.filter((role) => holding(role).length === 0),
  };
};

export type BuyingRoleInput = { opportunityId: string; personId?: string; role?: string; note?: string; remove?: boolean; actor: string };

export const manageBuyingRole = async (
  gateway: CrmGateway,
  input: BuyingRoleInput,
  now: Date = new Date(),
): Promise<CommandResult<{ outcome: 'assigned' | 'already_assigned' | 'removed' | 'listed'; committee: BuyingCommittee }>> => {
  const deal = await gateway.findRecord('opportunity', input.opportunityId);
  if (deal === undefined) return fail('NOT_FOUND', `opportunity ${input.opportunityId} not found`);

  let outcome: 'assigned' | 'already_assigned' | 'removed' | 'listed' = 'listed';
  if (input.personId !== undefined || input.role !== undefined) {
    if (input.personId === undefined || input.role === undefined) return fail('VALIDATION_FAILED', 'Give both personId and role');
    if (!ROLE_VALUES.includes(input.role)) return fail('VALIDATION_FAILED', `Role must be one of ${ROLE_VALUES.join(', ')}`);
    const person = await gateway.findRecord('person', input.personId);
    if (person === undefined) return fail('NOT_FOUND', `person ${input.personId} not found`);

    const roleKey = buyingRoleKey(deal.id, person.id, input.role);
    const existing = await gateway.findOneBy('buyingRole', 'roleKey', roleKey);
    if (input.remove === true) {
      if (existing === undefined) return fail('NOT_FOUND', `${personName(person, person.id)} does not hold that role on this deal`);
      await gateway.deleteRecord('buyingRole', existing.id);
      outcome = 'removed';
    } else if (existing !== undefined) {
      outcome = 'already_assigned';
    } else {
      try {
        await gateway.createRecord('buyingRole', {
          name: `${personName(person, person.id)}: ${ROLE_LABELS[input.role as BuyingRole]}`,
          roleOnDeal: input.role,
          roleKey,
          note: input.note?.trim() || null,
          opportunityId: deal.id,
          personId: person.id,
          assignedBy: input.actor,
          assignedAt: now.toISOString(),
        });
        outcome = 'assigned';
      } catch (error) {
        // A parallel request recorded the same role first.
        if (!(error instanceof DuplicateRecordError)) throw error;
        outcome = 'already_assigned';
      }
    }
  }

  const roles = await gateway.listRecordsWhere('buyingRole', { opportunityId: { eq: deal.id } }, 200);
  const people = await gateway.findRecords('person', [...new Set(roles.map((role) => String(role.personId ?? '')).filter((id) => id !== ''))]);
  return { ok: true, outcome, committee: buildBuyingCommittee(deal.id, roles, people) };
};
