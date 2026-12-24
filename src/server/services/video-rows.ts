// Row type of the `videos` table and mapping to API shapes.
import type { SourceSite } from '../../shared/source-url.ts';
import type { VideoCard, VideoKind, VideoStatus } from '../../shared/types.ts';

export interface VideoRow {
  id: string;
  kind: VideoKind;
  status: VideoStatus;
  title: string;
  notes: string;
  song_title: string;
  song_artist: string;
  source_url: string | null;
  source_site: SourceSite | 'file' | null;
  source_key: string | null;
  source_title: string | null;
  source_channel: string | null;
  /** Account key for teacher links (COL-8). */
  source_account: string | null;
  source_upload_date: string | null;
  source_description: string | null;
  source_thumbnail_url: string | null;
  recorded_at: string | null;
  duration_ms: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  file_size: number | null;
  has_file: number;
  /** 1: a restore couldn't read its file (BAK-4.16). Cleared by a trigger once it has one. */
  file_missing: number;
  thumb_version: number;
  thumb_time_ms: number | null;
  preview_version: number;
  preview_start_ms: number | null;
  preview_duration_ms: number;
  practice_position: number | null;
  /** Phones keep it offline (OFF-2). */
  keep_offline: number;
  parent_id: string | null;
  search_text: string;
  error: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/**
 * The version of a new thumbnail or preview, which is part of its address: browsers keep each address for good. 0 means
 * that there's no picture, and in a restored library not which numbers were used before, so its first one is the time.
 */
export function nextVersion(version: number, library: { restored: boolean; now: Date }): number {
  if (version > 0 || !library.restored) return version + 1;
  return Math.floor(library.now.getTime() / 1000);
}

export function mediaUrls(r: VideoRow): {
  thumbUrl: string | null;
  previewUrl: string | null;
  videoUrl: string | null;
} {
  return {
    thumbUrl: r.thumb_version > 0 ? `/media/${r.id}/thumb.jpg?v=${r.thumb_version}` : null,
    previewUrl:
      r.has_file && r.preview_version > 0
        ? `/media/${r.id}/preview.mp4?v=${r.preview_version}`
        : null,
    videoUrl: r.has_file ? `/media/${r.id}/video.mp4?v=${r.file_size ?? 0}` : null,
  };
}

export function toCard(r: VideoRow): VideoCard {
  const { thumbUrl, previewUrl } = mediaUrls(r);
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    title: r.title,
    durationMs: r.duration_ms,
    width: r.width,
    height: r.height,
    thumbUrl,
    previewUrl,
    practicePosition: r.practice_position,
    createdAt: r.created_at,
    recordedAt: r.recorded_at,
    sourceSite: r.source_site,
    error: r.error,
  };
}

/** Columns that callers may set when creating a video. */
export type NewVideo = Partial<
  Omit<VideoRow, 'id' | 'created_at' | 'updated_at' | 'search_text'>
> & {
  kind: VideoKind;
  status: VideoStatus;
  title: string;
};
