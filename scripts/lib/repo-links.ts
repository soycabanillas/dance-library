// Links from the guide's private page to the repository on GitHub (docs/process.md § 10, ADR 0014). The guide names its
// documents with relative links; the page, which lives outside the repository, needs their whole address. It holds the
// account's name, so it is made from `origin` when the page is made and never written in the repository. Pure.
import { posix } from 'node:path';
import { escapeHtml } from './markdown.ts';
import { decodeEntities } from './privacy.ts';

/** `origin`'s address → the repository's page on GitHub, without a final `/`; null when it isn't on GitHub. */
export function repositoryUrl(remote: string): string | null {
  const m = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
    remote.trim(),
  );
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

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
  return `${repository}/${kind}/main/${encodeURI(path)}${heading}`;
}

/** An address's path as a browser reads it, or null when it can't be read or doesn't stay where it is written. */
function readablePath(written: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(decodeEntities(written));
  } catch {
    return null; // a `%` that encodes nothing
  }
  // A browser drops tabs and line breaks, takes `\\` for `/`, and follows `.` and `..`.
  return /[\t\r\n\\]|(?:^|\/)\.{1,2}(?:[/?#]|$)/.test(path) ? null : path;
}

/**
 * The guide's page without the one thing the privacy check lets through on it: the repository's own address as the
 * target of a link to a file or folder of `main`. The path stays to be checked, as written and decoded (`%C3%B3` is ó);
 * so does any other appearance of the account's name (as text, in another address, in another attribute), and an
 * address that `..` takes elsewhere.
 */
export function withoutRepositoryLinks(html: string, repository: string): string {
  return html
    .split(`<a href="${repository}/`)
    .map((part, i) => {
      if (i === 0) return part;
      const [, written] = /^(?:blob|tree)\/main\/([^"]*)"/.exec(part) ?? [];
      const path = written === undefined ? null : readablePath(written);
      return path === null
        ? `<a href="${repository}/${part}`
        : `<a title="${escapeHtml(path)}" href="/${part}`;
    })
    .join('');
}
