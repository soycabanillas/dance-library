// The spec gate's mockup (docs/mockups.md): a private page that shows the screens a change adds or alters, clickable,
// in a phone frame and a Mac frame that use the app's real stylesheet, above the requirement and its criteria.
// Pure; scripts/mockup.ts reads and writes the files. Tests in tests/unit/mockup.test.ts.
import { checkCss, cssDeclarations, findColours, rootVariables } from './design.ts';
import { escapeHtml, markdownToHtml } from './markdown.ts';
import { decodeEntities } from './privacy.ts';
import { removedIds } from './traceability.ts';

/** The frames: the app's own breakpoints (720px, 1024px) see these widths, whatever screen the page is read on. */
export const FRAMES = {
  phone: { label: 'Phone', width: 390, height: 760 },
  mac: { label: 'Mac', width: 1280, height: 800 },
} as const;
export type Frame = keyof typeof FRAMES;

export interface Screen {
  id: string;
  title: string;
}

/** A tag's attributes, as a browser reads them: quoted or not, with their character references decoded. */
function attributes(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  const inside = tag.replace(/^<[^\s>/]+/, '').replace(/>$/, '');
  for (const m of inside.matchAll(
    /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g,
  ))
    out.set(m[1]!.toLowerCase(), decodeEntities(m[2] ?? m[3] ?? m[4] ?? ''));
  return out;
}

/** A drawing without its comments. What's checked is what's shown, so nothing can hide behind one. */
const withoutComments = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '');

/** A drawing's `<style>` elements, with what they hold. */
const STYLE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;

