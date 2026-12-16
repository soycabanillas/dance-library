// Restore a library from a backup folder before starting the app (BAK-4), e.g. on a new Mac:
//   node scripts/restore.ts --from "/Volumes/Backup/Dance Library Backup" --to "$HOME/Movies/Dance Library"
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { createContext } from '../src/server/context.ts';
import { loadConfig } from '../src/server/config.ts';
import { FfmpegMediaTool } from '../src/server/adapters/ffmpeg.ts';
import { YtDlpDownloader } from '../src/server/adapters/ytdlp.ts';
import { BrewToolUpdater, MacSystemInfo, MacTrash } from '../src/server/adapters/system.ts';
import { systemClock } from '../src/server/adapters/types.ts';

const { values } = parseArgs({ options: { from: { type: 'string' }, to: { type: 'string' } } });
if (!values.from || !values.to) {
  console.error('Usage: node scripts/restore.ts --from <backup folder> --to <library folder>');
  process.exit(2);
}
const config = { ...loadConfig({ ...process.env, DL_LIBRARY_ROOT: resolve(values.to) }) };
const ctx = createContext({
  config,
  adapters: {
    downloader: new YtDlpDownloader(),
    media: new FfmpegMediaTool(),
    trash: new MacTrash(),
    system: new MacSystemInfo(),
    updater: new BrewToolUpdater(),
    clock: systemClock,
  },
  logToStdout: false,
});
try {
  const r = await ctx.services.backup.restore(resolve(values.from));
  console.log(`Restored ${r.count} videos into ${config.libraryRoot} (from the ${r.method}).`);
} finally {
  await ctx.close();
}
