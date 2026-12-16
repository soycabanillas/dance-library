# Spec — Your YouTube and Instagram collections (COL)

Phase 2. Tool choices and what was checked live: ADR 0006 (sign-in), ADR 0007 (YouTube), ADR 0008 (Instagram),
ADR 0009 (syncing Instagram collection names with a Claude Code skill).

Words used below:

- **Collection:** a list of videos on a site, such as a YouTube playlist, Liked videos, Watch later or a channel, or
  Instagram's Saved, a saved collection or an account.
- **Item:** one video in a collection. A multi-video Instagram post gives one item per video.
- **Sign-in:** the cookies that keep you signed in to YouTube or Instagram in your Mac browser.

### COL-1 — Sign-in from the Mac browser

- The browser and profile are set in Settings › Collections. The default is Chrome, profile `Default`.
  - Chrome, Brave, Edge, Chromium and Vivaldi: the app reads the sign-in itself (see below).
  - Firefox and Safari: the download tools read the browser themselves (`--cookies-from-browser`) on each run.
- **One Keychain prompt per session.** To read a Chromium browser's sign-in, the app copies the browser's cookie
  database to a private temp folder. It then asks macOS for the browser's "Safe Storage" key with
  `/usr/bin/security`, and macOS shows a Keychain prompt that you answer. The app decrypts only the cookies of
  `youtube.com`, `google.com` and `instagram.com` and keeps them **in memory only**. The copied database is deleted
  right away.
- **Forgetting:** the in-memory sign-in is forgotten 60 minutes after it was last used (Settings), on "Forget sign-in
  now", and when the app restarts. The next use reads it again, with a new prompt.
- **Passing it to tools:** each yt-dlp or gallery-dl run gets one site's cookies in a temp file (mode 0600, in a
  0700 folder in the system temp folder). The file is deleted when the tool exits, even if it fails, and any leftovers
  are removed when the app starts.
- Cookies are **never** written to the database, sidecars, backups, logs, job payloads or error messages. The app
  never asks for, receives or stores a password, and has no password field anywhere.
- **Status per site** (Collections page): Signed in, Signed out, Not checked yet, or Not allowed.
  - YouTube counts as signed in when `SAPISID` (or `__Secure-3PAPISID`) and `LOGIN_INFO` are present.
  - Instagram counts as signed in when `sessionid` is present.
- **Signed out:** a refresh that needs the sign-in stops with "You're signed out of <site> in <browser>. Sign in
  there, then press Refresh."
- **Not allowed:** if the Keychain prompt is denied, or not answered within 2 minutes, the action stops with "Dance
  Library couldn't read <browser>'s sign-in. Allow it in the macOS prompt, then try again."
- **When the sign-in is used:**
  - for every collection listing;
  - for every Instagram link that is resolved or downloaded (setting "Use my Instagram sign-in for Instagram links",
    on by default);
  - for YouTube only when yt-dlp reports that the video is private, age-restricted or members-only. The job then
    retries once with the sign-in. YouTube's "confirm you're not a bot" check is not retried with your account.

### COL-2 — YouTube collections

- **YouTube › Find my playlists** lists `https://www.youtube.com/feed/playlists` with the sign-in. It adds one
  collection per playlist, plus **Liked videos** (`LL`) and **Watch later** (`WL`), which are always present. Existing
  collections keep their items, choices and visit times.
- **Paste a page** (the "Add a collection" box):
  - A playlist link (`/playlist?list=…`, or a watch link with `list=`) adds that playlist.
  - A channel link (`/@handle`, `/channel/…`, `/c/…` or `/user/…`, with or without a tab) adds the channel. Its
    listing reads the Videos tab and then the Shorts tab.
