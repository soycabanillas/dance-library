// Typed JSON calls to the server. The UI only talks to the server through this file.
import type { VersionInfo } from '../shared/version.ts';
import type {
  AccountLink,
  AddMode,
  AddResultItem,
  CollectionAccount,
  CollectionActResult,
  CollectionDetail,
  CollectionItemsPage,
  CollectionSettings,
  CollectionSite,
  CollectionsOverview,
  InstagramStop,
  Prefill,
  SignInBrowser,
  SignInStatus,
  BackupStatus,
  CategoryGroup,
  ClipPart,
  Diagnostics,
  Loop,
  Marker,
  Original,
  PhoneAccessStatus,
  QueueState,
  RestoreResult,
  Settings,
  TailscaleDetection,
  Tag,
  TrashFiles,
  TrashItem,
  UploadInfo,
  VideoCard,
  VideoDetail,
  VideoPage,
  VideoQuery,
  Volume,
} from '../shared/types.ts';
import { appNotRunning, type OfflineList } from '../shared/offline.ts';
import { reportAnswer, reportNoAnswer, watchRequest } from './offline/connection.ts';
import { TransferError, type UploadTransport } from './upload/queue.ts';

export class ApiError extends Error {
  readonly status: number;
  /** The server's name for the error, for a text in the app's language. */
  readonly code: string | null;
  constructor(status: number, message: string, code: string | null = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    // A request the Mac doesn't answer in 6 seconds makes the app check whether it's offline (OFF-3).
    res = await watchRequest(
      fetch(path, {
        method,
        headers: body !== undefined ? { 'content-type': 'application/json' } : {},
        body: body !== undefined ? JSON.stringify(body) : null,
      }),
    );
    if (appNotRunning(res)) throw new Error("The Mac's app isn't running");
  } catch {
    reportNoAnswer();
    throw new ApiError(0, 'Needs a connection to the Mac');
  }
  reportAnswer(res);
  const text = await res.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const { message, error } = (data ?? {}) as { message?: string; error?: string };
    throw new ApiError(res.status, message ?? res.statusText, error ?? null);
  }
  return data as T;
}

const get = <T>(p: string) => call<T>('GET', p);
const post = <T>(p: string, b: unknown = {}) => call<T>('POST', p, b);
const put = <T>(p: string, b: unknown) => call<T>('PUT', p, b);
const patch = <T>(p: string, b: unknown) => call<T>('PATCH', p, b);
const del = <T>(p: string) => call<T>('DELETE', p);

export function videoQueryString(q: VideoQuery): string {
  const params = new URLSearchParams();
  if (q.view) params.set('view', q.view);
  if (q.q) params.set('q', q.q);
  if (q.values?.length) params.set('values', q.values.join(','));
  if (q.uncategorized?.length) params.set('uncategorized', q.uncategorized.join(','));
  if (q.tags?.length) params.set('tags', q.tags.join(','));
  if (q.kind) params.set('kind', q.kind);
  if (q.sort) params.set('sort', q.sort);
  if (q.dir) params.set('dir', q.dir);
  if (q.offset) params.set('offset', String(q.offset));
  if (q.limit) params.set('limit', String(q.limit));
  return params.toString();
}

