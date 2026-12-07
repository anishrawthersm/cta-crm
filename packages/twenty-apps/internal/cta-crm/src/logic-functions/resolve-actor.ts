import type { LogicFunctionExecutionContext } from 'twenty-sdk/logic-function';

export const resolveActor = (context: LogicFunctionExecutionContext | undefined): string =>
  context?.workspaceMemberId ? `workspaceMember:${context.workspaceMemberId}` : 'system';
