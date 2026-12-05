---
section: Added
---

- A per-rule detection benchmark (`npm run bench:detection`) scores performance, reliability, maintainability, security and accessibility rules one by one on small projects under `bench/recall/cases/detection-*`. Each project marks real positives and look-alike negatives, and the report lists hits, misses and false positives per rule, with high-impact rules in their own table, a per-checker summary of true positives, misses, false positives, recall and precision, and the size of the case set on the first line. Each finding matches at most one expected case, and a finding on a look-alike negative counts as a false positive even when a real positive sits on the next line.
- CI runs the benchmark when the checkers, CLI, polyglot engine, dependencies or benchmark change. It fails on a miss or false positive that `bench/detection/known-failures.json` does not list, and when a rule's expect or clean case count differs from the inventory in that file, so dropping a manifest entry or a case cannot shrink the comparison set unnoticed.
