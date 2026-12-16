# Listing fixtures (synthetic)

Made-up output of the listing tools, for `tests/unit/listing-parsers.test.ts` (COL-2, COL-3). Nothing here comes
from a real account: names, IDs, captions and URLs are invented (`*.example.invalid`, `Fake…`, `UCfake…`).

- `youtube-liked.json`: `yt-dlp -J --flat-playlist` of a playlist, with a private, a deleted, a duplicate, a nested
  tab and a malformed entry.
- `youtube-playlists.json`: `yt-dlp -J --flat-playlist https://www.youtube.com/feed/playlists`.
- `gallery-dl-saved.txt`: `gallery-dl -N <template>` lines (see `GALLERY_DL_TEMPLATE`): a reel, a three-slide post
  with a photo in the middle, a photo post, a reel without caption, plus a log line and two broken lines. Regenerate
  by hand if the template changes (bump `GALLERY_DL_MARKER`).
