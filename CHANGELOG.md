# Changelog

All notable changes, newest first. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
SemVer (see `docs/process.md` § 7). Each release is a git tag `vX.Y.Z`.

## [1.18.1] - 2026-12-31

### Fixed

- A restore says when the drive can't read a file, also when the Trash has another file of the same video. Before, it could
  take that other one for it and say nothing (BAK-4).
- A backup no longer writes a file that belongs in the Trash over another file of the same video on the drive, which may be
  the only copy. This could happen after a restore that couldn't move the file to the Trash, or that left a copy of it
  behind (BAK-6).

## [1.18.0] - 2026-12-30

### Changed

- A video that has its whole file no longer stays on "Shrinking" for good after a restore, or after a cut that failed or
  was cut short. It becomes ready and plays, and the app makes the thumbnail or preview it lacks. Videos that are stuck
  already are put right when the app starts (SHR-4).
- A cut that stopped and runs again, for example after a deploy or a Retry, goes on where it was. Before, it made the finished
  clips a second time. A finished clip that you changed or deleted meanwhile stays as you left it. A clip that couldn't
  be finished says "Error" until you retry the cut. A cut that began before this version still makes its finished clips
  a second time if it runs again (CLP-2).

## [1.17.0] - 2026-12-30

### Changed

- "Keep as link only" can't be chosen while the app works with the video's file: while it shrinks it, makes its thumbnail or
  preview, or cuts it into clips, or while that work waits in the Queue. Before, the file was moved away under that work,
  which failed and left the video with an error (LNK-5).

## [1.16.0] - 2026-12-29

### Changed

- The Trash page also shows video files that belong to no video the app knows, under "Files without a video". A restore can
  leave one, and until now it took up room without being shown. The app doesn't know which video each is from, and it may
  be the only copy, so it never goes by itself (CLP-4).
- "Add to the library" makes such a file a new video, as it is, without a link, categories or other details. "Empty now"
  deletes these files too, after saying how many there are. When the library is empty, the page says to restore your
  backup first, and asks before it adds one (CLP-4).

## [1.15.0] - 2026-12-29

### Changed

- A restore no longer replaces a video that you downloaded again after the backup, also when the backup's database is
  damaged and the app uses the `video.json` files instead. The newer file stays the video's, and the older one goes to
  the Trash (BAK-4).
- After a restore from the backup's database, an item in the Trash only gets its own file, by its size. Another file of
  the same video gets an item of its own, with 30 days. Until now the older item could take the newer file and stop
  waiting for its own, and 30 days later a backup could delete that one from its drive, the only copy (BAK-4).
- After restoring a backup made before 1.7.2, a video can show twice in the Trash, once with its file and once without.
  No file is lost.

## [1.14.4] - 2026-12-29

### Fixed

- When the Mac falls asleep or goes silent while the phone is updating its offline copies, the phone now notices within
  about a minute. It stops, says so on the Offline page, and tries again when the Mac is back. Until now
  "Downloading …" could stay there and no other update started. A slow download still goes on while the Mac answers
  (OFF-4).

## [1.14.3] - 2026-12-29

### Fixed

- "Keep offline" for several videos at once now says how many it really keeps. It also counted the linked videos, which
  can't be kept offline (OFF-2).

## [1.14.2] - 2026-12-29

### Fixed

- Closing the app while an offline copy was downloading could leave its picture and preview on the phone for good. The
  phone now deletes such files the next time it updates its copies, once they are a day old (OFF-4).
- With the app open in two tabs, a download that failed in one could delete the files of a copy that the other had just
  finished. The video was in the list and didn't play (OFF-4).

## [1.14.1] - 2026-12-29

### Fixed

- An offline copy you remove while the phone is updating it stays removed. It could come back in the list without its
  video, and then not play (OFF-4).
- The space an offline copy uses is right again. It grew each time the video's picture or preview changed. A size that is
  too big now is corrected the next time the phone updates that copy (OFF-5).

## [1.14.0] - 2026-12-29

### Changed

