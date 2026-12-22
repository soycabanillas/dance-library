// Renders docs/working-with-claude.md as one standalone HTML page, for the private Claude page the user bookmarks
// (docs/process.md § 10). Its relative links open the documents on GitHub: their address comes from `origin`, never from
// the repository's files. The page's slug and the hash of what it was made from (the guide, this script and the
// ones it uses) are kept outside the repository, in <git common dir>/info/artifact-pages.json, shared by every worktree.
// A new element in the template also goes in `GUIDE_MARKUP` (scripts/lib/repo-links.ts), or the privacy check refuses
// the page's links to GitHub.
//   node scripts/render-guide.ts --out <file.html>   writes the page; prints the source hash and whether the
//                                                     published page is stale (its sources changed since)
//   node scripts/render-guide.ts --record <slug>      records the slug and the current hash after publishing
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { escapeHtml, markdownToHtml } from './lib/markdown.ts';
import { GUIDE, guideHash, pagesFile, readPages, recordPage } from './lib/pages.ts';
import { repositoryLink, repositoryUrl } from './lib/repo-links.ts';

const root = join(import.meta.dirname, '..');
const md = readFileSync(join(root, GUIDE), 'utf8');
const sourceHash = guideHash(root);

const recordFile = pagesFile(root);

const args = process.argv.slice(2);
const value = (flag: string) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

const recordSlug = value('--record');
if (recordSlug) {
  recordPage(recordFile, 'guide', {
    slug: recordSlug,
    sourceHash,
    publishedAt: new Date().toISOString(),
  });
  console.log(`Recorded the guide page ${recordSlug} at ${sourceHash.slice(0, 12)}.`);
  process.exit(0);
}

const out = value('--out');
if (!out) {
  console.error('Usage: node scripts/render-guide.ts --out <file.html> | --record <slug>');
  process.exit(2);
}

const git = (...args: string[]) =>
  execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });

let converted: ReturnType<typeof markdownToHtml>;
try {
  const repository = repositoryUrl(git('remote', 'get-url', 'origin'));
  if (!repository)
    throw new Error("origin isn't a GitHub repository, so its links have no address.");
  const tracked = git('ls-files', '-z').split('\0').filter(Boolean);
  // The title becomes the page's header; a blank line in its place keeps the guide's line numbers in errors.
  converted = markdownToHtml(md.replace(/^# .*\n/, '\n'), (href) =>
    repositoryLink(repository, GUIDE, href, tracked),
  );
} catch (e) {
  console.error(`The guide can't be made into a page: ${(e as Error).message}`);
  process.exit(1);
}
const { html, headings } = converted;
const title = /^# (.*)$/m.exec(md)?.[1] ?? 'Working with Claude';
const toc = headings
  .filter((h) => h.level === 2)
  .map((h) => `<a href="#${h.id}">${h.label.replace(/^\d+\.\s*/, '')}</a>`)
  .join('');

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="claude:search" content="A one-page guide to asking Claude for changes to a personal swing dance video app: which project skill to start for each situation, copy-paste request templates, what to check at the spec and merge gates, reviewing a pull request from a phone, and what never to do. Dark pages with amber accents, a row of section links, copy buttons on every template and links to the project's documents.">
<style>
:root{color-scheme:light dark;--bg:light-dark(#faf8ff,#15121f);--panel:light-dark(#efeaf8,#1f1b2e);--line:light-dark(#d9d0ea,#3a3355);--ink:light-dark(#1b1630,#f1edf9);--muted:light-dark(#5b5275,#a89fc2);--accent:light-dark(#8a5a00,#f5b942);--link:light-dark(#1f5fa8,#7cc4ff)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,Helvetica,Arial,sans-serif;overflow-x:clip}
header{background:var(--panel);border-bottom:1px solid var(--line);padding:28px 16px 18px}
header div,main{max-width:860px;margin:0 auto}
h1{font-size:clamp(28px,6vw,40px);line-height:1.08;margin:0 0 8px}
header p{margin:0;color:var(--muted)}
nav{position:static;display:flex;gap:8px;overflow-x:auto;padding:10px 16px;background:var(--bg);border-bottom:1px solid var(--line)}
nav a{flex:none;padding:8px 12px;border:1px solid var(--line);border-radius:999px;color:var(--ink);text-decoration:none;font-size:14px;min-height:44px;display:inline-flex;align-items:center}
nav a:hover,nav a:focus-visible{border-color:var(--accent)}
@media(min-width:900px){nav{position:sticky;top:0;z-index:1;justify-content:center}}
main{padding:8px 16px 64px}
h2{font-size:24px;margin:40px 0 12px;padding-top:8px;border-top:2px solid var(--accent)}
h3{font-size:18px;margin:24px 0 8px}
a{color:var(--link)}
code{font:0.9em ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:1px 5px;overflow-wrap:anywhere}
.code{position:relative;margin:12px 0}
pre{margin:0;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px;overflow-x:auto}
pre code{border:0;padding:0;background:none;font-size:14px;line-height:1.5;white-space:pre}
.copy{position:absolute;top:6px;right:6px;min-height:44px;min-width:64px;padding:0 12px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:inherit;font-size:14px;cursor:pointer}
.copy:focus-visible,nav a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;margin:12px 0;font-size:15px}
th,td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid var(--line)}
th{color:var(--muted);font-weight:600}
li{margin:4px 0}
blockquote{margin:12px 0;padding:4px 16px;border-left:3px solid var(--accent);color:var(--muted)}
strong{font-weight:650}
@media(max-width:600px){table{font-size:14px}.stack thead{display:none}.stack tr{display:grid;padding-block:10px;border-bottom:1px solid var(--line)}.stack td{display:flow-root;border:0;padding:3px 0;padding-inline-start:8em;text-align:start}.stack td::before{content:attr(data-l);float:inline-start;width:7.5em;margin-inline-start:-8em;white-space:normal;color:var(--muted)}.stack td:empty{display:none}}
@media(prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}
html{scroll-padding-top:72px}
</style>
</head>
<body>
<header><div><h1>${escapeHtml(title)}</h1><p>Which skill to start, what to write, and what to check before you say “merge”.</p></div></header>
<nav aria-label="Sections">${toc}</nav>
<main>
${html}
</main>
<script>
{
  for (const t of document.querySelectorAll('table.stack')) {
    const names = [...t.querySelectorAll('thead th')].map((th) => th.textContent);
    for (const tr of t.querySelectorAll('tbody tr'))
      [...tr.children].forEach((td, i) => (td.dataset.l = names[i] || ''));
  }
  for (const b of document.querySelectorAll('button.copy'))
    b.addEventListener('click', async () => {
      const text = b.parentElement.querySelector('code').textContent;
      try {
        await navigator.clipboard.writeText(text);
        b.textContent = 'Copied';
      } catch {
        b.textContent = 'Select and copy';
      }
      setTimeout(() => (b.textContent = 'Copy'), 2000);
    });
}
</script>
</body>
</html>
`;

writeFileSync(out, page);
const published = readPages(recordFile).guide;
console.log(
  JSON.stringify({
    out,
    sourceHash,
    slug: published?.slug ?? null,
    stale: !published || published.sourceHash !== sourceHash,
  }),
);
