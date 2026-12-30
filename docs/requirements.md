# Dance Library — Requirements

_v2 · approved 16 Dec 2026 · plus section 3.12 (Linked videos, LNK-_) added 16 Dec 2026 · phase 2: COL-11 added and COL-3, COL-4, COL-6 amended 16 Dec 2026 · COL-12 added and COL-3 amended 16 Dec 2026 · phase 3: PHN-1, PHN-2, PHN-3 and OFF-2 detailed 16 Dec 2026 (see `docs/history/progress-log-phases-1-3.md`) · from 1.0.0 on, changes are listed in § 12 (see `docs/process.md`)_

> Source of truth for what the app does. Change this file (and the matching `docs/specs/*.md`) **before** changing code.

A personal app for collecting, organizing and practicing with swing dance videos from YouTube, Instagram and your phones. It runs on your Mac; you use it in the Mac's browser and on your phones. Videos are shrunk to save space, and everything (videos and their details) is backed up to an external drive.

---

## 1. Priorities

| Phase                    | What                                                                                          | Where you use it   |
| ------------------------ | --------------------------------------------------------------------------------------------- | ------------------ |
| **1 — Mac app**          | Add videos by link or file, shrink, organize, browse, practice, cut clips, back up            | Browser on the Mac |
| **2 — Your collections** | Browse your YouTube and Instagram collections inside the app and download the videos you pick | Browser on the Mac |
| **3 — Phones**           | Upload from the phone, watch on the phone, offline viewing                                    | iPhone and Android |

The screens are designed from the start to also fit a phone screen, so phase 3 adds phone features without redoing phases 1 and 2.

---

## 2. What you told me

| Topic             | Your answer                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| Order             | Mac first, then YouTube/Instagram collections, then phones                                             |
| Phones (phase 3)  | iPhone and Android, on home Wi-Fi with Tailscale; offline inside the app                               |
| Language          | English and Spanish, switchable                                                                        |
| Users             | Just you                                                                                               |
| Existing videos   | On YouTube and only on phones. More than 2,000, added a few at a time                                  |
| Library location  | On the Mac, in `Movies/Dance Library` (about 90 GB free)                                               |
| Quality           | Shrink to 720p                                                                                         |
| Adding a file     | Shrink it, then remove the original once you confirm                                                   |
| Categories        | Category groups. A video can have several values per group, and each group has its own "Uncategorized" |
| Starting groups   | Solo or Couple · Dance style · Video type · Teacher / artist                                           |
| Starting styles   | Swing › Lindy Hop, Balboa, Collegiate Shag, Jazz Steps                                                 |
| Extra details     | Notes · Song · Practice priority                                                                       |
| Practice priority | One ordered list that you drag into order                                                              |
| Hover preview     | A short looping clip. It's picked automatically, and you can choose which part plays                   |
| Cutting clips     | Several clips from one video. The original goes to the trash for 30 days                               |
| Practice tools    | Mirror · Slow motion · Loop a section · Markers                                                        |
| Backup            | External drive                                                                                         |

---

## 3. Phase 1 — Mac app

### 3.1 Adding videos

- **ADD-1** Paste one or many links at once: YouTube videos, Shorts and **whole playlists**. Videos already in the library are skipped (matched by YouTube ID).
- **ADD-2** Public Instagram, TikTok and Facebook links are also accepted, on a best-effort basis. Some Instagram links only work once you've signed in (phase 2).
- **ADD-3** From the source, the app keeps the original title (you can edit it), the channel or account, the link, the upload date and the description or caption. **YouTube chapters become markers.**
- **ADD-4** Downloads run in a background queue that shows progress and lets you pause and retry. Downloads are spaced out so the sites don't block them.
- **ADD-5** _(changed in 1.6.0)_ **Inbox folder**: videos put in `Dance Library/Inbox` are imported automatically. This is how phone videos get to the Mac in phase 1:
  - **iPhone:** AirDrop to the Mac, then move the files into the Inbox.
  - **Android:** USB cable, Quick Share or a cloud drive, then into the Inbox.

  You can also choose a different Inbox folder, such as Downloads, where AirDrop puts files.

  If a video in the library has lost its file, putting its original in the Inbox again gives the file back to that same video, with its details, markers and loops.

