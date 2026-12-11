export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogFields = Record<string, unknown>;

export type Logger = {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  child(bindings: LogFields): Logger;
};

const SENSITIVE_KEY_PATTERN =
  /secret|token|password|passwd|authorization|cookie|api[-_]?key|signature|credential|raw_?body|payload/i;

export const REDACTED = '[redacted]';

const redact = (value: unknown, depth: number): unknown => {
  if (depth > 6 || value === null || typeof value !== 'object') {
    return value;
  }

  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }

  if (Array.isArray(value)) {
    return value.map((item) => redact(item, depth + 1));
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, nestedValue]) => [
      key,
      SENSITIVE_KEY_PATTERN.test(key) ? REDACTED : redact(nestedValue, depth + 1),
    ]),
  );
};

export const redactLogFields = (fields: LogFields): LogFields =>
  redact(fields, 0) as LogFields;

export type CreateLoggerOptions = {
  service: string;
  minimumLevel?: LogLevel;
  write?: (line: string) => void;
  bindings?: LogFields;
};

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export const createLogger = ({
  service,
  minimumLevel = 'info',
  write = (line) => process.stdout.write(`${line}\n`),
  bindings = {},
}: CreateLoggerOptions): Logger => {
  const log = (level: LogLevel, message: string, fields: LogFields = {}) => {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[minimumLevel]) {
      return;
    }

    write(
      JSON.stringify({
        time: new Date().toISOString(),
        level,
        service,
        message,
        ...redactLogFields({ ...bindings, ...fields }),
      }),
    );
  };

  return {
    debug: (message, fields) => log('debug', message, fields),
    info: (message, fields) => log('info', message, fields),
    warn: (message, fields) => log('warn', message, fields),
    error: (message, fields) => log('error', message, fields),
    child: (childBindings) =>
      createLogger({
        service,
        minimumLevel,
        write,
        bindings: { ...bindings, ...childBindings },
      }),
  };
};
