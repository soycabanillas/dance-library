// Puts the slices of an Instagram saved-collections sync back together and checks them (COL-12). Run by the
// dl-sync-instagram-collections skill:
//   node scripts/instagram-sync-assemble.ts --slices <slices.jsonl> --sha "<sha256 from the status>" --out <payload.json>
// <slices.jsonl> has one slice per line, as printed by window.__danceLibrarySync.slice(i).
// Exit 0: every check matched, and the payload to post is written to --out.
// Exit 1: something didn't match; it prints which slices to read again from the page.
// Exit 2: wrong arguments.
// It prints counts only, never collection names.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { assembleSlices, parseSliceLines } from './lib/instagram-sync.ts';

const { values } = parseArgs({
  options: {
    slices: { type: 'string' },
    sha: { type: 'string' },
    out: { type: 'string' },
  },
});
if (!values.slices || !values.sha || !values.out) {
  console.error(
    'Usage: node scripts/instagram-sync-assemble.ts --slices <slices.jsonl> --sha "<sha256>" --out <payload.json>',
  );
  process.exit(2);
}

const parsed = parseSliceLines(readFileSync(values.slices, 'utf8'));
const result = assembleSlices(parsed.slices, values.sha);
for (const p of [...parsed.problems, ...result.problems]) console.log(p);
if (!result.ok || !result.json || !result.payload) {
  console.log(
    `Read again from the page: ${result.reread.map((i) => `window.__danceLibrarySync.slice(${i})`).join(', ')}`,
  );
  process.exit(1);
}
writeFileSync(values.out, result.json);
console.log(
  `OK: ${result.payload.collections.length} collections from ${parsed.slices[0]!.of} slices, complete: ${result.payload.complete}. The SHA-256 matches the page's.`,
);
