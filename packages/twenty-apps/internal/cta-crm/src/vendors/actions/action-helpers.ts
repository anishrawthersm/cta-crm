import { fail, type CommandFailure } from 'src/domain/command-result';
import type { CrmGateway, CrmRecord } from 'src/domain/crm-gateway.type';
import { indiaDate } from 'src/domain/product-documents';


import type { ActionContext, ActionField, ActionInput } from './vendor-action.types';

export const invalid = (message: string, details?: Record<string, unknown>) => fail('VALIDATION_FAILED', message, details);
export const isFailure = (value: unknown): value is CommandFailure => value !== null && typeof value === 'object' && (value as { ok?: unknown }).ok === false;

export const text = (input: ActionInput, name: string) => (typeof input[name] === 'string' ? (input[name] as string) : undefined);
export const amount = (input: ActionInput, name: string) => (typeof input[name] === 'number' ? (input[name] as number) : undefined);
export const required = (input: ActionInput, name: string) => String(input[name] ?? '');

export const today = (context: ActionContext) => indiaDate(context.now);

// The people who asked for something, or prepared it, never decide on it.
export const samePersonRefusal = (context: ActionContext, earlier: readonly unknown[], what: string): CommandFailure | undefined =>
  earlier.includes(context.actor.id) ? fail('NOT_PERMITTED', `You ${what}, so someone else must decide`) : undefined;

export const requireRecord = async (gateway: CrmGateway, objectName: Parameters<CrmGateway['findRecord']>[0], id: unknown, what: string): Promise<CrmRecord | CommandFailure> => {
  const record = typeof id === 'string' && id !== '' ? await gateway.findRecord(objectName, id) : undefined;
  return record ?? fail('NOT_FOUND', `${what} not found`);
};

export const reasonField = (label = 'Reason'): ActionField => ({ name: 'reason', label, type: 'longText', isRequired: true });
export const noteField = (label = 'Note'): ActionField => ({ name: 'note', label, type: 'longText' });
export const vendorField: ActionField = { name: 'vendorId', label: 'Vendor', type: 'record', target: 'vendor', isRequired: true };
export const productField: ActionField = { name: 'productId', label: 'Product', type: 'record', target: 'product', isRequired: true };


