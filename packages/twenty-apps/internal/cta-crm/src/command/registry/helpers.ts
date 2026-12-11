import type { CommandResult } from 'src/domain/command-result';
import type { CrmObjectName, CrmRecord } from 'src/domain/crm-gateway.type';

import type { CommandContext, CommandOutcome, CommandPlan } from '../command.types';
import { recordLabel, resolveByName, resolveDeal, resolvePerson, type Resolution } from '../resolve-records';

export const formatInr = (amount: number) => `₹${Math.round(amount).toLocaleString('en-IN')}`;

export const money = (value: unknown): string => {
  const price = value as { amountMicros?: number | string; currencyCode?: string } | null | undefined;
  if (price?.amountMicros === undefined || price.amountMicros === null) return 'no price';
  const amount = Number(price.amountMicros) / 1_000_000;
  return price.currencyCode === 'INR' ? formatInr(amount) : `${price.currencyCode ?? ''} ${amount.toFixed(2)}`.trim();
};

export const listLines = (items: string[], empty: string) => (items.length === 0 ? empty : items.map((item) => `• ${item}`).join('\n'));

// Turns a resolution into a record, or the plan step that asks the owner to pick or explains.
export const pick = (resolution: Resolution, argument: string, what: string, phrase: string): { record: CrmRecord } | { plan: CommandPlan } => {
  if (resolution.kind === 'found') return { record: resolution.record };
  if (resolution.kind === 'many') {
    return { plan: { kind: 'ask', argument, question: `I found several ${what}s matching "${phrase}". Which one?`, options: resolution.options.map(recordLabel) } };
  }
  return { plan: { kind: 'refuse', message: `I couldn't find a ${what} called "${phrase}". Check the spelling, or add it first.` } };
};

export const findCompany = async (context: CommandContext, phrase: string, argument = 'company') =>
  pick(await resolveByName(context.gateway, 'company', phrase), argument, 'company', phrase);
export const findPerson = async (context: CommandContext, phrase: string, argument = 'person') =>
  pick(await resolvePerson(context.gateway, phrase), argument, 'contact', phrase);
export const findDeal = async (context: CommandContext, objectName: 'quotation' | 'enquiry', phrase: string, argument: string) =>
  pick(await resolveDeal(context.gateway, objectName, phrase), argument, objectName, phrase);
export const findNamed = async (context: CommandContext, objectName: CrmObjectName, phrase: string, argument: string, what: string, field = 'name') =>
  pick(await resolveByName(context.gateway, objectName, phrase, field), argument, what, phrase);

// Domain commands answer with CommandResult; the owner gets one plain sentence either way.
export const outcomeOf = <TData>(result: CommandResult<TData>, success: (data: TData) => CommandOutcome): CommandOutcome => {
  if (result.ok) return success(result);
  const missing = (result.details?.missingFields as string[] | undefined) ?? [];
  const plain: Record<string, string> = {
    VERSION_CONFLICT: 'Someone changed this record a moment ago. Ask me again and I will use the latest version.',
    ESCALATION_REQUIRED: 'This involves SA Rawther Spices, so I have passed it to Anish and done nothing.',
    NOT_FOUND: 'I could not find that record any more.',
  };
  return { message: plain[result.code] ?? (missing.length > 0 ? `Not done yet: first fill in ${missing.join(', ')}. ${result.message}` : `Not done: ${result.message}`) };
};
