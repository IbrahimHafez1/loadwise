---
section: Fixed
---

`hooks/pre-commit.mjs` keeps retrying a Windows index replacement blocked by antivirus or the search indexer for up to 4 seconds with exponential backoff, instead of failing the commit after about a third of a second.
