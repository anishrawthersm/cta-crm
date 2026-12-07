import type { z } from 'zod';

import type { ModelRole } from './model-catalog.js';
import type { ModelAttachment } from './text-model-provider.type.js';

export type AiTask<TInput, TOutput> = {
  key: string;
  promptVersion: string;
  modelRole: ModelRole;
  maxOutputTokens: number;
  outputSchema: z.ZodType<TOutput>;
  buildPrompt(input: TInput): { system: string; userContent: string; attachments?: ModelAttachment[] };
  // Values checked for the excluded party before anything is sent to a model.
  excludedPartyFields(input: TInput): ReadonlyArray<string | null | undefined>;
};
