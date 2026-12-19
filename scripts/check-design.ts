// npm run check:design (in check:fast and CI): the app's colours and spacing follow docs/design.md. Reads the
// stylesheets and React files in src/client, and the files there that can't read CSS variables (the page, the
// manifest, the icon). Rules in scripts/lib/design.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkCss,
  checkFixedColours,
  checkTsx,
  rootVariables,
  type DesignResult,
} from './lib/design.ts';

const root = join(import.meta.dirname, '..');
const client = 'src/client';
const files = (readdirSync(join(root, client), { recursive: true }) as string[])
  .map((f) => join(client, f).split('\\').join('/'))
  .sort();
const read = (f: string) => readFileSync(join(root, f), 'utf8');

const stylesheet = `${client}/styles.css`;
const variables = rootVariables(read(stylesheet));
const results: DesignResult[] = [];
for (const f of files) {
  if (f.endsWith('.css')) results.push(checkCss(f, read(f)));
  else if (f.endsWith('.tsx')) results.push(checkTsx(f, read(f)));
  else if (/\.(html|webmanifest|svg)$/.test(f))
    results.push(checkFixedColours(f, read(f), variables));
}

const problems = results.flatMap((r) => r.problems);
const allowed = results.reduce((n, r) => n + r.allowed, 0);
if (problems.length) {
  console.error('Design check failed (docs/design.md):');
  for (const p of problems) console.error(`  ${p.file}:${p.line}: ${p.message}`);
  console.error(
    'Use a colour variable or a value from the spacing scale. A real exception is marked on its line with\n' +
      '/* design-allow: <reason> */.',
  );
  process.exit(1);
}
console.log(
  `Design check passed: ${results.length} files, ${variables.size} variables in ${stylesheet}, ` +
    `${allowed} ${allowed === 1 ? 'exception' : 'exceptions'} marked design-allow.`,
);
