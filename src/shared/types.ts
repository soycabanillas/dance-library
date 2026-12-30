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
  /** It's ready, and a thumbnail or preview that it lacks is on its way (SHR-4.5). */
  picturesComing?: true;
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
  /** Account key for teacher links (COL-8): `youtube:channel:<id>` or `instagram:<username>`. */
  sourceAccount: string | null;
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
  /** The app works with its file, or will: it can't be kept as a link only yet (LNK-5.8). */
  fileInUse: boolean;
  /** True when a "keep as link only" file is in the trash and can be restored. */
  hasTrashedFile: boolean;
  /** True when it's in the trash but not on this Mac, and a backup may have it (CLP-4.6). */
  trashedFileMissing: boolean;
  /** Phones keep it offline (OFF-2). */
  keepOffline: boolean;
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
  /** Of its video, of the one it duplicates, or of the one it's kept for (`missing`). */
  videoStatus: VideoStatus | null;
  duplicateOf: string | null;
  duplicateTitle: string | null;
  createdAt: string;
  removable: boolean;
  /** The video it's kept for: one without its file and without a job, this original's own or a clip cut from it (ADD-6.4). */
  missing?: { videoId: string; title: string } | null;
  /** "Use this file" can give the file to that video: it's still in Originals (ADD-6.4). */
  usable?: boolean;
  /** Its video is in the trash (ADD-5.6). */
  inTrash?: boolean;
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
  /** A file that isn't on this Mac: it can't be restored (CLP-4.6). */
  fileMissing?: true;
  /** Then the item has no days left, and the backups keep the file until the trash is emptied (CLP-4.7). */
  untilEmptied?: true;
  /** Its video is in the trash too: the item, and the file in the backups, go with that one (CLP-4.6). */
  withDeletedVideo?: true;
  /** Its video has another file, or is getting one: it can't be restored until that one is out of the way (CLP-4.9). */
  videoHasFile?: true;
  /** With `videoHasFile`: that file is still on its way, so "Keep as link only" can't be chosen yet. */
  videoGetsFile?: true;
}

/** A video file in the trash's folder that no item has (CLP-4.12). */
export interface TrashFile {
  /** The number of its folder. */
  id: number;
  size: number;
  /** When the file was last changed: nothing else is known of it. */
  date: string;
}

export interface TrashFiles {
  files: TrashFile[];
  /** No videos, also none in the trash: a backup should be restored before one of these is added (CLP-4.15). */
  libraryEmpty: boolean;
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
  /** Phase 2 (COL-1, COL-10). */
  collections: CollectionSettings;
  /** Phase 3: the first N of the practice list are kept offline (OFF-2); 0 = off. */
  offlinePracticeTopN: number;
}

// ── Phase 3: phones (PHN) and offline (OFF) ────────────────────────────────────────────────────

/** Phone access (PHN-1, ADR 0010). */
export interface PhoneAccessStatus {
  enabled: boolean;
  /** Phone address, e.g. `mac.tail1234.ts.net`. */
  host: string | null;
  /** Tailscale login allowed; null = any user of the tailnet. */
  login: string | null;
  /** `https://<host>`, the address to open on the phones. */
  url: string | null;
  /** This app's port on the Mac (what `tailscale serve` must forward to). */
  port: number;
}

/** What the Tailscale CLI says (PHN-1). */
export interface TailscaleDetection {
  installed: boolean;
  running: boolean;
  host: string | null;
  login: string | null;
  /** `tailscale serve` forwards HTTPS on this Mac's name to this app's port. */
  serving: boolean;
  /** Funnel (public internet) is on for this app's port. The app refuses that traffic, but it should be off. */
  funnel: boolean;
}

/** Why no backup runs on the chosen drive: the backup that's already there isn't this library's (BAK-6.7). */
export interface BackupRefusal {
  /**
   * The library is empty: restore that backup first, or it can't be restored; or it's another library's; or it's newer
   * than the one this library was restored from (BAK-6.12).
   */
  reason: 'restore-first' | 'cannot-restore' | 'other-library' | 'newer-backup';
  videoCount: number;
  createdAt: string | null;
  /** Only for `newer-backup`: the date of the backup this library was restored from, when known. */
  restoredFrom?: string | null;
}

export interface RestoreResult {
  count: number;
  method: 'database' | 'sidecars';
  /** The videos whose video.json couldn't be read, by the name of their folder in the backup (BAK-4.12). */
  leftOut?: string[];
  /** The files that the drive couldn't read, with their video; everything else was restored (BAK-4.15). */
  notCopied?: NotCopiedFile[];
  /**
   * The older files of videos that have a newer one, which neither the drive nor this Mac could give (BAK-4.21). Not in
   * `notCopied`: the next backup replaces them on the drive.
   */
  olderNotCopied?: NotCopiedFile[];
}

/** A file of the backup, `videos/<id>/<file>`, that a restore couldn't copy. */
export interface NotCopiedFile {
  id: string;
  title: string;
  file: string;
}

/** The `error` of a video whose file a restore couldn't read (BAK-4.16). The client has its own words for it. */
export const FILE_NOT_RESTORED =
  "The backup drive couldn't read this video's file when the library was restored. The file is still in the backup.";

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
  refused: BackupRefusal | null;
  /** The restore's `olderNotCopied`, until a drive is chosen again: that is why none is (BAK-4.21). */
  olderNotCopied?: NotCopiedFile[];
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

// ── Phase 2: collections (COL) ────────────────────────────────────────────────────────────────

