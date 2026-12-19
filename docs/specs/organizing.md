# Spec — Organizing (ORG)

<!-- criteria -->

### ORG-1 — Starting groups

- `ORG-1.1` **Given** a new library, **then** it has the groups, in order: Solo or Couple (Solo, Couple); Dance style
  (Swing › Lindy Hop, Balboa, Collegiate Shag, Jazz Steps); Video type (Class, Social, Performance, Practice,
  Tutorial, Competition); Teacher / artist (empty). All are editable.

### ORG-2 — Several values per group, nested values

- `ORG-2.1` **Given** a video, **when** I select several values in one group, **then** all are saved.
- `ORG-2.2` Values can have a parent value; the UI shows the path `Swing › Lindy Hop`.
- `ORG-2.3` Filtering by a parent value also matches videos tagged with any of its descendants.

### ORG-3 — Uncategorized per group

- `ORG-3.1` **Given** a group, **then** its "Uncategorized" filter lists the (non-trashed) videos with no value in that group,
  independently of other groups.

### ORG-4 — Manage groups and values

- `ORG-4.1` I can add, rename, reorder and delete groups;
- `ORG-4.2` [I can] add, rename, move (change parent), reorder, merge and delete values.
- `ORG-4.3` **Rename** updates every video's displayed value (values are referenced by ID) and their sidecars.
- `ORG-4.4` **Merge** value A into B: videos with A get B (no duplicates), A's children move under B, A is deleted.
- `ORG-4.5` **Delete** a value removes it from videos (its children are deleted too); deleting a group deletes its values.

### ORG-5 — Tags

- `ORG-5.1` Tags are free text, unique ignoring case.
- `ORG-5.2` Typing in the tag field suggests existing tags by prefix (then substring), most used first.
- `ORG-5.3` **Rename** a tag updates every video; renaming to an existing tag's name merges them.
- `ORG-5.4` **Merge** several tags into one.

### ORG-6 — Details

- `ORG-6.1` A video has: title, notes, song title and artist, source information (link, site, channel, upload date, description),
  date recorded or uploaded, length. Title, notes, song and date are editable; the source title is kept.

### ORG-7 — Bulk edit

- `ORG-7.1` **Given** several selected videos, **when** I add or remove category values or tags, add them to the practice list, or
  delete them, **then** the change applies to all of them in one action (deleted videos go to the app trash).
