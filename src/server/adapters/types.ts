// Interfaces for everything outside the process (ADR 0004). Real implementations live next to this file;
// fakes in ./fakes. Services only see these interfaces.
import type { EncodePlan, MediaInfo } from '../domain/shrink.ts';
import type { Volume } from '../../shared/types.ts';

export interface ProbeChapter {
  startMs: number;
  title: string;
}

export interface ProbeVideo {
  kind: 'video';
  id: string;
  extractorKey: string;
  url: string;
  title: string;
  channel: string | null;
  /** Stable account ID: YouTube channel ID (`UC…`); Instagram username. Null when unknown. */
  channelId: string | null;
  durationMs: number | null;
  /** YYYY-MM-DD */
  uploadDate: string | null;
  description: string | null;
  chapters: ProbeChapter[];
  thumbnailUrl: string | null;
}

export interface ProbePlaylist {
  kind: 'playlist';
  id: string;
  title: string;
  entries: { url: string; id: string | null; title: string | null; extractorKey: string | null }[];
}

export type ProbeResult = ProbeVideo | ProbePlaylist;

export type Progress = (fraction: number) => void;

/** Where a tool reads the sign-in from (ADR 0006). */
export type CookieSource =
  /** A temp Netscape cookie file written by the app (Chromium browsers). */
  | { kind: 'file'; path: string }
  /** The tool reads the browser itself (`--cookies-from-browser`), e.g. `safari`, `firefox`. */
  | { kind: 'browser'; spec: string };

/** Options for one tool run. */
export interface ToolOptions {
  cookies?: CookieSource | null;
  /** yt-dlp `--sleep-requests` (seconds between requests while extracting; COL-10). */
  sleepRequests?: number;
}

/**
 * yt-dlp. Phase 2 adds the sign-in (`opts.cookies`) and Instagram slides: a link with `?img_index=N` is one
 * entry of a multi-video post (yt-dlp `--playlist-items N`) and resolves to that video.
 */
export interface Downloader {
  /** Metadata only, no download (LNK-1, ADD-3). Playlists come back flat. */
  probe(url: string, signal?: AbortSignal, opts?: ToolOptions): Promise<ProbeResult>;
  /** Downloads the best format up to 1080p into destDir; resolves with the file path. */
  download(
    url: string,
    destDir: string,
    onProgress: Progress,
    signal?: AbortSignal,
    opts?: ToolOptions,
  ): Promise<string>;
  /** Saves the source thumbnail (any image format) to destFile. */
  fetchThumbnail(
    url: string,
    thumbnailUrl: string | null,
    destFile: string,
    signal?: AbortSignal,
  ): Promise<void>;
  version(): Promise<string>;
}

/** ffmpeg / ffprobe. */
export interface MediaTool {
  probe(file: string): Promise<MediaInfo>;
  transcode(
    input: string,
    output: string,
    plan: EncodePlan,
    durationMs: number,
    onProgress: Progress,
    signal?: AbortSignal,
  ): Promise<void>;
  /** One frame as JPEG with the long side at most maxSide. Works on images too (timeMs 0). */
  extractFrame(input: string, timeMs: number, output: string, maxSide: number): Promise<void>;
  /** Silent, small looping preview (THM-2, THM-3). */
  makePreview(input: string, output: string, startMs: number, durationMs: number): Promise<void>;
  /** Frame-exact cut (re-encode). */
  cut(
    input: string,
    output: string,
    startMs: number,
    endMs: number,
    onProgress: Progress,
    signal?: AbortSignal,
  ): Promise<void>;
  versions(): Promise<{ ffmpeg: string; ffprobe: string }>;
}

/** The Mac Trash (ADD-6). */
export interface SystemTrash {
  trash(paths: string[]): Promise<void>;
}

export interface SystemInfo {
  /** Preferred languages of the Mac, most preferred first (LNG-1). */
  languages(): Promise<string[]>;
  /** External volumes (BAK-1). */
  volumes(): Promise<Volume[]>;
  /** Free bytes on the disk that holds `path` (PHN-2). */
  freeBytes(path: string): Promise<number>;
  /** Whether `path` is on a drive formatted as FAT32 (BAK-2.4); false when the format can't be told. */
  isFat32(path: string): Promise<boolean>;
}

