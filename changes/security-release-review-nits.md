---
section: Fixed
---

- `path-traversal` accepts a Windows containment check written with backslashes on both sides, such as `path.resolve('C:\\data', name)` followed by `startsWith('C:\\data\\')`.
- `kysely-scope-unverified` reads `selectFrom('invoice as i')` as the `invoice` table and accepts a scope predicate on the alias.
- When one folder holds more than one of `Cargo.lock`, `deno.lock` and `bun.lock`, dependency advice prints a note naming the lockfiles it did not check.
- A malformed OSV batch answer gives the "unexpected answer" error instead of a raw `TypeError`, and an unreadable YAML file no longer stops the editor or pillar check for security files.
- `loadwise sec` and `loadwise check` list an unreadable or locked YAML or other security input file as skipped and scan the rest, instead of stopping.
