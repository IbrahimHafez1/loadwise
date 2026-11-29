# Contributing to Loadwise

Thanks for your interest in contributing to Loadwise.

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md). By participating, you agree to uphold it.

## Prerequisites

- **Node.js 22.13+** and **npm**
- Install dependencies including optional native packages (`@ast-grep/cli` and the `@typescript/typescript-*` native compiler binaries):

```sh
npm ci --include=optional
```

## Development Loop

Build the TypeScript sources (`npm run build` emits `.js` / `.cjs` files into `dist/`, mirroring the source folders) and run targeted tests while iterating:

```sh
npm run build
node --import ./dist/test/manual-session.js --test dist/test/shared/fix-resilience.test.js
```

For the language server and editor module tests:

```sh
node --import ./dist/test/manual-session.js --test dist/test/editor/*.test.js
```

Open this repository folder as a trusted workspace in VS Code or Cursor and enable the recommended Prettier extension; `.vscode/settings.json` formats supported files on save. Run `npm run format` to format files, `npm run lint` for correctness checks, or `npm run check` to verify formatting, lint and tests together.

To scan Loadwise itself, run `node dist/bin/loadwise.js check --config scripts/self-scan/loadwise.config.json`. That config excludes vendored files, tests, examples and benchmark workloads so they keep their intended behavior. `node dist/bin/loadwise.js perf -p examples` scans the bundled examples.

## Source conventions

The CLI and checkers are TypeScript (`.ts`) compiled by `npm run build` to ES modules (`.js`) under `dist/`. The security example tables under `lib/security/examples/` are `.cts` compiled to CommonJS (`.cjs`). `npm test` builds first and `npm run typecheck` checks without emitting. Import with the runtime extension (`.js` or `.cjs`). The compiler runs in `strict` mode.

- Write ES `import`/`export`, with imports at the top of the file. Oxlint rejects `require()`. Where load order or startup cost forbids a top-level import (the compiler must be chosen before the rules load, and `maint --staged` must not load TypeScript), load lazily in an async function with `await import()`.
- No `any` and no `as` assertions (`as const` is fine) in new code. Narrow with type guards, give a function a precise type, or use overloads. A deliberate exception needs a lint-disable comment that says why.
- Types shared by two or more files live in the `types/` folder of their area (`lib/performance/types/`, `lib/security/types/`, `lib/maintainability/types/`, `lib/shared/types/`, `test/types/`), one topic per file. Cross-pillar types are in `lib/shared/types.ts`. A type used by one file stays in that file.
- Comments wrap at 100 columns, and Prettier formats everything. The pre-commit hook in `hooks/` formats and lints staged files (`npm ci --include=optional` enables it).

## Where files belong

- Add checker code to the existing topic under `lib/<checker>/`, such as `lib/performance/request/` or `lib/security/exposure/`. Keep each rule and its implementation helpers in the topic that owns the behavior.
- Keep a helper next to its callers. Use `lib/shared/` when multiple checkers share the same behavior, and place the helper in the existing topic, such as `analysis/`, `fix/`, or `reporting/`. Keep checker-specific policy in the checker.
- Put tests under `test/<checker>/` in the closest matching topic. If a regular test falls outside the patterns in `scripts/run-tests.ts`, update the runner.

## Benchmarks

The full development workflow, including the in-memory SQLite benchmark, needs Node.js 22.13+.

```sh
npm run bench:patterns
npm run bench:scan
npm run bench:scan -- --large
npm run bench:traces
npm run bench:scorecard
npm run bench:corpus
npm run bench:recall
```

`bench:scorecard` rebuilds the scorecard from the stored scores and labels without scanning anything. `bench:corpus` scans each repository in `bench/corpus/manifest.json` from `../loadwise-corpus/<name>`, checked out at the pinned commit. A missing repository or one at another commit is skipped with a `skipped` line, so check that the run scanned what you expect.

The benchmark commands verify their expected results. The pattern benchmark compares equal application outputs. The scan benchmarks measure the checker itself; the large one checks 3,200 generated source files and verifies expected diagnostics. Real request latency depends on the workload, instrumentation and database. `bench:scorecard` writes `bench/corpus/scorecard.md`, and `bench:corpus` fails when a default-level rule with at least 10 reported findings (true plus false positives) is under 80% precision, unless `bench/corpus/precision-floor-exceptions.json` lists it. `bench:recall` scans the known-vulnerable and known-slow snippets in `bench/recall/cases`, prints the recall, and exits 1 while any case in `bench/recall/manifest.json` is missed. [PERFORMANCE.md](PERFORMANCE.md) has the measurements and methodology.

To repeat the optional six-package ORM declaration integration, run the commands below. The fixture typechecks the application, compares exact diagnostic locations and checks that clean controls stay quiet.

```sh
npm --prefix test/performance/integration/orms install --ignore-scripts --omit=optional --no-audit --no-fund
npm --prefix test/performance/integration/orms run verify -- --native
```

Earlier integration checks used PostgreSQL 18.0, MongoDB 8.2.3 and Redis 7.2.16: PostgreSQL and MongoDB each reported a scan of 20,000 records for one match, a deep page that walked 15,010 entries to return ten and a disk sort, and the indexed and keyset equivalents passed. Redis reported a real `KEYS` call, a batching finding for eight redacted `GET` reads and a request-local reuse finding for eight reads of a visible key.

