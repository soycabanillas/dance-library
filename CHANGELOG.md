# Changelog

All notable changes. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow SemVer.

## [Unreleased]

### Added

- Project scaffolding: requirements v2 + linked videos (LNK), specs per area, ADRs 0001–0005, test strategy,
  traceability check, strict TypeScript, ESLint, Prettier, Vitest and Playwright.
- Core library (step 1): add YouTube/Instagram/TikTok/Facebook links as downloads or links only, playlists,
  duplicate detection by source ID, chapters as markers; Inbox import with originals kept until confirmed; shrinking
  to 720p H.264/AAC (≤ 60 fps, never enlarged, orientation kept); background queues with pause/resume/retry;
  categories with nested values, tags, details, bulk edit; library grid with filters, search, sort and New view;
  link ↔ download switching; JSON sidecar per video; Diagnostics page.
