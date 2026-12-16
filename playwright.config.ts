import { defineConfig, devices } from '@playwright/test';

const PORT = 4799;

// E2E runs the real server against a temporary library with fake download tools
// (see tests/e2e/server.ts). Uses the installed Google Chrome (H.264 playback) with a throwaway profile.
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: 'chrome',
    headless: true,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome' } }],
  webServer: {
    command: `node tests/e2e/server.ts --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe',
    stderr: 'pipe',
    // SIGTERM lets tests/e2e/server.ts delete its temp library.
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
