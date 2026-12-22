// Whether a PR may be merged (docs/process.md § 6 item 11, § 11): the rules behind `npm run check:pr` and the guard
// on `gh pr merge`. Tooling, so the tests carry no requirement ID.
import { execFileSync, spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  evaluateReadiness,
  GH_FILES_CAP,
  isDocsOnly,
  leftForLaterProblem,
  lookupReadiness,
  mergeArgs,
  mergeSelector,
  parsePrJson,
  PR_FIELDS,
  reviewedCommit,
  reviewMarkers,
  reviewSection,
  type BaseRef,
  type History,
  type GhRunner,
  type PrFacts,
} from '../../scripts/lib/pr-ready.ts';
import { releasedIssues } from '../../scripts/lib/release.ts';

const HEAD = 'abcdef1234567890abcdef1234567890abcdef12';
const BASE = { name: 'main', oid: '9999999999999999999999999999999999999999' };

/** A git history for the checks: what changed since a commit, and on the branch. */
/** Every call the checks make to the history: [method, ...arguments]. */
const calls: unknown[][] = [];
/** A git history for the checks: what changed since a commit, and on the branch. Records its calls. */
const history = (since: (from: string) => string[], onBranch: () => string[] = () => ['a.md']) =>
  ({
    changedSince: (from: string, to: string, base: BaseRef) => {
      calls.push(['changedSince', from, to, base]);
      return since(from);
    },
    changedOnBranch: (to: string, base: BaseRef) => {
      calls.push(['changedOnBranch', to, base]);
      return onBranch();
    },
  }) satisfies History;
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

/** A reviewer's comment as /dl-review posts it: the marker first, then the header line. */
const rulesComment = (sha: string, text = 'No findings.') =>
  `<!-- dl-review:rules:${sha} -->\n**Rules review** (fresh reviewer, model Fable) of ${sha}\n\n${text}`;
const bugsComment = (sha: string, text = 'No findings.') =>
  `<!-- dl-review:bugs:${sha} -->\n**Bug review** (/code-review medium, fresh subagent) of ${sha}\n\n${text}`;

const ready = (over: Partial<PrFacts> = {}): PrFacts => ({
  number: 7,
  state: 'OPEN',
  isDraft: false,
  headRefOid: HEAD,
  body: BODY,
  checks: [{ name: 'Checks and tests (Linux)', status: 'COMPLETED', conclusion: 'SUCCESS' }],
  comments: [rulesComment(HEAD.slice(0, 7)), bugsComment(HEAD.slice(0, 12), '1. **nit** x')],
  files: ['scripts/lib/x.ts', 'docs/process.md'],
  base: BASE,
  ...over,
});

const problems = (over: Partial<PrFacts>) => evaluateReadiness(ready(over)).problems.join(' | ');

/** The `gh pr view` JSON with other comments. */
const withComments = (json: string, comments: { body: string }[]) =>
  JSON.stringify({ ...(JSON.parse(json) as object), comments });

