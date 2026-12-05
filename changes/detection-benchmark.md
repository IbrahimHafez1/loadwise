---
section: Added
---

- A per-rule detection benchmark (`npm run bench:detection`) scores performance, reliability, maintainability, security and accessibility rules one by one on small projects under `bench/recall/cases/detection-*`. Each project marks real positives and look-alike negatives, and the report lists hits, misses and false positives per rule, with high-impact rules in their own table, a per-checker summary of true positives, misses, false positives, recall and precision, and the size of the case set on the first line. Findings and expected cases are matched one to one, and a finding at least as close to a look-alike negative as to any positive counts as a false positive.
- CI runs the benchmark when the checkers, CLI, polyglot engine, dependencies or benchmark change. It fails on a miss or false positive that `bench/detection/known-failures.json` does not list, and when a rule's expect or clean cases differ from the inventory in that file, so dropping or swapping a manifest entry or a case cannot change the comparison set unnoticed. The report also names every rule below the 80% precision floor.
