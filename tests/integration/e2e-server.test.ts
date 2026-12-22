// The browser tests' server (tests/e2e/server.ts --run) stops by itself when the run that started it is killed, so it
// doesn't keep the port from the next session's run (docs/testing.md › Browser test runs take turns). Tooling, so no
// requirement ID.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

let started: ChildProcess[] = [];
afterEach(() => {
  for (const child of started) child.kill('SIGKILL');
  started = [];
});

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

/** A process standing in for the browser run. */
function startRun(): ChildProcess {
  const run = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  started.push(run);
  return run;
}

async function kill(run: ChildProcess): Promise<void> {
  const exited = once(run, 'exit');
  run.kill('SIGKILL');
  await exited;
}

async function startServer(run: ChildProcess) {
  const args = ['--port', String(await freePort()), '--run', String(run.pid)];
  const script = join(import.meta.dirname, '../e2e/server.ts');
  const server = spawn(process.execPath, [script, ...args], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  started.push(server);
  const ended = once(server, 'exit');
  let output = '';
  server.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  await expect.poll(() => output, { timeout: 30_000 }).toMatch(/e2e server ready on .*\n/);
  return { server, ended, base: dirname(/library (.+)/.exec(output)?.[1] ?? '') };
}

it('stops and deletes its temp library when its run is killed, not before', async () => {
  const run = startRun();
  const { server, ended, base } = await startServer(run);
  await new Promise((r) => setTimeout(r, 1200)); // longer than two of the server's checks
  expect(server.exitCode).toBeNull();
  expect(existsSync(join(base, 'ready'))).toBe(true);
  await kill(run);
  expect((await ended)[0]).toBe(0);
  expect(existsSync(base)).toBe(false);
});

it('stops too when its run was killed while it was still starting', async () => {
  const run = startRun();
  await kill(run);
  const { ended, base } = await startServer(run);
  expect((await ended)[0]).toBe(0);
  expect(existsSync(base)).toBe(false);
});
