// Filter semantics (BRW-2, ORG-3, ADD-8) turned into SQL. Pure: returns SQL text + params.
import type { SortKey, VideoQuery } from '../../shared/types.ts';
import { escapeLike, searchTerms } from './text.ts';

export interface ValueInfo {
  id: number;
  groupId: number;
  parentId: number | null;
}

/** A value plus all its descendants (filtering by "Swing" also matches "Lindy Hop"; ORG-2). */
export function withDescendants(valueId: number, values: ValueInfo[]): number[] {
  const children = new Map<number, number[]>();
  for (const v of values) {
    if (v.parentId !== null) {
      const list = children.get(v.parentId) ?? [];
      list.push(v.id);
      children.set(v.parentId, list);
    }
  }
  const out: number[] = [];
  const stack = [valueId];
  const seen = new Set<number>();
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    stack.push(...(children.get(id) ?? []));
  }
  return out;
}

export interface WhereClause {
  sql: string;
  params: (string | number)[];
}

/**
 * WHERE clause for the library list:
 * - different groups → AND; within one group → OR (a group's Uncategorized is one of its options);
 * - selected tags behave like one more group (any selected tag matches);
 * - every search word must appear somewhere in the video's search text;
 * - trashed videos never match.
 */
export function buildWhere(query: VideoQuery, values: ValueInfo[]): WhereClause {
  const clauses: string[] = ['v.deleted_at IS NULL'];
  const params: (string | number)[] = [];

  if (query.view === 'new') {
    clauses.push('NOT EXISTS (SELECT 1 FROM video_categories vc WHERE vc.video_id = v.id)');
  }
  if (query.kind) {
    clauses.push('v.kind = ?');
    params.push(query.kind);
  }

  const byId = new Map(values.map((v) => [v.id, v]));
  const groups = new Map<number, { values: number[]; uncategorized: boolean }>();
  for (const id of query.values ?? []) {
    const info = byId.get(id);
    if (!info) continue;
    const g = groups.get(info.groupId) ?? { values: [], uncategorized: false };
    g.values.push(...withDescendants(id, values));
    groups.set(info.groupId, g);
  }
  for (const gid of query.uncategorized ?? []) {
    const g = groups.get(gid) ?? { values: [], uncategorized: false };
    g.uncategorized = true;
    groups.set(gid, g);
  }
  for (const [gid, g] of groups) {
    const ors: string[] = [];
    if (g.values.length) {
      const unique = [...new Set(g.values)];
      ors.push(
        `EXISTS (SELECT 1 FROM video_categories vc WHERE vc.video_id = v.id AND vc.value_id IN (${unique.map(() => '?').join(',')}))`,
      );
      params.push(...unique);
    }
    if (g.uncategorized) {
      ors.push(
        'NOT EXISTS (SELECT 1 FROM video_categories vc JOIN category_values cv ON cv.id = vc.value_id WHERE vc.video_id = v.id AND cv.group_id = ?)',
      );
      params.push(gid);
    }
    clauses.push(`(${ors.join(' OR ')})`);
  }

  const tags = [...new Set((query.tags ?? []).map((t) => t.trim()).filter(Boolean))];
  if (tags.length) {
    clauses.push(
      `EXISTS (SELECT 1 FROM video_tags vt JOIN tags t ON t.id = vt.tag_id WHERE vt.video_id = v.id AND t.name IN (${tags.map(() => '?').join(',')}))`,
    );
    params.push(...tags);
  }

  for (const term of searchTerms(query.q)) {
    clauses.push(`v.search_text LIKE ? ESCAPE '\\'`);
    params.push(`%${escapeLike(term)}%`);
  }

  return { sql: clauses.join(' AND '), params };
}

/** ORDER BY for a sort key (BRW-4). Missing dates/lengths sort last in both directions. */
export function buildOrder(sort: SortKey = 'added', dir?: 'asc' | 'desc'): string {
  const d = (dir ?? (sort === 'title' ? 'asc' : 'desc')) === 'asc' ? 'ASC' : 'DESC';
  switch (sort) {
    case 'title':
      return `v.title COLLATE NOCASE ${d}, v.created_at DESC`;
    case 'recorded':
      return `(v.recorded_at IS NULL) ASC, v.recorded_at ${d}, v.created_at DESC`;
    case 'length':
      return `(v.duration_ms IS NULL) ASC, v.duration_ms ${d}, v.created_at DESC`;
    case 'added':
      return `v.created_at ${d}, v.rowid ${d}`;
  }
}
