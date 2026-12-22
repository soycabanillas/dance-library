// The private Claude pages made from this repository (docs/process.md § 10): the guide and the spec-gate mockups.
// Their addresses never reach the repository: they're kept in <git common dir>/info/artifact-pages.json, which every
// worktree shares. scripts/render-guide.ts, scripts/mockup.ts and scripts/audit-drift.ts use it.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface PageRecord {
  slug: string;
  publishedAt: string;
  /** The guide: the hash of what the page was made from. */
  sourceHash?: string;
  /** A mockup: the requirements it shows. */
  ids?: string[];
}
export type PageRecords = Record<string, PageRecord>;

/** A mockup's key: one page per branch, so the link stays the same while the spec and its IDs change. */
export const mockupKey = (branch: string) => `mockup:${branch}`;

/** The user's guide, and everything its page is made from: a change to the renderer changes the page too. */
export const GUIDE = 'docs/working-with-claude.md';
const GUIDE_SOURCES = [
  GUIDE,
  'scripts/render-guide.ts',
  'scripts/lib/markdown.ts',
  'scripts/lib/repo-links.ts',
];

/** The hash of what the guide's page is made from; the page is stale when its record has another one. */
export const guideHash = (root: string) =>
  createHash('sha256')
    .update(GUIDE_SOURCES.map((f) => readFileSync(join(root, f), 'utf8')).join('\0'))
    .digest('hex');

/** A file in <git common dir>/info, on this Mac only: every worktree shares it, and it never reaches the repository. */
export function infoFile(root: string, name: string): string {
  const common = execFileSync('git', ['-C', root, 'rev-parse', '--git-common-dir'], {
    encoding: 'utf8',
  }).trim();
  return join(resolve(root, common), 'info', name);
}

export const pagesFile = (root: string) => infoFile(root, 'artifact-pages.json');

export function readPages(file: string): PageRecords {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as PageRecords) : {};
}

/** Changes one page's record (null forgets it) and keeps the others. */
export function recordPage(file: string, key: string, record: PageRecord | null): void {
  const pages = readPages(file);
  if (record) pages[key] = record;
  else delete pages[key];
  writeFileSync(file, `${JSON.stringify(pages, null, 2)}\n`);
}
