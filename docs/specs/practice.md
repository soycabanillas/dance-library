# Spec — Practice list (PRC)

<!-- criteria -->

### PRC-1 — One ordered list

- `PRC-1.1` **When** I add a video (from the player or in bulk), **then** it goes to the end of the list;
- `PRC-1.2` adding one already in the list does nothing.
- `PRC-1.3` I can drag to reorder (or use Up/Down), press "Move to top", and remove.
- `PRC-1.4` Positions are always 1..N without gaps.
- `PRC-1.5` Trashed videos leave the list;
- `PRC-1.6` restoring a video does not put it back.

### PRC-2 — Play through the list

- `PRC-2.1` **When** I press Play on the practice list, **then** the first video opens in the player with Next and
  Previous, following the list order;
- `PRC-2.2` Next on the last video and Previous on the first are disabled.
- `PRC-2.3` Linked videos in the list show "Open in browser" instead of a player.