## Docs site

The [Mintlify](https://mintlify.com) docs site lives in `docs/`, configured by `docs/docs.json`. Its guide pages (`docs/*.mdx` and `docs/checkers/*.mdx`) are written from `README.md` and `CONTRIBUTING.md`, so a change to either needs the same change on the matching page. Each rule under `docs/rules/` is also a site page. `npm run docs:rules` writes the rule lists between the `{/* loadwise:rules:start ... */}` markers of the checker pages and updates the Rules tab and legacy rule redirects in `docs/docs.json` (`test/shared/site-docs.test.ts` enforces this). MDX rejects HTML comments and a bare `<` or `{` in prose, so escape them with a backslash, as `\<` and `\{`.

When moving a published rule page, keep a one-link Markdown alias at its old GitHub path. Start the alias with the `loadwise:rule-alias` marker and add its path to `docs/.mintignore` so Mintlify serves the redirect.

## Before Opening a Pull Request

For a new rule or a large change, open an issue first so we can agree on the approach. Small fixes can go straight to a pull request. Report a vulnerability in Loadwise privately as [SECURITY.md](SECURITY.md) describes, not in an issue.

Run the full verification suite from the repository root:

```sh
npm run check
npm run bench:recall
```

`npm run check` runs Prettier format checks, `oxlint --deny-warnings`, `tsc -p tsconfig.json`, and the full Node test suite.

- Keep rules, autofixes, and `--help` docs in sync. Add a new rule page alongside the existing pages for that checker. Accessibility and maintainability pages live in `docs/rules/<checker>/<rule-id>.md`. Other checkers use `docs/rules/<rule-id>.md`. Copy a neighbouring page for the frontmatter and sections, then run `npm run docs:rules` to refresh the rule index in `README.md` and the docs site (`test/shared/docs-sync.test.ts` enforces this).
- Include focused positive and negative regression tests for any rule, parser, or autofix change.
- Insert a new rule id in sorted position in every rule registry list (`test/shared/registry-order.test.ts` enforces this), so parallel rule pull requests do not conflict.
- Keep commits small and focused: one logical change per commit (a rule, a fix, a refactor, a docs update), with its tests in the same commit, and a [Conventional Commits](https://www.conventionalcommits.org/) message such as `fix(rel): ...` or `feat(a11y): ...`. Don't mix unrelated changes, formatting sweeps or dependency updates into a feature commit. Each commit should build and pass its tests.
- Add a changelog fragment instead of editing `CHANGELOG.md`: one file `changes/<short-kebab-slug>.md` with `section: Added|Changed|Deprecated|Removed|Fixed|Security` in its frontmatter and the entry text as the body, written like a `CHANGELOG.md` bullet without the leading `- `. [changes/README.md](changes/README.md) has an example. This keeps open pull requests from conflicting over the same lines.
- Do not commit built `.js` / `.cjs` artifacts or `.tgz` archives (they are gitignored).

## Pull request scope and conflicts

Keep a pull request to one or two rules. A refactor that touches many rules or shared code goes in its own pull request, so it can be reviewed and reverted on its own.

Split larger work into independently reviewable PRs. Base independent branches on `main`. Stack a PR on another branch when it needs an unmerged prerequisite, and name the prerequisite in the description.

When branches touch the same behavior, coordinate the order of edits. Resolve overlapping source and test changes together to preserve both intended behaviors. For rule index conflicts, reconcile the rule pages and sorted registries, then run `npm run docs:rules`. Keep each PR's changelog fragment. Review the resulting diff against its base and rerun the affected tests.

## Review comments

Loadwise is precision-first: a false alarm costs more than a missed detection. These block a merge until fixed: false positives, crashes, wrong output, wrong fixes, and docs that misstate behavior. A missed case (recall widening) or a new syntax family does not block. Reply to it, open an issue or a tracked follow-up, and resolve the thread.

## Releasing (maintainers)

1. In a pull request, run `npm run changelog` to fold the fragments in `changes/` into `[Unreleased]`, bump `version` in `package.json` and `plugin/.claude-plugin/plugin.json`, and move the `[Unreleased]` notes in `CHANGELOG.md` under the new version.
2. After it merges, tag the merge commit `vX.Y.Z` and push the tag. The `release` workflow runs the full check and stages the npm publish through Trusted Publishing (no token).
3. Approve the staged version on npmjs.com with 2FA; only then does it go live. A `-` in the version (for example `v0.6.0-rc.1`) publishes under the `next` dist-tag instead of `latest`. Approve stages in version order and reject an older pending one, since approving it later would move the dist-tag back to the older version.
4. The workflow's GitHub release job waits up to two hours for the approval, then creates the GitHub release and, for a stable `v0.x` version, moves the `v0` Action tag. If it timed out, approve the version and re-run the failed job.
5. If the workflow fails after the stage step, settle the staged version on npmjs.com before re-running it. Re-staging the same version fails with `409 Conflict`, and the workflow's token cannot see or clear a pending stage. Approve it if the build was good, and the re-run skips straight to the GitHub release and `v0` tag, reusing a release that already exists; reject it to stage again from the re-run.

## License

By contributing, you agree that your contributions will be licensed under the [Apache License 2.0](LICENSE).
