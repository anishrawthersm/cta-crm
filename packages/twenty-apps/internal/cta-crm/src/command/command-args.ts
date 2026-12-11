import type { ArgumentSpec, CommandArgs, CommandDefinition } from './command.types';

// JSON Schema for the LLM tool list and for Twenty's tool trigger.
export const toJsonSchema = (args: readonly ArgumentSpec[]) => ({
  type: 'object',
  properties: Object.fromEntries(
    args.map((arg) => [arg.name, { type: arg.type === 'enum' ? 'string' : arg.type, description: arg.description, ...(arg.values === undefined ? {} : { enum: arg.values }) }]),
  ),
  required: args.filter((arg) => arg.required).map((arg) => arg.name),
  additionalProperties: false,
});

export type ArgumentCheck = { ok: true; args: CommandArgs } | { ok: false; argument: string; question: string; options?: string[] };

const parseNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/[₹$€,\s]/g, '').replace(/^rs\.?/i, '');
  // Indian shorthand: "5 lakh", "2.5L", "1 crore".
  const lakh = /^(\d+(?:\.\d+)?)(l|lakh|lakhs)$/i.exec(cleaned);
  if (lakh) return Number(lakh[1]) * 100_000;
  const crore = /^(\d+(?:\.\d+)?)(cr|crore|crores)$/i.exec(cleaned);
  if (crore) return Number(crore[1]) * 10_000_000;
  const number = Number(cleaned);
  return cleaned !== '' && Number.isFinite(number) ? number : undefined;
};

// Re-validates whatever the planner produced (model or rules) against the command's own spec.
// Unknown keys are dropped; the first missing required value becomes one question.
export const checkArguments = (definition: CommandDefinition, raw: Record<string, unknown>): ArgumentCheck => {
  const args: CommandArgs = {};

  for (const spec of definition.args) {
    const value = raw[spec.name];
    if (value === undefined || value === null || value === '') continue;

    if (spec.type === 'number') {
      const number = parseNumber(value);
      if (number === undefined) return { ok: false, argument: spec.name, question: spec.question ?? `What is the ${spec.name}? (a number)` };
      args[spec.name] = number;
    } else if (spec.type === 'enum') {
      const match = spec.values?.find((option) => option.toLowerCase() === String(value).trim().toLowerCase());
      if (match === undefined) return { ok: false, argument: spec.name, question: spec.question ?? `Which ${spec.name}?`, options: [...(spec.values ?? [])] };
      args[spec.name] = match;
    } else {
      args[spec.name] = String(value).trim().slice(0, 500);
    }
  }

  const missing = definition.args.find((spec) => spec.required && args[spec.name] === undefined);
  return missing === undefined
    ? { ok: true, args }
    : { ok: false, argument: missing.name, question: missing.question ?? `What is the ${missing.name}?`, ...(missing.values === undefined ? {} : { options: [...missing.values] }) };
};
