---
section: Changed
---

- Node type definitions follow the Node 22 line, so the typecheck catches APIs newer than the supported `engines.node` minimum of 22.13. Dependabot skips their major updates.
- Pull requests request review from the maintainer through a `CODEOWNERS` file.
- Removed the unused PR-Agent configuration.
- Repository config cleanup: drop the Dependabot group for the hand-pinned native TypeScript binaries, drop stale root `.tsbuildinfo` references, keep Prettier off every example fixture, ignore the editor registry downloads, and document why the benchmark workflows pin `ubuntu-24.04`.
