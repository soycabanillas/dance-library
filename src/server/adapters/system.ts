// Real Mac adapters: Trash, languages, volumes, weekly tool updates.
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { SystemInfo, SystemTrash, ToolUpdater } from './types.ts';
import type { Volume } from '../../shared/types.ts';
import { findTool, run } from './process.ts';

/** Moves files to the Mac Trash with /usr/bin/trash (macOS 15+). Refuses to run under tests. */
export class MacTrash implements SystemTrash {
  async trash(paths: string[]): Promise<void> {
    if (process.env.DL_TEST === '1') {
      throw new Error('MacTrash is disabled while DL_TEST=1; use FakeTrash in tests');
    }
    if (paths.length === 0) return;
    await run('/usr/bin/trash', paths);
  }
}

/** Parses `defaults read -g AppleLanguages` output: ( "en-US", "es-ES" ). Exported for tests. */
export function parseAppleLanguages(out: string): string[] {
  return [...out.matchAll(/^\s*"?([A-Za-z]{2,3}(?:[-_][A-Za-z0-9]+)*)"?,?\s*$/gm)].map(
    (m) => m[1]!,
  );
}

export class MacSystemInfo implements SystemInfo {
  async languages(): Promise<string[]> {
    try {
      const { stdout } = await run('/usr/bin/defaults', ['read', '-g', 'AppleLanguages']);
      const langs = parseAppleLanguages(stdout);
      if (langs.length) return langs;
    } catch {
      // fall through
    }
    return [Intl.DateTimeFormat().resolvedOptions().locale];
  }

  volumes(): Promise<Volume[]> {
    return Promise.resolve(listVolumes('/Volumes'));
  }
}

/** External volumes in a folder like /Volumes, skipping the startup disk (a link to /). */
export function listVolumes(dir: string): Volume[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: Volume[] = [];
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    try {
      if (realpathSync(p) === '/') continue;
      if (!statSync(p).isDirectory()) continue;
      out.push({ name, path: p });
    } catch {
      // unreadable volume
    }
  }
  return out;
}

/** Keeps yt-dlp current (requirements default #6): `brew upgrade yt-dlp`. */
export class BrewToolUpdater implements ToolUpdater {
  async update(): Promise<{ ok: boolean; output: string }> {
    if (process.env.DL_TEST === '1') throw new Error('Tool updates are disabled in tests');
    try {
      const { stdout, stderr } = await run(findTool('brew'), ['upgrade', 'yt-dlp'], {
        timeoutMs: 10 * 60 * 1000,
      });
      return { ok: true, output: (stdout + stderr).trim().slice(-2000) };
    } catch (e) {
      return { ok: false, output: e instanceof Error ? e.message : String(e) };
    }
  }
}
