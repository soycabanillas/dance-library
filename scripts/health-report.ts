// Read-only health report of the app running on this Mac (docs/runbook.md › Monthly health check):
//   npm run health
// Asks the running app (GET only), asks launchd about the login item (`launchctl print`, read only), reads the log
// files and lists the release tags. Changes nothing.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Diagnostics } from '../src/shared/types.ts';
import { serviceLogDir } from './launchd/render-plist.ts';
import {
  healthFindings,
  loginItemSummary,
  parseElapsed,
  parseLaunchctlPrint,
  plistOutput,
  serviceLogReport,
  summarizeLog,
} from './lib/health.ts';
import {
  getJson,
  git,
  printService,
  processElapsed,
  production,
  readTail,
  runningVersion,
  SERVICE_LABEL,
} from './lib/ops.ts';
import { releaseTags } from './lib/release.ts';

/** A text file's content; null when it is missing or can't be read (the report goes on without it). */
function readIfPossible(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

const prod = production();
const now = new Date();
const base = `http://127.0.0.1:${prod.port}`;
const running = await runningVersion(prod.port);
const health = await getJson<{ ok?: boolean }>(`${base}/api/health`);
const diag = await getJson<Diagnostics>(`${base}/api/diagnostics`);

const logsDir = join(prod.libraryRoot, 'logs');
const logText = ['app.1.log', 'app.log']
  .map((f) => join(logsDir, f))
  .filter((f) => existsSync(f))
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');
const log = summarizeLog(logText, new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000));
const logsSize = existsSync(logsDir)
  ? readdirSync(logsDir).reduce((n, f) => n + statSync(join(logsDir, f)).size, 0)
  : 0;
const backups = join(prod.libraryRoot, '.deploy-backups');
const deployCopies = existsSync(backups)
  ? readdirSync(backups).filter((f) => f.endsWith('.sqlite'))
  : [];
const latestTag = releaseTags((git('tag', '--list', 'v*') ?? '').split('\n')).at(-1) ?? null;
// The login item (MAC-1). Its error log is where launchd says; when launchd doesn't know it, where its plist says (a
// release before 1.2.0 wrote it into the library), else where the install script puts it.
const loginItem = parseLaunchctlPrint(printService());
const plist = plistOutput(
  readIfPossible(join(homedir(), 'Library', 'LaunchAgents', `${SERVICE_LABEL}.plist`)),
);
const errLogPath = loginItem.stderrPath ?? plist.stderr ?? join(serviceLogDir(), 'service.err.log');
const errLog = serviceLogReport(errLogPath, readTail(errLogPath), homedir());
// How long the running process has been up tells an old crash loop from a current one.
const uptimeSeconds =
  loginItem.state === 'running' && loginItem.pid !== null
    ? parseElapsed(processElapsed(loginItem.pid))
    : null;

const appUp = health?.ok === true;
const findings = healthFindings({
  now,
  running: appUp ? (running ?? { version: diag?.appVersion ?? 'unknown', commit: null }) : null,
  latestTag,
  diskFreeBytes: diag?.diskFreeBytes ?? null,
  backup: diag?.backup
    ? {
        lastSuccessAt: diag.backup.lastSuccessAt,
        warning: diag.backup.warning,
        error: diag.backup.lastRun?.error ?? null,
      }
    : null,
  tools: diag?.tools ?? [],
  lastToolUpdate: diag?.lastToolUpdate ?? null,
  queueErrors: diag?.queueErrors.length ?? 0,
  log,
  loginItem,
  libraryRoot: prod.libraryRoot,
  plist,
  uptimeSeconds,
});

const gb = (n: number | null | undefined) => (n == null ? '?' : `${(n / 1024 ** 3).toFixed(1)} GB`);
console.log('Dance Library health report');
console.log(`  App:           ${appUp ? 'answers' : 'DOES NOT ANSWER'} on port ${prod.port}`);
console.log(`  Login item:    ${loginItemSummary(loginItem)}`);
console.log(`  Service log:   ${errLog[0]}`);
for (const line of errLog.slice(1)) console.log(`    | ${line}`);
console.log(
  `  Version:       ${running ? `${running.version} (${running.commit ?? 'unknown commit'})` : (diag?.appVersion ?? '?')}; latest release ${latestTag ?? 'none'}`,
);
console.log(`  Videos:        ${diag?.videoCount ?? '?'}`);
console.log(`  Disk free:     ${gb(diag?.diskFreeBytes)}`);
console.log(`  Last backup:   ${diag?.backup.lastSuccessAt ?? 'never'}`);
console.log(
  `  Tools:         ${(diag?.tools ?? []).map((t) => `${t.name} ${t.version ?? 'missing'}`).join(', ') || '?'}`,
);
console.log(
  `  Tool update:   ${diag?.lastToolUpdate ? `${diag.lastToolUpdate.at} (${diag.lastToolUpdate.ok ? 'ok' : 'failed'})` : 'never'}`,
);
console.log(
  `  Log, 30 days:  ${log.errors} error(s), ${log.warnings} warning(s); logs folder ${gb(logsSize)}`,
);
console.log(`  Deploy copies: ${deployCopies.length} in ${backups}`);
console.log(findings.length ? '\nNeeds attention:' : '\nEverything looks fine.');
for (const f of findings) console.log(`  - ${f}`);