describe('PR readiness: the review section and markers', () => {
  it('reads the section only under its exact heading, and a heading inside a code block does not end it', () => {
    expect(reviewSection('## Independent review notes\n\nReviewed commit: abcdef1')).toBeNull();
    expect(
      reviewSection(
        '## Independent review\n\nReviewed commit: abcdef1\n\n```\n## not a heading\n```\nafter\n\n## Next',
      ),
    ).toBe('Reviewed commit: abcdef1\n\n```\n## not a heading\n```\nafter');
  });

  it('ignores the heading inside a code block, and a fence closes only with its own kind', () => {
    const quoted = '```md\n## Independent review\n\nReviewed commit: 1111111\n```';
    expect(reviewSection(`${quoted}\n\nNo section here.`)).toBeNull();
    expect(reviewedCommit(reviewSection(`${quoted}\n\n${BODY}`)!)).toBe('abcdef1');
    expect(
      reviewSection(
        '## Independent review\n\n```\n~~~\n## still code\n```\nReviewed commit: abcdef1\n## Next',
      ),
    ).toBe('```\n~~~\n## still code\n```\nReviewed commit: abcdef1');
  });

  it('reads code fences as CommonMark does: indent, info strings, closing fences', () => {
    const real = 'Reviewed commit: abcdef1';
    // A fence with an info string doesn't close the open block: the heading stays inside it.
    expect(
      reviewSection('```\n```ts\n## Independent review\n\nReviewed commit: 1111111\n```\n'),
    ).toBeNull();
    // Four spaces of indent make an indented code line, not a fence: the heading after it counts.
    expect(reviewSection(`    \`\`\`\n## Independent review\n\n${real}`)).toBe(real);
    // A backtick in a backtick fence's info string makes it plain text, not a fence.
    expect(reviewSection(`\`\`\` a\`b\n## Independent review\n\n${real}`)).toBe(real);
  });

  it('drops HTML comments outside code before reading the section', () => {
    const real = 'Reviewed commit: abcdef1';
    // A heading inside a comment isn't the section.
    expect(
      reviewSection('<!--\n## Independent review\n\nReviewed commit: 1111111\n-->\nText'),
    ).toBeNull();
    // A reviewed commit inside a comment doesn't count, and a `## ` inside one doesn't end the section.
    const section = reviewSection(
      `## Independent review\n\n<!-- Reviewed commit: 1111111\n## not a heading -->\n${real}\n## Next`,
    );
    expect(reviewedCommit(section!)).toBe('abcdef1');
    expect(section).not.toContain('1111111');
    // Inside code, `<!--` is just text.
    expect(reviewSection('```\n<!--\n```\n## Independent review\n\n' + real)).toBe(real);
    expect(reviewSection('Starts with `<!--`.\n## Independent review\n\n' + real)).toBe(real);
    // Inside a comment, a backtick is just text: the comment ends at the first `-->`.
    const closed = reviewSection(
      `## Independent review\n\n<!-- a note\nends \`--> here\`\n${real}`,
    );
    expect(reviewedCommit(closed!)).toBe('abcdef1');
  });

  it('accepts commit ids in either case, up to 64 characters', () => {
    expect(reviewedCommit('Reviewed commit: ABCDEF1')).toBe('ABCDEF1');
    expect(reviewMarkers([rulesComment('ABCDEF1')]).rules).toEqual(['ABCDEF1']);
    expect(reviewMarkers([bugsComment('a'.repeat(64))]).bugs).toEqual(['a'.repeat(64)]);
    expect(evaluateReadiness(ready({ body: BODY.replace('abcdef1', 'ABCDEF1') })).ready).toBe(true);
  });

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
        rulesComment('abcdef1'),
        '\n<!--dl-review:bugs:1234567890-->\r\n**Bug review** of 1234567890',
        '<!-- dl-review:other:abcdef1 -->\n**Rules review**',
      ]),
    ).toEqual({ rules: ['abcdef1'], bugs: ['1234567890'] });
  });

  it('counts a marker only where it starts a comment and the right header follows', () => {
    expect(
      reviewMarkers([
        `> ${rulesComment('abcdef1')}`, // a reply quoting a review
        `The marker looks like <!-- dl-review:rules:abcdef1 -->\n**Rules review**`,
        '<!-- dl-review:rules:abcdef1 -->', // a bare marker, no review
        '<!-- dl-review:rules:abcdef1 -->\n**Bug review** of abcdef1', // the wrong header
        '<!-- dl-review:bugs:abcdef1 -->\n\n**Bug review** of abcdef1', // not on the next line
      ]),
    ).toEqual({ rules: [], bugs: [] });
  });

  it('a PR that changes only Markdown is docs-only (rules reviewer alone)', () => {
    expect(isDocsOnly(['docs/process.md', '.claude/skills/dl-x/SKILL.md', 'README.md'])).toBe(true);
    expect(isDocsOnly(['docs/process.md', '.claude/skills/dl-x/collect.js'])).toBe(false);
    expect(isDocsOnly([])).toBe(false);
  });

  it("a file list as long as GitHub's cap counts as code, since files past the cap are unknown", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `docs/n${i}.md`);
    expect(isDocsOnly(many(GH_FILES_CAP - 1))).toBe(true);
    expect(isDocsOnly(many(GH_FILES_CAP))).toBe(false);
  });
});