/** What's wrong with a drawing's own styles: files the page's host blocks, and a look off docs/design.md. */
function styleProblems(css: string, where: string, appVariables: ReadonlyMap<string, string>) {
  const problems = checkCss('drawing', css).problems.map((p) => p.message);
  if (/@import|image-set\(|url\((?!\s*['"]?\s*(?:data:|#))/i.test(css))
    problems.push('it loads another file, which the page blocks: use a data: address');
  for (const d of cssDeclarations(css))
    if (appVariables.has(d.property))
      problems.push(`it changes ${d.property}: use the app's variables as they are`);
    else if (d.property.startsWith('--') && !findColours(d.value).length)
      problems.push(`it sets ${d.property}: a drawing's own variables are for new colours only`);
  return problems.map((p) => `${where}: ${p}`);
}

/**
 * The screens a drawing holds (elements with `data-screen` and `data-title`) and what's wrong with it. Anything the
 * page's host would block without an error is refused here, and so is a look that breaks docs/design.md. `appCss` is
 * the app's stylesheet: a drawing may add a variable (a colour the app doesn't have yet), not change one of the app's.
 * It's there to catch mistakes: Claude writes the drawing, and the page's host blocks other sites anyway.
 */
export function readScreens(
  html: string,
  appCss: string,
): { screens: Screen[]; problems: string[] } {
  const appVariables = rootVariables(appCss);
  const screens: Screen[] = [];
  const problems: string[] = [];
  const goes = new Set<string>();
  const source = withoutComments(html);
  // A browser would read the rest of the page, its script too, as part of one of these.
  const closed = source.replace(/<(style|textarea|title)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  for (const [open] of closed.matchAll(/<!--|<(?:style|textarea|title)\b/gi))
    problems.push(`${open} is never closed`);
  for (const [tag] of source.matchAll(/<[a-z][^\s>/]*(?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
    const a = attributes(tag);
    const id = a.get('data-screen');
    if (id !== undefined) {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(id))
        problems.push(`data-screen="${id}": use small letters, digits and hyphens`);
      if (screens.some((s) => s.id === id)) problems.push(`two screens are called "${id}"`);
      const title = a.get('data-title')?.trim();
      if (!title) problems.push(`screen "${id}" has no data-title (its button's text)`);
      screens.push({ id, title: title ?? id });
    }
    const go = a.get('data-go');
    if (go !== undefined) goes.add(go);
    if (/^<(script|iframe|object|embed|link|base|meta|xmp|plaintext)\b/i.test(tag))
      problems.push(
        `${/^<\w+/.exec(tag)![0]}> can't be in a drawing: it holds markup and styles only`,
      );
    for (const [name, value] of a) {
      if (/^on/.test(name))
        problems.push(`${name}="…": use data-go="<screen>" to make something clickable`);
      // An SVG picture's address is its href; a link's (`<a href>`) is never followed.
      const loads =
        /^(src|poster|background)$/.test(name) ||
        (/^(xlink:)?href$/.test(name) && /^<(image|use|feimage)\b/i.test(tag) && value[0] !== '#');
      if (loads && !value.startsWith('data:'))
        problems.push(
          `${name}="${value}" won't load on the page: use a data: address or inline SVG`,
        );
      if (name === 'srcset') problems.push('srcset="…": give one picture, in src');
      if (name === 'style')
        problems.push(...styleProblems(`x{${value}}`, `style="${value}"`, appVariables));
    }
  }
  for (const [, css = ''] of source.matchAll(STYLE))
    problems.push(...styleProblems(css, '<style>', appVariables));
  // A reference the privacy check can't read, or one a browser reads without its `;`, could hide a name from it.
  for (const [name] of source.replace(STYLE, '').matchAll(/&[a-z][a-z0-9]*;?/gi))
    if (decodeEntities(name) === name)
      problems.push(`${name}: write the character itself (and & as &amp;)`);
  if (!screens.length)
    problems.push(
      'no screens: give each one an element with data-screen="<id>" data-title="<name>"',
    );
  for (const go of goes)
    if (!screens.some((s) => s.id === go)) problems.push(`data-go="${go}" names no screen`);
  return { screens, problems };
}

/**
 * The app's stylesheet as one frame sees it. A frame can't have its own kind of pointer, so the touch rules
 * (`pointer: coarse`) are always on in the phone frame and always off in the Mac one, on whatever device it's read.
 */
export function stylesFor(css: string, frame: Frame): string {
  return css.replace(/\(\s*(?:any-)?pointer\s*:\s*(coarse|fine)\s*\)/g, (_m, kind: string) =>
    (kind === 'coarse') === (frame === 'phone') ? '(min-width: 0)' : '(max-width: 0)',
  );
}

/**
 * One frame's document: the drawing with the app's styles and the script that switches its screens. The drawing's own
 * styles get their touch rules set like the app's.
 */
export function framePage(drawing: string, frame: Frame, title: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} (${FRAMES[frame].label})</title>
<link rel="stylesheet" href="${frame}.css">
<style>[data-screen][hidden]{display:none!important}[data-go]{cursor:pointer}</style>
</head>
<body>
${withoutComments(drawing)
  .trim()
  .replace(STYLE, (css) => stylesFor(css, frame))}
<script>
{
  const screens = [...document.querySelectorAll('[data-screen]')];
  // A screen inside another (a dialog over its page) shows with the ones around it.
  const show = (id) => {
    const target = screens.find((s) => s.dataset.screen === id);
    if (!target) return;
    for (const s of screens) s.hidden = !s.contains(target);
    scrollTo(0, 0);
  };
  document.addEventListener('click', (e) => {
    if (e.target.closest('a')) e.preventDefault();
    const go = e.target.closest('[data-go]')?.dataset.go;
    if (!go) return;
    show(go);
    parent.postMessage({ mockupScreen: go }, '*');
  });
  document.addEventListener('submit', (e) => e.preventDefault());
  addEventListener('message', (e) => {
    if (e.source === parent && typeof e.data?.mockupShow === 'string') show(e.data.mockupShow);
  });
  show(screens[0].dataset.screen);
  parent.postMessage({ mockupReady: true }, '*');
}
</script>
</body>
</html>
`;
}

/** A requirement's bullet in docs/requirements.md, with its sub-bullets, without the list's own indent. */
export function requirementMarkdown(requirementsMd: string, id: string): string | null {
  const lines = requirementsMd.split('\n');
  const start = lines.findIndex((l) => new RegExp(`^\\s*[-*] (?:~~)?\\*\\*${id}\\*\\*`).test(l));
  if (start < 0) return null;
  const indent = /^\s*/.exec(lines[start]!)![0].length;
  // Its bullets, and any paragraph after a blank line: everything indented more than the requirement itself.
  let end = start + 1;
  for (let i = end; i < lines.length; i++) {
    if (!/\S/.test(lines[i]!)) continue;
    if (/^\s*/.exec(lines[i]!)![0].length <= indent) break;
    end = i + 1;
  }
  return lines
    .slice(start, end)
    .map((l) => l.slice(indent))
    .join('\n');
}

/** A requirement's section in its spec file: its title and the Markdown of its criteria. */
export function specSection(specMd: string, id: string): { title: string; body: string } | null {
  const m = new RegExp(`^### ${id}\\b(.*)\\n([\\s\\S]*?)(?=^#{1,3} |(?![\\s\\S]))`, 'm').exec(
    specMd,
  );
  return m ? { title: `${id}${m[1]}`.trim(), body: m[2]!.trim() } : null;
}

export interface SpecPart {
  title: string;
  requirement: string;
  criteria: string;
}

/**
 * What the page says about a requirement, or null when it isn't in both files yet. One marked as removed has no
 * criteria any more (docs/process.md § 5), so its own words are enough.
 */
export function specPart(
  requirementsMd: string,
  specs: readonly string[],
  id: string,
): SpecPart | null {
  const requirement = requirementMarkdown(requirementsMd, id);
  if (!requirement) return null;
  const section = specs.map((s) => specSection(s, id)).find(Boolean);
  if (section) return { title: section.title, requirement, criteria: section.body };
  if (!removedIds(requirementsMd).has(id)) return null;
  return { title: `${id} — removed`, requirement: requirement.replaceAll('~~', ''), criteria: '' };
}

/** The page around the frames: a button per screen, the two frames, then the requirement and its criteria. */
export function mockupPage(parts: readonly SpecPart[], screens: readonly Screen[]): string {
  const title = `Mockup: ${parts.map((p) => p.title).join(', ')}`;
  const frame = (f: Frame) => {
    const { label, width, height } = FRAMES[f];
    return `<figure class="${f}"><figcaption>${label}</figcaption><div class="fit"><iframe src="${f}.html" title="${label}" width="${width}" height="${height}"></iframe></div></figure>`;
  };
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="claude:search" content="A clickable mockup of a planned change to a personal swing dance video app, shown in a phone frame and a Mac frame with the app's own dark styles and sample data, above the requirement and its acceptance criteria. Buttons switch between the screens. Made for one decision: approve the change or say what to alter.">
<style>
:root{color-scheme:light dark;--bg:light-dark(#faf8ff,#15121f);--panel:light-dark(#efeaf8,#1f1b2e);--line:light-dark(#d9d0ea,#3a3355);--ink:light-dark(#1b1630,#f1edf9);--muted:light-dark(#5b5275,#a89fc2);--accent:light-dark(#8a5a00,#f5b942);--on-accent:light-dark(#fff,#1b1407);--link:light-dark(#1f5fa8,#7cc4ff)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,Helvetica,Arial,sans-serif;overflow-x:clip}
header,main{max-width:1240px;margin:0 auto;padding:0 16px}
header{padding-top:24px}
h1{font-size:clamp(24px,4vw,34px);line-height:1.12;margin:0 0 6px}
header p{margin:0;color:var(--muted)}
.screens{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}
.screens button{min-height:44px;padding:8px 14px;border:1px solid var(--line);border-radius:999px;background:var(--panel);color:var(--ink);font:inherit;font-size:15px;cursor:pointer}
.screens button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.screens button:focus-visible{outline:2px solid var(--link);outline-offset:2px}
.frames{display:grid;gap:24px;align-items:start}
@media(min-width:900px){.frames{grid-template-columns:minmax(0,30fr) minmax(0,70fr)}}
figure{margin:0}
figcaption{color:var(--muted);font-size:14px;margin-bottom:6px}
.fit{overflow-x:auto;overflow-y:hidden;border:1px solid var(--line);border-radius:14px;background:#15121f}
.phone .fit{max-width:392px;border-radius:24px}
iframe{display:block;border:0;transform-origin:0 0}
h2{font-size:22px;margin:36px 0 8px;padding-top:8px;border-top:2px solid var(--accent)}
.spec{max-width:860px;padding-bottom:56px}
a{color:var(--link)}
li{margin:6px 0}
code{font:0.9em ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:1px 5px;overflow-wrap:anywhere}
</style>
</head>
<body>
<header><h1>${escapeHtml(title)}</h1><p>A drawing with sample data, in the app’s own styles. Click through it, then answer Claude: OK, or what to change.</p></header>
<main>
<div class="screens" role="group" aria-label="Screens">${screens
    .map((s) => `<button type="button" data-show="${s.id}">${escapeHtml(s.title)}</button>`)
    .join('')}</div>
<div class="frames">${frame('phone')}${frame('mac')}</div>
<div class="spec">
${parts
  .map(
    (p) =>
      `<h2>${escapeHtml(p.title)}</h2>\n${markdownToHtml(p.requirement).html}\n${markdownToHtml(p.criteria).html}`,
  )
  .join('\n')}
</div>
</main>
<script>
{
  const frames = [...document.querySelectorAll('iframe')];
  const buttons = [...document.querySelectorAll('[data-show]')];
  let current = buttons[0].dataset.show;
  const show = (id) => {
    if (!buttons.some((b) => b.dataset.show === id)) return;
    current = id;
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.show === id));
    for (const f of frames) f.contentWindow.postMessage({ mockupShow: id }, '*');
  };
  for (const b of buttons) b.addEventListener('click', () => show(b.dataset.show));
  // The page's host sends messages of its own: only the frames' count.
  addEventListener('message', (e) => {
    if (!frames.some((f) => f.contentWindow === e.source)) return;
    if (typeof e.data?.mockupScreen === 'string') show(e.data.mockupScreen);
    else if (e.data?.mockupReady) e.source.postMessage({ mockupShow: current }, '*');
  });
  // Each frame keeps its real width and is drawn smaller to fit. The Mac's stops at half size, then scrolls sideways.
  const fit = () => {
    for (const f of frames) {
      const box = f.parentElement;
      const scale = Math.max(Math.min(1, box.clientWidth / f.width), f.width > 1000 ? 0.5 : 0);
      f.style.transform = 'scale(' + scale + ')';
      f.style.marginRight = f.width * (scale - 1) + 'px';
      f.style.marginBottom = f.height * (scale - 1) + 'px';
    }
  };
  addEventListener('resize', fit);
  fit();
  show(current);
}
</script>
</body>
</html>
`;
}
