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

  it('keeps https and in-page links, and turns links to repository files into plain text', () => {
    expect(
      inline('[docs](https://example.test/a) [up](#2-which-skill) [run](docs/runbook.md)'),
    ).toBe(
      '<a href="https://example.test/a" rel="noreferrer">docs</a> <a href="#2-which-skill">up</a> run',
    );
    expect(inline('[x](javascript:alert(1))')).not.toContain('href');
  });

  it('makes heading ids from the text, unique within the page', () => {
    expect(slugify('2. Which skill')).toBe('2-which-skill');
    const { html, headings } = markdownToHtml('## A `b`\n\n## A b\n');
    expect(headings.map((h) => h.id)).toEqual(['a-b', 'a-b-2']);
    expect(html).toContain('<h2 id="a-b">A <code>b</code></h2>');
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
      '',
      '<!-- hidden -->',
    ].join('\n');
    const { html } = markdownToHtml(md);
    expect(html).toContain('<ul><li>one continued<ul><li>inner</li></ul></li><li>two</li></ul>');
    expect(html).toContain('<ol><li>first</li><li>second</li></ol>');
    expect(html).toContain('<td><code>x|y</code></td><td><strong>z</strong></td>');
    expect(html).toContain('<pre><code>/dl-fix-bug\nWhere: &lt;screen&gt;</code></pre>');
    expect(html).toContain('<button type="button" class="copy">Copy</button>');
    expect(html).toContain('<blockquote><p>a note</p></blockquote>');
    expect(html).not.toContain('hidden');
  });
});