export const api = {
  videos: (q: VideoQuery) => get<VideoPage>(`/api/videos?${videoQueryString(q)}`),
  video: (id: string) => get<VideoDetail>(`/api/videos/${id}`),
  updateVideo: (
    id: string,
    p: Partial<Pick<VideoDetail, 'title' | 'notes' | 'songTitle' | 'songArtist'>> & {
      recordedAt?: string | null;
    },
  ) => patch<VideoDetail>(`/api/videos/${id}`, p),
  setCategories: (id: string, valueIds: number[]) =>
    put<VideoDetail>(`/api/videos/${id}/categories`, { valueIds }),
  setTags: (id: string, tags: string[]) => put<VideoDetail>(`/api/videos/${id}/tags`, { tags }),
  bulk: (b: {
    ids: string[];
    addValues?: number[];
    removeValues?: number[];
    addTags?: string[];
    removeTags?: string[];
    addToPractice?: boolean;
    keepOffline?: boolean;
    trash?: boolean;
  }) => post<{ updated: number }>('/api/videos/bulk', b),
  // Offline copies on phones (OFF-2)
  setKeepOffline: (id: string, keep: boolean) =>
    put<VideoDetail>(`/api/videos/${id}/offline`, { keep }),
  offline: () => get<OfflineList>('/api/offline'),
  deleteVideo: (id: string) => del<{ ok: true }>(`/api/videos/${id}`),

  addMarker: (id: string, timeMs: number, label: string) =>
    post<Marker>(`/api/videos/${id}/markers`, { timeMs, label }),
  updateMarker: (id: number, p: { timeMs?: number; label?: string }) =>
    patch<Marker>(`/api/markers/${id}`, p),
  deleteMarker: (id: number) => del<{ ok: true }>(`/api/markers/${id}`),
  addLoop: (id: string, name: string, startMs: number, endMs: number) =>
    post<Loop>(`/api/videos/${id}/loops`, { name, startMs, endMs }),
  updateLoop: (id: number, p: { name?: string; startMs?: number; endMs?: number }) =>
    patch<Loop>(`/api/loops/${id}`, p),
  deleteLoop: (id: number) => del<{ ok: true }>(`/api/loops/${id}`),

  thumbnailAt: (id: string, timeMs: number) =>
    post<VideoDetail>(`/api/videos/${id}/thumbnail`, { timeMs }),
  frames: (id: string) =>
    post<{ frames: { timeMs: number; url: string }[] }>(`/api/videos/${id}/frames`),
  setPreview: (id: string, startMs: number, durationMs: number) =>
    post<{ jobId: number }>(`/api/videos/${id}/preview`, { startMs, durationMs }),
  cutClips: (id: string, parts: ClipPart[]) =>
    post<{ jobId: number }>(`/api/videos/${id}/clips`, { parts }),
  download: (id: string) => post<{ jobId: number }>(`/api/videos/${id}/download`),
  keepLinkOnly: (id: string) => post<VideoDetail>(`/api/videos/${id}/keep-link-only`),

  categories: () => get<CategoryGroup[]>('/api/categories'),
  createGroup: (name: string) => post<{ id: number }>('/api/groups', { name }),
  renameGroup: (id: number, name: string) => patch<{ ok: true }>(`/api/groups/${id}`, { name }),
  reorderGroups: (ids: number[]) => put<{ ok: true }>('/api/groups/order', { ids }),
  deleteGroup: (id: number) => del<{ ok: true }>(`/api/groups/${id}`),
  createValue: (groupId: number, name: string, parentId: number | null) =>
    post<{ id: number }>('/api/values', { groupId, name, parentId }),
  updateValue: (id: number, p: { name?: string; parentId?: number | null }) =>
    patch<{ ok: true }>(`/api/values/${id}`, p),
  reorderValues: (ids: number[]) => put<{ ok: true }>('/api/values/order', { ids }),
  mergeValue: (id: number, intoId: number) =>
    post<{ ok: true }>(`/api/values/${id}/merge`, { intoId }),
  deleteValue: (id: number) => del<{ ok: true }>(`/api/values/${id}`),

  tags: () => get<Tag[]>('/api/tags'),
  suggestTags: (q: string) => get<Tag[]>(`/api/tags?q=${encodeURIComponent(q)}`),
  renameTag: (id: number, name: string) => patch<{ ok: true }>(`/api/tags/${id}`, { name }),
  mergeTags: (ids: number[], into: string) => post<{ ok: true }>('/api/tags/merge', { ids, into }),
  deleteTag: (id: number) => del<{ ok: true }>(`/api/tags/${id}`),

  practice: () => get<VideoCard[]>('/api/practice'),
  practiceAdd: (ids: string[]) => post<VideoCard[]>('/api/practice', { ids }),
  practiceReorder: (ids: string[]) => put<VideoCard[]>('/api/practice', { ids }),
  practiceTop: (id: string) => post<VideoCard[]>(`/api/practice/${id}/top`),
  practiceRemove: (id: string) => del<VideoCard[]>(`/api/practice/${id}`),
  practiceNeighbours: (id: string) =>
    get<{ prev: string | null; next: string | null; index: number; total: number }>(
      `/api/practice/${id}/neighbours`,
    ),

  trash: () => get<TrashItem[]>('/api/trash'),
  restore: (id: number) => post<{ ok: true }>(`/api/trash/${id}/restore`),
  /** None with a server of before 1.16.0, as after a rollback. */
  trashFiles: () =>
    get<TrashFiles>('/api/trash/files').catch((e: unknown): TrashFiles => {
      if (e instanceof ApiError && e.status === 404) return { files: [], libraryEmpty: false };
      throw e;
    }),
  addTrashFile: (id: number, title: string) =>
    post<{ videoId: string }>(`/api/trash/files/${id}/add`, { title }),
  emptyTrash: (files: number[]) => post<{ purged: number }>('/api/trash/empty', { files }),

  add: (text: string, mode: AddMode) =>
    post<{ results: AddResultItem[] }>('/api/add', { text, mode }),
  jobs: (done = false) => get<QueueState>(`/api/jobs${done ? '?done=1' : ''}`),
  retryJob: (id: number) => post<{ ok: true }>(`/api/jobs/${id}/retry`),
  pauseJob: (id: number) => post<{ ok: true }>(`/api/jobs/${id}/pause`),
  resumeJob: (id: number) => post<{ ok: true }>(`/api/jobs/${id}/resume`),
  clearDone: () => post<{ cleared: number }>('/api/jobs/clear-done'),
  pauseQueue: (name: 'network' | 'process', pause: boolean) =>
    post<QueueState>(`/api/queues/${name}/${pause ? 'pause' : 'resume'}`),

  originals: () => get<{ inboxPath: string; originals: Original[] }>('/api/originals'),
  removeOriginals: (ids: number[] | 'all') =>
    post<{ removed: number }>('/api/originals/remove', ids === 'all' ? { all: true } : { ids }),
  useOriginal: (id: number) => post<{ videoId: string }>(`/api/originals/${id}/use`),

  settings: () => get<Settings>('/api/settings'),
  updateSettings: (
    p: Partial<
      Pick<Settings, 'quality' | 'language' | 'downloadSpacingSeconds' | 'offlinePracticeTopN'>
    > & {
      inboxPath?: string | null;
      collections?: Partial<CollectionSettings>;
    },
  ) => patch<Settings>('/api/settings', p),

  // Collections (COL)
  collections: () => get<CollectionsOverview>('/api/collections'),
  addCollection: (url: string) =>
    post<{ id: number; created: boolean }>('/api/collections', { url }),
  discoverYouTube: () => post<{ jobId: number }>('/api/collections/discover-youtube'),
  collection: (id: number) => get<CollectionDetail>(`/api/collections/${id}`),
  visitCollection: (id: number) => post<CollectionDetail>(`/api/collections/${id}/visit`),
  updateCollection: (id: number, p: { name?: string | null; prefill?: Prefill }) =>
    patch<CollectionDetail>(`/api/collections/${id}`, p),
  removeCollection: (id: number) => del<{ ok: true }>(`/api/collections/${id}`),
  refreshCollection: (id: number) => post<{ jobId: number }>(`/api/collections/${id}/refresh`),
  collectionItems: (id: number, filter: 'all' | 'not-in-library') =>
    get<CollectionItemsPage>(`/api/collections/${id}/items?filter=${filter}`),
  collectionAct: (
    id: number,
    b: { mode: AddMode; itemIds?: number[]; all?: boolean; prefill: Prefill },
  ) => post<CollectionActResult>(`/api/collections/${id}/act`, b),
  collectionAccounts: (id: number) => get<CollectionAccount[]>(`/api/collections/${id}/accounts`),
  accountLinks: () => get<AccountLink[]>('/api/accounts'),
  accountMatching: (accountKey: string, site: CollectionSite, accountName: string) =>
    get<{ count: number }>(
      `/api/accounts/matching?${new URLSearchParams({ accountKey, site, accountName }).toString()}`,
    ),
  linkAccount: (b: {
    accountKey: string;
    site: CollectionSite;
    accountName: string;
    valueId?: number;
    newTeacher?: string;
    applyExisting: boolean;
  }) => post<{ valueId: number; applied: number }>('/api/accounts', b),
  unlinkAccount: (accountKey: string) =>
    del<{ ok: true }>(`/api/accounts?${new URLSearchParams({ accountKey }).toString()}`),
  signIn: () => get<SignInStatus>('/api/signin'),
  forgetSignIn: () => post<SignInStatus>('/api/signin/forget'),
  instagram: () => get<{ stop: InstagramStop | null; browser: SignInBrowser }>('/api/instagram'),
  resumeInstagram: () => post<{ resumed: number }>('/api/instagram/resume'),

  backup: () => get<BackupStatus>('/api/backup'),
  volumes: () => get<Volume[]>('/api/backup/volumes'),
  setBackupTarget: (path: string | null) => put<BackupStatus>('/api/backup/target', { path }),
  runBackup: () =>
    post<{ result: { copied: number; skipped: number; removed: number }; status: BackupStatus }>(
      '/api/backup/run',
    ),
  restoreBackup: (from: string) => post<RestoreResult>('/api/backup/restore', { from }),

  // Phones (PHN-1)
  phones: () => get<PhoneAccessStatus>('/api/phones'),
  detectTailscale: () => post<TailscaleDetection>('/api/phones/detect'),
  updatePhones: (p: { enabled: boolean; host?: string | null; login?: string | null }) =>
    put<PhoneAccessStatus>('/api/phones', p),

  diagnostics: () => get<Diagnostics>('/api/diagnostics'),
  // Running version (MAC-3)
  version: () => get<VersionInfo>('/api/version'),
  updateTools: () => post<{ ok: boolean; output: string }>('/api/diagnostics/update-tools'),
};

