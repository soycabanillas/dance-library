// Whether a PR may be merged (docs/process.md § 6 item 11, § 11): the rules behind `npm run check:pr` and the guard
// on `gh pr merge`. Tooling, so the tests carry no requirement ID.
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  evaluateReadiness,
  isDocsOnly,
  lookupReadiness,
  mergeSelector,
  parsePrJson,
  reviewedCommit,
  reviewMarkers,
  reviewSection,
  type GhRunner,
  type PrFacts,
} from '../../scripts/lib/pr-ready.ts';

const HEAD = 'abcdef1234567890abcdef1234567890abcdef12';
const BODY = [
  'Issue: none',
  '',
  '## What changes and why',
  '',
  'Text.',
  '',
  '## Independent review',
  '',
  '<!-- Filled in by /dl-review. -->',
  '',
  'Reviewed commit: abcdef1',
  'Reviewers: rules (Fable), bugs (/code-review medium)',
  '',
  '1. Fixed in 1234567.',
  '',
  '## Left for later',
  '',
  'Nothing.',
].join('\n');

const ready = (over: Partial<PrFacts> = {}): PrFacts => ({
  number: 7,
  state: 'OPEN',
  isDraft: false,
  headRefOid: HEAD,
  body: BODY,
  checks: [{ name: 'Checks and tests (Linux)', status: 'COMPLETED', conclusion: 'SUCCESS' }],
  comments: [
    `<!-- dl-review:rules:${HEAD.slice(0, 7)} -->\nRules review: no findings.`,
    `<!-- dl-review:bugs:${HEAD.slice(0, 12)} -->\nBug review: one finding.`,
  ],
  files: ['scripts/lib/x.ts', 'docs/process.md'],
  ...over,
});

const problems = (over: Partial<PrFacts>) => evaluateReadiness(ready(over)).problems.join(' | ');

describe('PR readiness: the review section and markers', () => {
  it('reads the "Independent review" section without its HTML comments, up to the next heading', () => {
    expect(reviewSection(BODY)).toBe(
      'Reviewed commit: abcdef1\nReviewers: rules (Fable), bugs (/code-review medium)\n\n1. Fixed in 1234567.',
    );
    expect(reviewSection('## Independent review\n\nReviewed commit: abcdef1')).toBe(
      'Reviewed commit: abcdef1',
    );
    expect(reviewSection('## What changes\n\nNo review here.')).toBeNull();
  });

  it('reads the reviewed commit, and ignores the template placeholder', () => {
    expect(reviewedCommit('Reviewed commit: `abcdef1`')).toBe('abcdef1');
    expect(reviewedCommit('Reviewed commit: <sha>')).toBeNull();
    expect(reviewedCommit('Reviewed commit: abc')).toBeNull();
  });

  it("reads the reviewers' hidden markers from the PR comments", () => {
    expect(
      reviewMarkers([
        '<!-- dl-review:rules:abcdef1 -->',
        'text <!--dl-review:bugs:1234567890-->',
        '<!-- dl-review:other:abcdef1 -->',
      ]),
    ).toEqual({ rules: ['abcdef1'], bugs: ['1234567890'] });
  });

  it('a PR that changes only Markdown is docs-only (rules reviewer alone)', () => {
    expect(isDocsOnly(['docs/process.md', '.claude/skills/dl-x/SKILL.md', 'README.md'])).toBe(true);
    expect(isDocsOnly(['docs/process.md', '.claude/skills/dl-x/collect.js'])).toBe(false);
    expect(isDocsOnly([])).toBe(false);
  });
});

