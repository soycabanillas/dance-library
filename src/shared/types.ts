// API data shapes shared by server and client. Keep these plain JSON (no Dates, no classes).

import type { SourceSite } from './source-url.ts';

export type VideoKind = 'local' | 'linked';
export type VideoStatus = 'pending' | 'downloading' | 'processing' | 'ready' | 'linked' | 'error';
export type Quality = 480 | 720 | 1080;
export type LanguageSetting = 'auto' | 'en' | 'es';
export type Locale = 'en' | 'es';

export interface VideoCard {
  id: string;
  kind: VideoKind;
  status: VideoStatus;
  title: string;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  thumbUrl: string | null;
  previewUrl: string | null;
  practicePosition: number | null;
  createdAt: string;
  recordedAt: string | null;
  sourceSite: SourceSite | 'file' | null;
  error: string | null;
}

export interface CategoryRef {
  valueId: number;
  groupId: number;
  /** Readable path, e.g. "Swing › Lindy Hop". */
  path: string;
}

export interface Marker {
  id: number;
  videoId: string;
  timeMs: number;
  label: string;
  kind: 'user' | 'chapter';
}

export interface Loop {
  id: number;
  videoId: string;
  name: string;
  startMs: number;
  endMs: number;
}

export interface VideoDetail extends VideoCard {
  notes: string;
  songTitle: string;
  songArtist: string;
  sourceUrl: string | null;
  sourceKey: string | null;
  sourceTitle: string | null;
  sourceChannel: string | null;
  sourceUploadDate: string | null;
  sourceDescription: string | null;
  fps: number | null;
  fileSize: number | null;
  videoUrl: string | null;
  thumbTimeMs: number | null;
  previewStartMs: number | null;
  previewDurationMs: number;
  categories: CategoryRef[];
  tags: string[];
  markers: Marker[];
  loops: Loop[];
  parentId: string | null;
  updatedAt: string;
  deletedAt: string | null;
  /** True when a "keep as link only" file is in the trash and can be restored. */
  hasTrashedFile: boolean;
}

export type SortKey = 'added' | 'recorded' | 'title' | 'length';

export interface VideoQuery {
  view?: 'all' | 'new';
  q?: string;
  /** Selected category value IDs. */
  values?: number[];
  /** Group IDs whose "Uncategorized" is selected. */
  uncategorized?: number[];
  tags?: string[];
  kind?: VideoKind;
  sort?: SortKey;
  dir?: 'asc' | 'desc';
  offset?: number;
  limit?: number;
}

export interface VideoPage {
  items: VideoCard[];
  total: number;
  offset: number;
  limit: number;
}

export interface CategoryValue {
  id: number;
  groupId: number;
  parentId: number | null;
  name: string;
  position: number;
  path: string;
  count: number;
}

export interface CategoryGroup {
  id: number;
  key: string | null;
  name: string;
  position: number;
  values: CategoryValue[];
  uncategorizedCount: number;
}

export interface Tag {
  id: number;
  name: string;
  count: number;
}

export type AddMode = 'download' | 'link';

export interface AddResultItem {
  input: string;
  status: 'queued' | 'duplicate' | 'invalid';
  videoId?: string;
  title?: string;
  jobId?: number;
}

export type JobStatus = 'queued' | 'running' | 'paused' | 'done' | 'error';

export interface Job {
  id: number;
  queue: 'network' | 'process';
  type: string;
  videoId: string | null;
  videoTitle: string | null;
  status: JobStatus;
  progress: number;
  attempts: number;
  error: string | null;
  result: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QueueState {
  jobs: Job[];
  paused: { network: boolean; process: boolean };
}

export interface Original {
  id: number;
  fileName: string;
  size: number;
  videoId: string | null;
  videoTitle: string | null;
  videoStatus: VideoStatus | null;
  duplicateOf: string | null;
  duplicateTitle: string | null;
  createdAt: string;
  removable: boolean;
}

export interface TrashItem {
  id: number;
  kind: 'video' | 'file';
  videoId: string;
  title: string;
  reason: string;
  size: number;
  trashedAt: string;
  daysLeft: number;
  thumbUrl: string | null;
}

export interface Settings {
  quality: Quality;
  language: LanguageSetting;
  /** Effective locale (resolves "auto" with the Mac's language). */
  locale: Locale;
  inboxPath: string;
  defaultInboxPath: string;
  backupPath: string | null;
  downloadSpacingSeconds: number;
  libraryRoot: string;
}

export interface BackupStatus {
  backupPath: string | null;
  driveConnected: boolean;
  running: boolean;
  lastSuccessAt: string | null;
  lastRun: {
    status: 'running' | 'ok' | 'error';
    startedAt: string;
    finishedAt: string | null;
    copied: number;
    skipped: number;
    removed: number;
    error: string | null;
    trigger: string;
  } | null;
  warning: boolean;
}

export interface Volume {
  name: string;
  path: string;
}

export interface Diagnostics {
  appVersion: string;
  node: string;
  sqlite: string;
  tools: { name: string; version: string | null; error: string | null }[];
  libraryRoot: string;
  videoCount: number;
  diskFreeBytes: number | null;
  queueErrors: Job[];
  backup: BackupStatus;
  logFile: string;
  recentLog: { time: string; level: string; msg: string }[];
  lastToolUpdate: { at: string; ok: boolean; output: string } | null;
}

export interface ClipPart {
  startMs: number;
  endMs: number;
  title?: string;
}

export interface ApiError {
  error: string;
  message: string;
}
