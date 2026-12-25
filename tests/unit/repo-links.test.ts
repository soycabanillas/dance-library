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
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { escapeHtml, markdownToHtml } from '../../scripts/lib/markdown.ts';
import { GUIDE } from '../../scripts/lib/pages.ts';
import { scanPage } from '../../scripts/lib/privacy.ts';
import {
  foreignMarkup,
  onlyGuideMarkup,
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

  it("stops on a link the page's privacy check would refuse, naming it", () => {
    const tracked = [...TRACKED, "docs/ana's.md", "docs/ana's/x.md", 'docs/a & b.md'];
    const to = (href: string) => repositoryLink(REPO, GUIDE, href, tracked);
    for (const href of ['process.md#1.-privacy', 'process.md#a%20b', "ana's.md", "ana's/"])
      expect(() => to(href), href).toThrow(
        `${GUIDE} links to ${href}, which check:privacy --guide would refuse`,
      );
    // What it returns, the check lets through.
    for (const href of ['process.md#', 'process.md#10-año_x', 'a & b.md', 'specs/'])
      expect(
        withoutRepositoryLinks(`<a href="${escapeHtml(to(href)!)}">`, REPO, tracked),
        href,
      ).not.toContain(REPO);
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
    expect(onlyGuideMarkup(html), 'new markup? add it to GUIDE_MARKUP').toBe(true);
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
  /** The private terms found on a page. */
  const terms = (html: string) =>
    scanPage('page.html', withoutRepositoryLinks(html, REPO, FILES), TERMS).map(
      (f) => TERMS[Number(f.hint.replace('term #', '')) - 1],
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

  it('reads the path as a browser does: a private term it encodes is still found', () => {
    const page = (path: string) =>
      markdownToHtml(`[x](${path})`, (href) => repositoryLink(REPO, GUIDE, href, [`docs/${path}`]))
        .html;
    expect(page('Canción.md')).toContain('Canci%C3%B3n.md');
    expect(terms(page('Canción.md'))).toEqual(['Canción']);
    expect(found(page('año.md'))).toBe(0);
    // The link itself is let through, so the only finding is the term in its path.
    expect(terms(`<a href="${REPO}/blob/main/Lindy%20Friends.md">x</a>`)).toEqual([
      'Lindy Friends',
    ]);
    // A heading is never written encoded, so the address is refused too.
    expect(terms(`<a href="${REPO}/blob/main/a.md#Lindy%20Friends">x</a>`)).toEqual([
      'some-owner',
      'Lindy Friends',
    ]);
  });

  it('makes no exception on a page with markup the guide never writes', () => {
    const a = `<a href="${REPO}/blob/main/a.md">`;
    for (const html of [
      ...['xmp', 'iframe', 'noembed', 'noframes', 'noscript', 'textarea', 'svg'].map(
        (e) => `<${e}>${a}x</a></${e}>`,
      ),
      `<plaintext>${a}x</a>`,
      `<p>x</p><PLAINTEXT>${a}x</a>`,
      `<![CDATA[${a}]]>`,
      `<svg><![CDATA[${a}]]></svg>`,
      `<?x ${a}?>`,
      `<!x ${a}>`,
      `</ ${a}>`,
      `<p title="${a}x</a>`,
      `<p title='${a}x</a>`,
      `<p title=">${a}x</a>`,
      `<p title=x"${a}x</a>`,
      `<p ${a}x</a>`,
      `<p\u00a0title="x">${a}x</a>`,
      `<title>${a}x</a></title>`,
      `<script>${a}`,
      `<style>${a}</style >`,
      // One such element anywhere is enough.
      `${a}x</a><xmp></xmp>`,
    ])
      expect(terms(html), html).toContain('some-owner');
  });

  it("keeps the exception for all the markup of the guide's page", () => {
    const d = mkdtempSync(join(tmpdir(), 'dl-guide-page-'));
    try {
      const git = (...args: string[]) => execFileSync('git', ['-C', d, ...args]);
      git('init', '-q');
      git('remote', 'add', 'origin', `${REPO}.git`);
      cpSync('scripts', join(d, 'scripts'), { recursive: true });
      mkdirSync(join(d, 'docs'));
      writeFileSync(join(d, 'a.md'), '');
      writeFileSync(
        join(d, GUIDE),
        [
          '# A <guide> & "more"',
          '## 1. One [a](../a.md)',
          '### Two\n\n#### Three',
          'Text **bold** _italic_ `<code>` [a](../a.md#x) [s](https://example.test/) [h](#two), 1 < 2.',
          '- one\n  - two\n\n3. three',
          '> quote [a](../a.md)',
          '```sh\necho "<p title=\'>"\n```',
          '| A | B |\n| --- | --- |\n| [a](../a.md) | b |',
        ].join('\n\n'),
      );
      git('add', 'a.md');
      execFileSync(process.execPath, ['scripts/render-guide.ts', '--out', 'page.html'], { cwd: d });
      const html = readFileSync(join(d, 'page.html'), 'utf8');
      expect(html.split(`${REPO}/blob/main/a.md`)).toHaveLength(5); // four links
      expect(withoutRepositoryLinks(html, REPO, ['a.md'])).not.toContain(REPO);
      // A link the check would refuse stops the script, and leaves no page.
      writeFileSync(join(d, GUIDE), '# A\n\n[a](../a.md#1.-one)\n');
      const stopped = spawnSync(
        process.execPath,
        ['scripts/render-guide.ts', '--out', 'refused.html'],
        { cwd: d, encoding: 'utf8' },
      );
      expect(stopped.status).toBe(1);
      expect(stopped.stderr).toContain('../a.md#1.-one');
      expect(existsSync(join(d, 'refused.html'))).toBe(false);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('refuses a page with such markup even when nothing private is on it, naming the line', () => {
    const a = `<a href="${REPO}/blob/main/a.md">x</a>`;
    for (const html of [
      `<template>${a}</template>`,
      `<!-- x -->${a}`,
      `<!-->${a}-->`,
      `<!ENTITY x '${a}'>`,
      `<!DOCTYPE html><!DOCTYPE x "${a}">`,
      `${a}<p`,
      `1 < 2 ${a}`,
      `<script><!--<script></script>${a}--></script>`,
      `<script src="x">${a}</script>`,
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
      // Refused for its markup alone, though nothing private is on it.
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
      for (const f of ['scripts', 'docs']) cpSync(f, join(d, f), { recursive: true });
      // The guide may link to any file of the repository; what is in them doesn't matter here.
      for (const f of execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0'))
        if (f && !existsSync(join(d, f))) {
          mkdirSync(dirname(join(d, f)), { recursive: true });
          writeFileSync(join(d, f), '{}'); // valid also where Node reads it (package.json)
        }
      mkdirSync(join(d, '.git/info'), { recursive: true });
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
