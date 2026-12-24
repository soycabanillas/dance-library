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
 * there, so a renamed document never leaves a broken link, and when the privacy check would refuse the link on the page
 * (`withoutRepositoryLinks`), which would only say that the account's name is there, not which link holds it.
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
  const whole = address(repository, kind, path) + heading;
  const onPage = `<a href="${escapeHtml(whole)}">`;
  if (withoutRepositoryLinks(onPage, repository, tracked) === onPage)
    throw new Error(
      `${from} links to ${href}, which check:privacy --guide would refuse: a heading may hold only letters, digits, - and _, and a path no apostrophe.`,
    );
  return whole;
}

/**
 * Everything the guide's page is written with (`scripts/render-guide.ts` and `scripts/lib/markdown.ts`): its doctype,
 * its title, style and script whole, and its tags, each attribute after one plain space and in double quotes. No `<` in
 * a text, an attribute, the style or the script: they write it `&lt;` or not at all.
 */
const GUIDE_MARKUP =
  /<!DOCTYPE html>|<(title|style|script)>[^<]*<\/\1>|<\/?(?:html|head|meta|body|header|nav|main|div|h[1-6]|p|a|strong|em|code|pre|button|ul|ol|li|blockquote|table|thead|tbody|tr|th|td)(?: [a-z-]+="[^"<]*")*>/g;

/**
 * The first markup in a page that the guide is never written with, or null. Without any, every link in the page really
 * is one: nothing can hide it or show it as text (a comment, `<xmp>`, `<iframe>`, `<![CDATA[`, a tag with an unclosed
 * quote). `--guide` refuses a page that has some.
 */
export function foreignMarkup(html: string): { line: number; hint: string } | null {
  const at = html.replace(GUIDE_MARKUP, (known) => known.replace(/[^\n]/g, ' ')).indexOf('<');
  if (at < 0) return null;
  return {
    line: html.slice(0, at).split('\n').length,
    hint: `${html.slice(at, at + 3).replace(/\s/g, ' ')}…`, // as short as the other findings' hints
  };
}

/** Whether a page holds only markup the guide is written with. */
export const onlyGuideMarkup = (html: string) => foreignMarkup(html) === null;

/** A link as the guide's page writes it: nothing but its address. */
const LINK = /<a href="([^"#]*)(#[\p{L}\p{M}\p{N}_-]*)?"(?: rel="noreferrer")?>/gu;

/**
 * The guide's page without the one thing the privacy check lets through on it: a link whose address is exactly a file
 * or folder of this repository's `main`, written as `repositoryLink` writes it. It names what is allowed instead of
 * looking for what isn't, so an unusual spelling is refused, and so is every link of a page with any markup the guide
 * never writes. The path and the heading stay to be checked; so does any other appearance of the account's name.
 */
export function withoutRepositoryLinks(
  html: string,
  repository: string,
  tracked: readonly string[],
): string {
  if (!onlyGuideMarkup(html)) return html;
  const paths = new Map<string, string>();
  const add = (kind: 'blob' | 'tree', path: string) => {
    const whole = address(repository, kind, path);
    paths.set(escapeHtml(whole), escapeHtml(whole.slice(address(repository, kind, '').length)));
  };
  for (const file of tracked) {
    add('blob', file);
    for (let dir = posix.dirname(file); dir !== '.'; dir = posix.dirname(dir)) add('tree', dir);
  }
  return html.replace(LINK, (tag, whole: string, heading = '') => {
    const path = paths.get(whole);
    return path ? `<a href="${path}${heading}">` : tag;
  });
}
