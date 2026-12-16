# Backup format v1 fixture

A text-only copy of a version-1 backup folder, used by `tests/integration/backup.test.ts` (BAK-4) to make sure
backups written by older versions can always be restored. It has no `library.sqlite`, so restore rebuilds the library
from the `video.json` files. The test generates `video.mp4` for `fixturevid01` at run time (no binaries in git).

Never edit this fixture to make a test pass: add a new `backup-vN` fixture when the format changes.
