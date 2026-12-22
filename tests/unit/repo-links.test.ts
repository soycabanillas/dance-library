// The links of the guide's private page to the repository on GitHub, and the one exception the privacy check makes for
// them (docs/process.md § 10, ADR 0014). Tooling, so no requirement ID.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { markdownToHtml } from '../../scripts/lib/markdown.ts';
import { GUIDE } from '../../scripts/lib/pages.ts';
import { scanPage } from '../../scripts/lib/privacy.ts';
import {
  foreignMarkup,
  repositoryLink,
  repositoryUrl,
  withoutRepositoryLinks,
} from '../../scripts/lib/repo-links.ts';

const REPO = 'https://github.com/some-owner/some-repo';
const TRACKED = ['CHANGELOG.md', 'docs/process.md', 'docs/specs/player.md', GUIDE];
const link = (href: string) => repositoryLink(REPO, GUIDE, href, TRACKED);

describe("the guide's links to GitHub", () => {
  it("reads the repository's address from origin, however it is written", () => {
    for (const remote of [
      `${REPO}.git`,
      `${REPO}\n`,
      `${REPO}/`,
      'git@github.com:some-owner/some-repo.git',
    ])
      expect(repositoryUrl(remote), remote).toBe(REPO);
    expect(repositoryUrl('https://example.test/some-owner/some-repo.git')).toBeNull();
    expect(repositoryUrl('/tmp/some-repo')).toBeNull();
  });

  it('points a file to blob/main and a folder to tree/main, keeping the heading', () => {
    expect(link('process.md')).toBe(`${REPO}/blob/main/docs/process.md`);
    expect(link('../CHANGELOG.md')).toBe(`${REPO}/blob/main/CHANGELOG.md`);
    expect(link('process.md#10-privacy')).toBe(`${REPO}/blob/main/docs/process.md#10-privacy`);
    expect(link('specs/')).toBe(`${REPO}/tree/main/docs/specs`);
    expect(link('specs')).toBe(`${REPO}/tree/main/docs/specs`);
  });

  it('leaves other addresses alone, and stops on a path that is not in the repository', () => {
    for (const href of ['https://example.test/process.md', '#section', 'mailto:x', '/process.md'])
      expect(link(href), href).toBeNull();
    for (const href of ['gone.md', 'Process.md', 'spec', '../../process.md'])
      expect(() => link(href), href).toThrow(`${GUIDE} links to ${href}, which isn't in`);
  });

  it('stops on a heading or a file name that --guide would refuse, naming the link', () => {
    const files = [...TRACKED, "docs/ana's.md", "docs/ana's/x.md", 'docs/a&b.md', 'docs/año.md'];
    const to = (href: string) => repositoryLink(REPO, GUIDE, href, files);
    for (const href of [
      'process.md#1.2-versions',
      'process.md#a b',
      'process.md#a%20b',
      'process.md#a#b',
      "process.md#ana's",
      "ana's.md",
      "ana's/",
      "ana's/x.md#a",
    ])
      expect(() => to(href), href).toThrow(`${GUIDE} links to ${href}, which --guide refuses`);
    // What it doesn't stop on, --guide lets through.
    for (const href of [
      'process.md#10-privacy',
      'process.md#canción_1',
      'a&b.md',
      'año.md#a',
      'specs/',
    ]) {
      const { html } = markdownToHtml(`[x](${href})`, to);
      expect(
        scanPage('p', withoutRepositoryLinks(html, REPO, files), ['some-owner']),
        href,
      ).toEqual([]);
    }
  });

  it('every relative link of the real guide is in the repository, and every document it names is a link', () => {
    const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
    const md = readFileSync(GUIDE, 'utf8');
    const { html } = markdownToHtml(md, (href) => repositoryLink(REPO, GUIDE, href, tracked));
    for (const f of ['docs/process.md', 'docs/testing.md', 'CHANGELOG.md'])
      expect(html).toContain(`<a href="${REPO}/blob/main/${f}" rel="noreferrer">${f}</a>`);
    expect(html).toContain(
      `<a href="${REPO}/tree/main/docs/specs" rel="noreferrer">docs/specs/</a>`,
    );
    expect(
      md.match(/`(?:docs\/[^`]*|[^`\s]+\.md)`/g),
      'the guide names a document as code: write a link instead, [docs/x.md](x.md)',
    ).toBeNull();
    expect(md).not.toContain('github.com');
  });
});

