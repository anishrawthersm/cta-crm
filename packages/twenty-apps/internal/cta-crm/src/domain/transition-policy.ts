import type { QuotePolicySettings } from './quote-approval-threshold';

export type TransitionInput = {
  actor?: string;
  // Workspace settings some rules depend on; rules fall back to their safe defaults when absent.
  settings?: QuotePolicySettings;
  reason?: string;
  fields?: Record<string, unknown>;
};

export type TransitionRule = {
  from: readonly string[];
  to: string;
  // Returns the names of fields that must be set before this transition.
  missingFields?: (record: Record<string, unknown>, input: TransitionInput) => string[];
  patch?: (record: Record<string, unknown>, input: TransitionInput, now: Date) => Record<string, unknown>;
};

export type TransitionPolicy = {
  objectName: 'enquiry' | 'quotation' | 'opportunity' | 'serviceCase';
  stageField: string;
  versionField: string;
  // Bump whenever a rule changes; every transition records the version it ran under.
  rulesVersion: string;
  rules: readonly TransitionRule[];
};

export const findTransitionRule = (
  policy: TransitionPolicy,
  fromStage: string,
  toStage: string,
): TransitionRule | undefined =>
  policy.rules.find((rule) => rule.to === toStage && rule.from.includes(fromStage));

export const isBlank = (value: unknown): boolean =>
  value === null ||
  value === undefined ||
  (typeof value === 'string' && value.trim().length === 0);

export const requireFields = (
  record: Record<string, unknown>,
  names: readonly string[],
): string[] => names.filter((name) => isBlank(record[name]));
