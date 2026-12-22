// Whether a PR may go to the merge gate and be merged (docs/process.md § 6 item 11, § 11): open, not a draft, CI
// green on its head, an independent review (/dl-review) recorded for exactly that head, what it left named by its
// issues, and no issue that the merge would close. The Claude Code hook runs the same check before every
// `gh pr merge` and refuses the merge when it fails.
// Usage: npm run check:pr -- [<PR number or branch>]   (default: the PR of the current branch)
import { prReady } from './guards/gh-helpers.ts';
import { readArgs } from './lib/cli-args.ts';

// Like the merge guard, it checks a PR of the repository in this folder: no options and no URL, which may name
// another repository's PR.
const args = readArgs(process.argv.slice(2), () => false);
const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(args.positionals[0]?.value ?? '');
if (args.options.length > 0 || args.positionals.length > 1 || url) {
  console.error('Usage: npm run check:pr -- [<PR number or branch>] (no options, no URL)');
  process.exit(2);
}
const selector = args.positionals[0]?.value ?? null;
const r = prReady(process.cwd(), selector, 30_000);
const name = r.number ? `PR #${r.number}` : 'The PR';
if (r.ready) {
  console.log(
    `${name} is ready for the merge gate at ${r.head}: CI is green, the independent review covers this head ` +
      'and what is left for later names its issues. ' +
      'It is merged only after the user says "merge", with ' +
      `\`sh scripts/gh.sh pr merge ${r.number} --squash --match-head-commit ${r.head}\`.`,
  );
} else {
  console.error(`${name} is not ready:`);
  for (const p of r.problems) console.error(`  - ${p}`);
  process.exit(1);
}
