---
name: dl-sync-instagram-collections
description: Sync the user's Instagram saved collections into their running Dance Library app (COL-12). Reads the collection names and links from the user's Saved page in their real Chrome with Claude in Chrome (read only, slow, stops at the first challenge), then sends them to the app, which adds new collections, renames renamed ones and marks deleted ones as gone without deleting anything. Use when the user asks to sync, import, re-sync or refresh their Instagram saved collections in Dance Library.
---

# Sync Instagram saved collections (COL-12)

- **Runbook:** docs/runbook.md › Sync your Instagram collections.
- **Spec:** `docs/specs/collections.md`, section COL-12.
- **Why a skill and not a button in the app:** `docs/decisions/0009-instagram-collections-sync-skill.md`.

The app can't read the names of the user's Instagram saved collections. This skill reads them from the Saved page in
the user's own Chrome, where they're signed in, and posts them to the app. Re-running it is safe: the app matches
collections by their Instagram ID. It adds new ones, renames renamed ones, and marks the ones missing from a complete
list as **Gone from Instagram**. It never deletes anything, and it keeps each collection's items, choices and visit
times.

## Rules: never break these

- **Read only on Instagram.** Only load pages, scroll, take screenshots and run `collect-saved.js`. Never click,
  type, like, save, unsave, follow, comment, open posts or messages, or change any setting.
- **Slow.**
  - Wait at least 5 s between page loads.
  - Load the Saved page once per sync. Never reload in a loop or retry a failed load.
  - One collection pass per sync. The collector does its own 6 s waits, and running it again on the same page never
    starts a second pass.
- **Stop at once at the first sign of trouble.** Send nothing to the app, close your tab, and tell the user what you
  saw. Trouble is any of these:
  - a verification check ("Confirm it's you", "Help us confirm…", a code to enter);
  - "Try again later", "Please wait a few minutes" or any other rate-limit message;
  - a login page;
  - a URL containing `/challenge/`, `/checkpoint/` or `/accounts/login/`;
  - the collector returning `"status":"blocked"`.

  Don't retry, and don't work around it. The user should open Instagram themselves, sort it out there, and wait
  before the next sync.
- **Privacy.** Collection names, IDs and the username are personal.
  - Never put them in the repository, commits, test fixtures, docs or logs.
  - Keep the slices file and the payload in your session scratchpad, not in the project, and delete them after
    posting.
- **The app only through its API.** Never touch `library.sqlite` or the library folders. Never restart or reinstall
  the service.

## Steps

### 1. Check the app

Use `APP=http://localhost:4747` (the login item, MAC-1), unless the user names another one. For example, `npm run dev`
serves its own dev library on port 4748.

```bash
curl -s -m 5 "$APP/api/instagram"
curl -s -m 5 -o /dev/null -w '%{http_code}\n' -X POST -H 'content-type: application/json' -d '{}' "$APP/api/collections/instagram-sync"
```

- **No answer:** the app isn't running. Tell the user and stop.
- **`"stop"` isn't `null`:** Instagram work is stopped after a challenge or rate limit (COL-10). Tell the user what
  it says, and don't open Instagram.
- **The second command prints `404`:** this version of the app has no sync yet. The user must update it first, see
  the README. `400` is the expected answer (the empty body is refused, nothing changes).

### 2. Confirm with the user

Ask (AskUserQuestion) whether Claude in Chrome is connected to the Chrome profile where they're signed in to
Instagram. If several browsers are connected (`list_connected_browsers`), name them. Say that you'll read their Saved
page slowly and read only, and that they may be asked to allow instagram.com.

### 3. Open the Saved page

1. Load the Claude in Chrome tools in **one** ToolSearch call: `tabs_context_mcp`, `tabs_create_mcp`, `navigate`,
   `computer`, `javascript_tool`, `tabs_close_mcp`.
2. Call `tabs_context_mcp` (with `createIfEmpty`). Work only in a tab you created.
3. Navigate to `https://www.instagram.com/`. Take a screenshot at scale 0.5. If you see a login page or a check,
   stop (see the rules).
4. Find the username without clicking:

   ```js
   [...document.querySelectorAll('a[href]')]
     .find((a) => a.querySelector('img[alt*="profile picture" i]'))
     ?.getAttribute('href');
   ```

   It returns `"/<username>/"`. If it returns nothing, ask the user for their username.

5. Wait 6 s (`computer` › `wait`). Then navigate to `https://www.instagram.com/<username>/saved/`, wait 4 s, and take
   a screenshot. You should see the profile and a grid that starts with "All posts". Anything else: stop.

### 4. Collect (one pass)

Claude in Chrome's `javascript_tool` doesn't wait for a Promise (it prints `{}`) and cuts its output at about 1,000
characters. The collector is made for that: every run returns a short status at once, the work goes on in the page in
the background, and the result stays in the page until you clear it in step 5.

1. Read `.claude/skills/dl-sync-instagram-collections/collect-saved.js` and run its **whole text** once with
   `javascript_tool` in your tab. It answers at once with `{"status":"collecting","round":1}` (or `"blocked"` or
   `"wrong-page"`, see below). In the background it scrolls to the end of the grid, waiting 6 s each time, then reads
   the grid from the top.
2. Wait 5 s (`computer` › `wait`), then ask for the status with this line. Repeat while it says
   `"status":"collecting"`, up to 60 times:

   ```js
   window.__danceLibrarySync?.status() ?? 'no result on this page'
   ```

   Don't run the whole file to poll: it's long. Running it again is safe, though (for example if you lost track): on
   the same page it reports the pass that is running or done and never starts a second one.

