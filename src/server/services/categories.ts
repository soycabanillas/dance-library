// Category groups and values (ORG-1…ORG-4) and tags (ORG-5).
import type { AppContext } from '../context.ts';
import { inList } from '../db/database.ts';
import { withDescendants } from '../domain/filters.ts';
import { badRequest, notFound } from '../errors.ts';
import type { CategoryGroup, CategoryValue, Tag } from '../../shared/types.ts';

interface ValueRow {
  id: number;
  group_id: number;
  parent_id: number | null;
  name: string;
  position: number;
}

export const PATH_SEPARATOR = ' › ';

export function createCategoriesService(ctx: AppContext) {
  const db = () => ctx.db;

  function values(): ValueRow[] {
    return db().all<ValueRow>('SELECT * FROM category_values ORDER BY group_id, position, id');
  }

  function infos(rows: ValueRow[]) {
    return rows.map((v) => ({ id: v.id, groupId: v.group_id, parentId: v.parent_id }));
  }

  /** Videos (not purged) that have any of these values. */
  function videosWithValues(ids: number[]): string[] {
    if (!ids.length) return [];
    return db()
      .all<{ video_id: string }>(
        `SELECT DISTINCT video_id FROM video_categories WHERE value_id IN ${inList(ids.length)}`,
        ...ids,
      )
      .map((r) => r.video_id);
  }

  function refreshVideos(videoIds: string[]): void {
    ctx.services.videos.refreshSearch(videoIds);
    ctx.services.videos.touch(videoIds);
  }

  function requireValue(id: number): ValueRow {
    const v = db().get<ValueRow>('SELECT * FROM category_values WHERE id = ?', id);
    if (!v) throw notFound('Category value');
    return v;
  }

  function requireGroup(id: number) {
    const g = db().get<{ id: number; name: string }>(
      'SELECT id, name FROM category_groups WHERE id = ?',
      id,
    );
    if (!g) throw notFound('Category group');
    return g;
  }

  function nextPosition(
    table: 'category_groups' | 'category_values',
    where = '1',
    ...params: (string | number | null)[]
  ) {
    return (
      (db().get<{ p: number | null }>(
        `SELECT MAX(position) AS p FROM ${table} WHERE ${where}`,
        ...params,
      )?.p ?? 0) + 1
    );
  }

  const service = {
    /** valueId → "Parent › Child" */
    valuePaths(): Map<number, string> {
      const rows = values();
      const byId = new Map(rows.map((r) => [r.id, r]));
      const out = new Map<number, string>();
      for (const r of rows) {
        const names: string[] = [];
        let cur: ValueRow | undefined = r;
        const seen = new Set<number>();
        while (cur && !seen.has(cur.id)) {
          seen.add(cur.id);
          names.unshift(cur.name);
          cur = cur.parent_id !== null ? byId.get(cur.parent_id) : undefined;
        }
        out.set(r.id, names.join(PATH_SEPARATOR));
      }
      return out;
    },

    groups(): CategoryGroup[] {
      const groups = db().all<{ id: number; key: string | null; name: string; position: number }>(
        'SELECT id, key, name, position FROM category_groups ORDER BY position, id',
      );
      const rows = values();
      const paths = service.valuePaths();
      const counts = new Map(
        db()
          .all<{ value_id: number; n: number }>(
            `SELECT vc.value_id, COUNT(*) AS n FROM video_categories vc JOIN videos v ON v.id = vc.video_id
             WHERE v.deleted_at IS NULL GROUP BY vc.value_id`,
          )
          .map((r) => [r.value_id, r.n]),
      );
      const total =
        db().get<{ n: number }>('SELECT COUNT(*) AS n FROM videos WHERE deleted_at IS NULL')?.n ??
        0;
      const withValue = new Map(
        db()
          .all<{ group_id: number; n: number }>(
            `SELECT cv.group_id, COUNT(DISTINCT vc.video_id) AS n FROM video_categories vc
             JOIN category_values cv ON cv.id = vc.value_id JOIN videos v ON v.id = vc.video_id
             WHERE v.deleted_at IS NULL GROUP BY cv.group_id`,
          )
          .map((r) => [r.group_id, r.n]),
      );
      // Tree order: parents followed by their children.
      const ordered = (groupId: number): ValueRow[] => {
        const inGroup = rows.filter((r) => r.group_id === groupId);
        const out: ValueRow[] = [];
        const visit = (parent: number | null) => {
          for (const r of inGroup.filter((x) => x.parent_id === parent)) {
            out.push(r);
            visit(r.id);
          }
        };
        visit(null);
        return out;
      };
      return groups.map((g) => ({
        ...g,
        values: ordered(g.id).map((v): CategoryValue => ({
          id: v.id,
          groupId: v.group_id,
          parentId: v.parent_id,
          name: v.name,
          position: v.position,
          path: paths.get(v.id) ?? v.name,
          count: counts.get(v.id) ?? 0,
        })),
        uncategorizedCount: total - (withValue.get(g.id) ?? 0),
      }));
    },

    createGroup(name: string): number {
      if (!name.trim()) throw badRequest('Name required');
      return db().run(
        'INSERT INTO category_groups (name, position) VALUES (?, ?)',
        name.trim(),
        nextPosition('category_groups'),
      ).lastInsertRowid;
    },

    renameGroup(id: number, name: string): void {
      requireGroup(id);
      if (!name.trim()) throw badRequest('Name required');
      db().run('UPDATE category_groups SET name = ? WHERE id = ?', name.trim(), id);
      const ids = values()
        .filter((v) => v.group_id === id)
        .map((v) => v.id);
      refreshVideos(videosWithValues(ids));
    },

    reorderGroups(ids: number[]): void {
      db().tx(() =>
        ids.forEach((id, i) =>
          db().run('UPDATE category_groups SET position = ? WHERE id = ?', i + 1, id),
        ),
      );
    },

    deleteGroup(id: number): void {
      requireGroup(id);
      const ids = values()
        .filter((v) => v.group_id === id)
        .map((v) => v.id);
      const affected = videosWithValues(ids);
      db().run('DELETE FROM category_groups WHERE id = ?', id);
      refreshVideos(affected);
    },

    createValue(groupId: number, name: string, parentId: number | null = null): number {
      requireGroup(groupId);
      if (!name.trim()) throw badRequest('Name required');
      if (parentId !== null && requireValue(parentId).group_id !== groupId) {
        throw badRequest('Parent must be in the same group');
      }
      return db().run(
        'INSERT INTO category_values (group_id, parent_id, name, position) VALUES (?, ?, ?, ?)',
        groupId,
        parentId,
        name.trim(),
        nextPosition('category_values', 'group_id = ? AND parent_id IS ?', groupId, parentId),
      ).lastInsertRowid;
    },

    /** Rename and/or move under another parent (null = top level). A rename updates every video (ORG-4). */
    updateValue(id: number, patch: { name?: string; parentId?: number | null }): void {
      const v = requireValue(id);
      if (patch.name !== undefined) {
        if (!patch.name.trim()) throw badRequest('Name required');
        db().run('UPDATE category_values SET name = ? WHERE id = ?', patch.name.trim(), id);
      }
      if (patch.parentId !== undefined && patch.parentId !== v.parent_id) {
        if (patch.parentId !== null) {
          const parent = requireValue(patch.parentId);
          if (parent.group_id !== v.group_id) throw badRequest('Parent must be in the same group');
          if (withDescendants(id, infos(values())).includes(patch.parentId)) {
            throw badRequest('A value cannot be moved inside itself');
          }
        }
        db().run(
          'UPDATE category_values SET parent_id = ?, position = ? WHERE id = ?',
          patch.parentId,
          nextPosition(
            'category_values',
            'group_id = ? AND parent_id IS ?',
            v.group_id,
            patch.parentId,
          ),
          id,
        );
      }
      refreshVideos(videosWithValues(withDescendants(id, infos(values()))));
    },

    reorderValues(ids: number[]): void {
      db().tx(() =>
        ids.forEach((id, i) =>
          db().run('UPDATE category_values SET position = ? WHERE id = ?', i + 1, id),
        ),
      );
    },

    /** Merge value `fromId` into `intoId` (ORG-4): videos get `into`, children move under it, `from` is deleted. */
    mergeValue(fromId: number, intoId: number): void {
      if (fromId === intoId) throw badRequest('Cannot merge a value into itself');
      const from = requireValue(fromId);
      const into = requireValue(intoId);
      if (from.group_id !== into.group_id) throw badRequest('Values must be in the same group');
      if (withDescendants(fromId, infos(values())).includes(intoId)) {
        throw badRequest('Cannot merge a value into one of its children');
      }
      const affected = videosWithValues([fromId]);
      db().tx(() => {
        db().run(
          'INSERT OR IGNORE INTO video_categories (video_id, value_id) SELECT video_id, ? FROM video_categories WHERE value_id = ?',
          intoId,
          fromId,
        );
        db().run('UPDATE category_values SET parent_id = ? WHERE parent_id = ?', intoId, fromId);
        db().run('DELETE FROM category_values WHERE id = ?', fromId);
      });
      refreshVideos(affected);
    },

    deleteValue(id: number): void {
      requireValue(id);
      const affected = videosWithValues(withDescendants(id, infos(values())));
      db().run('DELETE FROM category_values WHERE id = ?', id);
      refreshVideos(affected);
    },

    // ---- Tags (ORG-5) ----

    /** Returns tag IDs for these names, creating missing tags (unique ignoring case). */
    ensureTags(names: string[]): number[] {
      const ids: number[] = [];
      for (const raw of names) {
        const name = raw.trim().replace(/\s+/g, ' ');
        if (!name) continue;
        db().run('INSERT OR IGNORE INTO tags (name) VALUES (?)', name);
        const row = db().get<{ id: number }>('SELECT id FROM tags WHERE name = ?', name);
        if (row && !ids.includes(row.id)) ids.push(row.id);
      }
      return ids;
    },

    tags(): Tag[] {
      return db().all<Tag>(
        `SELECT t.id, t.name, COUNT(v.id) AS count FROM tags t
         LEFT JOIN video_tags vt ON vt.tag_id = t.id
         LEFT JOIN videos v ON v.id = vt.video_id AND v.deleted_at IS NULL
         GROUP BY t.id ORDER BY t.name COLLATE NOCASE`,
      );
    },

    /** Suggestions while typing: prefix matches first, then substring; most used first. */
    suggestTags(q: string, limit = 10): Tag[] {
      const term = q.trim().toLowerCase();
      const all = service.tags();
      if (!term) return [...all].sort((a, b) => b.count - a.count).slice(0, limit);
      const prefix = all.filter((t) => t.name.toLowerCase().startsWith(term));
      const sub = all.filter(
        (t) => !t.name.toLowerCase().startsWith(term) && t.name.toLowerCase().includes(term),
      );
      const byCount = (a: Tag, b: Tag) => b.count - a.count || a.name.localeCompare(b.name);
      return [...prefix.sort(byCount), ...sub.sort(byCount)].slice(0, limit);
    },

    /** Rename; renaming to an existing tag's name merges into it (ORG-5). */
    renameTag(id: number, name: string): void {
      const tag = db().get<{ id: number; name: string }>(
        'SELECT id, name FROM tags WHERE id = ?',
        id,
      );
      if (!tag) throw notFound('Tag');
      const clean = name.trim().replace(/\s+/g, ' ');
      if (!clean) throw badRequest('Name required');
      const existing = db().get<{ id: number }>(
        'SELECT id FROM tags WHERE name = ? AND id <> ?',
        clean,
        id,
      );
      if (existing) {
        service.mergeTags([id], clean);
        return;
      }
      const affected = db()
        .all<{ video_id: string }>('SELECT video_id FROM video_tags WHERE tag_id = ?', id)
        .map((r) => r.video_id);
      db().run('UPDATE tags SET name = ? WHERE id = ?', clean, id);
      refreshVideos(affected);
    },

    /** Merges tags into the tag named `intoName` (created if needed). */
    mergeTags(ids: number[], intoName: string): void {
      const [intoId] = service.ensureTags([intoName]);
      if (intoId === undefined) throw badRequest('Name required');
      const from = ids.filter((id) => id !== intoId);
      if (!from.length) return;
      const affected = db()
        .all<{ video_id: string }>(
          `SELECT DISTINCT video_id FROM video_tags WHERE tag_id IN ${inList(from.length)}`,
          ...from,
        )
        .map((r) => r.video_id);
      db().tx(() => {
        db().run(
          `INSERT OR IGNORE INTO video_tags (video_id, tag_id) SELECT video_id, ? FROM video_tags WHERE tag_id IN ${inList(from.length)}`,
          intoId,
          ...from,
        );
        db().run(`DELETE FROM tags WHERE id IN ${inList(from.length)}`, ...from);
      });
      refreshVideos(affected);
    },

    deleteTag(id: number): void {
      const affected = db()
        .all<{ video_id: string }>('SELECT video_id FROM video_tags WHERE tag_id = ?', id)
        .map((r) => r.video_id);
      db().run('DELETE FROM tags WHERE id = ?', id);
      refreshVideos(affected);
    },
  };
  return service;
}

export type CategoriesService = ReturnType<typeof createCategoriesService>;