- When the Mac is on but its app isn't running, the phone now opens the stored app with your offline videos, as it does
  without a connection. Until now it could show an empty page instead (OFF-3).

## [1.13.0] - 2026-12-29

### Changed

- The app now asks the phone to protect your offline copies from its automatic cleanup each time you open it, until the
  phone says yes. Until now it asked only when you turned "Keep offline copies on this device" on by hand. On a phone
  that is on from the start, so it never asked. The phone can still say no: the Offline page shows its answer (OFF-5).

## [1.12.0] - 2026-12-29

### Changed

- When one video can't be copied to the phone, the videos after it are copied anyway. Until now the update stopped at the
  first one that failed, every time. The Offline page then says "Some offline copies couldn't be updated; they'll be
  tried again" (OFF-4).
- A finished offline copy shows on the Offline page, and gets its Offline badge, at once. Until now it waited until the
  whole update ended (OFF-4).
- A change you make on the phone while its offline copies are updating is no longer left for the next update when the
  one running fails, unless the Mac can't be reached (OFF-4).
- When the Mac stops answering during an update, the Offline page says that the update didn't work. Sometimes it said
  that everything was up to date (OFF-4).

### Fixed

- When an offline copy can't be updated, it keeps the picture and preview it had. It could lose them until a later update
  worked (OFF-4).

## [1.11.0] - 2026-12-28

### Changed

- When the app's database is lost and you restore it from a backup, a video that was a link only in the backup, and that
  you had downloaded again after it, keeps the newer file and plays. The older file stays in the Trash. Until now the
  restore wrote the older file over the newer one, or hid the newer one, and "Restore" or "Empty now" in the Trash then
  removed it without a word. When the backup's own database is damaged too, the older file still replaces the newer one
  (BAK-4). If the drive can't read the older file, Settings says so, and no backup starts until you
  choose your backup drive again, so that you can try to copy the file from it first.
- A new download, or another file restored from the Trash, never replaces a file of the same video that is in the Trash.
  That could happen when an earlier restore had left that file outside the Trash's folder (CLP-4).
- When Restore in the Trash doesn't work, the page now says why (CLP-4).

## [1.10.0] - 2026-12-28

### Changed

- When a download failed and you download the video again, the failed one leaves the Queue. Until now it stayed, and its
  Retry wrote over the good file, or marked the video as an error so that it didn't play. If such an old failure is still
  in your Queue, Retry now leaves the file as it is, makes the video play again and takes the failure away (LNK-5).

## [1.9.0] - 2026-12-28

### Changed

- When a file in the Trash can't be restored because its video has another file, or is getting one, its item has no
  Restore button and says to choose "Keep as link only" on the video first. Until now Restore deleted the file in the
  Trash for good, without a word (CLP-4).
- A file in the Trash isn't deleted after its 30 days while its video is getting a new one. If that download fails, the
  30 days start again (CLP-4).
- Once a file is restored from the Trash, a failed download of its video leaves the Queue. Until now Retry wrote over the
  restored file (CLP-4).

### Fixed

- A library rebuilt from the `video.json` files uses the file that is still in the Trash folder of this Mac when the
  backup drive can't read its copy. Before, the file was listed as not restored and stayed in a folder that the Trash
  didn't show. The same after a restore from the database, when the item's number had gone to another video's file
  (BAK-4.13).

## [1.8.0] - 2026-12-28

### Changed

- An item in the Trash whose file isn't on this Mac says so and has no Restore button. That happens after a restore from
  a drive that couldn't read the file or never had it. Until now Restore took the item away and marked the video as
  missing its file. The video's page says it too, with its Download button (CLP-4).
- Such an item doesn't leave the Trash after 30 days, because the only copy of the file may be on a backup drive. If a
  drive has it, it stays there until you press "Empty now", which first says how many files that is, or until
  the video has a file again: the next backup then replaces the old one. If you deleted the video too, the file stays
  there until the video leaves the Trash (CLP-4, BAK-6).
- When a restore brings back a deleted video, or a file in the Trash, whose 30 days are over, they start again. Until
  now the app deleted it at once, and the next backup deleted it from the drive (CLP-4).
