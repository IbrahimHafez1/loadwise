# Maintainability native syntax pilot

The maintainability scanner uses TypeScript's JavaScript parser. This pilot measures parser startup, parsing plus syntax-tree traversal, and node range parity against the vendored TypeScript native SDK. Neither backend runs maintainability rules in this harness. The scanner's engine selection is unchanged.

From a Loadwise checkout with its dependencies and the optional native compiler installed, run each pair in a separate process:

```sh
node bench/maintainability-syntax.mjs js js
node bench/maintainability-syntax.mjs native js
node bench/maintainability-syntax.mjs js ts
node bench/maintainability-syntax.mjs native ts
node bench/maintainability-syntax.mjs js mixed
node bench/maintainability-syntax.mjs native mixed
```

The pilot selects tracked project sources smaller than or equal to 48 KiB. It loads file contents before timing. First-file time includes loading the selected compiler and walking one file. The five warm passes reuse the compiler instance. A separate pass hashes each node's full start, token start, end, line and column in traversal order. Retained native source files are released after each parse.

## One Windows x64 run

The source revision was `83bcb3be`. Node v26.13.1 used bundled TypeScript 6.0.3 and native TypeScript 7.1.0-beta. Times are milliseconds.

| Workload   | Files | First file JS / native | Warm median JS / native |
| ---------- | ----: | ---------------------: | ----------------------: |
| JavaScript |    17 |              198 / 244 |                 21 / 27 |
| TypeScript |    48 |              213 / 228 |                 67 / 45 |
| Mixed      |    41 |              199 / 331 |                 40 / 34 |

All three workloads had matching node counts and range fingerprints. The synthetic CRLF and Unicode fixture and the incomplete TypeScript fixture also matched. The bundled parser returned two diagnostics for the incomplete fixture. The native retained source file did not expose a parse diagnostics array. The harness reports that case as JSON `null`.

Full scanner evaluation still requires running the same maintainability analysis with a native adapter, including malformed-file handling, unused-binding decisions, dependency data, and identical site-fix results. The existing native project API can supply syntactic diagnostics, whose cost would need to be included in the end-to-end comparison.
