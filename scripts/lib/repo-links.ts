// Links from the guide's private page to the repository on GitHub (docs/process.md § 10, ADR 0014). The guide names its
// documents with relative links; the page, which lives outside the repository, needs their whole address. It holds the
// account's name, so it is made from `origin` when the page is made and never written in the repository. Pure.
import { posix } from 'node:path';
import { escapeHtml } from './markdown.ts';

/** `origin`'s address → the repository's page on GitHub, without a final `/`; null when it isn't on GitHub. */
export function repositoryUrl(remote: string): string | null {
  const m = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
    remote.trim(),
  );
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

/** The address of a file (`blob`) or folder (`tree`) on GitHub's `main`. */
const address = (repository: string, kind: 'blob' | 'tree', path: string) =>
  `${repository}/${kind}/main/${encodeURI(path).replace(/[?#]/g, encodeURIComponent)}`;

/**
 * A relative link in `from` → the same file or folder on GitHub's `main`, keeping its `#heading`. Null for an address
 * that isn't relative (another site, an address in this page). Throws when no file in `tracked` (`git ls-files`) is
 * there, so a renamed document never leaves a broken link.
 */
export function repositoryLink(
  repository: string,
  from: string,
  href: string,
  tracked: readonly string[],
): string | null {
  if (/^(?:[a-z][a-z\d+.-]*:|[/#])/i.test(href)) return null;
  const [, relative, heading] = /^([^#]*)(.*)$/s.exec(href)!;
  const path = posix.join(posix.dirname(from), relative!).replace(/\/$/, '');
  const kind = tracked.includes(path)
    ? 'blob'
    : tracked.some((f) => f.startsWith(`${path}/`))
      ? 'tree'
      : null;
  if (!kind) throw new Error(`${from} links to ${href}, which isn't in the repository.`);
  return address(repository, kind, path) + heading;
}

/** What a page holds, in order: comments and elements whose text isn't markup, whole; then each tag. */
const MARKUP =
  /<!--[\s\S]*?(?:-->|$)|<(script|style|title|textarea)\b[\s\S]*?(?:<\/\1\s*>|$)|<[a-z/](?:"[^"]*"|'[^']*'|[^'">])*>/gi;
/** A link as the guide's page writes it: nothing but its address. */
const LINK = /^<a href="([^"]*)"(?: rel="noreferrer")?>$/;

/**
 * The guide's page without the one thing the privacy check lets through on it: a link whose address is exactly a file
 * or folder of this repository's `main`, written as `repositoryLink` writes it. It names what is allowed instead of
 * looking for what isn't, so an unusual spelling is refused. The path and the heading stay to be checked; so does any
 * other appearance of the account's name.
 */
export function withoutRepositoryLinks(
  html: string,
  repository: string,
  tracked: readonly string[],
): string {
  const paths = new Map<string, string>();
  for (const file of tracked) {
    paths.set(escapeHtml(address(repository, 'blob', file)), file);
    for (let dir = posix.dirname(file); dir !== '.'; dir = posix.dirname(dir))
      paths.set(escapeHtml(address(repository, 'tree', dir)), dir);
  }
  return html.replace(MARKUP, (tag) => {
    const [, whole, heading = ''] =
      /^([^#]*)(#[\p{L}\p{M}\p{N}_-]*)?$/u.exec(LINK.exec(tag)?.[1] ?? '') ?? [];
    const path = whole && paths.get(whole);
    return path ? `<a href="${escapeHtml(path + heading)}">` : tag;
  });
}
