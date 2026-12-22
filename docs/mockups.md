# Mockups at the spec gate

When a feature or a requirement change shows on a screen, the spec gate comes with a **mockup**: a private Claude page
where you click through the new screens, in a phone frame and a Mac frame, before anything is built. This is how
Claude makes one (`/dl-new-feature` and `/dl-change-requirement` point here). Why it works this way: ADR 0015.

## When

- **Make one** when the change adds or moves something you see: a page, a panel, a button, a dialog, a new state of a
  card.
- **Skip it** when nothing visible changes (a job, a backup rule) or only words do. The gate's message says "no
  mockup" and why.

## What the page shows

- A button for each screen, and each screen in two frames: **Phone** (390 px wide, with the touch-sized buttons) and
  **Mac** (1280 px). Both use the app's real stylesheet, so its breakpoints, colours and sizes apply. Clicking in one
  frame moves both.
- Below them, the requirement and its numbered criteria, taken from `docs/requirements.md` and `docs/specs/`.
- It's a drawing with sample data: nothing in it is saved, and it isn't the code that ships.

## Making one

1. **Write the spec first** (the page takes the requirement and its criteria from the files).
2. **Draw the screens** in an HTML file in the scratchpad, starting from a copy of
   `tests/fixtures/mockup/screens.html`:
   - each screen or state is an element with `data-screen="<id>"` and `data-title="<its button's text>"`; what's
     outside them (the top bar) shows on every screen. One inside another shows on top of it: draw a dialog inside its
     page, once;
   - `data-go="<id>"` on a button or a link goes to that screen; everything else does nothing when clicked;
   - use the app's own markup and classes: read the page's `.tsx` in `src/client` and copy them. New styles go in a
     `<style>` and follow `docs/design.md`, with the app's variables as they are (the script checks). A
     colour the app doesn't have yet is a new variable in the drawing's `:root` (colours only): name it at the gate;
   - for a change to a screen that exists, draw it as it is now too (`data-title="Now"`), next to the new one;
   - sample data only, in English (`docs/process.md` § 10): no real collections, accounts, videos or links, also when
     the idea came from an issue;
   - no scripts, frames or remote pictures (the script refuses them): inline SVG or a `data:` address. Write characters
     as they are (`é`, `→`), with only `&amp;`, `&lt;` and `&gt;` by name.
3. **Make the page:**
   `node scripts/mockup.ts --ids <ID>[,<ID>] --screens <file.html> --out <scratchpad>/mockup-<ID>`. It stops at
   anything wrong in the drawing, runs the privacy check on every file (and removes them if it finds something), and
   prints the title, the files and the `slug` of the page this branch already has, or `null`.
4. **Create or update the page** with `publish_files`, sending the five files it printed under the names it gives:
   - no `slug` yet: the printed title and the icon `mockup`;
   - a `slug`: `get_artifact` for its `base_version`, `list_files`, then the same call with both. One page per
     branch, also when the IDs change, so the user's link keeps working while the spec does. If the page is gone (the
     user deleted it), `node scripts/mockup.ts --forget <branch>` and create a new one.

   Then `node scripts/mockup.ts --ids <ID>[,<ID>] --record <slug>`.

5. **Look at it before sending it:** take a screenshot of the page and check each screen in both frames against the
   criteria.
6. **Spec gate:** send the link with the requirement and the criteria, say what's a guess in the drawing, and stop for
   the OK. When the answer changes the spec, change the files, then the drawing, and update the same page.

If Claude's page tools aren't available, say so and go on with the words alone: the mockup helps the gate, it isn't a
condition of it.

## Afterwards

- **The spec decides, not the drawing.** Anything the picture settles that matters (where a button is, what a dialog
  says) is written as a criterion before the gate. The reviewers and the tests only see the criteria.
- Nothing of a mockup is committed, and its address never goes in the repository, an issue or a PR: it's kept in
  `.git/info/artifact-pages.json` (`node scripts/mockup.ts --list` shows them). The lasting pictures are the
  screenshot tests' (`docs/testing.md` › Screenshots).
- `/dl-cleanup` lists the mockups that are done with (the PR was merged or closed after the page's last update, or the
  idea was dropped) and deletes the ones you confirm.
