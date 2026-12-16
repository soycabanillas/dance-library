import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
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
  it('COL-12: adds collections that are new, by Instagram ID, with their Instagram names', () => {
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

  it('COL-12: a collection renamed on Instagram keeps its row and gets the new name and link', () => {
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

  it('COL-12: a name you gave it in the app wins, unless it equals the new Instagram name', () => {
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

  it('COL-12: collections missing from a complete list are marked gone, never deleted; a partial list marks nothing', () => {
    const rows = [stored(1, A, 'Lindy moves'), stored(2, B, 'Shim sham', { customName: 'Shims' })];
    const complete = planInstagramSync(rows, [incoming(A, 'Lindy moves')], true);
    expect(complete.gone).toEqual([2]);
    expect(complete.result.gone).toEqual(['Shims']);
    expect(complete).not.toHaveProperty('delete');

    const partial = planInstagramSync(rows, [incoming(A, 'Lindy moves')], false);
    expect(partial.gone).toEqual([]);
    expect(partial.result.gone).toEqual([]);
  });

  it('COL-12: an already-gone collection is not reported again; one that is back loses the mark', () => {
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

  it('COL-12: collections you removed from the app are updated but not reported, and not added again', () => {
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

  it('COL-12: refuses a complete list with no collections, and an ID listed twice', () => {
    expect(() => planInstagramSync([stored(1, A, 'Lindy moves')], [], true)).toThrow(SyncPlanError);
    expect(planInstagramSync([stored(1, A, 'Lindy moves')], [], false).gone).toEqual([]);
    expect(() =>
      planInstagramSync([], [incoming(A, 'Lindy moves'), incoming(A, 'Again')], false),
    ).toThrow(/listed twice/);
  });
});

describe('the sync skill (COL-12)', () => {
  const dir = '.claude/skills/sync-instagram-collections';

  it('COL-12: the skill posts a payload the app accepts, to the endpoint the app serves, with the collector it ships', () => {
    const skill = readFileSync(`${dir}/SKILL.md`, 'utf8');
    expect(skill).toMatch(/^---\nname: sync-instagram-collections\ndescription: .+\n---\n/);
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
