// Text normalization for search (BRW-3): lower case, accents removed, whitespace collapsed.

export function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Search terms from a query: normalized words, deduplicated. */
export function searchTerms(q: string | undefined): string[] {
  if (!q) return [];
  return [...new Set(normalizeText(q).split(' ').filter(Boolean))];
}

/** Escapes LIKE wildcards; use with `ESCAPE '\\'`. */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Builds the stored search text of a video from all searchable fields. */
export function buildSearchText(fields: (string | null | undefined)[]): string {
  return normalizeText(fields.filter((f): f is string => !!f).join(' \u0001 '));
}

/** Safe file-name stem from a title. */
export function fileStem(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}
