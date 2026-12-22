// Links from the guide's private page to the repository on GitHub (docs/process.md § 10, ADR 0014). The guide names its
// documents with relative links; the page, which lives outside the repository, needs their whole address. It holds the
// account's name, so it is made from `origin` when the page is made and never written in the repository. Pure.
import { posix } from 'node:path';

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

/**
 * The guide's page without the one thing the privacy check lets through on it: the repository's own address as the
 * target of a link to a file or folder of `main`. The path stays, to be checked; so does any other appearance of the
 * account's name (as text, in another address, in another attribute).
 */
export const withoutRepositoryLinks = (html: string, repository: string) =>
  html
    .replaceAll(`<a href="${repository}/blob/main/`, '<a href="/')
    .replaceAll(`<a href="${repository}/tree/main/`, '<a href="/');
