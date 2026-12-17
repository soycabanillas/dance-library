// A small Markdown → HTML converter for the project's own docs (scripts/render-guide.ts, scripts/mockup.ts): the
// subset they use (headings, paragraphs, nested lists, tables, fenced code, quotes, inline code, bold, italics,
// links). Everything is escaped first, so a doc can't inject markup. Pure; tests in tests/unit/markdown.test.ts.

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Heading text → an id: lower case, letters, digits and hyphens. */
export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/<[^>]+>/g, '')
      .replace(/&[a-z#0-9]+;/g, '')
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-') || 'section'
  );
}

/**
 * Inline Markdown of one already-joined paragraph. Links to other repository files become plain code (the page
 * lives outside the repository); links to `#anchors` and `https://` stay links.
 */
export function inline(src: string): string {
  const codes: string[] = [];
  let s = src.replace(/`([^`]+)`/g, (_m, c: string) => {
    codes.push(`<code>${escapeHtml(c)}</code>`);
    return `\uE000${codes.length - 1}\uE000`;
  });
  s = escapeHtml(s);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text: string, href: string) => {
    if (href.startsWith('#')) return `<a href="#${slugify(href.slice(1))}">${text}</a>`;
    if (/^https:\/\//.test(href)) return `<a href="${href}" rel="noreferrer">${text}</a>`;
    return text;
  });
  s = s
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])_([^_]+)_(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
  return s.replace(/\uE000(\d+)\uE000/g, (_m, i: string) => codes[Number(i)]!);
}

interface Item {
  indent: number;
  ordered: boolean;
  text: string[];
}

function renderList(items: Item[], start: number, indent: number): [string, number] {
  const ordered = items[start]!.ordered;
  let html = ordered ? '<ol>' : '<ul>';
  let i = start;
  while (i < items.length && items[i]!.indent >= indent) {
    const it = items[i]!;
    if (it.indent > indent) {
      const [sub, next] = renderList(items, i, it.indent);
      html = html.replace(/<\/li>$/, `${sub}</li>`);
      i = next;
      continue;
    }
    html += `<li>${inline(it.text.join(' '))}</li>`;
    i++;
  }
  return [html + (ordered ? '</ol>' : '</ul>'), i];
}

function renderTable(rows: string[]): string {
  const cells = (r: string) =>
    r
      .trim()
      .replace(/^\||\|$/g, '')
      .split(/(?<!\\)\|/)
      .map((c) => c.trim().replace(/\\\|/g, '|'));
  const [head, , ...body] = rows;
  const th = cells(head!)
    .map((c) => `<th>${inline(c)}</th>`)
    .join('');
  const trs = body
    .map(
      (r) =>
        `<tr>${cells(r)
          .map((c) => `<td>${inline(c)}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  return `<div class="scroll"><table class="stack"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table></div>`;
}

export interface Heading {
  level: number;
  text: string;
  id: string;
}

/** Converts a Markdown document. Returns the HTML and its headings (for a table of contents). */
export function markdownToHtml(md: string): { html: string; headings: Heading[] } {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const headings: Heading[] = [];
  const used = new Set<string>();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (/^\s*$/.test(line) || /^<!--.*-->\s*$/.test(line)) {
      i++;
      continue;
    }
    if (/^<!--/.test(line)) {
      while (i < lines.length && !lines[i]!.includes('-->')) i++;
      i++;
      continue;
    }
    const fence = /^(\s*)```(\w*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i]!))
        body.push(lines[i++]!.slice(fence[1]!.length));
      i++;
      out.push(
        `<div class="code"><pre><code>${escapeHtml(body.join('\n'))}</code></pre><button type="button" class="copy">Copy</button></div>`,
      );
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      const level = h[1]!.length;
      const text = inline(h[2]!);
      let id = slugify(h[2]!.replace(/`/g, ''));
      for (let n = 2; used.has(id); n++) id = `${slugify(h[2]!)}-${n}`;
      used.add(id);
      headings.push({ level, text, id });
      out.push(`<h${level} id="${id}">${text}</h${level}>`);
      i++;
      continue;
    }
    if (/^\|/.test(line) && i + 1 < lines.length && /^\|\s*:?-/.test(lines[i + 1]!)) {
      const rows: string[] = [];
      while (i < lines.length && /^\|/.test(lines[i]!)) rows.push(lines[i++]!);
      out.push(renderTable(rows));
      continue;
    }
    if (/^>\s?/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!))
        body.push(lines[i++]!.replace(/^>\s?/, ''));
      out.push(`<blockquote>${markdownToHtml(body.join('\n')).html}</blockquote>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const items: Item[] = [];
      while (i < lines.length) {
        const l = lines[i]!;
        const m = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(l);
        if (m) {
          items.push({ indent: m[1]!.length, ordered: /\d/.test(m[2]!), text: [m[3]!] });
          i++;
        } else if (/^\s+\S/.test(l) && items.length && !/^\s*```/.test(l)) {
          items[items.length - 1]!.text.push(l.trim());
          i++;
        } else break;
      }
      out.push(renderList(items, 0, items[0]!.indent)[0]);
      continue;
    }
    const para: string[] = [];
    while (
      i < lines.length &&
      !/^\s*$/.test(lines[i]!) &&
      !/^(#{1,4}\s|```|\||>|\s*([-*]|\d+\.)\s)/.test(lines[i]!)
    )
      para.push(lines[i++]!.trim());
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  return { html: out.join('\n'), headings };
}
