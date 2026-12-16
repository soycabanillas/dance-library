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

/** yt-dlp (phase 1); gallery-dl and browser cookies join in phase 2. */
export interface Downloader {
  /** Metadata only, no download (LNK-1, ADD-3). Playlists come back flat. */
  probe(url: string, signal?: AbortSignal): Promise<ProbeResult>;
  /** Downloads the best format up to 1080p into destDir; resolves with the file path. */
  download(
    url: string,
    destDir: string,
    onProgress: Progress,
    signal?: AbortSignal,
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
}

export interface ToolUpdater {
  update(): Promise<{ ok: boolean; output: string }>;
}

export interface Clock {
  now(): Date;
}

export interface Adapters {
  downloader: Downloader;
  media: MediaTool;
  trash: SystemTrash;
  system: SystemInfo;
  updater: ToolUpdater;
  clock: Clock;
}

export const systemClock: Clock = { now: () => new Date() };
