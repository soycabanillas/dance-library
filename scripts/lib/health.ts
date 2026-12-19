// Pure rules for the health report (npm run health, scripts/health-report.ts), used by /dl-maintenance and
// /dl-troubleshoot. Tests in tests/unit/health.test.ts.
import { formatBytes } from '../../src/shared/format.ts';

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
  /** What launchd says about the login item, which starts the app at login (MAC-1). */
  loginItem: LoginItem;
  /** The production library, to tell a login item that writes its output into it (releases before 1.2.0). */
  libraryRoot: string;
}

const DAY = 24 * 60 * 60 * 1000;
export const LOW_DISK_BYTES = 20 * 1024 ** 3;

/** What needs attention, in plain words. Empty when everything is fine. */
export function healthFindings(h: HealthInput): string[] {
  const out: string[] = [];
  // The login item is read from launchd, not from the app, so it explains an app that doesn't answer.
  const service = loginItemFindings(h.loginItem, h.libraryRoot);
  if (!h.running)
    return [
      'The app does not answer on this Mac (see docs/runbook.md › Troubleshooting).',
      ...service,
    ];
  if (h.latestTag && `v${h.running.version}` !== h.latestTag)
    out.push(`The app runs ${h.running.version}, but the latest release is ${h.latestTag}.`);
  out.push(...service);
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

// ---------------------------------------------------------------------------------------------------------------
// The login item (MAC-1): what launchd says about it, and its own error output

/**
 * What `launchctl print gui/<uid>/com.dancelibrary.app` gave: its text; null when launchd doesn't know the service
 * (exit 113, "Could not find service"); or what else went wrong (launchctl missing, another error).
 */
export type LaunchctlPrint = string | null | { error: string };

/** What `launchctl print gui/<uid>/com.dancelibrary.app` says about the login item. */
export interface LoginItem {
  /** launchd knows the service; false: nothing starts the app at login; null: launchd couldn't be asked. */
  loaded: boolean | null;
  /** Why launchd couldn't be asked, when `loaded` is null. */
  error: string | null;
  /** launchd's word for it: "running", "not running", "spawn scheduled"… */
  state: string | null;
  pid: number | null;
  /** How many times launchd has started it since it was loaded. */
  runs: number | null;
  /** The code of its last exit; null when it never exited, or a signal stopped it. */
  lastExitCode: number | null;
  /** launchd's text for the last exit: "78: EX_CONFIG", "(never exited)". */
  lastExit: string | null;
  /** The signal that stopped it last, when one did: "Terminated: 15". */
  lastSignal: string | null;
  stdoutPath: string | null;
  stderrPath: string | null;
}

/** Reads the service's own fields from `launchctl print` (the nested blocks, such as its environment, are skipped). */
export function parseLaunchctlPrint(print: LaunchctlPrint): LoginItem {
  const text = typeof print === 'string' ? print : '';
  const fields = new Map<string, string>();
  let depth = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '}') depth--;
    else if (line.endsWith('{')) depth++;
    else if (depth === 1) {
      const m = /^([a-z][\w ()-]*?) = (.*)$/.exec(line);
      if (m && !fields.has(m[1]!)) fields.set(m[1]!, m[2]!.trim());
    }
  }
  const int = (key: string) => {
    const m = /^-?\d+/.exec(fields.get(key) ?? '');
    return m ? Number(m[0]) : null;
  };
  return {
    loaded: typeof print === 'string' ? true : print === null ? false : null,
    error: print !== null && typeof print === 'object' ? print.error : null,
    state: fields.get('state') ?? null,
    pid: int('pid'),
    runs: int('runs'),
    lastExitCode: int('last exit code'),
    lastExit: fields.get('last exit code') ?? null,
    lastSignal: fields.get('last terminating signal') ?? null,
    stdoutPath: fields.get('stdout path') ?? null,
    stderrPath: fields.get('stderr path') ?? null,
  };
}

const TROUBLESHOOTING = 'docs/runbook.md › Troubleshooting';
const EXPLAIN_78 =
  'launchd could not set it up, usually because it could not open its output files, service.out.log and service.err.log';

/**
 * What needs attention about the login item, in plain words. Empty when it is loaded and its last run ended well (or
 * hasn't ended). launchd keeps the last exit code or signal until the service is loaded again, so when the service
 * runs, they belong to an earlier run: a note when launchd restarted it once, a possible crash loop when more often.
 * A signal while it runs and was restarted at most once (stopping it by hand) is not flagged.
 */
