import type { CrmGateway } from './crm-gateway.type';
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
  // Returns the names of fields that must be set before this transition. Facts come from the policy's loadFacts.
  missingFields?: (record: Record<string, unknown>, input: TransitionInput, facts: Record<string, unknown>) => string[];
  patch?: (record: Record<string, unknown>, input: TransitionInput, now: Date) => Record<string, unknown>;
};

export type TransitionPolicy = {
  objectName: 'enquiry' | 'quotation' | 'opportunity' | 'serviceCase';
  stageField: string;
  versionField: string;
  // Bump whenever a rule changes; every transition records the version it ran under.
  rulesVersion: string;
  rules: readonly TransitionRule[];
  // For a stage that lives outside the select field (an opportunity's LOST): how to read it and write it.
  readStage?: (record: Record<string, unknown>) => string;
  writeStage?: (toStage: string) => Record<string, unknown>;
  // Related records a gate needs (e.g. quotations on a deal's enquiries), loaded before the rules run.
  loadFacts?: (gateway: CrmGateway, record: Record<string, unknown>) => Promise<Record<string, unknown>>;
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
