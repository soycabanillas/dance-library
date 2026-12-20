// The runbook (for you) and the project skills (for Claude) describe the same procedures (docs/process.md § 2).
// Tooling, so the tests carry no requirement ID.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SKILLS = '.claude/skills';
/** A folder holding `.claude-plugin/plugin.json` is a Claude Code plug-in (session-notes), not a skill. */
const isPlugin = (name: string) => existsSync(join(SKILLS, name, '.claude-plugin', 'plugin.json'));
const dirs = readdirSync(SKILLS, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
const skillDirs = dirs.filter((d) => !isPlugin(d));
const pluginDirs = dirs.filter(isPlugin);
const skill = (name: string) => readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');
const runbook = readFileSync('docs/runbook.md', 'utf8');
const scripts = Object.keys(
  (JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }).scripts,
);

/** The documents that name skills, scripts and files. */
const docs: Record<string, string> = {
  'docs/runbook.md': runbook,
  'docs/process.md': readFileSync('docs/process.md', 'utf8'),
  'CLAUDE.md': readFileSync('CLAUDE.md', 'utf8'),
  'README.md': readFileSync('README.md', 'utf8'),
  'docs/working-with-claude.md': readFileSync('docs/working-with-claude.md', 'utf8'),
  ...Object.fromEntries(skillDirs.map((d) => [`${SKILLS}/${d}/SKILL.md`, skill(d)])),
};

/** `### Heading` sections of the runbook: heading → text up to the next heading. */
function runbookSections(): Map<string, string> {
  const out = new Map<string, string>();
  const parts = runbook.split(/^### /m).slice(1);
  for (const p of parts) {
    const [heading, ...rest] = p.split('\n');
    out.set(heading!.trim(), rest.join('\n').split(/^## /m)[0]!);
  }
  return out;
}

describe('project skills and the runbook', () => {
  it('every skill starts with dl-, has a SKILL.md whose name matches its folder, and a description', () => {
    expect(skillDirs.length).toBeGreaterThanOrEqual(13);
    for (const d of skillDirs) {
      expect(d, d).toMatch(/^dl-[a-z0-9-]+$/);
      const front = /^---\n([\s\S]*?)\n---\n/.exec(skill(d))?.[1] ?? '';
      expect(/^name: (.+)$/m.exec(front)?.[1], d).toBe(d);
      const description = /^description: (.+)$/m.exec(front)?.[1] ?? '';
      expect(description.length, d).toBeGreaterThan(80);
      expect(description.length, d).toBeLessThanOrEqual(1024);
    }
  });

  it('a plug-in folder has a README and no SKILL.md', () => {
    for (const d of pluginDirs) {
      expect(existsSync(join(SKILLS, d, 'SKILL.md')), d).toBe(false);
      expect(existsSync(join(SKILLS, d, 'README.md')), d).toBe(true);
    }
  });

  it('each skill points to its runbook section, and that section names the skill', () => {
    const sections = runbookSections();
    for (const d of skillDirs) {
      const heading = /Runbook:\**\s*docs\/runbook\.md › ([^.\n]+)\./.exec(skill(d))?.[1];
      expect(heading, `${d} names no runbook section`).toBeDefined();
      expect(sections.has(heading!), `${d}: no "### ${heading}" in docs/runbook.md`).toBe(true);
      expect(sections.get(heading!), `"### ${heading}" doesn't name /${d}`).toContain(`/${d}`);
    }
  });

  it('the runbook names every skill, and no document names a skill that does not exist', () => {
    for (const d of skillDirs) expect(runbook, d).toContain(`\`/${d}\``);
    for (const [file, text] of Object.entries(docs))
      for (const m of text.matchAll(/\/(dl-[a-z0-9-]*[a-z0-9])\b/g))
        expect(skillDirs, `${file} names /${m[1]}`).toContain(m[1]);
  });

  it('the guide for the user (docs/working-with-claude.md) names every skill, and README links it first', () => {
    const guide = docs['docs/working-with-claude.md']!;
    for (const d of skillDirs) expect(guide, d).toContain(`\`/${d}`);
    const firstLink = /\]\(([^)]+)\)/.exec(docs['README.md']!)?.[1];
    expect(firstLink).toBe('docs/working-with-claude.md');
  });

  it('every npm script the documents mention exists', () => {
    for (const [file, text] of Object.entries(docs))
      for (const m of text.matchAll(/npm run ([a-z][\w:-]*)/g))
        expect(scripts, `${file}: npm run ${m[1]}`).toContain(m[1]);
  });

  it('every repository file or folder the runbook and the skills name exists', () => {
    const named = Object.entries(docs).filter(
      ([f]) => f === 'docs/runbook.md' || f.startsWith(SKILLS),
    );
    for (const [file, text] of named)
      for (const m of text.matchAll(
        /`((?:scripts|docs|tests|src|\.github|\.claude)\/[^`\s<>*]+)`/g,
      ))
        if (!m[1]!.startsWith('.claude/worktrees'))
          // local and gitignored: not in a fresh clone
          expect(existsSync(m[1]!), `${file} names ${m[1]}`).toBe(true);
  });
});
