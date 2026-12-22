// A small Markdown → HTML converter for the guide's private page (scripts/render-guide.ts): the subset it uses
// (headings, paragraphs, nested lists, tables, fenced code, quotes, inline code, bold, `_italics_`, links). Anything
// else comes out as plain text, never dropped. An HTML comment outside fenced code is refused (an error naming its
// line): hiding one safely takes a full parser, and a note shown by mistake would be published. Everything is escaped
// first, so a doc can't inject markup. A new element also goes in `GUIDE_MARKUP` (scripts/lib/repo-links.ts), or the
// privacy check refuses the page's links. Pure; tests in tests/unit/markdown.test.ts.

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * A heading's text → its id, as GitHub makes them: lower case; letters (any language), digits, `_`, `-` and spaces
 * kept, everything else removed; each space becomes `-` (`A & B` → `a--b`).
 */
export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
      .replace(/ /g, '-') || 'section'
  );
}

const UNESCAPE: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

const unescapeHtml = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|#39);/g, (_m, e: string) => UNESCAPE[e]!);

/** HTML made by `inline` → the text it shows: tags removed, escapes undone. */
const plainText = (html: string) => unescapeHtml(html.replace(/<[^>]+>/g, ''));

/** A relative link's address → its whole address, or null when it has none. */
export type LinkTo = (href: string) => string | null;

/**
 * Inline Markdown of one already-joined paragraph. Links to `#anchors` and `https://` stay links, and so does one
 * `linkTo` gives a whole address for (a repository file: the page lives outside the repository); any other address is
 * named as code after the link's text.
 */
export function inline(src: string, linkTo: LinkTo = () => null): string {
  const codes: string[] = [];
  let s = src.replace(/`([^`]+)`/g, (_m, c: string) => {
    codes.push(`<code>${escapeHtml(c)}</code>`);
    return `\uE000${codes.length - 1}\uE000`;
  });
  s = escapeHtml(s);
  // The address may hold one level of brackets: `https://e.test/a_(b)`.
  s = s.replace(
    /\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g,
    (_m, text: string, href: string) => {
      if (href.includes('\uE000')) return text; // code in an address: not a link this page can follow
      if (href.startsWith('#')) return `<a href="#${slugify(href.slice(1))}">${text}</a>`;
      if (/^https:\/\//.test(href)) return `<a href="${href}" rel="noreferrer">${text}</a>`;
      const whole = linkTo(unescapeHtml(href));
      if (whole) return `<a href="${escapeHtml(whole)}" rel="noreferrer">${text}</a>`;
      return text === href ? `<code>${href}</code>` : `${text} (<code>${href}</code>)`;
    },
  );
  s = s
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])_([^_]+)_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
  return s.replace(/\uE000(\d+)\uE000/g, (_m, i: string) => codes[Number(i)]!);
}

interface Item {
  indent: number;
  /** The number of an ordered item (`3.`), else undefined. */
  number?: number;
  text: string[];
}

function renderList(
  items: Item[],
  start: number,
  indent: number,
  linkTo?: LinkTo,
): [string, number] {
  const first = items[start]!.number;
  const ordered = first !== undefined;
  let html = !ordered ? '<ul>' : first === 1 ? '<ol>' : `<ol start="${first}">`;
  let i = start;
  while (i < items.length && items[i]!.indent >= indent) {
    const it = items[i]!;
    // `-` followed by `1.` at the same depth starts another list, of the other kind.
    if (it.indent === indent && (it.number !== undefined) !== ordered) break;
    if (it.indent > indent) {
      const [sub, next] = renderList(items, i, it.indent, linkTo);
      html = html.replace(/<\/li>$/, `${sub}</li>`);
      i = next;
      continue;
    }
    html += `<li>${inline(it.text.join(' '), linkTo)}</li>`;
    i++;
  }
  return [html + (ordered ? '</ol>' : '</ul>'), i];
}

