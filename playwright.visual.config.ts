import { defineConfig, devices } from '@playwright/test';
import { VISUAL_TIME } from './tests/visual/time.ts';

// Screenshot tests (docs/testing.md › Screenshots). Their pictures are Linux Chromium with Linux fonts: the CI job
// "Screenshots (Linux)" runs them in the Playwright image and is the gate. On a Mac the fonts differ, so they aren't
// part of `npm run verify`.
// One server and library for both sizes: seed.setup.ts fills it, then each project takes the same screens.
const PORT = 4794;
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: 'tests/visual',
  snapshotPathTemplate: '{testDir}/__screenshots__/{projectName}/{arg}{ext}',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  expect: { toHaveScreenshot: { animations: 'disabled', caret: 'hide', scale: 'css' } },
  use: {
    headless: true,
    baseURL,
    timezoneId: 'UTC',
    locale: 'en-US',
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'seed', testMatch: /seed\.setup\.ts/ },
    {
      name: 'desktop',
      testMatch: /screens\.spec\.ts/,
      dependencies: ['seed'],
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'phone',
      testMatch: /screens\.spec\.ts/,
      dependencies: ['seed'],
      use: { ...devices['Pixel 7'], deviceScaleFactor: 1 },
    },
  ],
  webServer: {
    command: `node tests/e2e/server.ts --port ${PORT} --base dl-visual --clock ${VISUAL_TIME}`,
    url: `${baseURL}/api/health`,
    env: { TZ: 'UTC', LANG: 'en_US.UTF-8' },
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
