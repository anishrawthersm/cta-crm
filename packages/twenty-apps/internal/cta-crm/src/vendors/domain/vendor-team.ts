import type { CrmGateway } from 'src/domain/crm-gateway.type';

import { textOf } from './record-values';

export const TEAM_ROLES = ['approver', 'quality', 'finance', 'buyer'] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];
export type VendorTeam = Record<TeamRole, readonly string[]>;

export const ROLE_LABELS: Record<TeamRole, string> = { approver: 'a vendor approver', quality: 'a quality reviewer', finance: 'a payment approver', buyer: 'a buyer' };

export type Actor = {
  // workspaceMember:<id>, or "system" for API keys and scheduled runs.
  id: string;
  name: string;
  email?: string;
  isPerson: boolean;
};

export const EMPTY_TEAM: VendorTeam = { approver: [], quality: [], finance: [], buyer: [] };

// Anything unreadable leaves the role empty, and an empty role approves nothing.
export const parseVendorTeam = (raw: string | undefined): VendorTeam => {
  try {
    const parsed = JSON.parse(raw === undefined || raw.trim() === '' ? '{}' : raw) as Record<string, unknown>;
    return Object.fromEntries(
      TEAM_ROLES.map((role) => [role, Array.isArray(parsed[role]) ? (parsed[role] as unknown[]).flatMap((email) => textOf(email)?.toLowerCase() ?? []) : []]),
    ) as unknown as VendorTeam;
  } catch {
    return EMPTY_TEAM;
  }
};

export const loadActor = async (gateway: CrmGateway, actorId: string): Promise<Actor> => {
  const memberId = /^workspaceMember:(.+)$/.exec(actorId)?.[1];
  const member = memberId === undefined ? undefined : await gateway.findRecord('workspaceMember', memberId);
  if (member === undefined) return { id: actorId, name: actorId === 'system' ? 'CRM' : actorId, isPerson: false };

  const name = member.name as { firstName?: string; lastName?: string } | undefined;
  const email = textOf(member.userEmail)?.toLowerCase();
  return { id: actorId, name: `${name?.firstName ?? ''} ${name?.lastName ?? ''}`.trim() || (email ?? actorId), ...(email === undefined ? {} : { email }), isPerson: true };
};

export const hasRole = (actor: Actor, team: VendorTeam, role: TeamRole) => actor.isPerson && actor.email !== undefined && team[role].includes(actor.email);

export const roleRefusal = (actor: Actor, team: VendorTeam, role: TeamRole): string | undefined => {
  if (team[role].length === 0) return `Nobody is set up as ${ROLE_LABELS[role]} yet. An administrator adds them in the CTA_VENDOR_TEAM setting`;
  if (!actor.isPerson) return `Only a person can do this, not an automatic account`;
  return hasRole(actor, team, role) ? undefined : `Only ${ROLE_LABELS[role]} can do this`;
};
