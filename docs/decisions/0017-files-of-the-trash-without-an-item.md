# 0017 — Whose file it is in the Trash, after a restore

- **Status:** accepted · 2026-12-29 (BAK-4, CLP-4; issues #139, #142 and #144). The sizes are built in 1.15.0, the list on
  the Trash page in 1.16.0. What is left on purpose of #166 was added in 1.18.1.

## Context

The Trash keeps the file of a video kept as a link only in `.trash/<number>/`. Only the database says whose number it is.
When the database is lost and a backup is restored, only a file's size and time say whose it is. So a restore could:

- give an item another file of its video, after which the item's own file, only on another drive, was deleted from there;
- leave a file in a folder that no item has, which the app never showed or deleted.

## Decision

- **The app doesn't guess, and shows what it doesn't know.** A folder without an item is listed on the Trash page, and the
  user adds the file to the library or deletes it. The list is read from the disk each time and nothing about it is stored,
  so it can't go out of date: not after a rollback, nor with an older database.
- **When a size doesn't match, both are kept.** A restored file goes to the item with its size, or gets an item of its own.
  It doesn't matter then if it was the size that was wrong, as in a backup made before 1.7.2: the video shows twice and
  nothing is lost. The same rule says whose folder of the trash was found, and whose file lies in a video's own folder. There
  a file whose size no item has goes to the newest item, if that one has no file: only a restore of an earlier version
  leaves such a file, and before 1.7.2 the size could be wrong. A file that its item already has isn't added again, and
  the restore deletes the copy it made of it.
- **These files never go by themselves,** because each may be an only copy.

## Alternatives

- **A note in each folder with its video's ID:** built in #141 and taken out. It says "this folder is that video's",
  which stops being true when an older release or an older database uses the folder for something else.
- **A lasting record of the content** (a fingerprint of each trashed file, in the database and in its `video.json`): it
  can't go out of date, because it describes the file and not the folder, and an older release that rewrites the
  `video.json` simply drops it. It would name the video of most of these files. It needs a migration, reading every
  trashed file once, a new optional field in `video.json`, and rules for the files without a record: everything
  trashed before, or by an older release. That's many states for a list that should nearly always be empty. If such files
  turn out to be common, it can be added on top of this decision without undoing it.
- **Matching more files by size and time:** each match added so far opened new cases in review (#137, #141, #147).
- **Doing nothing:** the first problem loses a file, and the second hides one for good.

## Consequences

- No migration, and no change to the backup's format or to `video.json`. After a rollback the older release doesn't show
  these files and doesn't touch them, as before.
- Left on purpose, because the cure is bigger than the harm:
  - a file deleted for good can stay on a drive while an older file of its video still waits in the Trash: it takes up room;
  - two different files of exactly the same size can't be told apart, and an item that already pointed at another
    video's file keeps it;
  - a drive keeps its unreadable copy if the database is lost twice in a row and the second restore is from another drive;
  - a rebuild from the `video.json` files, which don't have the size, can still give an item another file of its video;
  - a copy of an older trashed file in the video's own folder, left by a restore before 1.15.0 or by a later one that
    couldn't delete it, passes for a newer download (BAK-4.21) if the database is lost again, and the video comes back with
    its older file. No file is lost. A search for such copies was built in #164 and taken out after its fourth review,
    because each fix opened another gap;
  - a deleted video's own folder that refuses to go takes up room, and only the log names it.
