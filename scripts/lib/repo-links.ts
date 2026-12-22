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
 * An address `--guide` can let through, as the page writes it (escaped): one part, then a heading of letters, digits,
 * `_` and `-`. An apostrophe in the path is written `&#39;`, whose `#` it doesn't take.
 */
const ALLOWED = /^([^#]*)(#[\p{L}\p{M}\p{N}_-]*)?$/u;

/**
 * A relative link in `from` → the same file or folder on GitHub's `main`, keeping its `#heading`. Null for an address
 * that isn't relative (another site, an address in this page). Throws when no file in `tracked` (`git ls-files`) is
 * there, so a renamed document never leaves a broken link, and on an address `check:privacy --guide` would refuse,
 * whose finding doesn't say which link it is.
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
  if (!ALLOWED.test(escapeHtml(whole)))
    throw new Error(
      `${from} links to ${href}, which --guide refuses: a heading can only have letters, digits, _ and -, and a path no apostrophe.`,
    );
  return whole;
}

/**
 * All the HTML the guide's page is made of (scripts/render-guide.ts, scripts/lib/markdown.ts): a script, style or
 * title, whose text holds no `<`; and these tags, with their attributes in double quotes.
 */
const TAGS =
  'html|head|meta|body|header|nav|main|div|h[1-4]|p|a|strong|em|code|pre|button|blockquote|ul|ol|li|table|thead|tbody|tr|th|td';
const KNOWN = new RegExp(
  `<(script|style|title)>[^<]*</\\1>|</(?:${TAGS})>|<(?:${TAGS})(?: [a-z-]+="[^"<]*")*>`,
  'y',
);
const DOCTYPE = '<!DOCTYPE html>';

/**
 * The first `<` of a page that doesn't start something the guide's page is made of (`KNOWN`, and `<!DOCTYPE html>`
 * first), or null. In other HTML (a comment, `<xmp>`, `<noscript>`, CDATA, a broken tag…) an address may not be the
 * link it looks like, so `--guide` refuses the page instead of reading it as a browser would.
 */
export function foreignMarkup(html: string): { line: number; hint: string } | null {
  let at = html.startsWith(DOCTYPE) ? DOCTYPE.length : 0;
  while ((at = html.indexOf('<', at)) >= 0) {
    KNOWN.lastIndex = at;
    if (!KNOWN.test(html))
      return {
        line: html.slice(0, at).split('\n').length,
        hint: `${html.slice(at, at + 3).replace(/\s/g, ' ')}…`, // as short as the other findings' hints
      };
    at = KNOWN.lastIndex;
  }
  return null;
}

/** A link as the guide's page writes it: nothing but its address. */
const LINK = /<a href="([^"]*)"(?: rel="noreferrer")?>/g;

/**
 * The guide's page without the one thing the privacy check lets through on it: a link whose address is exactly a file
 * or folder of this repository's `main`, written as `repositoryLink` writes it. It names what is allowed instead of
 * looking for what isn't, so an unusual spelling is refused. The path and the heading stay to be checked; so does any
 * other appearance of the account's name. A page with `foreignMarkup` keeps every address.
 */
export function withoutRepositoryLinks(
  html: string,
  repository: string,
  tracked: readonly string[],
): string {
  if (foreignMarkup(html)) return html;
  const paths = new Map<string, string>();
  for (const file of tracked) {
    paths.set(escapeHtml(address(repository, 'blob', file)), file);
    for (let dir = posix.dirname(file); dir !== '.'; dir = posix.dirname(dir))
      paths.set(escapeHtml(address(repository, 'tree', dir)), dir);
  }
  // The page is only tags and text now, so what reads as a link is one.
  return html.replace(LINK, (tag, href: string) => {
    const [, whole, heading = ''] = ALLOWED.exec(href) ?? [];
    const path = whole && paths.get(whole);
    return path ? `<a href="${escapeHtml(path + heading)}">` : tag;
  });
}
