export type CommandErrorCode =
  | 'NOT_FOUND'
  | 'VERSION_CONFLICT'
  | 'TRANSITION_NOT_ALLOWED'
  | 'MISSING_REQUIRED_FIELDS'
  | 'VALIDATION_FAILED'
  | 'ESCALATION_REQUIRED'
  | 'NOT_PERMITTED';

export type CommandFailure = {
  ok: false;
  code: CommandErrorCode;
  message: string;
  details?: Record<string, unknown>;
};

export type CommandSuccess<TData> = { ok: true } & TData;

export type CommandResult<TData> = CommandSuccess<TData> | CommandFailure;

export const fail = (
  code: CommandErrorCode,
  message: string,
  details?: Record<string, unknown>,
): CommandFailure => ({
  ok: false,
  code,
  message,
  ...(details === undefined ? {} : { details }),
});
