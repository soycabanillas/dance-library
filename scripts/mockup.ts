// Makes the spec gate's mockup page (docs/mockups.md), a folder of files for a private Claude page.
//   node scripts/mockup.ts --ids COL-5[,COL-6] --screens <file.html> --out <folder>
//       writes index.html, phone.html, mac.html and the frames' stylesheets, and checks them for personal data;
//       prints the files to send and the page this branch already has, if any
//   node scripts/mockup.ts --ids COL-5 --record <slug>   records this branch's page once it's created or updated
//   node scripts/mockup.ts --list                        the recorded mockup pages: branch, IDs, page, time
//   node scripts/mockup.ts --forget <branch>             drops the record of a page that was deleted
// `--branch <name>` and `--pages <file>` stand in for the current branch and the records' file (the tests use them).
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { readArgs, valueOptions } from './lib/cli-args.ts';
import { framePage, mockupPage, readScreens, specPart, stylesFor } from './lib/mockup.ts';
import { mockupKey, pagesFile, readPages, recordPage } from './lib/pages.ts';

const root = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
function stop(why: string, code = 1): never {
  console.error(why);
  process.exit(code);
}

const NAMES = ['--ids', '--screens', '--out', '--record', '--forget', '--branch', '--pages'];
const args = readArgs(process.argv.slice(2), valueOptions(...NAMES));
const value = (name: string) => args.options.find((o) => o.name === name)?.value ?? undefined;
const unknown = [
  ...args.options.filter((o) => ![...NAMES, '--list'].includes(o.name)).map((o) => o.name),
  ...args.positionals.map((p) => p.value),
];
const USAGE =
  'Usage: node scripts/mockup.ts --ids <ID,…> (--screens <file.html> --out <folder> | --record <slug>) | --list | --forget <branch>';
if (unknown.length) stop(`Don't know ${unknown.join(' ')}. ${USAGE}`, 2);

const pages = value('--pages') ?? pagesFile(root);

if (args.options.some((o) => o.name === '--list')) {
  const mockups = Object.entries(readPages(pages)).filter(([key]) => key.startsWith('mockup:'));
  if (!mockups.length) console.log('No mockup pages are recorded.');
  for (const [key, p] of mockups)
    console.log(
      `${key.slice('mockup:'.length)}  ${(p.ids ?? []).join(',')}  ${p.slug}  ${p.publishedAt.slice(0, 19)}Z`,
    );
  process.exit(0);
}

const forget = value('--forget');
if (forget) {
  if (!readPages(pages)[mockupKey(forget)]) stop(`No mockup page is recorded for ${forget}.`);
  recordPage(pages, mockupKey(forget), null);
  console.log(`Forgot the mockup page of ${forget}.`);
  process.exit(0);
}

const ids = (value('--ids') ?? '').split(',').filter(Boolean);
if (!ids.length || ids.some((id) => !/^[A-Z]{3}-\d+$/.test(id))) stop(USAGE, 2);

const branch =
  value('--branch') ??
  execFileSync('git', ['-C', root, 'branch', '--show-current'], { encoding: 'utf8' }).trim();

const slug = value('--record');
if (slug) {
  if (!branch) stop('No branch is checked out: a mockup page belongs to the branch of its spec.');
  recordPage(pages, mockupKey(branch), { slug, publishedAt: new Date().toISOString(), ids });
  console.log(`Recorded the mockup page of ${branch} (${ids.join(', ')}).`);
  process.exit(0);
}

const drawingFile = value('--screens');
const outDir = value('--out');
if (!drawingFile || !outDir) stop(USAGE, 2);
const out = resolve(outDir);

const drawing = readFileSync(drawingFile, 'utf8');
const css = read('src/client/styles.css');
const { screens, problems } = readScreens(drawing, css);
if (problems.length) stop(`${drawingFile}:\n${problems.map((p) => `  ${p}`).join('\n')}`);

const requirements = read('docs/requirements.md');
const specs = readdirSync(join(root, 'docs/specs'))
  .filter((f) => f.endsWith('.md'))
  .map((f) => read(`docs/specs/${f}`));
const parts = ids.map(
  (id) =>
    specPart(requirements, specs, id) ??
    stop(`${id} isn't in docs/requirements.md and docs/specs yet: write the spec first.`),
);

const title = parts.map((p) => p.title).join(', ');
const files: Record<string, string> = {
  'index.html': mockupPage(parts, screens),
  'phone.html': framePage(drawing, 'phone', title),
  'mac.html': framePage(drawing, 'mac', title),
  'phone.css': stylesFor(css, 'phone'),
  'mac.css': stylesFor(css, 'mac'),
};
mkdirSync(out, { recursive: true });
// The page's files are written over, and removed when the check below fails: never the drawing, which isn't committed.
if (dirname(realpathSync.native(drawingFile)) === realpathSync.native(out))
  stop(`${drawingFile} is in the --out folder: keep the drawing outside it.`);
for (const [name, text] of Object.entries(files)) writeFileSync(join(out, name), text);

// A drawing may start from an issue, so nothing is left to send when personal data is found (docs/process.md § 10).
const paths = Object.keys(files).map((name) => join(out, name));
const check = spawnSync(
  process.execPath,
  [join(root, 'scripts/check-privacy.ts'), '--file', ...paths],
  {
    cwd: root,
    encoding: 'utf8',
  },
);
if (check.status !== 0) {
  for (const p of paths) rmSync(p, { force: true });
  stop(`${check.stderr}The mockup's files were removed.`);
}

console.log(
  JSON.stringify(
    {
      title: `Mockup: ${title}`,
      files: Object.keys(files).map((as) => ({ as, path: join(out, as) })),
      slug: readPages(pages)[mockupKey(branch)]?.slug ?? null,
    },
    null,
    2,
  ),
);
