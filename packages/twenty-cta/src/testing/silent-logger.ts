import { createLogger, type Logger } from '../platform/logging/logger.js';

export const createSilentLogger = (lines: string[] = []): Logger =>
  createLogger({ service: 'test', minimumLevel: 'debug', write: (line) => lines.push(line) });