- An older item without its file no longer keeps a newer file of the same video in the backups after you delete that one
  for good (BAK-6).
- A restore that fails leaves the files that were already in the library's folder as they were. Until now the backup's
  copies had already replaced them (BAK-4).

### Fixed

- "Keep as link only" that fails, for example over a file locked in Finder, no longer leaves an item without its file in
  the Trash (LNK-5).
- An item with a file that can't be deleted, for example one locked in Finder, no longer keeps the others in the Trash.
  It stays there whole until you unlock the file, and so do the other files of a deleted video (CLP-4).

## [1.7.2] - 2026-12-28

### Fixed

- After a restore, putting a file back from the Trash no longer gives a video another video's file, and emptying the
  item no longer deletes that file. When only the library's database was lost, the Trash folder still on this Mac may
  hold another video's file under the same number. The restore now tells them apart by their size and leaves the other
  file alone (BAK-6.3).

## [1.7.1] - 2026-12-26

### Fixed

- A library rebuilt from the `video.json` files keeps the Trash entry of a video kept as a link only also when the
  backup drive can't read that video's file, or never had it. Before, the entry was lost, and with it the only way to
  delete the file for good: it stayed in the backups, on every drive. Now emptying the entry removes it from them, and
  Put back says that the file is missing, as after a restore from the database (BAK-6.3).
- After a restore, the next backup writes again the drive's unreadable copy of a file that was still in the library's
  folder, also when that file is locked in Finder. Before, the backup skipped it, because a locked file keeps its old
  date, and the drive's bad copy stayed (BAK-4.13).
- A restore uses the file that is still in the Trash folder of this Mac, instead of listing it as not restored, also
  when its video was missing an older file that you had asked back from the Trash. The drive's unreadable copy is then
  written again once you put the file back (BAK-4.13).

## [1.7.0] - 2026-12-25

### Changed

- A phone keeps its offline copy of a video whose file the Mac no longer has: a restore couldn't read it, its
  download or shrink failed, or the file is being made again. Until now the phone removed that copy at its next sync,
  and it could be the last copy of the video (OFF-2, OFF-4).
- A phone now removes a copy only when the Mac says that you deleted the video, stopped keeping it offline (the
  switch, or it left the first videos of the practice list) or made it a link only, or when you remove it on that
  phone. So the copies also stay while the Mac's library doesn't know their videos, as with a new, empty library
  before a restore; until now such a library emptied the phones. After restoring an older backup, copies of videos it
  didn't have stay on the phone until you remove them there.
- A video whose file the Mac is missing keeps its copies on the phones even when it's no longer marked Keep offline,
  until you remove the copy on the phone or put the video in the Trash.
- Remove on the Offline page asks the Mac whether the video is still kept for the practice list, instead of going by
  what the phone stored at its last sync (OFF-5).
- A phone gets all this the first time it opens the app while connected after the update.

## [1.6.3] - 2026-12-25

### Fixed

- A library rebuilt from the `video.json` files puts the file of a video kept as a link only back in the Trash, as a
  restore from the database does. Before, the video came back with its file, as if it had never been kept as a link.
  The video's `video.json` now says that its file is in the Trash and since when, so this works for backups made
  from this version on.
- A library rebuilt from a drive that never had a file you put in a video's folder still knows that the file is only
  missing, so the next backup to the drive that has it doesn't remove it. The video's `video.json` now names such
  files.
- When only the library's database was lost and the Trash on this Mac still has a video's file, a restore from the
  database of a backup whose drive can't read its copy uses the one in the Trash: it no longer lists the file as not
  restored, and once you put it back the next backup writes the drive's copy again. A rebuild from the `video.json`
  files doesn't do this yet.

## [1.6.2] - 2026-12-25

### Fixed

- After a restore from a drive that couldn't read a video's file, the next backup now writes the good file to the drive
  again also when that file had gone back to the Trash and you put it back. Until now the drive kept its unreadable copy
  and the backup said all was well (BAK-4).
- A restore that worked no longer answers with an error when one file of the library is locked in Finder; the list of
  the files the drive couldn't read is shown as it should (BAK-4).