- **ADD-6** _(changed in 1.6.0)_ Originals from the Inbox are kept until you press "Confirm & remove originals", either per video or for all of them. They then go to the Mac's Trash. An original whose video has no file isn't offered for removal: the Inbox page offers to use it for that video instead. Videos still on your phone you delete yourself.
- **ADD-7** _(changed in 1.6.0)_ **Duplicate warning**: if a file or link was already added, the app says so, unless it's the file that a video is missing (ADD-5). This tells you which phone videos are already in the library and safe to delete from the phone.
- **ADD-8** New videos start as Uncategorized and appear in a **"New" view** until you categorize them.

### 3.2 Shrinking

- **SHR-1** Every new video is shrunk to **720p**. The short side becomes 720 px, so vertical phone videos stay vertical. The format is H.264 video with AAC audio, which plays in every browser, including on phones later. That's about **10 MB per minute**.
- **SHR-2** The original frame rate is kept up to 60 fps, which makes slow motion smoother. Anything higher is reduced to 60 fps.
- **SHR-3** Videos that are already small are never enlarged.
- **SHR-4** _(changed in 1.18.0)_ Shrinking runs in the background, one video at a time. Each video can be played as soon as it's done, and its status is shown. A video that has its whole file and that nothing works on any more never stays on "Shrinking": it becomes ready.
- **SHR-5** Quality is a setting (480p / 720p / 1080p). Changing it affects future videos only.

### 3.3 Organizing

- **ORG-1** Category groups the library starts with (all editable):
  - **Solo or Couple:** Solo, Couple
  - **Dance style:** Swing › Lindy Hop, Balboa, Collegiate Shag, Jazz Steps
  - **Video type:** Class, Social, Performance, Practice, Tutorial, Competition
  - **Teacher / artist:** empty. You add names as you go.
- **ORG-2** A video can have one or more values in each group. Values can be nested, like Swing › Lindy Hop.
- **ORG-3** Each group has its own **Uncategorized**: the videos with no value in that group.
- **ORG-4** You can add, rename, merge, reorder and delete groups and values. A rename updates every video.
- **ORG-5** Free-form **tags**, with suggestions as you type. Tags can be renamed and merged.
- **ORG-6** Details for each video: title, **notes**, **song** (title and artist), source information, date recorded or uploaded, and length.
- **ORG-7** **Bulk edit**: select many videos to add or remove categories and tags, add them to the practice list, or delete them.

### 3.4 Browsing and search

