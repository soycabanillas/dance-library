// The private Claude pages made from this repository (docs/process.md § 10): the guide and the spec-gate mockups.
// Their addresses never reach the repository: they're kept in <git common dir>/info/artifact-pages.json, which every
// worktree shares. scripts/render-guide.ts and scripts/mockup.ts use it.
import { execFileSync } from 'node:child_process';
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

export function pagesFile(root: string): string {
  const common = execFileSync('git', ['-C', root, 'rev-parse', '--git-common-dir'], {
    encoding: 'utf8',
  }).trim();
  return join(resolve(root, common), 'info', 'artifact-pages.json');
}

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
