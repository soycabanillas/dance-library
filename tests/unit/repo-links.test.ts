// The links of the guide's private page to the repository on GitHub, and the one exception the privacy check makes for
// them (docs/process.md § 10, ADR 0014). Tooling, so no requirement ID.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { markdownToHtml } from '../../scripts/lib/markdown.ts';
import { GUIDE } from '../../scripts/lib/pages.ts';
import { scanPage } from '../../scripts/lib/privacy.ts';
import {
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
  const FILES = [...TRACKED, 'a.md', '.claude/skills/a..b/x.md', 'docs/año.md', 'docs/Canción.md'];
  const found = (html: string) =>
    scanPage('page.html', withoutRepositoryLinks(html, REPO, FILES), [
      'some-owner',
      'Lindy Friends',
      'Canción',
    ]).length;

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
    expect(found(page('Canción.md'))).toBeGreaterThan(0);
    expect(found(page('año.md'))).toBe(0);
    expect(found(`<a href="${REPO}/blob/main/Lindy%20Friends.md">x</a>`)).toBeGreaterThan(0);
    expect(found(`<a href="${REPO}/blob/main/a.md#Lindy%20Friends">x</a>`)).toBeGreaterThan(0);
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
});
