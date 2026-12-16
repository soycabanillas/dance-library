// Child-process helpers. The only place (with the adapters) allowed to spawn processes.
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';

export class ToolError extends Error {
  readonly code: number | null;
  readonly stderr: string;
  constructor(message: string, code: number | null, stderr: string) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
    this.stderr = stderr;
  }
}

const EXTRA_PATHS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];

/** Finds an executable on PATH plus the usual Homebrew folders (launchd starts with a short PATH). */
export function findTool(name: string, envOverride?: string): string {
  if (envOverride) return envOverride;
  const dirs = [...(process.env.PATH ?? '').split(delimiter), ...EXTRA_PATHS].filter(Boolean);
  for (const d of dirs) {
    const p = join(d, name);
    try {
      accessSync(p, constants.X_OK);
      return p;
    } catch {
      // keep looking
    }
  }
  return name;
}

export interface RunOptions {
  signal?: AbortSignal;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
  timeoutMs?: number;
}

export interface RunResult {
  stdout: string;
  stderr: string;
}

function lines(cb: ((l: string) => void) | undefined) {
  let buf = '';
  return {
    push(chunk: string) {
      if (!cb) return;
      buf += chunk;
      let i: number;
      while ((i = buf.search(/\r|\n/)) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (line) cb(line);
      }
    },
    flush() {
      if (cb && buf) cb(buf);
      buf = '';
    },
  };
}

export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new ToolError('Aborted', null, ''));
      return;
    }
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const out = lines(opts.onStdoutLine);
    const err = lines(opts.onStderrLine);
    child.stdout.setEncoding('utf8').on('data', (c: string) => {
      stdout += c;
      if (stdout.length > 20_000_000) stdout = stdout.slice(-10_000_000);
      out.push(c);
    });
    child.stderr.setEncoding('utf8').on('data', (c: string) => {
      stderr += c;
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
      err.push(c);
    });
    const onAbort = () => child.kill('SIGTERM');
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = opts.timeoutMs ? setTimeout(() => child.kill('SIGKILL'), opts.timeoutMs) : null;
    child.on('error', (e) => {
      opts.signal?.removeEventListener('abort', onAbort);
      if (timer) clearTimeout(timer);
      reject(new ToolError(`${cmd}: ${e.message}`, null, stderr));
    });
    child.on('close', (code) => {
      opts.signal?.removeEventListener('abort', onAbort);
      if (timer) clearTimeout(timer);
      out.flush();
      err.flush();
      if (opts.signal?.aborted) reject(new ToolError('Aborted', code, stderr));
      else if (code === 0) resolve({ stdout, stderr });
      else {
        const tail = stderr.trim().split('\n').slice(-3).join(' ').slice(0, 500);
        reject(new ToolError(tail || `${cmd} exited with code ${code}`, code, stderr));
      }
    });
  });
}
