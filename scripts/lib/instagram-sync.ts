// Puts the slices of an Instagram saved-collections sync back together and checks them (COL-12).
// The skill's collector (.claude/skills/dl-sync-instagram-collections/collect-saved.js) keeps the list on the page and
// hands it out in slices of at most ~800 characters, because Claude in Chrome's javascript_tool cuts its output at
// about 1,000. Each slice carries an FNV-1a check value; the status carries the SHA-256 of the whole payload.
// Pure (no I/O); used by scripts/instagram-sync-assemble.ts and unit-tested in tests/unit/instagram-sync.test.ts.
import { createHash } from 'node:crypto';

export interface SyncCollection {
  url: string;
  name: string;
}

export interface SyncSlice {
  slice: number;
  of: number;
  complete: boolean;
  check: string;
  collections: SyncCollection[];
}

export interface SyncPayload {
  complete: boolean;
  collections: SyncCollection[];
}

export interface AssembleResult {
  ok: boolean;
  /** Slices to read again from the page (nothing is scrolled again). */
  reread: number[];
  problems: string[];
  payload?: SyncPayload;
  /** The exact JSON whose SHA-256 matched: this is what gets posted. */
  json?: string;
}

/** FNV-1a, 32 bits, over UTF-16 code units, as 8 hex digits (the same function is in collect-saved.js). */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** SHA-256 of the UTF-8 text, in groups of 8 hex digits, as the collector shows it. */
export function sha256Groups(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').match(/.{8}/g)!.join(' ');
}

const hexOnly = (s: string) => s.toLowerCase().replace(/[^0-9a-f]/g, '');

function isCollection(x: unknown): x is SyncCollection {
  if (typeof x !== 'object' || x === null) return false;
  const c = x as Record<string, unknown>;
  return typeof c.url === 'string' && typeof c.name === 'string';
}

function isSlice(x: unknown): x is SyncSlice {
  if (typeof x !== 'object' || x === null) return false;
  const s = x as Record<string, unknown>;
  return (
    Number.isInteger(s.slice) &&
    Number.isInteger(s.of) &&
    typeof s.complete === 'boolean' &&
    typeof s.check === 'string' &&
    /^[0-9a-f]{8}$/.test(s.check) &&
    Array.isArray(s.collections) &&
    s.collections.every(isCollection)
  );
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Reads one slice per line, as copied from the tool's output. Text around the JSON object on a line (for example a
 * prompt or a label) is ignored; blank lines are skipped.
 */
export function parseSliceLines(text: string): { slices: SyncSlice[]; problems: string[] } {
  const slices: SyncSlice[] = [];
  const problems: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const start = line.indexOf('{');
    const end = line.lastIndexOf('}');
    const value = start >= 0 && end > start ? parseJson(line.slice(start, end + 1)) : null;
    if (isSlice(value)) slices.push(value);
    else problems.push(`Line ${i + 1} is not a complete slice (cut off, or copied with a change).`);
  });
  return { slices, problems };
}

/**
 * Checks every slice against its check value, that slices 0…of-1 are all there, and the SHA-256 of the whole
 * payload against the page's. Says which slices to read again when something doesn't match.
 */
export function assembleSlices(
  slices: readonly SyncSlice[],
  expectedSha256: string,
): AssembleResult {
  const problems: string[] = [];
  if (!slices.length) return { ok: false, reread: [0], problems: ['No slices were given.'] };
  const of = slices[0]!.of;
  const all = Array.from({ length: Math.max(of, 0) }, (_, i) => i);
  if (of < 1 || slices.some((s) => s.of !== of)) {
    return {
      ok: false,
      reread: all.length ? all : [0],
      problems: ['The slices disagree on how many there are. Read all of them again.'],
    };
  }
  const good = new Map<number, SyncSlice>();
  const bad = new Set<number>();
  for (const s of slices) {
    if (s.slice < 0 || s.slice >= of) {
      problems.push(`Slice ${s.slice} is out of range (0 to ${of - 1}).`);
      continue;
    }
    if (fnv1a(JSON.stringify(s.collections)) === s.check) good.set(s.slice, s);
    else bad.add(s.slice);
  }
  const reread: number[] = [];
  for (const i of all) {
    if (good.has(i)) continue;
    reread.push(i);
    problems.push(
      bad.has(i) ? `Slice ${i} doesn't match its check value.` : `Slice ${i} is missing.`,
    );
  }
  if (reread.length) return { ok: false, reread, problems };

  const ordered = all.map((i) => good.get(i)!);
  if (ordered.some((s) => s.complete !== ordered[0]!.complete)) {
    return { ok: false, reread: all, problems: ['The slices disagree on "complete".'] };
  }
  const payload: SyncPayload = {
    complete: ordered[0]!.complete,
    collections: ordered.flatMap((s) => s.collections),
  };
  const json = JSON.stringify(payload);
  if (hexOnly(sha256Groups(json)) !== hexOnly(expectedSha256)) {
    return {
      ok: false,
      reread: all,
      problems: ["The SHA-256 of the whole list doesn't match the page's. Read all slices again."],
    };
  }
  return { ok: true, reread: [], problems, payload, json };
}