- Emptying the Trash no longer leaves a copy of a file kept as a link only in the library and in every later backup,
  when a download was waiting or running, or a shrink had failed (BAK-6).
- When a library is rebuilt from the `video.json` files and the drive can't read some other file of a video's folder, a
  video file you had deleted for good no longer stays in your other backups (BAK-6).

## [1.6.1] - 2026-12-24

### Fixed

- On a computer or tablet, the menu at the top now shows all its links: "Diagnostics" was cut off, and the language
  buttons could end up one above the other.
- The text on the red badges (a video that failed, a list that was deleted) is now dark, so it can be read.

## [1.6.0] - 2026-12-24

### Changed

- When a video has lost its file (a restore couldn't read it, or its shrinking failed), putting its original in the Inbox
  again, or uploading it from a phone, gives the file back to that same video, with its details, markers and loops. Until
  now it was taken for a duplicate and the video stayed without its file. A video in the trash gets its file back too and
  stays there (ADD-5, ADD-7, PHN-2).
- The Inbox page no longer offers to remove an original whose video has no file. It says "Kept: its video has no file",
  and "Use this file" gives the file to that video (ADD-6).
- If a clip has no file and the longer video it was cut from was deleted for good, the longer video's file is imported as
  a new video, so you can cut the clip again; "Use this file" does the same (ADD-5, ADD-6).
- If a file can't be taken in (for example, the Mac's disk is full), it stays in the Inbox and is tried again
  every 5 minutes (ADD-5).

## [1.5.0] - 2026-12-23

### Changed

- When the backup drive can't read one video, thumbnail or preview, a restore no longer fails as a whole: everything else
  is restored, and Settings lists the files that are missing. A video without its file stays in the library with its
  details; if it has a link, its page has a button to download it again. Missing thumbnails and previews are made again
  (BAK-4).
- A backup no longer removes a file only because the library is missing it, so a file that couldn't be read stays on the
  drive (BAK-6).

### Fixed

- A library restored from a backup no longer gets stuck when its first backup to a drive with an old, empty backup is cut
  short (BAK-6).
- After a restore, the file of a video kept as a link only is in the Trash again: it can be put back, and once it's
  deleted there it also leaves the library and the backup (BAK-6).

## [1.4.0] - 2026-12-22

### Added

- When a backup's database is damaged and the library is rebuilt from the `video.json` files, one damaged `video.json` no
  longer stops the whole restore: the other videos are restored, and Settings lists the ones left out and how to add
  them again (BAK-4).

### Changed

- A library restored from an old backup no longer writes over a newer backup of it on another drive: that one stays as
  it is and Settings says why (BAK-6).
- After restoring a backup made before 1.3.0, the library's other drives are recognised (BAK-6).
- Unplugging the drive in the middle of a backup never leaves half a file there (BAK-3).
- A restore that fails removes the files it had copied (BAK-4).
- The looser comparison of times that FAT32 drives need is used only on drives that really are FAT32 (BAK-2).

## [1.3.1] - 2026-12-22

### Fixed

- On a backup drive formatted as FAT32, a backup no longer copies some files again every time, nor all of them after the
  clocks change (BAK-2).
- The number of files removed from a backup no longer includes hidden files that macOS adds to FAT32 and exFAT drives
  (BAK-2).

## [1.3.0] - 2026-12-22

### Added

- An empty library that finds a backup on the drive you choose offers to restore it, with one button (BAK-4).

### Changed

- A backup is safe from other libraries. Before, choosing the backup drive on a new Mac, or in another library, removed
  the videos of the backup that was there. Now that backup is left alone and Settings says why (BAK-6).
- A backup only loses the videos you deleted for good in its own library (BAK-6).
- A restored library goes on with the backup it came from, and the old Mac can't use that backup any more. Restoring no
  longer chooses the backup drive: if you hadn't chosen it before, choose it in Settings (BAK-4).

## [1.2.1] - 2026-12-19

### Changed

- Nothing looks different. Behind the scenes, every colour of the app now comes from one named set, and its spacing
  from one scale, both written down in `docs/design.md`, so new screens match the old ones.

