// Entry point: `npm start` (production) and `npm run dev` (development library).
import { loadConfig } from './config.ts';
import { createContext } from './context.ts';
import { buildApp } from './app.ts';
import { FfmpegMediaTool } from './adapters/ffmpeg.ts';
import { YtDlpDownloader } from './adapters/ytdlp.ts';
import { BrewToolUpdater, MacSystemInfo, MacTrash } from './adapters/system.ts';
import { systemClock } from './adapters/types.ts';
import { ChromiumSignInReader } from './adapters/signin.ts';
import { ToolCollectionLister } from './adapters/listing.ts';
import { HttpImageFetcher } from './adapters/images.ts';
import { TailscaleCommand } from './adapters/tailscale.ts';

const config = loadConfig();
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
  logToStdout: true,
});
const app = await buildApp(ctx);
ctx.startBackground();
await app.listen({ host: config.host, port: config.port });
ctx.log.info(
  { libraryRoot: config.libraryRoot, env: config.env },
  `Dance Library at http://localhost:${config.port}`,
);

const shutdown = (signal: string) => {
  ctx.log.info({ signal }, 'shutting down');
  void app
    .close()
    .then(() => ctx.close())
    .finally(() => process.exit(0));
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
