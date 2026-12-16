// Read-only health report of the app running on this Mac (docs/runbook.md › Monthly health check):
//   npm run health
// Asks the running app (GET only), reads its log files and lists the release tags. Changes nothing.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Diagnostics } from '../src/shared/types.ts';
import { healthFindings, summarizeLog } from './lib/health.ts';
import { getJson, git, production, runningVersion } from './lib/ops.ts';
import { releaseTags } from './lib/release.ts';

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
});

const gb = (n: number | null | undefined) => (n == null ? '?' : `${(n / 1024 ** 3).toFixed(1)} GB`);
console.log('Dance Library health report');
console.log(`  App:           ${appUp ? 'answers' : 'DOES NOT ANSWER'} on port ${prod.port}`);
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
