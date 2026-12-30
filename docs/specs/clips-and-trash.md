# Spec — Clips and trash (CLP)

<!-- criteria -->

### CLP-1 — Clip editor

- `CLP-1.1` In the clip editor I add one or more parts (start/end), set each end from the current time or by typing,
  nudge each by one frame, and preview a part (plays from its start and stops at its end).
- `CLP-1.2` Parts must have end > start, lie within the video and be at least 0.5 s long;
- `CLP-1.3` overlapping parts are allowed.
- `CLP-1.4` Cutting is frame-exact (re-encode).

### CLP-2 — Each part becomes a video

- `CLP-2.1` Each part becomes a new local video titled "<original title> – part N" (editable before cutting), with
  the original's categories, tags, song, notes, source and recorded date.
- `CLP-2.2` Markers (and saved loops) inside a part move to the clip with their times shifted by the part's start.
- `CLP-2.3` A cut that stopped and runs again goes on where it was: finished parts are kept, not made twice, and the
  unfinished part is cut again in the same video. A finished part that I changed or deleted in the meantime stays as I
  left it, and isn't made again. If I deleted the unfinished part, it's made again as a new video, and the deleted one
  stays in the trash. If the cut failed, the unfinished part says "Error" until I retry. At the next start, a
  part without a file that an earlier cut left on "Shrinking" says "Error" too, and I can delete it. An
  unfinished part whose cut will never run again says "Error" too, for example when the original was deleted for good
  while the cut was paused.

### CLP-3 — Original to trash, practice list

- `CLP-3.1` After cutting, the original goes to the app trash (reason "clipped").
- `CLP-3.2` If the original was in the practice list, its clips take its position, in part order.

### CLP-4 — Trash

- `CLP-4.1` The trash lists each item with its title, reason and days left (30 − whole days since trashed, minimum
  0).
- `CLP-4.2` **Restore** brings the item back (a video returns to the library; a file returns next to its video and
  the video becomes local again). When the video has a file already: CLP-4.9.
- `CLP-4.3` Items older than 30 days are deleted for good automatically (checked at start and every hour), except the
  ones of CLP-4.7 and, while its video is getting a new file, those of CLP-4.9.
- `CLP-4.4` "Empty now" deletes all trash items for good after confirmation.
- `CLP-4.5` Deleting a video (single or bulk) moves it to the trash; it disappears from the grid, filters and practice
  list.
- `CLP-4.6` **Given** a video kept as a link only whose file is no longer on this Mac (a restore couldn't read it, or that
  drive never had it), **then** its item in the trash says so and that, if a backup has the file, it stays there until I
  empty the trash or the video has a file again, and it has no Restore button; asking the server to restore it is
  refused and changes nothing. The other items keep their button, also an older file of the same video that is on this
  Mac. A deleted video always has it, and the missing file of one says that it stays in the backup until the
  deleted video leaves the trash. The video's page says the same instead of sending me to the Trash page, and has
  its Download button: next to it, it says that the next backup then replaces the old file.
- `CLP-4.7` Such an item has no days left and isn't deleted after 30 days, because I couldn't get its file back in that
  time: only "Empty now" deletes it, or deleting its video for good. Once the video has a file again (downloaded, or
  another of its files restored), it's an item like any other, with its 30 days counted from when it was trashed. When a
  restore brings a file back to an item whose 30 days are over, the 30 days start again, together with
  those of the video's other files in the trash. When a restore brings back a deleted video whose 30 days are over,
  its 30 days start again too.
- `CLP-4.8` When the trash has such items, the question of "Empty now" says how many files aren't on this Mac, and that
  the next backups delete them from the drives too.
- `CLP-4.9` A file in the trash whose video has another file, or is getting one (it waits, downloads or is being
  processed), can't be restored: its item has no Restore button and says why, and that "Keep as link only" on the
  video comes first. A phone that still shows the button changes nothing with it: the item, its file and the video's
  file stay as they are. The item's days left count as usual. Once the video is a link only again, it has the button.
  While the video is only getting its file, the item says that this comes after it has it. Meanwhile, the video's page
  doesn't send me to the Trash. While the video is only getting its file, the item isn't deleted after 30 days. If the
  download fails and the 30 days are over, they start again. Once a file is restored, a failed download of its video
  leaves the Queue: tried again, it would write over that file.
- `CLP-4.10` An item with a file that can't be deleted, for example one locked in Finder, stays in the trash whole, and
  the others still go. If it's a deleted video, its files in the trash stay with it.
- `CLP-4.11` A trashed file that lies in its video's own folder goes to its place in the trash before the video gets
  another file (downloaded, imported again or restored from the trash). If it can't be moved, nothing is written over it:
  the download, import or restore fails and says why.
- `CLP-4.12` **Given** a video file in the trash's folder that no item has (a restore left it there, or it couldn't be
  deleted with its item), **then** the Trash page shows it below the items, under "Files without a video", with its size
  and its date. It says that the app doesn't know which video each one is from, and that it may be the only copy. Such a
  file has no days left and isn't deleted after 30 days. Without such files, the page is as before.
- `CLP-4.13` "Add to the library" makes such a file a new video: the same file, not shrunk again, with a new thumbnail and
  preview, the title "Video from the trash" with the file's date, and no link, categories or other details. If the file
  can't be read as a video, or can't be moved, it stays where it is and the page says why.
- `CLP-4.14` "Empty now" deletes those files too, and its question says how many there are. The button works also when they
  are all there is. One that still can't be deleted stays on the page. "Empty now" on a phone with the previous app,
  which doesn't show them, leaves them alone.
- `CLP-4.15` **Given** a library without any videos, also none in the trash, **when** the Trash page shows files without a
  video, **then** it says: "This library is empty. If you have a backup, restore it first: it may know which videos these
  files are from. After adding one here, you can't restore until the library is empty again." "Add to the library" then
  asks before it adds one, and the question of "Empty now" says this too.