function renderTable(rows: string[], linkTo?: LinkTo): string {
  const cells = (r: string) =>
    r
      .trim()
      .replace(/^\||\|$/g, '')
      .split(/(?<!\\)\|/)
      .map((c) => c.trim().replace(/\\\|/g, '|'));
  const [head, , ...body] = rows;
  const th = cells(head!)
    .map((c) => `<th>${inline(c, linkTo)}</th>`)
    .join('');
  const trs = body
    .map(
      (r) =>
        `<tr>${cells(r)
          .map((c) => `<td>${inline(c, linkTo)}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  return `<div class="scroll"><table class="stack"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table></div>`;
}

export interface Heading {
  level: number;
  /** The heading as HTML. */
  text: string;
  /** The same without its links, to put inside another link (a table of contents). */
  label: string;
  id: string;
}

/** Converts a Markdown document. Returns the HTML and its headings (for a table of contents). */
export function markdownToHtml(md: string, linkTo?: LinkTo): { html: string; headings: Heading[] } {
  // Every kind of line end becomes `\n`, so no line holds a break the patterns below can't see.
  const lines = md.replace(/\r\n?|[\u2028\u2029]/g, '\n').split('\n');
  // A fence line opens or closes code everywhere below (the parser treats every such line as one), so this sees
  // exactly the lines that aren't code.
  let inFence = false;
  lines.forEach((l, n) => {
    if (/^\s*```/.test(l)) inFence = !inFence;
    else if (!inFence && l.includes('<!--'))
      throw new Error(
        `Line ${n + 1} has an HTML comment. The page can't hide one safely: remove it, or show it in a fenced code block.`,
      );
  });
  const out: string[] = [];
  const headings: Heading[] = [];
  const used = new Set<string>();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (/^\s*$/.test(line)) {
      i++;
      continue;
    }
    const fence = /^(\s*)```(\w*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      const pad = fence[1]!.length;
      while (i < lines.length && !/^\s*```/.test(lines[i]!)) {
        const l = lines[i++]!;
        body.push(l.slice(Math.min(pad, /^\s*/.exec(l)![0].length))); // only the fence's own indent
      }
      i++;
      out.push(
        `<div class="code"><pre><code>${escapeHtml(body.join('\n'))}</code></pre><button type="button" class="copy">Copy</button></div>`,
      );
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1]!.length;
      const text = inline(h[2]!, linkTo);
      const base = slugify(plainText(text).trim());
      let id = base;
      for (let n = 1; used.has(id); n++) id = `${base}-${n}`;
      used.add(id);
      headings.push({ level, text, label: text.replace(/<\/?a\b[^>]*>/g, ''), id });
      out.push(`<h${level} id="${id}">${text}</h${level}>`);
      i++;
      continue;
    }
    if (/^\|/.test(line) && i + 1 < lines.length && /^\|\s*:?-/.test(lines[i + 1]!)) {
      const rows: string[] = [];
      while (i < lines.length && /^\|/.test(lines[i]!)) rows.push(lines[i++]!);
      out.push(renderTable(rows, linkTo));
      continue;
    }
    if (/^>\s?/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!))
        body.push(lines[i++]!.replace(/^>\s?/, ''));
      out.push(`<blockquote>${markdownToHtml(body.join('\n'), linkTo).html}</blockquote>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const items: Item[] = [];
      while (i < lines.length) {
        const l = lines[i]!;
        const m = /^(\s*)([-*]|\d+\.)\s+(.*)$/s.exec(l);
        if (m) {
          const number = /\d/.test(m[2]!) ? Number.parseInt(m[2]!, 10) : undefined;
          items.push({ indent: m[1]!.length, number, text: [m[3]!] });
          i++;
        } else if (/^\s+\S/.test(l) && items.length && !/^\s*```/.test(l)) {
          items[items.length - 1]!.text.push(l.trim());
          i++;
        } else break;
      }
      // A later item less indented than the first starts another list, so nothing is dropped.
      for (let k = 0; k < items.length;) {
        const [html, next] = renderList(items, k, items[k]!.indent, linkTo);
        out.push(html);
        k = next;
      }
      continue;
    }
    // A paragraph takes at least its first line (a `|` line that isn't a table, say), so the loop always moves on.
    const para: string[] = [lines[i++]!.trim()];
    while (
      i < lines.length &&
      !/^\s*$/.test(lines[i]!) &&
      !/^(#{1,4}\s|\s*```|\||>|\s*([-*]|\d+\.)\s)/.test(lines[i]!)
    )
      para.push(lines[i++]!.trim());
    out.push(`<p>${inline(para.join(' '), linkTo)}</p>`);
  }
  return { html: out.join('\n'), headings };
}
