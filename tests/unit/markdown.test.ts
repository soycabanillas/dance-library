// The small Markdown converter behind the guide's private page (ADR 0014). Tooling, so no requirement ID.
import { describe, expect, it } from 'vitest';
import { escapeHtml, inline, markdownToHtml, slugify } from '../../scripts/lib/markdown.ts';

describe('Markdown for the private pages', () => {
  it('escapes everything, so a doc cannot inject markup', () => {
    expect(escapeHtml(`<script>"x" & 'y'</script>`)).toBe(
      '&lt;script&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/script&gt;',
    );
    expect(markdownToHtml('Hi <img src=x onerror=alert(1)>').html).toBe(
      '<p>Hi &lt;img src=x onerror=alert(1)&gt;</p>',
    );
    expect(inline('`<b>` and **bold <i>**')).toBe(
      '<code>&lt;b&gt;</code> and <strong>bold &lt;i&gt;</strong>',
    );
  });

  it('keeps https and in-page links, and names links to repository files as code', () => {
    expect(
      inline('[docs](https://example.test/a) [up](#2-which-skill) [run](docs/runbook.md)'),
    ).toBe(
      '<a href="https://example.test/a" rel="noreferrer">docs</a> <a href="#2-which-skill">up</a> run (<code>docs/runbook.md</code>)',
    );
    expect(inline('[x](javascript:alert(1))')).not.toContain('href');
    expect(inline('[x](https://example.test/a_(b))')).toBe(
      '<a href="https://example.test/a_(b)" rel="noreferrer">x</a>',
    );
  });

  it('gives relative links the whole address it is told, in every kind of block', () => {
    const to = (href: string) => (href === 'a&b.md' ? 'https://example.test/a&b.md' : null);
    const a = '<a href="https://example.test/a&amp;b.md" rel="noreferrer">x</a>';
    const link = '[x](a&b.md)';
    expect(inline(`${link} [y](c.md)`, to)).toBe(`${a} y (<code>c.md</code>)`);
    const md = `## ${link}\n\n${link}\n\n- ${link}\n  - ${link}\n\n> ${link}\n\n| ${link} |\n| - |\n| ${link} |\n`;
    expect(markdownToHtml(md, to).html.split(a)).toHaveLength(8);
  });

  it('makes heading ids from the text as GitHub does, unique within the page', () => {
    expect(slugify('2. Which skill')).toBe('2-which-skill');
    expect(slugify('Qué ver, año 2')).toBe('qué-ver-año-2');
    expect(slugify('A & B, snake_case')).toBe('a--b-snake_case');
    const { html, headings } = markdownToHtml(
      '## A `b`\n\n## A b\n\n## A b\n\n## See [the list](#2-which-skill)\n',
    );
    expect(headings.map((h) => h.id)).toEqual(['a-b', 'a-b-1', 'a-b-2', 'see-the-list']);
    expect(html).toContain('<h2 id="a-b">A <code>b</code></h2>');
  });

  it('gives each heading a label without links, for the table of contents', () => {
    const [h] = markdownToHtml('## See [the list](#2-which-skill) and `x`\n').headings;
    expect(h!.text).toContain('<a href="#2-which-skill">the list</a>');
    expect(h!.label).toBe('See the list and <code>x</code>');
  });

  it('renders italics, and a link whose address holds code as text', () => {
    expect(inline('an _italic_ word, not snake_case_name')).toBe(
      'an <em>italic</em> word, not snake_case_name',
    );
    expect(inline('[x](https://example.test/`b`)')).toBe('x');
  });

  it('never stops or drops text on what it does not know', () => {
    expect(markdownToHtml('text\n| not a table\n').html).toBe('<p>text</p>\n<p>| not a table</p>');
    expect(markdownToHtml('| A | B |\nno separator\n').html).toBe('<p>| A | B | no separator</p>');
    const lists = markdownToHtml('- a\n\n  - b\n- c\n').html;
    expect(lists).toContain('<li>b</li>');
    expect(lists).toContain('<li>c</li>');
    expect(markdownToHtml('text\n  ```\n  code\n  ```\n').html).toBe(
      '<p>text</p>\n<div class="code"><pre><code>code</code></pre><button type="button" class="copy">Copy</button></div>',
    );
    expect(markdownToHtml('- a\n  ```\nxyz\n  ```\n').html).toContain(
      '<pre><code>xyz</code></pre>',
    );
    expect(markdownToHtml('- a\n1. b\n').html).toBe('<ul><li>a</li></ul>\n<ol><li>b</li></ol>');
  });

  it('refuses an HTML comment outside fenced code, naming its line, so a hidden note never reaches the page', () => {
    expect(() => markdownToHtml('para\n<!-- secret note -->\n')).toThrow(
      /^Line 2 has an HTML comment/,
    );
    expect(() => markdownToHtml("a <!-- don't ` tick --> b `c`\n")).toThrow(/^Line 1 /);
    expect(() => markdownToHtml('- a\n  <!-- n\nsecret -->\n')).toThrow(/^Line 2 /);
    expect(() => markdownToHtml('ok\n\n<!--> shown\n')).toThrow(/^Line 3 /);
    expect(() => markdownToHtml('see `<!-- x -->`\n')).toThrow(/^Line 1 /);
    expect(markdownToHtml('```html\n<!-- shown as code -->\n```\n').html).toContain(
      '<pre><code>&lt;!-- shown as code --&gt;</code></pre>',
    );
    expect(inline('`<!-- shown -->`')).toBe('<code>&lt;!-- shown --&gt;</code>');
  });

  it('never hangs on a lone carriage return or a Unicode line separator', () => {
    expect(markdownToHtml('- a\rb\n').html).toBe('<ul><li>a</li></ul>\n<p>b</p>');
    expect(markdownToHtml('- a\u2028b\u2029## c\n').html).toBe(
      '<ul><li>a</li></ul>\n<p>b</p>\n<h2 id="c">c</h2>',
    );
  });

  it('keeps the number an ordered list starts at', () => {
    expect(markdownToHtml('3. three\n4. four\n').html).toBe(
      '<ol start="3"><li>three</li><li>four</li></ol>',
    );
  });

  it('renders nested lists, tables, fenced code with a copy button, and quotes', () => {
    const md = [
      '- one',
      '  continued',
      '  - inner',
      '- two',
      '',
      '1. first',
      '2. second',
      '',
      '| A | B |',
      '| - | - |',
      '| `x\\|y` | **z** |',
      '',
      '```text',
      '/dl-fix-bug',
      'Where: <screen>',
      '```',
      '',
      '> a note',
    ].join('\n');
    const { html } = markdownToHtml(md);
    expect(html).toContain('<ul><li>one continued<ul><li>inner</li></ul></li><li>two</li></ul>');
    expect(html).toContain('<ol><li>first</li><li>second</li></ol>');
    expect(html).toContain('<td><code>x|y</code></td><td><strong>z</strong></td>');
    expect(html).toContain('<pre><code>/dl-fix-bug\nWhere: &lt;screen&gt;</code></pre>');
    expect(html).toContain('<button type="button" class="copy">Copy</button>');
    expect(html).toContain('<blockquote><p>a note</p></blockquote>');
  });
});
