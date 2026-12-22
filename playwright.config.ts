import { defineConfig, devices } from '@playwright/test';

// E2E runs the real server against a temporary library with fake download tools (see tests/e2e/server.ts).
// Each project gets its own server and temp library, so a suite can run once per browser.
// - chrome: installed Google Chrome (H.264 playback) with a throwaway profile.
// - webkit: Playwright's WebKit, the engine of Safari (phase 3; Safari was never tested before).
// - iphone / pixel: phone emulation (touch, small screen, mobile user agent) for the phase-3 phone flows.
const PORTS = { chrome: 4799, webkit: 4797, iphone: 4796, pixel: 4795 } as const;
const url = (port: number) => `http://127.0.0.1:${port}`;

/** Specs for the phone flows (phase 3). */
const PHONE_SPECS = ['**/phones-*.spec.ts', '**/offline.spec.ts'];
/** Chrome-only: drives Chrome through the DevTools protocol, like Claude in Chrome. */
const CHROME_ONLY = '**/instagram-sync.spec.ts';
/** Touch-only: needs a touch screen. */
const TOUCH_ONLY = '**/phones-touch.spec.ts';

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    headless: true,
    trace: 'retain-on-failure',
    // The built app registers a service worker (OFF-1). Requests it handles can't be intercepted with page.route,
    // so it's off by default; offline.spec.ts turns it on.
    serviceWorkers: 'block',
  },
  projects: [
    {
      name: 'chrome',
      testIgnore: TOUCH_ONLY,
      use: { ...devices['Desktop Chrome'], channel: 'chrome', baseURL: url(PORTS.chrome) },
    },
    {
      name: 'webkit',
      testIgnore: [CHROME_ONLY, TOUCH_ONLY],
      use: { ...devices['Desktop Safari'], baseURL: url(PORTS.webkit) },
    },
    {
      name: 'iphone',
      testMatch: PHONE_SPECS,
      use: { ...devices['iPhone 15'], baseURL: url(PORTS.iphone) },
    },
    {
      name: 'pixel',
      testMatch: PHONE_SPECS,
      use: { ...devices['Pixel 7'], channel: 'chrome', baseURL: url(PORTS.pixel) },
    },
  ],
  webServer: Object.values(PORTS).map((port) => ({
    // --run: the server stops by itself when this process is killed.
    command: `node tests/e2e/server.ts --port ${port} --run ${process.pid}`,
    url: `${url(port)}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: 'pipe' as const,
    stderr: 'pipe' as const,
    // SIGTERM lets tests/e2e/server.ts delete its temp library.
    gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5000 },
  })),
});