describe("the privacy check of the guide's page", () => {
  const FILES = [
    ...TRACKED,
    'a.md',
    'Lindy Friends.md',
    '.claude/skills/a..b/x.md',
    'docs/año.md',
    'docs/Canción.md',
  ];
  const TERMS = ['some-owner', 'Lindy Friends', 'Canción'];
  /** The private terms found on a page, in the order of the page. */
  const terms = (html: string) =>
    scanPage('page.html', withoutRepositoryLinks(html, REPO, FILES), TERMS).map(
      (f) => TERMS[Number(/\d+/.exec(f.hint)![0]) - 1],
    );
  const found = (html: string) => terms(html).length;

  it("lets through a link to the repository's own files and folders", () => {
    expect(found(`<a href="${REPO}/blob/main/docs/process.md#a" rel="noreferrer">x</a>`)).toBe(0);
    expect(found(`<a href="${REPO}/tree/main/docs/specs">x</a>`)).toBe(0);
  });

  it('still refuses the name anywhere else, and a private term in such a link', () => {
    for (const html of [
      '<p>some-owner</p>',
      `<p>${REPO}/blob/main/docs/process.md</p>`,
      `<a href="${REPO}/blob/main/a.md">${REPO}/blob/main/a.md</a>`,
      `<a title="some-owner" href="${REPO}/blob/main/a.md">x</a>`,
      `<a href="${REPO}">x</a>`,
      `<a href="${REPO}/settings">x</a>`,
      `<a href="${REPO}-two/blob/main/a.md">x</a>`,
      '<a href="https://github.com/some-owner">x</a>',
      '<a href="https://github.com/some-owner/other/blob/main/a.md">x</a>',
      `<img src="${REPO}/blob/main/a.md">`,
      `<a href="${REPO}/blob/main/some-owner.md">x</a>`,
      `<a href="${REPO}/blob/main/a.md">Lindy <b>Friends</b></a>`,
      `<a href="${REPO}/blob/main/a.md">Lindy <strong>Friends</strong></a>`,
      // Not a link, though it is written like one.
      `<!-- <a href="${REPO}/blob/main/a.md"> -->`,
      `<!-- <a href="${REPO}/blob/main/a.md">`,
      `<script>'<a href="${REPO}/blob/main/a.md">'</script>`,
      `<style>/* <a href="${REPO}/blob/main/a.md"> */</style>`,
      `<title><a href="${REPO}/blob/main/a.md"></title>`,
      `<p title='<a href="${REPO}/blob/main/a.md">'>x</p>`,
    ])
      expect(found(html), html).toBeGreaterThan(0);
  });

  it("refuses the address outside a link's target, also in HTML the guide's page has", () => {
    const at = `${REPO}/blob/main/a.md`;
    for (const html of [
      `<p>${at}</p>`,
      `<p title="${at}">x</p>`,
      `<meta name="a" content="${at}">`,
      `<a rel="noreferrer" href="${at}">x</a>`,
      `<a href="${at}" rel="noreferrer" title="x">x</a>`,
      `<a href="#a" title="${at}">x</a>`,
      `<style>a{background:url(${at})}</style>`,
      `<script>const a = '${at}'</script>`,
      `<title>${at}</title>`,
    ]) {
      expect(foreignMarkup(html), html).toBeNull();
      expect(terms(html), html).toEqual(['some-owner']);
    }
  });

  it("knows every tag the guide's converter can write", () => {
    const { html } = markdownToHtml(
      [
        '# A `b` & <c>\n## D\n### E\n#### F',
        '**b** _i_ `c` <x> [s](https://example.test/a?b=1&c="d") [f](process.md) [g](/gone) [h](#d)',
        '- a\n  - b\n\n3. c\n4. d',
        '| a | b |\n| --- | --- |\n| `<c>` | "d" |',
        '> quote\n> - in it',
        '```html\n<!-- c --><xmp>\n```',
      ].join('\n\n'),
      link,
    );
    for (const tag of [
      'h1',
      'h4',
      'ol start="3"',
      'ul',
      'em',
      'strong',
      'blockquote',
      'table',
      'pre',
    ])
      expect(html).toContain(`<${tag}`);
    expect(foreignMarkup(html)).toBeNull();
  });

  it('reads the path as a browser does: a private term it encodes is still found', () => {
    const page = (path: string) =>
      markdownToHtml(`[x](${path})`, (href) => repositoryLink(REPO, GUIDE, href, [`docs/${path}`]))
        .html;
    expect(page('Canción.md')).toContain('Canci%C3%B3n.md');
    // Only the term is found: the address itself is one the check lets through.
    expect(terms(page('Canción.md'))).toEqual(['Canción']);
    expect(terms(page('año.md'))).toEqual([]);
    expect(terms(`<a href="${REPO}/blob/main/Lindy%20Friends.md">x</a>`)).toEqual([
      'Lindy Friends',
    ]);
    expect(terms(`<a href="${REPO}/blob/main/a.md#Canción">x</a>`)).toEqual(['Canción']);
    // A heading written with %XX isn't let through, and the term in it is found too.
    expect(terms(`<a href="${REPO}/blob/main/a.md#Lindy%20Friends">x</a>`)).toEqual([
      'some-owner',
      'Lindy Friends',
    ]);
  });

  it("refuses HTML the guide's page never has, where an address may not be a link", () => {
    const a = `<a href="${REPO}/blob/main/a.md">x</a>`;
    for (const html of [
      `<xmp>${a}</xmp>`,
      `<XMP>${a}</XMP>`,
      `<noscript>${a}</noscript>`,
      `<iframe>${a}</iframe>`,
      `<noembed>${a}</noembed>`,
      `<noframes>${a}</noframes>`,
      `<plaintext>${a}`,
      `<textarea>${a}</textarea>`,
      `<template>${a}</template>`,
      `<svg><![CDATA[${a}]]></svg>`,
      `<![CDATA[${a}]]>`,
      `<!-- x -->${a}`,
      `<!-->${a}-->`,
      `<!ENTITY x '${a}'>`,
      `<!DOCTYPE html><!DOCTYPE x "${a}">`,
      `<?x ${a}?>`,
      `</ ${a}>`,
      `<p ${a}`,
      `<p title="${a}`,
      `<p title='x${a}'>`,
      `<p title=x"${a}">`,
      `${a}<p`,
      `1 < 2 ${a}`,
      `<script>${a}</script>`,
      `<script><!--<script></script>${a}--></script>`,
      `<script src="x">${a}</script>`,
      `<style>${a}</style>`,
      `<title>${a}`,
    ]) {
      expect(foreignMarkup(html), html).not.toBeNull();
      expect(terms(html), html).toContain('some-owner');
    }
    expect(foreignMarkup(`<!DOCTYPE html>\n<p id="a">x &lt; y</p>\n<xmp>`)).toEqual({
      line: 3,
      hint: '<xm…',
    });
    expect(
      foreignMarkup(
        `<!DOCTYPE html>\n<title>a</title><style>a>b{}</style>${a}<script>1>0</script>`,
      ),
    ).toBeNull();
  });

  it('refuses an address that is not exactly a file or folder of main', () => {
    for (const path of [
      '../../settings',
      'docs/../../../settings',
      '%2e%2E/%2e./settings',
      '.&#46;/../settings',
      '..',
      './a.md',
      '..\\..\\settings',
      '.\t./.\n./settings',
      '..&bsol;..&bsol;settings',
      '.&Tab;./.&NewLine;./settings',
      'a%zz.md',
      'gone.md',
      'A.md',
      'docs/specs',
      'a.md?x=1',
      'a.md#x&bsol;y',
      '',
    ])
      expect(found(`<a href="${REPO}/blob/main/${path}">x</a>`), path).toBeGreaterThan(0);
    expect(found(`<a href="${REPO}/tree/main/a.md">x</a>`)).toBeGreaterThan(0);
    expect(found(`<a href="${REPO}/tree/main/.claude/skills/a..b">x</a>`)).toBe(0);
  });

  it('only --guide makes the exception: --file and the tracked files refuse the same address', () => {
    const d = mkdtempSync(join(tmpdir(), 'dl-guide-privacy-'));
    try {
      const git = (...args: string[]) => execFileSync('git', ['-C', d, ...args]);
      git('init', '-q');
      git('remote', 'add', 'origin', `${REPO}.git`);
      cpSync('scripts', join(d, 'scripts'), { recursive: true });
      mkdirSync(join(d, '.git/info'), { recursive: true });
      writeFileSync(join(d, '.git/info/privacy-denylist'), 'some-owner\n');
      writeFileSync(join(d, 'ok.html'), `<a href="${REPO}/blob/main/a.md">x</a>`);
      writeFileSync(join(d, 'bad.html'), `<a href="${REPO}/blob/main/a.md">some-owner</a>`);
      writeFileSync(join(d, 'a.md'), '');
      git('add', 'a.md');
      const check = (...args: string[]) =>
        spawnSync(process.execPath, ['scripts/check-privacy.ts', ...args], {
          cwd: d,
          env: { ...process.env, INIT_CWD: d },
        }).status;
      // Refused for its HTML alone, though nothing private is on it.
      writeFileSync(join(d, 'foreign.html'), '<xmp>x</xmp>');
      expect(check('--guide', 'foreign.html')).toBe(1);
      expect(check('--file', 'foreign.html')).toBe(0);
      expect(check('--guide', 'ok.html')).toBe(0);
      expect(check('--guide', 'bad.html')).toBe(1);
      expect(check('--guide=ok.html')).toBe(0);
      expect(check('--guide=bad.html')).toBe(1);
      expect(check('--file', 'ok.html')).toBe(1);
      expect(check('--guide')).toBe(2);
      expect(check('--guide=')).toBe(2);
      expect(check('--file=')).toBe(2);
      expect(check('--guide', 'ok.html', 'bad.html')).toBe(2);
      expect(check('--guide', 'ok.html', '--file')).toBe(2);
      git('add', 'ok.html');
      expect(check()).toBe(1);
      expect(check('--staged')).toBe(1);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 30_000);

  it('the page made from the real guide passes --guide and not --file; a link --guide would refuse stops it', () => {
    const d = mkdtempSync(join(tmpdir(), 'dl-guide-page-'));
    try {
      const git = (...args: string[]) => execFileSync('git', ['-C', d, ...args]);
      git('init', '-q');
      git('remote', 'add', 'origin', `${REPO}.git`);
      for (const f of ['scripts', 'docs', 'CHANGELOG.md'])
        cpSync(f, join(d, f), { recursive: true });
      writeFileSync(join(d, '.git/info/privacy-denylist'), 'some-owner\n');
      git('add', '.');
      const run = (script: string, ...args: string[]) =>
        spawnSync(process.execPath, [`scripts/${script}`, ...args], {
          cwd: d,
          encoding: 'utf8',
          env: { ...process.env, INIT_CWD: d },
        });
      const made = run('render-guide.ts', '--out', join(d, 'page.html'));
      expect(made.status, made.stderr).toBe(0);
      const guide = run('check-privacy.ts', '--guide', 'page.html');
      expect(guide.status, guide.stderr).toBe(0);
      expect(run('check-privacy.ts', '--file', 'page.html').status).toBe(1);

      writeFileSync(join(d, GUIDE), '# Guide\n\n[x](process.md#1.2-versions)\n');
      const stopped = run('render-guide.ts', '--out', join(d, 'other.html'));
      expect(stopped.status).toBe(1);
      expect(stopped.stderr).toContain('process.md#1.2-versions');
      expect(existsSync(join(d, 'other.html'))).toBe(false);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 30_000);
});
