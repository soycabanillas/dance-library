import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseProbe } from '../../src/server/adapters/ffmpeg.ts';
import { parseYtInfo } from '../../src/server/adapters/ytdlp.ts';
import { isFatVolume, listVolumes, parseAppleLanguages } from '../../src/server/adapters/system.ts';
import { tailLog } from '../../src/server/services/diagnostics.ts';

describe('ffprobe output', () => {
  it('SHR-1.2, ADD-5.1: reads size, rotation (side data or tag), frame rate, audio and recording date', () => {
    const info = parseProbe({
      streams: [
        {
          codec_type: 'video',
          width: 1920,
          height: 1080,
          avg_frame_rate: '30000/1001',
          side_data_list: [{ rotation: -90 }],
          tags: { 'com.apple.quicktime.creationdate': '2025-06-01T20:15:00+0200' },
        },
        { codec_type: 'audio' },
      ],
      format: { duration: '12.5' },
    });
    expect(info).toEqual({
      width: 1920,
      height: 1080,
      rotation: -90,
      fps: 29.97,
      durationMs: 12_500,
      hasAudio: true,
      creationTime: '2025-06-01T20:15:00+0200',
    });
    const legacy = parseProbe({
      streams: [
        {
          codec_type: 'video',
          width: 640,
          height: 360,
          r_frame_rate: '120/1',
          tags: { rotate: '90' },
        },
      ],
      format: { duration: '1', tags: { creation_time: '1970-01-01T00:00:00Z' } },
    });
    expect(legacy).toMatchObject({ rotation: 90, fps: 120, hasAudio: false, creationTime: null });
  });

  it('ffprobe: a file without a video stream is an error', () => {
    expect(() => parseProbe({ streams: [{ codec_type: 'audio' }] })).toThrow('No video stream');
  });
});

