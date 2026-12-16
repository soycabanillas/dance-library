// Diagnostics page data: tool versions, queue errors, last backup, recent log lines, disk; weekly tool update.
import { existsSync, readFileSync, statfsSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../context.ts';
import { errorMessage } from '../errors.ts';
import type { Diagnostics } from '../../shared/types.ts';
import { BUILD_INFO_FILE, parseBuildInfo, type VersionInfo } from '../../shared/version.ts';
import pkg from '../../../package.json' with { type: 'json' };

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Last warn/error lines of a pino JSON log. Exported for tests. */
export function tailLog(text: string, max = 50): { time: string; level: string; msg: string }[] {
  const names: Record<number, string> = { 40: 'warn', 50: 'error', 60: 'fatal' };
  const out: { time: string; level: string; msg: string }[] = [];
  for (const line of text.split('\n').reverse()) {
    if (!line.trim()) continue;
    try {
      const j = JSON.parse(line) as { level?: number; time?: string; msg?: string; err?: string };
      if ((j.level ?? 0) >= 40) {
        out.push({
          time: String(j.time ?? ''),
          level: names[j.level ?? 0] ?? String(j.level),
          msg: [j.msg, j.err].filter(Boolean).join(': '),
        });
      }
    } catch {
      // not JSON
    }
    if (out.length >= max) break;
  }
  return out;
}

export function createDiagnosticsService(ctx: AppContext) {
  let timer: NodeJS.Timeout | null = null;

  const service = {
    /**
     * The running version (MAC-3): the server's own package version, plus the commit and time of the build it serves
     * (`build-info.json` in the client folder; null without a build).
     */
    version(): VersionInfo {
      let raw: unknown = null;
      try {
        raw = JSON.parse(readFileSync(join(ctx.config.clientDir, BUILD_INFO_FILE), 'utf8'));
      } catch {
        // no build, or an unreadable file
      }
      const build = parseBuildInfo(raw);
      return { version: pkg.version, commit: build.commit, builtAt: build.builtAt };
    },

    async get(): Promise<Diagnostics> {
      const tools: Diagnostics['tools'] = [];
      try {
        const v = await ctx.adapters.media.versions();
        tools.push(
          { name: 'ffmpeg', version: v.ffmpeg, error: null },
          { name: 'ffprobe', version: v.ffprobe, error: null },
        );
      } catch (e) {
        tools.push({ name: 'ffmpeg', version: null, error: errorMessage(e) });
      }
      try {
        tools.push({
          name: 'yt-dlp',
          version: await ctx.adapters.downloader.version(),
          error: null,
        });
      } catch (e) {
        tools.push({ name: 'yt-dlp', version: null, error: errorMessage(e) });
      }
      // Instagram listings (COL-3, ADR 0008).
      try {
        tools.push({
          name: 'gallery-dl',
          version: await ctx.adapters.lister.galleryDlVersion(),
          error: null,
        });
      } catch (e) {
        tools.push({ name: 'gallery-dl', version: null, error: errorMessage(e) });
      }
      let diskFreeBytes: number | null;
      try {
        const s = statfsSync(ctx.paths.root);
        diskFreeBytes = s.bavail * s.bsize;
      } catch {
        diskFreeBytes = null;
      }
      const logText = existsSync(ctx.paths.logFile)
        ? readFileSync(ctx.paths.logFile, 'utf8').slice(-500_000)
        : '';
      const sqlite = ctx.db.get<{ v: string }>('SELECT sqlite_version() AS v')?.v ?? '';
      return {
        appVersion: pkg.version,
        node: process.versions.node,
        sqlite,
        tools,
        libraryRoot: ctx.paths.root,
        videoCount:
          ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM videos WHERE deleted_at IS NULL')
            ?.n ?? 0,
        diskFreeBytes,
        queueErrors: ctx.services.queue.errors(),
        backup: ctx.services.backup.status(),
        logFile: ctx.paths.logFile,
        recentLog: tailLog(logText),
        lastToolUpdate: ctx.services.settings.get('lastToolUpdate'),
      };
    },

    async updateTools(): Promise<{ ok: boolean; output: string }> {
      const r = await ctx.adapters.updater.update();
      ctx.services.settings.set('lastToolUpdate', {
        at: ctx.adapters.clock.now().toISOString(),
        ...r,
      });
      if (r.ok) ctx.log.info('download tools updated');
      else ctx.log.warn({ err: r.output }, 'download tool update failed');
      return r;
    },

    /** Requirements default #6: update yt-dlp weekly (production only). */
    /** Updates the download tools when the last update is over a week old. Exposed for tests. */
    async checkToolUpdate(): Promise<boolean> {
      const last = ctx.services.settings.get('lastToolUpdate');
      if (last && ctx.adapters.clock.now().getTime() - new Date(last.at).getTime() <= WEEK_MS)
        return false;
      await service.updateTools();
      return true;
    },

    startWeeklyToolUpdate(): void {
      const check = () => {
        service
          .checkToolUpdate()
          .catch((e: unknown) => ctx.log.error({ err: errorMessage(e) }, 'tool update failed'));
      };
      timer = setInterval(check, 6 * 60 * 60 * 1000);
      setTimeout(check, 60_000).unref();
    },

    stopWeeklyToolUpdate(): void {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
  return service;
}

export type DiagnosticsService = ReturnType<typeof createDiagnosticsService>;
