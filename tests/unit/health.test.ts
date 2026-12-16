// Health report rules (docs/runbook.md › Monthly health check). Tooling, so the tests carry no requirement ID.
import { describe, expect, it } from 'vitest';
import { healthFindings, summarizeLog, type HealthInput } from '../../scripts/lib/health.ts';

const now = new Date('2027-01-01T10:00:00Z');
const healthy: HealthInput = {
  now,
  running: { version: '1.1.0', commit: 'abc1234' },
  latestTag: 'v1.1.0',
  diskFreeBytes: 200 * 1024 ** 3,
  backup: { lastSuccessAt: '2026-12-30T10:00:00Z', warning: false, error: null },
  tools: [{ name: 'yt-dlp', version: '2026.12.01', error: null }],
  lastToolUpdate: { at: '2026-12-28T10:00:00Z', ok: true },
  queueErrors: 0,
  log: { errors: 0, warnings: 3, lastError: null },
};

describe('health report', () => {
  it('counts errors and warnings in the last 30 days of the app log', () => {
    const line = (level: number, time: string, msg: string) => JSON.stringify({ level, time, msg });
    const log = [
      line(50, '2026-11-01T00:00:00.000Z', 'too old'),
      line(40, '2026-12-20T00:00:00.000Z', 'slow'),
      line(50, '2026-12-21T00:00:00.000Z', 'first'),
      line(60, '2026-12-22T00:00:00.000Z', 'last'),
      'not json',
    ].join('\n');
    expect(summarizeLog(log, new Date('2026-12-02T10:00:00Z'))).toEqual({
      errors: 2,
      warnings: 1,
      lastError: { time: '2026-12-22T00:00:00.000Z', msg: 'last' },
    });
  });

  it('says nothing when everything is fine', () => {
    expect(healthFindings(healthy)).toEqual([]);
  });

  it('names what needs attention in plain words', () => {
    const findings = healthFindings({
      ...healthy,
      running: { version: '1.0.0', commit: null },
      diskFreeBytes: 5 * 1024 ** 3,
      backup: { lastSuccessAt: '2026-12-20T10:00:00Z', warning: true, error: null },
      tools: [{ name: 'gallery-dl', version: null, error: 'not found' }],
      lastToolUpdate: { at: '2026-12-01T10:00:00Z', ok: true },
      queueErrors: 2,
      log: { errors: 1, warnings: 0, lastError: { time: '2026-12-31T00:00:00Z', msg: 'boom' } },
    });
    expect(findings).toEqual([
      'The app runs 1.0.0, but the latest release is v1.1.0.',
      "Only 5.0 GB free on the library's disk.",
      'The last backup finished 12 days ago.',
      "gallery-dl doesn't run: not found",
      'The download tools were last updated more than two weeks ago.',
      '2 job(s) failed and are waiting for a retry (Jobs).',
      '1 error(s) in the app log in the last 30 days; the last: boom',
    ]);
  });

  it('reports an app that does not answer, and nothing else', () => {
    expect(healthFindings({ ...healthy, running: null })).toEqual([
      'The app does not answer on this Mac (see docs/runbook.md › Troubleshooting).',
    ]);
  });
});