- **BRW-1** A grid of thumbnails showing title and length, with a small badge for "in practice list".
- **BRW-2** Filter by any category value (including each group's Uncategorized) and by tags. Filters on different groups must all match. Within one group, any selected value matches.
- **BRW-3** Text search across title, notes, song, tags, teacher and source title.
- **BRW-4** Sort by date added, date recorded or uploaded, title, or length.
- **BRW-5** Stays fast with 5,000+ videos.

### 3.5 Thumbnails and previews

- **THM-1** A thumbnail is made automatically. To change it, press "Use this frame" while playing, or pick from 12 frames taken across the video.
- **THM-2** **Hover preview**: a silent 4-second loop picked automatically. In the player you can set where it starts and how long it lasts (2–8 s).
- **THM-3** Previews are small files of about 100–200 KB each.

### 3.6 Player and practice tools

- **PLY-1** **Mirror** on/off.
- **PLY-2** **Speed** from 0.25× to 1.5×, without changing the pitch of the music.
- **PLY-3** **Loop a section**: set the start (A) and end (B) and repeat. Loops can be saved with a name.
- **PLY-4** **Markers**: add one at the current moment with a label, see them on the timeline and in a list, click to jump, edit or delete.
- **PLY-5** Step one frame at a time, and full screen.
- **PLY-6** Keyboard shortcuts (play, ±5 s, frame step, mirror, speed, A/B).

### 3.7 Practice list

- **PRC-1** **One ordered practice list.** Add videos from the player or in bulk, drag to reorder, "Move to top", remove.
- **PRC-2** Play through the list in order, with next and previous.

### 3.8 Cutting clips and trash

- **CLP-1** A clip editor where you mark **one or more parts** on the timeline, preview each one, and adjust it to the exact frame.
- **CLP-2** _(changed in 1.18.0)_ Each part becomes a new video. It keeps the original's categories, tags, song, notes and source, and gets the title "Original title – part N" (editable). Markers inside a part move with it. A cut that stopped and runs again goes on where it was, without making a part twice.
- **CLP-3** The original goes to the **app's trash**. If it was in the practice list, its clips take its place there.
- **CLP-4** _(changed in 1.8.0, 1.9.0, 1.11.0, 1.16.0)_ The trash shows how many days are left for each item. You can restore items, and they're deleted for good after **30 days** (or when you press "Empty now"). Restoring never deletes a file: one whose video has another file stays in the trash, which says so. Nor does a new file of a video ever replace one that is in the trash. While the video is only getting that file, the one in the trash isn't deleted after 30 days, and if the download fails after them, they start again. Normal deletes also go to the trash. An item whose file is no longer on this Mac says so and can't be restored; it stays, and so does the file in the backup, until you press "Empty now" or the video has a file again; for a deleted video, until that video leaves the trash. A file that is in the trash's folder without an item, as a restore can leave one, shows there too: I can add it to the library as a new video, or delete it with "Empty now".

### 3.9 Backup and restore

- **BAK-1** You pick an external drive once. **Backups start by themselves when it's plugged in**, and there's also a "Back up now" button.
- **BAK-2** _(changed in 1.4.0)_ Only new or changed videos are copied.
- **BAK-3** _(changed in 1.4.0)_ The backup can be read **without the app**: each video sits next to a readable `.json` file holding its title, categories, tags, notes, song, markers, loops, practice position and source. There's also a copy of the app's database. Unplugging the drive in the middle of a backup never leaves half a file there.
- **BAK-4** _(changed in 1.3.0, 1.4.0, 1.5.0, 1.8.0, 1.11.0, 1.15.0)_ **Restore** rebuilds the whole library from a backup, for example on a new Mac. When the library is empty and the chosen drive already has a backup, the app offers to restore it, and backups go on there afterwards. If the details of some videos are damaged there, or the drive can't read some files, the rest is restored and the app says what's missing. A file that was already in the library's folder is replaced only when the restore succeeds. It doesn't replace one that I downloaded after a backup in which the video was a link only: that one stays the video's, and the older file stays in the trash. An item in the trash never gets another file of its video in place of its own.
- **BAK-5** Shows when the last backup ran, and warns if there's been none for 7 days.
- **BAK-6** _(changed in 1.3.0, 1.4.0, 1.5.0, 1.8.0)_ A deleted video is removed from the backup only after it leaves the app's trash (30 days). **A backup only loses the videos its own library deleted**, and only that library changes it: a new or different library never deletes or overwrites a backup that's already on the drive, and neither does a library restored from an older backup. A file that the library is missing, without having deleted it, stays in the backup.

### 3.10 Language

- **LNG-1** English and Spanish, switchable in Settings. The default follows the Mac's language. Your own text (titles, notes) isn't translated.

### 3.11 Running on the Mac

- **MAC-1** _(changed in 1.2.0)_ Runs in the background and starts at login, also after the Mac restarts. You open it at `http://localhost:…` in your browser. You can also add it to the Dock as its own app (Safari › File › Add to Dock).
- **MAC-2** In phase 1 only this Mac can reach it: no other device on the Wi-Fi. No password is needed.

### 3.12 Linked videos

- **LNK-1** Add a video as a **link only**, without downloading. Accepts YouTube, Instagram and any URL yt-dlp can read. The app stores the URL plus the source metadata, fetched with metadata-only yt-dlp: title, channel or account, duration, upload date, description or caption, chapters. It also saves a small local copy of the source thumbnail.
- **LNK-2** Linked videos are full library members. They have categories, tags, notes, song and markers; they appear in search, filters, bulk edit and the practice list; YouTube chapters become markers. A "link" badge sets them apart from downloaded videos.
- **LNK-3** "**Open in browser**" opens the source. Clicking a marker on a linked YouTube video opens YouTube at that time (`t=` parameter). Instagram opens the post.
- **LNK-4** Downloaded videos keep their source link and also have "Open original".
- **LNK-5** _(changed in 1.10.0, 1.17.0)_ Switch both ways, keeping all metadata and markers:
  - **Download:** linked → downloaded (shrunk as usual). It takes the place of one that failed, which can't be tried again over the new file.
  - **Keep as link only:** downloaded → linked. The local file goes to the app trash, to save space. It can't be chosen while the app works with the video's file.
- **LNK-6** Duplicates are detected by source ID across linked and downloaded videos.

---

## 4. Phase 2 — Your YouTube and Instagram collections

Browse the playlists and collections you already have on YouTube and Instagram from inside the app, see what's already in the library, and download the rest with a few clicks.

- **COL-1** **Sign-in:** the app uses your existing YouTube and Instagram sign-in from your Mac browser (Chrome by default). It **never asks for or stores your passwords**. If you get signed out, the app tells you to sign in again in the browser.
- **COL-2** **YouTube:** see a list of your playlists plus **Liked videos** and **Watch later**. You can also paste any channel or playlist page to browse it. Private playlists and your own private videos work too.
- **COL-3** **Instagram:** see your **Saved** posts and each **saved collection** by name. Instagram doesn't let the app read the list of your collection names, so you add a saved collection once by pasting its link (instagram.com › Saved › the collection), or add all of them at once with the sync (COL-12); from then on it's listed by name. You can also paste any account's page to browse its reels. Only videos are shown; photos are hidden. A post with several videos shows each video separately.
- **COL-4** Opening a collection shows a grid with thumbnail, title or caption, length and author. Each item has a status: **Downloaded**, **Linked**, **In queue** or **Not in library** (COL-11). You can filter to "Not in library" and see a **"New since last visit"** badge.
- **COL-5** **Preview before downloading.** YouTube plays inside the app. Instagram opens the post in your browser.
- **COL-6** **Download** one item, a selection, or "all not in library". They go through the same queue and shrinking as in phase 1.
- **COL-7** **Pre-fill on download:**
  - **Tag:** optionally add the playlist or collection name as a tag.
  - **Categories:** optionally set categories for everything you download (for example, Dance style › Lindy Hop and Video type › Class).
  - **Remember:** the app can remember these choices per collection.
- **COL-8** **Link an account to a teacher:** for example, link a YouTube channel or Instagram account to a Teacher / artist value. Videos from it then get that teacher automatically.
- **COL-9** Collection lists are saved so browsing is quick. A **Refresh** button fetches the latest from the site.
- **COL-10** **Careful with Instagram:** listing and downloading go slowly on purpose. If Instagram asks you to verify your account, the app stops and tells you rather than retrying.
- **COL-11** **Add as link:** every item in a collection can also be added as a **link only** (LNK-1), keeping its metadata, with YouTube chapters as markers. This works for one item, a selection or "all not in library", with the same pre-fill (COL-7). Each item's status is **Downloaded**, **Linked**, **In queue** or **Not in library**. Downloading an item that is already linked upgrades that video (LNK-5) instead of adding a second one.
- **COL-12** **Sync your Instagram saved collections:** a Claude Code skill reads the names and links of your saved collections in your Chrome, where you're signed in, and sends them to the app. The app adds new collections, renames the ones you renamed on Instagram, and marks the ones you deleted there as **Gone from Instagram**, without deleting anything. You can run it again whenever you want. The app itself doesn't read this list from Instagram (ADR 0009).

---

## 5. Phase 3 — Phones

- **PHN-1** **Access** through Tailscale, which gives the phones a private `https://…ts.net` address. Only your own devices can reach the app, and it needs no password. The app also works away from home whenever the Mac is on and awake. You turn phone access on once, in Settings › Phones on the Mac.
- **PHN-2** _(changed in 1.6.0)_ **Phone upload** from the phone's browser (iPhone and Android): pick one or many videos and see the progress. Uploads continue where they stopped if the Wi-Fi drops. The duplicate warning (ADD-7) also works here, before anything is uploaded; a file that a video is missing is uploaded and goes back into that video (ADD-5). Uploaded videos are imported like Inbox files: they're shrunk, show up in the New view, and their originals stay on the Mac until you confirm (ADD-6).
- **PHN-3** **Touch controls**: large player buttons, press-and-hold a thumbnail to see its preview, and every practice tool works by touch, including full screen on iPhone.
- **OFF-1** Can be **installed on the home screen**. On iPhone: Share › Add to Home Screen. On Android: Install app.
- **OFF-2** A **"Keep offline"** switch on each video and in bulk. There's also an automatic option that keeps the **top 10 of the practice list** offline; the number can be changed. The marks are saved on the Mac, so both phones keep the same videos and you can also mark videos on the Mac. The Mac's own browser keeps no offline copies.
- **OFF-3** Offline you can browse your offline videos with their details, play them with all the practice tools, and use markers and loops. It works the same when the Mac is on but its app isn't running. _(changed in 1.14.0)_
- **OFF-4** Offline copies update when the phone opens the app while connected: new ones download, and ones you unmarked are removed. A phone never removes a copy because the Mac has lost that video's file. One video that can't be downloaded doesn't hold up the others. _(changed in 1.7.0 and 1.12.0)_
- **OFF-5** Shows how much phone storage the offline copies use, and lets you remove them. Remove goes by what the Mac says at that moment. While a phone keeps copies, the app asks it to protect them from its automatic cleanup. _(changed in 1.7.0 and 1.13.0)_

---

## 6. Defaults I chose (please check)

1. **H.264 instead of HEVC.** It plays everywhere, including iPhone and Android later. Files are about 25% bigger (about 10 MB/min instead of 8).
2. **Frame rate up to 60 fps** is kept, for smoother slow motion.
3. **Hover preview** is 4 seconds by default.
4. **Video type values:** Class, Social, Performance, Practice, Tutorial, Competition.
5. **The Inbox folder** is how phone videos reach the library until phase 3.
6. **The download tools are updated automatically every week**, because YouTube and Instagram change often and older versions stop working.
7. **Chrome** is the browser whose YouTube and Instagram sign-in is used in phase 2. Safari, Firefox, Edge or Brave can be chosen instead.
8. **Phase 3:** offline is for watching and practicing. Edits (notes, markers, list order) need a connection to the Mac. The top 10 of the practice list are kept offline automatically.

## 7. Not included

- More than one user, or sharing with others
- Native iPhone/Android apps (phase 3 uses an installable web app)
- Editing while offline on the phone
- Downloading new uploads from channels automatically (phase 2 shows what's new, and you choose)
- Automatic song recognition, or AI that tags moves
- Cloud backup
- Deleting originals on the phone (phones don't allow it)
- TikTok and Facebook collections (single links still work, ADD-2)
- Windows or Linux

## 8. One-time setup on your side

- **Phase 1:**
  - Plug in the backup drive and choose it in Settings.
  - I install **yt-dlp** with Homebrew. **ffmpeg** is already installed.
- **Phase 2:**
  - Be signed in to YouTube and Instagram in Chrome (or the browser you choose).
  - The first time, macOS may ask permission for the app to read the browser's sign-in. You approve that yourself.
- **Phase 3:**
  - Install **Tailscale** on the Mac and on each phone, and sign in with the same account. Creating the account is your step.
  - In the Tailscale admin console, turn on **MagicDNS** and **HTTPS certificates**.
  - On the Mac, run `tailscale serve` once (the exact command is in the README), then turn on phone access in Settings › Phones.
  - Recommended: Mac setting "Prevent automatic sleeping when the display is off" while on power.

## 9. Limits and risks

- **Storage:** if your videos average 3 minutes, 2,000 videos is about **60 GB** at 720p. That fits in the 90 GB free, but not with much room left. The quality setting and clip cutting help.
- **Shrinking time:** depends on the Mac. Expect roughly 5–10 minutes of video processed per minute. Since you add videos gradually, this runs unnoticed in the background.
- **YouTube** sometimes changes things and breaks downloads for a few days until the download tool is updated. Downloading too many videos too fast can get you blocked temporarily, which is why downloads are spaced out.
- **Instagram** is stricter. Automated access can trigger account verification or a temporary block, even when you only browse your own saved collections. The app goes slowly and stops at the first warning, but the risk isn't zero. Instagram also changes often, so phase 2's Instagram part may need occasional fixes.
- **Terms of use:** YouTube and Instagram generally don't allow downloading other people's videos or accessing their sites automatically. That's your call.
- **Phase 3:** phones may delete offline copies when they're short on storage. On iPhone, removing the home-screen icon deletes its offline copies.

## 10. Technical approach (brief)

- **Server:** Node.js + TypeScript on the Mac, with a SQLite database.
- **App screens:** a web app that also fits phone screens. In phase 3 it becomes installable and works offline.
- **Video tools:**
  - ffmpeg for shrinking, cutting, thumbnails and previews.
  - yt-dlp for YouTube and single links.
  - gallery-dl for Instagram saved collections.
  - A short test at the start of phase 2 confirms that both download tools can list your collections.
- **Running:** a launchd service starts it at login. Tailscale (`tailscale serve`) provides HTTPS for the phones in phase 3.

## 11. Build order

Each step will be usable and tested before the next one starts.

**Phase 1 — Mac app**

1. **Core library:** add videos by link and through the Inbox, shrinking, grid, categories, tags, details, search, bulk edit
2. **Player and practice:** practice tools, markers, loops, practice list, thumbnails, hover previews
3. **Clips and trash**
4. **Backup and restore, language switch, start at login**

**Phase 2 — Your collections**

5. **YouTube:** sign-in, playlists, Liked and Watch later, status per item, download, pre-fill
6. **Instagram:** saved posts and collections, slow-and-safe downloading

**Phase 3 — Phones**

7. **Tailscale access, phone upload, touch controls**
8. **Home-screen install and offline**

---

## 12. Since 1.0.0

Phases 1–3 above are the app as first built (release 1.0.0). From then on, a new requirement is added here, under
its area, with the next free number in that area and the version that added it. A changed requirement is edited
where it is, marked with the version, and listed under "Changes" below. The rules are in `docs/process.md` § 5.

### Running on the Mac (MAC)

- **MAC-3** _(added in 1.1.0)_ **Shows which version is running.** Diagnostics shows the version of the app running
  on the Mac, with the code commit it was built from, and the version of the app on the device you're looking at. If
  a phone still runs an older copy of the app, Diagnostics says so and offers to reload it. Scripts can read the
  version at `/api/version`; the deploy uses it to check that the new version is running.

### Changes

- **SHR-4** _(1.18.0)_: after a restore, or a cut that failed or was cut short, a video could stay on "Shrinking" for good
  although it had its whole file. Now it becomes ready, and the pictures it lacks are made.
- **CLP-2** _(1.18.0)_: a cut that stopped and ran again, for example after a deploy, made its finished parts twice and left
  the unfinished one on "Shrinking" for good. Now it goes on where it was.
- **LNK-5** _(1.17.0)_: "Keep as link only" could be chosen while the app was still making the video's pictures from its
  file. That work then failed and left the video with an error. Now it can't be chosen until the work ends.
- **CLP-4** _(1.16.0)_: a restore, or a file that couldn't be deleted, could leave a file in the trash's folder that the app
  never showed or deleted. Now the Trash page shows it, and I decide what to do with it.
- **BAK-4** _(1.15.0)_: a rebuild from the `video.json` files still replaced a newer download with the drive's older file.
  And a restore could give an item in the trash a newer file of its video: the item stopped waiting for its own, and
  30 days later the next backup deleted that one, the only copy, from its drive.
- **OFF-3** _(1.14.0)_: with the Mac on and its app not running, the phone address answers with an empty error page, and
  the phone could show that page instead of the stored app. Now the phone treats that answer as offline.
- **OFF-5** _(1.13.0)_: the app asked the phone to protect its copies only when the device switch was turned on by hand.
  On a phone the switch is on from the start, so it never asked, and the phone could remove the copies when it was short
  on space. Now it asks each time the app opens, until the phone says yes.
- **OFF-4** _(1.12.0)_: one video that failed stopped the sync at that point, every time, so the videos after it never
  reached the phone. Now the sync goes on with the others. A finished copy shows at once, where it waited for the whole
  sync to end, and a change made on the phone during a sync that fails is no longer left for the next one.
- **CLP-4, BAK-4** _(1.11.0)_: a file could still be written over by another one of the same video: one downloaded after the
  backup, by a restore or by the older one put back from the trash, and a trashed one that an earlier restore had left in
  its video's own folder. Now both files are kept.
- **LNK-5** _(1.10.0)_: a failed download stayed in the Queue after a new one of the same video had worked, and its Retry
  wrote over the good file, or marked the video as an error. Now the new download takes its place.
- **CLP-4** _(1.9.0)_: restoring the file of a video that I had downloaded again deleted that file for good, without a
  word. Now it stays in the trash, which says why it can't be restored yet, and it isn't deleted after 30 days while the new
  download is still on its way: that one may fail.
- **CLP-4, BAK-4, BAK-6** _(1.8.0)_: an item in the trash whose file isn't on this Mac says so and has no Restore button.
  Until now Restore took the item away and only marked the video as missing its file, and an older item without its file
  could keep in the backup a newer one that I then deleted for good. Such an item no longer leaves the trash after 30
  days, because the only copy may be on a drive. And a restore that fails no longer replaces the files that were
  already in the library's folder.
- **OFF-2, OFF-4, OFF-5** _(1.7.0)_: a phone keeps its copy of a video whose file the Mac no longer has (a restore couldn't
  read it, a download or shrink failed, or the file is being made again). Until then the phone removed it at its next
  sync, and that copy may be the last one of the video. A phone now removes a copy only when the Mac
  says that I deleted the video, stopped keeping it offline or made it a link only, or when I remove it on that phone.
  So a copy also stays while the Mac's library doesn't know its video (a new, empty library before a restore), and a
  video whose file the Mac is missing keeps its copies even when it's no longer marked. Remove on the Offline page now
  asks the Mac whether the video is still kept, where it went by the reason the phone had stored at its last sync.
- **ADD-5, ADD-6, ADD-7, PHN-2** _(1.6.0)_: the original of a video that lost its file (a restore couldn't read it, or
  its shrinking failed) now goes back into that video, from the Inbox or a phone. Until then it was taken for a
  duplicate: the video stayed without its file, and the Inbox page offered to move the original, maybe the only copy
  left, to the Mac Trash.
- **BAK-4, BAK-6** _(1.5.0)_: one video, thumbnail or preview that the drive can't read no longer stops the whole
  restore: the rest comes back, and Settings lists the files that are missing. A drive that was unplugged still stops it.
  And a backup no longer removes a file only because the library doesn't have it: the one that couldn't be read may be
  the only copy left.
- **BAK-2, BAK-3, BAK-4, BAK-6** _(1.4.0)_: what the reviews of 1.3.0 and 1.3.1 left. A library restored from an old
  backup no longer writes over a newer one on another drive. One damaged file no longer stops the whole rebuild of a
  library. Every file of the backup is replaced in one step. After restoring a backup from before 1.3.0, my other
  drives are recognised. And the looser times of 1.3.1 are only for drives that really are FAT32.
- **BAK-4, BAK-6** _(1.3.0)_: a backup now checks whose backup is on the drive before it touches anything. Until then,
  an empty library (a new Mac) or another library that used the same drive removed the videos of the backup that was
  there. Now every library has an ID, a backup removes only the videos its library
  deleted, and any other library is refused and told why; an empty one is offered the restore.
- **MAC-1** _(1.2.0)_: the login item's own output files (`service.out.log`, `service.err.log`) move from the
  library's `logs` folder to `~/Library/Logs/Dance Library`. After the Mac restarted, macOS no longer let the login
  item reopen the files it had created in `~/Movies`, so the app didn't start. The app's own log (`app.log`) stays in
  the library.
