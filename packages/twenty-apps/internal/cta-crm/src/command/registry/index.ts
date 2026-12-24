import { toJsonSchema } from '../command-args';
import type { CommandDefinition } from '../command.types';
import type { ToolSpec } from '../engine-client';
import { READ_COMMANDS } from './read-commands';
import { RECORD_COMMANDS } from './record-commands';
import { VENDOR_COMMANDS } from './vendor-commands';
import { WORKFLOW_COMMANDS } from './workflow-commands';

export const COMMANDS: readonly CommandDefinition[] = [...READ_COMMANDS, ...VENDOR_COMMANDS, ...RECORD_COMMANDS, ...WORKFLOW_COMMANDS];

export const findCommand = (name: string) => COMMANDS.find((command) => command.name === name);

export const toolSpecs = (): ToolSpec[] =>
  COMMANDS.map((command) => ({ name: command.name, description: `${command.summary}. Risk: ${command.risk}. E.g. ${command.examples.join(' / ')}`, parameters: toJsonSchema(command.args) }));