describe('PR readiness: what is left for later is in an issue', () => {
  const later = (text: string) =>
    leftForLaterProblem(`## What\n\nText.\n\n## Left for later\n\n${text}\n\n## Done\n\n- [x] #1`);

  it('accepts "Nothing", with or without its full stop, in either case', () => {
    for (const text of ['Nothing.', 'Nothing', 'nothing.', '<!-- or issues -->\nNothing.'])
      expect(later(text)).toBeNull();
  });

  it('accepts a list whose entries each name an issue, also wrapped and with sub-entries', () => {
    expect(
      later('- #12: small points of the last round\n- #15: an older bug in the player'),
    ).toBeNull();
    expect(later('- Small points of the last round, which nobody\n  needs today: #12')).toBeNull();
    expect(later('- #12: the last round\n  - a line wrapped badly\n  - a comment')).toBeNull();
    expect(later('- #12: one\n\n- #15: two')).toBeNull();
    expect(later('1. #12: one\n2. #15: two')).toBeNull();
    expect(later('* #12: one\n+ Issue #15 holds two')).toBeNull();
  });

  it('refuses an entry that names no issue, and says which', () => {
    expect(later('- #12: the last round\n- The rest goes to a follow-up PR')).toContain(
      '"The rest goes to a follow-up PR" in the description\'s "## Left for later" section names no issue',
    );
    expect(later('- the nits wait for the next PR\n- #12: something else')).toContain(
      '"the nits wait for the next PR"',
    );
    expect(later(`- ${'word '.repeat(40)}`)).toContain('…');
  });

  it('refuses a line that is not a list entry, so a leftover cannot sit in a sentence beside one', () => {
    expect(later('- #12: nits\nAlso the drive bug, for a follow-up.')).toContain(
      '"Also the drive bug, for a follow-up." in the description\'s "## Left for later" section isn\'t a list entry',
    );
    expect(later('The nits are in #12.\nThe drive bug goes to a follow-up.')).toContain(
      "isn't a list entry",
    );
    expect(later('The points marked "for the follow-up" above.')).toContain("isn't a list entry");
    expect(later('Nothing important, only nits')).toContain("isn't a list entry");
    expect(later('Nothing.\n\nExcept the drive bug.')).toContain('"Nothing."');
    expect(later('| Issue | What |\n| --- | --- |\n| #12 | nits |')).toContain(
      "isn't a list entry",
    );
    // The first problem in the order written.
    expect(later('- the nits wait\n#12 is something else')).toContain('"the nits wait"');
  });

  it('reads a list that is indented as a whole like GitHub does: each entry is an item', () => {
    expect(later('  - #12: the last round\n  - no issue here')).toContain('"no issue here"');
    expect(
      later('  - #12: the last round\n    - a detail of it\n  - #15: an older bug'),
    ).toBeNull();
    expect(later('   1. #12: one\n   2. two')).toContain('"two"');
  });

  it("a line belongs to the entry above only when indented as far as that entry's text, as GitHub reads it", () => {
    expect(later('- #12: nits\n\n Also the drive bug')).toContain(
      '"Also the drive bug" in the description\'s "## Left for later" section isn\'t a list entry',
    );
    expect(later('1. #12: one\n  2. the drive bug')).toContain('"the drive bug"');
    expect(later('- #12: one\n - the drive bug')).toContain('"the drive bug"');
    expect(later('1. #12: one, with\n   a wrapped line\n2. #15: two')).toBeNull();
    expect(later('1. the nits, in\n   #12\n   - a detail')).toBeNull();
    expect(later('1. #12: nits\n  - the drive bug, for a follow-up')).toContain(
      '"the drive bug, for a follow-up" in the description\'s "## Left for later" section names no issue',
    );
    // A tab reaches the next multiple of four columns, as in Markdown.
    expect(later('- #12: one\n\t- a detail of it')).toBeNull();
    expect(later('1. #12: one, with\n\ta wrapped line')).toBeNull();
  });

  it('refuses a line that starts with "Issue:", which the deploy would close as released', () => {
    for (const text of ['Issue: #12', 'Issues: #12, #15', '- #9: nits\n\n  issue: #12'])
      expect(later(text)).toContain('the deploy would close');
    // What the deploy reads that way is exactly what is refused.
    for (const text of ['Issue: #12', '- #9: nits\n\n  issue: #12'])
      expect(releasedIssues(`## Left for later\n\n${text}`)).toEqual([12]);
    expect(
      releasedIssues('## Left for later\n\n- Issue #12 holds the nits\n- #15: Issue: none'),
    ).toEqual([]);
    expect(later('- Issue #12 holds the nits')).toBeNull();
  });

  it('refuses a merge that GitHub says would close an issue: the deploy closes issues, not the merge', () => {
    expect(problems({ closes: [12] })).toContain('Merging would close #12');
    expect(problems({ closes: [12, 15] })).toContain('Merging would close #12 and #15');
    expect(evaluateReadiness(ready({ closes: [] })).ready).toBe(true);
    const answer = (closing: unknown) =>
      JSON.stringify({
        number: 7,
        state: 'OPEN',
        isDraft: false,
        headRefOid: HEAD,
        baseRefName: BASE.name,
        baseRefOid: BASE.oid,
        body: BODY,
        closingIssuesReferences: closing,
      });
    expect(parsePrJson(answer([{ number: 12 }, { number: 15 }])).closes).toEqual([12, 15]);
    expect(parsePrJson(answer([])).closes).toEqual([]);
    expect(() => parsePrJson(answer([{ title: 'no number' }]))).toThrow('without its number');
    expect(() => parsePrJson(answer('12'))).toThrow("isn't a list");
    expect(PR_FIELDS.split(',')).toContain('closingIssuesReferences');
  });

  it('an issue left for later is not one the deploy closes: no "Issue:" line of the description names it', () => {
    const body = (issue: string, left: string) =>
      `Issue: ${issue}\n\n## What\n\nText.\n\n## Left for later\n\n${left}\n`;
    expect(leftForLaterProblem(body('#12', '- #12: the rest of it'))).toContain(
      '#12 is left for later, and an "Issue:" line of the description would have the deploy close it',
    );
    expect(leftForLaterProblem(body('#12, #13', '- #40: the rest\n- #13: more'))).toContain(
      '#13 is left',
    );
    expect(leftForLaterProblem(body('#12', '- #40: the rest of it'))).toBeNull();
    expect(leftForLaterProblem(body('none', '- #40: the rest of it'))).toBeNull();
    expect(leftForLaterProblem(body('#12', 'Nothing.'))).toBeNull();
  });

  it('reads "Issue:" lines as the deploy does, also inside a comment that spans lines', () => {
    for (const text of ['<!--\nIssue: #12\n-->\n- #12: nits', '<!--\nIssues: #12\n-->\nNothing.']) {
      expect(later(text)).toContain('the deploy would close');
      expect(releasedIssues(`## Left for later\n\n${text}`)).toEqual([12]);
    }
    expect(later('<!-- Issue: #12 -->\n- #12: nits')).toBeNull();
    expect(releasedIssues('<!-- Issue: #12 -->\n- #12: nits')).toEqual([]);
  });

  describe('"Later:" answers of the review section', () => {
    const body = (review: string, left: string) =>
      `## Independent review\n\nReviewed commit: abcdef1\n\n${review}\n\n## Left for later\n\n${left}\n`;
    const missing = (issue: string) =>
      `The review section leaves a finding in ${issue}, and the description's "## Left for later" section doesn't name it`;

    it('every issue of a "Later:" answer is named under "Left for later"', () => {
      expect(leftForLaterProblem(body('1. nit, a comment. **Later: #31**', 'Nothing.'))).toContain(
        missing('#31'),
      );
      expect(
        leftForLaterProblem(
          body('1. nit. Later: #31, #32\n2. nit. later: #33', '- #31: nits\n- #33: more'),
        ),
      ).toContain(missing('#32'));
      expect(
        leftForLaterProblem(body('1. nit. Later: #31 and #32', '- #31: nits\n- #32: an older bug')),
      ).toBeNull();
      expect(leftForLaterProblem(body('1. nit. Later: #3', '- #31: nits'))).toContain(
        missing('#3'),
      );
      expect(
        leftForLaterProblem(body('1. nit. Later: #31 (the nits). See also #44.', '- #31: nits')),
      ).toBeNull();
    });

    it('reads the answer however Markdown marks it, wraps it or joins its issues', () => {
      for (const answer of [
        '**Later:** #31',
        'Later: **#31**',
        '_Later_: #31',
        'Later: [#31](https://example.test/issues/31)',
        'Later: issue #31',
        '**Later:\n   #31**',
      ])
        expect(leftForLaterProblem(body(`1. nit. ${answer}`, 'Nothing.')), answer).toContain(
          missing('#31'),
        );
      for (const answer of [
        'Later: #31, and #32',
        'Later: #31; #32',
        'Later: #31 & #32',
        'Later: issues #31, #32',
      ])
        expect(leftForLaterProblem(body(`1. nit. ${answer}`, '- #31: nits')), answer).toContain(
          missing('#32'),
        );
    });

    it('refuses a "Later:" that names no issue, rather than guess', () => {
      expect(leftForLaterProblem(body('1. nit. Later: the next PR', 'Nothing.'))).toContain(
        '"Later: the next PR" in the review section names no issue',
      );
      expect(
        leftForLaterProblem(body('1. nit. **Later:** see the issue', '- #31: nits')),
      ).toContain('names no issue');
    });

    it('does not read code: a quoted `Later: #N` is not an answer', () => {
      expect(
        leftForLaterProblem(
          body('1. the check missed `Later: #12` lines. Fixed in abc1234', 'Nothing.'),
        ),
      ).toBeNull();
      expect(
        leftForLaterProblem(body('1. it read ``Later: `#12` `` too. Fixed in abc1234', 'Nothing.')),
      ).toBeNull();
      expect(
        leftForLaterProblem(
          body('```\nLater: #5\nLater: none\n```\n1. Fixed in abc1234', 'Nothing.'),
        ),
      ).toBeNull();
      expect(
        leftForLaterProblem(body('<!-- "Later: #7" -->\n1. Fixed in 1234567.', 'Nothing.')),
      ).toBeNull();
      // A lone backtick quotes nothing.
      expect(leftForLaterProblem(body('1. a stray ` here. **Later: #31**', 'Nothing.'))).toContain(
        missing('#31'),
      );
    });
  });

  it('refuses a section that is missing, empty or only a comment', () => {
    expect(leftForLaterProblem('## Independent review\n\nReviewed commit: abcdef1')).toContain(
      'no "## Left for later" section',
    );
    expect(later('')).toContain('is empty');
    expect(later('<!-- "Nothing." or one line per issue -->')).toContain('is empty');
  });

  it('reads the section like the review section: not inside a code block or a comment', () => {
    expect(leftForLaterProblem('```\n## Left for later\n\nNothing.\n```')).toContain(
      'no "## Left for later" section',
    );
    expect(later('<!-- - no issue here -->\n- #12: what was left')).toBeNull();
  });

  it('a number is not an issue inside a word or an address', () => {
    expect(later('- see page.html#12 for the rest')).toContain('names no issue');
    expect(later('- colour #123abc is left')).toContain('names no issue');
  });

  it('stops the merge', () => {
    expect(problems({ body: BODY.replace('Nothing.', '- For the follow-up.') })).toContain(
      'names no issue',
    );
    expect(problems({ body: BODY.split('## Left for later')[0]! })).toContain(
      'no "## Left for later" section',
    );
    expect(evaluateReadiness(ready({ body: BODY.replace('Nothing.', '- #9: nits') })).ready).toBe(
      true,
    );
  });
});