3. Handle the status:
   - `"blocked"`: stop (see the rules) and tell the user its `reason`.
   - `"wrong-page"`: wait 6 s, navigate to the Saved page once more, and run the whole file again. If it happens
     again, stop and ask.
   - `"error"`: stop and tell the user its `error`. Don't run it again.
   - `no result on this page`: the page was reloaded or left. Take a screenshot. On a login page or a check, stop (see
     the rules). Otherwise stop and ask the user: don't start another pass on your own.
   - `"done"`: go on. It looks like this:

     ```text
     {"status":"done","round":4,"username":"fake_me","count":36,"complete":true,"unnamed":0,"slices":5,
      "sliceChars":800,"sha256":"6b2c… (8 groups of 8 hex digits)","next":"window.__danceLibrarySync.slice(0)"}
     ```

     Keep `count`, `complete`, `unnamed`, `slices` and `sha256`.

### 5. Read the list in slices and check it

The list comes in `slices` slices of at most 800 characters, each with its own check value (`check`). The status's
`sha256` covers the whole list. A slice that was cut off or copied with a change is caught, and you read it again
from the page: nothing scrolls again.

1. For each slice, from 0 to `slices` − 1, run one line with its number, one `javascript_tool` call per slice:

   ```js
   window.__danceLibrarySync.slice(0)
   ```

2. Write the outputs, exactly as printed and in order, one per line, to `<your scratchpad>/instagram-slices.jsonl`
   with the Write tool. Don't reformat, shorten or fix anything: the checks are there to catch changes.
3. From the repository root, put the slices together and check them. Pass the status's `sha256` in quotes, as
   printed:

   ```bash
   node scripts/instagram-sync-assemble.ts --slices "<your scratchpad>/instagram-slices.jsonl" --sha "<sha256>" --out "<your scratchpad>/instagram-sync.json"
   ```

   - `OK: <n> collections from <m> slices, complete: <true|false>. The SHA-256 matches the page's.` The checked list
     is in `instagram-sync.json`. Go on.
   - Exit 1: it says what didn't match and ends with `Read again from the page: window.__danceLibrarySync.slice(…)`.
     Run those lines, write the slices file again with their outputs added at the end, and run the command again.
     If it fails a second time, stop and tell the user. Send nothing.

4. If any output ends with `[TRUNCATED]`, the tool's limit is lower than expected. Run this line. It returns a new
   status with more, smaller slices and the same `sha256`. Then do this step again from 1, with a new slices file
   (slices from before and after don't mix):

   ```js
   window.__danceLibrarySync.reslice(500)
   ```

5. If `unnamed` isn't 0, run `window.__danceLibrarySync.unnamed()`. It lists the collections that got their name
   from their link because their tile had no text. Name them in your report.
6. Once the command says `OK`, clear the result from the page and close your tab:
   - run `window.__danceLibrarySync.forget()` (it prints `forgotten`);
   - close the tab with `tabs_close_mcp`.

### 6. Check before sending

- `count` is 0 but the page showed collections: Instagram changed its page. Don't send, and see "If the page
  changed" below.
- `complete` is `false`: the end of the page wasn't reached. Tell the user that missing collections won't be marked
  gone this time.
- **Compare with the app** (`curl -s "$APP/api/collections"`, entries with `"kind":"collection"`). If the new list
  would mark more than half of them gone, ask the user before sending. A partial read looks just like that.

### 7. Send

Send the checked file as it is, then delete both files:

```bash
curl -s -m 30 -X POST -H 'content-type: application/json' --data-binary @"<your scratchpad>/instagram-sync.json" "$APP/api/collections/instagram-sync"
rm "<your scratchpad>/instagram-slices.jsonl" "<your scratchpad>/instagram-sync.json"
```

A `400` answer means the list was refused and nothing changed. Report its message.

### 8. Report

From the answer, give the user, by name:

- the collections added, renamed (old name → new name), gone and back;
- how many are unchanged.

Then remind them:

- new collections are listed the first time they open them in the app (Collections page), not before;
- gone collections keep their items and videos, and they can remove them from the app if they don't want them.

## If the page changed

The collector relies on two things:

- the Saved page is at `/<you>/saved/`;
- each collection is a link `/<you>/saved/<slug>/<id>/` whose text ends with the collection's name.

If it can't find collections that you can see on the page, Instagram changed its page. Don't improvise another way
to read it, and don't send a partial list. Tell the user, and offer to update, spec first:

- `collect-saved.js`;
- the synthetic page `tests/fixtures/instagram-saved/saved-page.html`;
- `tests/e2e/instagram-sync.spec.ts`. It runs the snippets above through `tests/e2e/javascript-tool.ts`, which
  behaves like `javascript_tool` (no waiting for Promises, output cut at 1,000 characters), and checks that this file
  quotes them exactly.

## API

`POST /api/collections/instagram-sync`. A test checks this example against the app's schema:

```json
{
  "complete": true,
  "collections": [
    {
      "url": "https://www.instagram.com/fake_me/saved/lindy-moves/17900000000000001/",
      "name": "Lindy moves"
    },
    {
      "url": "https://www.instagram.com/fake_me/saved/shim-sham/17900000000000002/",
      "name": "Shim Sham!"
    }
  ]
}
```

The answer is `{ "added": [names], "renamed": [{ "from", "to" }], "gone": [names], "back": [names], "unchanged": n }`.
Collections the user removed from the app are updated quietly and not reported. A sync never calls Instagram from
the app and never lists a collection.