- Pasting a page that's already a collection opens it instead of adding it twice.
- Listings use the sign-in, so private playlists and your own private videos work.
- Entries that YouTube shows as "[Private video]" or "[Deleted video]" (other people's unavailable videos) are
  skipped.

### COL-3 — Instagram collections

- **Saved** (all saved posts) is always in the list.
- **Saved collection:** pasting `instagram.com/<you>/saved/<name>/<id>/` adds a collection named after the link,
  with dashes shown as spaces. You can rename it. Instagram's web API no longer offers the list of collection names:
  the live check on 2026-12-16 got 404 (ADR 0008). The sync (COL-12) adds all of them at once, with their Instagram
  names.
- **Removing a saved collection** from the app hides it, whether it was pasted or synced, so a later sync doesn't
  bring it back. Pasting its link shows it again, with its items. Other pasted lists are deleted.
- **Account:** pasting `instagram.com/<username>/` (or its `/reels/` page) adds the account. It lists the account's
  newest 300 posts, newest first.
- **Videos only:** photos are not listed.
- **Multi-video posts:** a post with several videos gives one item per video, labelled with its slide, for example
  "2/3".
  - The item key is `instagram:<shortcode of that video>`. yt-dlp gives the same key, so items match videos added
    from the Add page (LNK-6).
  - The item link is `https://www.instagram.com/p/<post>/?img_index=<slide>`. A post with one slide links to
    `/reel/<code>/` or `/p/<code>/`.
  - Resolving or downloading an `img_index` link asks yt-dlp for that one entry (`--playlist-items <slide>`).

### COL-4 — Grid, status, filter and "New since last visit"

- **The Collections page** lists every collection with its name, site, number of items, "N new", "N not in library"
  and when it was last refreshed.
- **A collection's page** shows a grid. Each card has a thumbnail, a title, the length (when known) and the author.
  - **Thumbnail:** fetched and cached by the app, so Instagram's image links keep working.
  - **Title:** the YouTube title. On Instagram, the first line of the caption (up to 100 characters), otherwise
    "Video by @user".
- **Status:** every item has one of the four statuses in COL-11.
- **Filter:** All or Not in library, each with its count.
- **"New since last visit"** badge: the item was first seen after your previous visit ended.
  - Opening a collection is a visit. Opening it again less than 30 minutes after the last time continues the same
    visit, so reloading keeps the badges.
  - The first visit shows no badges.
  - Items found by a Refresh during a visit are new.
- **Order:** as on the site (playlist order; newest saved first on Instagram).
- **Items gone from the site:** hidden after a refresh that read the whole collection. They're kept when a refresh
  stops early.

### COL-5 — Preview

- **YouTube:** "Preview" plays the video inside the app (embedded `youtube-nocookie.com` player) in a dialog with
  Download and Add as link.
- **Instagram:** "Preview" is a link that opens the post in a new browser tab, at the right slide for multi-video
  posts.

### COL-6 — Download one, a selection or all not in library

- Download one item (button on its card), the selected items ("Download selected"), or every item whose status is
  Not in library ("Download all not in library").
- Each new item becomes a `resolve` job, then download and shrinking, exactly as in phase 1 (ADD-3, ADD-4, SHR).
- Items already downloaded or in the queue are skipped. Linked items are upgraded (COL-11).
- The result says how many were queued, upgraded and skipped.

### COL-7 — Pre-fill tags and categories

- Before downloading or adding as links you can:
  - tick "Add the tag '<collection name>'";
  - choose category values (for example Dance style › Lindy Hop, Video type › Class).
- **What gets them:** every video the action creates or upgrades. Videos the action skips are left as they are.
- **Remember for this collection:** saves the choices, so the collection opens with them selected next time.
  Unticking it forgets them.

### COL-8 — Link an account to a teacher

- A collection's page lists the accounts its items come from: a YouTube channel or an Instagram account.
- Each account can be linked to a Teacher / artist value, either an existing one or a new name.
- **From then on**, every new video from that account gets the teacher, wherever it's added from: collections or the
  Add page.
- **Existing videos:** linking offers "Also add to N videos already in the library". This matches the stored source
  account, or for older videos without one, the same site and channel or account name.
- **Unlinking** stops future automatic tagging. Existing videos keep the value.
- **How accounts are identified:**
  - YouTube: the channel ID (`UC…`), shown with the channel name.
  - Instagram: the lower-case username, shown as `@username`.
- Settings › Collections lists every link, each with Remove.

### COL-9 — Saved lists and Refresh

- Collections and their items are stored in the library database. Opening a collection shows the stored items
  without any network request.
- **Refresh** queues a listing job on the network queue (ADD-4). The page shows "Refreshing…", then the new items
  and the time of the last refresh.
- A collection that was never refreshed is refreshed when it's added by pasting, and the first time it's opened.
  Collections added by the sync (COL-12) are listed only when you first open them.
- Instagram listings store items as they arrive, so a stopped listing keeps what it read.

### COL-10 — Careful with Instagram

- **Listing:** gallery-dl waits 8–15 s between requests to Instagram. Both numbers are in Settings.
- **Resolving and downloading:** Instagram jobs on the network queue start at least 45 s apart (Setting; ×1–1.5 at
  random), and yt-dlp waits 3 s between its own requests.
- **No retries:** gallery-dl runs with retries off.
- **Stop:** when Instagram answers with any of these, the app stops all Instagram work:
  - a verification challenge or checkpoint;
  - "please wait" or HTTP 429;
  - a redirect to the login page.
- **What stopping does:**
  - The running job fails and is not retried.
  - Waiting Instagram jobs are paused, and new ones are paused as soon as they're picked.
  - Instagram refreshes are refused.
  - A banner on the Collections and Queue pages says what happened and what to do: verify the account in the
    browser, wait a while, or sign in again.
- **Resume Instagram** clears the stop and resumes the jobs it paused. Nothing is retried automatically.
- YouTube work is not affected.

### COL-11 — Add as link, and status per item

- **Add as link** works for one item, a selection or "all not in library". It creates linked videos (LNK-1) with the
  source metadata, YouTube chapters as markers, and the pre-fill (COL-7).
- **Status per item**, matched by source key (LNK-6):
  - **Downloaded:** a library video with a file.
  - **Linked:** a link-only video with no download waiting.
  - **In queue:** a resolve or download job for it is waiting, running or paused, or its video is being downloaded
    or shrunk.
  - **Not in library:** no video, or only one in the app trash. A failed attempt shows its error.
- **Download on a Linked item** upgrades that video (LNK-5). It keeps the same video, metadata and markers, and no
  second video is created.
- **Items whose video is in the app trash:** Download or Add as link restores the video first, then downloads it if
  you asked for a download.

### COL-12 — Sync your Instagram saved collections

- **Why a skill:** the app can't read the names of your saved collections (COL-3, ADR 0008), and reading them from
  Instagram's web app inside the app was rejected (ADR 0009). The project skill **dl-sync-instagram-collections**
  (`.claude/skills/dl-sync-instagram-collections/SKILL.md`), run in Claude Code, reads them with Claude in Chrome in your
  real Chrome and sends them to the app.
- **What the skill does:**
  1. Checks that the app answers and that Instagram work isn't stopped (`GET /api/instagram`, COL-10). If it's
     stopped, it doesn't open Instagram.
  2. Asks you to confirm the Chrome profile and that you're signed in to Instagram.
  3. Opens its own tab, finds your username, and opens `instagram.com/<you>/saved/`. It waits at least 5 s between
     page loads.
  4. **Collects in one pass** with `collect-saved.js`. The collector runs on the page in the background: it scrolls
     slowly to the end (6 s per step), then reads each collection's name and link from the top. Each run of the
     script returns its status at once, and the skill asks for the status every 5 s with a one-line snippet. Running
     the script again never starts a second pass on the same page.
  5. **Reads the result in slices and checks it.** The result stays on the page until it has been read and checked,
     so a retry never scrolls again. Why: Claude in Chrome's `javascript_tool` doesn't wait for a Promise (it prints
     `{}`) and cuts its output at about 1,000 characters.
     - The status, and each slice of the list, are returned synchronously as JSON of at most 800 bytes of UTF-8 (so
       at most 800 characters).
     - The status gives the number of slices and the SHA-256 of the whole list (written in groups of 8 hex digits).
     - Each slice carries its own check value (FNV-1a).
     - `scripts/instagram-sync-assemble.ts` puts the slices back together. It names any slice whose check value
       doesn't match, and compares the SHA-256 of the result with the page's.
     - On a mismatch, the skill reads those slices (or all of them) again from the page. After a second mismatch it
       stops and tells you.
     - If the output limit turns out to be lower, `reslice(<characters>)` cuts the same list into smaller slices.
  6. **Read only:** it only loads pages and scrolls. It never likes, saves, unsaves, follows, comments or changes
     anything.
  7. **Stops at once** on a verification check, a "try again later" or rate-limit message, or a login page, also
     when one shows up while the collector is running. It sends nothing to the app and tells you.
  8. Once the list is checked, it clears the result from the page, closes its tab, sends the list to the app, and
     reports the names added, renamed, gone and back.
- **The endpoint:** `POST /api/collections/instagram-sync` with
  `{ "complete": true, "collections": [{ "url": "https://www.instagram.com/<you>/saved/<slug>/<id>/", "name": "…" }] }`.
  - Each `url` must be a saved-collection link (COL-3), with 0 to 500 collections, names of 1 to 200 characters,
    and no ID twice. Otherwise the answer is 400 and nothing changes.
  - `complete: true` says the list is your whole Saved page; only then are missing collections marked gone. The skill
    sends `false` when it couldn't reach the end of the page. A complete list with no collections is refused, because
    most likely the page didn't load.
  - It never calls Instagram and needs no sign-in.
- **Matching** is by the Instagram collection ID (the number in the link). It covers every saved collection already
  in the app, pasted or synced, shown or removed.
- **New collections** are added with their Instagram name. They are **not listed** right away: like any collection
  never listed, each is listed the first time you open it (COL-9). A sync itself makes no request to Instagram.
- **Renamed on Instagram:** the name and the link are updated. A name you gave it in the app wins, unless it equals
  the new Instagram name: then it's dropped, so later renames on Instagram show.
- **Gone from Instagram:** a saved collection that's in the app but missing from a complete list is marked **Gone
  from Instagram**, on the Collections page and on its own page. **Nothing is deleted:** its items, your pre-fill
  choices, its visit times and the videos in your library stay. Remove it yourself if you don't want it.
- **Back:** a gone collection that appears in a later list loses the mark.
- **Kept as they are:** items, pre-fill, visits and refresh state of existing collections. A collection you removed
  stays hidden (COL-3). Saved (all posts) and Instagram accounts are not touched.
- **Answer:** `{ "added": [names], "renamed": [{ "from", "to" }], "gone": [names], "back": [names], "unchanged": n }`.