describe('PR readiness: what stops a merge', () => {
  it('an open PR with green CI and a review of its head is ready', () => {
    expect(evaluateReadiness(ready())).toEqual({
      ready: true,
      problems: [],
      number: 7,
      head: HEAD,
    });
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
        comments: [rulesComment(moved), bugsComment(moved)],
      }),
    ).toContain("The review is of abcdef1, but the PR's head is 1111111");
  });

  it("needs the rules reviewer's comment for the head, and a bug review comment when the PR has code", () => {
    expect(problems({ comments: [bugsComment('abcdef1')] })).toContain(
      'No rules review comment for abcdef1',
    );
    expect(problems({ comments: [rulesComment('1234567'), bugsComment(HEAD)] })).toContain(
      'No rules review comment',
    );
    expect(problems({ comments: [rulesComment(HEAD)] })).toContain('no bug review comment');
    expect(
      evaluateReadiness(ready({ files: ['docs/runbook.md'], comments: [rulesComment(HEAD)] }))
        .ready,
    ).toBe(true);
  });

  it('the latest bug review covers the head, or a commit after which the branch changed only Markdown', () => {
    const OLD = '2222222222222222222222222222222222222222';
    const comments = [bugsComment(OLD), rulesComment(HEAD)];
    const asked: string[] = [];
    const docsSince = history((from) => {
      asked.push(from);
      return ['docs/process.md', '.claude/skills/dl-review/SKILL.md'];
    });
    calls.length = 0;
    expect(evaluateReadiness(ready({ comments }), docsSince).ready).toBe(true);
    expect(asked).toEqual([OLD]);
    expect(calls).toEqual([['changedSince', OLD, HEAD, BASE]]);
    const nothingSince = history(() => []); // only a clean merge of main since
    expect(evaluateReadiness(ready({ comments }), nothingSince).ready).toBe(true);

    const codeSince = history(() => ['docs/process.md', 'scripts/lib/pr-ready.ts']);
    expect(evaluateReadiness(ready({ comments }), codeSince).problems.join(' ')).toContain(
      'Code changed since the bug review of 2222222 (scripts/lib/pr-ready.ts)',
    );
    expect(evaluateReadiness(ready({ comments })).problems.join(' ')).toContain(
      'The latest bug review is of 2222222, not of the head abcdef1',
    );
  });

  it('only the latest bug review counts, so the history is read once', () => {
    const OLD = '2222222222222222222222222222222222222222';
    const asked: string[] = [];
    const h = history((from) => {
      asked.push(from);
      return ['scripts/a.ts'];
    });
    expect(
      evaluateReadiness(
        ready({ comments: [bugsComment(OLD), bugsComment(HEAD), rulesComment(HEAD)] }),
        h,
      ).ready,
    ).toBe(true);
    expect(asked).toEqual([]);
    const r = evaluateReadiness(
      ready({ comments: [bugsComment(HEAD), bugsComment('3333333'), rulesComment(HEAD)] }),
      h,
    );
    expect(r.ready).toBe(false);
    expect(asked).toEqual(['3333333']);
  });

  it("a PR is docs-only when GitHub's list and git agree; a rename of code to .md is code", () => {
    const docs = { files: ['docs/guards.md'], comments: [rulesComment(HEAD)] };
    calls.length = 0;
    evaluateReadiness(
      ready(docs),
      history(() => []),
    );
    expect(calls).toEqual([['changedOnBranch', HEAD, BASE]]);
    expect(
      evaluateReadiness(
        ready(docs),
        history(
          () => [],
          () => ['docs/guards.md'],
        ),
      ).ready,
    ).toBe(true);
    const renamed = history(
      () => [],
      () => ['scripts/lib/guards.ts', 'docs/guards.md'],
    );
    expect(evaluateReadiness(ready(docs), renamed).problems.join(' ')).toContain(
      'no bug review comment',
    );
    const unknown = history(
      () => [],
      () => {
        throw new Error("the base main isn't in this clone (git fetch)");
      },
    );
    expect(evaluateReadiness(ready(docs), unknown).problems.join(' ')).toContain(
      "Couldn't confirm from git that the PR changes only Markdown (the base main isn't in this clone (git fetch))",
    );
  });

  it("fails closed when the history since the bug review can't be read", () => {
    const comments = [bugsComment('3333333'), rulesComment(HEAD)];
    const missing = history(() => {
      throw new Error("3333333 isn't in this clone (git fetch)");
    });
    const r = evaluateReadiness(ready({ comments }), missing);
    expect(r.ready).toBe(false);
    expect(r.problems.join(' ')).toContain(
      "Couldn't tell what changed since the bug review of 3333333 (3333333 isn't in this clone (git fetch))",
    );
  });
});

