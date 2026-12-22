import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assembleSlices,
  fnv1a,
  parseSliceLines,
  sha256Groups,
  type SyncCollection,
  type SyncSlice,
} from '../../scripts/lib/instagram-sync.ts';
import {
  planInstagramSync,
  SyncPlanError,
  type IncomingSavedCollection,
  type StoredSavedCollection,
} from '../../src/server/domain/collections.ts';
import { instagramSyncBody } from '../../src/server/routes/collections.ts';
import { parseCollectionUrl } from '../../src/shared/collection-url.ts';

// Synthetic collections only: no real account, names or IDs.
const incoming = (id: string, name: string): IncomingSavedCollection => ({
  externalId: id,
  name,
  url: `https://www.instagram.com/me/saved/${name.toLowerCase().replace(/\W+/g, '-')}/${id}/`,
  webUrl: `https://www.instagram.com/fake_me/saved/${name.toLowerCase().replace(/\W+/g, '-')}/${id}/`,
  owner: 'fake_me',
});
const stored = (
  rowId: number,
  id: string,
  name: string,
  over: Partial<StoredSavedCollection> = {},
): StoredSavedCollection => ({
  rowId,
  externalId: id,
  name,
  customName: null,
  goneAt: null,
  hidden: false,
  ...over,
});

const A = '17900000000000001';
const B = '17900000000000002';
const C = '17900000000000003';

describe('Instagram saved-collections sync plan (COL-12)', () => {
  it('COL-12.24, COL-12.25, COL-12.35: adds collections that are new, by Instagram ID, with their Instagram names', () => {
    const plan = planInstagramSync(
      [stored(1, A, 'Lindy moves')],
      [incoming(A, 'Lindy moves'), incoming(B, 'Shim sham')],
      true,
    );
    expect(plan.add.map((c) => [c.externalId, c.name])).toEqual([[B, 'Shim sham']]);
    expect(plan.result).toEqual({
      added: ['Shim sham'],
      renamed: [],
      gone: [],
      back: [],
      unchanged: 1,
    });
  });

  it('COL-12.27: a collection renamed on Instagram keeps its row and gets the new name and link', () => {
    const plan = planInstagramSync(
      [stored(7, A, 'lindy moves')],
      [incoming(A, 'Lindy moves!')],
      true,
    );
    expect(plan.add).toEqual([]);
    expect(plan.update).toEqual([
      {
        rowId: 7,
        name: 'Lindy moves!',
        customName: null,
        url: `https://www.instagram.com/me/saved/lindy-moves-/${A}/`,
        webUrl: `https://www.instagram.com/fake_me/saved/lindy-moves-/${A}/`,
        owner: 'fake_me',
      },
    ]);
    expect(plan.result.renamed).toEqual([{ from: 'lindy moves', to: 'Lindy moves!' }]);
  });

  it('COL-12.28: a name you gave it in the app wins, unless it equals the new Instagram name', () => {
    const plan = planInstagramSync(
      [
        stored(1, A, 'lindy moves', { customName: 'My Lindy' }),
        stored(2, B, 'shim sham', { customName: 'Shim Sham' }),
      ],
      [incoming(A, 'Lindy moves'), incoming(B, 'Shim Sham')],
      true,
    );
    expect(plan.update.map((u) => [u.rowId, u.customName])).toEqual([
      [1, 'My Lindy'],
      [2, null],
    ]);
  });

  it('COL-12.20, COL-12.29, COL-12.30: collections missing from a complete list are marked gone, never deleted; a partial list marks nothing', () => {
    const rows = [stored(1, A, 'Lindy moves'), stored(2, B, 'Shim sham', { customName: 'Shims' })];
    const complete = planInstagramSync(rows, [incoming(A, 'Lindy moves')], true);
    expect(complete.gone).toEqual([2]);
    expect(complete.result.gone).toEqual(['Shims']);
    expect(complete).not.toHaveProperty('delete');

    const partial = planInstagramSync(rows, [incoming(A, 'Lindy moves')], false);
    expect(partial.gone).toEqual([]);
    expect(partial.result.gone).toEqual([]);
  });

  it('COL-12.29, COL-12.31: an already-gone collection is not reported again; one that is back loses the mark', () => {
    const rows = [
      stored(1, A, 'Lindy moves', { goneAt: '2026-12-01T00:00:00.000Z' }),
      stored(2, B, 'Shim sham', { goneAt: '2026-12-01T00:00:00.000Z' }),
    ];
    const plan = planInstagramSync(rows, [incoming(A, 'Lindy moves')], true);
    expect(plan.gone).toEqual([]);
    expect(plan.result.back).toEqual(['Lindy moves']);
    expect(plan.result.unchanged).toBe(0);
    expect(plan.update.map((u) => u.rowId)).toEqual([1]);
  });

  it('COL-12.33: collections you removed from the app are updated but not reported, and not added again', () => {
    const plan = planInstagramSync(
      [stored(1, A, 'old', { hidden: true }), stored(2, B, 'Shim sham', { hidden: true })],
      [incoming(A, 'Lindy moves'), incoming(C, 'Big Apple')],
      true,
    );
    expect(plan.add.map((c) => c.externalId)).toEqual([C]);
    expect(plan.update.map((u) => [u.rowId, u.name])).toEqual([[1, 'Lindy moves']]);
    expect(plan.gone).toEqual([2]);
    expect(plan.result).toEqual({
      added: ['Big Apple'],
      renamed: [],
      gone: [],
      back: [],
      unchanged: 0,
    });
  });

  it('COL-12.19, COL-12.22: refuses a complete list with no collections, and an ID listed twice', () => {
    expect(() => planInstagramSync([stored(1, A, 'Lindy moves')], [], true)).toThrow(SyncPlanError);
    expect(planInstagramSync([stored(1, A, 'Lindy moves')], [], false).gone).toEqual([]);
    expect(() =>
      planInstagramSync([], [incoming(A, 'Lindy moves'), incoming(A, 'Again')], false),
    ).toThrow(/listed twice/);
  });
});