export type CollectionSite = 'youtube' | 'instagram';
export type CollectionKind =
  'playlist' | 'liked' | 'watchlater' | 'channel' | 'saved' | 'collection' | 'account';

/** Outcome of the last refresh. Codes, not text: the client shows them in the user's language. */
export type RefreshStatus =
  | 'never'
  | 'queued'
  | 'running'
  | 'ok'
  | 'partial'
  | 'signed-out'
  | 'not-allowed'
  | 'challenge'
  | 'rate-limited'
  | 'stopped'
  | 'error';

/** Status of a collection item against the library (COL-11). */
export type ItemStatus = 'downloaded' | 'linked' | 'queued' | 'not-in-library';

export interface Prefill {
  /** Add the collection's name as a tag (COL-7). */
  addTag: boolean;
  valueIds: number[];
  remember: boolean;
}

export interface CollectionSummary {
  id: number;
  site: CollectionSite;
  kind: CollectionKind;
  name: string;
  owner: string | null;
  url: string;
  /** The site page to open in the browser. */
  webUrl: string;
  origin: 'account' | 'pasted';
  itemCount: number;
  newCount: number;
  notInLibraryCount: number;
  lastRefreshedAt: string | null;
  refreshStatus: RefreshStatus;
  refreshError: string | null;
  /** Instagram saved collection missing from the last complete sync (COL-12); null otherwise. */
  goneAt: string | null;
}

export interface CollectionDetail extends CollectionSummary {
  prefill: Prefill;
  /** Previous visit (items first seen after it are "new"); null on the first visit. */
  previousVisitAt: string | null;
}

export interface CollectionItem {
  id: number;
  key: string;
  url: string;
  title: string;
  author: string | null;
  accountKey: string | null;
  durationMs: number | null;
  thumbUrl: string;
  /** Slide in a multi-video Instagram post ("2/3"); null otherwise. */
  part: number | null;
  partCount: number | null;
  status: ItemStatus;
  isNew: boolean;
  videoId: string | null;
  /** Error of the last failed attempt, if any. */
  error: string | null;
  /** YouTube: embeddable in the app; Instagram: open the post (COL-5). */
  preview: { kind: 'embed'; url: string } | { kind: 'open'; url: string };
}

export interface CollectionItemsPage {
  items: CollectionItem[];
  counts: { all: number; notInLibrary: number; new: number };
  refreshStatus: RefreshStatus;
  refreshError: string | null;
  lastRefreshedAt: string | null;
}

export interface CollectionActResult {
  queued: number;
  upgraded: number;
  restored: number;
  skipped: number;
}

export type SignInSiteStatus = 'unknown' | 'signed-in' | 'signed-out' | 'not-allowed';

export type SignInBrowser =
  'chrome' | 'brave' | 'edge' | 'chromium' | 'vivaldi' | 'firefox' | 'safari';

export interface SignInStatus {
  browser: SignInBrowser;
  profile: string;
  /** True while the sign-in is held in memory (no Keychain prompt needed). */
  inMemory: boolean;
  /** When it will be forgotten (if in memory). */
  forgetAt: string | null;
  sites: Record<CollectionSite, SignInSiteStatus>;
}

export type InstagramStopKind = 'challenge' | 'rate-limited' | 'signed-out';

export interface InstagramStop {
  kind: InstagramStopKind;
  message: string;
  at: string;
}

export interface CollectionsOverview {
  collections: CollectionSummary[];
  signIn: SignInStatus;
  instagramStop: InstagramStop | null;
  /** "Find my playlists" is queued or running. */
  discovering: boolean;
}

/** One saved collection as read from your Saved page (COL-12). */
export interface InstagramSyncEntry {
  /** `https://www.instagram.com/<you>/saved/<slug>/<id>/` */
  url: string;
  /** Its name on Instagram. */
  name: string;
}

export interface InstagramSyncRequest {
  /** The list is your whole Saved page: only then are missing collections marked gone. */
  complete: boolean;
  collections: InstagramSyncEntry[];
}

/** What a sync changed (COL-12), by name. Collections you removed from the app are not reported. */
export interface InstagramSyncResult {
  added: string[];
  renamed: { from: string; to: string }[];
  gone: string[];
  back: string[];
  unchanged: number;
}

export interface AccountLink {
  accountKey: string;
  site: CollectionSite;
  accountName: string;
  valueId: number;
  valuePath: string;
}

/** An account that items of a collection come from (COL-8). */
export interface CollectionAccount {
  accountKey: string;
  site: CollectionSite;
  name: string;
  itemCount: number;
  link: AccountLink | null;
}

export interface CollectionSettings {
  signInBrowser: SignInBrowser;
  signInProfile: string;
  signInMemoryMinutes: number;
  instagramLinksUseSignIn: boolean;
  instagramSleepMin: number;
  instagramSleepMax: number;
  instagramSpacingSeconds: number;
}

export type UploadStatus = 'uploading' | 'imported' | 'duplicate' | 'failed';

/** A phone upload (PHN-2, ADR 0011). */
export interface UploadInfo {
  id: string;
  name: string;
  size: number;
  /** Bytes the Mac has stored; the next chunk starts here. */
  offset: number;
  status: UploadStatus;
  /** The new video (imported). */
  videoId: string | null;
  videoTitle: string | null;
  /** The video it duplicates (ADD-7): already in the library, safe to delete from the phone. */
  duplicateOf: { videoId: string | null; title: string | null } | null;
  error: string | null;
  /** How many bytes to send per chunk; the Mac decides (8 MiB). */
  chunkSize: number;
}
