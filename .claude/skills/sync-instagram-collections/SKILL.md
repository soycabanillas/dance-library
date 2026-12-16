---
name: sync-instagram-collections
description: Sync the user's Instagram saved collections into their running Dance Library app (COL-12). Reads the collection names and links from the user's Saved page in their real Chrome with Claude in Chrome (read only, slow, stops at the first challenge), then sends them to the app, which adds new collections, renames renamed ones and marks deleted ones as gone without deleting anything. Use when the user asks to sync, import, re-sync or refresh their Instagram saved collections in Dance Library.
---

# Sync Instagram saved collections (COL-12)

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
  - The collector does its own 6 s waits.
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
  - Keep the payload in your session scratchpad, not in the project, and delete it after posting.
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

### 4. Collect

1. Read `.claude/skills/sync-instagram-collections/collect-saved.js` and run its **whole text** with
   `javascript_tool` in your tab.
2. Run it again, unchanged, while it returns `"status":"loading"`, up to 30 times. Each run scrolls once and waits
   6 s.
3. Handle the final status:
   - `"blocked"`: stop (see the rules) and tell the user its `reason`.
   - `"wrong-page"`: navigate to the Saved page once more after waiting 6 s. If it happens again, stop and ask.
   - `"done"`: keep `count`, `unnamed` and `payload`.
4. Close your tab (`tabs_close_mcp`).

### 5. Check before sending

- `count` is 0 but the page showed collections: Instagram changed its page. Don't send, and see "If the page
  changed" below.
- `payload.complete` is `false`: the end of the page wasn't reached. Tell the user that missing collections won't be
  marked gone this time.
- `unnamed` isn't empty: those collections got their name from their link. Name them in your report.
- **Compare with the app** (`curl -s "$APP/api/collections"`, entries with `"kind":"collection"`). If the new list
  would mark more than half of them gone, ask the user before sending. A partial read looks just like that.

### 6. Send

Write `payload`, exactly as returned, to `<your scratchpad>/instagram-sync.json` with the Write tool. Then:

```bash
curl -s -m 30 -X POST -H 'content-type: application/json' --data-binary @"<your scratchpad>/instagram-sync.json" "$APP/api/collections/instagram-sync"
rm "<your scratchpad>/instagram-sync.json"
```

A `400` answer means the list was refused and nothing changed. Report its message.

### 7. Report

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
- `tests/e2e/instagram-sync.spec.ts`.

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
