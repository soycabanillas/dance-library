# 0015 — Spec-gate mockups as private Claude pages

- **Status:** accepted · 2026-12-22 (`docs/process.md` § 1 and § 10, `docs/mockups.md`)

## Context

At the spec gate the user approved words. How a feature looks came up only at the merge gate, once it was built and
tested, when changing it costs the most. The user reads both gates on the phone too.

## Decision

- **A clickable drawing, not a prototype:** `scripts/mockup.ts` puts Claude's drawing of the new screens in a phone
  frame and a Mac frame, above the requirement and its criteria, as a private Claude page (the rules of ADR 0014:
  privacy check first, the address kept outside the repository, never a condition of the gate).
- **The app's real stylesheet, copied at that moment**, so the colours, sizes and breakpoints are the app's. Each frame
  is its own document with its own width, which is what makes the breakpoints work. A frame can't have its own kind of
  pointer, so its copy of the stylesheet has the touch rules set on (phone) or off (Mac).
- **Frames load files (`<iframe src>`), not text written inside the page (`srcdoc`):** Claude's page host can't review
  a page built the second way. Tried first on a private page: its files load, the styles apply at both widths, and
  messages pass between the page and its frames. The host sends messages of its own, so the page listens only to its
  frames.
- **Nothing is committed.** The criteria are the record of what was agreed; the screenshot tests are the record of how
  it looks.

## Alternatives

- **The real app with fake data on a branch:** exact, but it means building the feature before the gate.
- **Pictures in the chat:** no clicking, and one size at a time.
- **Generating the drawing from the React components:** needs the new component to exist, and a build step.

## Consequences

- The drawing copies the app's markup by hand, so it can differ from what ships. The merge gate's pictures show the
  real screens.
- Pages pile up in the user's Claude account until `/dl-cleanup` offers to delete those that are done with.