describe('yt-dlp output', () => {
  it('ADD-3.1, ADD-3.3, LNK-1.2: keeps title, channel, duration, upload date, description, chapters and thumbnail', () => {
    const r = parseYtInfo(
      {
        id: 'dQw4w9WgXcQ',
        title: ' Lindy Hop class ',
        extractor_key: 'Youtube',
        webpage_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        channel: 'Swing Channel',
        duration: 212.4,
        upload_date: '20240131',
        description: 'Week 1',
        chapters: [
          { start_time: 0, end_time: 10, title: 'Intro' },
          { start_time: 10.5, end_time: 100, title: 'Swingout' },
        ],
        thumbnail: 'https://i.ytimg.com/vi/x/hq.jpg',
      },
      'https://youtu.be/dQw4w9WgXcQ',
    );
    expect(r).toEqual({
      kind: 'video',
      id: 'dQw4w9WgXcQ',
      extractorKey: 'Youtube',
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'Lindy Hop class',
      channel: 'Swing Channel',
      channelId: null,
      durationMs: 212_400,
      uploadDate: '2024-01-31',
      description: 'Week 1',
      chapters: [
        { startMs: 0, title: 'Intro' },
        { startMs: 10_500, title: 'Swingout' },
      ],
      thumbnailUrl: 'https://i.ytimg.com/vi/x/hq.jpg',
    });
  });

  it('ADD-3.1, LNK-1.2: Instagram posts use the account as channel and the timestamp as upload date', () => {
    const r = parseYtInfo(
      {
        id: 'C1',
        extractor_key: 'Instagram',
        uploader: 'dancer',
        timestamp: 1_700_000_000,
        title: '',
      },
      'https://www.instagram.com/reel/C1/',
    );
    expect(r).toMatchObject({
      kind: 'video',
      channel: 'dancer',
      uploadDate: '2023-11-14',
      title: 'https://www.instagram.com/reel/C1/',
      url: 'https://www.instagram.com/reel/C1/',
      chapters: [],
    });
  });

  it('ADD-1.2: a flat playlist lists one entry per video', () => {
    const r = parseYtInfo(
      {
        _type: 'playlist',
        id: 'PL1',
        title: 'Class',
        entries: [
          { id: 'aaaaaaaaaaa', ie_key: 'Youtube', url: 'aaaaaaaaaaa', title: 'One' },
          { id: 'bbbbbbbbbbb', url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb', title: 'Two' },
        ],
      },
      'https://www.youtube.com/playlist?list=PL1',
    );
    expect(r).toEqual({
      kind: 'playlist',
      id: 'PL1',
      title: 'Class',
      entries: [
        {
          url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
          id: 'aaaaaaaaaaa',
          title: 'One',
          extractorKey: 'Youtube',
        },
        {
          url: 'https://www.youtube.com/watch?v=bbbbbbbbbbb',
          id: 'bbbbbbbbbbb',
          title: 'Two',
          extractorKey: null,
        },
      ],
    });
  });
});

describe('system output', () => {
  it('LNG-1.3: reads the Mac preferred languages', () => {
    expect(parseAppleLanguages('(\n    "es-ES",\n    "en-US"\n)\n')).toEqual(['es-ES', 'en-US']);
    expect(parseAppleLanguages('(\n    en,\n    "zh-Hans-CN"\n)')).toEqual(['en', 'zh-Hans-CN']);
  });

  it('BAK-1.1: the drives are the folders in /Volumes, without the startup disk (a link to /)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dl-volumes-'));
    try {
      mkdirSync(join(dir, 'Backup'));
      mkdirSync(join(dir, '.timemachine'));
      writeFileSync(join(dir, 'notes.txt'), '');
      symlinkSync('/', join(dir, 'Macintosh HD'));
      expect(listVolumes(dir)).toEqual([{ name: 'Backup', path: join(dir, 'Backup') }]);
      expect(listVolumes(join(dir, 'missing'))).toEqual([]);
    } finally {
      unlinkSync(join(dir, 'Macintosh HD'));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('BAK-2.4: the list of mounted disks says whether a folder is on a FAT32 drive', () => {
    const mounts = [
      '/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)',
      'devfs on /dev (devfs, local, nobrowse)',
      'map auto_home on /System/Volumes/Data/home (autofs, automounted, nobrowse)',
      '/dev/disk4s1 on /Volumes/OLD (msdos, local, nodev, nosuid, noowners)',
      '/dev/disk5s1 on /Volumes/OLD on (2) (exfat, local, nodev, nosuid, noowners)',
      '/dev/disk6s1 on /Volumes/OLD/inner (hfs, local, nodev, nosuid)',
    ].join('\n');
    expect(isFatVolume(mounts, '/Volumes/OLD')).toBe(true);
    expect(isFatVolume(mounts, '/Volumes/OLD/My backups')).toBe(true);
    expect(isFatVolume(mounts, '/Volumes/OLD/inner/x')).toBe(false);
    expect(isFatVolume(mounts, '/Volumes/OLD on (2)')).toBe(false);
    // Typed in another case, or with accents written the other way: macOS takes both for the same folder.
    expect(isFatVolume(mounts, '/volumes/old/My backups')).toBe(true);
    const accent = '/dev/disk4s1 on /Volumes/CAFÉ (msdos, local)';
    expect(isFatVolume(accent.normalize('NFC'), '/Volumes/CAFÉ'.normalize('NFD'))).toBe(true);
    expect(isFatVolume(mounts, '/Volumes/OLDER')).toBe(false);
    expect(isFatVolume(mounts, '/Users/dancer')).toBe(false);
    expect(isFatVolume('', '/Volumes/OLD')).toBe(false); // the format isn't known
  });

  it('keeps only warnings and errors from the JSON log, newest first', () => {
    const log = [
      JSON.stringify({ level: 30, time: 't1', msg: 'info' }),
      JSON.stringify({ level: 40, time: 't2', msg: 'warned' }),
      'not json',
      JSON.stringify({ level: 50, time: 't3', msg: 'failed', err: 'boom' }),
    ].join('\n');
    expect(tailLog(log)).toEqual([
      { time: 't3', level: 'error', msg: 'failed: boom' },
      { time: 't2', level: 'warn', msg: 'warned' },
    ]);
  });
});
