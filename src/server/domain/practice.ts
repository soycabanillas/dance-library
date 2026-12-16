// Practice list ordering (PRC-1, CLP-3). Pure functions over ordered ID lists.

export function addToEnd(list: readonly string[], ids: readonly string[]): string[] {
  const out = [...list];
  for (const id of ids) if (!out.includes(id)) out.push(id);
  return out;
}

export function moveToTop(list: readonly string[], id: string): string[] {
  if (!list.includes(id)) return [...list];
  return [id, ...list.filter((x) => x !== id)];
}

export function moveTo(list: readonly string[], id: string, index: number): string[] {
  if (!list.includes(id)) return [...list];
  const rest = list.filter((x) => x !== id);
  const i = Math.max(0, Math.min(index, rest.length));
  return [...rest.slice(0, i), id, ...rest.slice(i)];
}

export function remove(list: readonly string[], ids: readonly string[]): string[] {
  const drop = new Set(ids);
  return list.filter((x) => !drop.has(x));
}

/** Replaces one entry by several, in order, at the same position (clips take the original's place). */
export function replaceWith(
  list: readonly string[],
  id: string,
  replacements: readonly string[],
): string[] {
  const i = list.indexOf(id);
  if (i < 0) return [...list];
  const keep = (x: string) => !replacements.includes(x);
  return [...list.slice(0, i).filter(keep), ...replacements, ...list.slice(i + 1).filter(keep)];
}

/** Applies a full new order sent by the client: keeps only known IDs, appends any it left out. */
export function reorder(current: readonly string[], requested: readonly string[]): string[] {
  const known = new Set(current);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of requested) {
    if (known.has(id) && !seen.has(id)) {
      out.push(id);
      seen.add(id);
    }
  }
  for (const id of current) if (!seen.has(id)) out.push(id);
  return out;
}

export function neighbours(
  list: readonly string[],
  id: string,
): { prev: string | null; next: string | null; index: number } {
  const i = list.indexOf(id);
  return {
    index: i,
    prev: i > 0 ? list[i - 1]! : null,
    next: i >= 0 && i < list.length - 1 ? list[i + 1]! : null,
  };
}
