import type { z } from 'zod';

import type { ModelRole } from './model-catalog.js';

export type AiTask<TInput, TOutput> = {
  key: string;
  promptVersion: string;
  modelRole: ModelRole;
  maxOutputTokens: number;
  outputSchema: z.ZodType<TOutput>;
  buildPrompt(input: TInput): { system: string; userContent: string };
  // Values checked for the excluded party before anything is sent to a model.
  excludedPartyFields(input: TInput): ReadonlyArray<string | null | undefined>;
};