export function loginItemFindings(item: LoginItem, libraryRoot: string): string[] {
  if (item.loaded === null)
    return [
      `launchd could not be asked about the login item (launchctl print: ${item.error ?? 'failed'}), so this ` +
        `report can't tell whether it is loaded: try \`launchctl print gui/$(id -u)/com.dancelibrary.app\` (${TROUBLESHOOTING}).`,
    ];
  if (!item.loaded)
    return [
      `The login item com.dancelibrary.app is not loaded, so nothing starts the app at login (${TROUBLESHOOTING}).`,
    ];
  const out: string[] = [];
  const code = item.lastExitCode;
  const signal = code === null ? item.lastSignal : null;
  const runs = item.runs ?? 0;
  const running = item.state === 'running';
  const ended = code
    ? `exited with code ${code}${code === 78 ? ` (${EXPLAIN_78})` : ''}`
    : signal
      ? `was stopped by a signal (${signal})`
      : null;
  if (ended && running && runs > 2)
    out.push(
      `The login item runs right now, but launchd has started it ${runs} times and its last run ${ended}: it may ` +
        `keep stopping and starting again. The last lines of service.err.log may say why (${TROUBLESHOOTING}).`,
    );
  else if (ended && running && code)
    out.push(
      `The login item runs, but an earlier run ${ended} and launchd started it again (the code stays until the ` +
        `service is reloaded; ${TROUBLESHOOTING}).`,
    );
  else if (code === 78 && !running)
    out.push(
      `The login item last exited with code 78: ${EXPLAIN_78}, so the app never started (${TROUBLESHOOTING}).`,
    );
  else if (ended && !running)
    out.push(
      `The login item's last run ${ended} and it is not running` +
        `${runs > 1 ? ` (launchd has started it ${runs} times)` : ''}: the last lines of service.err.log may say ` +
        `why (${TROUBLESHOOTING}).`,
    );
  const root = libraryRoot.replace(/\/+$/, '');
  if ([item.stdoutPath, item.stderrPath].some((p) => p?.startsWith(`${root}/`)))
    out.push(
      'The login item writes its own output into the library, as releases before 1.2.0 did: after the next Mac ' +
        `restart it may not start (exit code 78). Running 1.2.0 or later fixes it (${TROUBLESHOOTING}).`,
    );
  return out;
}

/** The report's line about the login item. */
export function loginItemSummary(item: LoginItem): string {
  if (item.loaded === null) return `UNKNOWN (launchctl print failed: ${item.error ?? '?'})`;
  if (!item.loaded) return 'NOT LOADED (launchd does not know com.dancelibrary.app)';
  const parts = [item.state ?? 'state unknown'];
  if (item.pid !== null) parts.push(`pid ${item.pid}`);
  if (item.runs !== null) parts.push(`${item.runs} run(s)`);
  const exit =
    item.lastExitCode !== null
      ? `last exit code ${item.lastExit}`
      : item.lastSignal
        ? `last stopped by a signal (${item.lastSignal})`
        : item.lastExit && item.lastExit !== '(never exited)'
          ? `last exit code: ${item.lastExit}` // a text this script doesn't know: shown as launchd wrote it
          : 'never exited';
  return `loaded, ${parts.join(', ')}; ${exit}`;
}

/**
 * The `StandardErrorPath` of a login item plist (`~/Library/LaunchAgents/com.dancelibrary.app.plist`), for when
 * launchd doesn't know the service: a release before 1.2.0 wrote it into the library. Null when there is none.
 */
export function plistStderrPath(xml: string | null): string | null {
  const m = /<key>StandardErrorPath<\/key>\s*<string>([^<]*)<\/string>/.exec(xml ?? '');
  if (!m) return null;
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return m[1]!.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => entities[e]!);
}

/** The end of the login item's error log, as read from disk. */
export interface ServiceLogTail {
  bytes: number;
  modifiedAt: string;
  /** The last part of the file, from the start of a line (the report shows its last lines). */
  tail: string;
}

/**
 * The report's lines about the login item's error log: where it is, its size and when it last changed, then its
 * last `n` lines (each cut at 200 characters). `file` is null when there is no such file, or an error message when
 * it can't be read. `home` is shown as ~.
 */
export function serviceLogReport(
  path: string,
  file: ServiceLogTail | string | null,
  home: string,
  n = 10,
): string[] {
  const shown = home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
  if (file === null) return [`${shown}: none yet`];
  if (typeof file === 'string') return [`${shown}: can't be read (${file})`];
  const last = file.tail
    .split('\n')
    .filter((l) => l.trim())
    .slice(-n)
    .map((l) => (l.length > 200 ? `${l.slice(0, 200)}…` : l));
  const head = `${shown}, ${formatBytes(file.bytes)}, last changed ${file.modifiedAt}`;
  if (!last.length) return [`${head}; empty`];
  return [`${head}; its last ${last.length} line(s):`, ...last];
}
