// Structured JSON logs (pino) in <library>/logs/app.log, read back by the Diagnostics page.
import { existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { pino, type Logger } from 'pino';

export type { Logger };

const MAX_LOG_BYTES = 5 * 1024 * 1024;

export function createLogger(logFile: string, opts: { stdout: boolean; level?: string }): Logger {
  mkdirSync(dirname(logFile), { recursive: true });
  if (existsSync(logFile) && statSync(logFile).size > MAX_LOG_BYTES) {
    renameSync(logFile, logFile.replace(/\.log$/, '.1.log'));
  }
  const streams: { stream: NodeJS.WritableStream | ReturnType<typeof pino.destination> }[] = [
    { stream: pino.destination({ dest: logFile, sync: true, mkdir: true }) },
  ];
  if (opts.stdout) streams.push({ stream: process.stdout });
  return pino(
    { level: opts.level ?? 'info', timestamp: pino.stdTimeFunctions.isoTime },
    pino.multistream(streams),
  );
}
