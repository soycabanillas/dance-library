import { defineConfig } from 'vitest/config';

// Three projects:
// - unit: pure domain logic, no I/O beyond temp dirs.
// - integration: HTTP API + SQLite + real ffmpeg on tiny generated videos; fakes for yt-dlp and the Mac Trash.
// - live: real network (yt-dlp against public sites). Only via `npm run test:live`; never part of verify.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
          setupFiles: ['tests/setup/safety.ts'],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          setupFiles: ['tests/setup/safety.ts'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'live',
          include: ['tests/live/**/*.test.ts'],
          environment: 'node',
          setupFiles: ['tests/setup/safety.ts'],
          testTimeout: 180_000,
        },
      },
    ],
  },
});
