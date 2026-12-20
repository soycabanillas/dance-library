// A synthetic `launchctl print` of the login item, for the health report's tests (tests/unit/health.test.ts,
// tests/integration/health-report.test.ts). Made-up paths only.

/**
 * What `launchctl print gui/<uid>/com.dancelibrary.app` prints (synthetic, shortened). The service's own fields have
 * one tab; nested blocks, which have their own `state` and the like, have two.
 */
export function launchctlPrint(
  fields: string,
  logDir = '/Users/someone/Library/Logs/Dance Library',
): string {
  return [
    'gui/501/com.dancelibrary.app = {',
    '\tactive count = 1',
    '\tpath = /Users/someone/Library/LaunchAgents/com.dancelibrary.app.plist',
    '\tresource coalition = {',
    '\t\tID = 1234',
    '\t\tstate = active',
    '\t\tlast exit code = 0',
    '\t}',
    '\ttype = LaunchAgent',
    fields,
    '',
    '\targuments = {',
    '\t\t/opt/homebrew/bin/node',
    '\t}',
    `\tstdout path = ${logDir}/service.out.log`,
    `\tstderr path = ${logDir}/service.err.log`,
    '\tenvironment = {',
    '\t\tNODE_ENV => production',
    '\t}',
    '\tproperties = keepalive | runatload | inferred program',
    '}',
    '',
  ].join('\n');
}
export const RUNNING = launchctlPrint(
  '\tstate = running\n\truns = 1\n\tpid = 4321\n\tlast exit code = (never exited)',
);
export const EXIT_78_FIELDS =
  '\tstate = spawn scheduled\n\truns = 52\n\tlast exit code = 78: EX_CONFIG';
export const EXIT_78 = launchctlPrint(EXIT_78_FIELDS);