// Phone uploads (PHN-2, ADR 0011). Chunks go through XMLHttpRequest for upload progress; every failure becomes a
// TransferError so the queue can tell "try again" (status 0, 5xx) from "can't work" (4xx).
const STALL_MS = 45_000;
type UploadReply = UploadInfo & { message?: string; error?: string; offset?: number };

async function uploadCall<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : null,
    });
  } catch {
    throw new TransferError(0, 'No connection to the Mac');
  }
  const data = (await res.json().catch(() => null)) as
    (T & { message?: string; error?: string; offset?: number }) | null;
  if (!res.ok)
    throw new TransferError(
      res.status,
      data?.message ?? res.statusText,
      data?.error ?? null,
      typeof data?.offset === 'number' ? data.offset : null,
    );
  return data as T;
}

export const uploadTransport: UploadTransport = {
  create: (p) => uploadCall<UploadInfo>('POST', '/api/uploads', p),
  get: (id) => uploadCall<UploadInfo>('GET', `/api/uploads/${encodeURIComponent(id)}`),
  cancel: async (id) => {
    await uploadCall<unknown>('DELETE', `/api/uploads/${encodeURIComponent(id)}`);
  },
  send: (id, offset, chunk, onProgress, signal) =>
    new Promise<UploadInfo>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      let stall: ReturnType<typeof setTimeout> | null = null;
      let stalled = false;
      const watch = () => {
        if (stall) clearTimeout(stall);
        stall = setTimeout(() => {
          stalled = true;
          xhr.abort();
        }, STALL_MS);
      };
      const done = () => {
        if (stall) clearTimeout(stall);
        signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => xhr.abort();
      signal.addEventListener('abort', onAbort);
      xhr.open('PATCH', `/api/uploads/${encodeURIComponent(id)}`);
      xhr.setRequestHeader('content-type', 'application/offset+octet-stream');
      xhr.setRequestHeader('upload-offset', String(offset));
      xhr.upload.onprogress = (ev) => {
        watch();
        onProgress(ev.loaded);
      };
      // Once the chunk is sent, the Mac may still be importing it (the last one): stop watching for stalls.
      xhr.upload.onload = () => {
        if (stall) clearTimeout(stall);
      };
      xhr.onload = () => {
        done();
        let data: UploadReply | null;
        try {
          data = JSON.parse(xhr.responseText) as UploadReply;
        } catch {
          data = null;
        }
        if (xhr.status >= 200 && xhr.status < 300 && data) resolve(data);
        else
          reject(
            new TransferError(
              xhr.status,
              data?.message ?? (xhr.statusText || 'Upload failed'),
              data?.error ?? null,
              typeof data?.offset === 'number' ? data.offset : null,
            ),
          );
      };
      xhr.onerror = () => {
        done();
        reject(new TransferError(0, 'No connection to the Mac'));
      };
      xhr.onabort = () => {
        done();
        reject(new TransferError(0, stalled ? 'The connection stalled' : 'Stopped'));
      };
      watch();
      xhr.send(chunk);
    }),
};