describe('the sync skill (COL-12)', () => {
  const dir = '.claude/skills/dl-sync-instagram-collections';

  it('COL-12.1, COL-12.18: the skill posts a payload the app accepts, to the endpoint the app serves, with the collector it ships', () => {
    const skill = readFileSync(`${dir}/SKILL.md`, 'utf8');
    expect(skill).toMatch(/^---\nname: dl-sync-instagram-collections\ndescription: .+\n---\n/);
    expect(skill).toContain('/api/collections/instagram-sync');
    expect(skill).toContain('collect-saved.js');
    expect(existsSync(`${dir}/collect-saved.js`)).toBe(true);
    expect(readFileSync('src/server/routes/collections.ts', 'utf8')).toContain(
      "app.post('/api/collections/instagram-sync'",
    );
    const example = /```json\n([\s\S]*?)\n```/.exec(skill)?.[1];
    expect(example).toBeDefined();
    const body = instagramSyncBody.parse(JSON.parse(example!));
    expect(body.collections.length).toBeGreaterThan(0);
    for (const c of body.collections) {
      expect(parseCollectionUrl(c.url)).toMatchObject({ site: 'instagram', kind: 'collection' });
    }
  });
});

describe('putting the sync slices back together (COL-12)', () => {
  // Synthetic collections, with characters that JSON escapes or that take two UTF-16 units.
  const list: SyncCollection[] = Array.from({ length: 11 }, (_, i) => ({
    url: `https://www.instagram.com/fake_me/saved/list-${i}/1790000000002${String(1000 + i)}/`,
    name: [`Lindy "${i}"`, `Técnica ${i} 💃`, `Back\\slash ${i}`][i % 3]!,
  }));
  const makeSlices = (complete = true, per = 4): SyncSlice[] => {
    const out: SyncSlice[] = [];
    for (let i = 0; i * per < list.length; i++) {
      const collections = list.slice(i * per, i * per + per);
      out.push({
        slice: i,
        of: 0,
        complete,
        check: fnv1a(JSON.stringify(collections)),
        collections,
      });
    }
    return out.map((s) => ({ ...s, of: out.length }));
  };
  const pageSha = (complete = true) =>
    sha256Groups(JSON.stringify({ complete, collections: list }));
  const lines = (slices: SyncSlice[]) => slices.map((s) => JSON.stringify(s)).join('\n');

  it('COL-12.10, COL-12.11: FNV-1a and the grouped SHA-256 give their reference values', () => {
    expect([fnv1a(''), fnv1a('a'), fnv1a('foobar')]).toEqual(['811c9dc5', 'e40c292c', 'bf9cf968']);
    expect(sha256Groups('abc')).toBe(
      'ba7816bf 8f01cfea 414140de 5dae2223 b00361a3 96177a9c b410ff61 f20015ad',
    );
  });

  it('COL-12.12: slices are put back together in order, however they were copied, and match the page SHA-256', () => {
    const slices = makeSlices();
    expect(slices).toHaveLength(3);
    const text = `\n  ${lines([slices[2]!, slices[0]!])}\nresult: ${JSON.stringify(slices[1])}  \n`;
    const parsed = parseSliceLines(text);
    expect(parsed.problems).toEqual([]);
    const r = assembleSlices(parsed.slices, pageSha().replace(/ /g, ''));
    expect(r).toMatchObject({
      ok: true,
      reread: [],
      payload: { complete: true, collections: list },
    });
    expect(r.json).toBe(JSON.stringify({ complete: true, collections: list }));
    expect(assembleSlices(makeSlices(false), pageSha(false)).payload?.complete).toBe(false);
  });

  it('COL-12.11, COL-12.12: a slice changed in copying, cut off or missing is named for re-reading; a whole-list mismatch asks for all', () => {
    const slices = makeSlices();
    // One character changed while copying slice 1: its check value no longer matches.
    const changed = JSON.stringify(slices[1]).replace('Técnica', 'Tecnica');
    // Slice 2 cut off by the output limit.
    const cut = `${JSON.stringify(slices[2]).slice(0, 120)}…[TRUNCATED]`;
    const parsed = parseSliceLines([JSON.stringify(slices[0]), changed, cut].join('\n'));
    expect(parsed.problems).toEqual([
      'Line 3 is not a complete slice (cut off, or copied with a change).',
    ]);
    const r = assembleSlices(parsed.slices, pageSha());
    expect(r.ok).toBe(false);
    expect(r.reread).toEqual([1, 2]);
    expect(r.problems).toEqual(["Slice 1 doesn't match its check value.", 'Slice 2 is missing.']);

    // Re-read slices appended to the same file fix it.
    const fixed = parseSliceLines(
      [JSON.stringify(slices[0]), changed, cut, lines(slices.slice(1))].join('\n'),
    );
    expect(assembleSlices(fixed.slices, pageSha()).ok).toBe(true);

    // Every slice matches its check, but the whole doesn't match the page: read all again.
    const wrong = assembleSlices(slices, pageSha(false));
    expect(wrong).toMatchObject({ ok: false, reread: [0, 1, 2] });
    expect(wrong.problems[0]).toMatch(/SHA-256/);
    expect(assembleSlices([{ ...slices[0]!, of: 2 }, slices[1]!], pageSha()).reread).toEqual([
      0, 1,
    ]);
    expect(assembleSlices([], pageSha()).ok).toBe(false);
  });

  it('COL-12.12: the assemble script writes the checked payload, or exits 1 naming the slices to read again', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dl-ig-sync-'));
    try {
      const slices = makeSlices();
      const file = join(dir, 'slices.jsonl');
      const out = join(dir, 'payload.json');
      const run = () =>
        spawnSync(
          process.execPath,
          [
            'scripts/instagram-sync-assemble.ts',
            '--slices',
            file,
            '--sha',
            pageSha(),
            '--out',
            out,
          ],
          { encoding: 'utf8' },
        );
      writeFileSync(file, lines([slices[0]!, slices[2]!]));
      const bad = run();
      expect(bad.status).toBe(1);
      expect(bad.stdout).toContain('Read again from the page: window.__danceLibrarySync.slice(1)');
      expect(existsSync(out)).toBe(false);

      writeFileSync(file, lines(slices));
      const good = run();
      expect(good.stdout).toContain('OK: 11 collections from 3 slices, complete: true.');
      expect(good.status).toBe(0);
      const posted = readFileSync(out, 'utf8');
      expect(posted).toBe(JSON.stringify({ complete: true, collections: list }));
      expect(instagramSyncBody.parse(JSON.parse(posted)).collections).toHaveLength(11);
      // Counts only: no collection name is printed.
      expect(good.stdout).not.toContain('Lindy');

      const usage = spawnSync(process.execPath, ['scripts/instagram-sync-assemble.ts'], {
        encoding: 'utf8',
      });
      expect(usage.status).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
