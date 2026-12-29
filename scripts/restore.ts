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
import { ChromiumSignInReader } from '../src/server/adapters/signin.ts';
import { ToolCollectionLister } from '../src/server/adapters/listing.ts';
import { HttpImageFetcher } from '../src/server/adapters/images.ts';
import { TailscaleCommand } from '../src/server/adapters/tailscale.ts';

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
    signIn: new ChromiumSignInReader(),
    lister: new ToolCollectionLister(),
    images: new HttpImageFetcher(),
    tailscale: new TailscaleCommand(),
  },
  logToStdout: false,
});
try {
  const r = await ctx.services.backup.restore(resolve(values.from));
  console.log(`Restored ${r.count} videos into ${config.libraryRoot} (from the ${r.method}).`);
  if (r.leftOut)
    console.log(
      `Left out, because their video.json is missing or damaged: ${r.leftOut.map((id) => `videos/${id}`).join(', ')}`,
    );
  if (r.notCopied)
    console.log(
      `The drive couldn't read these files, still in the backup: ${r.notCopied.map((f) => `videos/${f.id}/${f.file} (${f.title})`).join(', ')}`,
    );
  if (r.olderNotCopied)
    console.log(
      `The drive couldn't read an older file of these videos. They have a newer one, which replaces it on the drive at the next backup. That's why no backup drive is chosen now. If you want to try to save the older one, copy it from the drive first. Then choose your backup drive again: ${r.olderNotCopied.map((f) => `videos/${f.id}/${f.file} (${f.title})`).join(', ')}`,
    );
} finally {
  await ctx.close();
}
