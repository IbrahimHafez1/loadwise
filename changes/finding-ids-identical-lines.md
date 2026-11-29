---
section: Fixed
---

Finding IDs distinguish identical flagged lines in differently named JavaScript or TypeScript declarations. If a third declaration contains the same flagged line, the existing copies keep their IDs. Copies with the same declaration path still use numbered suffixes. Existing reports may carry older IDs for duplicates, so rescan before targeting those findings with `--fix --only`. Existing baseline entries still match the same source text.
