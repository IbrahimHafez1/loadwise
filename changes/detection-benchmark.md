---
section: Added
---

- A per-rule detection benchmark (`npm run bench:detection`) scores performance, reliability, maintainability, security and accessibility rules one by one on small projects under `bench/recall/cases/detection-*`. Each project marks real positives and look-alike negatives, and the report lists hits, misses and false positives per rule, with high-impact rules in their own table and the size of the case set on the first line.
- CI runs the benchmark when `lib/` or `bench/` changes and fails only on a miss or false positive that `bench/detection/known-failures.json` does not list.