## [1.2.0] - 2026-12-17

### Changed

- The app starts again after the Mac restarts. Its background service now writes its own output to
  `~/Library/Logs/Dance Library` instead of the library's `logs` folder: after a restart, macOS no longer let it
  reopen those files in `~/Movies`, so the app didn't start (MAC-1). The app's own log stays in the library. The old
  `service.out.log` and `service.err.log` in the library's `logs` folder are no longer used; you can delete them.

## [1.1.1] - 2026-12-17

### Fixed

- A video's page no longer jumps a moment after it opens. The player now has the video's shape from the start,
  so a quick click or tap (for example on "Move to trash") lands where you aimed.

## [1.1.0] - 2026-12-16

### Added

- Diagnostics shows which version is running on the Mac and on this device, and offers to reload when a phone still
  has an older one (MAC-3).
- Updates now come as numbered releases. If one misbehaves, `/dl-rollback` goes back to the previous release, after
  asking you about the library database when needed.

### Changed

- The Instagram collections sync skill is now `/dl-sync-instagram-collections`. All project skills start with
  `/dl-`, so typing `/dl-` lists them.

## [1.0.0] - 2026-12-16

The app as built in phases 1–3 (tag `v1.0.0`, deployed before versions existed).

### Added

- Project scaffolding: requirements v2 + linked videos (LNK), specs per area, ADRs 0001–0005, test strategy,
  traceability check, strict TypeScript, ESLint, Prettier, Vitest and Playwright.
- Core library (step 1): add YouTube/Instagram/TikTok/Facebook links as downloads or links only, playlists,
  duplicate detection by source ID, chapters as markers; Inbox import with originals kept until confirmed; shrinking
  to 720p H.264/AAC (≤ 60 fps, never enlarged, orientation kept); background queues with pause/resume/retry;
  categories with nested values, tags, details, bulk edit; library grid with filters, search, sort and New view;
  link ↔ download switching; JSON sidecar per video; Diagnostics page.
- Player and practice (step 2): mirror, 0.25–1.5× speed keeping pitch, A/B loops (saved by name), markers, frame
  step, full screen, keyboard shortcuts; one ordered practice list with Play in order; automatic thumbnails, "Use this
  frame", 12-frame picker, small silent hover previews with a custom start and length.
- Clips and trash (step 3): clip editor with several parts, frame-exact cuts that keep metadata and shift markers,
  original to the trash, clips take its place in the practice list; app trash with days left, restore, automatic
  purge after 30 days and "Empty now".
- Backup, language and Mac (step 4): pick a backup drive once, automatic incremental backups when it is plugged in,
  "Back up now", 7-day warning, readable backup folder, restore from Settings or `scripts/restore.ts`; English/Spanish
  with an automatic mode; localhost-only server; login item scripts (not installed); weekly yt-dlp update.
- Live yt-dlp test (`npm run test:live`), traceability matrix (`docs/traceability.md`), README sections for start at
  login and restore.
- Collections (phase 2): browse your YouTube Liked videos, Watch later, playlists and channels, and Instagram Saved,
  saved collections (pasted once) and accounts, inside the app. Status per item (Downloaded / Linked / In queue / Not
  in library), "Not in library" filter, "New since last visit", download or add as link one, a selection or all,
  remembered tags and categories, account ↔ teacher links, YouTube preview in the app. Uses your Chrome sign-in (one
  Keychain prompt per session, kept in memory, no passwords). Instagram is slow on purpose and stops all Instagram
  work at the first verification check until you resume. gallery-dl is in Diagnostics and the weekly update.
- Phones (phase 3): open the app on both phones through Tailscale, without a password (PHN-1); upload videos from the
  phone with progress, resuming after a dropped connection (PHN-2); touch controls and press-and-hold previews
  (PHN-3); install it on the home screen (OFF-1); keep videos offline, by hand or the top of the practice list
  (OFF-2), and practise with them offline (OFF-3), with copies that update when you're back online (OFF-4) and a
  storage view (OFF-5).