export interface ToolUpdater {
  update(): Promise<{ ok: boolean; output: string }>;
}

// ── Phase 2 ───────────────────────────────────────────────────────────────────────────────────

/** Chromium browsers whose sign-in the app reads itself (ADR 0006). */
export type ChromiumBrowser = 'chrome' | 'brave' | 'edge' | 'chromium' | 'vivaldi';

export interface BrowserCookie {
  /** As stored by the browser: `.youtube.com`, `www.instagram.com`, … */
  domain: string;
  name: string;
  value: string;
  path: string;
  secure: boolean;
  /** Unix seconds; 0 = session cookie. */
  expires: number;
}

export type SignInErrorKind = 'not-allowed' | 'timeout' | 'no-profile' | 'unsupported';

/** Reading the sign-in failed. The message never contains cookie values. */
export class SignInError extends Error {
  readonly kind: SignInErrorKind;
  constructor(kind: SignInErrorKind, message: string) {
    super(message);
    this.name = 'SignInError';
    this.kind = kind;
  }
}

/** Reads sign-in cookies from a Chromium browser profile (COL-1). May show a macOS Keychain prompt. */
export interface SignInReader {
  read(
    browser: ChromiumBrowser,
    profile: string,
    domains: readonly string[],
    signal?: AbortSignal,
  ): Promise<BrowserCookie[]>;
}

/** One video of a collection, as listed by a tool (COL-2, COL-3). */
export interface ListedItem {
  /** `youtube:<id>` or `instagram:<shortcode of this video>` (LNK-6). */
  key: string;
  url: string;
  title: string;
  author: string | null;
  /** Account ID: YouTube channel ID; Instagram username. */
  accountId: string | null;
  durationMs: number | null;
  thumbnailUrl: string | null;
  description: string | null;
  /** Slide of a multi-slide Instagram post (1-based) and the number of slides; null otherwise. */
  part: number | null;
  partCount: number | null;
}

export interface ListedPlaylist {
  id: string;
  title: string;
  owner: string | null;
}

export interface ListOptions {
  cookies: CookieSource | null;
  signal?: AbortSignal;
}

export interface InstagramListOptions extends ListOptions {
  /** gallery-dl `--sleep-request` range in seconds (COL-10). */
  sleepRequest: [number, number];
  /** gallery-dl `--post-range 1-N`. */
  maxPosts?: number;
  /** Called for each video as soon as it is read, so an early stop keeps what was read. */
  onItem: (item: ListedItem) => void;
}

/** Lists collections: yt-dlp for YouTube (ADR 0007), gallery-dl for Instagram (ADR 0008). */
export interface CollectionLister {
  /** Flat listing of a playlist, a feed (LL, WL) or a channel tab. */
  youtube(url: string, opts: ListOptions): Promise<{ title: string | null; items: ListedItem[] }>;
  /** Your playlists (`feed/playlists`). */
  youtubePlaylists(opts: ListOptions): Promise<ListedPlaylist[]>;
  /** Saved, a saved collection or an account's posts; videos only. */
  instagram(url: string, opts: InstagramListOptions): Promise<void>;
  galleryDlVersion(): Promise<string>;
}

/** Fetches a small image (collection thumbnails). */
export interface ImageFetcher {
  fetch(url: string, destFile: string, signal?: AbortSignal): Promise<void>;
}

export interface Clock {
  now(): Date;
}

// ── Phase 3 ───────────────────────────────────────────────────────────────────────────────────

/**
 * The Tailscale CLI (PHN-1, ADR 0010), read only. Returns the raw JSON of `tailscale status --json` and
 * `tailscale serve status --json` (null when a command fails), or null when the CLI isn't installed.
 */
export interface TailscaleCli {
  status(): Promise<{ status: unknown; serve: unknown } | null>;
}

export interface Adapters {
  downloader: Downloader;
  media: MediaTool;
  trash: SystemTrash;
  system: SystemInfo;
  updater: ToolUpdater;
  clock: Clock;
  signIn: SignInReader;
  lister: CollectionLister;
  images: ImageFetcher;
  tailscale: TailscaleCli;
}

export const systemClock: Clock = { now: () => new Date() };
