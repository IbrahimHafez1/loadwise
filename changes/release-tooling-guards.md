---
section: Fixed
---

Fold stranded `[Unreleased]` entries and new fragments into existing release headings when re-running `npm run changelog -- <version>`, fail `release-fragments` when `[Unreleased]` is non-empty or the release heading is missing, require `--allow-partial` before `score-corpus --write-scores` overwrites `scores.json` on partial scans, and fail `--scorecard` when `scores.json` labels are stale.
