// Makes the spec gate's mockup page (docs/mockups.md), a folder of files for a private Claude page.
//   node scripts/mockup.ts --ids COL-5[,COL-6] --screens <file.html> --out <folder>
//       writes index.html, phone.html, mac.html and the frames' stylesheets, and checks them for personal data;
//       prints the files to send and the page already recorded for these IDs, if any
//   node scripts/mockup.ts --ids COL-5 --record <slug>   records the page after it's created or updated
//   node scripts/mockup.ts --list                        the recorded mockup pages, with their branches
//   node scripts/mockup.ts --forget <ids>                drops the record of a page that was deleted
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readArgs, valueOptions } from './lib/cli-args.ts';
import {
  framePage,
  mockupPage,
  readScreens,
  requirementMarkdown,
  specSection,
  stylesFor,
  type SpecPart,
} from './lib/mockup.ts';
import { pagesFile, readPages, recordPage } from './lib/pages.ts';

const root = join(import.meta.dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
function stop(why: string, code = 1): never {
  console.error(why);
  process.exit(code);
}

const NAMES = ['--ids', '--screens', '--out', '--record', '--forget'];
const args = readArgs(process.argv.slice(2), valueOptions(...NAMES));
const value = (name: string) => args.options.find((o) => o.name === name)?.value ?? undefined;
const unknown = [
  ...args.options.filter((o) => ![...NAMES, '--list'].includes(o.name)).map((o) => o.name),
  ...args.positionals.map((p) => p.value),
];
const USAGE =
  'Usage: node scripts/mockup.ts --ids <ID,…> (--screens <file.html> --out <folder> | --record <slug>) | --list | --forget <ID,…>';
if (unknown.length) stop(`Don't know ${unknown.join(' ')}. ${USAGE}`, 2);

const keyOf = (ids: string) => `mockup:${ids}`;
const pages = pagesFile(root);

if (args.options.some((o) => o.name === '--list')) {
  const mockups = Object.entries(readPages(pages)).filter(([key]) => key.startsWith('mockup:'));
  if (!mockups.length) console.log('No mockup pages are recorded.');
  for (const [key, p] of mockups)
    console.log(
      `${key.slice('mockup:'.length)}  ${p.slug}  ${p.branch}  ${p.publishedAt.slice(0, 10)}`,
    );
  process.exit(0);
}

const forget = value('--forget');
if (forget) {
  if (!readPages(pages)[keyOf(forget)]) stop(`No mockup page is recorded for ${forget}.`);
  recordPage(pages, keyOf(forget), null);
  console.log(`Forgot the mockup page of ${forget}.`);
  process.exit(0);
}

const ids = (value('--ids') ?? '').split(',').filter(Boolean);
if (!ids.length || ids.some((id) => !/^[A-Z]{3}-\d+$/.test(id))) stop(USAGE, 2);

const slug = value('--record');
if (slug) {
  const branch = execFileSync('git', ['-C', root, 'branch', '--show-current'], {
    encoding: 'utf8',
  });
  recordPage(pages, keyOf(ids.join(',')), {
    slug,
    publishedAt: new Date().toISOString(),
    branch: branch.trim(),
  });
  console.log(`Recorded the mockup page of ${ids.join(', ')}.`);
  process.exit(0);
}

const drawingFile = value('--screens');
const outDir = value('--out');
if (!drawingFile || !outDir) stop(USAGE, 2);
const out = resolve(outDir);

const drawing = readFileSync(drawingFile, 'utf8');
const { screens, problems } = readScreens(drawing);
if (problems.length) stop(`${drawingFile}:\n${problems.map((p) => `  ${p}`).join('\n')}`);

const requirements = read('docs/requirements.md');
const specs = readdirSync(join(root, 'docs/specs'))
  .filter((f) => f.endsWith('.md'))
  .map((f) => read(`docs/specs/${f}`));
const parts = ids.map((id): SpecPart => {
  const requirement = requirementMarkdown(requirements, id);
  const section = specs.map((s) => specSection(s, id)).find(Boolean);
  if (!requirement || !section)
    stop(
      `${id} isn't in ${requirement ? 'docs/specs' : 'docs/requirements.md'} yet: write the spec first.`,
    );
  return { title: section.title, requirement, criteria: section.body };
});

const css = read('src/client/styles.css');
const title = parts.map((p) => p.title).join(', ');
const files: Record<string, string> = {
  'index.html': mockupPage(parts, screens),
  'phone.html': framePage(drawing, 'phone', title),
  'mac.html': framePage(drawing, 'mac', title),
  'phone.css': stylesFor(css, 'phone'),
  'mac.css': stylesFor(css, 'mac'),
};
mkdirSync(out, { recursive: true });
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
      slug: readPages(pages)[keyOf(ids.join(','))]?.slug ?? null,
    },
    null,
    2,
  ),
);
