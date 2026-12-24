import { fail, type CommandFailure } from 'src/domain/command-result';

import type { ActionField, ActionInput } from './vendor-action.types';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TEXT = 4000;

const readField = (field: ActionField, raw: unknown): { value?: string | number | boolean; problem?: string } => {
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) return field.isRequired ? { problem: `${field.label} is missing` } : {};

  switch (field.type) {
    case 'number': {
      const parsed = typeof raw === 'number' ? raw : Number(String(raw).replace(/,/g, ''));
      return Number.isFinite(parsed) && parsed >= 0 ? { value: parsed } : { problem: `${field.label} must be a number, zero or more` };
    }
    case 'boolean':
      return { value: raw === true || raw === 'true' || raw === 'yes' };
    case 'date': {
      const text = String(raw).trim().slice(0, 10);
      const isReal = ISO_DATE.test(text) && !Number.isNaN(Date.parse(text)) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);
      return isReal ? { value: text } : { problem: `${field.label} must be a date such as 2027-03-31` };
    }
    case 'select': {
      const text = String(raw).trim();
      return field.options?.some(([value]) => value === text) ? { value: text } : { problem: `${field.label} must be one of: ${field.options?.map(([, label]) => label).join(', ')}` };
    }
    case 'record':
      return UUID.test(String(raw)) ? { value: String(raw) } : { problem: `Choose ${field.label.toLowerCase()} from the list` };
    default: {
      const text = String(raw).trim();
      return text.length > (field.maxLength ?? MAX_TEXT) ? { problem: `${field.label} is too long` } : { value: text };
    }
  }
};

// Unknown inputs are refused, so a misspelt field is never silently lost.
export const parseActionInput = (fields: readonly ActionField[], raw: Record<string, unknown>): { ok: true; input: ActionInput } | CommandFailure => {
  const unknownNames = Object.keys(raw).filter((name) => !fields.some((field) => field.name === name));
  if (unknownNames.length > 0) return fail('VALIDATION_FAILED', `Not expected here: ${unknownNames.join(', ')}`);

  const input: ActionInput = {};
  const problems: string[] = [];
  for (const field of fields) {
    const { value, problem } = readField(field, raw[field.name]);
    if (problem !== undefined) problems.push(problem);
    if (value !== undefined) input[field.name] = value;
  }
  return problems.length > 0 ? fail('MISSING_REQUIRED_FIELDS', problems.join('; '), { problems }) : { ok: true, input };
};
