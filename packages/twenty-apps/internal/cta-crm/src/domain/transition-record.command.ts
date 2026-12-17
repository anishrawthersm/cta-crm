import { fail, type CommandResult } from './command-result';
import type { CrmGateway } from './crm-gateway.type';
import { findTransitionRule, type TransitionInput, type TransitionPolicy } from './transition-policy';

export type TransitionRecordInput = TransitionInput & {
  recordId: string;
  toStage: string;
  expectedVersion: number;
  actor: string;
};

export type TransitionRecordData = {
  recordId: string;
  fromStage: string;
  toStage: string;
  version: number;
  stageTransitionId: string;
};

export const transitionRecord = async (
  gateway: CrmGateway,
  policy: TransitionPolicy,
  input: TransitionRecordInput,
  now: Date = new Date(),
): Promise<CommandResult<TransitionRecordData>> => {
  const record = await gateway.findRecord(policy.objectName, input.recordId);

  if (record === undefined) {
    return fail('NOT_FOUND', `${policy.objectName} ${input.recordId} not found`);
  }

  const fromStage = policy.readStage?.(record) ?? String(record[policy.stageField] ?? '');
  const currentVersion = Number(record[policy.versionField] ?? 1);

  if (currentVersion !== input.expectedVersion) {
    return fail('VERSION_CONFLICT', 'The record changed since it was loaded; reload and retry', {
      currentVersion,
    });
  }

  const rule = findTransitionRule(policy, fromStage, input.toStage);

  if (rule === undefined) {
    return fail('TRANSITION_NOT_ALLOWED', `${policy.objectName} cannot move from ${fromStage} to ${input.toStage}`, {
      fromStage,
      toStage: input.toStage,
      rulesVersion: policy.rulesVersion,
    });
  }

  const merged = { ...record, ...(input.fields ?? {}) };
  const facts = (await policy.loadFacts?.(gateway, merged)) ?? {};
  const missingFields = rule.missingFields?.(merged, input, facts) ?? [];

  if (missingFields.length > 0) {
    return fail('MISSING_REQUIRED_FIELDS', `Fill ${missingFields.join(', ')} before moving to ${input.toStage}`, {
      missingFields,
    });
  }

  const nextVersion = currentVersion + 1;
  const updated = await gateway.compareAndSetRecord(
    policy.objectName,
    input.recordId,
    policy.versionField,
    currentVersion,
    {
      ...(input.fields ?? {}),
      ...(rule.patch?.(merged, input, now) ?? {}),
      ...(policy.writeStage?.(input.toStage) ?? { [policy.stageField]: input.toStage }),
      [policy.versionField]: nextVersion,
    },
  );

  if (!updated) {
    return fail('VERSION_CONFLICT', 'Another change won the race; reload and retry');
  }

  const stageTransition = await gateway.createRecord('stageTransition', {
    name: `${policy.objectName} ${fromStage} → ${input.toStage}`,
    objectName: policy.objectName,
    recordId: input.recordId,
    fromStage,
    toStage: input.toStage,
    versionBefore: currentVersion,
    rulesVersion: policy.rulesVersion,
    actor: input.actor,
    reason: input.reason ?? null,
    transitionedAt: now.toISOString(),
  });

  return {
    ok: true,
    recordId: input.recordId,
    fromStage,
    toStage: input.toStage,
    version: nextVersion,
    stageTransitionId: stageTransition.id,
  };
};
