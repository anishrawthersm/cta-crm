import { createHash } from 'node:crypto';

import type { CommandRisk } from './command.types';

// Spec R-8.3-3: a yes is bound to the exact arguments previewed, the state of the records the
// preview was built from, and an expiry. Anything different needs a fresh preview.
export type ApprovalBinding = { argumentsHash: string; revision: string; expiresAt: string };

export type ApprovalRefusal = 'APPROVAL_MISSING' | 'EXPIRED' | 'PROPOSAL_CHANGED' | 'RECORDS_CHANGED';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

// Key order must not change the hash, so objects are written with sorted keys.
export const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(([, inner]) => inner !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${canonicalJson(inner)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
};

export const hashCommandArguments = (command: string, args: unknown) => sha256(canonicalJson({ command, args: args ?? {} }));

// The preview names the records and values the change will touch, so planning again against
// changed records gives a different revision.
export const planRevision = (preview: string, risk: string) => sha256(`${risk}\n${preview}`).slice(0, 32);

export const isApprovalBinding = (value: unknown): value is ApprovalBinding =>
  value !== null && typeof value === 'object' &&
  ['argumentsHash', 'revision', 'expiresAt'].every((key) => typeof (value as Record<string, unknown>)[key] === 'string');

// Checked before planning again; the revision is compared after (see confirmById).
export const checkApproval = ({
  presented, stored, storedArgumentsHash, now,
}: {
  presented: ApprovalBinding | undefined;
  stored: ApprovalBinding | undefined;
  storedArgumentsHash: string;
  now: Date;
}): { ok: true; stored: ApprovalBinding } | { ok: false; reason: Exclude<ApprovalRefusal, 'RECORDS_CHANGED'> } => {
  if (stored === undefined) return { ok: false, reason: 'APPROVAL_MISSING' };
  if (new Date(stored.expiresAt) <= now) return { ok: false, reason: 'EXPIRED' };
  if (presented === undefined) return { ok: false, reason: 'APPROVAL_MISSING' };
  if (presented.expiresAt !== stored.expiresAt || presented.argumentsHash !== stored.argumentsHash || presented.revision !== stored.revision) return { ok: false, reason: 'PROPOSAL_CHANGED' };
  if (storedArgumentsHash !== stored.argumentsHash) return { ok: false, reason: 'PROPOSAL_CHANGED' };
  return { ok: true, stored };
};

const RISK_ORDER: readonly CommandRisk[] = ['read', 'write', 'external'];

// CTA_COMMAND_ACTOR_LIMITS: the highest risk each actor may carry out, e.g.
// {"system":"write","workspaceMember:<id>":"read"}. Actors not listed may do everything.
export type CommandPermissions = Record<string, CommandRisk>;

export const readCommandPermissions = (raw: string | undefined): CommandPermissions => {
  try {
    const parsed = JSON.parse(raw ?? '{}') as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, CommandRisk] => RISK_ORDER.includes(entry[1] as CommandRisk)));
  } catch {
    return {};
  }
};

export const isCommandPermitted = (permissions: CommandPermissions | undefined, actor: string, risk: CommandRisk) => {
  const limit = permissions?.[actor];
  return limit === undefined || RISK_ORDER.indexOf(risk) <= RISK_ORDER.indexOf(limit);
};
