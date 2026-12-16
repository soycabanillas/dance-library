// Pure rules for the health report (npm run health, scripts/health-report.ts), used by /dl-maintenance and
// /dl-troubleshoot. Tests in tests/unit/health.test.ts.

export interface LogSummary {
  errors: number;
  warnings: number;
  lastError: { time: string; msg: string } | null;
}

/** Counts pino errors (level ≥ 50) and warnings (40) logged at or after `since`. Lines that aren't JSON are skipped. */
export function summarizeLog(log: string, since: Date): LogSummary {
  const s: LogSummary = { errors: 0, warnings: 0, lastError: null };
  for (const line of log.split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      const e = JSON.parse(line) as { level?: number; time?: string; msg?: string };
      if (!e.time || Date.parse(e.time) < since.getTime()) continue;
      if ((e.level ?? 0) >= 50) {
        s.errors++;
        s.lastError = { time: e.time, msg: e.msg ?? '' };
      } else if (e.level === 40) s.warnings++;
    } catch {
      // not a log entry
    }
  }
  return s;
}

export interface HealthInput {
  now: Date;
  /** null when the app doesn't answer. */
  running: { version: string; commit: string | null } | null;
  latestTag: string | null;
  diskFreeBytes: number | null;
  backup: { lastSuccessAt: string | null; warning: boolean; error: string | null } | null;
  tools: { name: string; version: string | null; error: string | null }[];
  lastToolUpdate: { at: string; ok: boolean } | null;
  queueErrors: number;
  log: LogSummary;
}

const DAY = 24 * 60 * 60 * 1000;
export const LOW_DISK_BYTES = 20 * 1024 ** 3;

/** What needs attention, in plain words. Empty when everything is fine. */
export function healthFindings(h: HealthInput): string[] {
  const out: string[] = [];
  if (!h.running)
    return ['The app does not answer on this Mac (see docs/runbook.md › Troubleshooting).'];
  if (h.latestTag && `v${h.running.version}` !== h.latestTag)
    out.push(`The app runs ${h.running.version}, but the latest release is ${h.latestTag}.`);
  if (h.diskFreeBytes !== null && h.diskFreeBytes < LOW_DISK_BYTES)
    out.push(`Only ${(h.diskFreeBytes / 1024 ** 3).toFixed(1)} GB free on the library's disk.`);
  if (!h.backup?.lastSuccessAt) out.push('No backup has ever finished.');
  else {
    const days = Math.floor((h.now.getTime() - Date.parse(h.backup.lastSuccessAt)) / DAY);
    if (h.backup.warning || days >= 7) out.push(`The last backup finished ${days} days ago.`);
  }
  if (h.backup?.error) out.push(`The last backup run failed: ${h.backup.error}`);
  for (const t of h.tools) if (t.error) out.push(`${t.name} doesn't run: ${t.error}`);
  if (!h.lastToolUpdate) out.push('The weekly download tool update has never run.');
  else if (!h.lastToolUpdate.ok)
    out.push('The last download tool update failed (Diagnostics shows its output).');
  else if (h.now.getTime() - Date.parse(h.lastToolUpdate.at) > 14 * DAY)
    out.push('The download tools were last updated more than two weeks ago.');
  if (h.queueErrors) out.push(`${h.queueErrors} job(s) failed and are waiting for a retry (Jobs).`);
  if (h.log.errors)
    out.push(
      `${h.log.errors} error(s) in the app log in the last 30 days; the last: ${h.log.lastError?.msg ?? '?'}`,
    );
  return out;
}
