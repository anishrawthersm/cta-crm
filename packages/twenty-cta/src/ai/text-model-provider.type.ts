export type TextGenerationRequest = {
  model: string;
  system: string;
  userContent: string;
  maxOutputTokens: number;
  // Images (image/jpeg, image/png, image/webp) and PDFs for document reading tasks.
  attachments?: ModelAttachment[];
};

export type ModelAttachment = { mediaType: string; dataBase64: string };

export type TextGenerationResult = {
  text: string;
  inputTokens: number;
  outputTokens: number;
  providerRequestId: string | undefined;
  stopReason: string | undefined;
};

export type ProviderErrorKind = 'transient' | 'terminal' | 'refusal';

export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    readonly code: string,
    message: string,
    readonly usage?: { inputTokens: number; outputTokens: number },
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export type TextModelProvider = {
  providerKey: string;
  generate(request: TextGenerationRequest): Promise<TextGenerationResult>;
};
