// `npm run test:visual [-- <playwright options>]`: the screenshot tests (playwright.visual.config.ts,
// docs/testing.md › Screenshots). Their pictures are Linux Chromium with Linux fonts, so they run only on Linux: in
// CI's Playwright image (the job "Screenshots (Linux)"). On a Mac this explains that and stops: the same pages
// rendered with the Mac's fonts would differ from every picture.
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
if (process.platform !== 'linux') {
  console.error(
    [
      'The screenshot tests run on Linux only: their pictures are Linux Chromium with Linux fonts.',
      'CI runs them on every PR (the job "Screenshots (Linux)"); docs/testing.md › Screenshots says how to accept',
      'new pictures.',
    ].join('\n'),
  );
  process.exit(1);
}

const run = (cmd: string, cmdArgs: string[]) => {
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run('npx', ['vite', 'build']);
run('npx', ['playwright', 'test', '-c', 'playwright.visual.config.ts', ...args]);
