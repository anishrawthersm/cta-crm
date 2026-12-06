import { parseQuantityUnit, normaliseQuantityToKg } from './quantity';
import type { EnquiryClassification, EnquiryClassificationResult } from './enquiry-classifier';

export const AI_CONFIDENCE_THRESHOLD = 0.7;

const CLASSIFICATIONS: readonly EnquiryClassification[] = ['ENQUIRY', 'CM_ENQUIRY', 'QTY_UNSTATED', 'PORTAL_BROADCAST', 'NOISE', 'ESCALATE'];

type AiParse = {
  status: string;
  runId?: string;
  model?: string;
  promptVersion?: string;
  output?: {
    classification?: string;
    spec?: string | null;
    quantity?: number | null;
    unit?: string | null;
    destination?: string | null;
    confidence?: number;
    evidence?: string;
  };
};

const isAiParse = (value: unknown): value is AiParse =>
  value !== null && typeof value === 'object' && typeof (value as { status?: unknown }).status === 'string';

// Rules stay authoritative for safety: escalation is never downgraded and AI alone never
// drops an email as noise. A confident AI parse fills or corrects the remaining fields.
export const applyAiParse = (rules: EnquiryClassificationResult, aiParse: unknown): EnquiryClassificationResult => {
  if (!isAiParse(aiParse)) {
    return rules;
  }
  if (aiParse.status !== 'ok' || aiParse.output === undefined) {
    return { ...rules, reasons: [...rules.reasons, `AI not used (${aiParse.status})`] };
  }

  const output = aiParse.output;
  const confidence = output.confidence ?? 0;
  const trace = `AI ${aiParse.model ?? '?'} ${aiParse.promptVersion ?? '?'} run ${aiParse.runId ?? '?'}, confidence ${confidence}`;
  const aiClassification = CLASSIFICATIONS.find((classification) => classification === output.classification);

  if (rules.classification === 'ESCALATE' || rules.excludedParty) {
    return { ...rules, reasons: [...rules.reasons, `${trace}: ignored, rules escalated`] };
  }
  if (aiClassification === 'ESCALATE') {
    return { ...rules, classification: 'ESCALATE', reasons: [`${trace}: escalate ("${output.evidence ?? ''}")`, ...rules.reasons] };
  }
  if (confidence < AI_CONFIDENCE_THRESHOLD || aiClassification === undefined) {
    return { ...rules, reasons: [...rules.reasons, `${trace}: below threshold, rules kept`] };
  }

  const unit = output.unit ? parseQuantityUnit(output.unit) : undefined;
  const quantityKg = normaliseQuantityToKg(output.quantity ?? undefined, unit);
  const classification = aiClassification === 'NOISE' && rules.classification !== 'NOISE' ? rules.classification : aiClassification;

  return {
    ...rules,
    classification,
    ...(quantityKg === undefined || unit === undefined ? {} : { quantity: output.quantity as number, quantityUnit: unit, quantityKg }),
    ...(output.spec ? { productSpec: output.spec } : {}),
    ...(output.destination ? { destination: output.destination } : {}),
    reasons: [`${trace}: ${classification} ("${output.evidence ?? ''}")`, ...rules.reasons],
  };
};
