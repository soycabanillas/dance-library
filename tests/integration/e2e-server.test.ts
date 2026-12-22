// The browser tests' server (tests/e2e/server.ts) stops by itself when the run that started it is killed, so it
// doesn't keep the port from the next session's run (docs/testing.md › Browser test runs take turns). Tooling, so no
// requirement ID.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

let serverPid = 0;
afterEach(() => {
  // Only when the test failed: a server that didn't stop by itself.
  if (serverPid) process.kill(serverPid, 'SIGTERM');
  serverPid = 0;
});

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

it('stops and deletes its temp library when the process that started it is killed', async () => {
  const port = await freePort();
  const script = join(import.meta.dirname, '../e2e/server.ts');
  const run = spawn(
    process.execPath,
    [
      '-e',
      `const server = require('node:child_process').spawn(process.execPath,
         ${JSON.stringify([script, '--port', String(port)])}, { stdio: ['ignore', 'inherit', 'inherit'] });
       console.log('server process ' + server.pid);
       setInterval(() => {}, 1000);`,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  let output = '';
  run.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  await expect.poll(() => output, { timeout: 30_000 }).toMatch(/e2e server ready on .*\n/);
  serverPid = Number(/server process (\d+)/.exec(output)?.[1]);
  const base = dirname(/library (.+)/.exec(output)?.[1] ?? '');
  expect(existsSync(join(base, 'ready'))).toBe(true);

  // The server holds the other end of this pipe: it closes when the server has ended too.
  const ended = once(run.stdout, 'close', { signal: AbortSignal.timeout(20_000) });
  run.kill('SIGKILL');
  await ended;
  serverPid = 0;
  expect(existsSync(base)).toBe(false);
});
