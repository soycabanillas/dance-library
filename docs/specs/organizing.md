# Spec — Organizing (ORG)

### ORG-1 — Starting groups

- **Given** a new library, **then** it has the groups, in order: Solo or Couple (Solo, Couple); Dance style
  (Swing › Lindy Hop, Balboa, Collegiate Shag, Jazz Steps); Video type (Class, Social, Performance, Practice,
  Tutorial, Competition); Teacher / artist (empty). All are editable.

### ORG-2 — Several values per group, nested values

- **Given** a video, **when** I select several values in one group, **then** all are saved.
- Values can have a parent value; the UI shows the path `Swing › Lindy Hop`.
- Filtering by a parent value also matches videos tagged with any of its descendants.

### ORG-3 — Uncategorized per group

- **Given** a group, **then** its "Uncategorized" filter lists the (non-trashed) videos with no value in that group,
  independently of other groups.

### ORG-4 — Manage groups and values

- I can add, rename, reorder and delete groups; add, rename, move (change parent), reorder, merge and delete values.
- **Rename** updates every video's displayed value (values are referenced by ID) and their sidecars.
- **Merge** value A into B: videos with A get B (no duplicates), A's children move under B, A is deleted.
- **Delete** a value removes it from videos (its children are deleted too); deleting a group deletes its values.

### ORG-5 — Tags

- Tags are free text, unique ignoring case. Typing in the tag field suggests existing tags by prefix (then substring),
  most used first.
- **Rename** a tag updates every video; renaming to an existing tag's name merges them. **Merge** several tags into one.

### ORG-6 — Details

- A video has: title, notes, song title and artist, source information (link, site, channel, upload date, description),
  date recorded or uploaded, length. Title, notes, song and date are editable; the source title is kept.

### ORG-7 — Bulk edit

- **Given** several selected videos, **when** I add or remove category values or tags, add them to the practice list, or
  delete them, **then** the change applies to all of them in one action (deleted videos go to the app trash).
