import type { CrmGateway, CrmObjectName } from 'src/domain/crm-gateway.type';
import type { QuotePolicySettings } from 'src/domain/quote-approval-threshold';
import type { BusinessCalendar } from 'src/domain/sla-clock';

import type { CommandPermissions } from './approval-binding';
import type { EngineClient } from './engine-client';

export type CommandRisk = 'read' | 'write' | 'external';

export type ArgumentSpec = {
  name: string;
  type: 'string' | 'number' | 'enum';
  description: string;
  required?: boolean;
  values?: readonly string[];
  // Asked back, one at a time, when a required argument is missing.
  question?: string;
};

export type CommandArgs = Record<string, string | number | undefined>;

export type CommandContext = {
  gateway: CrmGateway;
  actor: string;
  now: Date;
  settings: QuotePolicySettings;
  calendar: BusinessCalendar;
  engine: EngineClient;
  permissions?: CommandPermissions;
};

export type UndoInstruction = { objectName: CrmObjectName; recordId: string; label: string };

export type CommandOutcome = { message: string; data?: unknown; undo?: UndoInstruction };

// What a command decides after resolving names to records.
export type CommandPlan =
  | { kind: 'answer'; outcome: CommandOutcome }
  | { kind: 'proposal'; preview: string; execute: () => Promise<CommandOutcome> }
  | { kind: 'ask'; argument: string; question: string; options?: string[] }
  | { kind: 'refuse'; message: string };

export type CommandDefinition = {
  name: string;
  summary: string;
  examples: readonly string[];
  risk: CommandRisk;
  args: readonly ArgumentSpec[];
  plan(args: CommandArgs, context: CommandContext): Promise<CommandPlan>;
};
