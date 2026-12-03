# Loadwise

[![npm](https://img.shields.io/npm/v/loadwise)](https://www.npmjs.com/package/loadwise) [![check](https://github.com/IbrahimHafez1/loadwise/actions/workflows/check.yml/badge.svg)](https://github.com/IbrahimHafez1/loadwise/actions/workflows/check.yml) [![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/IbrahimHafez1/loadwise/badge)](https://scorecard.dev/viewer/?uri=github.com/IbrahimHafez1/loadwise) [![license](https://img.shields.io/npm/l/loadwise?cacheSeconds=3600)](LICENSE)

**[npm package](https://www.npmjs.com/package/loadwise)** · **[Documentation](https://loadwise.mintlify.app/)** · **[Accuracy Scorecard](https://github.com/IbrahimHafez1/loadwise/blob/main/bench/corpus/scorecard.md)** · **[Sponsor](https://github.com/sponsors/IbrahimHafez1)**

[Quick Start](#install--quick-start) · [Commands](#commands) · [GitHub Action](#github-action) · [AI Agents & Editor](#use-with-ai-coding-agents) · [Rule Reference](#full-rule--checker-reference) · [Sponsors](#sponsors)

![Loadwise finds repeated array lookups, previews a Set-based edit with loadwise fix, applies it with --apply, and checks the project again](https://raw.githubusercontent.com/IbrahimHafez1/loadwise/a18e6e8fd6adbe89ace3f2f0a638471e85d189a7/docs/assets/cli-workflow.gif)

You already run `tsc`, ESLint, and CI. None of them stop a pull request that starts a PostgreSQL transaction on a connection pool and accidentally sends `BEGIN`, `UPDATE`, and `COMMIT` to different connections:

```ts
// transfer.ts — passes tsc and ESLint cleanly
import type { Pool } from 'pg';

export async function transfer(pool: Pool, fromId: string, toId: string, amount: number) {
  await pool.query('BEGIN');
  await pool.query('UPDATE accounts SET balance = balance - $1 WHERE id = $2', [amount, fromId]);
  await pool.query('UPDATE accounts SET balance = balance + $1 WHERE id = $2', [amount, toId]);
  await pool.query('COMMIT');
}
```

With **Node.js 22.13.0 or later**, run `npx loadwise check` locally—no config file, no API key, no network upload by default (opt-in crash reporting stays off unless you run `npx loadwise --report-crashes check`, set `LOADWISE_CRASH_REPORTS=1`, or configure a valid `LOADWISE_SENTRY_DSN`), and your source files stay untouched. This excerpt focuses on the reliability checker.

```text
$ npx loadwise check --only rel
Scope: . (all files)
Checkers: rel

== Reliability ==
[pg-transaction-on-pool] critical (2 findings)
  Why: Each pool.query() can run on a different connection, so BEGIN and COMMIT do not share one
       transaction. Use `const client = await pool.connect()`, run every statement on `client`, and
       call `client.release()` in finally.
  transfer.ts:5:14 #245ca194d514
```

Both findings point to the same review-marked fix. Preview the edit for the first finding and apply it after reviewing the diff.

```sh
npx loadwise fix --only rel --id 245ca194d514 --dry-run
npx loadwise fix --only rel --id 245ca194d514
```

The full rescan reports zero findings.

```text
$ npx loadwise check
Scope: . (all files)
Checkers: perf, rel, maint, sec, a11y

== Performance ==
1 file checked, 0 findings.

== Reliability ==
1 file checked, 0 findings.

== Maintainability ==
1 source file, 0 findings, 0 contract findings.

== Security ==
1 file checked, 0 findings.
```

_Loadwise skips accessibility on projects without frontend sources._

## Five Checkers in One CLI

Loadwise checks TypeScript and JavaScript projects—deepest on backend and database code, plus React, Next.js, Vue, and Angular frontends:

- **Performance** (`loadwise perf`): N+1 queries, ORM/SQL query integrity, blocking sync calls, quadratic collection loops, React/Vue/Angular render & cleanup issues, schema-aware indexes, OpenTelemetry traces, and optional read-only DB inspection.
- **Reliability** (`loadwise rel`): transaction-client escapes (`pg`, Prisma, TypeORM), unreleased checkouts, unhandled rejections and swallowed errors, missing HTTP/pool timeouts, idempotency keys, migration lock risks, and breaking OpenAPI changes.
- **Maintainability** (`loadwise maint`): deep nesting, branch complexity, duplicate implementations, dependency cycles, and declared architecture boundaries.
- **Security** (`loadwise sec`): request-to-sink injection, auth/crypto flaws, exposed secrets (including client bundles), unsafe HTML/URLs, Docker/Compose checks, row-scope verification, and optional `--online` advisories.
- **Accessibility** (`loadwise a11y`): missing alt text, unlabelled controls, non-interactive click handlers, invalid ARIA, and missing page language in JSX, HTML, Vue, Svelte, and Angular templates.

See the **[corpus rule scorecard](https://github.com/IbrahimHafez1/loadwise/blob/main/bench/corpus/scorecard.md)** for measured precision and recall across 17 pinned open-source repositories, and **[docs/rules](https://github.com/IbrahimHafez1/loadwise/tree/main/docs/rules)** for per-rule documentation.

A [Playwright case study](docs/case-studies/playwright-launch-server.mdx) follows a Loadwise finding through reproducible CLI behavior and upstream verification.

> **Pre-1.0.** Loadwise is under active development. Rule IDs, CLI flags, the JSON report, and config schema can change in a minor release (see [CHANGELOG.md](https://github.com/IbrahimHafez1/loadwise/blob/main/CHANGELOG.md)). False-positive reports are the most useful feedback: [open one](https://github.com/IbrahimHafez1/loadwise/issues/new?template=false-positive.yml).

## Install & Quick Start

Use Node.js 22.13.0 or later. Install Loadwise in the project with `npm install --save-dev loadwise`, or use `npx` for a one-off run.

```sh
npx loadwise check                            # scan the project
npx loadwise explain array-repeated-membership # understand a rule
npx loadwise explain --list --checker perf    # browse rule IDs
npx loadwise fix                              # preview automatic edits
```

See the [companion lint setup](docs/quickstart.mdx#use-loadwise-alongside-a-linter) for a reproducible overlap check and a CI example.

Run `npx loadwise fix --apply` to apply the automatic edits. To work on local changes only, use `npx loadwise check --uncommitted` and `npx loadwise fix --uncommitted`. Use `npx loadwise --version` to see the installed version.

Use `npx loadwise fix --patch > preview.diff` to export edits without changing project files. Add `--record-reversal` to an applied fix to keep a private receipt, then use `npx loadwise fix --reverse <run-id>` to preview undoing that run.

Use `npx loadwise fix --polyglot-preview <sha256> --id <finding-id>` to review a supported Python debugger edit without writing files. Save the ID from a maintainability scan and the SHA-256 of the original file.

After your first scan, [share a useful finding or a false positive](https://github.com/IbrahimHafez1/loadwise/issues/203). One rule ID and a sentence about what you fixed or why the code was safe are enough. If Loadwise helped, [give it a star on GitHub](https://github.com/IbrahimHafez1/loadwise). To contribute code or docs, [pick a good first issue](https://github.com/IbrahimHafez1/loadwise/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22).

**With an AI coding agent**, say **“Run Loadwise”** in your project chat. The agent runs the installed CLI directly, verifies findings against callers and tests, and asks before making edits. [Active-agent workflow and optional MCP setup](#using-loadwise-with-an-active-coding-agent)

### Try a finding and a fix

From a project with `loadwise` installed, copy the bundled example to a disposable file and scan it:

```sh
node -e "require('node:fs').copyFileSync(require.resolve('loadwise/examples/slow.ts'), 'loadwise-demo.ts', require('node:fs').constants.COPYFILE_EXCL)"
npx loadwise perf loadwise-demo.ts
npx loadwise explain array-repeated-membership
npx loadwise perf loadwise-demo.ts --fix --only FINDING_ID
npx loadwise perf loadwise-demo.ts
```

Replace `FINDING_ID` with the `#id` printed by the first scan, then remove `loadwise-demo.ts` when finished. In your own application, install dependencies and generate any ORM client (`npx prisma generate`) first, then check stderr coverage notes for any skipped inputs. Start with `--min-impact high` to triage large reports.

The [packaged examples guide](examples/README.md) includes an offline exercise and clean control for each checker, plus a Python scan.

### Read-only Node.js scan

```js
import { scan } from 'loadwise';

const result = await scan({ directory: './app', checkers: ['performance'] });
if (result.status === 'invalid-input') throw new Error(result.notes);
for (const finding of result.report?.performance?.findings ?? []) {
  console.log(finding.ruleId, finding.file, finding.line);
}
if (result.status === 'incomplete') console.error(result.notes);
```

`scan()` runs the installed `loadwise check --json` in the selected directory, which defaults to the caller's working directory. Its options include `checkers`, `config` (relative to that directory), `workspace`, and one Git scope (`staged`, `uncommitted`, or `changedSince`). Findings and `_coverage` use the CLI report format.

Use `status` to check coverage. A complete scan can return findings. An incomplete scan preserves the CLI exit code, any available report, and diagnostic notes. For example, a selected source checker that lacks a project configuration can return no report with exit code 0. A checker explicitly marked `not-applicable` counts as complete. Invalid scan arguments or configuration return `invalid-input` with notes. This first API covers read-only checks.

## Commands

Generate shell completion with `loadwise completion bash` or `loadwise completion powershell`. Save and source the script for the current session to complete commands, options, checker names and project paths. See the [shell completion examples](https://loadwise.mintlify.app/commands#shell-completion).

| Task                                  | Commands                                                                                                                                                                                                                            |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scan a project or branch              | `loadwise check [directory]`, `loadwise check --uncommitted`, `loadwise check --changed-since origin/main`, `loadwise check --staged`                                                                                               |
| Understand a finding                  | `loadwise explain <rule-id>`                                                                                                                                                                                                        |
| Preview or apply edits                | `loadwise fix` previews automatic fixes. `loadwise fix --apply` writes them. `loadwise fix --id <finding-id>` writes one selected fix.                                                                                              |
| Focus on one checker                  | `loadwise check --only perf`. Choose from `perf`, `rel`, `maint`, `sec`, and `a11y`. Each also has a direct command for specialized options.                                                                                        |
| Review migrations or API changes      | `loadwise rel migrations`, `loadwise rel contracts`                                                                                                                                                                                 |
| Investigate slow database operations  | `loadwise perf db` for database inspection, `loadwise perf plan <file>` for an execution plan, `loadwise perf traces <file>` for an OTLP trace                                                                                      |
| Check dependencies or other languages | `loadwise sec deps --online`, or `polyglot` under `loadwise perf`, `loadwise rel`, or `loadwise sec`                                                                                                                                |
| Inspect module dependencies           | `loadwise maint --graph <file>`                                                                                                                                                                                                     |
| Install editor diagnostics            | `loadwise editor setup` detects the editor or lets you select one. Use `--editor stdio` for a custom language client.                                                                                                               |
| Connect a coding agent                | `loadwise agent mcp --print-config`, `loadwise agent init`. Use `agent init --mode ask` or `--mode auto` to configure edit permissions. See `loadwise agent --help` for review prompts, pending reports, history, and verification. |
| Report a false positive               | `loadwise report-fp --rule <rule-id>`                                                                                                                                                                                               |

Run `loadwise check --help` for scan options and `loadwise fix --help` for edit options. Bare `loadwise` runs the configured checks in the current directory. Use `--skip maint` to run every checker except maintainability. Both `--only` and `--skip` on `check` accept short and full checker names, such as `--only perf,security`.

`check` accepts these flags and passes them to every selected checker:

- `--json` prints one object with a key per selected checker, `{ "performance": report, "reliability": report, "maintainability": report, "security": report, "accessibility": report }`. A checker with no usable report has `null`. The optional `_coverage` object marks checks that failed or produced partial results as `incomplete` with their exit code. It marks accessibility as `not-applicable` with reason `no-frontend-sources` when there are no frontend sources. A bare `null` still counts as unavailable in `agent verify`.
- `--format text|json|sarif|github|gitlab|junit|checkstyle|markdown|html` picks the combined report format. The checker commands accept `text`, `json`, `sarif`, and `github`. `--json` is an alias for `--format json`. Exit codes do not depend on the format.
- `--include-contextual` also shows lower-priority findings (one-off blocking calls in CLI startup, test and seed sources and similar), each with its reason. JSON counts the hidden ones in `contextualFindingCount`; in the expanded view they appear in `findings` with a `contextualReason`.
- `--uncommitted` checks all local changes since `HEAD`, including staged and unstaged lines and untracked files. It requires an initial commit. Choose one change filter per run. `--staged` or `--changed-since <git-ref>` reports only findings on changed lines (see [Changed lines](#changed-lines)).
- `--fail-on contract|all` sets the exit threshold. By default, performance, reliability, security and accessibility fail on displayed findings, and a full maintainability scan fails on contract violations. Changed-line maintainability scans fail on any displayed finding. Configured rule levels can change these defaults.
- `--min-impact <low|medium|high|critical>` reports only findings at that level or above (see [Impact levels](#impact-levels)).
- `--config <file>`, `--ignore <rule-id>` and `--workspace <name|path>` are described under [Configuration](#configuration); `--online` adds the [dependency checks](#dependency-checks).
- `--write-baseline [file]` records the current findings and `--baseline [file]` reports only findings not recorded. The default file is `loadwise-baseline.json` in the checked directory, with one section per checker; the checker commands take the same flags and read or write only their own section. Entries match on rule, file and flagged code, with a count per entry so N recorded copies allow N findings. Refreshed JavaScript and TypeScript baselines also match after spacing changes and removal of optional statement-ending semicolons. Text output ends with `N baseline findings hidden.` and `--json` adds `baselineHidden`. A full comparison reports unmatched entries in `baselineStale`; a partial one, such as a changed-line or single-file scan, reports `null`. Refresh the baseline using its original scope and settings. Not combinable with `--fix`, and `--write-baseline` not with `--staged` or `--changed-since`. `loadwise rel migrations` keeps its own baseline.

SARIF includes ordered trace locations, related locations and known source ranges. Optional locations that cannot be resolved are omitted. Trace steps omit the source snippets shown in local reports. Review exports before sharing them because related-location messages and replacement suggestions can contain source details. Rule descriptors carry default alert levels and registered Loadwise impact. Rules with reviewed weakness mappings carry CWE tags. Rule impact is a Loadwise label, while precision and numerical security scores require separate evidence. [SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html) · [CWE-79](https://cwe.mitre.org/data/definitions/79.html) · [CWE-89](https://cwe.mitre.org/data/definitions/89.html) · [CWE-918](https://cwe.mitre.org/data/definitions/918.html)

SARIF replacement suggestions require an automatic, nonconflicting single-line change in a regular, in-project UTF-8 file of at most 1 MiB. All runs in the report verify original lines against a shared snapshot per target and record its SHA-256 hash. A consumer should check that the current file matches this hash before applying a replacement. Fix verification allows up to 256 distinct project and target path resolutions and 8 MiB of source reads per report. Missing paths count toward that limit. If verification exceeds either budget or cannot resolve a path for another reason, the report keeps every finding and leaves out replacement suggestions. GitHub Code Scanning documents support for code flows and can link related locations referenced in an alert message. Use a fix-capable SARIF viewer to inspect replacements. [GitHub's SARIF support](https://docs.github.com/en/code-security/reference/code-scanning/sarif-files/sarif-support)

**Exit codes:** **0** passed, **1** a checker met its exit threshold, **2** invalid input or configuration in any checker, a checker that produced no result, or a scan that skipped a file. A JavaScript or TypeScript file that does not parse, or whose analysis fails, is skipped while every other file is still reported; it is named on stderr and in a `skippedFiles` array of `{ file, reason }` in `--json` output (also with `--fix` and `--write-baseline`). `check` keeps that checker's findings, marks its SARIF run as not successful and emits a GitHub warning for each skipped file. A file that exists but cannot be read (the schema snapshot, `package.json`, a review directive) prints a note on stderr; an absent file stays silent.

**Projects and workspaces.** The source checkers use the directory's `tsconfig.json` or `jsconfig.json`. Without one, `check` looks for workspace packages (`package.json` `workspaces`, `pnpm-workspace.yaml` or `lerna.json`) and checks each one's config in one report, grouped per package. A package with a `package.json` and no config has its JavaScript and TypeScript sources inferred from the project inventory and checked with ES2022 and NodeNext defaults; a package whose TypeScript sits under a sub-folder's own `tsconfig.json` still needs a config at its root. When performance and reliability are selected together, they share a type-check unless a baseline is being written. A complete text scan with automatic fixes prints a scoped `loadwise fix` preview command when the fix command supports the scan filters. For specialized filters, review the individual findings and their checker-specific fix commands.

**Cache.** `loadwise check` reuses the previous result for an unchanged Git project from the `loadwise` folder of the OS cache directory. Any edit to a tracked or untracked (not ignored) file, a package install that rewrites `node_modules`, a different flag or a new Loadwise version runs a fresh scan; `LOADWISE_NO_CACHE=1` always scans afresh. Fixes, `--staged`, `--changed-since`, `--online` and `--write-baseline` runs are never cached.

Set `LOADWISE_SCAN_CACHE_DEBUG=1` to see per-checker hits, misses, bypasses and the cache directory on stderr. See the [cache settings](docs/commands.mdx) for retention and isolated roots.

**Memory.** On large projects the checkers run with a larger Node memory limit, 60% of the machine's memory, at least 4096 MB and at most 16384 MB (never below Node's own default). A `--max-old-space-size` you set in `NODE_OPTIONS` is never overridden. Direct `loadwise perf`, `loadwise sec` and `loadwise maint` runs re-launch once to apply the limit. If a checker still runs out of memory, `check` names it and the limit it had, tells you to raise it with `NODE_OPTIONS=--max-old-space-size=<megabytes>`, and exits 2. The native engine (`--engine native`) uses much less memory on most projects.

### Fixes

```bash
npx loadwise fix                                  # preview automatic edits
npx loadwise fix --apply                          # apply automatic edits
npx loadwise fix --all                            # generated edits eligible for bulk application
npx loadwise fix --all performance security       # only the named checkers
npx loadwise fix --all --dry-run                  # preview all edits eligible for bulk application
```

A preview prints the diff and a matching apply command when automatic edits are available. The existing `--yes` spelling also applies automatic fixes. Add `--dry-run` to preview an explicit write mode such as `--all` or `--id`.

Use the same directory, project configuration, workspace, and changed-line selection when going from a scan to a fix:

```sh
npx loadwise check ./apps/store --only perf --changed-since origin/main
npx loadwise fix ./apps/store --only perf --changed-since origin/main
npx loadwise fix ./apps/store --only perf --changed-since origin/main --id FINDING_ID
```

`--config <file>` selects the project configuration. Repeat `--workspace <name-or-path>` to select packages. Use `--uncommitted`, `--staged`, or `--changed-since <ref>` to limit edits to changed lines. A generated edit that needs lines outside that scope is skipped as a whole. With `--staged`, a file that also contains unstaged edits is deferred because its working-tree line numbers can differ from the index. Fixes edit the working tree and leave staging to you. Prefix a directory that shares a checker name with `./`, as in `loadwise fix ./perf --dry-run`.

On combined commands, `--only` selects checkers. On `fix`, `--id` selects individual findings and `--rule` filters by rule. Repeat `--id` or pass comma-separated IDs to select several. Selecting a review-marked edit by ID authorizes that edit. Preview it with `--dry-run`. If any requested ID is missing, ambiguous, or cannot be applied, the selection exits with code 2 before writing edits. The direct checker spelling, such as `loadwise perf --fix --only <id>`, also works.

Checker names (`performance`, `reliability`, `maintainability`, `security`, `accessibility`) are separated by spaces; with none, Loadwise uses the project's configured checkers. `fix` lists manual changes and findings that need individual review by location and ID; a fix that touches lines reserved for review also needs individual review. Loadwise checks the remaining edits together before writing, and performance and security share a type-check when both are selected. It exits 2 if a selected checker fails or is skipped, source lines have changed, or automatic fixes conflict, and 0 on success even when manual findings remain. Manual findings have no generated edit; with `--all`, inspect the diff and run your tests, especially for schema changes and edits that alter behavior. `fix --json` includes `dryRun`, `changedFiles`, proposed or applied edits in `applied`, outstanding manual and review findings, refused fixes in `notApplied`, and follow-up instructions. In a preview, `changedFiles` counts files the edits would change.

Bare `loadwise fix` and `--dry-run` show the generated edits before project formatting. Each applied JavaScript or TypeScript fix adds a `// Loadwise <rule-id>: <why>` comment above the fixed statement. By default Loadwise uses project-local Prettier with its configuration and `.prettierignore`. To allow a trusted project's local Biome installation, set `LOADWISE_ALLOW_BIOME=1` in the environment of the fix command. This permits Biome to run with your account permissions while Loadwise prepares edits, including the probe that determines whether a file is excluded. A later refusal can still leave the edits unapplied. Loadwise looks for Biome and its config between the file and the formatting root, prefers Prettier when both tools are installed in the same package, and keeps the unformatted fix if Biome would change unrelated lines. Use `--no-format` to skip all project formatters, including probes. `--no-comments` and `--no-format` disable comments and formatting for both `fix` and per-checker `--fix`. `fix` also takes repeatable `--rule <rule-id>` filtering and `--no-verify-types` (skip the post-edit TypeScript check).

Maintainability `--fix` limits edits to the checked project. Performance, reliability, security, and accessibility `--fix` use the containing Git repositories of the checked projects or explicitly named source files, so fixes can include shared files such as a schema at a monorepo root. Outside a Git repository, they use the project root. Per-checker fixes refuse hard-linked files and symbolic links that are dangling or resolve outside those limits. Existing files keep their permissions when replaced.

Some transformations always need individual review: making a locally used constant private can affect consumers outside the scan; sharing a private helper between sibling TypeScript modules changes the files included in the build; narrowing a whole-table Drizzle update to rows with differing values can affect locking, triggers and affected-row counts; an upload size limit (the 10 MiB example can reject valid uploads, so check existing gateway or Multer limits); and the Mongoose `.lean()` rewrite, because a lean result skips schema defaults, getters and virtuals. For private TypeScript applications that control their consumers, `npx loadwise fix --all --recipe verified-private-types` also makes locally used type declarations private, after checking the edits with the bundled TypeScript compiler; omit it when other repositories import your types.

A local CommonJS recipe encodes your own policy for a manual finding, run alongside the built-in fixes with `npx loadwise fix --all reliability --recipe ./loadwise-fixes.cjs`:

```js
module.exports = {
  'rel/swallowed-error'({ finding, source }) {
    if (finding.file !== 'scripts/refresh-cache.ts') return null;
    const before = source.split(/\r?\n/)[finding.line - 1];
    if (before?.trim() !== '} catch {}') return null;
    return [{
      line: finding.line,
      before,
      after: before.replace('catch {}', "catch (error) { throw new Error('Cache refresh failed', { cause: error }); }"),
    }];
  },
};
```

Keys are `perf`, `rel`, `maint`, `sec` or `a11y` followed by `/` and the rule ID. A handler receives the finding and the source file text and returns exact, whole-line replacements in that file, or `null` to leave the site manual. Recipes run only where there is no built-in fix, and their edits are validated together before writing. Explicitly supplied recipe files execute as local JavaScript during both preview and apply. Use only trusted recipes and keep handlers free of side effects.

### Per-checker fixes and dismissals

The source-check commands (`perf`, `rel`, `maint`, `sec` and `a11y` on a project or files, not subcommands such as `perf traces`, `rel migrations` or `sec deps`) take `--fix` (asks **y**es, **n**o, **a**ll remaining or **q**uit for each fix; needs a terminal), `--fix --yes` (applies eligible fixes without asking) and `--fix --only <id>[,<id>...]` (applies exactly those fixes, no prompt or terminal needed). With `--json`, `--only` prints `{ applied, alreadyApplied, failed }`: an id whose change an earlier id already made, such as a shared `Set`, is in `alreadyApplied`; an unknown id, a finding without a fix or a stale fix is in `failed` and the exit code is 2. `--fix` cannot be combined with `--watch` or `--graph`, or with `--json` except with `--only`, and `--yes` is valid only with `--fix`. A fix applies only where the original lines still exist and never overwrites an existing file. With `--json`, a fix is `fix = { changes: [{ file, line, before, after, create? }], note? }`, where `create` holds a whole new file such as a migration; findings also carry `fixable`. The id hashes the rule, the file and the flagged line's text, so it survives edits above the finding. If identical findings occur in differently named JavaScript or TypeScript declarations, the ids also hash those names. Remaining collisions receive numbered suffixes.

To keep an intentional site, put a comment on its own line immediately before the diagnostic line (line 1 for a whole-file finding such as `large-module`), naming one exact rule and a reason. The comment makes every eligible finding of that rule on the diagnostic line contextual, including findings introduced by later edits to that line. Use `--include-contextual` to see those findings. Declared contracts (CI contract rules, `file-placement`, `folder-boundary`, `data-access-boundary`, `query-mutates-state`, configured row scopes) and Prisma transaction-client escapes and read-modify-write findings cannot be lowered this way.

```ts
// loadwise-reviewed pg-query-in-loop -- Each iteration measures a separate query-plan sample.
await client.query(statement);
```

### Changed lines

```sh
npx loadwise perf --staged                       # lines added or modified in the git index
npx loadwise perf --changed-since origin/main    # lines changed in the working tree since a ref
npx loadwise maint --staged .
```

These report only findings on changed lines, each with its id, the exact `--fix --only <id>` command when an automatic fix exists, and the `loadwise-reviewed` comment that dismisses it. `--json` keeps the usual shape, filtered, and the exit code is 1 when findings remain. With no changed supported source files the command exits 0 before TypeScript loads. Only the changed files are analysed as roots while imports still resolve through the project; untracked files count as fully changed with `--changed-since`, and a file with unstaged edits can report lines that differ from the staged version. `schema.prisma` findings are not part of this mode. The direct `perf`, `rel`, `sec` and `a11y` source commands accept these Git filters when scanning a project. Use the unified fix command to keep the same filter when applying an edit, for example `loadwise fix --staged --only perf --id FINDING_ID`. Maintainability also supports `loadwise maint --staged --fix --only FINDING_ID` and the equivalent `--changed-since` form.

For maintainability, a JS/TS function-level finding (`high-branch-complexity`, `deep-control-flow`) is kept when a changed line falls anywhere inside its function, and `--fail-on` defaults to `all`. When at least 600 files changed, the full scan runs and is filtered to the changed lines; otherwise `duplicate-implementation` is skipped and `dependency-cycle` only sees cycles made of the changed files' imports.

## Configuration

One optional file, `loadwise.config.json`, sets the defaults for every checker. `loadwise check` looks for it in the checked directory and each checker command (`loadwise perf`, `rel`, `maint`, `sec` or `a11y`) in the project folder; `--config <file>` on `check` (`--loadwise-config <file>` on the checker commands) names another one. Add `$schema` for editor completion and validation.

Select a `.jsonc` file explicitly to use `//` line comments or `/* … */` block comments. Keep the rest of the file in strict JSON syntax. Syntax errors identify the file and include the line and column when available.

```json
{
  "$schema": "./node_modules/loadwise/schema/loadwise.config.schema.json",
  "checkers": ["perf", "rel", "maint"],
  "ignore": ["generated/**", "scripts/**"],
  "rules": {
    "duplicate-implementation": "warn",
    "array-repeated-find": "off",
    "pg-query-in-loop": { "level": "error" }
  },
  "overrides": [{ "files": ["src/legacy/**"], "rules": { "high-branch-complexity": "off" } }],
  "performance": {
    "parallelReads": [{ "from": "@app/reads", "exports": ["fetchUser", "fetchPosts"] }]
  },
  "maintainability": {
    "exclude": ["vendor"],
    "placement": [{ "suffix": ".controller.ts", "under": ["src/controllers"] }]
  }
}
```

- `checkers` is the default selection for `loadwise check`; `--only` and `--skip` override it.
- `ignore` excludes paths from scanning, reporting and project-wide checks such as duplicate detection. Globs are relative to the config file. `*` matches within a folder, `**` any depth, `?` one character and `{a,b}` alternatives. A folder pattern also covers its descendants. The last matching entry wins, so `["generated", { "include": "generated/reviewed" }]` keeps the reviewed subtree. A leading `!` in a string pattern matches a literal `!`. Git and built-in exclusions still apply.
- `rules` sets each rule to `"off"` (its findings are dropped), `"warn"` (reported, but never changes the exit code) or `"error"` (reported findings always count, even under `--fail-on contract`). A hidden contextual finding is not reported, so it never counts. The object form `{ "level": "warn", "options": { ... } }` sets thresholds for rules that take them, such as `maxDepth` or `maxComplexity`; the [config schema](schema/loadwise.config.schema.json) lists each rule's options, and an unknown option exits with code 2.
- `overrides` apply `rules` to the files matching `files`; a later override wins over an earlier one and over `rules`.
- `performance` holds the query policy (see [Project-defined access policy](#project-defined-access-policy)), and `maintainability` holds the maintainability policy (see [Project rules](#project-rules)). `--policy file.json` and `--config file.json` name a policy file for one run and beat the config sections.
- `--ignore <rule-id>` (repeatable, on `check` and every checker) adds a rule to `"off"` for one run and beats the config.
- `--workspace <name|path>` (repeatable) limits every checker to some workspace packages.

An unknown key or rule id, a wrong level or a malformed section exits with code 2 and lists each problem. Rule ids come from the registered checkers, so a rule id that no checker has yet is rejected. The config applies to source checks and the `polyglot` commands. `rel contracts` reads `loadwise.config.json` in the current directory, or the file named by `--loadwise-config <file>`, and applies `ignore` and the rule levels in `rules` and `overrides`. An ignored file can still supply inherited properties when an included NestJS DTO extends a class from that file. In that case, any finding points to the included DTO. `rel migrations`, `perf db`, `perf traces` and `perf plan` do not read the config.

## Impact levels

Every finding carries an impact level, shown after the rule in text output, where the most severe finding comes first within each file. JSON findings carry it as `impactLevel` (`impact` is the before/after estimate). `--min-impact <low|medium|high|critical>` reports only findings at that level or above, and the filtered ones do not count toward the exit code; an unknown level exits 2. The rule tables list each rule's default level, and dependency findings use the advisory severity.

- `critical`: data loss or corruption, an outage or a lock risk in production.
- `high`: a per-request scaling problem such as an N+1 or query in a loop, a deep offset, a missing foreign-key or filter index, an HTTP call without a timeout, or a dependency cycle with load-time effects.
- `medium`: a measurable but local cost, or significant maintainability debt.
- `low`: a micro-optimization or a readability issue.

## GitHub Action

The repository root is a composite action that runs `loadwise check`, prints annotations on the pull request and uploads SARIF to code scanning.

```yaml
name: loadwise
on: pull_request
permissions:
  contents: read
  security-events: write
jobs:
  loadwise:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: IbrahimHafez1/loadwise@v0
        with:
          changed-only: true
          fail-on: contract
```

| Input          | Default         | Meaning                                                                                               |
| -------------- | --------------- | ----------------------------------------------------------------------------------------------------- |
| `checkers`     | all             | Passed to `--only`, for example `perf,rel,a11y`.                                                      |
| `path`         | `.`             | Directory to check.                                                                                   |
| `changed-only` | `false`         | Compare changed lines against the event base or `base-sha`.                                           |
| `base-sha`     | Event base      | Full commit SHA to use for a changed-only run.                                                        |
| `fail-on`      | checker default | Passed to `--fail-on` (`contract` or `all`).                                                          |
| `upload-sarif` | `true`          | Uploads the SARIF report with `github/codeql-action/upload-sarif@v4`; needs `security-events: write`. |
| `annotations`  | `true`          | Prints findings as workflow annotations.                                                              |

The action installs its locked runtime dependencies in a runner temporary directory and runs the source at the selected action ref. SARIF and workflow annotations share one scan. The checker exit code is applied after the SARIF upload step.

## Use with AI coding agents

Ask your coding agent to run Loadwise. On its first check or fix, the CLI gives a recognized agent the review workflow on stderr: a check lets the agent inspect every scoped finding, earlier edit, caller and test, and a fix request also lets it apply or adapt justified changes. The agent can read the full workflow with `loadwise agent instructions`. The first run works in a fresh checkout and leaves project instruction files and Git hooks alone.

Loadwise recognizes agent shell markers from Codex, Claude Code, Cursor, Gemini CLI and GitHub Copilot, as well as tools that identify themselves with `AI_AGENT`. An integration that supplies no marker can set `LOADWISE_AGENT=1` in its tool subprocess. Set `LOADWISE_AGENT=0` on a command to disable detection. Commands typed in plain Git Bash or an ordinary IDE terminal run normally. A shell opened inside an agent can inherit its markers.

For persistent project instructions, or to have a future agent review fixes you run manually in a terminal, run `npx loadwise agent init`. It updates the managed section of `AGENTS.md`, imports it from `CLAUDE.md` and enables history for manual CLI fixes too.

Agent-run CLI fixes save their actual edited hunks locally from the first fix. For earlier fixes and saved review decisions, run `loadwise agent history` from the checked project, optionally with a checker name such as `maintainability`. History stays under the user's local state directory and can include excerpts of project source. For unrecorded edits, including edits made on another machine, use an earlier report or a known diff.

Agents check that every finding has a disposition with the original scan, the relevant history and the rescan. The outcomes file is an object with an `outcomes` array whose entries supply `checker`, `id`, `status` (`fixed`, `verified`, `intentional`, `false-positive` or `deferred`) and specific `evidence`. For a narrower request, provide only the authorized findings in those reports; put report files in a local scratch directory.

```sh
npx loadwise agent verify --outcomes outcomes.json before.json history.json after.json
npx loadwise agent verify --save --outcomes outcomes.json before.json history.json after.json
```

The first command checks coverage. `--save` also retains successful review decisions for the next session in a recognized agent session or an explicitly initialized checkout. A missing decision or skipped checker is reported as incomplete; a reasoned deferral counts as reviewed and stays visible as deferred. Code review and relevant tests establish whether a change works. For a standalone JSON scan, pass its checker, for example `--checker maint`: `perf` for performance and database reports, `rel` for reliability, migration and contract reports, `maint`, `sec` or `a11y`, one checker per invocation. Combined scans and history keep their original checker selection.

Use the handoff command printed by the fix run to preserve its scope. For a project-wide maintainability fix, save the manual findings with `npx loadwise fix --handoff maintainability > loadwise-manual.md`.

### Using Loadwise with an active coding agent

Ask the agent you are already working with to check the project with Loadwise. A shell-capable agent can run `npx loadwise check --json` and review the findings directly in the conversation. Ask it to verify findings against your code, suggest improvements, or implement the changes you choose. A check is read-only. A request to apply fixes can use `npx loadwise fix --yes --json` and review the actual edits and remaining findings in the same chat.

To copy a ready-made prompt into any AI coding tool (Claude Code, Cursor, Codex, Copilot, Windsurf, or Gemini CLI), run `npx loadwise agent prompt`:

```sh
npx loadwise agent prompt --pr --checkers perf,rel --report-fp
```

- `--pr` scopes the prompt's scan to `--changed-since origin/main` (or pass `--changed-since <git-ref>` directly).
- `--checkers <list>` picks the checkers to emphasize (default `perf,rel`).
- `--report-fp` appends an opt-in step so the agent asks before running `npx loadwise report-fp --rule <rule-id> --command "<cmd>" --expected "<text>" --note "<generic reason>" [--open]`. `report-fp` never sends telemetry automatically and redacts paths, emails, credentialed URLs, `KEY=value` secret env vars, and common API/JWT tokens—GitHub receives the pre-filled text when `--open` loads the form. Omit `--open` to inspect the link locally before opening it.

For an agent that uses Model Context Protocol (MCP), install Loadwise in the project, run `npx loadwise agent mcp --print-config`, and register the printed command and arguments as a local stdio server named `loadwise`. The agent can call `loadwise_check` to run a fresh offline scan and read larger reports in pages with `loadwise_read_report`. Loadwise does not start a chat or send findings to another session.

Pass one of `uncommitted: true`, `staged: true`, or `changedSince: "origin/main"` to limit `loadwise_check` to changed lines. Set `workspace` to an array of package names or paths within the configured project to select workspace packages.

If you ran a terminal command yourself and want to share it later, use `npx loadwise check --review` or `npx loadwise fix --yes --review`. Paste the printed handoff into the chat you choose, or attach the report. `loadwise agent pending` and the MCP tool `loadwise_list_reports` list saved reports for that project.
Pass a saved report path from `loadwise agent pending` directly to `loadwise agent verify --outcomes outcomes.json <report-path>`.

### Claude Code plugin

`agent init` gives Claude Code instructions; the plugin makes the check automatic. Install it from inside Claude Code:

```
/plugin marketplace add IbrahimHafez1/loadwise
/plugin install loadwise@loadwise
```

After every `Edit`, `Write` or `MultiEdit` on a `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts` or `.cts` file, or a `.html`, `.htm`, `.vue` or `.svelte` file, a hook runs the project's locally installed `loadwise` on that file (`perf`, `rel` and `sec` on the file, `maint` on the uncommitted changes, keeping that file's findings, and `a11y` on `.tsx`, `.jsx`, `.html`, `.htm`, `.vue` and `.svelte` files) with a 20 second limit. Findings go back to Claude with their ids and `--fix --only <id>` commands; a clean file prints nothing. The hook never downloads anything: without a local install, outside a project, on other file types, on a timeout or on any error it exits silently. The plugin also adds a `/loadwise [args]` command for read-only checks and a `/loadwise fix [checker names]` workflow for agent-reviewed remediation. Use `/loadwise fix --dry-run` for a preview or `/loadwise fix --apply` for automatic edits. Add `--uncommitted` to focus either operation on local changes. To turn the hook off, run `/plugin disable loadwise` (or `/plugin uninstall loadwise`).

### Git pre-commit hook

```sh
npx loadwise agent init --hook block   # a commit with new findings fails
npx loadwise agent init --hook warn    # findings are printed, the commit goes through (also plain --hook)
npx loadwise agent init --hook off     # removes only this block
```

The hook runs `loadwise check --staged` from the project folder, so every tool that commits through git sees findings from the selected checkers on the staged lines. It writes a marked block into the hooks folder (honouring `core.hooksPath`) or into `.husky/pre-commit` when `.husky/` exists, appends to a hook you already have, and rerunning it replaces only its own block, including blocks written by earlier releases. With lefthook it edits nothing and prints the command to add. `git commit --no-verify` skips the hook.

## Editor (language server)

From your editor’s terminal, run:

```sh
npx loadwise@latest editor setup
```

Editor setup requires Loadwise 0.7.0 or later. If bare `npx loadwise editor setup` says `check accepts at most one directory`, npm selected an older project dependency. The `@latest` command uses the latest published CLI for setup and leaves the project pin intact. Use the bare command to select a compatible project-pinned version.

Setup installs the extension for VS Code, VSCodium, Cursor, Windsurf or Antigravity IDE, or prepares the language client for your editor. Use `--editor <name>` to choose explicitly. JetBrains, Zed, Sublime Text and some terminal editors have a plugin or configuration step. For another stdio client, `--editor stdio` prints its exact launch command. [Editor setup and verification](docs/editor.mdx)

If Loadwise is already on the editor's PATH, a custom client can launch `loadwise lsp --stdio` directly.

**What you see.** Each finding is a diagnostic with its checker as the source (`loadwise perf`, `loadwise maint`, `loadwise sec`) and its rule as the code, linked to the rule's page, with related locations such as the other imports of a dependency cycle. Rule levels from `loadwise.config.json` decide the severity: by default declared contract violations are errors and other findings warnings. Live-database findings appear on the first line of `package.json`. Hovers show the recommendation, the finding and the before and after code. Code actions are **Apply fix: <rule>**, **Dismiss this finding**, **Dismiss <rule> in this file** and **Apply all Loadwise fixes in this file**, and code lenses put **Apply fix**, **Dismiss** and **Apply all** above fixable lines. Multi-file fixes apply all-or-nothing, never overwrite an existing file and refuse code that changed since the scan, including unsaved editor text. `source.fixAll.loadwise` applies every eligible fix in the file as one undoable edit and leaves fixes that need individual review for **Apply fix**. A dismissed finding stays hidden until its flagged line changes; dismissals are saved in `.loadwise/dismissed.json` at the workspace folder root, which you can commit to share them.

**What gets scanned.** Each workspace folder is scanned on start and after every change to a source file, `schema.prisma`, a SQL migration, `package.json`, `tsconfig*.json`, `jsconfig*.json`, `loadwise.config.json` or `.loadwise/dismissed.json`, whether from the editor, git or another tool; a completed source scan in the project terminal refreshes it too. Performance, reliability and accessibility come from an incremental `loadwise perf --watch` process; maintainability and security rerun on each change, and the polyglot rules run when the folder has Python, Go, Java, C# or Rust files. The default project is a root `tsconfig.json` or `jsconfig.json`; in a monorepo, open packages as workspace folders or set `project`. Scan counts and errors go to the editor's language server log.

| Command                     | Action                                                     |
| --------------------------- | ---------------------------------------------------------- |
| `loadwise.scan`             | Rescan every workspace folder now                          |
| `loadwise.applyFix`         | Apply one fix (from a code action or code lens)            |
| `loadwise.applyAllFixes`    | Apply every eligible fix in a file (its URI as argument)   |
| `loadwise.dismiss`          | Dismiss a finding or a rule in a file                      |
| `loadwise.showDismissed`    | List dismissed findings, with Restore and Restore all      |
| `loadwise.restoreDismissed` | Restore the given dismissal, or every one without argument |

Settings go in the client's `initializationOptions` or its `loadwise` configuration section (per workspace folder when the editor supports it):

| Setting    | Default     | Effect                                                                        |
| ---------- | ----------- | ----------------------------------------------------------------------------- |
| `enabled`  | `true`      | Show diagnostics for the folder                                               |
| `project`  | `""`        | TypeScript or JavaScript project config, relative to the folder               |
| `cli`      | `""`        | Absolute path to another `dist/bin/loadwise.js`, such as a development build  |
| `severity` | `"default"` | `error`, `warning`, `information` or `hint` shows every finding at that level |
| `codeLens` | `true`      | Show the Apply fix and Dismiss code lenses                                    |

## Full Rule & Checker Reference

<details>
<summary><strong>Expand all 5 checker references (Performance, Reliability, Maintainability, Security, Accessibility)</strong></summary>

# Performance checker

`loadwise perf` finds repeated backend work and avoidable React, Vue and Angular rendering work in source code, OpenTelemetry traces and executed database plans. Findings for loops and repeated spans carry an **Impact:** line that says which side is measured and which is estimated (`~`); a millisecond figure is never printed without a measurement behind it.

Sample text finding with its fix diff:

```text
examples/slow.ts:7:48 [array-repeated-find #9ab891a8b8f7] medium: Each item can rescan the lookup array with find(), so cost grows with items times rows. Build `const byKey = new Map()` once (first match wins) and call `byKey.get(key)`; keep the original key-equality semantics.
  Fix (examples/slow.ts:7):
    - const names = visible.map(order => customers.find(customer => customer.id === order.customerId)?.name ?? 'Unknown');
    + const customersById = new Map(customers.map((customer) => [customer.id, customer] as const).reverse());
    + const names = visible.map(order => customersById.get(order.customerId)?.name ?? 'Unknown');
```

| Input                                   | Command after `npx loadwise perf`                                  | Needs a database                  |
| --------------------------------------- | ------------------------------------------------------------------ | --------------------------------- |
| JavaScript or TypeScript                | `-p tsconfig.json`, `--watch -p tsconfig.json` or `src/handler.ts` | No                                |
| Schema-aware index checks               | `--schema snapshot.json`                                           | No (snapshot)                     |
| Python, Go, Java, C#, Rust              | `polyglot src`                                                     | No                                |
| OTLP/JSON from any application language | `traces request.otlp.json --threshold 5`                           | No                                |
| Executed PostgreSQL or MongoDB plan     | `plan explain.json`                                                | No                                |
| Live database inspection                | `db`                                                               | Yes, read-only unless `--measure` |

## Source checks

Run in the directory containing `tsconfig.json` or `jsconfig.json`, pass `-p path/to/config.json`, or give explicit JS/TS files (checked with ES2022 and NodeNext defaults). A project check follows project references. JavaScript files that the found config leaves out because `allowJs` is off are still checked with the standalone defaults and named in a note; a config passed with `-p` is checked exactly as it lists its files. Install the application's driver declarations and generate its Prisma client first: unresolved types, wrappers and deferred callbacks can hide findings. Test, seed and operator-tooling sources (`scripts`, `seeds`, `prisma/seed.ts`, `*.seed.ts`, deployment, migrations) make per-item query, index, serial-await, Redis `KEYS`, pure-JavaScript hashing, Prisma dependent-write and Drizzle whole-table-write findings contextual. `prisma-count-for-existence` findings may carry `idField`, the model's single primary-key field that the fix selects.

Engines: one-shot checks use Microsoft's Go-based [TypeScript 7](https://github.com/microsoft/typescript-go) compiler on Node.js 22.13+ with the optional native package for your platform (same findings; 1.7–2.2 times faster on the 3,200-file benchmark in [PERFORMANCE.md](PERFORMANCE.md), and the gain depends on the project) and fall back to TypeScript 6.0.3 with a stderr note when TypeScript 7 rejects the configuration (for example `baseUrl` or `moduleResolution: "node10"`). `--engine native` (alias `--native`) requires TypeScript 7 and reports incompatible configuration as exit 2; `--engine js` always uses TypeScript 6.0.3. `perf --json` names the engine in `engine` (`"js"` or `"native"`). `--watch` uses TypeScript 6.0.3 on a single project; with `--watch --json` each completed scan writes one JSON line.

If your npm registry omits the optional native TypeScript packages, install with those dependencies omitted and scan with the JavaScript compiler:

```sh
npm install --save-dev --omit=optional loadwise
npx loadwise perf --engine js --json
```

Automatic engine selection also falls back to JavaScript when the optional binary is absent. The report sets `engine` to `"js"`. Explicit native mode (`--engine native` or `--native`) requires the matching TypeScript binary and exits 2 if it is missing.

`--omit=optional` also removes `@ast-grep/cli`. JavaScript and TypeScript source checks still run, but polyglot checks skip Python, Go, Java, C#, and Rust until the optional scanner is installed.

<!-- loadwise:rules:start checker=performance group=source-checks -->

<a id="angular-default-change-detection"></a>[`angular-default-change-detection`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/angular-default-change-detection.md) · <a id="angular-ngfor-missing-trackby"></a>[`angular-ngfor-missing-trackby`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/angular-ngfor-missing-trackby.md) · <a id="angular-subscribe-without-cleanup"></a>[`angular-subscribe-without-cleanup`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/angular-subscribe-without-cleanup.md) · <a id="array-repeated-find"></a>[`array-repeated-find`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/array-repeated-find.md) · <a id="array-repeated-membership"></a>[`array-repeated-membership`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/array-repeated-membership.md) · <a id="array-shift-in-fifo-drain"></a>[`array-shift-in-fifo-drain`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/array-shift-in-fifo-drain.md) ·
<a id="dom-layout-thrashing"></a>[`dom-layout-thrashing`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/dom-layout-thrashing.md) · <a id="dom-listener-without-cleanup"></a>[`dom-listener-without-cleanup`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/dom-listener-without-cleanup.md) · <a id="dom-unthrottled-scroll-resize"></a>[`dom-unthrottled-scroll-resize`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/dom-unthrottled-scroll-resize.md) ·
<a id="express-missing-compression"></a>[`express-missing-compression`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/express-missing-compression.md) · <a id="external-call-in-transaction"></a>[`external-call-in-transaction`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/external-call-in-transaction.md) ·
<a id="filter-for-existence"></a>[`filter-for-existence`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/filter-for-existence.md) · <a id="frontend-barrel-heavy-import"></a>[`frontend-barrel-heavy-import`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/frontend-barrel-heavy-import.md) ·
<a id="graphql-n-plus-one-resolver"></a>[`graphql-n-plus-one-resolver`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/graphql-n-plus-one-resolver.md) ·
<a id="heavy-media-in-request-handler"></a>[`heavy-media-in-request-handler`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/heavy-media-in-request-handler.md) ·
<a id="js-fixed-regexp-in-loop"></a>[`js-fixed-regexp-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/js-fixed-regexp-in-loop.md) · <a id="json-roundtrip-clone"></a>[`json-roundtrip-clone`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/json-roundtrip-clone.md) · <a id="json-stringify-in-loop"></a>[`json-stringify-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/json-stringify-in-loop.md) ·
<a id="list-count-per-request"></a>[`list-count-per-request`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/list-count-per-request.md) · <a id="list-query-overfetch"></a>[`list-query-overfetch`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/list-query-overfetch.md) · <a id="llm-call-without-max-tokens"></a>[`llm-call-without-max-tokens`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/llm-call-without-max-tokens.md) · <a id="loop-copy-accumulator"></a>[`loop-copy-accumulator`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/loop-copy-accumulator.md) ·
<a id="mongoose-hydrate-for-to-object"></a>[`mongoose-hydrate-for-to-object`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/mongoose-hydrate-for-to-object.md) · <a id="mongoose-missing-lean"></a>[`mongoose-missing-lean`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/mongoose-missing-lean.md) ·
<a id="node-event-listener-leak"></a>[`node-event-listener-leak`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/node-event-listener-leak.md) · <a id="node-sync-compression-in-async"></a>[`node-sync-compression-in-async`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/node-sync-compression-in-async.md) · <a id="node-sync-crypto-in-async"></a>[`node-sync-crypto-in-async`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/node-sync-crypto-in-async.md) · <a id="node-sync-fs-in-async"></a>[`node-sync-fs-in-async`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/node-sync-fs-in-async.md) · <a id="node-sync-process-in-async"></a>[`node-sync-process-in-async`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/node-sync-process-in-async.md) · <a id="notification-send-in-loop"></a>[`notification-send-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/notification-send-in-loop.md) ·
<a id="orm-cartesian-include"></a>[`orm-cartesian-include`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/orm-cartesian-include.md) · <a id="orm-deep-offset"></a>[`orm-deep-offset`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/orm-deep-offset.md) ·
<a id="password-hash-pure-js"></a>[`password-hash-pure-js`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/password-hash-pure-js.md) · <a id="password-hash-sync-in-async"></a>[`password-hash-sync-in-async`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/password-hash-sync-in-async.md) · <a id="pg-count-materialization"></a>[`pg-count-materialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/pg-count-materialization.md) · <a id="pg-filter-materialization"></a>[`pg-filter-materialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/pg-filter-materialization.md) · <a id="pg-first-materialization"></a>[`pg-first-materialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/pg-first-materialization.md) · <a id="pg-query-in-loop"></a>[`pg-query-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/pg-query-in-loop.md) · <a id="pg-top-k-materialization"></a>[`pg-top-k-materialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/pg-top-k-materialization.md) · <a id="pg-unreleased-checkout"></a>[`pg-unreleased-checkout`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/pg-unreleased-checkout.md) · <a id="pool-created-per-request-or-item"></a>[`pool-created-per-request-or-item`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/pool-created-per-request-or-item.md) · <a id="prisma-count-materialization"></a>[`prisma-count-materialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/prisma-count-materialization.md) · <a id="prisma-filter-materialization"></a>[`prisma-filter-materialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/prisma-filter-materialization.md) · <a id="prisma-first-materialization"></a>[`prisma-first-materialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/prisma-first-materialization.md) · <a id="prisma-query-in-loop"></a>[`prisma-query-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/prisma-query-in-loop.md) · <a id="prisma-top-k-materialization"></a>[`prisma-top-k-materialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/prisma-top-k-materialization.md) ·
<a id="queue-add-in-loop"></a>[`queue-add-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/queue-add-in-loop.md) ·
<a id="react-component-defined-in-component"></a>[`react-component-defined-in-component`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/react-component-defined-in-component.md) · <a id="react-context-value-recreated"></a>[`react-context-value-recreated`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/react-context-value-recreated.md) · <a id="react-fetch-in-effect-no-abort"></a>[`react-fetch-in-effect-no-abort`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/react-fetch-in-effect-no-abort.md) · <a id="react-index-as-key"></a>[`react-index-as-key`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/react-index-as-key.md) · <a id="react-inline-object-in-jsx-prop"></a>[`react-inline-object-in-jsx-prop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/react-inline-object-in-jsx-prop.md) · <a id="react-missing-cleanup"></a>[`react-missing-cleanup`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/react-missing-cleanup.md) · <a id="rebuild-lookup-in-loop"></a>[`rebuild-lookup-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/rebuild-lookup-in-loop.md) · <a id="redis-command-in-loop"></a>[`redis-command-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/redis-command-in-loop.md) · <a id="redis-keys-command"></a>[`redis-keys-command`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/redis-keys-command.md) · <a id="reduce-copy-accumulator"></a>[`reduce-copy-accumulator`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/reduce-copy-accumulator.md) ·
<a id="sequential-http-in-loop"></a>[`sequential-http-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/sequential-http-in-loop.md) · <a id="serial-awaits-in-literal"></a>[`serial-awaits-in-literal`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/serial-awaits-in-literal.md) · <a id="service-query-in-loop"></a>[`service-query-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/service-query-in-loop.md) · <a id="session-memory-store"></a>[`session-memory-store`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/session-memory-store.md) · <a id="sql-select-star-in-query"></a>[`sql-select-star-in-query`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/sql-select-star-in-query.md) ·
<a id="unbounded-list-query"></a>[`unbounded-list-query`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/unbounded-list-query.md) · <a id="unbounded-module-cache"></a>[`unbounded-module-cache`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/unbounded-module-cache.md) ·
<a id="vue-v-for-missing-key"></a>[`vue-v-for-missing-key`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/vue-v-for-missing-key.md) · <a id="vue-watch-missing-cleanup"></a>[`vue-watch-missing-cleanup`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/vue-watch-missing-cleanup.md) ·
<a id="whole-payload-in-memory"></a>[`whole-payload-in-memory`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/whole-payload-in-memory.md)

<!-- loadwise:rules:end -->

## ORM and query integrity checks

Covered libraries: Prisma, Drizzle ORM (PostgreSQL, MySQL and SQLite core APIs), TypeORM, Sequelize, Mongoose, Knex, Kysely and node-postgres. Building an array of lazy Prisma queries alone is quiet, and same-tick `findUnique` calls that Prisma batches itself are left to runtime traces.

<!-- loadwise:rules:start checker=performance group=orm-and-query-integrity-checks -->

<a id="drizzle-query-in-loop"></a>[`drizzle-query-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/drizzle-query-in-loop.md) ·
<a id="guard-query-per-request"></a>[`guard-query-per-request`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/guard-query-per-request.md) ·
<a id="orm-count-materialization"></a>[`orm-count-materialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/orm-count-materialization.md) · <a id="orm-query-in-loop"></a>[`orm-query-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/orm-query-in-loop.md) ·
<a id="prisma-distinct-in-memory"></a>[`prisma-distinct-in-memory`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/prisma-distinct-in-memory.md) · <a id="prisma-relation-count-in-list"></a>[`prisma-relation-count-in-list`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/prisma-relation-count-in-list.md) ·
<a id="typeorm-existence-materialization"></a>[`typeorm-existence-materialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/typeorm-existence-materialization.md) · <a id="typeorm-load-then-save"></a>[`typeorm-load-then-save`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/typeorm-load-then-save.md) · <a id="typeorm-transaction-in-loop"></a>[`typeorm-transaction-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/typeorm-transaction-in-loop.md) · <a id="typeorm-wide-projection"></a>[`typeorm-wide-projection`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/typeorm-wide-projection.md)

<!-- loadwise:rules:end -->

### Project-defined access policy

Put the policy in the `performance` section of `loadwise.config.json` beside the selected project config (in the working directory for explicit source files), or pass `--policy path/to/file.json`. A policy can use just the sections the project needs: `parallelReads` (groups of exports that may start together, used by `known-reads-awaited-serially`), `fireAndForget` (helper names that `floating-promise` accepts without an await), and `prismaScopes`, `drizzleScopes` and `kyselyScopes` (see [Project-defined row scopes](#project-defined-row-scopes)). Duplicate JSON keys within the same object produce a configuration error. [Example policy](examples/query-policy.json)

### Async work and sorting

<!-- loadwise:rules:start checker=performance group=async-work-and-sorting -->

<a id="await-before-early-exit"></a>[`await-before-early-exit`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/await-before-early-exit.md) ·
<a id="count-then-page-serial"></a>[`count-then-page-serial`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/count-then-page-serial.md) ·
<a id="drizzle-last-insert-id"></a>[`drizzle-last-insert-id`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/drizzle-last-insert-id.md) ·
<a id="known-reads-awaited-serially"></a>[`known-reads-awaited-serially`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/known-reads-awaited-serially.md) ·
<a id="next-server-fetch-waterfall"></a>[`next-server-fetch-waterfall`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/next-server-fetch-waterfall.md) · <a id="numeric-array-default-sort"></a>[`numeric-array-default-sort`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/numeric-array-default-sort.md) · <a id="numeric-sort-for-extreme"></a>[`numeric-sort-for-extreme`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/numeric-sort-for-extreme.md) ·
<a id="prisma-count-for-existence"></a>[`prisma-count-for-existence`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/prisma-count-for-existence.md) · <a id="promise-combinator-serial-await"></a>[`promise-combinator-serial-await`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/promise-combinator-serial-await.md) ·
<a id="repeated-workbook-decode"></a>[`repeated-workbook-decode`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/repeated-workbook-decode.md) ·
<a id="typeorm-unused-count"></a>[`typeorm-unused-count`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/typeorm-unused-count.md)

<!-- loadwise:rules:end -->

## Schema-aware index checks

The source checker reads the project's ORM schema (Prisma, Drizzle, TypeORM, Sequelize, Mongoose) and compares declared indexes with the queries it finds. Each suggested index carries one explicit name, used both in the ORM snippet and in the `CREATE INDEX CONCURRENTLY` statement, so building it by hand and then generating a migration does not create a duplicate. Pass `--schema snapshot.json` (written by `perf db --schema-snapshot`) to refine findings with real table sizes and the measured round trip, which also feeds the Impact line of `*-query-in-loop` findings.

<!-- loadwise:rules:start checker=performance group=schema-aware-index-checks -->

<a id="index-missing-filter"></a>[`index-missing-filter`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/index-missing-filter.md) · <a id="index-missing-foreign-key"></a>[`index-missing-foreign-key`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/index-missing-foreign-key.md) · <a id="index-missing-order"></a>[`index-missing-order`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/index-missing-order.md) · <a id="index-redundant-prefix"></a>[`index-redundant-prefix`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/index-redundant-prefix.md) · <a id="index-unusable-expression"></a>[`index-unusable-expression`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/index-unusable-expression.md) · <a id="index-unusable-pattern"></a>[`index-unusable-pattern`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/index-unusable-pattern.md)

<!-- loadwise:rules:end -->

## Polyglot source checks

`npx loadwise perf polyglot src` accepts directories or individual `.py`, `.go`, `.java`, `.cs`, `.rs`, `.rb` and `.php` files and needs the optional [ast-grep](https://ast-grep.github.io/) native binary. `npx loadwise rel polyglot src` runs its reliability patterns for Python, Go, Java, C#, Rust and Kotlin (`.kt` and `.kts`). Language-specific aliases and wrappers can fall outside a pattern.

<!-- loadwise:rules:start checker=performance group=polyglot-source-checks -->

<a id="csharp-ef-count-materialized"></a>[`csharp-ef-count-materialized`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/csharp-ef-count-materialized.md) · <a id="csharp-ef-query-in-loop"></a>[`csharp-ef-query-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/csharp-ef-query-in-loop.md) · <a id="csharp-fixed-regex-in-loop"></a>[`csharp-fixed-regex-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/csharp-fixed-regex-in-loop.md) · <a id="csharp-string-concat-in-loop"></a>[`csharp-string-concat-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/csharp-string-concat-in-loop.md) ·
<a id="go-fixed-regexp-in-loop"></a>[`go-fixed-regexp-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/go-fixed-regexp-in-loop.md) · <a id="go-sql-query-in-loop"></a>[`go-sql-query-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/go-sql-query-in-loop.md) · <a id="go-string-concat-in-loop"></a>[`go-string-concat-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/go-string-concat-in-loop.md) ·
<a id="java-fixed-regex-in-loop"></a>[`java-fixed-regex-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/java-fixed-regex-in-loop.md) · <a id="java-jdbc-query-in-loop"></a>[`java-jdbc-query-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/java-jdbc-query-in-loop.md) · <a id="java-string-concat-in-loop"></a>[`java-string-concat-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/java-string-concat-in-loop.md) ·
<a id="php-eloquent-query-in-loop"></a>[`php-eloquent-query-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/php-eloquent-query-in-loop.md) · <a id="python-blocking-sleep-in-async"></a>[`python-blocking-sleep-in-async`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/python-blocking-sleep-in-async.md) · <a id="python-copy-growing-list"></a>[`python-copy-growing-list`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/python-copy-growing-list.md) · <a id="python-fixed-regex-in-loop"></a>[`python-fixed-regex-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/python-fixed-regex-in-loop.md) · <a id="python-n-plus-one-orm-loop"></a>[`python-n-plus-one-orm-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/python-n-plus-one-orm-loop.md) · <a id="python-sync-requests-in-async"></a>[`python-sync-requests-in-async`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/python-sync-requests-in-async.md) · <a id="python-unbounded-comprehension"></a>[`python-unbounded-comprehension`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/python-unbounded-comprehension.md) ·
<a id="ruby-active-record-query-in-loop"></a>[`ruby-active-record-query-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/ruby-active-record-query-in-loop.md) · <a id="rust-clone-in-loop"></a>[`rust-clone-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/rust-clone-in-loop.md) · <a id="rust-fixed-regex-in-loop"></a>[`rust-fixed-regex-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/rust-fixed-regex-in-loop.md) · <a id="rust-format-in-loop"></a>[`rust-format-in-loop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/rust-format-in-loop.md)

<!-- loadwise:rules:end -->

## Trace checks in other languages and databases

`npx loadwise perf traces <file>` reads one local OTLP, Jaeger, or Zipkin v2 JSON export. For OpenTelemetry Collector output with multiple JSON lines, pass the export object for the request. `--threshold` sets how many similar sibling calls form a finding. Try `npx loadwise perf traces node_modules/loadwise/examples/repeated-db.otlp.json`. Reports contain span IDs and counts and omit raw SQL, parameters and keys. Check `scannedSpans` and `eligibleDbSpans` when interpreting a clean result.

<!-- loadwise:rules:start checker=performance group=trace-checks-in-other-languages-and-databases -->

<a id="duplicate-key-read"></a>[`duplicate-key-read`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/duplicate-key-read.md) ·
<a id="redis-keys-scan"></a>[`redis-keys-scan`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/redis-keys-scan.md) · <a id="redis-repeated-read"></a>[`redis-repeated-read`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/redis-repeated-read.md) · <a id="repeated-db-span"></a>[`repeated-db-span`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/repeated-db-span.md)

<!-- loadwise:rules:end -->

## Executed query plans

`npx loadwise perf plan <file>` reads a JSON file from PostgreSQL `EXPLAIN (ANALYZE, FORMAT JSON)` or MongoDB `explain("executionStats")`, for example `node_modules/loadwise/examples/postgres-plan.json`, and reports the stage path and observed counts (MongoDB: classic stages and selected slot-based scan, filter and skip shapes). Planner estimates alone, and layouts where a scan cannot be attributed, exit 2. PostgreSQL's `ANALYZE` option executes the statement when you collect the plan.

<!-- loadwise:rules:start checker=performance group=executed-query-plans -->

<a id="mongo-collection-scan"></a>[`mongo-collection-scan`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/mongo-collection-scan.md) · <a id="mongo-deep-skip"></a>[`mongo-deep-skip`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/mongo-deep-skip.md) · <a id="mongo-disk-sort"></a>[`mongo-disk-sort`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/mongo-disk-sort.md) ·
<a id="pg-deep-offset"></a>[`pg-deep-offset`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/pg-deep-offset.md) · <a id="pg-disk-sort"></a>[`pg-disk-sort`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/pg-disk-sort.md) · <a id="pg-sequential-scan"></a>[`pg-sequential-scan`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/pg-sequential-scan.md)

<!-- loadwise:rules:end -->

## Database inspection (optional)

`npx loadwise perf db` is the only command that connects to a database. Point it at a staging or read replica database, never a primary you cannot afford to touch. It uses the project's own `pg`, `mysql2` or `mongodb` package.

The connection comes from the environment, never a flag: `DATABASE_URL` (or the variable named by `--url-env`), else `DB_HOST`, `DB_PORT`, `DB_USER` or `DB_USERNAME`, `DB_PASSWORD` and `DB_NAME` or `DB_DATABASE`. `--env-file FILE` reads those variables from a file without loading them into the process environment. `--engine postgres|mysql|mongo` is needed with `DB_HOST` variables when `DB_PORT` is not the engine default.

```sh
npx loadwise perf db --env-file .env.staging --schema-snapshot snapshot.json
npx loadwise perf db --queries queries.sql --analyze
npx loadwise perf --schema snapshot.json
```

| Flag                                         | Effect                                                                                                          |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `--schema-snapshot FILE`                     | Write a schema snapshot (indexes, table sizes, measured round trip) for `--schema`.                             |
| `--top N`                                    | Explain the N slowest statements (default 20).                                                                  |
| `--queries FILE`                             | Explain these concrete SELECT statements.                                                                       |
| `--analyze`                                  | Run `EXPLAIN ANALYZE` on the `--queries` SELECTs inside rolled-back read-only transactions.                     |
| `--measure --i-understand-this-locks-tables` | PostgreSQL staging only. Time each suggested index for `--queries` by building it in a rolled-back transaction. |
| `--runs N`                                   | `EXPLAIN ANALYZE` runs per side for `--measure` (default 5).                                                    |

`--include-contextual`, `--ignore RULE` and `--json` work as in the other commands.

For a local SQLite file, use `loadwise perf db --engine sqlite --sqlite-file app.sqlite --queries queries.sql`. Loadwise opens the file read-only with Node's SQLite module and returns `EXPLAIN QUERY PLAN` details for SELECT statements. It skips other statements, leaves the SELECTs unevaluated, and uses no project driver.

<!-- loadwise:rules:start checker=performance group=database-inspection-optional -->

<a id="db-duplicate-index"></a>[`db-duplicate-index`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/db-duplicate-index.md) · <a id="db-missing-index"></a>[`db-missing-index`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/db-missing-index.md) · <a id="db-seq-scan-heavy-table"></a>[`db-seq-scan-heavy-table`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/db-seq-scan-heavy-table.md) · <a id="db-slow-query-plan"></a>[`db-slow-query-plan`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/db-slow-query-plan.md) · <a id="db-sqlite-large-scan"></a>[`db-sqlite-large-scan`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/db-sqlite-large-scan.md) · <a id="db-unindexed-foreign-key"></a>[`db-unindexed-foreign-key`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/db-unindexed-foreign-key.md) · <a id="db-unused-index"></a>[`db-unused-index`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/db-unused-index.md) ·
<a id="mongo-collection-scan-observed"></a>[`mongo-collection-scan-observed`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/performance/mongo-collection-scan-observed.md)

<!-- loadwise:rules:end -->

**Safety.** Sessions and transactions are read-only, with a 5 s statement timeout on PostgreSQL, and only SELECT, INSERT, UPDATE and DELETE can be explained. `EXPLAIN ANALYZE` runs only for a plain SELECT (a `WITH` that modifies data is refused). MongoDB uses a command allowlist. Error text replaces the connection URL, host, user, password and resolved IP addresses with `[redacted]`. Usage counters come from the node that answered, so an index unused here may still be used on a replica.

**`--measure` blocks writes** to the table while each index builds. It refuses a connection variable or database name matching `/prod/i`, a replica, an unknown table size and any table over 5,000,000 estimated rows, and it needs the long confirmation flag. With the HypoPG extension, suggested indexes are also checked hypothetically. Output labels every figure as _measured_ (timed on your database) or _estimated_ (planner statistics, a model or HypoPG).

# Reliability checker

`loadwise rel` finds code that fails at runtime or under concurrency: unhandled rejections, swallowed errors, races, missing timeouts and idempotency, transactions that escape their client, unsafe migrations and breaking API changes. It shares the source check of `loadwise perf`, so project discovery, policy, config, engines, baselines and fix flags are the same, and `loadwise check` type-checks the project once for both. Run it with `npx loadwise rel -p tsconfig.json`; `npx loadwise rel --help` lists every flag. `loadwise rel --fail-on contract` enforces only `pg-transaction-on-pool`.

## Source rules

Some rules moved here from the performance and maintainability checkers and kept their ids, so existing `// loadwise-reviewed` comments, `--ignore` flags and config `rules` entries keep working. `csharp-async-void` and the `python-`, `go-`, `java-`, `csharp-` and `rust-` rules come from `loadwise rel polyglot`, which needs the optional ast-grep executable.

<!-- loadwise:rules:start checker=reliability group=source-rules -->

<a id="assignment-in-condition"></a>[`assignment-in-condition`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/assignment-in-condition.md) · <a id="async-array-predicate"></a>[`async-array-predicate`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/async-array-predicate.md) · <a id="async-callback-unhandled-rejection"></a>[`async-callback-unhandled-rejection`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/async-callback-unhandled-rejection.md) · <a id="async-promise-executor"></a>[`async-promise-executor`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/async-promise-executor.md) · <a id="async-route-unhandled-rejection"></a>[`async-route-unhandled-rejection`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/async-route-unhandled-rejection.md) ·
<a id="browser-not-closed"></a>[`browser-not-closed`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/browser-not-closed.md) ·
<a id="check-then-update-race"></a>[`check-then-update-race`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/check-then-update-race.md) · <a id="child-process-without-error-listener"></a>[`child-process-without-error-listener`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/child-process-without-error-listener.md) · <a id="crlf-unsafe-line-split"></a>[`crlf-unsafe-line-split`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/crlf-unsafe-line-split.md) · <a id="csharp-async-void"></a>[`csharp-async-void`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/csharp-async-void.md) · <a id="csharp-disposable-without-using"></a>[`csharp-disposable-without-using`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/csharp-disposable-without-using.md) · <a id="csharp-sync-task-wait-in-async"></a>[`csharp-sync-task-wait-in-async`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/csharp-sync-task-wait-in-async.md) ·
<a id="db-pool-client-not-released"></a>[`db-pool-client-not-released`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/db-pool-client-not-released.md) · <a id="discarded-error-result"></a>[`discarded-error-result`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/discarded-error-result.md) · <a id="drizzle-unfiltered-write"></a>[`drizzle-unfiltered-write`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/drizzle-unfiltered-write.md) · <a id="drizzle-write-preflight"></a>[`drizzle-write-preflight`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/drizzle-write-preflight.md) ·
<a id="error-logged-without-stack"></a>[`error-logged-without-stack`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/error-logged-without-stack.md) · <a id="error-rethrown-without-cause"></a>[`error-rethrown-without-cause`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/error-rethrown-without-cause.md) ·
<a id="file-handle-not-closed"></a>[`file-handle-not-closed`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/file-handle-not-closed.md) · <a id="find-then-create-race"></a>[`find-then-create-race`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/find-then-create-race.md) · <a id="floating-promise"></a>[`floating-promise`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/floating-promise.md) ·
<a id="go-defer-before-error-check"></a>[`go-defer-before-error-check`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/go-defer-before-error-check.md) · <a id="go-error-discarded"></a>[`go-error-discarded`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/go-error-discarded.md) · <a id="go-http-call-without-deadline"></a>[`go-http-call-without-deadline`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/go-http-call-without-deadline.md) · <a id="go-http-response-body-not-closed"></a>[`go-http-response-body-not-closed`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/go-http-response-body-not-closed.md) · <a id="go-sql-rows-leaked"></a>[`go-sql-rows-leaked`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/go-sql-rows-leaked.md) · <a id="go-sql-rows-unchecked-err"></a>[`go-sql-rows-unchecked-err`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/go-sql-rows-unchecked-err.md) ·
<a id="http-call-without-timeout"></a>[`http-call-without-timeout`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/http-call-without-timeout.md) ·
<a id="interval-not-cleared"></a>[`interval-not-cleared`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/interval-not-cleared.md) · <a id="invalid-typeof-comparison"></a>[`invalid-typeof-comparison`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/invalid-typeof-comparison.md) ·
<a id="java-resource-without-try"></a>[`java-resource-without-try`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/java-resource-without-try.md) · <a id="java-shared-date-format"></a>[`java-shared-date-format`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/java-shared-date-format.md) · <a id="json-parse-unguarded"></a>[`json-parse-unguarded`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/json-parse-unguarded.md) ·
<a id="kotlin-run-blocking-in-suspend"></a>[`kotlin-run-blocking-in-suspend`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/kotlin-run-blocking-in-suspend.md) ·
<a id="loop-index-past-length"></a>[`loop-index-past-length`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/loop-index-past-length.md) · <a id="lossy-same-file-text-rewrite"></a>[`lossy-same-file-text-rewrite`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/lossy-same-file-text-rewrite.md) ·
<a id="mongoose-aggregate-uncast-id"></a>[`mongoose-aggregate-uncast-id`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/mongoose-aggregate-uncast-id.md) ·
<a id="nan-comparison"></a>[`nan-comparison`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/nan-comparison.md) · <a id="next-server-env-in-client"></a>[`next-server-env-in-client`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/next-server-env-in-client.md) ·
<a id="parse-failure-resets-file"></a>[`parse-failure-resets-file`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/parse-failure-resets-file.md) · <a id="payment-missing-idempotency-key"></a>[`payment-missing-idempotency-key`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/payment-missing-idempotency-key.md) · <a id="pg-advisory-lock-session"></a>[`pg-advisory-lock-session`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/pg-advisory-lock-session.md) · <a id="pg-listen-session"></a>[`pg-listen-session`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/pg-listen-session.md) · <a id="pg-transaction-on-pool"></a>[`pg-transaction-on-pool`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/pg-transaction-on-pool.md) · <a id="pool-without-connection-timeout"></a>[`pool-without-connection-timeout`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/pool-without-connection-timeout.md) · <a id="prisma-dependent-writes"></a>[`prisma-dependent-writes`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/prisma-dependent-writes.md) · <a id="prisma-read-modify-write"></a>[`prisma-read-modify-write`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/prisma-read-modify-write.md) · <a id="prisma-transaction-client-escape"></a>[`prisma-transaction-client-escape`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/prisma-transaction-client-escape.md) · <a id="promise-return-escapes-catch"></a>[`promise-return-escapes-catch`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/promise-return-escapes-catch.md) · <a id="python-bare-except"></a>[`python-bare-except`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/python-bare-except.md) · <a id="python-file-not-closed"></a>[`python-file-not-closed`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/python-file-not-closed.md) · <a id="python-mutated-mutable-default"></a>[`python-mutated-mutable-default`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/python-mutated-mutable-default.md) · <a id="python-requests-without-timeout"></a>[`python-requests-without-timeout`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/python-requests-without-timeout.md) · <a id="python-swallowed-exception"></a>[`python-swallowed-exception`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/python-swallowed-exception.md) ·
<a id="query-runner-not-released"></a>[`query-runner-not-released`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/query-runner-not-released.md) ·
<a id="react-async-effect-callback"></a>[`react-async-effect-callback`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/react-async-effect-callback.md) · <a id="react-effect-sets-state-every-render"></a>[`react-effect-sets-state-every-render`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/react-effect-sets-state-every-render.md) · <a id="react-list-missing-key"></a>[`react-list-missing-key`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/react-list-missing-key.md) · <a id="react-state-mutated-in-place"></a>[`react-state-mutated-in-place`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/react-state-mutated-in-place.md) · <a id="redis-incr-then-expire"></a>[`redis-incr-then-expire`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/redis-incr-then-expire.md) · <a id="request-number-unvalidated"></a>[`request-number-unvalidated`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/request-number-unvalidated.md) · <a id="retry-without-backoff"></a>[`retry-without-backoff`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/retry-without-backoff.md) · <a id="return-in-finally"></a>[`return-in-finally`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/return-in-finally.md) · <a id="return-newline"></a>[`return-newline`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/return-newline.md) · <a id="rust-blocking-std-in-async"></a>[`rust-blocking-std-in-async`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/rust-blocking-std-in-async.md) · <a id="rust-mutex-guard-across-await"></a>[`rust-mutex-guard-across-await`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/rust-mutex-guard-across-await.md) · <a id="rust-unwrap-in-production"></a>[`rust-unwrap-in-production`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/rust-unwrap-in-production.md) ·
<a id="sql-insert-truncated-at-semicolon"></a>[`sql-insert-truncated-at-semicolon`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/sql-insert-truncated-at-semicolon.md) · <a id="stream-pipe-unhandled-error"></a>[`stream-pipe-unhandled-error`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/stream-pipe-unhandled-error.md) · <a id="swallowed-error"></a>[`swallowed-error`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/swallowed-error.md) · <a id="switch-not-exhaustive"></a>[`switch-not-exhaustive`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/switch-not-exhaustive.md) ·
<a id="test-cleanup-after-await"></a>[`test-cleanup-after-await`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/test-cleanup-after-await.md) · <a id="throw-non-error"></a>[`throw-non-error`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/throw-non-error.md) · <a id="typeorm-transaction-client-escape"></a>[`typeorm-transaction-client-escape`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/typeorm-transaction-client-escape.md) ·
<a id="unbounded-promise-all"></a>[`unbounded-promise-all`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/unbounded-promise-all.md) · <a id="uncaught-exception-continues"></a>[`uncaught-exception-continues`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/uncaught-exception-continues.md) · <a id="unguarded-boundary-access"></a>[`unguarded-boundary-access`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/unguarded-boundary-access.md) · <a id="unreachable-code"></a>[`unreachable-code`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/unreachable-code.md) · <a id="upload-without-size-limit"></a>[`upload-without-size-limit`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/upload-without-size-limit.md) ·
<a id="webhook-missing-idempotency-check"></a>[`webhook-missing-idempotency-check`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/webhook-missing-idempotency-check.md)

<!-- loadwise:rules:end -->

## Migration safety

`npx loadwise rel migrations` reads Prisma, Drizzle, TypeORM, Knex and Sequelize migrations (SQL or code) and flags potentially unsafe schema changes. It reads files only. `--dialect postgres|mysql|sqlite|sqlserver` selects the rule set, `--json` gives structured output, and `--ignore RULE` skips a rule. The older `loadwise perf migrations` and `loadwise perf contracts` still work and print a note pointing to `rel`.

SQLite checks detect drops and renames on existing tables. A rebuild avoids the drop finding when it disables foreign keys before an explicit transaction, uses an unfiltered `INSERT … SELECT *` with an implicit destination column order, swaps the replacement into place, and runs a schema-wide `foreign_key_check` immediately before committing and re-enabling enforcement. Confirm the check results, column mapping, constraints and indexes separately. SQLite-specific syntax outside the supported subset is identified as `migration-unparsed`. Hosted Turso and libSQL are not inferred as SQLite.

SQLite migration contents must resolve inside the project root by default. Pass an external file or directory explicitly to check it. Dialect discovery can still inspect configured directories and provider metadata before applying this content boundary.

Prisma and Drizzle migrations with a known provider use their own dialect. For generic migrations in a project with multiple plausible dialects, pass `--dialect` explicitly.

For SQL Server, use `--dialect sqlserver`. Loadwise checks literal T-SQL and TypeORM query strings for a supported subset of offline rowstore index builds on existing tables. SQL Server migration files resolve inside the selected roots. Pass an external migration file or directory explicitly to check it. Unsupported statements are skipped without a rewrite.

<!-- loadwise:rules:start checker=reliability group=migration-safety -->

<a id="migration-breaking-drop"></a>[`migration-breaking-drop`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-breaking-drop.md) · <a id="migration-breaking-rename"></a>[`migration-breaking-rename`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-breaking-rename.md) · <a id="migration-column-type-rewrite"></a>[`migration-column-type-rewrite`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-column-type-rewrite.md) · <a id="migration-concurrent-in-transaction"></a>[`migration-concurrent-in-transaction`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-concurrent-in-transaction.md) · <a id="migration-constraint-not-valid"></a>[`migration-constraint-not-valid`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-constraint-not-valid.md) · <a id="migration-constraint-without-index"></a>[`migration-constraint-without-index`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-constraint-without-index.md) · <a id="migration-index-not-concurrent"></a>[`migration-index-not-concurrent`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-index-not-concurrent.md) · <a id="migration-missing-lock-timeout"></a>[`migration-missing-lock-timeout`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-missing-lock-timeout.md) · <a id="migration-mysql-lock-unspecified"></a>[`migration-mysql-lock-unspecified`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-mysql-lock-unspecified.md) · <a id="migration-mysql-table-copy"></a>[`migration-mysql-table-copy`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-mysql-table-copy.md) · <a id="migration-not-null-without-default"></a>[`migration-not-null-without-default`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-not-null-without-default.md) · <a id="migration-set-not-null-scan"></a>[`migration-set-not-null-scan`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-set-not-null-scan.md) · <a id="migration-sqlserver-offline-index"></a>[`migration-sqlserver-offline-index`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-sqlserver-offline-index.md) · <a id="migration-table-access-exclusive-lock"></a>[`migration-table-access-exclusive-lock`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-table-access-exclusive-lock.md) · <a id="migration-table-rewrite-command"></a>[`migration-table-rewrite-command`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-table-rewrite-command.md) · <a id="migration-unparsed"></a>[`migration-unparsed`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-unparsed.md) · <a id="migration-volatile-default"></a>[`migration-volatile-default`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/migration-volatile-default.md)

<!-- loadwise:rules:end -->

Only new migrations fail the run; older ones are contextual (counted, listed with `--include-contextual`, never exit 1). In CI, `--changed-since origin/main` enforces only migrations the branch adds or changes (plus untracked files) and needs a full-history checkout (`fetch-depth: 0`). For a project with existing migrations, accept them once:

```sh
npx loadwise rel migrations --write-baseline   # writes loadwise.migrations-baseline.json; commit it
npx loadwise rel migrations                    # new migrations fail; baselined ones do not
```

`--baseline FILE` reads or writes another path. Exit codes: 0 passed, 1 findings in enforced migrations, 2 invalid input.

## API contract safety

For Protobuf, Loadwise compares removed RPCs and field numbers reused with a proven incompatible wire type. Imports are read from the directory of the importing file or the checked project root for each revision. Malformed affected sources and unavailable required imports mark the comparison incomplete. Repeated fields, RPC signatures, and broader source compatibility are outside this comparison.

For tRPC, Loadwise compares named exported routers built with literal `router` calls, `mergeRouters`, and resolvable local bindings. It checks removed procedures, procedure kinds, and proven narrowing for supported Zod primitive, literal, object, and string-minimum inputs. Dynamic router members, wildcard re-exports, and unsupported validators are reported as unknown. Malformed affected sources and unreadable required local modules mark the comparison incomplete.

`npx loadwise rel contracts [--changed-since REF] [--json]` compares the working tree with the merge base of `REF` (default `HEAD`) and flags changes that break API clients; `loadwise check --changed-since REF` includes the same findings in the reliability report. Both respect workspace selection, ignored paths and rules, configured rule levels and minimum impact, and need a full-history checkout so the ref resolves. It compares OpenAPI and Swagger JSON (`openapi.json`, `swagger.json`; YAML is skipped with a note), GraphQL SDL (`*.graphql`, `*.gql`; query documents are skipped) and NestJS classes used as `@Body()` types or controller return types (also `@ApiResponse({ type })`) in `*.controller.ts`, read through relative imports. Only property names, `?`, `@IsOptional()` and the written type text are compared, and properties inherited from a base class in a relative import count as the class's own. A removed request property is flagged only when the project builds a `ValidationPipe` with `forbidNonWhitelisted: true`. Removals point at the line in the old version; a new version next to the old one (`/v2/users` beside `/v1/users`) is not flagged.

<!-- loadwise:rules:start checker=reliability group=api-contract-safety -->

<a id="api-enum-value-removed"></a>[`api-enum-value-removed`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/api-enum-value-removed.md) · <a id="api-removed-field"></a>[`api-removed-field`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/api-removed-field.md) · <a id="api-removed-operation"></a>[`api-removed-operation`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/api-removed-operation.md) · <a id="api-required-input"></a>[`api-required-input`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/api-required-input.md) · <a id="api-type-changed"></a>[`api-type-changed`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/reliability/api-type-changed.md)

<!-- loadwise:rules:end -->

# Maintainability checker

`loadwise maint` finds code that would benefit from a design review and enforces the architectural decisions a team has already made. Run it on a project folder with `npx loadwise maint .`, or `npx loadwise maint . --json`. The default `--fail-on contract` exits 1 only for a declared folder, data-access or query contract violation; design advisories stay visible and exit 0 on their own. A non-JavaScript file a native parser cannot read and missing required parser binaries exit 2. Contextual findings include documented independent test oracles, before/after source snapshots with a live counterpart, marked generated code, certain flat data mappings and literal message lists, and a Nest module cycle whose internal eager edges are all explicit `forwardRef` callbacks (not available for graph input).

## What gets checked

<!-- loadwise:rules:start checker=maintainability group=what-gets-checked -->

<a id="data-access-boundary"></a>[`data-access-boundary`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/data-access-boundary.md) · <a id="deep-control-flow"></a>[`deep-control-flow`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/deep-control-flow.md) · <a id="dependency-cycle"></a>[`dependency-cycle`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/dependency-cycle.md) · <a id="deprecated-node-api"></a>[`deprecated-node-api`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/deprecated-node-api.md) · <a id="double-type-assertion"></a>[`double-type-assertion`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/double-type-assertion.md) · <a id="duplicate-implementation"></a>[`duplicate-implementation`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/duplicate-implementation.md) ·
<a id="file-placement"></a>[`file-placement`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/file-placement.md) · <a id="focused-test-committed"></a>[`focused-test-committed`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/focused-test-committed.md) · <a id="folder-boundary"></a>[`folder-boundary`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/folder-boundary.md) ·
<a id="high-branch-complexity"></a>[`high-branch-complexity`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/high-branch-complexity.md) ·
<a id="large-class"></a>[`large-class`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/large-class.md) · <a id="large-module"></a>[`large-module`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/large-module.md) · <a id="long-parameter-list"></a>[`long-parameter-list`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/long-parameter-list.md) ·
<a id="python-interactive-debugger"></a>[`python-interactive-debugger`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/python-interactive-debugger.md) ·
<a id="query-mutates-state"></a>[`query-mutates-state`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/query-mutates-state.md) ·
<a id="stray-console"></a>[`stray-console`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/stray-console.md) ·
<a id="ts-suppression-without-reason"></a>[`ts-suppression-without-reason`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/ts-suppression-without-reason.md) · <a id="tsconfig-strict-disabled"></a>[`tsconfig-strict-disabled`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/tsconfig-strict-disabled.md) ·
<a id="unreferenced-file"></a>[`unreferenced-file`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/unreferenced-file.md) · <a id="unused-export"></a>[`unused-export`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/unused-export.md) · <a id="unused-import"></a>[`unused-import`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/unused-import.md) · <a id="unused-local-function"></a>[`unused-local-function`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/unused-local-function.md) · <a id="unused-local-variable"></a>[`unused-local-variable`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/maintainability/unused-local-variable.md)

<!-- loadwise:rules:end -->

JS and TS use the TypeScript parser; the optional ast-grep executable supplies parsers for Python, Go, Java, C#, Rust, PHP, Ruby, Kotlin, C and C++ (a `.h` file uses the C grammar). Direct import extraction is provided for JS/TS: it resolves project-local modules and TypeScript paths and ignores type-only imports. Discovery uses tracked and nonignored untracked Git files where available and a directory walk elsewhere, skipping dependency directories and minified files; `build`, `dist`, `coverage`, `target` and `vendor` are skipped only at the scanned root or beside a project manifest such as `package.json`.

## Project rules

Save team decisions in the `maintainability` section of `loadwise.config.json` at the project root, or pass `--config path/to/policy.json`.

```json
{
  "boundaries": [{ "from": "src/domain", "disallow": ["src/http"] }],
  "placement": [{ "suffix": "_adapter.py", "under": ["adapters", "integrations"] }],
  "dataAccess": { "modules": ["pg", "@prisma/client", "./src/generated"], "allowIn": ["src/data"] },
  "limits": { "largeModuleLines": 600, "largeClassMembers": 30, "longParameterCount": 5 },
  "exclude": ["third_party/legacy"]
}
```

`limits` sets the thresholds of `large-module`, `large-class` and `long-parameter-list` (positive integers; the values shown are the defaults). `dataAccess` restricts runtime imports of named packages, their subpaths, module aliases (`#models`, `@/db`) or project-local entry points (starting with `./`, matched by resolved file) to the paths in `allowIn`; both lists are required and nonempty, type-only imports are not reported, and findings are contract violations. Paths are project-relative, directory boundaries match complete segments, and the longest matching filename suffix wins.

## A module graph in any language

```json
{
  "files": ["src/domain/order.ex", "src/http/handler.ex"],
  "edges": [
    { "from": "src/domain/order.ex", "to": "src/http/handler.ex", "line": 3, "column": 1 }
  ]
}
```

```sh
npx loadwise maint . --graph modules.json --config policy.json
```

List each project-relative module once. Edges use one-based source coordinates; set `"kind": "deferred"` for an edge that loads lazily. Graph mode operates entirely on the supplied inventory and edges, for a graph from a compiler, build system or dependency extractor.

# Security checker

`loadwise sec` reports code paths where input or missing scope can expose data. Findings are review prompts with a location, a rule ID, an impact level, a generic fix example and, where it is safe, a source-based fix.

```sh
npx loadwise sec                      # tsconfig.json or jsconfig.json in the current folder
npx loadwise sec -p tsconfig.json --json
npx loadwise sec src/orders.ts        # explicit files
npx loadwise sec --staged             # only findings on staged lines
npx loadwise sec deps --online        # known-vulnerable packages in the lockfile
npx loadwise sec polyglot src/        # ast-grep rules for Python, Go, Java, C#, Rust
npx loadwise sec dockerfile Dockerfile # only inspect the named Dockerfile
```

Run `loadwise sec deps --help`, `loadwise sec polyglot --help`, or `loadwise sec dockerfile --help` for the options specific to those checks.

It accepts the source-check flags of `loadwise perf`, including `--format`, `--min-impact`, `--baseline`, `--write-baseline`, `--loadwise-config`, `--workspace`, `--policy`, `--json`, `--include-contextual`, `--ignore`, `--fail-on`, `--fix` with `--yes` or `--only` and `--no-comments` or `--no-format`, `--staged` and `--changed-since`. `--engine auto` (the default) and `--engine js` both run TypeScript 6. `--engine native` (alias `--native`) runs TypeScript 7. The two engines can differ in coverage, so rerun with `--engine js` when comparing findings or investigating an unexpected result. Rules that need a package's types stay silent until it is installed. Test, fixture, mock, example and story files are contextual (`Test or example source.`). `--fail-on contract` enforces no security rule by default. `--fix --yes` leaves ValidationPipe whitelisting for individual review because it can strip undecorated DTO properties.

## Rules

<!-- loadwise:rules:start checker=security group=rules -->

<a id="angular-bypass-security-trust"></a>[`angular-bypass-security-trust`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/angular-bypass-security-trust.md) · <a id="auth-route-without-rate-limit"></a>[`auth-route-without-rate-limit`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/auth-route-without-rate-limit.md) ·
<a id="bcrypt-low-cost"></a>[`bcrypt-low-cost`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/bcrypt-low-cost.md) ·
<a id="client-env-secret-exposed"></a>[`client-env-secret-exposed`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/client-env-secret-exposed.md) · <a id="code-injection"></a>[`code-injection`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/code-injection.md) · <a id="command-injection"></a>[`command-injection`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/command-injection.md) · <a id="committed-secret"></a>[`committed-secret`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/committed-secret.md) · <a id="compose-hardcoded-secret"></a>[`compose-hardcoded-secret`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/compose-hardcoded-secret.md) · <a id="cookie-missing-security-flags"></a>[`cookie-missing-security-flags`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/cookie-missing-security-flags.md) · <a id="cors-credentials-any-origin"></a>[`cors-credentials-any-origin`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/cors-credentials-any-origin.md) · <a id="cors-origin-regex-unanchored"></a>[`cors-origin-regex-unanchored`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/cors-origin-regex-unanchored.md) ·
<a id="database-error-in-response"></a>[`database-error-in-response`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/database-error-in-response.md) · <a id="discarded-signature-verification-result"></a>[`discarded-signature-verification-result`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/discarded-signature-verification-result.md) · <a id="dockerfile-add-remote-url"></a>[`dockerfile-add-remote-url`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/dockerfile-add-remote-url.md) · <a id="dockerfile-runs-as-root"></a>[`dockerfile-runs-as-root`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/dockerfile-runs-as-root.md) · <a id="dockerfile-secret-in-build"></a>[`dockerfile-secret-in-build`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/dockerfile-secret-in-build.md) · <a id="dockerfile-unpinned-base-image"></a>[`dockerfile-unpinned-base-image`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/dockerfile-unpinned-base-image.md) · <a id="dom-xss-sink"></a>[`dom-xss-sink`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/dom-xss-sink.md) · <a id="drizzle-scope-unverified"></a>[`drizzle-scope-unverified`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/drizzle-scope-unverified.md) · <a id="drizzle-sql-raw-dynamic"></a>[`drizzle-sql-raw-dynamic`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/drizzle-sql-raw-dynamic.md) ·
<a id="error-stack-in-response"></a>[`error-stack-in-response`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/error-stack-in-response.md) · <a id="escape-replace-incomplete"></a>[`escape-replace-incomplete`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/escape-replace-incomplete.md) · <a id="express-cookie-auth-missing-csrf"></a>[`express-cookie-auth-missing-csrf`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/express-cookie-auth-missing-csrf.md) · <a id="express-missing-helmet"></a>[`express-missing-helmet`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/express-missing-helmet.md) ·
<a id="frontend-storage-secret-token"></a>[`frontend-storage-secret-token`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/frontend-storage-secret-token.md) ·
<a id="graphql-batching-unbounded"></a>[`graphql-batching-unbounded`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/graphql-batching-unbounded.md) · <a id="graphql-introspection-enabled"></a>[`graphql-introspection-enabled`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/graphql-introspection-enabled.md) · <a id="graphql-query-depth-unbounded"></a>[`graphql-query-depth-unbounded`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/graphql-query-depth-unbounded.md) ·
<a id="hardcoded-secret"></a>[`hardcoded-secret`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/hardcoded-secret.md) ·
<a id="insecure-cipher"></a>[`insecure-cipher`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/insecure-cipher.md) · <a id="insecure-random-for-secret"></a>[`insecure-random-for-secret`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/insecure-random-for-secret.md) ·
<a id="js-yaml-unsafe-schema"></a>[`js-yaml-unsafe-schema`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/js-yaml-unsafe-schema.md) · <a id="jsx-javascript-url"></a>[`jsx-javascript-url`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/jsx-javascript-url.md) · <a id="jwt-decode-for-auth"></a>[`jwt-decode-for-auth`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/jwt-decode-for-auth.md) · <a id="jwt-none-algorithm"></a>[`jwt-none-algorithm`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/jwt-none-algorithm.md) · <a id="jwt-sign-without-expiry"></a>[`jwt-sign-without-expiry`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/jwt-sign-without-expiry.md) · <a id="jwt-verify-without-algorithms"></a>[`jwt-verify-without-algorithms`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/jwt-verify-without-algorithms.md) · <a id="jwt-weak-secret-literal"></a>[`jwt-weak-secret-literal`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/jwt-weak-secret-literal.md) ·
<a id="knex-raw-dynamic-text"></a>[`knex-raw-dynamic-text`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/knex-raw-dynamic-text.md) · <a id="kubernetes-privileged-container"></a>[`kubernetes-privileged-container`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/kubernetes-privileged-container.md) · <a id="kysely-scope-unverified"></a>[`kysely-scope-unverified`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/kysely-scope-unverified.md) ·
<a id="ldap-filter-injection"></a>[`ldap-filter-injection`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/ldap-filter-injection.md) ·
<a id="mass-assignment"></a>[`mass-assignment`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/mass-assignment.md) · <a id="mysql-dynamic-query-text"></a>[`mysql-dynamic-query-text`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/mysql-dynamic-query-text.md) ·
<a id="nest-validation-without-whitelist"></a>[`nest-validation-without-whitelist`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/nest-validation-without-whitelist.md) · <a id="next-image-any-remote-host"></a>[`next-image-any-remote-host`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/next-image-any-remote-host.md) · <a id="nosql-operator-injection"></a>[`nosql-operator-injection`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/nosql-operator-injection.md) ·
<a id="open-redirect"></a>[`open-redirect`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/open-redirect.md) ·
<a id="password-hash-in-response"></a>[`password-hash-in-response`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/password-hash-in-response.md) · <a id="path-traversal"></a>[`path-traversal`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/path-traversal.md) · <a id="pg-dynamic-query-text"></a>[`pg-dynamic-query-text`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/pg-dynamic-query-text.md) · <a id="plaintext-password-storage"></a>[`plaintext-password-storage`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/plaintext-password-storage.md) · <a id="postmessage-missing-origin-check"></a>[`postmessage-missing-origin-check`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/postmessage-missing-origin-check.md) · <a id="prisma-raw-unsafe-dynamic"></a>[`prisma-raw-unsafe-dynamic`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/prisma-raw-unsafe-dynamic.md) · <a id="prisma-scope-unverified"></a>[`prisma-scope-unverified`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/prisma-scope-unverified.md) · <a id="prototype-pollution"></a>[`prototype-pollution`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/prototype-pollution.md) ·
<a id="raw-content-disposition-filename"></a>[`raw-content-disposition-filename`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/raw-content-disposition-filename.md) · <a id="react-dangerously-set-inner-html"></a>[`react-dangerously-set-inner-html`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/react-dangerously-set-inner-html.md) · <a id="reflected-xss-response"></a>[`reflected-xss-response`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/reflected-xss-response.md) · <a id="regex-catastrophic-backtracking"></a>[`regex-catastrophic-backtracking`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/regex-catastrophic-backtracking.md) · <a id="regex-from-input"></a>[`regex-from-input`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/regex-from-input.md) · <a id="request-selected-executable"></a>[`request-selected-executable`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/request-selected-executable.md) ·
<a id="secret-compared-non-constant-time"></a>[`secret-compared-non-constant-time`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/secret-compared-non-constant-time.md) · <a id="secret-in-log"></a>[`secret-in-log`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/secret-in-log.md) · <a id="secret-in-url-query"></a>[`secret-in-url-query`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/secret-in-url-query.md) · <a id="sequelize-dynamic-query-text"></a>[`sequelize-dynamic-query-text`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/sequelize-dynamic-query-text.md) · <a id="server-action-missing-auth"></a>[`server-action-missing-auth`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/server-action-missing-auth.md) · <a id="ssrf-redirect-bypass"></a>[`ssrf-redirect-bypass`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/ssrf-redirect-bypass.md) · <a id="ssrf-request-url"></a>[`ssrf-request-url`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/ssrf-request-url.md) · <a id="storage-object-public-acl"></a>[`storage-object-public-acl`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/storage-object-public-acl.md) ·
<a id="template-autoescape-disabled"></a>[`template-autoescape-disabled`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/template-autoescape-disabled.md) · <a id="template-injection"></a>[`template-injection`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/template-injection.md) · <a id="template-raw-html-binding"></a>[`template-raw-html-binding`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/template-raw-html-binding.md) · <a id="tls-verification-disabled"></a>[`tls-verification-disabled`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/tls-verification-disabled.md) · <a id="typeorm-dynamic-query-text"></a>[`typeorm-dynamic-query-text`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/typeorm-dynamic-query-text.md) ·
<a id="upload-client-filename"></a>[`upload-client-filename`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/upload-client-filename.md) ·
<a id="vm-sandbox-escape"></a>[`vm-sandbox-escape`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/vm-sandbox-escape.md) · <a id="vue-v-html-unsanitized"></a>[`vue-v-html-unsanitized`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/vue-v-html-unsanitized.md) ·
<a id="weak-password-hash"></a>[`weak-password-hash`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/weak-password-hash.md) · <a id="webhook-body-without-verification"></a>[`webhook-body-without-verification`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/webhook-body-without-verification.md) ·
<a id="xml-external-entities"></a>[`xml-external-entities`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/xml-external-entities.md) ·
<a id="zip-slip-extraction"></a>[`zip-slip-extraction`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/zip-slip-extraction.md)

<!-- loadwise:rules:end -->

`committed-secret`, `compose-hardcoded-secret` and the `dockerfile-` rules read project files rather than TypeScript: `loadwise sec -p <tsconfig>` scans the project folder (not explicit source files) with `git ls-files`, so ignored files are skipped; outside a git repository it walks the folder and never opens `.env*` files. `.env.example`, `.env.sample` and `.env.template` are checked for token formats only, and placeholder values (`changeme`, `example`, `your-...`, `${...}`, test or dummy values) and default credentials for a local service are not reported or are contextual. Rules that moved from the performance checker kept their ids, and `loadwise perf --ignore` still accepts them.

## Polyglot source checks

`npx loadwise sec polyglot src/` accepts directories or individual `.py`, `.go`, `.java`, `.cs` and `.rs` files and needs the optional ast-grep binary. These are syntactic patterns without taint tracking: confirm that untrusted input can reach the call. They are not `--ignore` rule ids of the TypeScript source checks.

<!-- loadwise:rules:start checker=security group=polyglot-source-checks -->

<a id="csharp-binaryformatter-request-deserialization"></a>[`csharp-binaryformatter-request-deserialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/csharp-binaryformatter-request-deserialization.md) · <a id="csharp-ef-from-sql-raw"></a>[`csharp-ef-from-sql-raw`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/csharp-ef-from-sql-raw.md) · <a id="csharp-process-start"></a>[`csharp-process-start`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/csharp-process-start.md) ·
<a id="go-exec-command-shell"></a>[`go-exec-command-shell`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/go-exec-command-shell.md) · <a id="go-sql-sprintf-injection"></a>[`go-sql-sprintf-injection`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/go-sql-sprintf-injection.md) · <a id="go-tls-insecure-skip-verify"></a>[`go-tls-insecure-skip-verify`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/go-tls-insecure-skip-verify.md) ·
<a id="java-des-cipher"></a>[`java-des-cipher`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/java-des-cipher.md) · <a id="java-objectinputstream-request-deserialization"></a>[`java-objectinputstream-request-deserialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/java-objectinputstream-request-deserialization.md) · <a id="java-runtime-exec"></a>[`java-runtime-exec`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/java-runtime-exec.md) · <a id="java-sql-string-concat"></a>[`java-sql-string-concat`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/java-sql-string-concat.md) ·
<a id="python-insecure-deserialization"></a>[`python-insecure-deserialization`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/python-insecure-deserialization.md) · <a id="python-requests-tls-verify-disabled"></a>[`python-requests-tls-verify-disabled`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/python-requests-tls-verify-disabled.md) · <a id="python-sqlite-unbound-value"></a>[`python-sqlite-unbound-value`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/python-sqlite-unbound-value.md) · <a id="python-subprocess-shell-true"></a>[`python-subprocess-shell-true`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/python-subprocess-shell-true.md) · <a id="python-unsafe-yaml-load"></a>[`python-unsafe-yaml-load`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/python-unsafe-yaml-load.md) ·
<a id="rust-command-shell"></a>[`rust-command-shell`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/rust-command-shell.md) · <a id="rust-reqwest-danger-accept-invalid-certs"></a>[`rust-reqwest-danger-accept-invalid-certs`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/rust-reqwest-danger-accept-invalid-certs.md) · <a id="rust-unsafe-raw-pointer-deref"></a>[`rust-unsafe-raw-pointer-deref`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/rust-unsafe-raw-pointer-deref.md)

<!-- loadwise:rules:end -->

## Dependency checks

`loadwise sec deps --online [directory]` reads `npm-shrinkwrap.json` in preference to `package-lock.json` (npm lockfile version 2 or 3), `pnpm-lock.yaml` or `yarn.lock` (version 1 or Berry) from the directory or the nearest parent that has one, and asks the [OSV database](https://osv.dev) (which includes the GitHub Advisory Database) about every pinned package version. It sends package names, ecosystems and versions. Answers are cached for 24 hours in the `loadwise` folder of the OS cache directory. It takes `--format text|json` (or `--json`), `--include-contextual`, `--ignore` and `--fail-on`. A network failure exits 2 rather than passing. The network is opt-in: `loadwise sec --online` and `loadwise check --online` add these findings to their security report, and without `--online` they print one note that dependency checks were skipped.

The dependency check also accepts `Cargo.lock` versions 3 and 4 and includes the ecosystem in OSV queries. The Cargo adapter queries exact crates.io package identities and reports skipped local, patched, Git, private-registry and unresolved entries. Cargo production reachability is unknown. Python requirements and Go checksum files do not establish a supported dependency inventory.

Deno `deno.lock` (version 5) and Bun `bun.lock` (text versions 1–3) contribute exact npm package identities. The scan reports skipped JSR, URL and other unsupported identities, and labels the production reachability of reported Deno and Bun packages as unknown. Deno pins without a tarball and Bun entries with an empty registry are skipped when registry settings make their provenance uncertain. JSON reports include the selected lockfile and the skipped identity count under `dependencyCoverage`. The scanner uses Cargo, Deno, or Bun only when the directory and its parents have no npm, pnpm, or Yarn lockfile. If no identities could be checked in a nonempty inventory, the scan exits 2 and retains its findings. A baseline refresh also exits 2 and preserves the Security section if any identities were skipped. Combined baseline refreshes update each requested checker section independently. Fresh npm answers from the older cache can still serve npm scans against the default OSV origin. New answers are written to a separate ecosystem-aware cache. For legacy Bun binary locks, use `bun install --save-text-lockfile --frozen-lockfile --lockfile-only` to produce a text lock.

Set `LOADWISE_OSV_URL` in the process environment to send opt-in lookups to a trusted HTTPS mirror instead of `https://api.osv.dev`. Use an origin with no URL path or credentials. Each origin gets a separate cache, and lookup requests never follow redirects. Set `LOADWISE_OSV_CACHE_TTL_SECONDS` to a whole number from 0 to 86400 to shorten the cache lifetime. A value of 0 disables the cache. Each initial request has a 30-second timeout. All retries share 30 seconds of elapsed time across the lookup, including backoff and reading retried responses. Successful initial requests do not spend that allowance. Expired cache entries cannot satisfy a failed lookup.

For npm advisories, reports include a complete resolved path to each reachable transitive occurrence. CI jobs that retain full reports should allow for their output size. If advisories affect every level of a deep dependency chain, doubling its depth can roughly quadruple the path data.

<!-- loadwise:rules:start checker=security group=dependency-checks -->

<a id="dependency-known-vulnerability"></a>[`dependency-known-vulnerability`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/security/dependency-known-vulnerability.md)

<!-- loadwise:rules:end -->

## Project-defined row scopes

Row-scope checks read `prismaScopes`, `drizzleScopes` and `kyselyScopes` from the `performance` section of `loadwise.config.json` (see [Project-defined access policy](#project-defined-access-policy)) and start only when the project names the model or table, its scoped property and the trusted helper that supplies an authorized scalar; column names such as `tenantId` mean nothing on their own. `prismaScopes` maps each generated model to its protected field and a named export of the project's authorization module, so `db.invoice.findMany({ where: { organizationId: requireOrganization() } })` is scoped; proof requires strict null checks, which the CLI enables for explicit source files with a policy. `drizzleScopes` names an exported table, its schema module, its scoped property (the ORM property, not the column name) and the trusted helper. A later `.where()` replaces the earlier condition, and every OR alternative must keep the scope. If a physical column is named `AND`, `OR` or `NOT`, configure the Prisma property that maps to it; quoted Drizzle properties such as `"org-id"` work with bracket access. Shapes the scanner cannot establish are reported as `prisma-scope-unverified`, `drizzle-scope-unverified` or `kysely-scope-unverified`. Kysely checks package-owned executed selects for an equality predicate using the configured authorization helper. These checks assume the helper authenticates the caller; middleware, injected clients, raw SQL and database row-level policies need separate verification. The import boundary for database modules is the maintainability `dataAccess` setting.

# Accessibility checker

`loadwise a11y` finds markup that people using screen readers, keyboards or zoom cannot use. It reads JSX and inline Angular templates from the TypeScript program, and `.html`, `.htm`, `.vue` and `.svelte` files from the project folders, leaving out ignored folders, build output, minified and vendored files and the config's `ignore` paths. It shares the source check of `loadwise perf`. A project with no frontend sources (no JSX, HTML, Vue or Svelte files and no frontend package in any `package.json`) is skipped by `loadwise check` with a note; `loadwise a11y` on it reports 0 findings.

```sh
npx loadwise a11y -p tsconfig.json    # JSX, Angular templates and the project's markup files
npx loadwise a11y src/index.html      # explicit markup files
npx loadwise a11y --fix --only <id>   # apply one generated fix
```

## Rules

<!-- loadwise:rules:start checker=accessibility group=rules -->

<a id="a11y-aria-hidden-focus"></a>[`a11y-aria-hidden-focus`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-aria-hidden-focus.md) · <a id="a11y-aria-role-missing-checked"></a>[`a11y-aria-role-missing-checked`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-aria-role-missing-checked.md) · <a id="a11y-button-missing-type"></a>[`a11y-button-missing-type`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-button-missing-type.md) · <a id="a11y-clickable-non-interactive"></a>[`a11y-clickable-non-interactive`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-clickable-non-interactive.md) · <a id="a11y-competing-autofocus"></a>[`a11y-competing-autofocus`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-competing-autofocus.md) · <a id="a11y-data-table-missing-headers"></a>[`a11y-data-table-missing-headers`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-data-table-missing-headers.md) · <a id="a11y-heading-level-skipped"></a>[`a11y-heading-level-skipped`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-heading-level-skipped.md) · <a id="a11y-html-invalid-lang"></a>[`a11y-html-invalid-lang`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-html-invalid-lang.md) · <a id="a11y-html-missing-lang"></a>[`a11y-html-missing-lang`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-html-missing-lang.md) · <a id="a11y-iframe-missing-title"></a>[`a11y-iframe-missing-title`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-iframe-missing-title.md) · <a id="a11y-img-missing-alt"></a>[`a11y-img-missing-alt`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-img-missing-alt.md) · <a id="a11y-input-missing-autocomplete"></a>[`a11y-input-missing-autocomplete`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-input-missing-autocomplete.md) · <a id="a11y-invalid-aria"></a>[`a11y-invalid-aria`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-invalid-aria.md) · <a id="a11y-invalid-id-reference"></a>[`a11y-invalid-id-reference`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-invalid-id-reference.md) · <a id="a11y-link-text-not-descriptive"></a>[`a11y-link-text-not-descriptive`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-link-text-not-descriptive.md) · <a id="a11y-media-autoplay"></a>[`a11y-media-autoplay`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-media-autoplay.md) · <a id="a11y-missing-form-label"></a>[`a11y-missing-form-label`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-missing-form-label.md) · <a id="a11y-placeholder-link-action"></a>[`a11y-placeholder-link-action`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-placeholder-link-action.md) · <a id="a11y-positive-tabindex"></a>[`a11y-positive-tabindex`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-positive-tabindex.md) · <a id="a11y-svg-image-missing-name"></a>[`a11y-svg-image-missing-name`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-svg-image-missing-name.md) · <a id="a11y-video-captions-review"></a>[`a11y-video-captions-review`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-video-captions-review.md) · <a id="a11y-viewport-zoom-disabled"></a>[`a11y-viewport-zoom-disabled`](https://github.com/IbrahimHafez1/loadwise/blob/main/docs/rules/accessibility/a11y-viewport-zoom-disabled.md)

<!-- loadwise:rules:end -->

</details>

# Verification and development

[PERFORMANCE.md](https://github.com/IbrahimHafez1/loadwise/blob/main/PERFORMANCE.md) has the scan-time and memory measurements, and the [corpus rule scorecard](https://github.com/IbrahimHafez1/loadwise/blob/main/bench/corpus/scorecard.md) the measured precision and recall per rule. To develop Loadwise itself, see [CONTRIBUTING.md](https://github.com/IbrahimHafez1/loadwise/blob/main/CONTRIBUTING.md).

# Sponsors

Error monitoring, uptime checks, and scheduled-job monitoring for Loadwise are sponsored by **[Sentry](https://sentry.io)** through the Sentry Open Source Program.

# License

Licensed under the [Apache License 2.0](LICENSE). Copyright © 2026 Ibrahim Hafez.
