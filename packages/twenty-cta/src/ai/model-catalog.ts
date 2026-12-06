import { z } from 'zod';

// INSTRUCTIONS.md §3: routine classification and summaries on Sonnet, drafting on Opus.
export const MODEL_ROLES = { routine: 'claude-sonnet-5-5', drafting: 'claude-opus-5-5' } as const;

export type ModelRole = keyof typeof MODEL_ROLES;

const modelPriceSchema = z.object({
  inputUsdPerMillionTokens: z.number().nonnegative(),
  outputUsdPerMillionTokens: z.number().nonnegative(),
  effectiveFrom: z.iso.date(),
  source: z.string().min(1),
});

export type ModelPrice = z.infer<typeof modelPriceSchema>;

const modelPricesSchema = z.record(z.string(), modelPriceSchema);

export type ModelPrices = z.infer<typeof modelPricesSchema>;

// Prices come from the operator (Anthropic's pricing page), never from code: a model without
// a configured price cannot run, so every call can be budgeted.
export const parseModelPrices = (raw: string | undefined): ModelPrices =>
  raw === undefined || raw.trim() === '' ? {} : modelPricesSchema.parse(JSON.parse(raw));

export const costUsd = (price: ModelPrice, inputTokens: number, outputTokens: number): number =>
  Math.round(
    ((inputTokens * price.inputUsdPerMillionTokens + outputTokens * price.outputUsdPerMillionTokens) / 1_000_000) *
      1_000_000,
  ) / 1_000_000;
