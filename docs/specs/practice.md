# Spec — Practice list (PRC)

### PRC-1 — One ordered list

- **When** I add a video (from the player or in bulk), **then** it goes to the end of the list; adding one already in
  the list does nothing.
- I can drag to reorder (or use Up/Down), press "Move to top", and remove. Positions are always 1..N without gaps.
- Trashed videos leave the list; restoring a video does not put it back.

### PRC-2 — Play through the list

- **When** I press Play on the practice list, **then** the first video opens in the player with Next and Previous,
  following the list order; Next on the last video and Previous on the first are disabled.
- Linked videos in the list show "Open in browser" instead of a player.
