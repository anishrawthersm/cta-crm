import { createHash } from 'node:crypto';

// Seller sequences (spec §2.3): steps run in order, a branch may only jump forward, so a
// sequence can never loop. Published versions are frozen by hash; enrollments pin one version.
export type SequenceStep =
  | { id: string; type: 'email'; subject: string; body: string; purpose: 'marketing' | 'service' }
  | { id: string; type: 'task'; title: string }
  | { id: string; type: 'wait'; businessDays: number }
  | { id: string; type: 'branch'; condition: 'replied' | 'has_open_quotation'; thenStepId: string; elseStepId: string };

export const MAX_SEQUENCE_STEPS = 20;
export const MERGE_FIELDS = ['firstName', 'companyName'] as const;

export const sequenceSpecHash = (steps: unknown): string => createHash('sha256').update(JSON.stringify(steps ?? null)).digest('hex');

const mergeFieldsIn = (text: string) => [...text.matchAll(/\{\{\s*([A-Za-z]+)\s*\}\}/g)].map((match) => match[1] as string);

export const validateSequenceSteps = (raw: unknown): { ok: true; steps: SequenceStep[] } | { ok: false; errors: string[] } => {
  const errors: string[] = [];
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, errors: ['steps must be a non-empty list'] };
  if (raw.length > MAX_SEQUENCE_STEPS) errors.push(`at most ${MAX_SEQUENCE_STEPS} steps`);

  const steps = raw as SequenceStep[];
  const position = new Map(steps.map((step, index) => [step?.id, index]));
  if (position.size !== steps.length) errors.push('step ids must be unique');

  steps.forEach((step, index) => {
    const at = `step ${index + 1}`;
    if (typeof step?.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(step.id)) errors.push(`${at}: id must be lowercase letters, digits or dashes`);
    switch (step?.type) {
      case 'email':
        if (!step.subject?.trim() || !step.body?.trim()) errors.push(`${at}: email needs a subject and a body`);
        if (step.purpose !== 'marketing' && step.purpose !== 'service') errors.push(`${at}: purpose must be marketing or service`);
        for (const field of mergeFieldsIn(`${step.subject ?? ''} ${step.body ?? ''}`)) {
          if (!(MERGE_FIELDS as readonly string[]).includes(field)) errors.push(`${at}: unknown merge field {{${field}}}`);
        }
        break;
      case 'task':
        if (!step.title?.trim()) errors.push(`${at}: task needs a title`);
        break;
      case 'wait':
        if (!Number.isInteger(step.businessDays) || step.businessDays < 1 || step.businessDays > 60) errors.push(`${at}: wait must be 1–60 business days`);
        break;
      case 'branch':
        for (const target of [step.thenStepId, step.elseStepId]) {
          const targetIndex = position.get(target);
          if (targetIndex === undefined) errors.push(`${at}: branch target ${String(target)} does not exist`);
          else if (targetIndex <= index) errors.push(`${at}: branch may only jump forward (no loops)`);
        }
        break;
      default:
        errors.push(`${at}: unknown step type`);
    }
  });

  return errors.length === 0 ? { ok: true, steps } : { ok: false, errors };
};

export const renderMergeFields = (text: string, values: Record<(typeof MERGE_FIELDS)[number], string>) =>
  text.replace(/\{\{\s*([A-Za-z]+)\s*\}\}/g, (_match, field: string) => values[field as (typeof MERGE_FIELDS)[number]] ?? '');
