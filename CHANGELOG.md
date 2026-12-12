# Changelog

## 3.0.3

- Fixed goal totals, week boundaries, the median session length, heatmap counts and PDF reread estimates.
- Track active intervals across pauses, midnight, file switches and pop-out windows.
- Guard writes during sync and check totals before repairing duplicates. See the [bilingual release notes](.github/release-notes/3.0.3.md).

## 3.0.2

- Fixed clean dependency installation with npm 11 and added an install check to catch lockfile incompatibilities before release.
- No changes to tracking, statistics, or stored data. See the [3.0.2 release notes](.github/release-notes/3.0.2.md).

## 3.0.1

- Added safeguards for local snapshot merges, session corrections, backup retention, and restores. See the [3.0.1 release notes](.github/release-notes/3.0.1.md) for details.
- Updated the English and Chinese guides.

See [GitHub Releases](https://github.com/tanzy226/obsidian-study-time-statistics/releases) for other 3.0 and 2.x updates.

## 2.2.0 — 2026-10-01

- Replaced clipped month/day labels in the 30-day charts with a relative 1–30 axis; exact dates remain available in each bar's tooltip.

## 2.1.0 — 2026-09-16

- Removed periodic full-history analytics while the panel is closed; added lazy revision caching, open-view data refreshes, and an explicit refresh action.
- Kept yearly, 30-day, and 24-hour charts compact and automatically aligned to the newest data on the right.
- Added optional start and end positions for each reading, with the latest end position shown as current reading progress.
- Added manual characters-read input and clearly labeled estimates when the field is left blank.
- Added total, unique-estimated, and repeated-reading characters, equivalent full passes, time per 1,000 characters, and notes reaching the end.
- Added per-entry character provenance, reading-position history, note-top current position, and cumulative characters read.
- Migrated all earlier coverage entries conservatively as estimated measurements through data version 5.

## 2.0.0 — 2026-09-09

- Made yearly, 30-day, and 24-hour charts denser, prevented date-label overlap, and automatically positioned scrollable charts at the newest data on the right.
- Added a redesigned Study Overview as the default dashboard home.
- Combined today and weekly reading, goal progress, week-over-week change, median session length, deep-reading share, verified-study share, and the highest-investment hour.
- Added a local revisit suggestion queue for notes not opened in seven days; suggestions never claim forgetting or mastery.
- Added compact goal and data pulses so incomplete or ambiguous records are visible without removing them.

## 1.3.1 — 2026-09-03

- Removed periodic full-history analytics recomputation while the statistics panel is closed.
- Made extended analytics lazy, revision-cached, and automatically refreshed only while the analytics view is open and relevant data changes.
- Added an explicit refresh action and reduced a full analysis from repeated storage loads to a single snapshot load.
- Kept the independent six-second automatic reading-time tracker unchanged.

## 1.3.0 — 2026-09-02

- Made yearly, 30-day, and 24-hour charts denser, prevented date-label overlap, and automatically positioned scrollable charts at the newest data on the right.
- Added private daily and weekly study targets with 28-day completion trends and goal streaks.
- Added a data-quality review queue for long low-interaction sessions classified as needing review.
- Added one-click confirmation of quiet study or interactive reading without silently deleting ambiguous time.
- Preserved all 1.2 data through a version 4 migration with conservative default goals.
- Updated transitive development dependencies to clear the release security audit.

## 1.2.0 — 2026-08-26

- Added a bilingual feedback center that opens GitHub forms for bug reports, inaccurate statistics, feature requests, and discussions without submitting local study data.
- Added optional, self-reported Reading Coverage without presenting it as absorption, understanding, memory, or mastery.
- Added per-reading coverage entries with correction and deletion, capped cumulative note coverage, and character-count snapshots.
- Added note and folder coverage summaries, a 365-day coverage heatmap, hourly coverage patterns, estimated covered characters, and character-based reading pace.
- Added a note-top coverage metric and quick recording action that remain outside the Markdown source and scroll with the note.
- Added local activity signals for new sessions: interactive, quiet study, needs review, and unclassified. Ambiguous sessions remain recorded for user review.
- Kept Reading Coverage disabled by default and preserved 1.1 data through a version 3 migration.

## 1.1.0 — 2026-08-20

- Added a searchable session-history workspace with manual session creation, editing, and deletion.
- Kept per-note totals, daily totals, open counts, and session records consistent when correcting history.
- Added timestamped local backups, automatic safety backups before destructive changes, and latest-backup restore controls.
- Migrated existing sessions to stable identifiers without discarding historical records.
- Serialized data mutations to reduce lost updates when multiple plugin events finish close together.
- Documented whole-vault synchronization through Obsidian Sync, iCloud, Nutstore, and similar providers; the plugin still makes no network requests and has no separate cloud account.

## 1.0.2 — 2026-08-10

- Adopted Obsidian's official ESLint and Stylelint configurations and resolved every reported source and CSS finding.
- Added runtime validation for persisted study records, daily history, sessions, and settings.
- Migrated the settings tab to Obsidian 1.13's searchable declarative settings API.
- Replaced unsafe fire-and-forget promises and raw DOM element creation with typed, supported patterns.
- Replaced the deprecated `builtin-modules` build dependency with Node's built-in module list.
- Raised the minimum Obsidian version to 1.13.0 to match the APIs used by the plugin.

## 1.0.1 — 2026-08-10

- Removed all dynamic `<script>` element creation from the production bundle by using the stable React 18 runtime.
- Added a regression test that rejects dynamic script injection patterns in `main.js`.
- Added GitHub build provenance attestations for every release asset.
- Replaced synthetic documentation examples with an approved, anonymized snapshot of real local statistics.
- Made the main GitHub README explicitly bilingual.

## 1.0.0 — 2026-08-10

- Initial public release as Study Time Statistics.
- Added inline, non-destructive per-note statistics that scroll with the document.
- Added session history, open counts, average and longest session metrics.
- Added a 365-day heatmap, 30-day trends, time-of-day and weekday distributions.
- Added five note rankings, folder summaries, recent sessions, and streak statistics.
- Added bilingual English and Simplified Chinese interface text and documentation.