describe('PR readiness: asking GitHub (fails closed)', () => {
  const json = JSON.stringify({
    number: 7,
    state: 'OPEN',
    isDraft: false,
    headRefOid: HEAD,
    baseRefName: BASE.name,
    baseRefOid: BASE.oid,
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
    comments: [{ body: rulesComment(HEAD) }, { body: bugsComment(HEAD) }],
    files: [{ path: 'scripts/a.ts' }],
  });

  it('reads gh pr view JSON, check runs and status contexts alike', () => {
    const facts = parsePrJson(json);
    expect(facts.checks).toEqual([
      { name: 'Checks and tests (Linux)', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { name: 'other', status: null, conclusion: 'SUCCESS' },
    ]);
    expect(facts.files).toEqual(['scripts/a.ts']);
    expect(facts.base).toEqual(BASE);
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
    expect(lookupReadiness(() => '{}', '7').problems[0]).toContain("without the PR's number");
    expect(lookupReadiness(() => '{}', '7').problems[0]).toContain('base branch');
  });

  it('failure: an answer with missing or odd fields means not ready, never an error', () => {
    const full = JSON.parse(json) as Record<string, unknown>;
    const without = (key: string) => JSON.stringify({ ...full, [key]: undefined });
    const odd = (key: string, value: unknown) => JSON.stringify({ ...full, [key]: value });
    for (const answer of [
      without('state'),
      without('isDraft'),
      without('baseRefName'),
      odd('baseRefOid', 'main'),
      odd('headRefOid', 'HEAD'),
      odd('body', 3),
      odd('files', 'scripts/a.ts'),
      odd('comments', [{ text: 'no body' }]),
      'null',
    ]) {
      const r = lookupReadiness(() => answer, '7');
      expect(r.ready, answer).toBe(false);
      expect(r.problems[0]).toContain("Couldn't check the PR on GitHub");
    }
  });

  it('passes the git history reader on to the bug review check', () => {
    const answer = withComments(json, [
      { body: rulesComment(HEAD) },
      { body: bugsComment('4444444') },
    ]);
    expect(
      lookupReadiness(
        () => answer,
        '7',
        10_000,
        history(() => ['docs/a.md']),
      ).ready,
    ).toBe(true);
    expect(
      lookupReadiness(
        () => answer,
        '7',
        10_000,
        history(() => ['src/a.ts']),
      ).ready,
    ).toBe(false);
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

  it('reads the PR, the head commit and the repository that gh pr merge names', () => {
    expect(mergeArgs(['7', '--squash', '--match-head-commit', HEAD])).toEqual({
      selector: '7',
      matchHeadCommit: HEAD,
      repo: null,
    });
    expect(mergeArgs(['--match-head-commit=abc1234', '-R', 'o/r', '7', '8'])).toEqual({
      selector: '7',
      matchHeadCommit: 'abc1234',
      repo: 'o/r',
    });
    expect(mergeArgs(['7', '-Ro/r']).repo).toBe('o/r');
    expect(mergeArgs(['7', '--repo=o/r']).repo).toBe('o/r');
    expect(mergeArgs(['-tTitle', '7']).selector).toBe('7');
    // Clusters, as gh reads them: a letter that takes a value takes the rest, or the next argument.
    expect(mergeArgs(['3', '-sR', 'o/other'])).toEqual({
      selector: '3',
      matchHeadCommit: null,
      repo: 'o/other',
    });
    expect(mergeArgs(['3', '-sRo/other']).repo).toBe('o/other');
    expect(mergeArgs(['3', '-dR=o/other']).repo).toBe('o/other');
    expect(mergeArgs(['-st', 'Title', '3']).selector).toBe('3');
  });

  it('npm run check:pr takes only the PR, by number or branch: no options, no URL (before asking GitHub)', () => {
    for (const args of [
      ['--repo', 'o/r', '5'],
      ['-R', 'o/r'],
      ['5', '6'],
      ['https://github.com/o/other/pull/5'],
    ]) {
      const r = spawnSync(process.execPath, ['scripts/check-pr-ready.ts', ...args], {
        encoding: 'utf8',
      });
      expect(r.status, args.join(' ')).toBe(2);
      expect(r.stderr).toContain('Usage: npm run check:pr -- [<PR number or branch>]');
    }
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