describe('PR readiness: what stops a merge', () => {
  it('an open PR with green CI and a review of its head is ready', () => {
    expect(evaluateReadiness(ready())).toEqual({ ready: true, problems: [], number: 7 });
  });

  it('refuses drafts and PRs that are not open', () => {
    expect(problems({ isDraft: true })).toContain('is a draft');
    expect(problems({ state: 'MERGED' })).toContain('is merged, not open');
  });

  it('refuses until every CI check has finished green', () => {
    expect(problems({ checks: [] })).toContain('No CI checks have run');
    expect(
      problems({ checks: [{ name: 'CI', status: 'IN_PROGRESS', conclusion: null }] }),
    ).toContain(`hasn't finished`);
    expect(
      problems({ checks: [{ name: 'CI', status: 'COMPLETED', conclusion: 'FAILURE' }] }),
    ).toContain('is failure');
    expect(problems({ checks: [{ name: 'ctx', status: null, conclusion: 'PENDING' }] })).toContain(
      `hasn't finished`,
    );
    expect(
      evaluateReadiness(
        ready({
          checks: [
            { name: 'CI', status: 'COMPLETED', conclusion: 'SUCCESS' },
            { name: 'Optional', status: 'COMPLETED', conclusion: 'SKIPPED' },
          ],
        }),
      ).ready,
    ).toBe(true);
  });

  it('refuses without a review section, without a reviewed commit, or when the head moved since the review', () => {
    expect(problems({ body: 'Issue: none' })).toContain('no "## Independent review" section');
    expect(problems({ body: '## Independent review\n\nReviewed commit: <sha>' })).toContain(
      'no "Reviewed commit',
    );
    const moved = '1111111111111111111111111111111111111111';
    expect(
      problems({
        headRefOid: moved,
        comments: [`<!-- dl-review:rules:${moved} -->`, '<!-- dl-review:bugs:abcdef1 -->'],
      }),
    ).toContain("The review is of abcdef1, but the PR's head is 1111111");
  });

  it("needs the rules reviewer's comment for the head, and a bug review comment when the PR has code", () => {
    expect(problems({ comments: ['<!-- dl-review:bugs:abcdef1 -->'] })).toContain(
      'No rules review comment for abcdef1',
    );
    expect(problems({ comments: ['<!-- dl-review:rules:1234567 -->'] })).toContain(
      'No rules review comment',
    );
    expect(problems({ comments: [`<!-- dl-review:rules:${HEAD} -->`] })).toContain(
      'no bug review comment',
    );
    expect(
      evaluateReadiness(
        ready({ files: ['docs/runbook.md'], comments: [`<!-- dl-review:rules:${HEAD} -->`] }),
      ).ready,
    ).toBe(true);
  });
});

describe('PR readiness: asking GitHub (fails closed)', () => {
  const json = JSON.stringify({
    number: 7,
    state: 'OPEN',
    isDraft: false,
    headRefOid: HEAD,
    body: BODY,
    statusCheckRollup: [
      {
        __typename: 'CheckRun',
        name: 'Checks and tests (Linux)',
        status: 'COMPLETED',
        conclusion: 'SUCCESS',
      },
      { __typename: 'StatusContext', context: 'other', state: 'SUCCESS' },
    ],
    comments: [
      { body: `<!-- dl-review:rules:${HEAD} -->` },
      { body: `<!-- dl-review:bugs:${HEAD} -->` },
    ],
    files: [{ path: 'scripts/a.ts' }],
  });

  it('reads gh pr view JSON, check runs and status contexts alike', () => {
    const facts = parsePrJson(json);
    expect(facts.checks).toEqual([
      { name: 'Checks and tests (Linux)', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { name: 'other', status: null, conclusion: 'SUCCESS' },
    ]);
    expect(facts.files).toEqual(['scripts/a.ts']);
  });

  it("success: asks gh for the named PR, or the current branch's PR when none is named", () => {
    const calls: string[][] = [];
    const run: GhRunner = (args, timeoutMs) => {
      calls.push(args);
      expect(timeoutMs).toBe(10_000);
      return json;
    };
    expect(lookupReadiness(run, '7').ready).toBe(true);
    expect(lookupReadiness(run, null).ready).toBe(true);
    expect(calls[0]!.slice(0, 3)).toEqual(['pr', 'view', '7']);
    expect(calls[1]!.slice(0, 3)).toEqual(['pr', 'view', '--json']);
  });

  it('failure: gh failing or answering nonsense means not ready, with the reason', () => {
    const failing: GhRunner = () => {
      throw Object.assign(new Error('Command failed: sh gh.sh pr view'), {
        status: 1,
        stderr: '\nno pull requests found for branch "x"\n',
      });
    };
    const r = lookupReadiness(failing, null);
    expect(r.ready).toBe(false);
    expect(r.problems[0]).toContain('no pull requests found for branch "x"');
    expect(lookupReadiness(() => 'not json', '7').ready).toBe(false);
    expect(lookupReadiness(() => '{}', '7').problems[0]).toContain('without a PR number');
  });

  it("timeout: a gh that doesn't answer in time means not ready (real timeout of a child process)", () => {
    const slow: GhRunner = (_args, timeoutMs) =>
      execFileSync(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], {
        encoding: 'utf8',
        timeout: timeoutMs,
      });
    const started = Date.now();
    const r = lookupReadiness(slow, '7', 300);
    expect(Date.now() - started).toBeLessThan(4000);
    expect(r.ready).toBe(false);
    expect(r.problems[0]).toContain("GitHub didn't answer within 300 ms");
  });

  it('finds the PR that gh pr merge names', () => {
    expect(mergeSelector(['7', '--squash'])).toBe('7');
    expect(mergeSelector(['--squash', '--match-head-commit', 'abc1234', 'feat/x'])).toBe('feat/x');
    expect(mergeSelector(['--squash', '-t', 'title', '--body-file', 'b.md'])).toBeNull();
    expect(mergeSelector(['https://github.com/o/r/pull/7', '--squash'])).toBe(
      'https://github.com/o/r/pull/7',
    );
  });
});
