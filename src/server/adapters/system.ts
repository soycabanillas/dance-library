// Real Mac adapters: Trash, languages, volumes, weekly tool updates.
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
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

  async freeBytes(path: string): Promise<number> {
    const s = await statfs(path);
    return Number(s.bavail) * Number(s.bsize);
  }

  async isFat32(path: string): Promise<boolean> {
    try {
      const { stdout } = await run('/sbin/mount', [], { timeoutMs: 5000 });
      return isFatVolume(stdout, realpathSync(path));
    } catch {
      return false;
    }
  }
}

/**
 * Whether a folder is on a FAT drive, from the output of `mount`: `/dev/disk4s1 on /Volumes/Name (msdos, local, …)`. macOS
 * calls FAT32 and its older kinds `msdos`, and exFAT `exfat`. Exported for tests.
 */
export function isFatVolume(mounts: string, path: string): boolean {
  // A folder typed by hand may differ in case, or in how its accents are written, from the name of the drive.
  const same = (p: string) => p.normalize('NFC').toLowerCase();
  const folder = same(path);
  let best = { dir: '', format: '' };
  for (const line of mounts.split('\n')) {
    const m = /^.+? on (\/.*) \(([^,()]+)[^()]*\)$/.exec(line);
    if (!m) continue;
    const dir = same(m[1]!);
    const holds = folder === dir || folder.startsWith(dir.endsWith('/') ? dir : `${dir}/`);
    if (holds && dir.length >= best.dir.length) best = { dir, format: m[2]! };
  }
  return best.format === 'msdos';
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
    // One formula at a time, so a problem with gallery-dl (phase 2) never blocks yt-dlp updates.
    let ok = true;
    const out: string[] = [];
    for (const formula of ['yt-dlp', 'gallery-dl']) {
      try {
        const { stdout, stderr } = await run(findTool('brew'), ['upgrade', formula], {
          timeoutMs: 10 * 60 * 1000,
        });
        out.push(`${formula}: ${(stdout + stderr).trim() || 'up to date'}`);
      } catch (e) {
        ok = false;
        out.push(`${formula}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return { ok, output: out.join('\n').slice(-2000) };
  }
}
